// ============================================================================
// routes/crud.js — create, read, update and delete fleet/fine records.
// Read lists remain in routes/index.js. Business rules and money/date
// validation stay on the backend; the browser only submits form values.
// ============================================================================
const express = require('express');
const { getDb } = require('../db/database');
const { todayStr, parseDate, toPaise, formatINR } = require('../db/helpers');

const router = express.Router();

const VEHICLE_TYPES = ['Car', 'Scooter'];
const VEHICLE_STATUSES = ['Active', 'Breakdown', 'Service', 'Retired'];
const DOCUMENT_TYPES = ['Insurance', 'PUC', 'RC', 'Fitness'];
const MAINTENANCE_TYPES = ['Routine Service', 'Breakdown', 'Repair', 'Insurance Renewal', 'PUC', 'Tyre', 'Other'];
const FINE_STATUSES = ['Unpaid', 'Traced', 'Paid'];

function fail(status, message, code = 'REQUEST_ERROR', details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  throw error;
}

function handle(fn) {
  return (req, res, next) => {
    try { fn(req, res); } catch (error) { next(error); }
  };
}

function text(value, field, required = true) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) fail(400, `${field} is required`, 'VALIDATION_ERROR');
    return null;
  }
  return String(value).trim();
}

function optionalText(value, field) {
  return text(value, field, false);
}

function field(body, key, existing) {
  return body[key] !== undefined ? body[key] : existing ? existing[key] : undefined;
}

function asId(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    fail(400, `${fieldName} is required`, 'VALIDATION_ERROR');
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    fail(400, `${fieldName} must be a positive integer`, 'INVALID_ID');
  }
  return number;
}

function optionalId(value, fieldName) {
  if (value === undefined || value === null || value === '') return null;
  return asId(value, fieldName);
}

function dateValue(value, fieldName, required = true) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) fail(400, `${fieldName} is required`, 'VALIDATION_ERROR');
    return null;
  }
  const date = text(value, fieldName);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    fail(400, `${fieldName} must use YYYY-MM-DD`, 'INVALID_DATE');
  }
  const parsed = parseDate(date);
  if (Number.isNaN(parsed.getTime()) || todayStr(parsed) !== date) {
    fail(400, `${fieldName} is invalid`, 'INVALID_DATE');
  }
  return date;
}

function timeValue(value, fieldName) {
  const time = text(value, fieldName);
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    fail(400, `${fieldName} must use HH:MM`, 'INVALID_TIME');
  }
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
}

function choice(value, fieldName, allowed, fallback) {
  const actual = value === undefined || value === null || value === '' ? fallback : value;
  if (!allowed.includes(actual)) fail(400, `${fieldName} must be one of: ${allowed.join(', ')}`, 'INVALID_VALUE');
  return actual;
}

function boolValue(value, fieldName, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  if ([true, 1, '1', 'true', 'on'].includes(value)) return 1;
  if ([false, 0, '0', 'false', 'off'].includes(value)) return 0;
  fail(400, `${fieldName} must be true or false`, 'INVALID_BOOLEAN');
}

function optionalInteger(value, fieldName, minimum = 0) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum) {
    fail(400, `${fieldName} must be a whole number of at least ${minimum}`, 'INVALID_NUMBER');
  }
  return number;
}

// Accept either paise or rupees. The database always stores integer paise.
function paiseValue(body, fieldName, existing, { required = false, allowZero = true } = {}) {
  const paiseKey = `${fieldName}_paise`;
  const inrKey = `${fieldName}_inr`;
  let paise;
  if (body[paiseKey] !== undefined && body[paiseKey] !== null && body[paiseKey] !== '') {
    paise = Number(body[paiseKey]);
  } else if (body[inrKey] !== undefined && body[inrKey] !== null && body[inrKey] !== '') {
    const inr = Number(body[inrKey]);
    if (!Number.isFinite(inr)) fail(400, `${fieldName} amount is invalid`, 'INVALID_AMOUNT');
    paise = toPaise(inr);
  } else if (existing) {
    paise = existing[paiseKey];
  } else if (required) {
    fail(400, `${fieldName} amount is required`, 'VALIDATION_ERROR');
  } else {
    paise = 0;
  }
  if (!Number.isInteger(paise) || paise < 0 || (!allowZero && paise === 0)) {
    fail(400, `${fieldName} amount must be ${allowZero ? 'zero or greater' : 'greater than zero'}`, 'INVALID_AMOUNT');
  }
  return paise;
}

function requireVehicle(db, id) {
  const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
  if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
  return vehicle;
}

