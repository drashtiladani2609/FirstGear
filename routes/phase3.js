// ============================================================================
// routes/phase3.js — Phase 3 write APIs
//
// 1. Create an enquiry and convert it to a learner without asking for the same
//    details again.
// 2. Create a lesson only after backend checks for staff/vehicle/learner
//    overlaps, approved leave, shifts, vehicle type/status and preferences.
// 3. Cancel a lesson and apply the 3-hour rule on the backend.
//
// The browser supplies raw form values. It does NOT calculate end times, fees,
// cancellation hours, or decide whether a booking is allowed.
// ============================================================================
const express = require('express');
const config = require('../config');
const { getDb } = require('../db/database');
const { todayStr, parseDate, toMinutes, formatINR } = require('../db/helpers');
const { assertVehicleDocumentsValid } = require('../db/vehicleCompliance');
const { createInvoice } = require('../db/billing');

const router = express.Router();

// Pune does not observe daylight saving time. Lesson date/time values are
// school-local time, so cancellation uses India's fixed UTC+05:30 offset.
const SCHOOL_OFFSET_MS = config.SCHOOL_UTC_OFFSET_MINUTES * 60 * 1000;

function fail(status, message, code = 'REQUEST_ERROR', details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  throw error;
}

// Express 4 does not catch thrown errors automatically. This small wrapper
// sends validation/conflict errors to the central error handler.
function handle(fn) {
  return (req, res, next) => {
    try {
      fn(req, res);
    } catch (error) {
      next(error);
    }
  };
}

function text(value, field, required = true) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) fail(400, `${field} is required`, 'VALIDATION_ERROR');
    return null;
  }
  return String(value).trim();
}

function optionalText(value, field) {
  return text(value, field, false);
}

function asId(value, field) {
  if (value === undefined || value === null || value === '') {
    fail(400, `${field} is required`, 'VALIDATION_ERROR');
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    fail(400, `${field} must be a positive integer`, 'INVALID_ID');
  }
  return number;
}

function optionalId(value, field) {
  if (value === undefined || value === null || value === '') return null;
  return asId(value, field);
}

function boolean(value, field) {
  if (value === undefined || value === null || value === '') return 0;
  if (value === true || value === 1 || value === '1' || value === 'true' || value === 'yes') return 1;
  if (value === false || value === 0 || value === '0' || value === 'false' || value === 'no') return 0;
  fail(400, `${field} must be true or false`, 'INVALID_BOOLEAN');
}

function dateValue(value, field = 'lesson_date') {
  const date = text(value, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    fail(400, `${field} must use YYYY-MM-DD`, 'INVALID_DATE');
  }
  const parsed = parseDate(date);
  // parseDate rolls invalid dates into the next month; the round trip catches
  // values such as 2026-02-31.
  if (Number.isNaN(parsed.getTime()) || todayStr(parsed) !== date) {
    fail(400, `${field} is not a valid date`, 'INVALID_DATE');
  }
  return date;
}

function timeValue(value, field = 'start_time') {
  const time = text(value, field);
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    fail(400, `${field} must use HH:MM (24-hour time)`, 'INVALID_TIME');
  }
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
}

function minutesToTime(total) {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function schoolTodayStr() {
  const schoolNow = new Date(Date.now() + SCHOOL_OFFSET_MS);
  return `${schoolNow.getUTCFullYear()}-${String(schoolNow.getUTCMonth() + 1).padStart(2, '0')}-${String(schoolNow.getUTCDate()).padStart(2, '0')}`;
}

function schoolDateTimeToUtc(date, time) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0) - SCHOOL_OFFSET_MS);
}

function getEnquiry(db, id) {
  return db.prepare(`
    SELECT e.*, c.name AS course_name, c.code AS course_code
    FROM enquiries e
    LEFT JOIN courses c ON c.id = e.interested_course_id
    WHERE e.id = ?
  `).get(id);
}

function getLearner(db, id) {
  return db.prepare(`
    SELECT l.*, c.name AS course_name, c.code AS course_code,
           i.name AS instructor_name, v.name AS vehicle_name
    FROM learners l
    JOIN courses c ON c.id = l.course_id
    LEFT JOIN instructors i ON i.id = l.assigned_instructor_id
    LEFT JOIN vehicles v ON v.id = l.assigned_vehicle_id
    WHERE l.id = ?
  `).get(id);
}

