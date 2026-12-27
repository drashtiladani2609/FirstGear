// ============================================================================
// routes/phase4.js — Phase 4 operational workflows
//
// Breakdown recovery, fine tracing, RTO alerts/bookings/results, lesson
// completion/progress notes, and payments. All decisions and money calculations
// stay on the backend; the browser only displays the returned records/messages.
// ============================================================================
const express = require('express');
const config = require('../config');
const { getDb } = require('../db/database');
const {
  todayStr, parseDate, addDaysStr, addMonthsStr, nowLocal, toPaise, formatINR,
} = require('../db/helpers');
const {
  getVehicleDocumentIssues, assertVehicleDocumentsValid, issueMessage,
} = require('../db/vehicleCompliance');
const {
  FULL_REMAINING_REQUIRED, getPaymentRequirement,
} = require('../db/paymentRules');
const { createInvoice } = require('../db/billing');

const router = express.Router();

function fail(status, message, code = 'REQUEST_ERROR', details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  throw error;
}

function handle(fn) {
  return (req, res, next) => {
    try { fn(req, res); } catch (error) { next(error); }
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
  if (value === undefined || value === null || value === '') fail(400, `${field} is required`, 'VALIDATION_ERROR');
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) fail(400, `${field} must be a positive integer`, 'INVALID_ID');
  return number;
}

function optionalId(value, field) {
  if (value === undefined || value === null || value === '') return null;
  return asId(value, field);
}

function dateValue(value, field) {
  const date = text(value, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, `${field} must use YYYY-MM-DD`, 'INVALID_DATE');
  const parsed = parseDate(date);
  if (Number.isNaN(parsed.getTime()) || todayStr(parsed) !== date) fail(400, `${field} is invalid`, 'INVALID_DATE');
  return date;
}

function timeValue(value, field) {
  const time = text(value, field);
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    fail(400, `${field} must use HH:MM`, 'INVALID_TIME');
  }
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
}

function rating(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 5) {
    fail(400, `${field} must be a whole number from 1 to 5`, 'INVALID_RATING');
  }
  return number;
}

function daysBetween(from, to) {
  return Math.round((parseDate(to) - parseDate(from)) / 86400000);
}

function getLesson(db, id) {
  return db.prepare(`
    SELECT ls.*, l.full_name AS learner, i.name AS instructor, v.name AS vehicle,
           c.name AS course
    FROM lessons ls
    JOIN learners l ON l.id = ls.learner_id
    JOIN instructors i ON i.id = ls.instructor_id
    JOIN vehicles v ON v.id = ls.vehicle_id
    JOIN courses c ON c.id = ls.course_id
    WHERE ls.id = ?
  `).get(id);
}

function getLearner(db, id) {
  return db.prepare(`
    SELECT l.*, c.name AS course_name, c.code AS course_code
    FROM learners l JOIN courses c ON c.id = l.course_id
    WHERE l.id = ?
  `).get(id);
}

function getInvoice(db, id) {
  return db.prepare(`
    SELECT inv.*, l.full_name AS learner, c.name AS course_name
    FROM invoices inv
    JOIN learners l ON l.id = inv.learner_id
    LEFT JOIN courses c ON c.id = inv.course_id
    WHERE inv.id = ?
  `).get(id);
}

function getBooking(db, id) {
  return db.prepare(`
    SELECT b.*, l.full_name AS learner, v.name AS vehicle_name, lr.rto_status
    FROM rto_test_bookings b
    JOIN learners l ON l.id = b.learner_id
    JOIN licence_records lr ON lr.id = b.licence_record_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    WHERE b.id = ?
  `).get(id);
}

function insertNotification(db, recipientType, recipientId, eventType, message) {
  return db.prepare(`
    INSERT INTO notifications (recipient_type, recipient_id, event_type, message)
    VALUES (?, ?, ?, ?)
  `).run(recipientType, recipientId, eventType, message).lastInsertRowid;
}

