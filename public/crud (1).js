// ============================================================================
// FirstGear — fleet and fine CRUD forms
// The browser collects values and displays API results. Validation, money
// conversion and all safety rules remain in routes/crud.js on the server.
// ============================================================================
'use strict';

const CRUD_CONFIG = {
  vehicle: {
    endpoint: '/api/vehicles', form: '#vehicle-crud-form', details: '#vehicle-crud-details', label: 'vehicle',
  },
  document: {
    endpoint: '/api/vehicle-documents', form: '#document-crud-details form', details: '#document-crud-details', label: 'vehicle document',
  },
  maintenance: {
    endpoint: '/api/maintenance-logs', form: '#maintenance-crud-form', details: '#maintenance-crud-details', label: 'maintenance log',
  },
  fine: {
    endpoint: '/api/traffic-fines', form: '#fine-crud-form', details: '#fine-crud-details', label: 'traffic fine',
  },
};

function crudForm(kind) {
  return $(CRUD_CONFIG[kind].form);
}

function crudSetOptions(select, rows, label, placeholder) {
  if (!select) return;
  select.innerHTML = `<option value="">${esc(placeholder)}</option>` + rows.map((row) =>
    `<option value="${esc(row.id)}">${esc(label(row))}</option>`).join('');
}

async function crudLoadOptions() {
  const [vehicles, instructors] = await Promise.all([api('/api/vehicles'), api('/api/instructors')]);
  const vehicleLabel = (vehicle) => `${vehicle.name} · ${vehicle.registration_no}`;
  crudSetOptions($('#crud-document-vehicle'), vehicles, vehicleLabel, 'Choose vehicle');
  crudSetOptions($('#crud-maintenance-vehicle'), vehicles, vehicleLabel, 'Choose vehicle');
  crudSetOptions($('#crud-fine-vehicle'), vehicles, vehicleLabel, 'Choose vehicle');
  crudSetOptions($('#crud-vehicle-instructor'), instructors,
    (instructor) => `${instructor.name} · ${instructor.shift}`, 'Unassigned');
}

function crudSetForm(kind, record) {
  const config = CRUD_CONFIG[kind];
  const form = crudForm(kind);
  const details = $(config.details);
  if (!form || !details) return;
  form.reset();
  form.elements.id.value = record ? record.id : '';
  if (record) {
    for (const name of ['name', 'vehicle_type', 'registration_no', 'status', 'assigned_instructor_id',
      'vehicle_id', 'doc_type', 'policy_number', 'start_date', 'expiry_date', 'log_type', 'log_date',
      'odometer_km', 'next_due_date', 'description', 'violation_date', 'violation_time', 'reason']) {
      if (form.elements[name] && record[name] !== undefined && record[name] !== null) {
        form.elements[name].value = record[name];
      }
    }
    if (form.elements.cost_inr && record.cost_paise !== undefined && record.cost_paise !== null) {
      form.elements.cost_inr.value = (record.cost_paise / 100).toFixed(2);
    }
    if (form.elements.amount_inr && record.amount_paise !== undefined && record.amount_paise !== null) {
      form.elements.amount_inr.value = (record.amount_paise / 100).toFixed(2);
    }
  }
  if (form.elements.dual_control) form.elements.dual_control.checked = record ? Boolean(record.dual_control) : true;
  if (form.elements.resolved) form.elements.resolved.checked = record ? Boolean(record.resolved) : false;
  if (form.elements.clear_match) form.elements.clear_match.checked = false;
  details.classList.toggle('editing', Boolean(record));
  details.querySelector('summary').textContent = record ? `Edit ${config.label} #${record.id}` : `Add ${config.label}`;
  form.querySelector('[type="submit"]').textContent = record ? 'Save changes' : `Add ${config.label}`;
  details.open = true;
}

async function crudOpen(kind, id) {
  const config = CRUD_CONFIG[kind];
  if (!config) return;
  try {
    await crudLoadOptions();
    let record = null;
    if (id) {
      const result = await api(`${config.endpoint}/${encodeURIComponent(id)}`);
      record = result.vehicle || result.document || result.maintenance || result.fine || result;
    }
    crudSetForm(kind, record);
    $(config.details).scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    toast(error.message, 'error');
  }
}

