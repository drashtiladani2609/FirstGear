// ============================================================================
// FirstGear — Phase 3 frontend (vanilla JS only)
//
// Responsibilities:
//   1. fetch() JSON from the backend API
//   2. render it into the DOM (tables, KPI cards, alerts)
//   3. tab switching, the instructor drawer, Phase 3 forms/actions and toasts
//
// NO business logic lives here: every number/alert is computed by the backend
// (see routes/dashboard.js) and simply displayed. The only JS-side helpers are
// formatting (INR, dates) and presentation.
// ============================================================================
'use strict';

// ---------------------------------------------------------------- utilities
const $ = (sel, root = document) => root.querySelector(sel);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const inr = (paise) => '₹' + (Number(paise) / 100).toLocaleString('en-IN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

const pad = (n) => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDaysStr = (s, n) => {
  const [y, m, dd] = s.split('-').map(Number);
  const x = new Date(y, m - 1, dd);
  x.setDate(x.getDate() + n);
  return todayStr(x);
};
const nextMondayStr = () => {
  const d = new Date();
  let delta = (8 - d.getDay()) % 7;
  if (delta === 0) delta = 7;
  d.setDate(d.getDate() + delta);
  return todayStr(d);
};
const formatDate = (s) => {
  const [y, m, dd] = s.split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
};

// fetch wrapper: always JSON, throws on non-2xx so callers can toast.
// POST bodies are raw form values; the backend remains responsible for rules.
async function api(path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status} ${res.statusText} — ${path}`);
  return data;
}

const post = (path, body = {}) => api(path, {
  method: 'POST',
  body: JSON.stringify(body),
});

// ------------------------------------------------------------- status pills
const STATUS_PILL = {
  Paid: 'pill-green', Active: 'pill-green', Enrolled: 'pill-green', Pass: 'pill-green',
  Passed: 'pill-green', Verified: 'pill-green', Resolved: 'pill-green', Converted: 'pill-green',
  Approved: 'pill-green', Traced: 'pill-green', Cash: 'pill-green',
  Partial: 'pill-amber', Scheduled: 'pill-amber', Pending: 'pill-amber', Service: 'pill-amber', Open: 'pill-amber',
  'LL Issued': 'pill-amber', 'Test Booked': 'pill-amber', 'Trial Booked': 'pill-amber',
  New: 'pill-amber', Contacted: 'pill-amber', 'Docs Pending': 'pill-amber', 'LL Applied': 'pill-amber',
  Extra: 'pill-amber', Repair: 'pill-amber', Payment_Due: 'pill-amber',
  Unpaid: 'pill-red', Breakdown: 'pill-red', Failed: 'pill-red', Fail: 'pill-red',
  Expired: 'pill-red', Dropped: 'pill-red', Lost: 'pill-red', Rejected: 'pill-red',
  Breakdown_Reassign: 'pill-red', LL_Expiry: 'pill-red',
  Cancelled: 'pill-gray', Missed: 'pill-gray', Retired: 'pill-gray', Completed: 'pill-gray',
  'Routine Service': 'pill-gray', Tyre: 'pill-gray', Other: 'pill-gray', Male: 'pill-gray',
  Rescheduled: 'pill-blue', Course: 'pill-blue', Morning: 'pill-blue',
  Insurance: 'pill-blue', PUC: 'pill-blue', RC: 'pill-blue', Fitness: 'pill-blue',
  Card: 'pill-blue', Lesson_Reminder: 'pill-blue', 'Insurance Renewal': 'pill-blue', Test_Booked: 'pill-blue',
  Simulator: 'pill-purple', Theory: 'pill-purple', Evening: 'pill-purple', Full: 'pill-purple',
  Female: 'pill-purple', UPI: 'pill-purple', Fine_Traced: 'pill-purple',
};
const statusPill = (s) => (s == null || s === ''
  ? ''
  : `<span class="pill ${STATUS_PILL[s] || 'pill-gray'}">${esc(s)}</span>`);

// ------------------------------------------------------------- table helper
// cols: [{ label, key }] or [{ label, render(row) }]
function tableHtml(cols, rows, emptyMsg = 'No records.') {
  if (!rows.length) return `<div class="empty">${esc(emptyMsg)}</div>`;
  const head = cols.map((c) => `<th>${esc(c.label)}</th>`).join('');
  const body = rows.map((r) => `<tr>${cols.map((c) => `<td>${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// ------------------------------------------------------------------- toasts
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, 3200);
}

// ===========================================================================
// TAB 1 — OVERVIEW
// ===========================================================================
function renderKpis(k) {
  const cards = [
    { label: "Today's Revenue", value: k.today_revenue_formatted, money: true },
    { label: 'Pending Dues', value: k.pending_dues_formatted, money: true },
    { label: 'Active Learners', value: k.active_learners },
    { label: 'Vehicles in Service', value: k.vehicles_in_service },
    { label: 'Lessons Today', value: k.lessons_today },
    { label: 'Lessons Next 7 Days', value: k.lessons_next_7_days },
  ];
  $('#kpis').innerHTML = cards.map((c) => `
    <div class="kpi">
      <div class="kpi-label">${esc(c.label)}</div>
      <div class="kpi-value ${c.money ? 'money' : ''}">${esc(c.value)}</div>
    </div>`).join('');
}

function renderAlerts(alerts) {
  $('#alert-count').textContent = alerts.length ? `${alerts.length} active` : '';
  if (!alerts.length) {
    $('#alerts').innerHTML = '<div class="empty">No urgent alerts. 🎉</div>';
    return;
  }
  $('#alerts').innerHTML = alerts.map((a) => `
    <div class="alert ${esc(a.severity)}">
      <div>
        <div class="alert-title">${esc(a.title)}</div>
        <div class="alert-msg">${esc(a.message)}</div>
      </div>
    </div>`).join('');
}

function lessonRow(l) {
  return `
    <div class="lesson">
      <div class="lesson-time">${esc(l.start_time)}–${esc(l.end_time)}</div>
      <div class="lesson-main">
        <div class="lesson-title">${esc(l.learner)} <span class="sub">· ${esc(l.course)}</span></div>
        <div class="lesson-sub">${esc(l.vehicle)} ·
          <button class="link" data-instructor="${l.instructor_id}">${esc(l.instructor)}</button>
        </div>
      </div>
      ${statusPill(l.status)}
    </div>`;
}

function renderTodayLessons(lessons) {
  $('#today-count').textContent = lessons.length ? `${lessons.length} scheduled` : '';
  $('#today-lessons').innerHTML = lessons.length
    ? lessons.map(lessonRow).join('')
    : '<div class="empty">No lessons scheduled for today.</div>';
}

function renderRecentEnquiries(enquiries) {
  $('#recent-enquiries').innerHTML = tableHtml([
    { label: 'Name', render: (r) => `<strong>${esc(r.full_name)}</strong><div class="sub">${esc(r.phone)}</div>` },
    { label: 'Course', render: (r) => esc(r.course_name || '—') },
    { label: 'Source', key: 'source' },
    { label: 'Status', render: (r) => statusPill(r.status) },
    { label: 'Captured', key: 'created_at' },
  ], enquiries, 'No enquiries yet.');
}

async function loadOverview() {
  $('#kpis').innerHTML = '<div class="empty">Loading dashboard…</div>';
  try {
    const d = await api('/api/dashboard');
    renderKpis(d.kpis);
    renderAlerts(d.alerts);
    renderTodayLessons(d.today_lessons);
    renderRecentEnquiries(d.recent_enquiries);
  } catch (e) {
    $('#kpis').innerHTML = '<div class="empty">Dashboard failed to load.</div>';
    toast('Could not load dashboard: ' + e.message, 'error');
  }
}

// ===========================================================================
// TAB 2 — ENQUIRIES & LEARNERS
// ===========================================================================
async function loadEnquiriesLearners() {
  if (state.loaded.enquiries) return;
  state.loaded.enquiries = true;
  ensurePhase3Options().catch((e) => toast('Could not load form options: ' + e.message, 'error'));
  try {
    const [enquiries, learners] = await Promise.all([api('/api/enquiries'), api('/api/learners')]);

    $('#enq-count').textContent = `${enquiries.length} total`;
    $('#enquiries-table').innerHTML = tableHtml([
      { label: 'Name', render: (r) => `<strong>${esc(r.full_name)}</strong><div class="sub">${esc(r.phone)}</div>` },
      { label: 'Course', render: (r) => esc(r.course_name || '—') },
      { label: 'Source', key: 'source' },
      { label: 'Pref. time', key: 'preferred_time' },
      { label: 'Pickup', render: (r) => (r.pickup_required ? 'Yes' : '—') },
      { label: 'Woman instructor', render: (r) => (r.woman_instructor_pref ? 'Yes' : '—') },
      { label: 'Status', render: (r) => statusPill(r.status) },
      { label: 'Action', render: (r) => (r.status === 'Converted'
        ? '<span class="muted">Linked</span>'
        : `<button type="button" class="btn btn-primary btn-small" data-convert-enquiry="${r.id}">Convert</button>`) },
    ], enquiries, 'No enquiries yet.');

    $('#learner-count').textContent = `${learners.length} total`;
    $('#learners-table').innerHTML = tableHtml([
      { label: 'Learner', render: (r) => `<strong>${esc(r.full_name)}</strong><div class="sub">${esc(r.phone)}</div>` },
      { label: 'Course', key: 'course_name' },
      { label: 'Joined', key: 'join_date' },
      { label: 'Lessons left', render: (r) => `<strong>${r.lessons_remaining}</strong> <span class="sub">of ${r.total_lessons}</span>` },
      { label: 'Instructor', render: (r) => (r.instructor_name
        ? `<button class="link" data-instructor="${r.assigned_instructor_id}">${esc(r.instructor_name)}</button>` : '—') },
      { label: 'Vehicle', render: (r) => esc(r.vehicle_name || '—') },
      { label: 'Status', render: (r) => statusPill(r.status) },
    ], learners, 'No learners yet.');
  } catch (e) {
    state.loaded.enquiries = false;
    toast('Could not load enquiries/learners: ' + e.message, 'error');
  }
}

// ===========================================================================
// TAB 3 — TIMETABLE
// ===========================================================================
const state = { lessons: [], loaded: {}, options: null, optionsPromise: null };

// Phase 3 forms only collect raw values. These loaders populate dropdowns;
// they do not calculate durations, fees, conflicts or cancellation rules.
function fillSelect(selector, rows, label, placeholder) {
  const select = $(selector);
  if (!select) return;
  select.innerHTML = `<option value="">${esc(placeholder)}</option>` + rows.map((row) =>
    `<option value="${esc(row.id)}">${esc(label(row))}</option>`).join('');
}

async function ensurePhase3Options() {
  if (state.options) return state.options;
  if (!state.optionsPromise) {
    state.optionsPromise = Promise.all([
      api('/api/courses'), api('/api/learners'), api('/api/instructors'), api('/api/vehicles'),
    ]).then(([courses, learners, instructors, vehicles]) => {
      state.options = { courses, learners, instructors, vehicles };
      fillSelect('#enquiry-course', courses, (c) => `${c.code} · ${c.name}`, 'Choose later');
      fillSelect('#lesson-learner', learners,
        (l) => `#${l.id} · ${l.full_name} · ${l.course_name} (${l.status})`, 'Choose learner');
      fillSelect('#lesson-instructor', instructors,
        (i) => `${i.name} · ${i.gender} · ${i.shift}`, 'Choose instructor');
      fillSelect('#lesson-vehicle', vehicles,
        (v) => `${v.name} · ${v.vehicle_type} · ${v.status}`, 'Choose vehicle');
      if (!$('#lesson-date').value) $('#lesson-date').value = nextMondayStr();
      return state.options;
    }).catch((error) => {
      state.optionsPromise = null;
      throw error;
    });
  }
  return state.optionsPromise;
}