function getLesson(db, id) {
  return db.prepare(`
    SELECT ls.*, l.full_name AS learner, i.name AS instructor, v.name AS vehicle,
           c.name AS course, c.code AS course_code
    FROM lessons ls
    JOIN learners l ON l.id = ls.learner_id
    JOIN instructors i ON i.id = ls.instructor_id
    JOIN vehicles v ON v.id = ls.vehicle_id
    JOIN courses c ON c.id = ls.course_id
    WHERE ls.id = ?
  `).get(id);
}

// Strictly overlapping intervals: new.start < old.end AND old.start < new.end.
// Back-to-back lessons are allowed. Cancelled/missed/rescheduled rows do not
// occupy a slot; scheduled and completed rows do.
function assertNoOverlap(db, column, value, lessonDate, startTime, endTime, label, code) {
  const row = db.prepare(`
    SELECT id, start_time, end_time, status
    FROM lessons
    WHERE ${column} = ?
      AND lesson_date = ?
      AND status IN ('Scheduled', 'Completed')
      AND start_time < ?
      AND end_time > ?
    LIMIT 1
  `).get(value, lessonDate, endTime, startTime);

  if (row) {
    fail(
      409,
      `${label} overlap: lesson #${row.id} already runs ${row.start_time}–${row.end_time}.`,
      code,
      { conflicting_lesson_id: row.id, conflicting_start: row.start_time, conflicting_end: row.end_time },
    );
  }
}

// ---------------------------------------------------------------------------
// CRM: create an enquiry
// ---------------------------------------------------------------------------
router.post('/enquiries', handle((req, res) => {
  const db = getDb();
  const body = req.body || {};
  const fullName = text(body.full_name, 'full_name');
  const phone = text(body.phone, 'phone');
  const courseId = optionalId(body.interested_course_id ?? body.course_id, 'interested_course_id');

  let course = null;
  if (courseId) {
    course = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
    if (!course) fail(404, 'Course not found', 'COURSE_NOT_FOUND');
  }

  const vehicleInterest = optionalText(body.vehicle_interest, 'vehicle_interest');
  if (vehicleInterest && !['Car', 'Scooter'].includes(vehicleInterest)) {
    fail(400, 'vehicle_interest must be Car or Scooter', 'INVALID_VEHICLE_INTEREST');
  }
  if (course && vehicleInterest && course.vehicle_type !== vehicleInterest) {
    fail(400, `The selected course requires a ${course.vehicle_type}`, 'COURSE_VEHICLE_MISMATCH');
  }

  const status = body.status ? text(body.status, 'status') : 'New';
  if (!['New', 'Contacted', 'Trial Booked', 'Lost'].includes(status)) {
    fail(400, 'Use the convert endpoint to mark an enquiry as Converted', 'INVALID_ENQUIRY_STATUS');
  }

  const pickupRequired = boolean(body.pickup_required, 'pickup_required');
  const pickupAddress = optionalText(body.pickup_address, 'pickup_address');
  if (pickupRequired && !pickupAddress) {
    fail(400, 'pickup_address is required when pickup is required', 'PICKUP_ADDRESS_REQUIRED');
  }

  const info = db.prepare(`
    INSERT INTO enquiries
      (full_name, phone, email, interested_course_id, vehicle_interest, has_learner_licence,
       preferred_time, pickup_required, pickup_address, woman_instructor_pref, source, status, notes)
    VALUES
      (@full_name, @phone, @email, @interested_course_id, @vehicle_interest, @has_learner_licence,
       @preferred_time, @pickup_required, @pickup_address, @woman_instructor_pref, @source, @status, @notes)
  `).run({
    full_name: fullName,
    phone,
    email: optionalText(body.email, 'email'),
    interested_course_id: courseId,
    vehicle_interest: vehicleInterest,
    has_learner_licence: boolean(body.has_learner_licence, 'has_learner_licence'),
    preferred_time: optionalText(body.preferred_time, 'preferred_time'),
    pickup_required: pickupRequired,
    pickup_address: pickupAddress,
    woman_instructor_pref: boolean(body.woman_instructor_pref, 'woman_instructor_pref'),
    source: optionalText(body.source, 'source') || 'Walk-in',
    status,
    notes: optionalText(body.notes, 'notes'),
  });

  const enquiry = getEnquiry(db, info.lastInsertRowid);
  res.status(201).json({
    id: enquiry.id,
    enquiry,
    message: `Enquiry #${enquiry.id} saved for ${enquiry.full_name}.`,
  });
}));