function crudClose(kind) {
  const config = CRUD_CONFIG[kind];
  const details = $(config.details);
  const form = crudForm(kind);
  if (details) {
    details.open = false;
    details.classList.remove('editing');
    details.querySelector('summary').textContent = `Add ${config.label}`;
  }
  if (form) {
    form.reset();
    form.elements.id.value = '';
    form.querySelector('[type="submit"]').textContent = `Add ${config.label}`;
  }
}

function crudPayload(kind, form) {
  const data = Object.fromEntries(new FormData(form).entries());
  delete data.id;
  if (form.elements.dual_control) data.dual_control = form.elements.dual_control.checked ? 1 : 0;
  if (form.elements.resolved) data.resolved = form.elements.resolved.checked ? 1 : 0;
  if (form.elements.clear_match) data.clear_match = form.elements.clear_match.checked ? 1 : 0;
  if (kind === 'maintenance' && data.cost_inr === '') data.cost_inr = '0';
  return data;
}

async function crudRefresh() {
  // Re-run the existing fleet loader so its RTO, licence, billing-related and
  // Phase 4 tables stay in sync with the newly changed records.
  state.loaded.fleet = false;
  state.options = null;
  state.optionsPromise = null;
  try {
    await refreshPhase45Fleet();
    loadOverview();
  } catch (error) {
    toast('Saved, but the page could not refresh: ' + error.message, 'error');
  }
}

async function crudSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const kind = Object.keys(CRUD_CONFIG).find((key) => crudForm(key) === form);
  if (!kind) return;
  const config = CRUD_CONFIG[kind];
  const id = form.elements.id.value;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const result = await api(id ? `${config.endpoint}/${encodeURIComponent(id)}` : config.endpoint, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(crudPayload(kind, form)),
    });
    toast(result.message || `${config.label} saved.`, 'success');
    crudClose(kind);
    await crudRefresh();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function crudDelete(button) {
  const [kind, id] = button.dataset.crudDelete.split(':');
  const config = CRUD_CONFIG[kind];
  if (!config || !id) return;
  if (!window.confirm(`Delete this ${config.label} #${id}? This cannot be undone.`)) return;
  button.disabled = true;
  try {
    const result = await api(`${config.endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast(result.message || `${config.label} deleted.`, 'success');
    await crudRefresh();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  for (const kind of Object.keys(CRUD_CONFIG)) {
    const form = crudForm(kind);
    if (form) form.addEventListener('submit', crudSubmit);
  }

  document.querySelectorAll('.crud-cancel').forEach((button) => {
    button.addEventListener('click', () => {
      const details = button.closest('.crud-form');
      const kind = Object.keys(CRUD_CONFIG).find((key) => $(CRUD_CONFIG[key].details) === details);
      if (kind) crudClose(kind);
    });
  });

  // Closing an edit form manually also returns it to a blank “Add” form.
  document.querySelectorAll('.crud-form').forEach((details) => {
    details.addEventListener('toggle', () => {
      if (details.open) return;
      const kind = Object.keys(CRUD_CONFIG).find((key) => $(CRUD_CONFIG[key].details) === details);
      if (kind) crudClose(kind);
    });
  });

  document.addEventListener('click', async (event) => {
    const addButton = event.target.closest('[data-crud-add]');
    if (addButton) {
      event.preventDefault();
      await crudOpen(addButton.dataset.crudAdd, null);
      return;
    }
    const editButton = event.target.closest('[data-crud-edit]');
    if (editButton) {
      event.preventDefault();
      const [kind, id] = editButton.dataset.crudEdit.split(':');
      editButton.disabled = true;
      try { await crudOpen(kind, id); } finally { if (editButton.isConnected) editButton.disabled = false; }
      return;
    }
    const deleteButton = event.target.closest('[data-crud-delete]');
    if (deleteButton) {
      event.preventDefault();
      await crudDelete(deleteButton);
    }
  });

  // Prepare the selects in the background; opening a form retries if needed.
  crudLoadOptions().catch(() => {});
});
