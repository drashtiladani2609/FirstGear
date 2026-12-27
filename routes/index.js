// ============================================================================
// routes/index.js — read-only API (v2, 19 tables).
//
// These endpoints verify the reviewed schema + seed and power the read-only
// screens. Phase 3 write APIs live separately in routes/phase3.js.
// ============================================================================
const express = require('express');
const { getDb } = require('../db/database');
const { formatINR } = require('../db/helpers');
const { getPaymentRequirement } = require('../db/paymentRules');

const router = express.Router();

// GET /api/health — is the server up, and can it reach SQLite?
router.get('/health', (req, res) => {
  const db = getDb();
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM learners').get();
  res.json({ status: 'ok', database: 'connected', learners: n, time: new Date().toISOString() });
});

// GET /api/db-stats — one count per table; the quickest "did the seed work?".
router.get('/db-stats', (req, res) => {
  const db = getDb();
  const tables = [
    'courses', 'instructors', 'instructor_leaves', 'enquiries', 'learners', 'documents',
    'vehicles', 'vehicle_documents', 'maintenance_logs', 'fuel_logs', 'lessons',
    'lesson_progress_notes', 'mock_test_attempts', 'traffic_fines', 'licence_records',
    'rto_test_bookings', 'invoices', 'payments', 'notifications',
  ];
  const stats = {};
  for (const t of tables) stats[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  res.json(stats);
});

// --- Catalog & staff -------------------------------------------------------
router.get('/courses', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM courses ORDER BY id').all();
  res.json(rows.map((c) => ({ ...c, base_fee_inr: c.base_fee_paise / 100 })));
});

router.get('/instructors', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM instructors ORDER BY id').all());
});

// GET /api/instructors/:id — profile + their lessons + leaves.
// Powers the mobile-friendly instructor drawer on the Timetable tab.
router.get('/instructors/:id', (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const instructor = db.prepare('SELECT * FROM instructors WHERE id = ?').get(id);
  if (!instructor) return res.status(404).json({ error: 'Instructor not found' });

  const lessons = db.prepare(`
    SELECT ls.lesson_date, ls.start_time, ls.end_time, ls.status, ls.lesson_type,
           l.full_name AS learner, v.name AS vehicle
    FROM lessons ls
    JOIN learners l ON l.id = ls.learner_id
    JOIN vehicles v ON v.id = ls.vehicle_id
    WHERE ls.instructor_id = ?
    ORDER BY ls.lesson_date, ls.start_time
  `).all(id);

  const leaves = db.prepare(
    'SELECT * FROM instructor_leaves WHERE instructor_id = ? ORDER BY start_date'
  ).all(id);

  res.json({ ...instructor, lessons, leaves });
});

router.get('/instructor-leaves', (req, res) => {
  res.json(getDb().prepare(`
    SELECT l.*, i.name AS instructor_name
    FROM instructor_leaves l JOIN instructors i ON i.id = l.instructor_id
    ORDER BY l.start_date
  `).all());
});

// --- Fleet & compliance ----------------------------------------------------
router.get('/vehicles', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM vehicles ORDER BY id').all());
});

router.get('/vehicle-documents', (req, res) => {
  res.json(getDb().prepare(`
    SELECT vd.*, v.name AS vehicle_name, v.vehicle_type
    FROM vehicle_documents vd JOIN vehicles v ON v.id = vd.vehicle_id
    ORDER BY v.name, vd.doc_type
  `).all());
});

router.get('/maintenance-logs', (req, res) => {
  res.json(getDb().prepare(`
    SELECT m.*, v.name AS vehicle_name
    FROM maintenance_logs m JOIN vehicles v ON v.id = m.vehicle_id
    ORDER BY m.log_date DESC
  `).all());
});

router.get('/fuel-logs', (req, res) => {
  res.json(getDb().prepare(`
    SELECT f.*, v.name AS vehicle_name
    FROM fuel_logs f JOIN vehicles v ON v.id = f.vehicle_id
    ORDER BY f.log_date DESC
  `).all());
});

// --- CRM & admissions ------------------------------------------------------
router.get('/enquiries', (req, res) => {
  res.json(getDb().prepare(`
    SELECT e.*, c.name AS course_name
    FROM enquiries e LEFT JOIN courses c ON c.id = e.interested_course_id
    ORDER BY e.id
  `).all());
});

router.get('/learners', (req, res) => {
  res.json(getDb().prepare(`
    SELECT l.*, c.name AS course_name, c.code AS course_code,
           i.name AS instructor_name, v.name AS vehicle_name,
           -- Review = average of every rating given to this learner
           (SELECT ROUND(AVG(rating), 1) FROM (
              SELECT learner_id, steering_rating AS rating FROM lesson_progress_notes
              UNION ALL
              SELECT learner_id, reverse_parking_rating FROM lesson_progress_notes
              UNION ALL
              SELECT learner_id, hill_start_rating FROM lesson_progress_notes
           ) r WHERE r.learner_id = l.id) AS review
    FROM learners l
    JOIN courses c   ON c.id = l.course_id
    LEFT JOIN instructors i ON i.id = l.assigned_instructor_id
    LEFT JOIN vehicles v    ON v.id = l.assigned_vehicle_id
    ORDER BY l.id
  `).all());
});