// ---------------------------------------------------------------------------
// CRM: convert an enquiry without asking for its details again
// ---------------------------------------------------------------------------
router.post('/enquiries/:id/convert', handle((req, res) => {
  const db = getDb();
  const enquiryId = asId(req.params.id, 'enquiry id');
  const body = req.body || {};

  const result = db.transaction(() => {
    const enquiry = db.prepare('SELECT * FROM enquiries WHERE id = ?').get(enquiryId);
    if (!enquiry) fail(404, 'Enquiry not found', 'ENQUIRY_NOT_FOUND');
    if (enquiry.status === 'Converted') {
      fail(409, 'This enquiry has already been converted', 'ENQUIRY_ALREADY_CONVERTED');
    }
    const existing = db.prepare('SELECT id FROM learners WHERE enquiry_id = ?').get(enquiryId);
    if (existing) {
      fail(409, 'This enquiry already has a linked learner', 'ENQUIRY_ALREADY_CONVERTED');
    }

    // The enquiry's course is authoritative. A course_id is only a fallback for
    // an older enquiry that did not have one.
    const courseId = enquiry.interested_course_id || optionalId(body.course_id, 'course_id');
    if (!courseId) {
      fail(400, 'This enquiry has no course; provide course_id to convert it', 'COURSE_REQUIRED');
    }
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
    if (!course) fail(404, 'Course not found', 'COURSE_NOT_FOUND');

    const address = optionalText(body.address, 'address') || enquiry.pickup_address || null;
    const pickupAddress = optionalText(body.pickup_address, 'pickup_address')
      || enquiry.pickup_address || address;
    const pickupRequired = enquiry.pickup_required ? 1 : 0;
    if (pickupRequired && !pickupAddress) {
      fail(400, 'A pickup address is needed before conversion', 'PICKUP_ADDRESS_REQUIRED');
    }

    const dateOfBirth = optionalText(body.date_of_birth, 'date_of_birth');
    if (dateOfBirth) dateValue(dateOfBirth, 'date_of_birth');

    const assignedInstructorId = optionalId(body.assigned_instructor_id, 'assigned_instructor_id');
    if (assignedInstructorId) {
      const instructor = db.prepare('SELECT * FROM instructors WHERE id = ?').get(assignedInstructorId);
      if (!instructor) fail(404, 'Instructor not found', 'INSTRUCTOR_NOT_FOUND');
      if (!instructor.active) fail(409, 'Instructor is not active', 'INSTRUCTOR_INACTIVE');
      if (enquiry.woman_instructor_pref && instructor.gender !== 'Female') {
        fail(409, 'This learner prefers a woman instructor', 'WOMAN_INSTRUCTOR_REQUIRED');
      }
    }

    const assignedVehicleId = optionalId(body.assigned_vehicle_id, 'assigned_vehicle_id');
    if (assignedVehicleId) {
      const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(assignedVehicleId);
      if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
      if (vehicle.status !== 'Active') fail(409, 'Vehicle is not active', 'VEHICLE_UNAVAILABLE');
      if (vehicle.vehicle_type !== course.vehicle_type) {
        fail(409, `Vehicle must be a ${course.vehicle_type}`, 'VEHICLE_TYPE_MISMATCH');
      }
    }

    // Copy the enquiry identity and preferences. Only new optional enrolment
    // details (address/DOB/assignments) are accepted from the converter.
    const info = db.prepare(`
      INSERT INTO learners
        (enquiry_id, full_name, phone, email, address, date_of_birth, course_id, join_date,
         total_lessons, lessons_completed, lessons_remaining, pickup_required, pickup_address,
         woman_instructor_pref, assigned_instructor_id, assigned_vehicle_id, status)
      VALUES
        (@enquiry_id, @full_name, @phone, @email, @address, @date_of_birth, @course_id, @join_date,
         @total_lessons, @lessons_completed, @lessons_remaining, @pickup_required, @pickup_address,
         @woman_instructor_pref, @assigned_instructor_id, @assigned_vehicle_id, @status)
    `).run({
      enquiry_id: enquiryId,
      full_name: enquiry.full_name,
      phone: enquiry.phone,
      email: enquiry.email,
      address,
      date_of_birth: dateOfBirth,
      course_id: course.id,
      join_date: schoolTodayStr(),
      total_lessons: course.total_lessons,
      lessons_completed: 0,
      lessons_remaining: course.total_lessons,
      pickup_required: pickupRequired,
      pickup_address: pickupAddress,
      woman_instructor_pref: enquiry.woman_instructor_pref,
      assigned_instructor_id: assignedInstructorId,
      assigned_vehicle_id: assignedVehicleId,
      status: 'Enrolled',
    });

    db.prepare("UPDATE enquiries SET status = 'Converted' WHERE id = ?").run(enquiryId);

    // Every new learner gets a course bill.
    createInvoice(db, {
      learnerId: info.lastInsertRowid,
      courseId: course.id,
      schoolPaise: course.base_fee_paise,
      rtoPaise: course.govt_rto_fee_paise,
    });
    // ...and a licence record (Refresher learners already hold a licence).
    if (course.code !== 'RF') {
      db.prepare('INSERT INTO licence_records (learner_id) VALUES (?)').run(info.lastInsertRowid);
    }
    const learner = getLearner(db, info.lastInsertRowid);
    const updatedEnquiry = getEnquiry(db, enquiryId);
    return {
      learner,
      enquiry: updatedEnquiry,
      message: `${enquiry.full_name} converted to learner #${learner.id}; details copied and course bill created.`,
    };
  })();

  res.status(201).json({
    id: result.learner.id,
    learner: result.learner,
    enquiry: result.enquiry,
    message: result.message,
  });
}));

