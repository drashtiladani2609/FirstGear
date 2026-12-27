-- ============================================================================
-- FirstGear Driving School — SQLite schema  v2 (Phase 1, reviewed)
-- ============================================================================
-- Reviewed against a second (Gemini-generated) schema. Its good ideas —
-- instructor_leaves, documents, vehicle_documents, fuel_logs, mock_test_attempts,
-- notifications, invoice_no, extra-lesson line, course-level RTO fee, fine→lesson
-- matching — are kept. Its weak spots (REAL money, TEXT primary keys, no
-- indexes, no enquiry→learner link, no shift windows) are fixed here.
--
-- CONVENTIONS
--  * Money columns end in "_paise" and are INTEGERs (₹1 = 100 paise).
--  * Booleans are INTEGER 0/1.  Dates are 'YYYY-MM-DD', times 'HH:MM' (24h).
--  * Timestamps are TEXT in LOCAL time via datetime('now','localtime').
--  * FOREIGN KEYs are enforced (PRAGMA foreign_keys = ON in database.js).
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ===========================================================================
-- 1. CATALOG & STAFF
-- ===========================================================================

-- The 4 products. `govt_rto_fee_paise` is the non-taxable government fee that
-- belongs to this course (Car + Licence); 0 for the others.
CREATE TABLE IF NOT EXISTS courses (
  id                          INTEGER PRIMARY KEY AUTOINCREMENT,
  code                        TEXT NOT NULL UNIQUE,          -- 'TW','CL','C+L','RF'
  name                        TEXT NOT NULL,
  vehicle_type                TEXT NOT NULL CHECK (vehicle_type IN ('Car','Scooter')),
  total_lessons               INTEGER NOT NULL,
  lesson_minutes              INTEGER NOT NULL,
  base_fee_paise              INTEGER NOT NULL,
  govt_rto_fee_paise          INTEGER NOT NULL DEFAULT 0,
  includes_pickup             INTEGER NOT NULL DEFAULT 0,
  includes_simulator          INTEGER NOT NULL DEFAULT 0,
  includes_licence_assistance INTEGER NOT NULL DEFAULT 0,
  description                 TEXT
);

-- 10 instructors. shift_start/shift_end let the scheduler reject bookings
-- outside an instructor's working window. hourly_rate_paise feeds Phase 4 pay.
CREATE TABLE IF NOT EXISTS instructors (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  phone           TEXT NOT NULL,
  gender          TEXT NOT NULL CHECK (gender IN ('Male','Female','Other')),
  shift           TEXT NOT NULL CHECK (shift IN ('Morning','Evening','Full')),
  shift_start     TEXT NOT NULL,      -- 'HH:MM'
  shift_end       TEXT NOT NULL,      -- 'HH:MM'
  hourly_rate_paise INTEGER NOT NULL DEFAULT 0,
  active          INTEGER NOT NULL DEFAULT 1
);

-- Leave calendar: the scheduler must treat an on-leave instructor as unavailable.
CREATE TABLE IF NOT EXISTS instructor_leaves (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  instructor_id INTEGER NOT NULL REFERENCES instructors(id),
  start_date    TEXT NOT NULL,
  end_date      TEXT NOT NULL,
  reason        TEXT,
  status        TEXT NOT NULL DEFAULT 'Approved'
                  CHECK (status IN ('Pending','Approved','Rejected'))
);

-- ===========================================================================
-- 2. CRM & ADMISSIONS
-- ===========================================================================