function getVehicle(db, id) {
  return db.prepare(`
    SELECT v.*, i.name AS instructor_name
    FROM vehicles v LEFT JOIN instructors i ON i.id = v.assigned_instructor_id
    WHERE v.id = ?
  `).get(id);
}

function vehicleValues(db, body, existing = null) {
  const name = text(field(body, 'name', existing), 'name');
  const vehicleType = choice(field(body, 'vehicle_type', existing), 'vehicle_type', VEHICLE_TYPES, existing?.vehicle_type || 'Car');
  const registrationNo = text(field(body, 'registration_no', existing), 'registration_no').toUpperCase();
  const status = choice(field(body, 'status', existing), 'status', VEHICLE_STATUSES, existing?.status || 'Active');
  const dualControl = boolValue(field(body, 'dual_control', existing), 'dual_control', existing ? existing.dual_control : 1);
  const instructorId = optionalId(field(body, 'assigned_instructor_id', existing), 'assigned_instructor_id');
  if (instructorId && !db.prepare('SELECT id FROM instructors WHERE id = ?').get(instructorId)) {
    fail(404, 'Assigned instructor not found', 'INSTRUCTOR_NOT_FOUND');
  }
  const duplicate = db.prepare('SELECT id FROM vehicles WHERE registration_no = ? AND id <> ?').get(registrationNo, existing?.id || 0);
  if (duplicate) fail(409, 'Registration number already exists', 'DUPLICATE_REGISTRATION');
  return {
    name,
    vehicle_type: vehicleType,
    registration_no: registrationNo,
    status,
    dual_control: dualControl,
    assigned_instructor_id: instructorId,
  };
}

function assertVehicleChangeAllowed(db, existing, values) {
  if (!existing) return;
  const lessonCount = db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE vehicle_id = ?').get(existing.id).n;
  const scheduledCount = db.prepare("SELECT COUNT(*) AS n FROM lessons WHERE vehicle_id = ? AND status = 'Scheduled'").get(existing.id).n;
  if (lessonCount && values.vehicle_type !== existing.vehicle_type) {
    fail(409, 'Vehicle type cannot change while lessons are linked to it', 'VEHICLE_TYPE_IN_USE');
  }
  if (values.status === 'Breakdown' && existing.status !== 'Breakdown') {
    fail(409, 'Use the breakdown action to reassign lessons and create the maintenance log', 'USE_BREAKDOWN_WORKFLOW');
  }
  if (existing.status === 'Breakdown' && values.status !== 'Breakdown') {
    fail(409, 'Use the recover action to restore the vehicle and close its breakdown log', 'USE_RECOVERY_WORKFLOW');
  }
  if (scheduledCount && values.status !== 'Active' && values.status !== existing.status) {
    fail(409, 'Vehicle has scheduled lessons; reassign or cancel them before changing its status', 'VEHICLE_HAS_SCHEDULED_LESSONS');
  }
}

function getDocument(db, id) {
  return db.prepare(`
    SELECT vd.*, v.name AS vehicle_name, v.vehicle_type
    FROM vehicle_documents vd JOIN vehicles v ON v.id = vd.vehicle_id
    WHERE vd.id = ?
  `).get(id);
}

function documentValues(db, body, existing = null) {
  const vehicleId = asId(field(body, 'vehicle_id', existing), 'vehicle_id');
  requireVehicle(db, vehicleId);
  const docType = choice(field(body, 'doc_type', existing), 'doc_type', DOCUMENT_TYPES, existing?.doc_type || 'Insurance');
  const expiryDate = dateValue(field(body, 'expiry_date', existing), 'expiry_date');
  const startDate = dateValue(field(body, 'start_date', existing), 'start_date', false);
  if (startDate && startDate > expiryDate) {
    fail(400, 'start_date cannot be after expiry_date', 'INVALID_DATE_RANGE');
  }
  return {
    vehicle_id: vehicleId,
    doc_type: docType,
    policy_number: optionalText(field(body, 'policy_number', existing), 'policy_number'),
    expiry_date: expiryDate,
    start_date: startDate,
  };
}

function getMaintenance(db, id) {
  return db.prepare(`
    SELECT m.*, v.name AS vehicle_name
    FROM maintenance_logs m JOIN vehicles v ON v.id = m.vehicle_id
    WHERE m.id = ?
  `).get(id);
}