function formBody(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  ['pickup_required', 'woman_instructor_pref', 'has_learner_licence'].forEach((name) => {
    if (form.elements[name]) data[name] = form.elements[name].checked ? 1 : 0;
  });
  return data;
}

function renderTimetable() {
  const filter = $('#timetable-date').value;
  const today = todayStr();
  let rows = state.lessons.filter((l) => l.status !== 'Cancelled');

  if (filter) {
    rows = rows.filter((l) => l.lesson_date === filter);
  } else {
    rows = rows.filter((l) => l.lesson_date >= today && l.lesson_date <= addDaysStr(today, 7));
  }
  rows.sort((a, b) => (a.lesson_date === b.lesson_date
    ? a.start_time.localeCompare(b.start_time)
    : a.lesson_date.localeCompare(b.lesson_date)));

  if (!rows.length) {
    $('#timetable').innerHTML = '<div class="empty">No lessons in this range.</div>';
    return;
  }

  let html = '';
  let lastDate = '';
  for (const l of rows) {
    if (l.lesson_date !== lastDate) {
      html += `<div class="date-group ${lastDate ? '' : 'first'}">${formatDate(l.lesson_date)}</div>`;
      lastDate = l.lesson_date;
    }
    const isSeven = l.start_time === '07:00';
    html += `
      <div class="lesson">
        <div class="lesson-time">${esc(l.start_time)}–${esc(l.end_time)} ${isSeven ? '<span class="pill pill-blue">7 AM</span>' : ''}</div>
        <div class="lesson-main">
          <div class="lesson-title">${esc(l.learner)} <span class="sub">· ${esc(l.course)} · ${esc(l.vehicle)}</span></div>
          <div class="lesson-sub">
            ${l.pickup_required ? 'Pickup · ' : ''}
            <button class="link" data-instructor="${l.instructor_id}">${esc(l.instructor)}</button>
            · ${esc(l.lesson_type)}
          </div>
        </div>
        <div class="lesson-actions">
          ${l.status === 'Scheduled'
            ? `<button type="button" class="btn btn-small" data-complete-lesson="${l.id}">Complete</button><button type="button" class="btn btn-danger btn-small" data-cancel-lesson="${l.id}">Cancel</button>` : ''}
          ${l.status === 'Completed'
            ? `<button type="button" class="btn btn-small" data-progress-lesson="${l.id}">Progress</button>` : ''}
          ${statusPill(l.status)}
        </div>
      </div>`;
  }
  $('#timetable').innerHTML = html;
}