// ---------------------------------------------------------------------------
// Vehicle breakdown: mark the vehicle off-road and move every scheduled lesson
// to the first available compatible vehicle. The transaction rolls back if any
// lesson cannot be moved, so a broken vehicle never remains double-booked.
// ---------------------------------------------------------------------------
router.post('/vehicles/:id/breakdown', handle((req, res) => {
  const db = getDb();
  const vehicleId = asId(req.params.id, 'vehicle id');
  const reason = optionalText(req.body?.reason, 'reason') || 'Reported breakdown';

  const result = db.transaction(() => {
    const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
    if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
    if (vehicle.status !== 'Active') fail(409, `${vehicle.name} is already ${vehicle.status}`, 'VEHICLE_NOT_ACTIVE');

    const affected = db.prepare(`
      SELECT ls.id, ls.learner_id, ls.instructor_id, ls.lesson_date, ls.start_time, ls.end_time,
             l.full_name AS learner, i.name AS instructor
      FROM lessons ls
      JOIN learners l ON l.id = ls.learner_id
      JOIN instructors i ON i.id = ls.instructor_id
      WHERE ls.vehicle_id = ? AND ls.status = 'Scheduled'
      ORDER BY ls.lesson_date, ls.start_time
    `).all(vehicleId);

    db.prepare("UPDATE vehicles SET status = 'Breakdown' WHERE id = ?").run(vehicleId);
    db.prepare(`
      INSERT INTO maintenance_logs (vehicle_id, log_type, log_date, cost_paise, resolved, description)
      VALUES (?, 'Breakdown', ?, 0, 0, ?)
    `).run(vehicleId, todayStr(), reason);

    const reassigned = [];
    for (const lesson of affected) {
      const candidates = db.prepare(`
        SELECT * FROM vehicles
        WHERE vehicle_type = ? AND status = 'Active' AND id <> ?
          AND (? = 0 OR dual_control = 1)
        ORDER BY id
      `).all(vehicle.vehicle_type, vehicleId, vehicle.vehicle_type === 'Car' ? 1 : 0);

      let replacement = null;
      let documentBlocked = false;
      for (const candidate of candidates) {
        const paperIssues = getVehicleDocumentIssues(db, candidate.id, lesson.lesson_date);
        if (paperIssues.length) {
          documentBlocked = true;
          continue;
        }
        const conflict = db.prepare(`
          SELECT id FROM lessons
          WHERE vehicle_id = ? AND lesson_date = ?
            AND status IN ('Scheduled', 'Completed')
            AND start_time < ? AND end_time > ?
          LIMIT 1
        `).get(candidate.id, lesson.lesson_date, lesson.end_time, lesson.start_time);
        if (!conflict) { replacement = candidate; break; }
      }
      if (!replacement) {
        fail(
          409,
          documentBlocked
            ? `No replacement ${vehicle.vehicle_type} has valid papers and a free slot for lesson #${lesson.id}`
            : `No available replacement ${vehicle.vehicle_type} for lesson #${lesson.id}`,
          documentBlocked ? 'NO_COMPLIANT_REPLACEMENT_VEHICLE' : 'NO_REPLACEMENT_VEHICLE',
          { lesson_id: lesson.id },
        );
      }

      db.prepare('UPDATE lessons SET vehicle_id = ? WHERE id = ?').run(replacement.id, lesson.id);
      const message = `${vehicle.name} broke down. ${lesson.learner}'s lesson on ${lesson.lesson_date} at ${lesson.start_time} moves to ${replacement.name}.`;
      insertNotification(db, 'Learner', lesson.learner_id, 'Breakdown_Reassign', message);
      insertNotification(db, 'Instructor', lesson.instructor_id, 'Breakdown_Reassign', message);
      reassigned.push({
        lesson_id: lesson.id,
        learner: lesson.learner,
        instructor: lesson.instructor,
        lesson_date: lesson.lesson_date,
        start_time: lesson.start_time,
        old_vehicle: vehicle.name,
        new_vehicle: replacement.name,
      });
    }

    const ownerMessage = `${vehicle.name} is in Breakdown: ${reason}. ${reassigned.length} scheduled lesson(s) reassigned.`;
    insertNotification(db, 'Owner', null, 'Breakdown_Reassign', ownerMessage);
    return {
      vehicle: db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId),
      reassigned,
      message: `${vehicle.name} marked Breakdown. ${reassigned.length} lesson(s) moved; learner and instructor notifications created.`,
    };
  })();

  res.json({ id: vehicleId, ...result });
}));