-- A lead BEFORE enrolment. `interested_course_id` is optional (a caller may
-- only say "I want a car"). Preferences captured here are copied onto the
-- learner at conversion — that is the zero-re-entry promise.
CREATE TABLE IF NOT EXISTS enquiries (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name             TEXT NOT NULL,
  phone                 TEXT NOT NULL,
  email                 TEXT,
  interested_course_id  INTEGER REFERENCES courses(id),
  vehicle_interest      TEXT CHECK (vehicle_interest IN ('Car','Scooter')),
  has_learner_licence   INTEGER NOT NULL DEFAULT 0,
  preferred_time        TEXT,
  pickup_required       INTEGER NOT NULL DEFAULT 0,
  pickup_address        TEXT,
  woman_instructor_pref INTEGER NOT NULL DEFAULT 0,
  source                TEXT DEFAULT 'Walk-in',
  status                TEXT NOT NULL DEFAULT 'New'
                          CHECK (status IN ('New','Contacted','Trial Booked','Converted','Lost')),
  notes                 TEXT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- An enrolled student. `enquiry_id` links back to the lead it came from (one
-- way, so there is no circular foreign key). `total_lessons` is a SNAPSHOT of
-- the course total at enrolment — editing a course never rewrites a contract.
CREATE TABLE IF NOT EXISTS learners (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  enquiry_id             INTEGER REFERENCES enquiries(id),
  full_name              TEXT NOT NULL,
  phone                  TEXT NOT NULL,
  email                  TEXT,
  address                TEXT,
  date_of_birth          TEXT,
  course_id              INTEGER NOT NULL REFERENCES courses(id),
  join_date              TEXT NOT NULL,
  total_lessons          INTEGER NOT NULL,
  lessons_completed      INTEGER NOT NULL DEFAULT 0,
  lessons_remaining      INTEGER NOT NULL,
  pickup_required        INTEGER NOT NULL DEFAULT 0,
  pickup_address         TEXT,
  woman_instructor_pref  INTEGER NOT NULL DEFAULT 0,
  assigned_instructor_id INTEGER REFERENCES instructors(id),
  assigned_vehicle_id    INTEGER REFERENCES vehicles(id),
  status                 TEXT NOT NULL DEFAULT 'Enrolled'
                           CHECK (status IN ('Enrolled','Completed','Dropped')),
  created_at             TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Document checklist per learner (Aadhaar, photo, LL, address proof).
CREATE TABLE IF NOT EXISTS documents (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id  INTEGER NOT NULL REFERENCES learners(id),
  doc_type    TEXT NOT NULL,
  file_path   TEXT,
  verified    INTEGER NOT NULL DEFAULT 0,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ===========================================================================
-- 3. FLEET & COMPLIANCE
-- ===========================================================================

-- 12 dual-control cars + 6 scooters. Paper lives in vehicle_documents.
-- status drives the fleet board and the Phase 4 breakdown-recovery flow.
CREATE TABLE IF NOT EXISTS vehicles (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  name                  TEXT NOT NULL,                 -- 'Car 7', 'Scooter 1'
  vehicle_type          TEXT NOT NULL CHECK (vehicle_type IN ('Car','Scooter')),
  registration_no       TEXT NOT NULL UNIQUE,
  status                TEXT NOT NULL DEFAULT 'Active'
                          CHECK (status IN ('Active','Breakdown','Service','Retired')),
  dual_control          INTEGER NOT NULL DEFAULT 1,
  assigned_instructor_id INTEGER REFERENCES instructors(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Insurance / PUC / RC / Fitness with expiry dates — powers the "due soon"
-- reminders. Normalised here instead of one insurance_expiry column.
CREATE TABLE IF NOT EXISTS vehicle_documents (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id   INTEGER NOT NULL REFERENCES vehicles(id),
  doc_type     TEXT NOT NULL CHECK (doc_type IN ('Insurance','PUC','RC','Fitness')),
  policy_number TEXT,
  expiry_date  TEXT NOT NULL,
  start_date   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Services, repairs and breakdowns. `next_due_date` is the service reminder;
-- `resolved` distinguishes an open job from a closed one.
CREATE TABLE IF NOT EXISTS maintenance_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id    INTEGER NOT NULL REFERENCES vehicles(id),
  log_type      TEXT NOT NULL
                  CHECK (log_type IN ('Routine Service','Breakdown','Repair','Insurance Renewal','PUC','Tyre','Other')),
  log_date      TEXT NOT NULL,
  cost_paise    INTEGER NOT NULL DEFAULT 0,
  odometer_km   INTEGER,
  next_due_date TEXT,
  resolved      INTEGER NOT NULL DEFAULT 0,
  description   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Fuel purchases: the owner's "cost to run each car" number.
CREATE TABLE IF NOT EXISTS fuel_logs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id        INTEGER NOT NULL REFERENCES vehicles(id),
  log_date          TEXT NOT NULL,
  litres            REAL NOT NULL,
  cost_paise        INTEGER NOT NULL,
  odometer_reading  INTEGER,
  created_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ===========================================================================
-- 4. SCHEDULING, PROGRESS & TESTS
-- ===========================================================================

-- The timetable. start_time/end_time are STORED so the Phase 3 overlap check is
-- one indexed SQL comparison:
--     new.start < existing.end  AND  existing.start < new.end
-- Cancellation is modelled as status='Cancelled' + `chargeable` + the actual
-- `cancellation_hours_before`, instead of two hard-to-query status strings.
CREATE TABLE IF NOT EXISTS lessons (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id     INTEGER NOT NULL REFERENCES learners(id),
  course_id      INTEGER NOT NULL REFERENCES courses(id),   -- denormalised for easy joins
  instructor_id  INTEGER NOT NULL REFERENCES instructors(id),
  vehicle_id     INTEGER NOT NULL REFERENCES vehicles(id),
  lesson_date    TEXT NOT NULL,
  start_time     TEXT NOT NULL,
  end_time       TEXT NOT NULL,
  lesson_type    TEXT NOT NULL DEFAULT 'Course'
                   CHECK (lesson_type IN ('Course','Extra','Simulator','Theory')),
  pickup_required INTEGER NOT NULL DEFAULT 0,
  pickup_address  TEXT,
  fee_paise      INTEGER NOT NULL DEFAULT 0,   -- 0 for included, 45000 for Extra
  status         TEXT NOT NULL DEFAULT 'Scheduled'
                   CHECK (status IN ('Scheduled','Completed','Cancelled','Missed','Rescheduled')),
  chargeable     INTEGER NOT NULL DEFAULT 1,   -- 0 if cancelled >= 3h before (free)
  cancellation_hours_before REAL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Instructor's after-lesson report card (1–5 ratings + free-text notes that a
-- substitute instructor can read).
CREATE TABLE IF NOT EXISTS lesson_progress_notes (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  lesson_id              INTEGER NOT NULL REFERENCES lessons(id),
  learner_id             INTEGER NOT NULL REFERENCES learners(id),
  instructor_id          INTEGER NOT NULL REFERENCES instructors(id),
  steering_rating        INTEGER CHECK (steering_rating BETWEEN 1 AND 5),
  reverse_parking_rating INTEGER CHECK (reverse_parking_rating BETWEEN 1 AND 5),
  hill_start_rating      INTEGER CHECK (hill_start_rating BETWEEN 1 AND 5),
  notes                  TEXT,
  created_at             TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Online practice tests: the school can see who is ready for the real RTO test.
CREATE TABLE IF NOT EXISTS mock_test_attempts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id     INTEGER NOT NULL REFERENCES learners(id),
  score          INTEGER NOT NULL,
  total_questions INTEGER NOT NULL,
  passed         INTEGER NOT NULL,
  attempted_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- A fine arrives with only vehicle + timestamp. Phase 4's tracer fills
-- matched_lesson_id (which identifies both the learner and the instructor).
CREATE TABLE IF NOT EXISTS traffic_fines (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id      INTEGER NOT NULL REFERENCES vehicles(id),
  violation_date  TEXT NOT NULL,
  violation_time  TEXT NOT NULL,
  reason          TEXT NOT NULL,
  amount_paise    INTEGER NOT NULL,
  matched_lesson_id INTEGER REFERENCES lessons(id),
  status          TEXT NOT NULL DEFAULT 'Unpaid'
                    CHECK (status IN ('Unpaid','Traced','Paid')),
  created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ===========================================================================
-- 5. RTO & LICENCE LIFECYCLE
-- ===========================================================================

-- One row per learner. test_eligible_date = ll_issue_date + 30 days;
-- ll_expiry_date = ll_issue_date + 6 months. Computed by the backend (Phase 4)
-- and stored so alerts can index on them.
CREATE TABLE IF NOT EXISTS licence_records (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id       INTEGER NOT NULL UNIQUE REFERENCES learners(id),
  ll_number        TEXT,
  ll_issue_date    TEXT,
  test_eligible_date TEXT,
  ll_expiry_date   TEXT,
  rto_status       TEXT NOT NULL DEFAULT 'Docs Pending'
                     CHECK (rto_status IN ('Docs Pending','LL Applied','LL Issued','Test Booked','Passed','Failed')),
  remarks          TEXT,
  updated_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Each driving-test attempt. `vehicle_id` is the school car promised for test day.
CREATE TABLE IF NOT EXISTS rto_test_bookings (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id        INTEGER NOT NULL REFERENCES learners(id),
  licence_record_id INTEGER NOT NULL REFERENCES licence_records(id),
  test_date         TEXT NOT NULL,
  test_time         TEXT,
  rto_office        TEXT,
  vehicle_id        INTEGER REFERENCES vehicles(id),
  attempt_no        INTEGER NOT NULL DEFAULT 1,
  result            TEXT NOT NULL DEFAULT 'Pending' CHECK (result IN ('Pending','Pass','Fail')),
  govt_fee_paise    INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ===========================================================================
-- 6. BILLING & NOTIFICATIONS
-- ===========================================================================

-- GST bill. school_fee + extra_lessons_fee are taxable; govt_rto_fee is NOT.
-- total = school_fee + gst + govt_rto_fee + extra_lessons_fee.
-- `invoice_no` (e.g. FG/2026/0001) is what the printable bill shows.
CREATE TABLE IF NOT EXISTS invoices (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no            TEXT NOT NULL UNIQUE,
  learner_id            INTEGER NOT NULL REFERENCES learners(id),
  course_id             INTEGER REFERENCES courses(id),
  issue_date            TEXT NOT NULL,
  school_fee_paise      INTEGER NOT NULL,
  gst_paise             INTEGER NOT NULL,
  govt_rto_fee_paise    INTEGER NOT NULL DEFAULT 0,
  extra_lessons_fee_paise INTEGER NOT NULL DEFAULT 0,
  total_paise           INTEGER NOT NULL,
  status                TEXT NOT NULL DEFAULT 'Unpaid'
                          CHECK (status IN ('Unpaid','Partial','Paid')),
  created_at            TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Cash / Card / UPI instalments. Many payments -> one invoice; the invoice
-- status is recomputed from their sum.
CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id   INTEGER NOT NULL REFERENCES invoices(id),
  amount_paise INTEGER NOT NULL,
  method       TEXT NOT NULL CHECK (method IN ('Cash','Card','UPI')),
  paid_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  note         TEXT
);

-- Outbound notifications (breakdown reassignment, LL expiry, reminders...).
-- recipient_id is polymorphic (a learner id OR an instructor id depending on
-- recipient_type), so it intentionally has no FOREIGN KEY.
CREATE TABLE IF NOT EXISTS notifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('Learner','Parent','Instructor','Owner')),
  recipient_id  INTEGER,
  event_type    TEXT NOT NULL
                  CHECK (event_type IN ('Breakdown_Reassign','LL_Expiry','Lesson_Reminder','Payment_Due','Fine_Traced','Test_Booked')),
  message       TEXT NOT NULL,
  is_read       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ===========================================================================
-- Indexes — exactly the column combinations the scheduler and dashboards use.
-- ===========================================================================
CREATE INDEX IF NOT EXISTS idx_lessons_instructor ON lessons(instructor_id, lesson_date, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_lessons_vehicle    ON lessons(vehicle_id, lesson_date, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_lessons_learner    ON lessons(learner_id);
CREATE INDEX IF NOT EXISTS idx_lessons_date       ON lessons(lesson_date);
CREATE INDEX IF NOT EXISTS idx_enquiries_status   ON enquiries(status);
CREATE INDEX IF NOT EXISTS idx_learners_course    ON learners(course_id);
CREATE INDEX IF NOT EXISTS idx_learners_enquiry   ON learners(enquiry_id);
CREATE INDEX IF NOT EXISTS idx_licence_expiry     ON licence_records(ll_expiry_date);
CREATE INDEX IF NOT EXISTS idx_licence_eligible  ON licence_records(test_eligible_date);
CREATE INDEX IF NOT EXISTS idx_rto_test_date      ON rto_test_bookings(test_date);
CREATE INDEX IF NOT EXISTS idx_vehicles_status    ON vehicles(status);
CREATE INDEX IF NOT EXISTS idx_vehicle_docs_expiry ON vehicle_documents(expiry_date);
CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON maintenance_logs(vehicle_id, log_date);
CREATE INDEX IF NOT EXISTS idx_fuel_vehicle       ON fuel_logs(vehicle_id, log_date);
CREATE INDEX IF NOT EXISTS idx_fines_vehicle_date ON traffic_fines(vehicle_id, violation_date);
CREATE INDEX IF NOT EXISTS idx_invoices_learner   ON invoices(learner_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status    ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_payments_invoice   ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_leaves_instructor  ON instructor_leaves(instructor_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_type, recipient_id, is_read);
CREATE INDEX IF NOT EXISTS idx_documents_learner  ON documents(learner_id);
CREATE INDEX IF NOT EXISTS idx_mock_tests_learner ON mock_test_attempts(learner_id);
CREATE INDEX IF NOT EXISTS idx_notes_learner ON lesson_progress_notes(learner_id);