function maintenanceValues(db, body, existing = null) {
  const vehicleId = asId(field(body, 'vehicle_id', existing), 'vehicle_id');
  requireVehicle(db, vehicleId);
  const logType = choice(field(body, 'log_type', existing), 'log_type', MAINTENANCE_TYPES, existing?.log_type || 'Routine Service');
  const values = {
    vehicle_id: vehicleId,
    log_type: logType,
    log_date: dateValue(field(body, 'log_date', existing), 'log_date'),
    cost_paise: paiseValue(body, 'cost', existing, { required: false, allowZero: true }),
    odometer_km: optionalInteger(field(body, 'odometer_km', existing), 'odometer_km'),
    next_due_date: dateValue(field(body, 'next_due_date', existing), 'next_due_date', false),
    resolved: boolValue(field(body, 'resolved', existing), 'resolved', existing ? existing.resolved : 0),
    description: optionalText(field(body, 'description', existing), 'description'),
  };
  const vehicle = requireVehicle(db, vehicleId);
  if (values.log_type === 'Breakdown' && values.resolved === 0) {
    if (!existing || existing.log_type !== 'Breakdown' || existing.resolved) {
      fail(409, 'Use the breakdown action to report a new breakdown and reassign lessons', 'USE_BREAKDOWN_WORKFLOW');
    }
    if (vehicle.status !== 'Breakdown') fail(409, 'An open breakdown log requires the vehicle to be in Breakdown', 'BREAKDOWN_STATE_MISMATCH');
    if (vehicleId !== existing.vehicle_id) fail(409, 'An open breakdown log cannot be moved to another vehicle', 'BREAKDOWN_VEHICLE_MISMATCH');
  }
  if (existing?.log_type === 'Breakdown' && existing.resolved === 0
      && (values.resolved === 1 || values.log_type !== 'Breakdown')) {
    fail(409, 'Use the recover action to close the breakdown and restore the vehicle', 'USE_RECOVERY_WORKFLOW');
  }
  return values;
}

function getFine(db, id) {
  return db.prepare(`
    SELECT f.*, v.name AS vehicle_name, ls.id AS matched_lesson_id,
           l.full_name AS traced_learner, i.name AS traced_instructor
    FROM traffic_fines f
    JOIN vehicles v ON v.id = f.vehicle_id
    LEFT JOIN lessons ls ON ls.id = f.matched_lesson_id
    LEFT JOIN learners l ON l.id = ls.learner_id
    LEFT JOIN instructors i ON i.id = ls.instructor_id
    WHERE f.id = ?
  `).get(id);
}