router.post('/vehicles/:id/recover', handle((req, res) => {
  const db = getDb();
  const vehicleId = asId(req.params.id, 'vehicle id');
  const result = db.transaction(() => {
    const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
    if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
    if (vehicle.status !== 'Breakdown') fail(409, `${vehicle.name} is not in Breakdown`, 'VEHICLE_NOT_IN_BREAKDOWN');
    db.prepare("UPDATE vehicles SET status = 'Active' WHERE id = ?").run(vehicleId);
    db.prepare("UPDATE maintenance_logs SET resolved = 1 WHERE vehicle_id = ? AND log_type = 'Breakdown' AND resolved = 0").run(vehicleId);
    const message = `${vehicle.name} has been recovered and is Active again.`;
    insertNotification(db, 'Owner', null, 'Breakdown_Reassign', message);
    return {
      vehicle: db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId),
      message,
    };
  })();
  res.json({ id: vehicleId, ...result });
}));

// ---------------------------------------------------------------------------
// Fine tracer: match the fine's vehicle/date/time to the lesson in progress.
// ---------------------------------------------------------------------------
router.post('/traffic-fines/:id/trace', handle((req, res) => {
  const db = getDb();
  const fineId = asId(req.params.id, 'fine id');
  const result = db.transaction(() => {
    const fine = db.prepare('SELECT * FROM traffic_fines WHERE id = ?').get(fineId);
    if (!fine) fail(404, 'Fine not found', 'FINE_NOT_FOUND');
    if (fine.status === 'Paid') fail(409, 'A paid fine cannot be traced again', 'FINE_ALREADY_PAID');

    if (fine.status === 'Traced' && fine.matched_lesson_id) {
      const existing = getLesson(db, fine.matched_lesson_id);
      return { fine, lesson: existing, already_traced: true, message: `Fine #${fineId} is already traced to lesson #${fine.matched_lesson_id}.` };
    }

    const match = db.prepare(`
      SELECT ls.*, l.full_name AS learner, i.name AS instructor
      FROM lessons ls
      JOIN learners l ON l.id = ls.learner_id
      JOIN instructors i ON i.id = ls.instructor_id
      WHERE ls.vehicle_id = ? AND ls.lesson_date = ?
        AND ls.start_time <= ? AND ls.end_time > ?
        AND ls.status IN ('Scheduled', 'Completed')
      ORDER BY ls.id LIMIT 1
    `).get(fine.vehicle_id, fine.violation_date, fine.violation_time, fine.violation_time);
    if (!match) fail(404, 'No scheduled/completed lesson matches this fine', 'NO_MATCHING_LESSON');

    db.prepare("UPDATE traffic_fines SET matched_lesson_id = ?, status = 'Traced' WHERE id = ?").run(match.id, fineId);
    const message = `Fine #${fineId} traced to ${match.learner} with ${match.instructor} during lesson #${match.id}.`;
    insertNotification(db, 'Learner', match.learner_id, 'Fine_Traced', message);
    insertNotification(db, 'Instructor', match.instructor_id, 'Fine_Traced', message);
    insertNotification(db, 'Owner', null, 'Fine_Traced', message);
    return {
      fine: db.prepare('SELECT * FROM traffic_fines WHERE id = ?').get(fineId),
      lesson: getLesson(db, match.id),
      already_traced: false,
      message,
    };
  })();
  res.json({ id: fineId, ...result });
}));