async function loadTimetable() {
  if (state.loaded.timetable) return;
  state.loaded.timetable = true;
  ensurePhase3Options().catch((e) => toast('Could not load form options: ' + e.message, 'error'));
  try {
    state.lessons = await api('/api/lessons');
    if (!$('#timetable-date').value) $('#timetable-date').value = nextMondayStr();
    renderTimetable();
    if (typeof renderPhase45ProgressOptions === 'function') renderPhase45ProgressOptions();
  } catch (e) {
    state.loaded.timetable = false;
    toast('Could not load timetable: ' + e.message, 'error');
  }
}

// ===========================================================================
// TAB 4 — FLEET & RTO
// ===========================================================================
async function loadFleet() {
  if (state.loaded.fleet) return;
  state.loaded.fleet = true;
  try {
    const [vehicles, docs, licences, bookings, maintenance] = await Promise.all([
      api('/api/vehicles'), api('/api/vehicle-documents'),
      api('/api/licence-records'), api('/api/rto-bookings'), api('/api/maintenance-logs'),
    ]);

    $('#vehicle-count').textContent = `${vehicles.filter((v) => v.status === 'Active').length} in service`;
    $('#vehicles-table').innerHTML = tableHtml([
      { label: 'Vehicle', render: (r) => `<strong>${esc(r.name)}</strong><div class="sub">${esc(r.registration_no)}</div>` },
      { label: 'Type', key: 'vehicle_type' },
      { label: 'Dual control', render: (r) => (r.dual_control ? 'Yes' : 'No') },
      { label: 'Status', render: (r) => statusPill(r.status) },
      { label: 'Action', render: (r) => `<div class="row-actions">${r.status === 'Breakdown'
        ? `<button type="button" class="btn btn-small" data-recover-vehicle="${r.id}">Recover</button>` : ''}
        <button type="button" class="btn btn-small" data-crud-edit="vehicle:${r.id}">Edit</button>
        <button type="button" class="btn btn-danger btn-small" data-crud-delete="vehicle:${r.id}">Delete</button></div>` },
    ], vehicles);

    $('#vehicle-docs').innerHTML = tableHtml([
      { label: 'Vehicle', key: 'vehicle_name' },
      { label: 'Document', render: (r) => statusPill(r.doc_type) },
      { label: 'Policy no.', key: 'policy_number' },
      { label: 'Start', key: 'start_date' },
      { label: 'Expiry', key: 'expiry_date' },
      { label: 'Action', render: (r) => `<div class="row-actions"><button type="button" class="btn btn-small" data-crud-edit="document:${r.id}">Edit</button><button type="button" class="btn btn-danger btn-small" data-crud-delete="document:${r.id}">Delete</button></div>` },
    ], docs, 'No vehicle documents.');

    $('#maintenance-table').innerHTML = tableHtml([
      { label: 'Vehicle', key: 'vehicle_name' },
      { label: 'Date', key: 'log_date' },
      { label: 'Type', render: (r) => `${statusPill(r.log_type)}${r.description ? `<div class="sub">${esc(r.description)}</div>` : ''}` },
      { label: 'Cost', render: (r) => inr(r.cost_paise) },
      { label: 'Odometer', render: (r) => (r.odometer_km == null ? '—' : `${esc(r.odometer_km)} km`) },
      { label: 'Next due', key: 'next_due_date' },
      { label: 'Status', render: (r) => statusPill(r.resolved ? 'Resolved' : 'Open') },
      { label: 'Action', render: (r) => `<div class="row-actions"><button type="button" class="btn btn-small" data-crud-edit="maintenance:${r.id}">Edit</button><button type="button" class="btn btn-danger btn-small" data-crud-delete="maintenance:${r.id}">Delete</button></div>` },
    ], maintenance, 'No maintenance logs.');

    $('#licence-table').innerHTML = `
      <h3>Learner's licence status</h3>
      ${tableHtml([
        { label: 'Learner', key: 'learner' },
        { label: 'LL number', key: 'll_number' },
        { label: 'Issued', key: 'll_issue_date' },
        { label: 'Test eligible', key: 'test_eligible_date' },
        { label: 'LL expiry', key: 'll_expiry_date' },
        { label: 'Status', render: (r) => statusPill(r.rto_status) },
      ], licences, 'No licence records.')}
      <div class="section-gap"></div>
      <h3>RTO test bookings</h3>
      ${tableHtml([
        { label: 'Learner', key: 'learner' },
        { label: 'Test date', key: 'test_date' },
        { label: 'Time', key: 'test_time' },
        { label: 'RTO office', key: 'rto_office' },
        { label: 'Vehicle', key: 'vehicle_name' },
        { label: 'Attempt', key: 'attempt_no' },
        { label: 'Result', render: (r) => statusPill(r.result) },
        { label: 'Action', render: (r) => (r.result === 'Pending'
          ? `<button type="button" class="btn btn-small" data-rto-result="${r.id}" data-result="Pass">Pass</button> <button type="button" class="btn btn-danger btn-small" data-rto-result="${r.id}" data-result="Fail">Fail</button>`
          : '<span class="muted">Recorded</span>') },
      ], bookings, 'No test bookings.')}
    `;
  } catch (e) {
    toast('Could not load fleet/RTO data: ' + e.message, 'error');
  }
}

