// ============================================================================
// db/helpers.js — small, dependency-free utility functions.
//
// WHY A SEPARATE FILE: dates, money and invoice numbers are needed by BOTH the
// seed script and the API routes. Sharing them here guarantees the seed data
// and the live API agree (e.g. the same "next Monday" and the same GST math).
// ============================================================================

function pad(n) {
  return String(n).padStart(2, '0');
}

// Local-date helpers (all "date" strings are 'YYYY-MM-DD', local time).
function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseDate(s) {
  const [y, m, dd] = s.split('-').map(Number);
  return new Date(y, m - 1, dd);
}
function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function addMonthsDate(d, n) {
  const x = new Date(d);
  x.setMonth(x.getMonth() + n);
  return x;
}
// Next Monday AFTER today (the PDF's "7 AM Monday rush").
function nextMonday(d = new Date()) {
  const x = new Date(d);
  const day = x.getDay();              // 0 = Sunday ... 6 = Saturday
  let delta = (8 - day) % 7;           // days until Monday
  if (delta === 0) delta = 7;          // if today IS Monday, go to next week
  x.setDate(x.getDate() + delta);
  return x;
}
function addDaysStr(dateStr, n) {
  return todayStr(addDays(parseDate(dateStr), n));
}
function addMonthsStr(dateStr, n) {
  return todayStr(addMonthsDate(parseDate(dateStr), n));
}

// 'HH:MM' arithmetic — used to compute a lesson's end_time from its duration.
function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
function timeAfter(hhmm, minutes) {
  const total = toMinutes(hhmm) + minutes;
  return `${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
}

// Money helpers — the single source of truth for paise <-> rupee conversion.
function toPaise(rupees) {
  return Math.round(Number(rupees) * 100);
}
function toRupees(paise) {
  return paise / 100;
}
function formatINR(paise) {
  return '₹' + toRupees(paise).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

// Local timestamp string for created_at / paid_at columns.
function nowLocal() {
  const d = new Date();
  return `${todayStr(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// Sequential GST invoice number, e.g. FG/2026/0001.
function nextInvoiceNo(db, dateStr) {
  const year = dateStr.slice(0, 4);
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM invoices WHERE invoice_no LIKE ?')
    .get(`FG/${year}/%`);
  return `FG/${year}/${String(row.n + 1).padStart(4, '0')}`;
}

module.exports = {
  pad,
  todayStr,
  parseDate,
  addDays,
  addDaysStr,
  addMonthsStr,
  nextMonday,
  toMinutes,
  timeAfter,
  toPaise,
  toRupees,
  formatINR,
  nowLocal,
  nextInvoiceNo,
};
