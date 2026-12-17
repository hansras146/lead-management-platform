/* Leads workspace — CRUD, search, filters, slide-over editor. */
(() => {
  const { api, toast, escapeHtml, relativeTime, confirm } = window.App;

  const state = { leads: [], status: '', search: '' };

  const el = {
    rows: document.getElementById('lead-rows'),
    count: document.getElementById('lead-count'),
    search: document.getElementById('lead-search'),
    chips: [...document.querySelectorAll('.chip')],
    drawer: document.getElementById('lead-drawer'),
    scrim: document.getElementById('lead-scrim'),
    form: document.getElementById('lead-form'),
    title: document.getElementById('lead-drawer-title'),
    subtitle: document.getElementById('lead-drawer-sub'),
    submitLabel: document.getElementById('lead-submit-label'),
    submit: document.getElementById('lead-submit'),
  };

  /* ------------------------------------------------------------------ drawer */

  function openDrawer(lead) {
    el.form.reset();
    document.getElementById('lead-id').value = lead?.id ?? '';
    if (lead) {
      el.title.textContent = 'Edit lead';
      el.subtitle.textContent = `Updating ${lead.full_name}`;
      el.submitLabel.textContent = 'Save changes';
      ['full_name', 'email', 'phone', 'company', 'source', 'status', 'notes'].forEach((key) => {
        const input = document.getElementById(key);
        if (input) input.value = lead[key] ?? '';
      });
    } else {
      el.title.textContent = 'New lead';
      el.subtitle.textContent = 'Add a prospect to the pipeline';
      el.submitLabel.textContent = 'Save lead';
    }
    ['full_name', 'email'].forEach((key) => setFieldError(key, ''));
    el.scrim.hidden = false;
    requestAnimationFrame(() => {
      el.scrim.classList.add('is-open');
      el.drawer.classList.add('is-open');
      el.drawer.setAttribute('aria-hidden', 'false');
      document.getElementById('full_name').focus();
    });
  }

  function closeDrawer() {
    el.drawer.classList.remove('is-open');
    el.scrim.classList.remove('is-open');
    el.drawer.setAttribute('aria-hidden', 'true');
    setTimeout(() => { el.scrim.hidden = true; }, 220);
  }

  /* --------------------------------------------------------------- rendering */

  function badge(status) {
    return `<span class="badge badge--${escapeHtml(status)}">${escapeHtml(status)}</span>`;
  }

  function render() {
    if (!state.leads.length) {
      const filtered = state.search || state.status;
      el.rows.innerHTML = `<tr><td colspan="6"><div class="table-empty">
        <b>${filtered ? 'No matching leads' : 'No leads yet'}</b>
        ${filtered ? 'Try a different search or filter.' : 'Use “New lead” to capture your first prospect.'}
      </div></td></tr>`;
      el.count.textContent = '0 leads';
      return;
    }

    el.rows.innerHTML = state.leads.map((lead) => `
      <tr data-id="${lead.id}">
        <td data-label="Name">
          <span class="cell-person">
            <b>${escapeHtml(lead.full_name)}</b>
            <span>${escapeHtml(lead.email)}</span>
          </span>
        </td>
        <td data-label="Company">${escapeHtml(lead.company || '—')}</td>
        <td data-label="Source">${escapeHtml(lead.source || '—')}</td>
        <td data-label="Status">${badge(lead.status)}</td>
        <td data-label="Updated" class="muted">${escapeHtml(relativeTime(lead.updated_at))}</td>
        <td data-label="Actions">
          <div class="row-actions">
            <button class="icon-btn" type="button" data-action="edit" data-id="${lead.id}" aria-label="Edit ${escapeHtml(lead.full_name)}" title="Edit">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
            </button>
            <button class="icon-btn icon-btn--danger" type="button" data-action="delete" data-id="${lead.id}" aria-label="Delete ${escapeHtml(lead.full_name)}" title="Delete">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
            </button>
          </div>
        </td>
      </tr>`).join('');

    el.count.textContent = `${state.leads.length} ${state.leads.length === 1 ? 'lead' : 'leads'}`;
  }

  /* -------------------------------------------------------------------- load */

  let searchTimer = null;

  async function load() {
    const params = new URLSearchParams();
    if (state.search) params.set('search', state.search);
    if (state.status) params.set('status', state.status);
    const query = params.toString();
    try {
      state.leads = await api(`/api/leads${query ? `?${query}` : ''}`);
      render();
    } catch (err) {
      el.rows.innerHTML = `<tr><td colspan="6"><div class="table-empty">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  function setFieldError(name, message) {
    const input = document.getElementById(name);
    const wrap = input?.closest('.field');
    const slot = wrap?.querySelector(`[data-error-for="${name}"]`);
    if (wrap) wrap.classList.toggle('is-invalid', Boolean(message));
    if (slot) slot.textContent = message || '';
  }

  function validate(data) {
    let ok = true;
    setFieldError('full_name', '');
    setFieldError('email', '');
    if (!data.full_name) { setFieldError('full_name', 'Full name is required.'); ok = false; }
    if (!data.email) { setFieldError('email', 'Work email is required.'); ok = false; }
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) {
      setFieldError('email', 'Enter a valid email address.'); ok = false;
    }
    return ok;
  }

  /* ------------------------------------------------------------------ events */

  document.getElementById('new-lead-btn').addEventListener('click', () => openDrawer(null));
  document.querySelectorAll('[data-close-drawer]').forEach((btn) => btn.addEventListener('click', closeDrawer));
  el.scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && el.drawer.classList.contains('is-open')) closeDrawer();
  });

  el.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = {};
    ['full_name', 'email', 'phone', 'company', 'source', 'status', 'notes'].forEach((key) => {
      data[key] = document.getElementById(key).value.trim();
    });
    if (!validate(data)) { toast('Please fix the highlighted fields.', 'error'); return; }

    const id = document.getElementById('lead-id').value;
    el.submit.disabled = true;
    try {
      if (id) {
        await api(`/api/leads/${id}`, { method: 'PUT', body: JSON.stringify(data) });
        toast(`${data.full_name} updated.`, 'success');
      } else {
        await api('/api/leads', { method: 'POST', body: JSON.stringify(data) });
        toast(`${data.full_name} added to the pipeline.`, 'success');
      }
      closeDrawer();
      await load();
    } catch (err) {
      if (err.status === 409) setFieldError('email', 'This email is already in the pipeline.');
      toast(err.message, 'error');
    } finally {
      el.submit.disabled = false;
    }
  });

  ['full_name', 'email'].forEach((key) => {
    document.getElementById(key).addEventListener('input', () => setFieldError(key, ''));
  });

  el.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.search = el.search.value.trim(); load(); }, 220);
  });

  el.chips.forEach((chip) => chip.addEventListener('click', () => {
    el.chips.forEach((c) => c.classList.remove('is-active'));
    chip.classList.add('is-active');
    state.status = chip.dataset.status || '';
    load();
  }));

  el.rows.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const lead = state.leads.find((item) => String(item.id) === button.dataset.id);
    if (!lead) return;

    if (button.dataset.action === 'edit') return openDrawer(lead);

    if (button.dataset.action === 'delete') {
      const ok = await confirm({
        title: 'Delete lead?',
        body: `This permanently removes “${lead.full_name}” (${lead.email}).`,
        confirmLabel: 'Delete lead',
      });
      if (!ok) return;
      try {
        await api(`/api/leads/${lead.id}`, { method: 'DELETE' });
        toast(`${lead.full_name} deleted.`, 'success');
        await load();
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });

  // Deep link: /leads?new=1 opens the create panel; ?search= pre-filters.
  state.search = el.search.value.trim();
  load().then(() => {
    if (new URLSearchParams(location.search).get('new') === '1') openDrawer(null);
  });
})();