// ===========================================================================
// TAB 5 — BILLING
// ===========================================================================
async function loadBilling() {
  if (state.loaded.billing) return;
  state.loaded.billing = true;
  try {
    const [invoices, payments] = await Promise.all([api('/api/invoices'), api('/api/payments')]);

    $('#invoice-count').textContent = `${invoices.length} invoices`;
    $('#invoices-table').innerHTML = tableHtml([
      { label: 'Invoice', render: (r) => `<strong>${esc(r.invoice_no)}</strong><div class="sub">${esc(r.learner)}</div>` },
      { label: 'Course', render: (r) => esc(r.course_name || '—') },
      { label: 'Issued', key: 'issue_date' },
      { label: 'School fee', render: (r) => inr(r.school_fee_paise) },
      { label: 'GST', render: (r) => inr(r.gst_paise) },
      { label: 'RTO fee', render: (r) => (r.govt_rto_fee_paise ? inr(r.govt_rto_fee_paise) : '—') },
      { label: 'Extra lessons', render: (r) => (r.extra_lessons_fee_paise ? inr(r.extra_lessons_fee_paise) : '—') },
      { label: 'Total', render: (r) => `<strong>${inr(r.total_paise)}</strong>` },
      {
        label: 'Next payment',
        render: (r) => (r.fully_paid ? '—' : `<strong>${inr(r.minimum_payment_paise)}</strong><div class="sub">${r.payment_rule === 'FULL_REMAINING_REQUIRED' ? 'Full remaining balance' : 'Minimum 50% of invoice total'}</div>`),
      },
      { label: 'Status', render: (r) => statusPill(r.status) },
      {
        label: 'Bill',
        render: (r) => (r.status === 'Paid'
          ? `<a class="btn btn-small" href="/api/invoices/${r.id}/print" target="_blank" rel="noopener">Print</a>`
          : '<span class="muted">Paid invoices only</span>'),
      },
    ], invoices);

    $('#payments-table').innerHTML = tableHtml([
      { label: 'Amount', render: (r) => `<strong>${inr(r.amount_paise)}</strong>` },
      { label: 'Method', render: (r) => statusPill(r.method) },
      { label: 'Paid at', key: 'paid_at' },
      { label: 'Note', render: (r) => esc(r.note || '—') },
    ], payments);
  } catch (e) {
    toast('Could not load billing data: ' + e.message, 'error');
  }
}

