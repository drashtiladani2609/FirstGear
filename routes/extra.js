// ============================================================================
// routes/extra.js: add / edit / delete for instructors, leaves, fuel logs,
// mock tests and learner documents, plus learner licence and notifications.
// Each resource only needs a "clean" function that checks the form values.
// ============================================================================
const express = require('express');
const config = require('../config');
const { getDb } = require('../db/database');
const {
  todayStr, parseDate, addDaysStr, addMonthsStr, toPaise, nowLocal,
} = require('../db/helpers');
const { schoolToday } = require('../db/billing');

const router = express.Router();

// ---------------------------------------------------------------- checks
function fail(status, message, code = 'VALIDATION_ERROR') {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  throw error;
}
const handle = (fn) => (req, res, next) => {
  try { fn(req, res); } catch (error) { next(error); }
};
const blank = (v) => v === undefined || v === null || String(v).trim() === '';

function need(v, name) {
  if (blank(v)) fail(400, `${name} is required`);
  return String(v).trim();
}
function whole(v, name, min = 0) {
  const n = Number(need(v, name));
  if (!Number.isInteger(n) || n < min) fail(400, `${name} must be a whole number, ${min} or more`);
  return n;
}
function date(v, name) {
  const s = need(v, name);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || todayStr(parseDate(s)) !== s) fail(400, `${name} is not a valid date`);
  return s;
}
function time(v, name) {
  const s = need(v, name);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) fail(400, `${name} must use HH:MM`);
  return s;
}
function oneOf(v, name, list) {
  if (!list.includes(v)) fail(400, `${name} must be one of: ${list.join(', ')}`);
  return v;
}
function yesNo(v, fallback) {
  if (blank(v)) return fallback;
  if ([true, 1, '1', 'true', 'on'].includes(v)) return 1;
  if ([false, 0, '0', 'false', 'off'].includes(v)) return 0;
  return fail(400, 'Use yes or no');
}
function money(body, key, name) {
  const paise = blank(body[`${key}_inr`]) ? Number(body[`${key}_paise`]) : toPaise(body[`${key}_inr`]);
  if (!Number.isInteger(paise) || paise <= 0) fail(400, `${name} must be more than zero`);
  return paise;
}
function mustExist(db, table, id, name) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(whole(id, name, 1));
  if (!row) fail(404, `${name} not found`, 'NOT_FOUND');
  return row;
}
const count = (db, sql, ...args) => db.prepare(sql).get(...args).n;

