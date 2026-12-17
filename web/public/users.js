/* Users admin CRUD */
(() => {
  const { api, toast, escapeHtml, formatDate, confirm } = window.App;
  const me = window.__USER__;

  const state = { users: [] };
  const drawer = document.getElementById('user-drawer');
  const scrim = document.getElementById('user-scrim');
  const form = document.getElementById('user-form');
  const rows = document.getElementById('user-rows');
  const count = document.getElementById('user-count');

  const openDrawer = (userRecord) => {
    form.reset();
    document.getElementById('user-id').value = userRecord?.id ?? '';
    const isEdit = Boolean(userRecord);
    document.getElementById('user-drawer-title').textContent = isEdit ? 'Edit user' : 'Add user';
    document.getElementById('user-drawer-sub').textContent = isEdit
      ? `Updating ${userRecord.full_name}`
      : 'Create an account with access to LeadFlow';
    document.getElementById('user-submit-label').textContent = isEdit ? 'Save changes' : 'Create user';
    document.getElementById('u_password_req').hidden = isEdit;
    document.getElementById('u_password_hint').textContent = isEdit
      ? 'Leave blank to keep the current password.'
      : 'Set the initial password for this account.';

    if (isEdit) {
      document.getElementById('u_full_name').value = userRecord.full_name;
      document.getElementById('u_username').value = userRecord.username;
      document.getElementById('u_email').value = userRecord.email;
      document.getElementById('u_role').value = userRecord.role;
      document.getElementById('u_status').value = userRecord.status;
    }

    scrim.hidden = false;
    requestAnimationFrame(() => {
      scrim.classList.add('is-open');
      drawer.classList.add('is-open');
      drawer.setAttribute('aria-hidden', 'false');
      document.getElementById('u_full_name').focus();
    });
  };

  const closeDrawer = () => {
    drawer.classList.remove('is-open');
    scrim.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    setTimeout(() => { scrim.hidden = true; }, 220);
  };

  function render() {
    if (!state.users.length) {
      rows.innerHTML = `<tr><td colspan="5"><div class="table-empty"><b>No users</b>Add an account to get started.</div></td></tr>`;
      count.textContent = '0 users';
      return;
    }
    rows.innerHTML = state.users.map((u) => `
      <tr>
        <td data-label="User">
          <span class="cell-person">
            <b>${escapeHtml(u.full_name)}${u.id === me.id ? ' <span class="muted">(you)</span>' : ''}</b>
            <span>@${escapeHtml(u.username)} · ${escapeHtml(u.email)}</span>
          </span>
        </td>
        <td data-label="Role"><span class="badge badge--${escapeHtml(u.role)}">${u.role === 'admin' ? 'Administrator' : 'Agent'}</span></td>
        <td data-label="Status"><span class="badge badge--${escapeHtml(u.status)}">${u.status === 'active' ? 'Active' : 'Suspended'}</span></td>
        <td data-label="Last sign-in" class="muted">${u.last_login_at ? escapeHtml(formatDate(u.last_login_at)) : 'Never'}</td>
        <td data-label="Actions">
          <div class="row-actions">
            <button class="icon-btn" type="button" data-action="edit" data-id="${u.id}" aria-label="Edit ${escapeHtml(u.full_name)}" title="Edit">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
            </button>
            <button class="icon-btn icon-btn--danger" type="button" data-action="delete" data-id="${u.id}"
              aria-label="Delete ${escapeHtml(u.full_name)}" title="Delete" ${u.id === me.id ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
            </button>
          </div>
        </td>
      </tr>`).join('');
    count.textContent = `${state.users.length} ${state.users.length === 1 ? 'user' : 'users'}`;
  }

  async function load() {
    try {
      state.users = await api('/api/users');
      render();
    } catch (err) {
      rows.innerHTML = `<tr><td colspan="5"><div class="table-empty">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  document.getElementById('new-user-btn').addEventListener('click', () => openDrawer(null));
  document.querySelectorAll('[data-close-user]').forEach((b) => b.addEventListener('click', closeDrawer));
  scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drawer.classList.contains('is-open')) closeDrawer();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = document.getElementById('user-id').value;
    const payload = {
      full_name: document.getElementById('u_full_name').value.trim(),
      username: document.getElementById('u_username').value.trim(),
      email: document.getElementById('u_email').value.trim(),
      role: document.getElementById('u_role').value,
      status: document.getElementById('u_status').value,
    };
    const password = document.getElementById('u_password').value;
    if (password || !id) payload.password = password;

    const submit = document.getElementById('user-submit');
    submit.disabled = true;
    try {
      if (id) {
        await api(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('User updated.', 'success');
      } else {
        await api('/api/users', { method: 'POST', body: JSON.stringify(payload) });
        toast('User created.', 'success');
      }
      closeDrawer();
      await load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });

  rows.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const record = state.users.find((u) => String(u.id) === button.dataset.id);
    if (!record) return;

    if (button.dataset.action === 'edit') return openDrawer(record);

    if (button.dataset.action === 'delete') {
      const ok = await confirm({
        title: 'Delete user?',
        body: `This removes “${record.full_name}” and signs them out everywhere.`,
        confirmLabel: 'Delete user',
      });
      if (!ok) return;
      try {
        await api(`/api/users/${record.id}`, { method: 'DELETE' });
        toast('User deleted.', 'success');
        await load();
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });

  load();
})();