// ---------------------------------------------------------------------------
// Scheduler: create a conflict-free lesson
// ---------------------------------------------------------------------------
router.post('/lessons', handle((req, res) => {
  const db = getDb();
  const body = req.body || {};

  const result = db.transaction(() => {
    const learnerId = asId(body.learner_id, 'learner_id');
    const instructorId = asId(body.instructor_id, 'instructor_id');
    const vehicleId = asId(body.vehicle_id, 'vehicle_id');
    const lessonDate = dateValue(body.lesson_date ?? body.date, 'lesson_date');
    const startTime = timeValue(body.start_time ?? body.start, 'start_time');
    const lessonType = body.lesson_type ? text(body.lesson_type, 'lesson_type') : 'Course';
    if (!['Course', 'Extra', 'Simulator', 'Theory'].includes(lessonType)) {
      fail(400, 'Invalid lesson_type', 'INVALID_LESSON_TYPE');
    }

    const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
    if (!learner) fail(404, 'Learner not found', 'LEARNER_NOT_FOUND');
    if (learner.status === 'Dropped') fail(409, 'Learner is dropped', 'LEARNER_NOT_ACTIVE');

    const courseId = optionalId(body.course_id, 'course_id') || learner.course_id;
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
    if (!course) fail(404, 'Course not found', 'COURSE_NOT_FOUND');
    if (course.id !== learner.course_id) {
      fail(400, 'The lesson course must match the learner’s enrolled course', 'COURSE_MISMATCH');
    }
    if (lessonType !== 'Extra' && learner.status !== 'Enrolled') {
      fail(409, 'Only enrolled learners can book course lessons', 'LEARNER_NOT_ACTIVE');
    }
    if (lessonType !== 'Extra' && learner.lessons_remaining <= 0) {
      fail(409, 'No course lessons remain for this learner', 'NO_LESSONS_REMAINING');
    }

    // Lessons already booked count against the lessons left.
    if (lessonType !== 'Extra') {
      const { n } = db.prepare(`
        SELECT COUNT(*) AS n FROM lessons
        WHERE learner_id = ? AND status = 'Scheduled' AND lesson_type <> 'Extra'
      `).get(learnerId);
      if (n >= learner.lessons_remaining) {
        fail(409, `All ${learner.lessons_remaining} remaining lesson(s) are already booked`, 'NO_LESSONS_REMAINING');
      }
    }

    const instructor = db.prepare('SELECT * FROM instructors WHERE id = ?').get(instructorId);
    if (!instructor) fail(404, 'Instructor not found', 'INSTRUCTOR_NOT_FOUND');
    if (!instructor.active) fail(409, 'Instructor is not active', 'INSTRUCTOR_INACTIVE');

    const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
    if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
    if (vehicle.status !== 'Active') {
      fail(409, `${vehicle.name} is ${vehicle.status}; choose an active vehicle`, 'VEHICLE_UNAVAILABLE');
    }
    if (vehicle.vehicle_type !== course.vehicle_type) {
      fail(409, `${course.name} needs a ${course.vehicle_type}`, 'VEHICLE_TYPE_MISMATCH');
    }
    if (course.vehicle_type === 'Car' && !vehicle.dual_control) {
      fail(409, 'Car lessons require a dual-control vehicle', 'DUAL_CONTROL_REQUIRED');
    }

    const startMinutes = toMinutes(startTime);
    const endMinutes = startMinutes + course.lesson_minutes;
    if (endMinutes >= 24 * 60) fail(400, 'Lesson ends after midnight', 'INVALID_LESSON_TIME');
    const endTime = minutesToTime(endMinutes);

    if (startMinutes < toMinutes(config.LESSON_DAY_START)
      || endMinutes > toMinutes(config.LESSON_DAY_END)) {
      fail(
        400,
        `Lessons must be within ${config.LESSON_DAY_START}–${config.LESSON_DAY_END}`,
        'OUTSIDE_OPERATING_HOURS',
      );
    }
    if (startMinutes < toMinutes(instructor.shift_start)
      || endMinutes > toMinutes(instructor.shift_end)) {
      fail(
        409,
        `${instructor.name} works ${instructor.shift_start}–${instructor.shift_end}; this lesson is outside the shift`,
        'INSTRUCTOR_SHIFT_CONFLICT',
      );
    }

    const leave = db.prepare(`
      SELECT id, start_date, end_date
      FROM instructor_leaves
      WHERE instructor_id = ? AND status = 'Approved'
        AND start_date <= ? AND end_date >= ?
      LIMIT 1
    `).get(instructorId, lessonDate, lessonDate);
    if (leave) {
      fail(
        409,
        `${instructor.name} is on approved leave from ${leave.start_date} to ${leave.end_date}`,
        'INSTRUCTOR_ON_LEAVE',
        { leave_id: leave.id },
      );
    }

    const womanRequested = learner.woman_instructor_pref
      || boolean(body.woman_instructor_pref, 'woman_instructor_pref');
    if (womanRequested && instructor.gender !== 'Female') {
      fail(409, `${learner.full_name} requires a woman instructor`, 'WOMAN_INSTRUCTOR_REQUIRED');
    }

    const pickupRequired = learner.pickup_required || boolean(body.pickup_required, 'pickup_required');
    const pickupAddress = optionalText(body.pickup_address, 'pickup_address')
      || (pickupRequired ? learner.pickup_address || learner.address : null);
    if (pickupRequired && !pickupAddress) {
      fail(400, 'A pickup address is required for this lesson', 'PICKUP_ADDRESS_REQUIRED');
    }

    // Check all three resources. Cancelled lessons do not block a new booking.
    assertNoOverlap(db, 'instructor_id', instructorId, lessonDate, startTime, endTime,
      'Instructor', 'INSTRUCTOR_OVERLAP');
    assertNoOverlap(db, 'vehicle_id', vehicleId, lessonDate, startTime, endTime,
      'Vehicle', 'VEHICLE_OVERLAP');
    assertNoOverlap(db, 'learner_id', learnerId, lessonDate, startTime, endTime,
      'Learner', 'LEARNER_OVERLAP');

    // A timetable slot is not enough: every required vehicle paper must cover
    // the actual lesson date, including the expiry-date boundary.
    assertVehicleDocumentsValid(db, vehicleId, lessonDate, 'lesson booking');

    const feePaise = lessonType === 'Extra' ? config.EXTRA_LESSON_FEE_PAISE : 0;
    const info = db.prepare(`
      INSERT INTO lessons
        (learner_id, course_id, instructor_id, vehicle_id, lesson_date, start_time, end_time,
         lesson_type, pickup_required, pickup_address, fee_paise, status, chargeable,
         cancellation_hours_before)
      VALUES
        (@learner_id, @course_id, @instructor_id, @vehicle_id, @lesson_date, @start_time, @end_time,
         @lesson_type, @pickup_required, @pickup_address, @fee_paise, @status, @chargeable,
         @cancellation_hours_before)
    `).run({
      learner_id: learnerId,
      course_id: course.id,
      instructor_id: instructorId,
      vehicle_id: vehicleId,
      lesson_date: lessonDate,
      start_time: startTime,
      end_time: endTime,
      lesson_type: lessonType,
      pickup_required: pickupRequired,
      pickup_address: pickupRequired ? pickupAddress : null,
      fee_paise: feePaise,
      status: 'Scheduled',
      chargeable: 1,
      cancellation_hours_before: null,
    });

    const lesson = getLesson(db, info.lastInsertRowid);
    return {
      lesson,
      message: lessonType === 'Extra'
        ? `Extra lesson booked for ${lessonDate} ${startTime}–${endTime}; ${formatINR(feePaise)} fee calculated on the server.`
        : `Lesson booked for ${lessonDate} ${startTime}–${endTime}; included in the course fee.`,
    };
  })();

  res.status(201).json({ id: result.lesson.id, lesson: result.lesson, message: result.message });
}));