// ---------------------------------------------------------------- resources
const resources = {
  instructors: {
    table: 'instructors',
    clean(db, b, old) {
      const v = {
        name: need(b.name, 'Name'),
        phone: need(b.phone, 'Phone'),
        gender: oneOf(b.gender, 'Gender', ['Male', 'Female', 'Other']),
        shift: oneOf(b.shift, 'Shift', ['Morning', 'Evening', 'Full']),
        shift_start: time(b.shift_start, 'Shift start'),
        shift_end: time(b.shift_end, 'Shift end'),
        hourly_rate_paise: money(b, 'hourly_rate', 'Hourly rate'),
        active: yesNo(b.active, 1),
      };
      if (v.shift_start >= v.shift_end) fail(400, 'Shift end must be after shift start');
      const affectsLessons = old && (v.active !== old.active || v.gender !== old.gender
        || v.shift_start !== old.shift_start || v.shift_end !== old.shift_end);
      if (affectsLessons && count(db, "SELECT COUNT(*) AS n FROM lessons WHERE instructor_id = ? AND status = 'Scheduled'", old.id)) {
        fail(409, 'This instructor has scheduled lessons. Cancel or complete them first', 'INSTRUCTOR_HAS_LESSONS');
      }
      return v;
    },
    beforeDelete(db, row) {
      const used = [
        ['lessons', 'instructor_id'], ['learners', 'assigned_instructor_id'],
        ['vehicles', 'assigned_instructor_id'], ['instructor_leaves', 'instructor_id'],
        ['lesson_progress_notes', 'instructor_id'],
      ].some(([table, col]) => count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`, row.id));
      if (used) fail(409, `${row.name} has records. Edit and set Active to No instead`, 'INSTRUCTOR_IN_USE');
    },
  },
  'instructor-leaves': {
    table: 'instructor_leaves',
    clean(db, b) {
      const v = {
        instructor_id: mustExist(db, 'instructors', b.instructor_id, 'Instructor').id,
        start_date: date(b.start_date, 'Start date'),
        end_date: date(b.end_date, 'End date'),
        reason: blank(b.reason) ? null : String(b.reason).trim(),
        status: oneOf(b.status, 'Status', ['Pending', 'Approved', 'Rejected']),
      };
      if (v.start_date > v.end_date) fail(400, 'End date cannot be before start date');
      if (v.status === 'Approved' && count(db, `SELECT COUNT(*) AS n FROM lessons
          WHERE instructor_id = ? AND status = 'Scheduled' AND lesson_date BETWEEN ? AND ?`,
      v.instructor_id, v.start_date, v.end_date)) {
        fail(409, 'Lessons are booked in these dates. Cancel them first', 'LEAVE_CLASHES_WITH_LESSONS');
      }
      return v;
    },
  },
  'fuel-logs': {
    table: 'fuel_logs',
    clean(db, b) {
      const litres = Number(need(b.litres, 'Litres'));
      if (!(litres > 0)) fail(400, 'Litres must be more than zero');
      return {
        vehicle_id: mustExist(db, 'vehicles', b.vehicle_id, 'Vehicle').id,
        log_date: date(b.log_date, 'Date'),
        litres,
        cost_paise: money(b, 'cost', 'Cost'),
        odometer_reading: blank(b.odometer_reading) ? null : whole(b.odometer_reading, 'Odometer'),
      };
    },
  },
  'mock-tests': {
    table: 'mock_test_attempts',
    clean(db, b) {
      const total = whole(b.total_questions, 'Total questions', 1);
      const score = whole(b.score, 'Score');
      if (score > total) fail(400, 'Score cannot be more than total questions');
      return {
        learner_id: mustExist(db, 'learners', b.learner_id, 'Learner').id,
        score,
        total_questions: total,
        passed: score * 100 >= total * config.MOCK_PASS_PERCENT ? 1 : 0,
      };
    },
  },
  documents: {
    table: 'documents',
    clean(db, b) {
      return {
        learner_id: mustExist(db, 'learners', b.learner_id, 'Learner').id,
        doc_type: need(b.doc_type, 'Document type'),
        verified: yesNo(b.verified, 0),
      };
    },
  },
};

// One set of add / edit / delete routes for every resource above.
// (The list routes already exist in routes/index.js.)
for (const [path, { table, clean, beforeDelete }] of Object.entries(resources)) {
  router.post(`/${path}`, handle((req, res) => {
    const db = getDb();
    const id = db.transaction(() => {
      const v = clean(db, req.body || {}, null);
      const keys = Object.keys(v); // keys come from our code, never from the user
      return db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((k) => `@${k}`).join(', ')})`)
        .run(v).lastInsertRowid;
    })();
    res.status(201).json({ id, message: 'Added.' });
  }));

  router.put(`/${path}/:id`, handle((req, res) => {
    const db = getDb();
    const id = db.transaction(() => {
      const old = mustExist(db, table, req.params.id, 'Record');
      const v = clean(db, { ...old, ...req.body }, old);
      db.prepare(`UPDATE ${table} SET ${Object.keys(v).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`)
        .run({ ...v, id: old.id });
      return old.id;
    })();
    res.json({ id, message: 'Saved.' });
  }));

  router.delete(`/${path}/:id`, handle((req, res) => {
    const db = getDb();
    db.transaction(() => {
      const row = mustExist(db, table, req.params.id, 'Record');
      if (beforeDelete) beforeDelete(db, row);
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
    })();
    res.json({ message: 'Deleted.' });
  }));
}

// ---------------------------------------------------------------- licence
router.post('/learners/:id/licence', handle((req, res) => {
  const db = getDb();
  const learner = mustExist(db, 'learners', req.params.id, 'Learner');
  const number = need(req.body?.ll_number, 'LL number');
  const issued = date(req.body?.ll_issue_date, 'Issue date');
  if (issued > schoolToday()) fail(400, 'Issue date cannot be in the future');

  const old = db.prepare('SELECT * FROM licence_records WHERE learner_id = ?').get(learner.id);
  const expired = old?.ll_expiry_date && old.ll_expiry_date < schoolToday();
  if (old?.rto_status === 'Passed' || (old?.rto_status === 'Test Booked' && !expired)) {
    fail(409, `Licence cannot be changed while status is ${old.rto_status}`, 'LICENCE_LOCKED');
  }
  db.prepare(`
    INSERT INTO licence_records (learner_id, ll_number, ll_issue_date, test_eligible_date, ll_expiry_date, rto_status, updated_at)
    VALUES (?, ?, ?, ?, ?, 'LL Issued', ?)
    ON CONFLICT(learner_id) DO UPDATE SET ll_number = excluded.ll_number,
      ll_issue_date = excluded.ll_issue_date, test_eligible_date = excluded.test_eligible_date,
      ll_expiry_date = excluded.ll_expiry_date, rto_status = 'LL Issued', updated_at = excluded.updated_at
  `).run(learner.id, number, issued, addDaysStr(issued, config.RTO_LL_WAIT_DAYS),
    addMonthsStr(issued, config.LL_VALID_MONTHS), nowLocal());
  res.json({ message: `Licence saved for ${learner.full_name}.` });
}));

// ---------------------------------------------------------------- notifications
router.post('/notifications/:id/read', handle((req, res) => {
  const db = getDb();
  const row = mustExist(db, 'notifications', req.params.id, 'Notification');
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(row.id);
  res.json({ message: 'Marked as read.' });
}));

module.exports = router;
