/* Account settings — profile, password change, sessions */
(() => {
  const { api, toast, escapeHtml, formatDate, relativeTime, confirm } = window.App;
  const me = window.__USER__;

  document.getElementById('last-signin').textContent = me.last_login_at
    ? formatDate(me.last_login_at)
    : 'This session';

  // password visibility toggles
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.togglePassword);
      input.type = input.type === 'password' ? 'text' : 'password';
      btn.setAttribute('aria-label', input.type === 'password' ? 'Show password' : 'Hide password');
    });
  });

  // change password
  const form = document.getElementById('password-form');
  const confirmError = document.querySelector('[data-error-for="confirm_password"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = document.getElementById('current_password').value;
    const next = document.getElementById('new_password').value;
    const confirmation = document.getElementById('confirm_password').value;

    confirmError.textContent = '';
    if (next !== confirmation) {
      confirmError.textContent = 'Passwords do not match.';
      return;
    }
    if (next.length < 8) {
      confirmError.textContent = 'Use at least 8 characters.';
      return;
    }

    const submit = document.getElementById('password-submit');
    submit.disabled = true;
    try {
      const result = await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      form.reset();
      toast(result?.message || 'Password updated.', 'success');
      loadSessions();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });

  // sessions
  const sessionRows = document.getElementById('session-rows');

  function renderSessions(sessions) {
    if (!sessions.length) {
      sessionRows.innerHTML = `<tr><td colspan="4"><div class="table-empty">No active sessions.</div></td></tr>`;
      return;
    }
    sessionRows.innerHTML = sessions.map((s) => `
      <tr>
        <td data-label="Device">
          <span class="cell-person">
            <b>${escapeHtml(shortAgent(s.user_agent))}${s.current ? ' <span class="badge badge--active">This device</span>' : ''}</b>
            <span>${escapeHtml(s.user_agent)}</span>
          </span>
        </td>
        <td data-label="IP address" class="mono">${escapeHtml(s.ip || '—')}</td>
        <td data-label="Signed in" class="muted">${escapeHtml(relativeTime(s.created_at))}</td>
        <td data-label="Action">
          <div class="row-actions">
            <button class="btn btn--secondary btn--sm" type="button" data-revoke="${escapeHtml(s.id)}">
              ${s.current ? 'Sign out' : 'Revoke'}
            </button>
          </div>
        </td>
      </tr>`).join('');
  }

  function shortAgent(agent) {
    const value = String(agent || '').trim();
    if (!value || /^node$/i.test(value)) return 'Unknown device';
    if (/PowerShell/i.test(value)) return 'Windows PowerShell';
    if (/Edg\//.test(value)) return 'Microsoft Edge';
    if (/Chrome\//.test(value)) return 'Google Chrome';
    if (/Firefox\//.test(value)) return 'Mozilla Firefox';
    if (/Safari\//.test(value)) return 'Safari';
    if (/curl/i.test(value)) return 'curl client';
    return value.split(' ')[0] || 'Unknown device';
  }

  async function loadSessions() {
    try {
      renderSessions(await api('/api/auth/sessions'));
    } catch (err) {
      sessionRows.innerHTML = `<tr><td colspan="4"><div class="table-empty">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  sessionRows.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-revoke]');
    if (!button) return;
    try {
      await api(`/api/auth/sessions/${button.dataset.revoke}`, { method: 'DELETE' });
      toast('Session signed out.', 'success');
      if (button.textContent.trim() === 'Sign out') {
        window.location.href = '/login';
        return;
      }
      loadSessions();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('revoke-others').addEventListener('click', async () => {
    const ok = await confirm({
      title: 'Sign out other devices?',
      body: 'Every other active session will be signed out. This device stays signed in.',
      confirmLabel: 'Sign out others',
    });
    if (!ok) return;
    try {
      const sessions = await api('/api/auth/sessions');
      const others = sessions.filter((s) => !s.current);
      await Promise.all(others.map((s) => api(`/api/auth/sessions/${s.id}`, { method: 'DELETE' })));
      toast(others.length ? `${others.length} session(s) signed out.` : 'No other sessions found.', 'success');
      loadSessions();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  loadSessions();
})();
