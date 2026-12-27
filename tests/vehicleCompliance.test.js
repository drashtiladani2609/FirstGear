'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const Database = require('better-sqlite3');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'firstgear-compliance-'));
process.env.DB_PATH = path.join(tempDir, 'firstgear.db');
process.env.AUTH_DISABLED = '1';

const app = require('../server');
const { initDb, getDb } = require('../db/database');
const {
  getVehicleDocumentIssues, assertVehicleDocumentsValid,
} = require('../db/vehicleCompliance');

let base;
let server;

async function request(method, route, body) {
  const response = await fetch(base + route, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

const { todayStr, addDaysStr } = require('../db/helpers');
const d = (n) => addDaysStr(todayStr(), n);

function resetDb() {
  initDb({ force: true });
  return getDb();
}

function addLesson(db, vehicleId, date) {
  return db.prepare(`
    INSERT INTO lessons
      (learner_id, course_id, instructor_id, vehicle_id, lesson_date, start_time, end_time,
       lesson_type, pickup_required, fee_paise, status, chargeable)
    VALUES (10, 2, 9, ?, ?, '18:00', '18:45', 'Course', 0, 0, 'Scheduled', 1)
  `).run(vehicleId, date).lastInsertRowid;
}

test('vehicle paper date boundaries, missing records and renewals', () => {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO vehicles(name, vehicle_type, registration_no) VALUES('Test Car', 'Car', 'TEST')").run();
  const add = (type, start, expiry) => db.prepare(`
    INSERT INTO vehicle_documents(vehicle_id, doc_type, start_date, expiry_date)
    VALUES (1, ?, ?, ?)
  `).run(type, start, expiry);

  assert.deepEqual(getVehicleDocumentIssues(db, 1, '2027-01-30').map((issue) => issue.doc_type), ['Insurance', 'PUC', 'RC']);
  add('Insurance', '2026-01-01', '2027-01-07');
  add('PUC', '2026-01-01', '2027-12-31');
  add('RC', '2026-01-01', '2028-12-31');
  assert.equal(getVehicleDocumentIssues(db, 1, '2027-01-07').length, 0);
  assert.equal(getVehicleDocumentIssues(db, 1, '2027-01-30')[0].reason, 'expired');

  // A renewal is a separate row; an old expired row must not mask it.
  add('Insurance', '2027-01-08', '2027-12-31');
  assert.equal(getVehicleDocumentIssues(db, 1, '2027-01-30').length, 0);
  db.prepare("DELETE FROM vehicle_documents WHERE vehicle_id = 1 AND doc_type = 'Insurance' AND expiry_date = '2027-01-07'").run();
  db.prepare("UPDATE vehicle_documents SET start_date = '2027-02-01' WHERE vehicle_id = 1 AND doc_type = 'Insurance'").run();
  assert.equal(getVehicleDocumentIssues(db, 1, '2027-01-30')[0].reason, 'not_started');
  assert.throws(() => assertVehicleDocumentsValid(db, 1, '2027-01-30', 'test'), (error) => error.code === 'VEHICLE_DOCUMENT_INVALID');
  db.close();
});

test('API compliance and recovery workflows', async (t) => {
  resetDb();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    getDb().close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await t.test('Car 7 cannot be booked after its insurance expires', async () => {
    const db = resetDb();
    const lessonsBefore = db.prepare('SELECT COUNT(*) AS n FROM lessons').get().n;
    const bookingsBefore = db.prepare('SELECT COUNT(*) AS n FROM rto_test_bookings').get().n;
    for (const [route, body] of [
      ['/api/lessons', { learner_id: 10, instructor_id: 9, vehicle_id: 7, lesson_date: d(35), start_time: '18:00', lesson_type: 'Course' }],
      ['/api/rto-bookings', { learner_id: 10, vehicle_id: 7, test_date: d(35), test_time: '08:00', rto_office: 'Test RTO Office' }],
      // No vehicle_id means the learner's assigned Car 7 must be checked too.
      ['/api/rto-bookings', { learner_id: 10, test_date: d(35), rto_office: 'Test RTO Office' }],
    ]) {
      const result = await request('POST', route, body);
      assert.equal(result.status, 409);
      assert.equal(result.data.code, 'VEHICLE_DOCUMENT_INVALID');
      assert.match(result.data.error, /Car 7/);
      assert.match(result.data.error, new RegExp(`Insurance expired on ${d(12)}`));
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lessons').get().n, lessonsBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rto_test_bookings').get().n, bookingsBefore);
  });

  await t.test('expiry day, day after expiry and renewal behavior', async () => {
    const db = resetDb();
    let result = await request('POST', '/api/lessons', { learner_id: 10, instructor_id: 9, vehicle_id: 7, lesson_date: d(12), start_time: '18:00', lesson_type: 'Course' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    db.prepare('DELETE FROM lessons WHERE id = ?').run(result.data.id);
    result = await request('POST', '/api/rto-bookings', { learner_id: 2, vehicle_id: 7, test_date: d(12), rto_office: 'Test RTO Office' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    db.prepare('DELETE FROM rto_test_bookings WHERE id = ?').run(result.data.id);
    result = await request('POST', '/api/lessons', { learner_id: 10, instructor_id: 9, vehicle_id: 7, lesson_date: d(13), start_time: '18:00', lesson_type: 'Course' });
    assert.equal(result.status, 409);
    const renewal = db.prepare(`INSERT INTO vehicle_documents(vehicle_id, doc_type, expiry_date, start_date) VALUES(7, 'Insurance', '${d(365)}', '${d(13)}')`).run();
    result = await request('POST', '/api/lessons', { learner_id: 10, instructor_id: 9, vehicle_id: 7, lesson_date: d(35), start_time: '18:00', lesson_type: 'Course' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    db.prepare('DELETE FROM lessons WHERE id = ?').run(result.data.id);
    db.prepare('DELETE FROM vehicle_documents WHERE id = ?').run(renewal.lastInsertRowid);
  });

  await t.test('missing and not-yet-started papers are rejected', async () => {
    const db = resetDb();
    const insurance = db.prepare("SELECT * FROM vehicle_documents WHERE vehicle_id = 8 AND doc_type = 'Insurance'").get();
    db.prepare('DELETE FROM vehicle_documents WHERE id = ?').run(insurance.id);
    let result = await request('POST', '/api/lessons', { learner_id: 10, instructor_id: 9, vehicle_id: 8, lesson_date: d(36), start_time: '18:00', lesson_type: 'Course' });
    assert.equal(result.status, 409);
    assert(result.data.details.issues.some((issue) => issue.doc_type === 'Insurance' && issue.reason === 'missing'));
    db.prepare('INSERT INTO vehicle_documents(id, vehicle_id, doc_type, policy_number, expiry_date, start_date) VALUES(?, ?, ?, ?, ?, ?)').run(insurance.id, insurance.vehicle_id, insurance.doc_type, insurance.policy_number, insurance.expiry_date, insurance.start_date);
    db.prepare(`UPDATE vehicle_documents SET start_date = '${d(60)}', expiry_date = '${d(365)}' WHERE vehicle_id = 8 AND doc_type = 'Insurance'`).run();
    result = await request('POST', '/api/lessons', { learner_id: 10, instructor_id: 9, vehicle_id: 8, lesson_date: d(36), start_time: '18:00', lesson_type: 'Course' });
    assert.equal(result.status, 409);
    assert(result.data.details.issues.some((issue) => issue.doc_type === 'Insurance' && issue.reason === 'not_started'));
  });

  await t.test('invalid pending RTO result is blocked and alerted', async () => {
    const db = resetDb();
    const licence = db.prepare('SELECT id FROM licence_records WHERE learner_id = 10').get();
    const booking = db.prepare(`INSERT INTO rto_test_bookings(learner_id, licence_record_id, test_date, test_time, vehicle_id) VALUES(10, ?, '${d(35)}', '08:00', 7)`).run(licence.id);
    const id = booking.lastInsertRowid;
    let result = await request('GET', '/api/rto-alerts');
    assert(result.data.alerts.some((alert) => alert.type === 'vehicle_documents' && alert.booking_id === id));
    result = await request('POST', `/api/rto-bookings/${id}/result`, { result: 'Pass' });
    assert.equal(result.status, 409);
    assert.equal(result.data.code, 'VEHICLE_DOCUMENT_INVALID');
    assert.equal(db.prepare('SELECT result FROM rto_test_bookings WHERE id = ?').get(id).result, 'Pending');
  });

  await t.test('breakdown skips invalid replacements and rolls back if none remain', async () => {
    const db = resetDb();
    const firstLesson = addLesson(db, 11, d(65));
    for (const id of [1, 2, 3, 4, 5, 6, 7]) db.prepare(`UPDATE vehicle_documents SET expiry_date = '${d(1)}' WHERE vehicle_id = ? AND doc_type = 'Insurance'`).run(id);
    db.prepare(`UPDATE vehicle_documents SET expiry_date = '${d(1)}' WHERE vehicle_id = 8 AND doc_type = 'PUC'`).run();
    db.prepare(`UPDATE vehicle_documents SET expiry_date = '${d(365)}' WHERE vehicle_id = 9 AND doc_type = 'Insurance'`).run();
    db.prepare(`UPDATE vehicle_documents SET expiry_date = '${d(1)}' WHERE vehicle_id = 9 AND doc_type = 'RC'`).run();
    db.prepare(`UPDATE vehicle_documents SET expiry_date = '${d(365)}' WHERE vehicle_id = 10 AND doc_type = 'Insurance'`).run();
    let result = await request('POST', '/api/vehicles/11/breakdown', { reason: 'Compliance replacement test' });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.reassigned[0].new_vehicle, 'Car 10');
    assert.equal(db.prepare('SELECT vehicle_id FROM lessons WHERE id = ?').get(firstLesson).vehicle_id, 10);

    const secondLesson = addLesson(db, 9, d(66));
    db.prepare(`UPDATE vehicle_documents SET expiry_date = '${d(1)}' WHERE vehicle_id = 10 AND doc_type = 'Insurance'`).run();
    result = await request('POST', '/api/vehicles/9/breakdown', { reason: 'No compliant replacement test' });
    assert.equal(result.status, 409);
    assert.equal(result.data.code, 'NO_COMPLIANT_REPLACEMENT_VEHICLE');
    assert.equal(db.prepare('SELECT status FROM vehicles WHERE id = 9').get().status, 'Active');
    assert.equal(db.prepare('SELECT vehicle_id FROM lessons WHERE id = ?').get(secondLesson).vehicle_id, 9);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM maintenance_logs WHERE description = 'No compliant replacement test'").get().n, 0);
  });
});
