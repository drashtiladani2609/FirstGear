// ============================================================================
// Staff & Records tab, and the "convert enquiry" form.
// Each screen section is described once in SECTIONS; the code below builds its
// form and table. All rules are checked by the server.
// ============================================================================
'use strict';

const yesNoText = (v) => (v ? 'Yes' : 'No');
const YES_NO = [[1, 'Yes'], [0, 'No']];
const same = (list) => list.map((v) => [v, v]);

// field: [name, label, type, choices]   choices: list, or a lookup name
const SECTIONS = [
  { path: 'instructors', title: 'Instructors', fields: [
    ['name', 'Name'], ['phone', 'Phone'], ['gender', 'Gender', 'select', same(['Female', 'Male', 'Other'])],
    ['shift', 'Shift', 'select', same(['Morning', 'Evening', 'Full'])], ['shift_start', 'Shift start', 'time'],
    ['shift_end', 'Shift end', 'time'], ['hourly_rate_inr', 'Hourly rate (₹)', 'number'],
    ['active', 'Active', 'select', YES_NO]] },
  { path: 'instructor-leaves', title: 'Instructor leave', fields: [
    ['instructor_id', 'Instructor', 'select', 'instructors'], ['start_date', 'From', 'date'],
    ['end_date', 'To', 'date'], ['reason', 'Reason', 'optional'],
    ['status', 'Status', 'select', same(['Pending', 'Approved', 'Rejected'])]] },
  { path: 'fuel-logs', title: 'Fuel logs', fields: [
    ['vehicle_id', 'Vehicle', 'select', 'vehicles'], ['log_date', 'Date', 'date'], ['litres', 'Litres', 'number'],
    ['cost_inr', 'Cost (₹)', 'number'], ['odometer_reading', 'Odometer', 'optional']] },
  { path: 'mock-tests', title: 'Mock tests', fields: [
    ['learner_id', 'Learner', 'select', 'learners'], ['score', 'Score', 'number'],
    ['total_questions', 'Total questions', 'number']],
  extra: [['passed', 'Passed', yesNoText]] },
  { path: 'documents', title: 'Learner documents', fields: [
    ['learner_id', 'Learner', 'select', 'learners'], ['doc_type', 'Document type'],
    ['verified', 'Verified', 'select', [[0, 'No'], [1, 'Yes']]]] },
];

const lookups = {};
const records = {};

function options(list, placeholder) {
  return (placeholder ? `<option value="">${esc(placeholder)}</option>` : '')
    + list.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
}

function inputHtml([name, label, type = 'text', choices]) {
  if (type === 'select') {
    const list = typeof choices === 'string' ? lookups[choices] : choices;
    const placeholder = typeof choices === 'string' ? 'Choose' : '';
    return `<label>${esc(label)} <select name="${name}" required>${options(list, placeholder)}</select></label>`;
  }
  const optional = type === 'optional';
  const kind = optional ? 'text' : type;
  return `<label>${esc(label)} <input type="${kind}" name="${name}" ${kind === 'number' ? 'step="any" min="0"' : ''} ${optional ? '' : 'required'} /></label>`;
}

// Value of a saved record, as the form and table need it.
function valueOf(row, name) {
  if (name.endsWith('_inr')) return (row[name.replace('_inr', '_paise')] / 100).toFixed(2);
  return row[name] ?? '';
}

function cellText(row, [name, , , choices]) {
  const value = valueOf(row, name);
  const list = typeof choices === 'string' ? lookups[choices] : choices;
  const found = list && list.find(([v]) => String(v) === String(value));
  return esc(found ? found[1] : value);
}

async function loadRecords() {
  try {
    const [instructors, vehicles, learners, notifications, ...lists] = await Promise.all(
      ['instructors', 'vehicles', 'learners', 'notifications', ...SECTIONS.map((s) => s.path)]
        .map((path) => api(`/api/${path}`)),
    );
    lookups.instructors = instructors.map((i) => [i.id, i.name]);
    lookups.vehicles = vehicles.map((v) => [v.id, v.name]);
    lookups.learners = learners.map((l) => [l.id, `#${l.id} ${l.full_name}`]);
    fillSelect('#licence-learner', learners, (l) => `#${l.id} ${l.full_name}`, 'Choose learner');

    $('#records-sections').innerHTML = SECTIONS.map((s, index) => {
      records[s.path] = lists[index];
      const columns = [
        ...s.fields.map((f) => ({ label: f[1], render: (row) => cellText(row, f) })),
        ...(s.extra || []).map(([name, label, show]) => ({ label, render: (row) => esc(show(row[name])) })),
        { label: 'Action', render: (row) => `<div class="row-actions">
            <button type="button" class="btn btn-small" data-edit="${s.path}:${row.id}">Edit</button>
            <button type="button" class="btn btn-danger btn-small" data-delete="${s.path}:${row.id}">Delete</button></div>` },
      ];
      return `<div class="card"><div class="card-head"><h2>${esc(s.title)}</h2></div>
        <form class="form-grid" data-section="${s.path}">
          <input type="hidden" name="id" />
          ${s.fields.map(inputHtml).join('')}
          <div class="form-actions"><button class="btn btn-primary" type="submit">Add</button><button class="btn" type="reset">Clear</button></div>
        </form>
        ${tableHtml(columns, lists[index])}</div>`;
    }).join('');

    $('#notifications-table').innerHTML = tableHtml([
      { label: 'For', key: 'recipient_type' },
      { label: 'Message', key: 'message' },
      { label: 'When', key: 'created_at' },
      { label: 'Read', render: (n) => (n.is_read ? 'Yes'
        : `<button type="button" class="btn btn-small" data-read="${n.id}">Mark read</button>`) },
    ], notifications, 'No notifications.');
  } catch (error) {
    toast('Could not load records: ' + error.message, 'error');
  }
}

