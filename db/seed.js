// ============================================================================
// db/seed.js — realistic FirstGear demo data (v2, 19 tables).
//
// Runs only on an EMPTY database, inside one transaction. Every date is
// relative to "today" (next Monday, 30 days ago, ...) so the demo always looks
// live: the 7 AM Monday rush is always in the future, and the "insurance
// expiring soon" / "LL expiring soon" alerts always fire.
// ============================================================================
const config = require('../config');
const {
  todayStr, nextMonday, addDaysStr, addMonthsStr, timeAfter, toPaise, nowLocal, nextInvoiceNo,
} = require('./helpers');

function seedDatabase(db) {
  const seed = db.transaction(() => {
    const today = todayStr();
    const monday = todayStr(nextMonday());
    const now = nowLocal();
    const d = (n) => addDaysStr(today, n);          // n days from today
    const m = (n) => addMonthsStr(today, n);        // n months from today

    // =======================================================================
    // 1. COURSES — the 4 products. govt_rto_fee is non-taxable.
    // =======================================================================
    const insertCourse = db.prepare(`
      INSERT INTO courses
        (code, name, vehicle_type, total_lessons, lesson_minutes, base_fee_paise,
         govt_rto_fee_paise, includes_pickup, includes_simulator, includes_licence_assistance, description)
      VALUES
        (@code, @name, @vehicle_type, @total_lessons, @lesson_minutes, @base_fee_paise,
         @govt_rto_fee_paise, @includes_pickup, @includes_simulator, @includes_licence_assistance, @description)`);

    const courses = [
      { code: 'TW', name: 'Two-Wheeler', vehicle_type: 'Scooter', total_lessons: 10, lesson_minutes: 30, base_fee_paise: toPaise(3500), govt_rto_fee_paise: 0, includes_pickup: 0, includes_simulator: 0, includes_licence_assistance: 0, description: '10 riding lessons of 30 minutes on a scooter + road signs class' },
      { code: 'CL', name: 'Car Learner', vehicle_type: 'Car', total_lessons: 20, lesson_minutes: 45, base_fee_paise: toPaise(7500), govt_rto_fee_paise: 0, includes_pickup: 1, includes_simulator: 1, includes_licence_assistance: 0, description: '20 driving lessons of 45 minutes in a dual-control car, home pick-up, theory classes and 4 simulator sessions' },
      { code: 'C+L', name: 'Car + Licence', vehicle_type: 'Car', total_lessons: 20, lesson_minutes: 45, base_fee_paise: toPaise(10500), govt_rto_fee_paise: toPaise(1200), includes_pickup: 1, includes_simulator: 1, includes_licence_assistance: 1, description: 'Everything in Car Learner + licence form assistance, RTO test booking and the school car on test day' },
      { code: 'RF', name: 'Refresher', vehicle_type: 'Car', total_lessons: 1, lesson_minutes: 60, base_fee_paise: toPaise(700), govt_rto_fee_paise: 0, includes_pickup: 0, includes_simulator: 0, includes_licence_assistance: 0, description: 'One-hour confidence-building lesson for licence holders' },
    ];
    const courseId = {};
    for (const c of courses) courseId[c.code] = insertCourse.run(c).lastInsertRowid;

    // =======================================================================
    // 2. INSTRUCTORS — 10 staff. 6 morning, 4 evening; 4 women.
    // =======================================================================
    const insertInstructor = db.prepare(`
      INSERT INTO instructors (name, phone, gender, shift, shift_start, shift_end, hourly_rate_paise, active)
      VALUES (@name, @phone, @gender, @shift, @shift_start, @shift_end, @hourly_rate_paise, @active)`);

    const instructors = [
      { name: 'Priya Shinde',    phone: '98220 11001', gender: 'Female', shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_paise: toPaise(300), active: 1 },
      { name: 'Rahul Patil',     phone: '98220 11002', gender: 'Male',   shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_paise: toPaise(300), active: 1 },
      { name: 'Sneha Kulkarni',  phone: '98220 11003', gender: 'Female', shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_paise: toPaise(300), active: 1 },
      { name: 'Vikram Jadhav',   phone: '98220 11004', gender: 'Male',   shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_paise: toPaise(280), active: 1 },
      { name: 'Nikhil Pawar',    phone: '98220 11005', gender: 'Male',   shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_paise: toPaise(280), active: 1 },
      { name: 'Suresh Mane',     phone: '98220 11006', gender: 'Male',   shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_paise: toPaise(280), active: 1 },
      { name: 'Amit Deshmukh',   phone: '98220 11007', gender: 'Male',   shift: 'Evening', shift_start: '14:00', shift_end: '22:00', hourly_rate_paise: toPaise(300), active: 1 },
      { name: 'Kavita Joshi',    phone: '98220 11008', gender: 'Female', shift: 'Evening', shift_start: '14:00', shift_end: '22:00', hourly_rate_paise: toPaise(320), active: 1 },
      { name: 'Sandeep Bhosale', phone: '98220 11009', gender: 'Male',   shift: 'Evening', shift_start: '14:00', shift_end: '22:00', hourly_rate_paise: toPaise(300), active: 1 },
      { name: 'Pooja Nair',      phone: '98220 11010', gender: 'Female', shift: 'Evening', shift_start: '14:00', shift_end: '22:00', hourly_rate_paise: toPaise(320), active: 1 },
    ];
    const instructorId = {};
    for (const i of instructors) instructorId[i.name] = insertInstructor.run(i).lastInsertRowid;

    // =======================================================================
    // 3. INSTRUCTOR LEAVES — the scheduler must treat these as unavailable.
    // =======================================================================
    const insertLeave = db.prepare(`
      INSERT INTO instructor_leaves (instructor_id, start_date, end_date, reason, status)
      VALUES (@instructor_id, @start_date, @end_date, @reason, @status)`);
    const leaves = [
      { ins: 'Amit Deshmukh',   start: d(10), end: d(12), reason: 'Family function', status: 'Approved' },
      { ins: 'Priya Shinde',    start: d(20), end: d(21), reason: 'Medical leave',   status: 'Pending'  },
    ];
    for (const l of leaves) {
      insertLeave.run({ instructor_id: instructorId[l.ins], start_date: l.start, end_date: l.end, reason: l.reason, status: l.status });
    }

    // =======================================================================
    // 4. VEHICLES — 12 cars + 6 scooters. Car 7 Active (Phase 4 breaks it).
    // =======================================================================
    const insertVehicle = db.prepare(`
      INSERT INTO vehicles (name, vehicle_type, registration_no, status, dual_control, assigned_instructor_id)
      VALUES (@name, @vehicle_type, @registration_no, @status, @dual_control, @assigned_instructor_id)`);

    const vehicleId = { Car: {}, Scooter: {} };
    for (let i = 1; i <= 12; i++) {
      const row = {
        name: `Car ${i}`,
        vehicle_type: 'Car',
        registration_no: `MH12 FG ${1000 + i}`,
        status: i === 12 ? 'Service' : 'Active',
        dual_control: 1,
        assigned_instructor_id: null,
      };
      vehicleId.Car[row.name] = insertVehicle.run(row).lastInsertRowid;
    }
    for (let i = 1; i <= 6; i++) {
      const row = {
        name: `Scooter ${i}`,
        vehicle_type: 'Scooter',
        registration_no: `MH12 FG ${2000 + i}`,
        status: 'Active',
        dual_control: 0,
        assigned_instructor_id: null,
      };
      vehicleId.Scooter[row.name] = insertVehicle.run(row).lastInsertRowid;
    }

    // =======================================================================
    // 5. VEHICLE DOCUMENTS — insurance / PUC / RC with expiry dates.
    //    Car 7 insurance expires in 12 days -> the dashboard urgent alert.
    // =======================================================================
    const insertVehicleDoc = db.prepare(`
      INSERT INTO vehicle_documents (vehicle_id, doc_type, policy_number, expiry_date, start_date)
      VALUES (@vehicle_id, @doc_type, @policy_number, @expiry_date, @start_date)`);
    const allVehicles = [
      ...Object.entries(vehicleId.Car).map(([name, id]) => ({ name, id, type: 'Car' })),
      ...Object.entries(vehicleId.Scooter).map(([name, id]) => ({ name, id, type: 'Scooter' })),
    ];
    for (const v of allVehicles) {
      const insurance = v.name === 'Car 7' ? d(12) : (v.name === 'Car 3' ? d(5) : (v.type === 'Car' ? m(5) : m(3)));
      insertVehicleDoc.run({ vehicle_id: v.id, doc_type: 'Insurance', policy_number: `POL-${v.name.replace(' ', '')}-INS`, expiry_date: insurance, start_date: m(-12) });
      insertVehicleDoc.run({ vehicle_id: v.id, doc_type: 'PUC',       policy_number: `PUC-${v.name.replace(' ', '')}`,      expiry_date: m(6),  start_date: m(-6) });
      insertVehicleDoc.run({ vehicle_id: v.id, doc_type: 'RC',        policy_number: `RC-${v.name.replace(' ', '')}`, expiry_date: m(24), start_date: m(-24) });
    }

    // =======================================================================
    // 6. ENQUIRIES — the CRM pipeline. `learnerIdx` marks which learner a
    //    converted enquiry became (zero-re-entry link).
    // =======================================================================
    const insertEnquiry = db.prepare(`
      INSERT INTO enquiries
        (full_name, phone, email, interested_course_id, vehicle_interest, has_learner_licence,
         preferred_time, pickup_required, pickup_address, woman_instructor_pref, source, status, notes)
      VALUES
        (@full_name, @phone, @email, @interested_course_id, @vehicle_interest, @has_learner_licence,
         @preferred_time, @pickup_required, @pickup_address, @woman_instructor_pref, @source, @status, @notes)`);

    const enquiryRows = [
      { name: 'Rutuja Mane',     phone: '98220 30001', course: 'TW',  interest: 'Scooter', ll: 0, time: 'Morning', pickup: 0, woman: 0, source: 'WhatsApp', status: 'New',          notes: 'Asked about scooter batch timing',  learnerIdx: null },
      { name: 'Aditya Kulkarni', phone: '98220 30002', course: 'CL',  interest: 'Car',     ll: 0, time: 'Evening', pickup: 1, woman: 0, source: 'Call',      status: 'Contacted',   notes: 'Wants a trial lesson first',      learnerIdx: null },
      { name: 'Sana Sheikh',     phone: '98220 30003', course: 'C+L', interest: 'Car',     ll: 0, time: 'Morning', pickup: 1, woman: 1, source: 'Walk-in',   status: 'New',          notes: 'Prefers a woman instructor',      learnerIdx: null },
      { name: 'Dev Patel',       phone: '98220 30004', course: 'RF',  interest: 'Car',     ll: 1, time: 'Evening', pickup: 0, woman: 0, source: 'Website',   status: 'Trial Booked', notes: 'Already has a licence',          learnerIdx: null },
      { name: 'Aarav Sharma',    phone: '98220 20001', course: 'CL',  interest: 'Car',     ll: 0, time: 'Morning', pickup: 1, woman: 0, source: 'Call',      status: 'Converted',   notes: 'Joined Car Learner',             learnerIdx: 0 },
      { name: 'Diya Kulkarni',   phone: '98220 20002', course: 'C+L', interest: 'Car',     ll: 0, time: 'Morning', pickup: 1, woman: 1, source: 'WhatsApp',  status: 'Converted',   notes: 'Joined Car + Licence',           learnerIdx: 1 },
      { name: 'Om Yadav',        phone: '98220 30005', course: 'TW',  interest: 'Scooter', ll: 0, time: 'Morning', pickup: 0, woman: 0, source: 'Call',      status: 'Lost',        notes: 'Moved to another city',          learnerIdx: null },
      { name: 'Ishan Patil',     phone: '98220 20007', course: 'C+L', interest: 'Car',     ll: 0, time: 'Evening', pickup: 0, woman: 0, source: 'Walk-in',   status: 'Converted',   notes: 'Completed and passed',            learnerIdx: 6 },
      { name: 'Sara Khan',       phone: '98220 20008', course: 'CL',  interest: 'Car',     ll: 0, time: 'Evening', pickup: 1, woman: 1, source: 'Reference', status: 'Converted',   notes: 'Joined Car Learner',             learnerIdx: 7 },
      { name: 'Yash Thakur',     phone: '98220 20009', course: 'TW',  interest: 'Scooter', ll: 0, time: 'Morning', pickup: 0, woman: 0, source: 'WhatsApp',  status: 'Converted',   notes: 'Completed Two-Wheeler',          learnerIdx: 8 },
    ];
    const enquiryIdByLearner = {};
    enquiryRows.forEach((e, idx) => {
      const info = insertEnquiry.run({
        full_name: e.name, phone: e.phone, email: null,
        interested_course_id: courseId[e.course], vehicle_interest: e.interest,
        has_learner_licence: e.ll, preferred_time: e.time,
        pickup_required: e.pickup, pickup_address: e.pickup ? 'Pune' : null,
        woman_instructor_pref: e.woman, source: e.source, status: e.status, notes: e.notes,
      });
      if (e.learnerIdx !== null) enquiryIdByLearner[e.learnerIdx] = info.lastInsertRowid;
    });

    // =======================================================================
    // 7. LEARNERS — 10 learners across all 4 courses.
    // =======================================================================
    const insertLearner = db.prepare(`
      INSERT INTO learners
        (enquiry_id, full_name, phone, email, address, date_of_birth, course_id, join_date,
         total_lessons, lessons_completed, lessons_remaining, pickup_required, pickup_address,
         woman_instructor_pref, assigned_instructor_id, assigned_vehicle_id, status)
      VALUES
        (@enquiry_id, @full_name, @phone, @email, @address, @date_of_birth, @course_id, @join_date,
         @total_lessons, @lessons_completed, @lessons_remaining, @pickup_required, @pickup_address,
         @woman_instructor_pref, @assigned_instructor_id, @assigned_vehicle_id, @status)`);

    const learnerRows = [
      { full_name: 'Aarav Sharma',  phone: '98220 20001', email: 'aarav@example.com',  address: 'Kothrud, Pune',     dob: '2007-04-12', course: 'CL',  join: d(-60),  total: 20, done: 6,  remaining: 14, pickup: 1, woman: 0, ins: 'Rahul Patil',     veh: 'Car 1',    status: 'Enrolled' },
      { full_name: 'Diya Kulkarni', phone: '98220 20002', email: 'diya@example.com',   address: 'Baner, Pune',       dob: '2006-11-03', course: 'C+L', join: d(-55),  total: 20, done: 4,  remaining: 16, pickup: 1, woman: 1, ins: 'Sneha Kulkarni',  veh: 'Car 2',    status: 'Enrolled' },
      { full_name: 'Kabir Singh',   phone: '98220 20003', email: 'kabir@example.com',  address: 'Hinjewadi, Pune',   dob: '2008-01-25', course: 'CL',  join: d(-90),  total: 20, done: 12, remaining: 8,  pickup: 0, woman: 0, ins: 'Vikram Jadhav',   veh: 'Car 3',    status: 'Enrolled' },
      { full_name: 'Meera Joshi',   phone: '98220 20004', email: 'meera@example.com',  address: 'Viman Nagar, Pune', dob: '1999-06-14', course: 'RF',  join: d(-12),  total: 1,  done: 0,  remaining: 1,  pickup: 0, woman: 0, ins: 'Nikhil Pawar',    veh: 'Car 4',    status: 'Enrolled' },
      { full_name: 'Rohan Verma',   phone: '98220 20005', email: 'rohan@example.com',  address: 'Kharadi, Pune',     dob: '2007-09-08', course: 'TW',  join: d(-20),  total: 10, done: 2,  remaining: 8,  pickup: 0, woman: 0, ins: 'Priya Shinde',    veh: 'Scooter 1', status: 'Enrolled' },
      { full_name: 'Ananya Rao',    phone: '98220 20006', email: 'ananya@example.com', address: 'Wagholi, Pune',     dob: '2006-02-19', course: 'TW',  join: d(-35),  total: 10, done: 5,  remaining: 5,  pickup: 0, woman: 0, ins: 'Suresh Mane',     veh: 'Scooter 2', status: 'Enrolled' },
      { full_name: 'Ishan Patil',   phone: '98220 20007', email: 'ishan@example.com',  address: 'Aundh, Pune',       dob: '2005-12-01', course: 'C+L', join: d(-220), total: 20, done: 20, remaining: 0,  pickup: 0, woman: 0, ins: 'Amit Deshmukh',   veh: 'Car 5',    status: 'Completed' },
      { full_name: 'Sara Khan',     phone: '98220 20008', email: 'sara@example.com',   address: 'Kondhwa, Pune',     dob: '2007-07-22', course: 'CL',  join: d(-70),  total: 20, done: 10, remaining: 10, pickup: 1, woman: 1, ins: 'Kavita Joshi',    veh: 'Car 6',    status: 'Enrolled' },
      { full_name: 'Yash Thakur',   phone: '98220 20009', email: 'yash@example.com',   address: 'Hadapsar, Pune',    dob: '2006-05-30', course: 'TW',  join: d(-140), total: 10, done: 10, remaining: 0,  pickup: 0, woman: 0, ins: 'Pooja Nair',      veh: 'Scooter 3', status: 'Completed' },
      { full_name: 'Navya Desai',   phone: '98220 20010', email: 'navya@example.com',  address: 'Deccan, Pune',      dob: '2008-03-17', course: 'CL',  join: d(-15),  total: 20, done: 3,  remaining: 17, pickup: 1, woman: 0, ins: 'Sandeep Bhosale', veh: 'Car 7',    status: 'Enrolled' },
    ];
    const learnerId = [];
    learnerRows.forEach((l, idx) => {
      const info = insertLearner.run({
        enquiry_id: enquiryIdByLearner[idx] || null,
        full_name: l.full_name, phone: l.phone, email: l.email, address: l.address,
        date_of_birth: l.dob, course_id: courseId[l.course], join_date: l.join,
        total_lessons: l.total, lessons_completed: l.done, lessons_remaining: l.remaining,
        pickup_required: l.pickup, pickup_address: l.pickup ? l.address : null,
        woman_instructor_pref: l.woman,
        assigned_instructor_id: instructorId[l.ins],
        assigned_vehicle_id: vehicleId[l.veh.split(' ')[0]][l.veh],
        status: l.status,
      });
      learnerId.push(info.lastInsertRowid);
    });

    // =======================================================================
    // 8. DOCUMENTS — the learner's document checklist.
    // =======================================================================
    const insertDoc = db.prepare(`
      INSERT INTO documents (learner_id, doc_type, file_path, verified, uploaded_at)
      VALUES (@learner_id, @doc_type, @file_path, @verified, @uploaded_at)`);
    const docRows = [
      { li: 0, type: 'Aadhaar Card',  verified: 1, when: d(-60) },
      { li: 0, type: 'Passport Photo', verified: 1, when: d(-60) },
      { li: 0, type: "Learner's Licence", verified: 0, when: d(-10) },
      { li: 1, type: 'Aadhaar Card',  verified: 1, when: d(-55) },
      { li: 1, type: "Learner's Licence", verified: 1, when: d(-50) },
      { li: 7, type: 'Aadhaar Card',  verified: 1, when: d(-70) },
      { li: 7, type: 'Address Proof', verified: 0, when: d(-68) },
      { li: 9, type: 'Aadhaar Card',  verified: 1, when: d(-15) },
      { li: 9, type: "Learner's Licence", verified: 1, when: d(-8) },
    ];
    for (const doc of docRows) {
      insertDoc.run({
        learner_id: learnerId[doc.li], doc_type: doc.type,
        file_path: `uploads/docs/${learnerId[doc.li]}-${doc.type.replace(/[^a-z]/gi, '_').toLowerCase()}.pdf`,
        verified: doc.verified, uploaded_at: `${doc.when} 10:00:00`,
      });
    }

    // =======================================================================
    // 9. LICENCE RECORDS — LL lifecycle. Sara expires in ~5 days (alert demo).
    // =======================================================================
    const insertLicence = db.prepare(`
      INSERT INTO licence_records
        (learner_id, ll_number, ll_issue_date, test_eligible_date, ll_expiry_date, rto_status, remarks)
      VALUES
        (@learner_id, @ll_number, @ll_issue_date, @test_eligible_date, @ll_expiry_date, @rto_status, @remarks)`);
    const licenceRows = [
      { i: 0, status: 'Docs Pending', issue: null,     remarks: 'LL not yet applied' },
      { i: 1, status: 'Test Booked',  issue: d(-50),   remarks: 'LL issued; RTO test booked' },
      { i: 2, status: 'LL Issued',    issue: d(-20),   remarks: 'Waiting for 30-day eligibility' },
      { i: 3, status: 'Passed',       issue: d(-1100), remarks: 'Licence holder (refresher)' },
      { i: 4, status: 'Docs Pending', issue: null,     remarks: 'LL not yet applied' },
      { i: 5, status: 'LL Issued',    issue: d(-5),    remarks: 'LL just issued' },
      { i: 6, status: 'Passed',       issue: d(-900),  remarks: 'Passed on first attempt' },
      { i: 7, status: 'Test Booked',  issue: d(-175),  remarks: 'LL expires in ~5 days!' },
      { i: 8, status: 'Passed',       issue: d(-800),  remarks: 'Already licensed' },
      { i: 9, status: 'LL Issued',    issue: d(-8),    remarks: 'Eligible in ~22 days' },
    ];
    const licenceId = [];
    for (const r of licenceRows) {
      const info = insertLicence.run({
        learner_id: learnerId[r.i],
        ll_number: r.issue ? `MH02LL${100000 + r.i}` : null,
        ll_issue_date: r.issue,
        test_eligible_date: r.issue ? addDaysStr(r.issue, config.RTO_LL_WAIT_DAYS) : null,
        ll_expiry_date: r.issue ? addMonthsStr(r.issue, config.LL_VALID_MONTHS) : null,
        rto_status: r.status,
        remarks: r.remarks,
      });
      licenceId.push(info.lastInsertRowid);
    }

    // =======================================================================
    // 10. RTO TEST BOOKINGS — past pass + two upcoming tests.
    // =======================================================================
    const insertBooking = db.prepare(`
      INSERT INTO rto_test_bookings
        (learner_id, licence_record_id, test_date, test_time, rto_office, vehicle_id, attempt_no, result, govt_fee_paise)
      VALUES
        (@learner_id, @licence_record_id, @test_date, @test_time, @rto_office, @vehicle_id, @attempt_no, @result, @govt_fee_paise)`);
    const bookingRows = [
      { i: 1, date: d(3),    time: '10:30', office: 'Shivajinagar RTO', veh: 'Car 2', attempt: 1, result: 'Pending' },
      { i: 7, date: d(1),    time: '09:00', office: 'Shivajinagar RTO', veh: 'Car 6', attempt: 1, result: 'Pending' },
      { i: 6, date: d(-120), time: '11:15', office: 'Shivajinagar RTO', veh: 'Car 5', attempt: 1, result: 'Pass' },
      { i: 3, date: d(-400), time: '14:00', office: 'Shivajinagar RTO', veh: 'Car 4', attempt: 1, result: 'Pass' },
    ];
    for (const b of bookingRows) {
      insertBooking.run({
        learner_id: learnerId[b.i], licence_record_id: licenceId[b.i],
        test_date: b.date, test_time: b.time, rto_office: b.office,
        vehicle_id: vehicleId[b.veh.split(' ')[0]][b.veh],
        attempt_no: b.attempt, result: b.result, govt_fee_paise: toPaise(1200),
      });
    }

    // =======================================================================
    // 11. LESSONS — the "7 AM Monday rush" + other slots. Zero overlaps.
    // =======================================================================
    const insertLesson = db.prepare(`
      INSERT INTO lessons
        (learner_id, course_id, instructor_id, vehicle_id, lesson_date, start_time, end_time,
         lesson_type, pickup_required, pickup_address, fee_paise, status, chargeable, cancellation_hours_before)
      VALUES
        (@learner_id, @course_id, @instructor_id, @vehicle_id, @lesson_date, @start_time, @end_time,
         @lesson_type, @pickup_required, @pickup_address, @fee_paise, @status, @chargeable, @cancellation_hours_before)`);

    const courseMinutes = { TW: 30, CL: 45, 'C+L': 45, RF: 60 };
    const lessonRows = [
      // --- Monday 07:00 rush: 6 lessons, 6 different instructors/vehicles ---
      { li: 0, ins: 'Rahul Patil',     veh: 'Car 1',     date: monday, start: '07:00', type: 'Course', pickup: 1 },
      { li: 1, ins: 'Sneha Kulkarni',  veh: 'Car 2',     date: monday, start: '07:00', type: 'Course', pickup: 1 },
      { li: 2, ins: 'Vikram Jadhav',   veh: 'Car 3',     date: monday, start: '07:00', type: 'Course', pickup: 0 },
      { li: 3, ins: 'Nikhil Pawar',    veh: 'Car 4',     date: monday, start: '07:00', type: 'Course', pickup: 0 },
      { li: 4, ins: 'Priya Shinde',    veh: 'Scooter 1', date: monday, start: '07:00', type: 'Course', pickup: 0 },
      { li: 5, ins: 'Suresh Mane',     veh: 'Scooter 2', date: monday, start: '07:00', type: 'Course', pickup: 0 },
      // --- Monday evening (Navya uses Car 7) ---
      { li: 7, ins: 'Kavita Joshi',    veh: 'Car 6',     date: monday, start: '18:00', type: 'Course', pickup: 1 },
      { li: 9, ins: 'Sandeep Bhosale', veh: 'Car 7',     date: monday, start: '18:30', type: 'Course', pickup: 1 },
      // --- Tuesday morning ---
      { li: 0, ins: 'Rahul Patil',     veh: 'Car 1',     date: d(1),   start: '07:00', type: 'Course', pickup: 1 },
      { li: 1, ins: 'Sneha Kulkarni',  veh: 'Car 2',     date: d(1),   start: '08:00', type: 'Course', pickup: 1 },
      // --- Today (keeps the dashboard alive) ---
      { li: 5, ins: 'Pooja Nair',      veh: 'Scooter 2', date: today,  start: '18:00', type: 'Course', pickup: 0 },
      // --- Completed yesterday + its progress note ---
      { li: 0, ins: 'Rahul Patil',     veh: 'Car 1',     date: d(-1),  start: '07:00', type: 'Course', pickup: 1, status: 'Completed' },
      // --- Cancelled >3h before: free, so it must NOT block the scheduler ---
      { li: 2, ins: 'Vikram Jadhav',   veh: 'Car 3',     date: d(1),   start: '09:00', type: 'Course', pickup: 0, status: 'Cancelled', chargeable: 0, hoursBefore: 26 },
      // --- EXTRA lesson (₹450), different day/instructor/vehicle ---
      { li: 0, ins: 'Vikram Jadhav',   veh: 'Car 3',     date: d(3),   start: '07:00', type: 'Extra',  pickup: 1 },
    ];
    for (const l of lessonRows) {
      const learner = learnerRows[l.li];
      insertLesson.run({
        learner_id: learnerId[l.li],
        course_id: courseId[learner.course],
        instructor_id: instructorId[l.ins],
        vehicle_id: vehicleId[l.veh.split(' ')[0]][l.veh],
        lesson_date: l.date,
        start_time: l.start,
        end_time: timeAfter(l.start, courseMinutes[learner.course]),
        lesson_type: l.type,
        pickup_required: l.pickup,
        pickup_address: l.pickup ? learner.address : null,
        fee_paise: l.type === 'Extra' ? config.EXTRA_LESSON_FEE_PAISE : 0,
        status: l.status || 'Scheduled',
        chargeable: l.chargeable === undefined ? 1 : l.chargeable,
        cancellation_hours_before: l.hoursBefore === undefined ? null : l.hoursBefore,
      });
    }

    // =======================================================================
    // 12. PROGRESS NOTE — report card for the completed lesson.
    // =======================================================================
    const completed = db.prepare(
      "SELECT id FROM lessons WHERE learner_id = ? AND status = 'Completed' LIMIT 1"
    ).get(learnerId[0]);
    db.prepare(`
      INSERT INTO lesson_progress_notes
        (lesson_id, learner_id, instructor_id, steering_rating, reverse_parking_rating, hill_start_rating, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      completed.id, learnerId[0], instructorId['Rahul Patil'], 4, 3, 2,
      'Steering is confident. Reverse parking needs alignment practice; hill start still stalls. Substitute instructor: focus on clutch control.'
    );

    // =======================================================================
    // 13. MOCK TEST ATTEMPTS — who is ready for the real RTO test.
    // =======================================================================
    const insertMock = db.prepare(`
      INSERT INTO mock_test_attempts (learner_id, score, total_questions, passed, attempted_at)
      VALUES (@learner_id, @score, @total_questions, @passed, @attempted_at)`);
    const mockRows = [
      { li: 0, score: 38, total: 50, passed: 1, when: d(-2) },
      { li: 2, score: 29, total: 50, passed: 0, when: d(-1) },
      { li: 1, score: 44, total: 50, passed: 1, when: d(-4) },
      { li: 7, score: 41, total: 50, passed: 1, when: d(-6) },
      { li: 9, score: 33, total: 50, passed: 0, when: d(-3) },
    ];
    for (const t of mockRows) {
      insertMock.run({ learner_id: learnerId[t.li], score: t.score, total_questions: t.total, passed: t.passed, attempted_at: `${t.when} 19:00:00` });
    }

    // =======================================================================
    // 14. MAINTENANCE LOGS — services, insurance, and Car 12's clutch repair.
    // =======================================================================
    const insertMaint = db.prepare(`
      INSERT INTO maintenance_logs (vehicle_id, log_type, log_date, cost_paise, odometer_km, next_due_date, resolved, description)
      VALUES (@vehicle_id, @log_type, @log_date, @cost_paise, @odometer_km, @next_due_date, @resolved, @description)`);
    const maintRows = [
      { veh: 'Car 7',     type: 'Routine Service',    date: d(-95), cost: toPaise(4500), odo: 48200, due: d(85),  resolved: 1, desc: 'Oil, filters and brake pads replaced' },
      { veh: 'Car 3',     type: 'Insurance Renewal',  date: d(-30), cost: toPaise(8500), odo: 39100, due: null,    resolved: 1, desc: 'Comprehensive insurance renewed' },
      { veh: 'Scooter 1', type: 'Routine Service',    date: d(-60), cost: toPaise(1200), odo: 12400, due: d(30),  resolved: 1, desc: 'Chain and sprocket check' },
      { veh: 'Car 12',    type: 'Repair',             date: d(-2),  cost: toPaise(9000), odo: 61800, due: null,    resolved: 0, desc: 'Clutch replacement — currently in garage' },
      { veh: 'Car 5',     type: 'PUC',                date: d(-20), cost: toPaise(600),  odo: 44900, due: m(6),   resolved: 1, desc: 'PUC certificate renewed' },
    ];
    for (const r of maintRows) {
      insertMaint.run({
        vehicle_id: vehicleId[r.veh.split(' ')[0]][r.veh], log_type: r.type, log_date: r.date,
        cost_paise: r.cost, odometer_km: r.odo, next_due_date: r.due, resolved: r.resolved, description: r.desc,
      });
    }

    // =======================================================================
    // 15. FUEL LOGS — cost-per-vehicle for the owner's monthly review.
    // =======================================================================
    const insertFuel = db.prepare(`
      INSERT INTO fuel_logs (vehicle_id, log_date, litres, cost_paise, odometer_reading)
      VALUES (@vehicle_id, @log_date, @litres, @cost_paise, @odometer_reading)`);
    const fuelRows = [
      { veh: 'Car 1',    date: d(-10), litres: 30.0, cost: toPaise(3000), odo: 25400 },
      { veh: 'Car 1',    date: d(-3),  litres: 28.5, cost: toPaise(2850), odo: 25900 },
      { veh: 'Car 7',    date: d(-8),  litres: 31.0, cost: toPaise(3100), odo: 47900 },
      { veh: 'Car 7',    date: d(-1),  litres: 29.0, cost: toPaise(2900), odo: 48200 },
      { veh: 'Scooter 1', date: d(-5), litres: 5.0,  cost: toPaise(500),  odo: 12300 },
    ];
    for (const f of fuelRows) {
      insertFuel.run({
        vehicle_id: vehicleId[f.veh.split(' ')[0]][f.veh], log_date: f.date,
        litres: f.litres, cost_paise: f.cost, odometer_reading: f.odo,
      });
    }

    // =======================================================================
    // 16. TRAFFIC FINES — Car 1 jumped a red light at Monday 07:20, which is
    //     inside Aarav's 07:00-07:45 lesson with Rahul -> guaranteed tracer hit.
    // =======================================================================
    const insertFine = db.prepare(`
      INSERT INTO traffic_fines (vehicle_id, violation_date, violation_time, reason, amount_paise, matched_lesson_id, status)
      VALUES (@vehicle_id, @violation_date, @violation_time, @reason, @amount_paise, @matched_lesson_id, @status)`);
    insertFine.run({
      vehicle_id: vehicleId.Car['Car 1'], violation_date: monday, violation_time: '07:20',
      reason: 'Jumped red light', amount_paise: toPaise(500), matched_lesson_id: null, status: 'Unpaid',
    });
    insertFine.run({
      vehicle_id: vehicleId.Car['Car 2'], violation_date: d(-15), violation_time: '11:10',
      reason: 'Pillion rider without helmet', amount_paise: toPaise(300), matched_lesson_id: null, status: 'Unpaid',
    });

    // =======================================================================
    // 17. INVOICES + PAYMENTS — GST bills with Cash/Card/UPI instalments.
    //     gst = 18% of (school_fee + extra_lessons_fee). govt_rto_fee is NOT
    //     taxed. Two payments are stamped "now" so Today's Revenue is non-zero.
    // =======================================================================
    const insertInvoice = db.prepare(`
      INSERT INTO invoices
        (invoice_no, learner_id, course_id, issue_date, school_fee_paise, gst_paise,
         govt_rto_fee_paise, extra_lessons_fee_paise, total_paise, status)
      VALUES
        (@invoice_no, @learner_id, @course_id, @issue_date, @school_fee_paise, @gst_paise,
         @govt_rto_fee_paise, @extra_lessons_fee_paise, @total_paise, @status)`);
    const insertPayment = db.prepare(`
      INSERT INTO payments (invoice_id, amount_paise, method, paid_at, note)
      VALUES (@invoice_id, @amount_paise, @method, @paid_at, @note)`);

    const invoiceRows = [
      { i: 0, course: 'CL',  issue: d(-60),  fee: 7500,  rto: 0,    extra: 0,   payments: [{ amt: 4000, method: 'UPI',  when: now }] },
      { i: 1, course: 'C+L', issue: d(-55),  fee: 10500, rto: 1200, extra: 0,   payments: [{ amt: 7000, method: 'Cash', when: d(-50) }] },
      { i: 2, course: 'CL',  issue: d(-90),  fee: 7500,  rto: 0,    extra: 0,   payments: [{ amt: 7500, method: 'Card', when: d(-88) }] },
      { i: 3, course: 'RF',  issue: d(-12),  fee: 700,   rto: 0,    extra: 0,   payments: [] },
      { i: 4, course: 'TW',  issue: d(-20),  fee: 3500,  rto: 0,    extra: 0,   payments: [{ amt: 2000, method: 'Cash', when: now }] },
      { i: 6, course: 'C+L', issue: d(-220), fee: 10500, rto: 1200, extra: 0,   payments: [{ amt: 13590, method: 'UPI', when: d(-210) }] },
      { i: 8, course: 'TW',  issue: d(-140), fee: 3500,  rto: 0,    extra: 0,   payments: [{ amt: 3500, method: 'Cash', when: d(-138) }] },
      { i: 9, course: 'CL',  issue: d(-15),  fee: 7500,  rto: 0,    extra: 0,   payments: [{ amt: 4000, method: 'UPI',  when: now }] },
      // Standalone EXTRA-lesson invoice for Aarav's ₹450 lesson.
      { i: 0, course: 'CL',  issue: d(3),    fee: 0,     rto: 0,    extra: 450, payments: [] },
    ];
    for (const inv of invoiceRows) {
      const school = toPaise(inv.fee);
      const extra = toPaise(inv.extra);
      const gst = Math.round((school + extra) * config.GST_RATE);
      const rto = toPaise(inv.rto);
      const total = school + gst + rto + extra;
      const paid = inv.payments.reduce((s, p) => s + toPaise(p.amt), 0);
      const status = paid === 0 ? 'Unpaid' : (paid >= total ? 'Paid' : 'Partial');
      const info = insertInvoice.run({
        invoice_no: nextInvoiceNo(db, inv.issue),
        learner_id: learnerId[inv.i],
        course_id: courseId[inv.course],
        issue_date: inv.issue,
        school_fee_paise: school,
        gst_paise: gst,
        govt_rto_fee_paise: rto,
        extra_lessons_fee_paise: extra,
        total_paise: total,
        status,
      });
      for (const p of inv.payments) {
        insertPayment.run({
          invoice_id: info.lastInsertRowid,
          amount_paise: toPaise(p.amt),
          method: p.method,
          paid_at: p.when === now ? now : `${p.when} 12:00:00`,
          note: null,
        });
      }
    }

    // =======================================================================
    // 18. NOTIFICATIONS — the audit trail for alerts and reassignments.
    // =======================================================================
    const insertNotification = db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, event_type, message, is_read, created_at)
      VALUES (@recipient_type, @recipient_id, @event_type, @message, @is_read, @created_at)`);
    const notifRows = [
      { type: 'Learner',    rid: learnerId[7],              event: 'LL_Expiry',          read: 0, msg: "Sara, your learner's licence expires on 2027-01-04 — please book your RTO test in time." },
      { type: 'Owner',      rid: null,                      event: 'Breakdown_Reassign', read: 0, msg: 'Car 7 insurance expires in 12 days. Renew before it lapses.' },
      { type: 'Learner',    rid: learnerId[0],              event: 'Lesson_Reminder',    read: 0, msg: 'Reminder: your car lesson is scheduled for tomorrow at 7:00 AM.' },
      { type: 'Instructor', rid: instructorId['Rahul Patil'], event: 'Lesson_Reminder',  read: 1, msg: 'You have 2 lessons tomorrow, the first at 7:00 AM.' },
    ];
    for (const n of notifRows) {
      insertNotification.run({
        recipient_type: n.type, recipient_id: n.rid, event_type: n.event,
        message: n.msg, is_read: n.read, created_at: `${d(-1)} 09:00:00`,
      });
    }
  });

  seed();
  console.log('[seed] FirstGear demo data inserted (19 tables)');
}

module.exports = { seedDatabase };
