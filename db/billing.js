// Creates one GST bill. All amounts are integer paise.
// GST applies to the school fee and extra lessons, not to the government RTO fee.
const config = require('../config');
const { nextInvoiceNo } = require('./helpers');

function schoolToday() {
  return new Date(Date.now() + config.SCHOOL_UTC_OFFSET_MINUTES * 60000).toISOString().slice(0, 10);
}

function createInvoice(db, { learnerId, courseId, schoolPaise = 0, rtoPaise = 0, extraPaise = 0 }) {
  const date = schoolToday();
  const gst = Math.round((schoolPaise + extraPaise) * config.GST_RATE);
  const total = schoolPaise + gst + rtoPaise + extraPaise;
  return db.prepare(`
    INSERT INTO invoices (invoice_no, learner_id, course_id, issue_date, school_fee_paise,
      gst_paise, govt_rto_fee_paise, extra_lessons_fee_paise, total_paise)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(nextInvoiceNo(db, date), learnerId, courseId, date, schoolPaise, gst, rtoPaise, extraPaise, total)
    .lastInsertRowid;
}

module.exports = { createInvoice, schoolToday };
