/* Dashboard page */
(() => {
  const { api, toast, escapeHtml } = window.App;

  const STAT_KEYS = ['total', 'qualified', 'conversion', 'last_7_days'];

  async function loadStats() {
    try {
      const stats = await api('/api/stats');
      STAT_KEYS.forEach((key) => {
        const el = document.querySelector(`[data-stat="${key}"]`);
        if (!el) return;
        el.textContent = key === 'conversion' ? `${stats.conversion}%` : String(stats[key]);
      });
      renderPipeline(stats);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderPipeline(stats) {
    const host = document.getElementById('pipeline');
    if (!host) return;
    const rows = [
      { label: 'New', key: 'new', value: stats.new, bar: 'progress__bar--blue' },
      { label: 'Contacted', key: 'contacted', value: stats.contacted, bar: 'progress__bar--amber' },
      { label: 'Qualified', key: 'qualified', value: stats.qualified, bar: 'progress__bar--green' },
      { label: 'Lost', key: 'lost', value: stats.lost, bar: 'progress__bar--red' },
    ];
    const total = Math.max(stats.total, 1);

    host.innerHTML = rows.map((row) => {
      const pct = Math.round((row.value / total) * 100);
      return `
        <div class="legend__row" style="align-items:flex-start;flex-direction:column;gap:7px;">
          <div style="display:flex;justify-content:space-between;width:100%;gap:10px;">
            <span class="legend__label">${row.label}</span>
            <span class="legend__value">${row.value} <span class="muted" style="font-weight:400;">(${pct}%)</span></span>
          </div>
          <div class="progress" style="width:100%;"><div class="progress__bar ${row.bar}" style="width:${pct}%"></div></div>
        </div>`;
    }).join('');
  }

  async function loadRecent() {
    const body = document.getElementById('recent-rows');
    try {
      const leads = await api('/api/leads');
      const recent = leads.slice(0, 6);
      if (!recent.length) {
        body.innerHTML = `<tr><td colspan="3"><div class="table-empty"><b>No leads yet</b>Capture your first prospect to get started.</div></td></tr>`;
        return;
      }
      body.innerHTML = recent.map((lead) => `
        <tr>
          <td data-label="Name">
            <span class="cell-person">
              <b>${escapeHtml(lead.full_name)}</b>
              <span>${escapeHtml(lead.email)}</span>
            </span>
          </td>
          <td data-label="Company">${escapeHtml(lead.company || '—')}</td>
          <td data-label="Status"><span class="badge badge--${escapeHtml(lead.status)}">${escapeHtml(lead.status)}</span></td>
        </tr>`).join('');
    } catch (err) {
      body.innerHTML = `<tr><td colspan="3"><div class="table-empty">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  loadStats();
  loadRecent();
})();