function fineValues(db, body, existing = null) {
  const vehicleId = asId(field(body, 'vehicle_id', existing), 'vehicle_id');
  requireVehicle(db, vehicleId);
  const violationDate = dateValue(field(body, 'violation_date', existing), 'violation_date');
  const violationTime = timeValue(field(body, 'violation_time', existing), 'violation_time');
  const reason = text(field(body, 'reason', existing), 'reason');
  const amountPaise = paiseValue(body, 'amount', existing, { required: !existing, allowZero: false });
  let status = choice(field(body, 'status', existing), 'status', FINE_STATUSES, existing?.status || 'Unpaid');
  let matchedLessonId = optionalId(field(body, 'matched_lesson_id', existing), 'matched_lesson_id');
  if (boolValue(body.clear_match, 'clear_match', 0) === 1) {
    matchedLessonId = null;
    if (status === 'Traced') status = 'Unpaid';
  }
  if (matchedLessonId) {
    const lesson = db.prepare('SELECT * FROM lessons WHERE id = ?').get(matchedLessonId);
    if (!lesson) fail(404, 'Matched lesson not found', 'LESSON_NOT_FOUND');
    const matches = lesson.vehicle_id === vehicleId
      && lesson.lesson_date === violationDate
      && lesson.start_time <= violationTime
      && lesson.end_time > violationTime;
    if (!matches) fail(409, 'Matched lesson does not match this vehicle, date and time', 'FINE_LESSON_MISMATCH');
    if (status === 'Unpaid') fail(409, 'A matched fine must be Traced or Paid', 'INVALID_FINE_STATUS');
  } else if (status === 'Traced') {
    fail(409, 'A traced fine needs a matched lesson; use the trace action', 'FINE_MATCH_REQUIRED');
  }
  return {
    vehicle_id: vehicleId,
    violation_date: violationDate,
    violation_time: violationTime,
    reason,
    amount_paise: amountPaise,
    matched_lesson_id: matchedLessonId,
    status,
  };
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------
router.post('/vehicles', handle((req, res) => {
  const db = getDb();
  const values = vehicleValues(db, req.body || {});
  if (values.status === 'Breakdown') {
    fail(409, 'Use the breakdown action to report a new breakdown and reassign lessons', 'USE_BREAKDOWN_WORKFLOW');
  }
  const info = db.prepare(`
    INSERT INTO vehicles (name, vehicle_type, registration_no, status, dual_control, assigned_instructor_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(values.name, values.vehicle_type, values.registration_no, values.status, values.dual_control, values.assigned_instructor_id);
  const vehicle = getVehicle(db, info.lastInsertRowid);
  res.status(201).json({ id: vehicle.id, vehicle, message: `${vehicle.name} created.` });
}));

router.get('/vehicles/:id', handle((req, res) => {
  const vehicle = getVehicle(getDb(), asId(req.params.id, 'vehicle id'));
  if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
  res.json(vehicle);
}));

router.put('/vehicles/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'vehicle id');
  const vehicle = db.transaction(() => {
    const existing = getVehicle(db, id);
    if (!existing) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
    const values = vehicleValues(db, req.body || {}, existing);
    assertVehicleChangeAllowed(db, existing, values);
    db.prepare(`
      UPDATE vehicles SET name = ?, vehicle_type = ?, registration_no = ?, status = ?,
        dual_control = ?, assigned_instructor_id = ? WHERE id = ?
    `).run(values.name, values.vehicle_type, values.registration_no, values.status, values.dual_control, values.assigned_instructor_id, id);
    return getVehicle(db, id);
  })();
  res.json({ id, vehicle, message: `${vehicle.name} updated.` });
}));

router.delete('/vehicles/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'vehicle id');
  const result = db.transaction(() => {
    const vehicle = getVehicle(db, id);
    if (!vehicle) fail(404, 'Vehicle not found', 'VEHICLE_NOT_FOUND');
    const references = [
      ['lessons', 'lessons', 'vehicle_id'],
      ['vehicle documents', 'vehicle_documents', 'vehicle_id'],
      ['maintenance logs', 'maintenance_logs', 'vehicle_id'],
      ['fuel logs', 'fuel_logs', 'vehicle_id'],
      ['traffic fines', 'traffic_fines', 'vehicle_id'],
      ['RTO bookings', 'rto_test_bookings', 'vehicle_id'],
      ['assigned learners', 'learners', 'assigned_vehicle_id'],
    ];
    const counts = {};
    for (const [label, table, column] of references) {
      counts[label] = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(id).n;
    }
    const used = Object.entries(counts).filter(([, count]) => count > 0);
    if (used.length) {
      fail(409, `Cannot delete ${vehicle.name}; it has ${used.map(([label, count]) => `${count} ${label}`).join(', ')}`, 'VEHICLE_HAS_RELATED_RECORDS', counts);
    }
    db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
    return vehicle;
  })();
  res.json({ id, message: `${result.name} deleted.` });
}));

// ---------------------------------------------------------------------------
// Vehicle documents
// ---------------------------------------------------------------------------
router.post('/vehicle-documents', handle((req, res) => {
  const db = getDb();
  const values = documentValues(db, req.body || {});
  const info = db.prepare(`
    INSERT INTO vehicle_documents (vehicle_id, doc_type, policy_number, expiry_date, start_date)
    VALUES (?, ?, ?, ?, ?)
  `).run(values.vehicle_id, values.doc_type, values.policy_number, values.expiry_date, values.start_date);
  const document = getDocument(db, info.lastInsertRowid);
  res.status(201).json({ id: document.id, document, message: `${document.doc_type} document added for ${document.vehicle_name}.` });
}));

router.get('/vehicle-documents/:id', handle((req, res) => {
  const document = getDocument(getDb(), asId(req.params.id, 'document id'));
  if (!document) fail(404, 'Vehicle document not found', 'DOCUMENT_NOT_FOUND');
  res.json(document);
}));

router.put('/vehicle-documents/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'document id');
  const existing = getDocument(db, id);
  if (!existing) fail(404, 'Vehicle document not found', 'DOCUMENT_NOT_FOUND');
  const values = documentValues(db, req.body || {}, existing);
  db.prepare(`
    UPDATE vehicle_documents SET vehicle_id = ?, doc_type = ?, policy_number = ?, expiry_date = ?, start_date = ?
    WHERE id = ?
  `).run(values.vehicle_id, values.doc_type, values.policy_number, values.expiry_date, values.start_date, id);
  const document = getDocument(db, id);
  res.json({ id, document, message: `${document.doc_type} document updated.` });
}));

router.delete('/vehicle-documents/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'document id');
  const document = getDocument(db, id);
  if (!document) fail(404, 'Vehicle document not found', 'DOCUMENT_NOT_FOUND');
  db.prepare('DELETE FROM vehicle_documents WHERE id = ?').run(id);
  res.json({ id, message: `${document.doc_type} document for ${document.vehicle_name} deleted.` });
}));

// ---------------------------------------------------------------------------
// Maintenance logs
// ---------------------------------------------------------------------------
router.post('/maintenance-logs', handle((req, res) => {
  const db = getDb();
  const values = maintenanceValues(db, req.body || {});
  const info = db.prepare(`
    INSERT INTO maintenance_logs
      (vehicle_id, log_type, log_date, cost_paise, odometer_km, next_due_date, resolved, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(values.vehicle_id, values.log_type, values.log_date, values.cost_paise, values.odometer_km, values.next_due_date, values.resolved, values.description);
  const log = getMaintenance(db, info.lastInsertRowid);
  res.status(201).json({ id: log.id, maintenance: log, message: `Maintenance log #${log.id} added for ${log.vehicle_name}.` });
}));

router.get('/maintenance-logs/:id', handle((req, res) => {
  const log = getMaintenance(getDb(), asId(req.params.id, 'maintenance log id'));
  if (!log) fail(404, 'Maintenance log not found', 'MAINTENANCE_NOT_FOUND');
  res.json(log);
}));

router.put('/maintenance-logs/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'maintenance log id');
  const existing = getMaintenance(db, id);
  if (!existing) fail(404, 'Maintenance log not found', 'MAINTENANCE_NOT_FOUND');
  const values = maintenanceValues(db, req.body || {}, existing);
  db.prepare(`
    UPDATE maintenance_logs SET vehicle_id = ?, log_type = ?, log_date = ?, cost_paise = ?,
      odometer_km = ?, next_due_date = ?, resolved = ?, description = ? WHERE id = ?
  `).run(values.vehicle_id, values.log_type, values.log_date, values.cost_paise, values.odometer_km, values.next_due_date, values.resolved, values.description, id);
  const log = getMaintenance(db, id);
  res.json({ id, maintenance: log, message: `Maintenance log #${id} updated.` });
}));

router.delete('/maintenance-logs/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'maintenance log id');
  const log = getMaintenance(db, id);
  if (!log) fail(404, 'Maintenance log not found', 'MAINTENANCE_NOT_FOUND');
  if (log.log_type === 'Breakdown' && !log.resolved) {
    fail(409, 'Recover the vehicle before deleting an open breakdown log', 'BREAKDOWN_LOG_OPEN');
  }
  db.prepare('DELETE FROM maintenance_logs WHERE id = ?').run(id);
  res.json({ id, message: `Maintenance log #${id} deleted.` });
}));