// ===========================================================================
// INSTRUCTOR DRAWER
// ===========================================================================
async function openInstructor(id) {
  if (!id) return;
  $('#drawer-title').textContent = 'Instructor';
  $('#drawer-body').innerHTML = '<div class="empty">Loading…</div>';
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#drawerOverlay').classList.add('open');

  try {
    const i = await api(`/api/instructors/${id}`);
    $('#drawer-title').textContent = i.name;
    $('#drawer-body').innerHTML = `
      <div class="kv"><span class="k">Phone</span><span>${esc(i.phone || '—')}</span></div>
      <div class="kv"><span class="k">Gender</span><span>${esc(i.gender)}</span></div>
      <div class="kv"><span class="k">Shift</span><span>${esc(i.shift)} (${esc(i.shift_start)}–${esc(i.shift_end)})</span></div>
      <div class="kv"><span class="k">Hourly rate</span><span>${inr(i.hourly_rate_paise)}</span></div>
      <div class="section-gap">
        <h3>Leaves</h3>
        ${i.leaves.length
          ? tableHtml([
              { label: 'From', key: 'start_date' }, { label: 'To', key: 'end_date' },
              { label: 'Reason', key: 'reason' }, { label: 'Status', render: (r) => statusPill(r.status) },
            ], i.leaves)
          : '<div class="empty">No leaves</div>'}
      </div>
      <div class="section-gap">
        <h3>Lessons (${i.lessons.length})</h3>
        ${i.lessons.length
          ? tableHtml([
              { label: 'Date', key: 'lesson_date' },
              { label: 'Time', render: (r) => `${r.start_time}–${r.end_time}` },
              { label: 'Learner', key: 'learner' },
              { label: 'Vehicle', key: 'vehicle' },
              { label: 'Status', render: (r) => statusPill(r.status) },
            ], i.lessons)
          : '<div class="empty">No lessons</div>'}
      </div>`;
  } catch (e) {
    $('#drawer-body').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#drawerOverlay').classList.remove('open');
}

// ===========================================================================
// WIRING
// ===========================================================================
const loaders = {
  overview: loadOverview,
  enquiries: loadEnquiriesLearners,
  timetable: loadTimetable,
  fleet: loadFleet,
  billing: loadBilling,
};

function activateTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('is-active', p.id === `panel-${name}`));
  $('#tabs').classList.remove('open');
  (loaders[name] || (() => {}))();
}

