'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'firstgear-gaps-'));
process.env.DB_PATH = path.join(tempDir, 'firstgear.db');
delete process.env.AUTH_DISABLED;

const app = require('../server');
const config = require('../config');
const { initDb, getDb } = require('../db/database');
const { todayStr, addDaysStr } = require('../db/helpers');

const d = (n) => addDaysStr(todayStr(), n);
const auth = 'Basic ' + Buffer.from(`${config.ADMIN_USER}:${config.ADMIN_PASSWORD}`).toString('base64');

test('login, billing, licence, lesson limits and staff records', async (t) => {
  initDb({ force: true });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); getDb().close(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  const call = async (method, route, body) => {
    const res = await fetch(base + route, {
      method,
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  const ok = async (method, route, body, status = method === 'POST' ? 201 : 200) => {
    const res = await call(method, route, body);
    assert.equal(res.status, status, `${method} ${route}: ${JSON.stringify(res.data)}`);
    return res.data;
  };
  const bills = (learnerId) => getDb().prepare('SELECT * FROM invoices WHERE learner_id = ?').all(learnerId);

  assert.equal((await fetch(`${base}/api/learners`)).status, 401);
  assert.equal((await fetch(`${base}/`)).status, 401);

  // Convert: bill + licence record + assignments
  const enquiry = await ok('POST', '/api/enquiries', { full_name: 'New Person', phone: '1', interested_course_id: 4 });
  const car = await ok('POST', '/api/enquiries', { full_name: 'Car Person', phone: '2', interested_course_id: 3 });
  const refresher = (await ok('POST', `/api/enquiries/${enquiry.id}/convert`, {})).id;
  const learner = (await ok('POST', `/api/enquiries/${car.id}/convert`, { assigned_instructor_id: 2, assigned_vehicle_id: 1 })).id;
  assert.equal(bills(refresher)[0].total_paise, 82600);
  assert.equal(bills(learner)[0].total_paise, 1359000);

  // Licence then RTO booking
  await ok('POST', `/api/learners/${learner}/licence`, { ll_number: 'X1', ll_issue_date: d(1) }, 400);
  await ok('POST', `/api/learners/${learner}/licence`, { ll_number: 'X1', ll_issue_date: d(-40) }, 200);
  await ok('POST', '/api/rto-bookings', { learner_id: learner, test_date: d(2), rto_office: 'RTO' });

  // No over-booking, no completing future lessons, extra lessons billed on completion
  const slot = { learner_id: refresher, instructor_id: 5, vehicle_id: 4, lesson_date: d(3), start_time: '10:00' };
  const lesson = await ok('POST', '/api/lessons', slot);
  await ok('POST', '/api/lessons', { ...slot, start_time: '12:00' }, 409);
  await ok('POST', `/api/lessons/${lesson.id}/complete`, {}, 409);
  const extra = await ok('POST', '/api/lessons', { ...slot, start_time: '12:00', lesson_type: 'Extra' });
  getDb().prepare('UPDATE lessons SET lesson_date = ? WHERE id IN (?, ?)').run(d(-2), lesson.id, extra.id);
  await ok('POST', `/api/lessons/${lesson.id}/complete`, {}, 200);
  await ok('POST', `/api/lessons/${extra.id}/complete`, {}, 200);
  const row = getDb().prepare('SELECT * FROM learners WHERE id = ?').get(refresher);
  assert.deepEqual([row.lessons_completed, row.lessons_remaining], [1, 0]);
  assert.equal(bills(refresher).at(-1).total_paise, 53100);

  // Instructor add / edit / delete
  const person = { name: 'Test', phone: '3', gender: 'Male', shift: 'Morning', shift_start: '06:00', shift_end: '14:00', hourly_rate_inr: '300' };
  const { id } = await ok('POST', '/api/instructors', person);
  await ok('PUT', `/api/instructors/${id}`, { name: 'Renamed', active: 0 });
  assert.equal((await ok('GET', `/api/instructors/${id}`)).name, 'Renamed');
  await ok('DELETE', `/api/instructors/${id}`);
  await ok('DELETE', '/api/instructors/1', undefined, 409);
  await ok('PUT', '/api/instructors/2', { active: 0 }, 409);

  // Other records: add, edit, delete
  const samples = {
    'instructor-leaves': { instructor_id: 3, start_date: d(40), end_date: d(41), status: 'Approved' },
    'fuel-logs': { vehicle_id: 1, log_date: d(0), litres: 10, cost_inr: 1000 },
    'mock-tests': { learner_id: 1, score: 40, total_questions: 50 },
    documents: { learner_id: 1, doc_type: 'PAN Card', verified: 1 },
  };
  for (const [name, body] of Object.entries(samples)) {
    const added = await ok('POST', `/api/${name}`, body);
    await ok('PUT', `/api/${name}/${added.id}`, {});
    await ok('DELETE', `/api/${name}/${added.id}`);
  }
  await ok('POST', '/api/notifications/1/read', {}, 200);
});