// ---------------------------------------------------------------------------
// RTO alerts: detailed licence readiness, expiry and upcoming-test information.
// ---------------------------------------------------------------------------
router.get('/rto-alerts', handle((req, res) => {
  const db = getDb();
  const today = todayStr();
  const alerts = [];
  const learners = db.prepare(`
    SELECT lr.*, l.full_name AS learner, c.name AS course_name
    FROM licence_records lr
    JOIN learners l ON l.id = lr.learner_id
    JOIN courses c ON c.id = l.course_id
    ORDER BY l.full_name
  `).all().map((row) => ({
    ...row,
    days_to_eligible: row.test_eligible_date ? daysBetween(today, row.test_eligible_date) : null,
    days_to_expiry: row.ll_expiry_date ? daysBetween(today, row.ll_expiry_date) : null,
  }));

  for (const row of learners) {
    if (row.ll_expiry_date && row.rto_status !== 'Passed') {
      const days = daysBetween(today, row.ll_expiry_date);
      if (days < 0) {
        alerts.push({ type: 'rto_expiry', severity: 'high', title: `${row.learner}'s LL expired`, message: `${row.ll_expiry_date}; renewal is required.` });
      } else if (days <= 14) {
        alerts.push({ type: 'rto_expiry', severity: days <= 7 ? 'high' : 'medium', title: `${row.learner}'s LL expires in ${days} day(s)`, message: `Expiry: ${row.ll_expiry_date}. Book the test before expiry.` });
      }
    }
    if (row.test_eligible_date && row.test_eligible_date <= today && row.rto_status === 'LL Issued') {
      alerts.push({ type: 'rto_ready', severity: 'info', title: `${row.learner} is ready for the RTO test`, message: `30-day wait completed on ${row.test_eligible_date}.` });
    }
    if (row.rto_status === 'Failed') {
      alerts.push({ type: 'rto_failed', severity: 'medium', title: `${row.learner} needs a new test plan`, message: 'Schedule extra lessons and book a new RTO date.' });
    }
  }

  const bookings = db.prepare(`
    SELECT b.*, l.full_name AS learner, v.name AS vehicle_name
    FROM rto_test_bookings b
    JOIN learners l ON l.id = b.learner_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    WHERE b.result = 'Pending' AND b.test_date >= ?
    ORDER BY b.test_date, b.test_time
  `).all(today).map((row) => ({ ...row, days_until_test: daysBetween(today, row.test_date) }));
  for (const booking of bookings) {
    if (booking.days_until_test <= 7) {
      alerts.push({ type: 'rto_test', severity: booking.days_until_test <= 2 ? 'high' : 'info', title: `${booking.learner}'s RTO test is in ${booking.days_until_test} day(s)`, message: `${booking.test_date} ${booking.test_time || ''} · ${booking.vehicle_name || 'vehicle not assigned'}`.trim() });
    }
    if (booking.vehicle_id) {
      const paperIssues = getVehicleDocumentIssues(db, booking.vehicle_id, booking.test_date);
      if (paperIssues.length) {
        alerts.push({
          type: 'vehicle_documents',
          severity: 'high',
          title: `${booking.vehicle_name} papers invalid for RTO booking #${booking.id}`,
          message: `${booking.learner} · ${booking.test_date}: ${paperIssues.map(issueMessage).join('; ')}. Renew the papers or choose another vehicle.`,
          booking_id: booking.id,
          vehicle_id: booking.vehicle_id,
          issues: paperIssues,
        });
      }
    }
  }

  res.json({ today, alerts, learners, bookings });
}));

