// ============================================================================
// routes/phase5.js — Phase 5 finishing workflows
//
// Printable GST invoice and the guarded demo-database reset used for the
// hackathon demonstration. Both run on the backend.
// ============================================================================
const express = require('express');
const { initDb, getDb } = require('../db/database');
const { formatINR, nowLocal } = require('../db/helpers');
const { getPaymentRequirement } = require('../db/paymentRules');

const router = express.Router();

function fail(status, message, code = 'REQUEST_ERROR') {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  throw error;
}

function handle(fn) {
  return (req, res, next) => {
    try { fn(req, res); } catch (error) { next(error); }
  };
}

function asId(value, field) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) fail(400, `${field} must be a positive integer`, 'INVALID_ID');
  return number;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function money(paise) {
  return esc(formatINR(paise || 0));
}

// A standalone, print-friendly bill. Inline CSS keeps it printable without a
// frontend framework or external assets.
router.get('/invoices/:id/print', handle((req, res) => {
  const db = getDb();
  const invoiceId = asId(req.params.id, 'invoice id');
  const invoice = db.prepare(`
    SELECT inv.*, l.full_name AS learner, l.phone AS learner_phone,
           c.name AS course_name
    FROM invoices inv
    JOIN learners l ON l.id = inv.learner_id
    LEFT JOIN courses c ON c.id = inv.course_id
    WHERE inv.id = ?
  `).get(invoiceId);
  if (!invoice) fail(404, 'Invoice not found', 'INVOICE_NOT_FOUND');
  const payments = db.prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_at').all(invoiceId);
  const paid = payments.reduce((sum, payment) => sum + payment.amount_paise, 0);
  const requirement = getPaymentRequirement(invoice.total_paise, paid);
  const balance = requirement.balance_paise;
  if (!requirement.fully_paid) {
    fail(
      409,
      `Bill can be printed only after full payment; ${formatINR(balance)} is still due`,
      'FULL_PAYMENT_REQUIRED',
      { balance_paise: balance, minimum_payment_paise: requirement.minimum_payment_paise },
    );
  }

  const paymentRows = payments.length
    ? payments.map((payment) => `<tr><td>${esc(payment.paid_at)}</td><td>${esc(payment.method)}</td><td>${money(payment.amount_paise)}</td><td>${esc(payment.note || '—')}</td></tr>`).join('')
    : '<tr><td colspan="4">No payments recorded.</td></tr>';

  res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>FirstGear invoice ${esc(invoice.invoice_no)}</title>
<style>
  body{font-family:Arial,sans-serif;color:#0f172a;margin:32px;max-width:850px;margin-left:auto;margin-right:auto}
  h1{margin-bottom:4px} .muted{color:#64748b} .head{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #0f172a;padding-bottom:16px}
  table{width:100%;border-collapse:collapse;margin-top:18px}th,td{text-align:left;padding:9px;border-bottom:1px solid #e2e8f0}th{background:#f1f5f9}
  .total{font-size:20px;font-weight:bold}.actions{margin-top:24px} @media print{.actions{display:none}body{margin:0}}
</style></head><body>
  <div class="head"><div><h1>FirstGear Driving School</h1><div class="muted">Pune · GST invoice</div></div><div><strong>${esc(invoice.invoice_no)}</strong><br><span class="muted">Issued ${esc(invoice.issue_date)}</span></div></div>
  <h2>Billed to</h2><p><strong>${esc(invoice.learner)}</strong><br>${esc(invoice.learner_phone || '')}<br>${esc(invoice.course_name || '')}</p>
  <table><thead><tr><th>Description</th><th>Amount</th></tr></thead><tbody>
    <tr><td>School course fee</td><td>${money(invoice.school_fee_paise)}</td></tr>
    <tr><td>GST (18% on school fee + extra lessons)</td><td>${money(invoice.gst_paise)}</td></tr>
    <tr><td>Government RTO fee (not taxed)</td><td>${money(invoice.govt_rto_fee_paise)}</td></tr>
    <tr><td>Extra lessons</td><td>${money(invoice.extra_lessons_fee_paise)}</td></tr>
    <tr class="total"><td>Total</td><td>${money(invoice.total_paise)}</td></tr>
    <tr><td>Paid</td><td>${money(paid)}</td></tr>
    <tr><td><strong>Balance</strong></td><td><strong>${money(balance)}</strong></td></tr>
  </tbody></table>
  <h2>Payments</h2><table><thead><tr><th>Date</th><th>Method</th><th>Amount</th><th>Note</th></tr></thead><tbody>${paymentRows}</tbody></table>
  <p class="muted">Invoice status: ${esc(invoice.status)} · Generated ${esc(nowLocal())}</p>
  <div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
</body></html>`);
}));

// Guarded reset for the demo. The confirmation flag prevents an accidental
// GET or a blank POST from wiping the database.
router.post('/admin/reset', handle((req, res) => {
  if (!req.body || req.body.confirm !== true) {
    fail(400, 'Send {"confirm":true} to reset the demo database', 'RESET_CONFIRMATION_REQUIRED');
  }
  initDb({ force: true });
  const db = getDb();
  const tables = ['courses', 'instructors', 'enquiries', 'learners', 'vehicles', 'lessons', 'invoices', 'payments'];
  const stats = {};
  for (const table of tables) stats[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  res.json({ message: 'Demo database reset and seeded successfully.', stats });
}));

module.exports = router;
