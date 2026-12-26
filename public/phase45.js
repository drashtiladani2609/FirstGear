// ============================================================================
// FirstGear — Phase 4/5 frontend (vanilla JS only)
//
// Adds operational forms and actions to the existing Phase 2/3 page. This file
// only collects raw form values, calls the backend, and displays its messages.
// ============================================================================
'use strict';

function renderPhase45ProgressOptions() {
  const select = $('#progress-lesson');
  if (!select) return;
  const completed = (state.lessons || []).filter((lesson) => lesson.status === 'Completed');
  const current = select.value;
  select.innerHTML = '<option value="">Choose completed lesson</option>' + completed.map((lesson) =>
    `<option value="${esc(lesson.id)}">#${esc(lesson.id)} · ${esc(lesson.learner)} · ${esc(lesson.lesson_date)} ${esc(lesson.start_time)}</option>`).join('');
  if (current && completed.some((lesson) => String(lesson.id) === current)) select.value = current;
}

async function renderPhase45Fleet() {
  const [vehicles, fines, rto] = await Promise.all([
    api('/api/vehicles'), api('/api/traffic-fines'), api('/api/rto-alerts'),
  ]);

  fillSelect('#breakdown-vehicle', vehicles.filter((vehicle) => vehicle.status === 'Active'),
    (vehicle) => `${vehicle.name} · ${vehicle.vehicle_type}`, 'Choose active vehicle');
  fillSelect('#rto-vehicle', vehicles.filter((vehicle) => vehicle.status === 'Active' && vehicle.vehicle_type === 'Car'),
    (vehicle) => `${vehicle.name} · ${vehicle.registration_no}`, 'Use learner’s assigned car');
  fillSelect('#rto-learner', rto.learners.map((learner) => ({ ...learner, id: learner.learner_id })),
    (learner) => `${learner.learner} · ${learner.rto_status}`, 'Choose learner');
  if (!$('#rto-test-date').value) $('#rto-test-date').value = nextMondayStr();

  $('#traffic-fines').innerHTML = tableHtml([
    { label: 'Vehicle', key: 'vehicle_name' },
    { label: 'When', render: (row) => `${esc(row.violation_date)} ${esc(row.violation_time)}` },
    { label: 'Reason', key: 'reason' },
    { label: 'Amount', render: (row) => inr(row.amount_paise) },
    { label: 'Status', render: (row) => statusPill(row.status) },
    { label: 'Trace', render: (row) => (row.status === 'Unpaid'
      ? `<button type="button" class="btn btn-small" data-trace-fine="${row.id}">Trace</button>`
      : `<span>${esc(row.traced_learner || 'Not traced')}</span>`) },
    { label: 'Action', render: (row) => `<div class="row-actions"><button type="button" class="btn btn-small" data-crud-edit="fine:${row.id}">Edit</button><button type="button" class="btn btn-danger btn-small" data-crud-delete="fine:${row.id}">Delete</button></div>` },
  ], fines, 'No traffic fines.');

  $('#rto-alert-count').textContent = rto.alerts.length ? `${rto.alerts.length} active` : '';
  $('#rto-alerts').innerHTML = rto.alerts.length
    ? rto.alerts.map((alert) => `
      <div class="alert ${esc(alert.severity)}">
        <div><div class="alert-title">${esc(alert.title)}</div><div class="alert-msg">${esc(alert.message)}</div></div>
      </div>`).join('')
    : '<div class="empty">No RTO alerts.</div>';
}

function updatePaymentRequirement() {
  const select = $('#payment-invoice');
  const invoice = (state.paymentInvoices || []).find((row) => String(row.id) === select.value);
  const hint = $('#payment-requirement');
  const amount = $('#payment-form').elements.amount_inr;
  if (!invoice || !invoice.payment_requirement) {
    hint.textContent = 'Choose an invoice to see the required payment.';
    amount.min = '0.01';
    amount.value = '';
    return;
  }
  const requirement = invoice.payment_requirement;
  const minimumInr = (requirement.minimum_payment_paise / 100).toFixed(2);
  amount.min = minimumInr;
  amount.value = minimumInr;
  hint.textContent = requirement.payment_rule === 'FULL_REMAINING_REQUIRED'
    ? `Outstanding is 50% or less of the invoice total. Pay the full remaining ${invoice.balance_formatted}.`
    : `Partial payment is allowed from ${inr(requirement.minimum_payment_paise)} (50% of the invoice total); ${invoice.balance_formatted} is outstanding.`;
}

