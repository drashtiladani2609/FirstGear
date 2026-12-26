// ============================================================================
// routes/dashboard.js — GET /api/dashboard
//
// The Overview tab's single data source. ALL of the numbers and alerts are
// computed here on the backend (never in browser JS): today's revenue, pending
// dues, active learners, vehicles in service, plus the urgent fleet/RTO alerts.
// ============================================================================
const express = require('express');
const config = require('../config');
const { getDb } = require('../db/database');
const { todayStr, addDaysStr, parseDate, formatINR, pad } = require('../db/helpers');

const router = express.Router();

const INSURANCE_WARN_DAYS = 14;   // flag insurance expiring within 2 weeks
const LL_WARN_DAYS = 14;          // flag learner's licence expiring within 2 weeks
const DAY_MS = 86400000;

// Whole days from `fromDate` to `toDate` (positive = future).
function daysBetween(fromDate, toDate) {
  return Math.round((parseDate(toDate) - parseDate(fromDate)) / DAY_MS);
}

// Lesson dates are stored as school-local calendar dates. The API server can
// run in UTC, so use the configured India offset for lesson list/count filters.
function schoolTodayStr() {
  const schoolNow = new Date(Date.now() + config.SCHOOL_UTC_OFFSET_MINUTES * 60 * 1000);
  return `${schoolNow.getUTCFullYear()}-${pad(schoolNow.getUTCMonth() + 1)}-${pad(schoolNow.getUTCDate())}`;
}

// Vehicle availability is based only on Active status. Insurance is reported
// independently so an expired policy never hides an Active vehicle and a new
// renewal is not masked by an older expired policy row.
function getInsuranceValidity(rows, today) {
  if (!rows.length) return { status: 'missing', expiry_date: null, start_date: null };
  const valid = rows
    .filter((row) => (!row.start_date || row.start_date <= today) && row.expiry_date >= today)
    .sort((a, b) => b.expiry_date.localeCompare(a.expiry_date));
  if (valid.length) return { ...valid[0], status: 'valid' };
  const latest = [...rows].sort((a, b) => b.expiry_date.localeCompare(a.expiry_date))[0];
  const status = latest.expiry_date < today ? 'expired' : 'not_started';
  return { ...latest, status };
}

// Severity -> sort weight (lower shows first).
const SEVERITY_RANK = { high: 0, medium: 1, low: 2, info: 3 };

