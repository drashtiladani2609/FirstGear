// ============================================================================
// Vehicle paper validity shared by every backend workflow that assigns a car
// or scooter to a learner. Dates are ISO school-local dates, so lexical
// comparison is safe after the route's existing date validation.
// ============================================================================

const REQUIRED_DOCUMENT_TYPES = ['Insurance', 'PUC', 'RC'];
const OPTIONAL_DOCUMENT_TYPES = ['Fitness'];

function issueMessage(issue) {
  const type = issue.doc_type;
  if (issue.reason === 'missing') return `${type} record is missing`;
  if (issue.reason === 'not_started') return `${type} starts on ${issue.start_date}`;
  if (issue.reason === 'expired') return `${type} expired on ${issue.expiry_date}`;
  return `${type} is not valid on the requested date`;
}

function getVehicleDocumentIssues(db, vehicleId, serviceDate, options = {}) {
  const requiredTypes = options.requiredTypes || REQUIRED_DOCUMENT_TYPES;
  const includeOptional = options.includeOptional !== false;
  const documents = db.prepare(`
    SELECT id, doc_type, start_date, expiry_date
    FROM vehicle_documents
    WHERE vehicle_id = ?
    ORDER BY id
  `).all(vehicleId);
  const types = includeOptional
    ? [...requiredTypes, ...OPTIONAL_DOCUMENT_TYPES.filter((type) => !requiredTypes.includes(type))]
    : requiredTypes;
  const issues = [];

  for (const docType of types) {
    const records = documents.filter((document) => document.doc_type === docType);
    const required = requiredTypes.includes(docType);
    if (!records.length) {
      if (required) issues.push({ doc_type: docType, reason: 'missing', expiry_date: null, start_date: null });
      continue;
    }

    // A renewed document can coexist with an old expired row. The vehicle is
    // valid when at least one record covers the entire requested date.
    const valid = records.some((document) =>
      (!document.start_date || document.start_date <= serviceDate)
      && document.expiry_date >= serviceDate);
    if (valid) continue;

    const latestExpiry = records.reduce((latest, document) =>
      (!latest || document.expiry_date > latest.expiry_date) ? document : latest, null);
    const firstStart = records.reduce((first, document) =>
      (!first || (document.start_date && document.start_date < first)) ? document.start_date : first, null);
    let reason = 'not_valid';
    if (records.every((document) => document.expiry_date < serviceDate)) reason = 'expired';
    else if (records.every((document) => document.start_date && document.start_date > serviceDate)) reason = 'not_started';
    issues.push({
      doc_type: docType,
      reason,
      expiry_date: latestExpiry.expiry_date,
      start_date: firstStart || latestExpiry.start_date || null,
      document_ids: records.map((document) => document.id),
    });
  }
  return issues;
}

function assertVehicleDocumentsValid(db, vehicleId, serviceDate, context = 'vehicle booking') {
  const vehicle = db.prepare('SELECT id, name, registration_no FROM vehicles WHERE id = ?').get(vehicleId);
  if (!vehicle) {
    const error = new Error('Vehicle not found');
    error.status = 404;
    error.code = 'VEHICLE_NOT_FOUND';
    throw error;
  }
  const issues = getVehicleDocumentIssues(db, vehicleId, serviceDate);
  if (!issues.length) return vehicle;

  const error = new Error(
    `${vehicle.name} cannot be used for ${context} on ${serviceDate}: ${issues.map(issueMessage).join('; ')}.`,
  );
  error.status = 409;
  error.code = 'VEHICLE_DOCUMENT_INVALID';
  error.details = {
    vehicle_id: vehicle.id,
    vehicle_name: vehicle.name,
    registration_no: vehicle.registration_no,
    service_date: serviceDate,
    context,
    issues,
  };
  throw error;
}

module.exports = {
  REQUIRED_DOCUMENT_TYPES,
  OPTIONAL_DOCUMENT_TYPES,
  issueMessage,
  getVehicleDocumentIssues,
  assertVehicleDocumentsValid,
};