document.addEventListener('DOMContentLoaded', () => {
  // Tabs
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => activateTab(t.dataset.tab)));

  // Mobile nav toggle
  $('#navToggle').addEventListener('click', () => $('#tabs').classList.toggle('open'));

  // Timetable controls
  $('#timetable-date').addEventListener('change', renderTimetable);
  $('#timetable-today').addEventListener('click', () => { $('#timetable-date').value = todayStr(); renderTimetable(); });
  $('#timetable-clear').addEventListener('click', () => { $('#timetable-date').value = ''; renderTimetable(); });

  // Phase 3: create an enquiry. The form sends raw values only.
  $('#enquiry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const result = await post('/api/enquiries', formBody(form));
      toast(result.message || 'Enquiry saved.', 'success');
      form.reset();
      state.loaded.enquiries = false;
      await loadEnquiriesLearners();
      loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  // Phase 3: book a lesson. End time and fee are returned by the backend.
  $('#lesson-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const result = await post('/api/lessons', formBody(form));
      toast(result.message || 'Lesson booked.', 'success');
      $('#timetable-date').value = form.elements.lesson_date.value;
      state.loaded.timetable = false;
      await loadTimetable();
      loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  // Drawer close
  $('#drawerClose').addEventListener('click', closeDrawer);
  $('#drawerOverlay').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

  // Delegated click: any element with data-instructor opens the drawer.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-instructor]');
    if (btn) openInstructor(btn.dataset.instructor);
  });

  // Phase 3 delegated actions: convert an enquiry or cancel a lesson.
  document.addEventListener('click', async (e) => {
    const convertButton = e.target.closest('[data-convert-enquiry]');
    if (convertButton) {
      convertButton.disabled = true;
      try {
        const result = await post(`/api/enquiries/${convertButton.dataset.convertEnquiry}/convert`, {});
        toast(result.message || 'Enquiry converted.', 'success');
        state.loaded.enquiries = false;
        state.options = null;
        state.optionsPromise = null;
        await loadEnquiriesLearners();
        loadOverview();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        convertButton.disabled = false;
      }
    }

    const cancelButton = e.target.closest('[data-cancel-lesson]');
    if (cancelButton) {
      cancelButton.disabled = true;
      try {
        const result = await post(`/api/lessons/${cancelButton.dataset.cancelLesson}/cancel`, {});
        toast(result.message || 'Lesson cancelled.', 'success');
        state.loaded.timetable = false;
        state.loaded.enquiries = false;
        await loadTimetable();
        if ($('#panel-enquiries').classList.contains('is-active')) await loadEnquiriesLearners();
        loadOverview();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        cancelButton.disabled = false;
      }
    }
  });

  // Initial load
  loadOverview();
});