router.get('/dashboard', (req, res) => {
  const db = getDb();
  const today = todayStr();
  const lessonToday = schoolTodayStr();

  // ------------------------------------------------------------------
  // KPI cards
  // ------------------------------------------------------------------
  const todayRevenue = db.prepare(
    "SELECT COALESCE(SUM(amount_paise), 0) AS n FROM payments WHERE date(paid_at) = ?"
  ).get(today).n;

  // Outstanding = sum over non-paid invoices of (total - amount already paid).
  const pendingDues = db.prepare(`
    SELECT COALESCE(SUM(i.total_paise - COALESCE(p.paid, 0)), 0) AS n
    FROM invoices i
    LEFT JOIN (
      SELECT invoice_id, SUM(amount_paise) AS paid FROM payments GROUP BY invoice_id
    ) p ON p.invoice_id = i.id
    WHERE i.status <> 'Paid'
  `).get().n;

  const activeLearners = db.prepare(
    "SELECT COUNT(*) AS n FROM learners WHERE status = 'Enrolled'"
  ).get().n;

  const activeVehicles = db.prepare(`
    SELECT id, name, registration_no, vehicle_type, status, dual_control
    FROM vehicles WHERE status = 'Active' ORDER BY name
  `).all();
  const insuranceByVehicle = new Map();
  for (const document of db.prepare(`
    SELECT vehicle_id, start_date, expiry_date, policy_number
    FROM vehicle_documents WHERE doc_type = 'Insurance'
  `).all()) {
    if (!insuranceByVehicle.has(document.vehicle_id)) insuranceByVehicle.set(document.vehicle_id, []);
    insuranceByVehicle.get(document.vehicle_id).push(document);
  }
  const availableVehicles = activeVehicles.map((vehicle) => ({
    ...vehicle,
    insurance: getInsuranceValidity(insuranceByVehicle.get(vehicle.id) || [], today),
  }));
  const availableValidInsurance = availableVehicles.filter((vehicle) => vehicle.insurance.status === 'valid').length;
  const vehiclesInService = activeVehicles.length;

  const lessonsToday = db.prepare(
    "SELECT COUNT(*) AS n FROM lessons WHERE lesson_date = ? AND status <> 'Cancelled'"
  ).get(lessonToday).n;

  const lessonsNext7 = db.prepare(
    "SELECT COUNT(*) AS n FROM lessons WHERE lesson_date BETWEEN ? AND ? AND status <> 'Cancelled'"
  ).get(lessonToday, addDaysStr(lessonToday, 7)).n;

  // ------------------------------------------------------------------
  // Urgent alerts (backend logic)
  // ------------------------------------------------------------------
  const alerts = [];

  // 1. Vehicles currently in Breakdown.
  for (const v of db.prepare("SELECT * FROM vehicles WHERE status = 'Breakdown'").all()) {
    alerts.push({
      type: 'breakdown', severity: 'high',
      title: `${v.name} is in Breakdown`,
      message: `${v.name} (${v.registration_no}) is off the road. Its lessons must be moved to another ${v.vehicle_type}.`,
    });
  }

  // 2. Insurance expiring soon / already expired.
  const insuranceRows = db.prepare(`
    SELECT v.name, v.registration_no, vd.expiry_date
    FROM vehicle_documents vd JOIN vehicles v ON v.id = vd.vehicle_id
    WHERE vd.doc_type = 'Insurance'
  `).all();
  for (const r of insuranceRows) {
    const days = daysBetween(today, r.expiry_date);
    if (days < 0) {
      alerts.push({
        type: 'insurance', severity: 'high',
        title: `${r.name} insurance EXPIRED`,
        message: `Expired ${-days} day(s) ago (${r.expiry_date}). Renew immediately — the car cannot be used.`,
      });
    } else if (days <= INSURANCE_WARN_DAYS) {
      alerts.push({
        type: 'insurance', severity: days <= 7 ? 'high' : 'medium',
        title: `${r.name} insurance expires in ${days} day(s)`,
        message: `${r.name} (${r.registration_no}) insurance expires on ${r.expiry_date}.`,
      });
    }
  }

  // 3. Learner's licence expiring soon / expired (skip those already Passed).
  const llRows = db.prepare(`
    SELECT l.full_name, lr.ll_expiry_date, lr.rto_status
    FROM licence_records lr JOIN learners l ON l.id = lr.learner_id
    WHERE lr.ll_expiry_date IS NOT NULL AND lr.rto_status <> 'Passed'
  `).all();
  for (const r of llRows) {
    const days = daysBetween(today, r.ll_expiry_date);
    if (days < 0) {
      alerts.push({
        type: 'll_expiry', severity: 'high',
        title: `${r.full_name}'s licence EXPIRED`,
        message: `Learner's licence expired on ${r.ll_expiry_date}. Stop training until it is renewed.`,
      });
    } else if (days <= LL_WARN_DAYS) {
      alerts.push({
        type: 'll_expiry', severity: days <= 7 ? 'high' : 'medium',
        title: `${r.full_name}'s licence expires in ${days} day(s)`,
        message: `Learner's licence expires on ${r.ll_expiry_date}. Book the RTO test in time.`,
      });
    }
  }

  // 4. Learners eligible for the RTO test but not yet booked.
  const readyCount = db.prepare(`
    SELECT COUNT(*) AS n FROM licence_records
    WHERE test_eligible_date IS NOT NULL AND test_eligible_date <= ? AND rto_status = 'LL Issued'
  `).get(today).n;
  if (readyCount > 0) {
    alerts.push({
      type: 'rto', severity: 'info',
      title: `${readyCount} learner(s) ready for the RTO test`,
      message: 'They have completed 30 days since LL issue and can be booked for a test.',
    });
  }

  // 5. Money outstanding.
  const dueCount = db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE status <> 'Paid'").get().n;
  if (dueCount > 0 && pendingDues > 0) {
    alerts.push({
      type: 'due', severity: 'medium',
      title: `${dueCount} invoice(s) with pending dues`,
      message: `Total outstanding: ${formatINR(pendingDues)}.`,
    });
  }

  alerts.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));

  // ------------------------------------------------------------------
  // Supporting lists for the Overview tab
  // ------------------------------------------------------------------
  const todayLessons = db.prepare(`
    SELECT ls.lesson_date, ls.start_time, ls.end_time, ls.status, ls.lesson_type,
           ls.learner_id, ls.instructor_id, ls.vehicle_id,
           l.full_name AS learner, i.name AS instructor, v.name AS vehicle, c.name AS course
    FROM lessons ls
    JOIN learners l    ON l.id = ls.learner_id
    JOIN instructors i ON i.id = ls.instructor_id
    JOIN vehicles v    ON v.id = ls.vehicle_id
    JOIN courses c     ON c.id = ls.course_id
    WHERE ls.lesson_date = ? AND ls.status <> 'Cancelled'
    ORDER BY ls.start_time
  `).all(lessonToday);

  const recentEnquiries = db.prepare(`
    SELECT e.id, e.full_name, e.phone, e.source, e.status, e.created_at, c.name AS course_name
    FROM enquiries e LEFT JOIN courses c ON c.id = e.interested_course_id
    ORDER BY e.id DESC LIMIT 5
  `).all();

  res.json({
    kpis: {
      today_revenue_paise: todayRevenue,
      today_revenue_formatted: formatINR(todayRevenue),
      pending_dues_paise: pendingDues,
      pending_dues_formatted: formatINR(pendingDues),
      active_learners: activeLearners,
      vehicles_in_service: vehiclesInService,
      available_vehicles: availableVehicles.length,
      available_valid_insurance: availableValidInsurance,
      lessons_today: lessonsToday,
      lessons_next_7_days: lessonsNext7,
    },
    alerts,
    available_vehicles: availableVehicles,
    today_lessons: todayLessons,
    recent_enquiries: recentEnquiries,
  });
});

module.exports = router;