// ---------------------------------------------------------------------------
// RTO booking and result. The 30-day wait and six-month LL validity are enforced
// on the backend; attempt numbers and notifications are also backend-generated.
// ---------------------------------------------------------------------------
router.post('/rto-bookings', handle((req, res) => {
  const db = getDb();
  const body = req.body || {};
  const result = db.transaction(() => {
    const learnerId = asId(body.learner_id, 'learner_id');
    const testDate = dateValue(body.test_date, 'test_date');
    const testTime = body.test_time ? timeValue(body.test_time, 'test_time') : null;
    const rtoOffice = text(body.rto_office, 'rto_office');
    const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
    if (!learner) fail(404, 'Learner not found', 'LEARNER_NOT_FOUND');
    const licence = db.prepare('SELECT * FROM licence_records WHERE learner_id = ?').get(learnerId);
    if (!licence || !licence.ll_issue_date) fail(409, 'Learner has no issued learner licence', 'LL_NOT_ISSUED');
    if (!['LL Issued', 'Test Booked', 'Failed'].includes(licence.rto_status)) {
      fail(409, `Licence status is ${licence.rto_status}`, 'RTO_NOT_ELIGIBLE');
    }

    const eligible = licence.test_eligible_date || addDaysStr(licence.ll_issue_date, config.RTO_LL_WAIT_DAYS);
    const expiry = licence.ll_expiry_date || addMonthsStr(licence.ll_issue_date, config.LL_VALID_MONTHS);
    if (testDate < eligible) fail(409, `RTO test cannot be before the 30-day eligibility date ${eligible}`, 'RTO_WAIT_NOT_MET');
    if (testDate > expiry) fail(409, `Learner licence expires on ${expiry}; renew before booking`, 'LL_EXPIRED');

    const vehicleId = optionalId(body.vehicle_id, 'vehicle_id') || learner.assigned_vehicle_id;
    if (!vehicleId) fail(400, 'vehicle_id is required when no vehicle is assigned', 'VEHICLE_REQUIRED');
    const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
    if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
    if (vehicle.status !== 'Active' || vehicle.vehicle_type !== 'Car' || !vehicle.dual_control) {
      fail(409, 'RTO test requires an active dual-control car', 'RTO_VEHICLE_UNAVAILABLE');
    }
    if (testTime) {
      const lessonConflict = db.prepare(`
        SELECT id FROM lessons
        WHERE vehicle_id = ? AND lesson_date = ? AND status IN ('Scheduled', 'Completed')
          AND start_time <= ? AND end_time > ?
        LIMIT 1
      `).get(vehicleId, testDate, testTime, testTime);
      if (lessonConflict) fail(409, `Vehicle is already in lesson #${lessonConflict.id} at that time`, 'RTO_VEHICLE_CONFLICT');
      const bookingConflict = db.prepare(`
        SELECT id FROM rto_test_bookings
        WHERE vehicle_id = ? AND test_date = ? AND test_time = ? AND result = 'Pending'
        LIMIT 1
      `).get(vehicleId, testDate, testTime);
      if (bookingConflict) fail(409, `Vehicle already has RTO booking #${bookingConflict.id}`, 'RTO_VEHICLE_CONFLICT');
    }

    assertVehicleDocumentsValid(db, vehicleId, testDate, 'RTO booking');

    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(learner.course_id);
    const attemptNo = db.prepare('SELECT COALESCE(MAX(attempt_no), 0) + 1 AS n FROM rto_test_bookings WHERE learner_id = ?').get(learnerId).n;
    const info = db.prepare(`
      INSERT INTO rto_test_bookings
        (learner_id, licence_record_id, test_date, test_time, rto_office, vehicle_id, attempt_no, govt_fee_paise)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(learnerId, licence.id, testDate, testTime, rtoOffice, vehicleId, attemptNo, course.govt_rto_fee_paise);
    db.prepare("UPDATE licence_records SET rto_status = 'Test Booked', updated_at = ? WHERE id = ?").run(nowLocal(), licence.id);
    const booking = getBooking(db, info.lastInsertRowid);
    const message = `RTO test booked for ${learner.full_name} on ${testDate}${testTime ? ` at ${testTime}` : ''}; attempt ${attemptNo}.`;
    insertNotification(db, 'Learner', learnerId, 'Test_Booked', message);
    insertNotification(db, 'Owner', null, 'Test_Booked', message);
    return { booking, message };
  })();
  res.status(201).json({ id: result.booking.id, ...result });
}));

router.post('/rto-bookings/:id/result', handle((req, res) => {
  const db = getDb();
  const bookingId = asId(req.params.id, 'booking id');
  const resultValue = text(req.body?.result, 'result');
  if (!['Pass', 'Fail'].includes(resultValue)) fail(400, 'result must be Pass or Fail', 'INVALID_RTO_RESULT');
  const result = db.transaction(() => {
    const booking = getBooking(db, bookingId);
    if (!booking) fail(404, 'RTO booking not found', 'RTO_BOOKING_NOT_FOUND');
    if (booking.result !== 'Pending') fail(409, `Booking is already ${booking.result}`, 'RTO_RESULT_ALREADY_RECORDED');
    if (!booking.vehicle_id) fail(409, 'RTO booking has no vehicle assigned', 'RTO_VEHICLE_REQUIRED');
    assertVehicleDocumentsValid(db, booking.vehicle_id, booking.test_date, 'RTO result');
    db.prepare('UPDATE rto_test_bookings SET result = ? WHERE id = ?').run(resultValue, bookingId);
    const licenceStatus = resultValue === 'Pass' ? 'Passed' : 'Failed';
    db.prepare('UPDATE licence_records SET rto_status = ?, updated_at = ? WHERE id = ?').run(licenceStatus, nowLocal(), booking.licence_record_id);
    const followUp = resultValue === 'Pass'
      ? 'Review the learner and offer the next course.'
      : 'Schedule extra lessons and book a new RTO date.';
    const message = `RTO attempt #${bookingId} recorded as ${resultValue} for ${booking.learner}. ${followUp}`;
    insertNotification(db, 'Learner', booking.learner_id, 'Test_Booked', message);
    insertNotification(db, 'Owner', null, 'Test_Booked', message);
    return {
      booking: getBooking(db, bookingId),
      follow_up: followUp,
      message,
    };
  })();
  res.json({ id: bookingId, ...result });
}));

// ---------------------------------------------------------------------------
// Lesson completion and instructor progress notes.
// ---------------------------------------------------------------------------
router.post('/lessons/:id/complete', handle((req, res) => {
  const db = getDb();
  const lessonId = asId(req.params.id, 'lesson id');
  const result = db.transaction(() => {
    const lesson = getLesson(db, lessonId);
    if (!lesson) fail(404, 'Lesson not found', 'LESSON_NOT_FOUND');
    if (lesson.status !== 'Scheduled') fail(409, `Only a Scheduled lesson can be completed; it is ${lesson.status}`, 'LESSON_NOT_COMPLETABLE');
    // Lesson times are India time (UTC+05:30).
    const startsAt = Date.parse(`${lesson.lesson_date}T${lesson.start_time}:00Z`)
      - config.SCHOOL_UTC_OFFSET_MINUTES * 60000;
    if (startsAt > Date.now()) fail(409, 'This lesson has not started yet', 'LESSON_NOT_STARTED');

    db.prepare("UPDATE lessons SET status = 'Completed' WHERE id = ?").run(lessonId);
    if (lesson.lesson_type === 'Extra') {
      createInvoice(db, { learnerId: lesson.learner_id, courseId: lesson.course_id, extraPaise: lesson.fee_paise });
    } else {
      db.prepare(`
        UPDATE learners
        SET lessons_completed = lessons_completed + 1,
            lessons_remaining = MAX(lessons_remaining - 1, 0)
        WHERE id = ?
      `).run(lesson.learner_id);
    }
    return {
      lesson: getLesson(db, lessonId),
      learner: getLearner(db, lesson.learner_id),
      message: `Lesson #${lessonId} marked Completed; the course countdown was updated on the server.`,
    };
  })();
  res.json({ id: lessonId, ...result });
}));

router.post('/lessons/:id/progress', handle((req, res) => {
  const db = getDb();
  const lessonId = asId(req.params.id, 'lesson id');
  const body = req.body || {};
  const result = db.transaction(() => {
    const lesson = getLesson(db, lessonId);
    if (!lesson) fail(404, 'Lesson not found', 'LESSON_NOT_FOUND');
    if (lesson.status !== 'Completed') fail(409, 'Complete the lesson before adding progress notes', 'LESSON_NOT_COMPLETED');
    const info = db.prepare(`
      INSERT INTO lesson_progress_notes
        (lesson_id, learner_id, instructor_id, steering_rating, reverse_parking_rating, hill_start_rating, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      lessonId, lesson.learner_id, lesson.instructor_id,
      rating(body.steering_rating, 'steering_rating'),
      rating(body.reverse_parking_rating, 'reverse_parking_rating'),
      rating(body.hill_start_rating, 'hill_start_rating'),
      optionalText(body.notes, 'notes'),
    );
    const note = db.prepare(`
      SELECT n.*, l.full_name AS learner, i.name AS instructor
      FROM lesson_progress_notes n
      JOIN learners l ON l.id = n.learner_id
      JOIN instructors i ON i.id = n.instructor_id
      WHERE n.id = ?
    `).get(info.lastInsertRowid);
    return { note, message: `Progress note saved for ${lesson.learner}.` };
  })();
  res.status(201).json({ id: result.note.id, ...result });
}));

// ---------------------------------------------------------------------------
// Payments: amount is converted to paise on the backend. The invoice-total
// threshold rule is enforced here; invoice status is recalculated from all
// payments and overpayment is rejected.
// ---------------------------------------------------------------------------
router.post('/payments', handle((req, res) => {
  const db = getDb();
  const body = req.body || {};
  const invoiceId = asId(body.invoice_id, 'invoice_id');
  const method = text(body.method, 'method');
  if (!['Cash', 'Card', 'UPI'].includes(method)) fail(400, 'method must be Cash, Card or UPI', 'INVALID_PAYMENT_METHOD');
  let amountPaise;
  if (body.amount_paise !== undefined) {
    amountPaise = Number(body.amount_paise);
  } else {
    amountPaise = toPaise(text(body.amount_inr, 'amount_inr'));
  }
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) fail(400, 'Payment amount must be greater than zero', 'INVALID_PAYMENT_AMOUNT');

  const result = db.transaction(() => {
    const invoice = getInvoice(db, invoiceId);
    if (!invoice) fail(404, 'Invoice not found', 'INVOICE_NOT_FOUND');
    const paid = db.prepare('SELECT COALESCE(SUM(amount_paise), 0) AS n FROM payments WHERE invoice_id = ?').get(invoiceId).n;
    const requirement = getPaymentRequirement(invoice.total_paise, paid);
    const balance = requirement.balance_paise;
    if (amountPaise > balance) {
      fail(409, `Payment exceeds the outstanding balance of ${formatINR(balance)}`, 'PAYMENT_EXCEEDS_BALANCE', { balance_paise: balance });
    }
    if (requirement.payment_rule === FULL_REMAINING_REQUIRED && amountPaise !== balance) {
      fail(
        409,
        `The outstanding balance is at most 50% of the invoice total; pay the full remaining ${formatINR(balance)}`,
        'FULL_REMAINING_PAYMENT_REQUIRED',
        { balance_paise: balance, minimum_payment_paise: requirement.minimum_payment_paise },
      );
    }
    if (requirement.payment_rule !== FULL_REMAINING_REQUIRED && amountPaise < requirement.minimum_payment_paise) {
      fail(
        409,
        `Partial payment must be at least ${formatINR(requirement.minimum_payment_paise)} (50% of the invoice total)`,
        'MINIMUM_PAYMENT_REQUIRED',
        { balance_paise: balance, minimum_payment_paise: requirement.minimum_payment_paise },
      );
    }
    const info = db.prepare(`
      INSERT INTO payments (invoice_id, amount_paise, method, paid_at, note)
      VALUES (?, ?, ?, ?, ?)
    `).run(invoiceId, amountPaise, method, nowLocal(), optionalText(body.note, 'note'));
    const newPaid = paid + amountPaise;
    const status = newPaid >= invoice.total_paise ? 'Paid' : 'Partial';
    db.prepare('UPDATE invoices SET status = ? WHERE id = ?').run(status, invoiceId);
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(info.lastInsertRowid);
    const nextRequirement = getPaymentRequirement(invoice.total_paise, newPaid);
    return {
      payment,
      invoice: getInvoice(db, invoiceId),
      balance_paise: nextRequirement.balance_paise,
      payment_requirement: nextRequirement,
      message: `${formatINR(amountPaise)} payment recorded via ${method}; ${formatINR(nextRequirement.balance_paise)} remaining.`,
    };
  })();
  res.status(201).json({ id: result.payment.id, ...result });
}));

module.exports = router;