async function renderPhase45Billing() {
  const invoices = await api('/api/invoices');
  state.paymentInvoices = invoices.filter((invoice) => invoice.balance_paise > 0);
  fillSelect('#payment-invoice', state.paymentInvoices,
    (invoice) => `#${invoice.id} · ${invoice.learner} · ${invoice.balance_formatted} left`, 'Choose invoice');
  updatePaymentRequirement();
}

async function refreshPhase45Fleet() {
  state.loaded.fleet = false;
  await loaders.fleet();
}

async function refreshPhase45Billing() {
  state.loaded.billing = false;
  await loaders.billing();
}

// Extend the existing tab loaders rather than duplicating their tables.
const phase45BaseFleetLoader = loaders.fleet;
loaders.fleet = async () => {
  await phase45BaseFleetLoader();
  try { await renderPhase45Fleet(); } catch (error) { toast('Could not load Phase 4 fleet data: ' + error.message, 'error'); }
};
const phase45BaseBillingLoader = loaders.billing;
loaders.billing = async () => {
  await phase45BaseBillingLoader();
  try { await renderPhase45Billing(); } catch (error) { toast('Could not load payment options: ' + error.message, 'error'); }
};

async function phase45Submit(form, makePath, after) {
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const path = typeof makePath === 'function' ? makePath(form) : makePath;
    const result = await post(path, formBody(form));
    toast(result.message || 'Saved successfully.', 'success');
    if (after) await after(result);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function phase45Action(button, action, after) {
  button.disabled = true;
  try {
    const result = await action();
    toast(result.message || 'Done.', 'success');
    if (after) await after(result);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#breakdown-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    phase45Submit(form, (current) => `/api/vehicles/${current.elements.vehicle_id.value}/breakdown`, async () => {
      form.elements.reason.value = '';
      state.loaded.timetable = false;
      await refreshPhase45Fleet();
      loadOverview();
    });
  });

  $('#rto-booking-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    phase45Submit(form, '/api/rto-bookings', async () => {
      form.reset();
      await refreshPhase45Fleet();
      loadOverview();
    });
  });

  $('#progress-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    phase45Submit(form, (current) => `/api/lessons/${current.elements.lesson_id.value}/progress`, async () => {
      form.reset();
    });
  });

  $('#payment-invoice').addEventListener('change', updatePaymentRequirement);

  $('#payment-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    phase45Submit(form, '/api/payments', async () => {
      form.reset();
      await refreshPhase45Billing();
      loadOverview();
    });
  });

  $('#reset-demo').addEventListener('click', async (event) => {
    if (!window.confirm('Reset all demo data? This cannot be undone.')) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await post('/api/admin/reset', { confirm: true });
      toast(result.message || 'Demo reset.', 'success');
      state.loaded = {};
      state.options = null;
      state.optionsPromise = null;
      state.lessons = [];
      await loadOverview();
      for (const name of ['enquiries', 'timetable', 'fleet', 'billing']) {
        if ($(`#panel-${name}`).classList.contains('is-active')) await loaders[name]();
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.addEventListener('click', async (event) => {
    const recoverButton = event.target.closest('[data-recover-vehicle]');
    if (recoverButton) {
      await phase45Action(recoverButton, () => post(`/api/vehicles/${recoverButton.dataset.recoverVehicle}/recover`, {}), async () => {
        await refreshPhase45Fleet();
        loadOverview();
      });
    }

    const traceButton = event.target.closest('[data-trace-fine]');
    if (traceButton) {
      await phase45Action(traceButton, () => post(`/api/traffic-fines/${traceButton.dataset.traceFine}/trace`, {}), async () => {
        await refreshPhase45Fleet();
        loadOverview();
      });
    }

    const rtoResultButton = event.target.closest('[data-rto-result]');
    if (rtoResultButton) {
      await phase45Action(rtoResultButton, () => post(`/api/rto-bookings/${rtoResultButton.dataset.rtoResult}/result`, { result: rtoResultButton.dataset.result }), async () => {
        await refreshPhase45Fleet();
        loadOverview();
      });
    }

    const completeButton = event.target.closest('[data-complete-lesson]');
    if (completeButton) {
      await phase45Action(completeButton, () => post(`/api/lessons/${completeButton.dataset.completeLesson}/complete`, {}), async () => {
        state.loaded.timetable = false;
        state.loaded.enquiries = false;
        await loadTimetable();
        if ($('#panel-enquiries').classList.contains('is-active')) await loadEnquiriesLearners();
        loadOverview();
      });
    }

    const progressButton = event.target.closest('[data-progress-lesson]');
    if (progressButton) {
      const select = $('#progress-lesson');
      select.value = progressButton.dataset.progressLesson;
      $('#progress-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
});