// ---------------------------------------------------------------------------
// Traffic fines
// ---------------------------------------------------------------------------
router.post('/traffic-fines', handle((req, res) => {
  const db = getDb();
  const values = fineValues(db, req.body || {});
  const info = db.prepare(`
    INSERT INTO traffic_fines
      (vehicle_id, violation_date, violation_time, reason, amount_paise, matched_lesson_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(values.vehicle_id, values.violation_date, values.violation_time, values.reason, values.amount_paise, values.matched_lesson_id, values.status);
  const fine = getFine(db, info.lastInsertRowid);
  res.status(201).json({ id: fine.id, fine, message: `Fine #${fine.id} added for ${fine.vehicle_name} (${formatINR(fine.amount_paise)}).` });
}));

router.get('/traffic-fines/:id', handle((req, res) => {
  const fine = getFine(getDb(), asId(req.params.id, 'fine id'));
  if (!fine) fail(404, 'Fine not found', 'FINE_NOT_FOUND');
  res.json(fine);
}));

router.put('/traffic-fines/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'fine id');
  const existing = getFine(db, id);
  if (!existing) fail(404, 'Fine not found', 'FINE_NOT_FOUND');
  const values = fineValues(db, req.body || {}, existing);
  db.prepare(`
    UPDATE traffic_fines SET vehicle_id = ?, violation_date = ?, violation_time = ?, reason = ?,
      amount_paise = ?, matched_lesson_id = ?, status = ? WHERE id = ?
  `).run(values.vehicle_id, values.violation_date, values.violation_time, values.reason, values.amount_paise, values.matched_lesson_id, values.status, id);
  const fine = getFine(db, id);
  res.json({ id, fine, message: `Fine #${id} updated.` });
}));

router.delete('/traffic-fines/:id', handle((req, res) => {
  const db = getDb();
  const id = asId(req.params.id, 'fine id');
  const fine = getFine(db, id);
  if (!fine) fail(404, 'Fine not found', 'FINE_NOT_FOUND');
  db.prepare('DELETE FROM traffic_fines WHERE id = ?').run(id);
  res.json({ id, message: `Fine #${id} deleted.` });
}));

module.exports = router;