// ---------------------------------------------------------------------------
// Cancellation: >= 3 hours = free; < 3 hours = the lesson still counts
// ---------------------------------------------------------------------------
router.post('/lessons/:id/cancel', handle((req, res) => {
  const db = getDb();
  const lessonId = asId(req.params.id, 'lesson id');

  const result = db.transaction(() => {
    const lesson = getLesson(db, lessonId);
    if (!lesson) fail(404, 'Lesson not found', 'LESSON_NOT_FOUND');
    if (lesson.status !== 'Scheduled') {
      fail(409, `Only a Scheduled lesson can be cancelled; this one is ${lesson.status}`, 'LESSON_NOT_CANCELLABLE');
    }

    // Lesson date/time are school-local (Pune, UTC+05:30).
    const start = schoolDateTimeToUtc(lesson.lesson_date, lesson.start_time);
    if (Number.isNaN(start.getTime())) fail(500, 'Stored lesson date/time is invalid', 'INVALID_STORED_LESSON');
    const hoursBefore = (start.getTime() - Date.now()) / (60 * 60 * 1000);
    const chargeable = hoursBefore < config.MIN_CANCEL_HOURS ? 1 : 0;
    const roundedHours = Math.round(hoursBefore * 100) / 100;

    db.prepare(`
      UPDATE lessons
      SET status = 'Cancelled', chargeable = ?, cancellation_hours_before = ?
      WHERE id = ?
    `).run(chargeable, roundedHours, lessonId);

    // A late-cancelled included lesson consumes one course lesson. An early
    // cancellation releases it without changing the learner's countdown.
    let lessonConsumed = false;
    if (chargeable && lesson.lesson_type !== 'Extra') {
      db.prepare(`
        UPDATE learners
        SET lessons_remaining = CASE
          WHEN lessons_remaining > 0 THEN lessons_remaining - 1
          ELSE 0
        END
        WHERE id = ?
      `).run(lesson.learner_id);
      lessonConsumed = true;
    }

    // A late-cancelled extra lesson is still billed.
    if (chargeable && lesson.lesson_type === 'Extra') {
      createInvoice(db, { learnerId: lesson.learner_id, courseId: lesson.course_id, extraPaise: lesson.fee_paise });
    }

    const updatedLesson = getLesson(db, lessonId);
    const learner = getLearner(db, lesson.learner_id);
    const message = chargeable
      ? (lesson.lesson_type === 'Extra'
        ? `Lesson #${lessonId} cancelled less than 3 hours before; the extra lesson is chargeable.`
        : `Lesson #${lessonId} cancelled less than 3 hours before; it counts as a used course lesson.`)
      : `Lesson #${lessonId} cancelled 3 hours or more before; it does not count as a used lesson.`;

    return {
      lesson: updatedLesson,
      learner,
      message,
      chargeable,
      cancellation_hours_before: roundedHours,
      lesson_consumed: lessonConsumed,
    };
  })();

  res.json({ id: lessonId, ...result });
}));

module.exports = router;