async function send(path, method, body, after) {
  try {
    const result = await api(path, { method, body: body && JSON.stringify(body) });
    toast(result.message, 'success');
    state.options = null;          // dropdowns elsewhere must be rebuilt
    state.optionsPromise = null;
    await after();
  } catch (error) {
    toast(error.message, 'error');
  }
}

// ------------------------------------------------------------ convert enquiry
let convertId = null;

async function openConvert(id) {
  const [enquiries, courses, instructors, vehicles] = await Promise.all(
    ['enquiries', 'courses', 'instructors', 'vehicles'].map((p) => api(`/api/${p}`)),
  );
  const enquiry = enquiries.find((e) => String(e.id) === String(id));
  const form = $('#convert-form');
  form.reset();
  convertId = id;
  const course = $('#convert-course');
  course.innerHTML = options(courses.map((c) => [c.id, c.name]), 'Choose course');
  course.value = enquiry.interested_course_id || '';
  course.disabled = Boolean(enquiry.interested_course_id);
  const fillVehicles = () => {
    const type = courses.find((c) => String(c.id) === course.value)?.vehicle_type;
    fillSelect('#convert-vehicle', vehicles.filter((v) => v.status === 'Active' && v.vehicle_type === type),
      (v) => v.name, 'Assign later');
  };
  course.onchange = fillVehicles;
  fillVehicles();
  fillSelect('#convert-instructor',
    instructors.filter((i) => i.active && (!enquiry.woman_instructor_pref || i.gender === 'Female')),
    (i) => `${i.name} (${i.shift})`, 'Assign later');
  form.elements.address.value = enquiry.pickup_address || '';
  $('#convert-title').textContent = `Convert ${enquiry.full_name}`;
  $('#convert-card').hidden = false;
  $('#convert-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ------------------------------------------------------------ wiring
loaders.records = loadRecords;

// Reload a tab each time it is opened, so new bills and learners show up.
for (const name of ['enquiries', 'timetable', 'fleet', 'billing']) {
  const load = loaders[name];
  loaders[name] = () => {
    state.loaded[name] = false;
    return load();
  };
}

document.addEventListener('DOMContentLoaded', () => {
  const panel = $('#panel-records');

  $('#convert-cancel').addEventListener('click', () => { $('#convert-card').hidden = true; });
  $('#convert-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target).entries());
    send(`/api/enquiries/${convertId}/convert`, 'POST', body, async () => {
      $('#convert-card').hidden = true;
      await loaders.enquiries();
      loadOverview();
    });
  });

  panel.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    const body = Object.fromEntries(new FormData(form).entries());
    if (form.id === 'licence-form') {
      send(`/api/learners/${body.learner_id}/licence`, 'POST', body, async () => { form.reset(); });
      return;
    }
    const { id, ...values } = body;
    const path = `/api/${form.dataset.section}`;
    send(id ? `${path}/${id}` : path, id ? 'PUT' : 'POST', values, loadRecords);
  });

  // "Clear" also leaves edit mode.
  panel.addEventListener('reset', (event) => {
    const form = event.target;
    if (!form.dataset.section) return;
    form.elements.id.value = '';
    form.querySelector('[type="submit"]').textContent = 'Add';
  });

  panel.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { edit, delete: remove, read } = button.dataset;
    if (read) send(`/api/notifications/${read}/read`, 'POST', {}, loadRecords);
    if (remove && window.confirm('Delete this record?')) {
      send(`/api/${remove.replace(':', '/')}`, 'DELETE', null, loadRecords);
    }
    if (edit) {
      const [path, id] = edit.split(':');
      const row = records[path].find((r) => String(r.id) === id);
      const form = panel.querySelector(`[data-section="${path}"]`);
      form.elements.id.value = id;
      for (const [name] of SECTIONS.find((s) => s.path === path).fields) form.elements[name].value = valueOf(row, name);
      form.querySelector('[type="submit"]').textContent = 'Save changes';
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
});
