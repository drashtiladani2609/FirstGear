'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'firstgear-payment-overview-'));
process.env.DB_PATH = path.join(tempDir, 'firstgear.db');
process.env.AUTH_DISABLED = '1';

const app = require('../server');
const { initDb, getDb } = require('../db/database');
const { addDaysStr, todayStr } = require('../db/helpers');
const {
  FULL_REMAINING_REQUIRED,
  MINIMUM_50_PERCENT_OF_TOTAL,
  PAID,
  getPaymentRequirement,
} = require('../db/paymentRules');

let base;
let server;
let invoiceSequence = 0;

async function request(method, route, body) {
  const response = await fetch(base + route, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { /* Printable HTML response. */ }
  return { status: response.status, data, text };
}

function resetDb() {
  initDb({ force: true });
  return getDb();
}

function createInvoice(db, totalPaise, paidPaise = 0) {
  invoiceSequence += 1;
  const status = paidPaise === 0 ? 'Unpaid' : (paidPaise >= totalPaise ? 'Paid' : 'Partial');
  const invoice = db.prepare(`
    INSERT INTO invoices
      (invoice_no, learner_id, course_id, issue_date, school_fee_paise, gst_paise,
       govt_rto_fee_paise, extra_lessons_fee_paise, total_paise, status)
    VALUES (?, 1, 1, ?, ?, 0, 0, 0, ?, ?)
  `).run(`TEST-${invoiceSequence}`, todayStr(), totalPaise, totalPaise, status).lastInsertRowid;
  if (paidPaise > 0) {
    db.prepare("INSERT INTO payments(invoice_id, amount_paise, method) VALUES(?, ?, 'Cash')")
      .run(invoice, paidPaise);
  }
  return invoice;
}

function paymentCount(db, invoiceId) {
  return db.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?').get(invoiceId).n;
}

test('payment rules use invoice total and treat exactly 50% due as full remaining', () => {
  assert.deepEqual(getPaymentRequirement(10000, 0), {
    balance_paise: 10000,
    minimum_payment_paise: 5000,
    payment_rule: MINIMUM_50_PERCENT_OF_TOTAL,
    fully_paid: false,
  });
  assert.equal(getPaymentRequirement(10000, 5000).payment_rule, FULL_REMAINING_REQUIRED);
  assert.equal(getPaymentRequirement(10000, 5000).minimum_payment_paise, 5000);
  assert.equal(getPaymentRequirement(10000, 6000).payment_rule, FULL_REMAINING_REQUIRED);
  assert.equal(getPaymentRequirement(10000, 6000).minimum_payment_paise, 4000);
  assert.equal(getPaymentRequirement(10000, 1000).payment_rule, MINIMUM_50_PERCENT_OF_TOTAL);
  assert.equal(getPaymentRequirement(10000, 1000).minimum_payment_paise, 5000);
  assert.equal(getPaymentRequirement(10001, 0).minimum_payment_paise, 5001);
  assert.equal(getPaymentRequirement(10001, 5001).payment_rule, FULL_REMAINING_REQUIRED);
  assert.equal(getPaymentRequirement(10000, 10000).payment_rule, PAID);
  assert.equal(getPaymentRequirement(10000, 10000).fully_paid, true);
});

test('payment, printing, RTO office, fine and dashboard regressions', async (t) => {
  resetDb();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    getDb().close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await t.test('due above 50% allows partial payment from 50% of total; printing waits for full payment', async () => {
    const db = resetDb();
    const invoiceId = createInvoice(db, 10000);

    let result = await request('GET', `/api/invoices/${invoiceId}/print`);
    assert.equal(result.status, 409);
    assert.equal(result.data.code, 'FULL_PAYMENT_REQUIRED');

    result = await request('POST', '/api/payments', { invoice_id: invoiceId, amount_paise: 4999, method: 'Cash' });
    assert.equal(result.status, 409);
    assert.equal(result.data.code, 'MINIMUM_PAYMENT_REQUIRED');
    assert.equal(result.data.details.minimum_payment_paise, 5000);
    assert.equal(paymentCount(db, invoiceId), 0);

    result = await request('POST', '/api/payments', { invoice_id: invoiceId, amount_paise: 5000, method: 'UPI' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.invoice.status, 'Partial');
    assert.equal(result.data.balance_paise, 5000);
    assert.equal(result.data.payment_requirement.payment_rule, FULL_REMAINING_REQUIRED);

    result = await request('GET', `/api/invoices/${invoiceId}/print`);
    assert.equal(result.status, 409);
    result = await request('POST', '/api/payments', { invoice_id: invoiceId, amount_paise: 4999, method: 'Card' });
    assert.equal(result.status, 409);
    assert.equal(result.data.code, 'FULL_REMAINING_PAYMENT_REQUIRED');

    result = await request('POST', '/api/payments', { invoice_id: invoiceId, amount_paise: 5000, method: 'Card' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.invoice.status, 'Paid');
    assert.equal(result.data.payment_requirement.fully_paid, true);
    result = await request('GET', `/api/invoices/${invoiceId}/print`);
    assert.equal(result.status, 200);
    assert.match(result.text, /Print \/ Save as PDF/);

    const directFullInvoice = createInvoice(db, 10000);
    result = await request('POST', '/api/payments', { invoice_id: directFullInvoice, amount_paise: 10000, method: 'Cash' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.invoice.status, 'Paid');
    result = await request('GET', `/api/invoices/${directFullInvoice}/print`);
    assert.equal(result.status, 200);
  });

  await t.test('due at or below 50% requires the exact full remaining balance', async () => {
    const db = resetDb();
    for (const [paid, balance] of [[5000, 5000], [6000, 4000]]) {
      const invoiceId = createInvoice(db, 10000, paid);
      let result = await request('POST', '/api/payments', { invoice_id: invoiceId, amount_paise: balance - 1, method: 'Cash' });
      assert.equal(result.status, 409);
      assert.equal(result.data.code, 'FULL_REMAINING_PAYMENT_REQUIRED');
      assert.equal(paymentCount(db, invoiceId), 1);

      result = await request('POST', '/api/payments', { invoice_id: invoiceId, amount_paise: balance, method: 'Cash' });
      assert.equal(result.status, 201, JSON.stringify(result.data));
      assert.equal(result.data.invoice.status, 'Paid');
      assert.equal(result.data.balance_paise, 0);
    }
  });

  await t.test('RTO office is compulsory and is saved on a valid booking', async () => {
    const db = resetDb();
    const before = db.prepare('SELECT COUNT(*) AS n FROM rto_test_bookings').get().n;
    const booking = { learner_id: 2, vehicle_id: 7, test_date: addDaysStr(todayStr(), 12) };
    for (const rto_office of [undefined, '', '   ']) {
      const result = await request('POST', '/api/rto-bookings', { ...booking, rto_office });
      assert.equal(result.status, 400);
      assert.equal(result.data.error, 'rto_office is required');
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rto_test_bookings').get().n, before);

    const result = await request('POST', '/api/rto-bookings', { ...booking, rto_office: 'Shivajinagar RTO' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.booking.rto_office, 'Shivajinagar RTO');
    assert.equal(db.prepare('SELECT rto_office FROM rto_test_bookings WHERE id = ?').get(result.data.id).rto_office, 'Shivajinagar RTO');
  });

  await t.test('traffic-fine API returns the matched learner name for the UI', async () => {
    const db = resetDb();
    const date = todayStr();
    const lessonId = db.prepare(`
      INSERT INTO lessons
        (learner_id, course_id, instructor_id, vehicle_id, lesson_date, start_time, end_time,
         lesson_type, pickup_required, fee_paise, status, chargeable)
      VALUES (10, 2, 9, 1, ?, '18:00', '18:45', 'Course', 0, 0, 'Scheduled', 1)
    `).run(date).lastInsertRowid;
    const learner = db.prepare('SELECT full_name FROM learners WHERE id = 10').get();
    const fineId = db.prepare(`
      INSERT INTO traffic_fines(vehicle_id, violation_date, violation_time, reason, amount_paise, status)
      VALUES (1, ?, '18:15', 'Regression fine', 10000, 'Unpaid')
    `).run(date).lastInsertRowid;

    let result = await request('POST', `/api/traffic-fines/${fineId}/trace`, {});
    assert.equal(result.status, 200, JSON.stringify(result.data));
    result = await request('GET', '/api/traffic-fines');
    const fine = result.data.find((row) => row.id === fineId);
    assert.equal(fine.matched_lesson_id, lessonId);
    assert.equal(fine.traced_learner, learner.full_name);

    const frontend = fs.readFileSync(path.join(__dirname, '..', 'public', 'phase45.js'), 'utf8');
    assert.match(frontend, /label: 'Trace'[\s\S]*?row\.traced_learner/);
    assert.doesNotMatch(frontend, /Lesson #\$\{esc\(row\.matched_lesson_id/);
  });

  await t.test('Available Vehicles includes every Active vehicle and reports renewals separately', async () => {
    const db = resetDb();
    const active = db.prepare("SELECT id FROM vehicles WHERE status = 'Active' ORDER BY id").all();
    assert(active.length >= 2);
    const [renewedId, expiredId] = active.map((row) => row.id);
    const today = todayStr();
    const oldExpiry = addDaysStr(today, -1);
    const renewedExpiry = addDaysStr(today, 365);

    for (const vehicleId of [renewedId, expiredId]) {
      db.prepare("DELETE FROM vehicle_documents WHERE vehicle_id = ? AND doc_type = 'Insurance'").run(vehicleId);
    }
    db.prepare("INSERT INTO vehicle_documents(vehicle_id, doc_type, start_date, expiry_date) VALUES(?, 'Insurance', ?, ?)")
      .run(renewedId, addDaysStr(today, -30), oldExpiry);
    db.prepare("INSERT INTO vehicle_documents(vehicle_id, doc_type, start_date, expiry_date) VALUES(?, 'Insurance', ?, ?)")
      .run(renewedId, today, renewedExpiry);
    db.prepare("INSERT INTO vehicle_documents(vehicle_id, doc_type, start_date, expiry_date) VALUES(?, 'Insurance', ?, ?)")
      .run(expiredId, addDaysStr(today, -30), oldExpiry);

    const result = await request('GET', '/api/dashboard');
    assert.equal(result.status, 200);
    assert.equal(result.data.kpis.available_vehicles, active.length);
    assert.equal(result.data.available_vehicles.length, active.length);
    const renewed = result.data.available_vehicles.find((vehicle) => vehicle.id === renewedId);
    const expired = result.data.available_vehicles.find((vehicle) => vehicle.id === expiredId);
    assert.equal(renewed.status, 'Active');
    assert.equal(renewed.insurance.status, 'valid');
    assert.equal(renewed.insurance.expiry_date, renewedExpiry);
    assert.equal(expired.status, 'Active');
    assert.equal(expired.insurance.status, 'expired');
    assert.equal(expired.insurance.expiry_date, oldExpiry);
    assert(result.data.available_vehicles.every((vehicle) => vehicle.status === 'Active'));

    db.prepare("DELETE FROM vehicle_documents WHERE vehicle_id = ? AND doc_type = 'Insurance'").run(expiredId);
    db.prepare("INSERT INTO vehicle_documents(vehicle_id, doc_type, start_date, expiry_date) VALUES(?, 'Insurance', ?, ?)")
      .run(expiredId, addDaysStr(today, 1), addDaysStr(today, 30));
    const notStarted = await request('GET', '/api/dashboard');
    assert.equal(notStarted.data.available_vehicles.find((vehicle) => vehicle.id === expiredId).insurance.status, 'not_started');
    db.prepare("DELETE FROM vehicle_documents WHERE vehicle_id = ? AND doc_type = 'Insurance'").run(expiredId);
    const missing = await request('GET', '/api/dashboard');
    assert.equal(missing.data.available_vehicles.find((vehicle) => vehicle.id === expiredId).insurance.status, 'missing');
  });

  await t.test('Today’s lessons use the India school date rather than the server UTC date', async () => {
    const db = resetDb();
    const indiaDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Calcutta', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const result = await request('GET', '/api/dashboard');
    assert.equal(result.status, 200);
    const expectedCount = db.prepare("SELECT COUNT(*) AS n FROM lessons WHERE lesson_date = ? AND status <> 'Cancelled'").get(indiaDate).n;
    assert.equal(result.data.kpis.lessons_today, expectedCount);
    assert.equal(result.data.today_lessons.length, expectedCount);
    assert(result.data.today_lessons.every((lesson) => lesson.lesson_date === indiaDate));
  });

  await t.test('Timetable controls and original Overview markup are preserved', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.doesNotMatch(html, /<!--[^\n]*<!--/);
    assert.doesNotMatch(html, /7 AM Timetable/);
    assert.match(html, /<h2>Today's lessons<\/h2>/);
    assert.match(html, /id="today-lessons"/);
    assert.doesNotMatch(html, /id="available-vehicles"/);
    assert.match(html, /<h2>Timetable<\/h2>/);
    assert.match(html, /id="timetable-today"[^>]*>Today<\/button>/);
    assert.match(html, /id="timetable-clear"[^>]*>Next 7 days<\/button>/);
    assert.match(html, /name="rto_office"[^>]*required/);
    assert.match(appJs, /renderTodayLessons/);
    assert.match(appJs, /label: 'Vehicles in Service'/);
    assert.match(appJs, /label: 'Lessons Today'/);
    assert.doesNotMatch(appJs, /label: 'Available Vehicles'/);
    assert.match(appJs, /label: 'Bill'[\s\S]*?r\.status === 'Paid'[\s\S]*?\/print/);
  });
});