router.get('/documents', (req, res) => {
  res.json(getDb().prepare(`
    SELECT d.*, l.full_name AS learner
    FROM documents d JOIN learners l ON l.id = d.learner_id
    ORDER BY l.id, d.id
  `).all());
});

// --- RTO & licence ---------------------------------------------------------
router.get('/licence-records', (req, res) => {
  res.json(getDb().prepare(`
    SELECT lr.*, l.full_name AS learner
    FROM licence_records lr JOIN learners l ON l.id = lr.learner_id
    ORDER BY lr.id
  `).all());
});

router.get('/rto-bookings', (req, res) => {
  res.json(getDb().prepare(`
    SELECT b.*, l.full_name AS learner, v.name AS vehicle_name
    FROM rto_test_bookings b
    JOIN learners l ON l.id = b.learner_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    ORDER BY b.test_date
  `).all());
});

// --- Scheduling, progress & tests -----------------------------------------
router.get('/lessons', (req, res) => {
  res.json(getDb().prepare(`
    SELECT ls.id, ls.lesson_date, ls.start_time, ls.end_time, ls.status, ls.lesson_type,
           ls.fee_paise, ls.chargeable, ls.pickup_required,
           ls.learner_id, ls.instructor_id, ls.vehicle_id,
           l.full_name AS learner, i.name AS instructor, v.name AS vehicle, c.name AS course
    FROM lessons ls
    JOIN learners l    ON l.id = ls.learner_id
    JOIN instructors i ON i.id = ls.instructor_id
    JOIN vehicles v    ON v.id = ls.vehicle_id
    JOIN courses c     ON c.id = ls.course_id
    ORDER BY ls.lesson_date, ls.start_time
  `).all());
});

router.get('/progress-notes', (req, res) => {
  res.json(getDb().prepare(`
    SELECT n.*, l.full_name AS learner, i.name AS instructor
    FROM lesson_progress_notes n
    JOIN learners l    ON l.id = n.learner_id
    JOIN instructors i ON i.id = n.instructor_id
    ORDER BY n.id DESC
  `).all());
});

router.get('/mock-tests', (req, res) => {
  res.json(getDb().prepare(`
    SELECT t.*, l.full_name AS learner
    FROM mock_test_attempts t JOIN learners l ON l.id = t.learner_id
    ORDER BY t.attempted_at DESC
  `).all());
});

router.get('/traffic-fines', (req, res) => {
  res.json(getDb().prepare(`
    SELECT f.*, v.name AS vehicle_name, ls.id AS matched_lesson_id,
           l.full_name AS traced_learner, i.name AS traced_instructor
    FROM traffic_fines f
    JOIN vehicles v ON v.id = f.vehicle_id
    LEFT JOIN lessons ls     ON ls.id = f.matched_lesson_id
    LEFT JOIN learners l     ON l.id = ls.learner_id
    LEFT JOIN instructors i  ON i.id = ls.instructor_id
    ORDER BY f.violation_date DESC
  `).all());
});

// --- Billing & notifications ----------------------------------------------
router.get('/invoices', (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT inv.*, l.full_name AS learner, c.name AS course_name
    FROM invoices inv
    JOIN learners l ON l.id = inv.learner_id
    LEFT JOIN courses c ON c.id = inv.course_id
    ORDER BY inv.id
  `).all();
  const payments = db.prepare('SELECT * FROM payments ORDER BY paid_at').all();
  const byInvoice = {};
  for (const p of payments) (byInvoice[p.invoice_id] ||= []).push(p);
  res.json(rows.map((inv) => {
    const invoicePayments = byInvoice[inv.id] || [];
    const paid = invoicePayments.reduce((sum, payment) => sum + payment.amount_paise, 0);
    const paymentRequirement = getPaymentRequirement(inv.total_paise, paid);
    const balance = paymentRequirement.balance_paise;
    return {
      ...inv,
      total_inr: inv.total_paise / 100,
      total_formatted: formatINR(inv.total_paise),
      balance_paise: balance,
      balance_formatted: formatINR(balance),
      payment_requirement: paymentRequirement,
      minimum_payment_paise: paymentRequirement.minimum_payment_paise,
      payment_rule: paymentRequirement.payment_rule,
      fully_paid: paymentRequirement.fully_paid,
      payments: invoicePayments,
    };
  }));
});

router.get('/payments', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM payments ORDER BY paid_at DESC').all());
});

router.get('/notifications', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM notifications ORDER BY created_at DESC').all());
});

module.exports = router;
