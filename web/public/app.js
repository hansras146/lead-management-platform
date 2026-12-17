/* LeadFlow CRM — shared client runtime */
(() => {
  'use strict';

  const API = (window.__API_BASE__ || 'http://localhost:3001').replace(/\/$/, '');
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  /* ------------------------------------------------------------------ utils */

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const initials = (name) => String(name || '?')
    .split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

  /** SQLite stores UTC without a timezone marker; normalise before parsing. */
  const parseSqlDate = (value) => {
    if (!value) return null;
    const normalised = /[zZ]|[+-]\d\d:?\d\d$/.test(value)
      ? value
      : `${String(value).replace(' ', 'T')}Z`;
    const date = new Date(normalised);
    return Number.isNaN(date.getTime()) ? null : date;
  };

  const formatDate = (value) => {
    const date = parseSqlDate(value);
    if (!date) return '—';
    return date.toLocaleString(undefined, {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  };

  const relativeTime = (value) => {
    const date = parseSqlDate(value);
    if (!date) return '—';
    const diff = Date.now() - date.getTime();
    const mins = Math.round(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.round(hours / 24);
    if (days < 30) return `${days}d ago`;
    return formatDate(value);
  };

  /* -------------------------------------------------------------------- api */

  async function api(path, options = {}) {
    const config = {
      credentials: 'include',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
    };
    const res = await fetch(`${API}${path}`, config);
    let body = null;
    if (res.status !== 204) {
      const text = await res.text();
      body = text ? JSON.parse(text) : null;
    }
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith('/api/auth/')) {
        window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
        throw Object.assign(new Error('Session expired'), { status: 401 });
      }
      throw Object.assign(new Error(body?.error || `Request failed (${res.status})`), {
        status: res.status, details: body?.details || null,
      });
    }
    return body;
  }

  /* ----------------------------------------------------------------- toasts */

  function toast(message, kind = 'info') {
    const host = document.getElementById('toasts');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast toast--${kind}`;
    el.textContent = message;
    host.append(el);
    setTimeout(() => {
      el.classList.add('toast--leaving');
      setTimeout(() => el.remove(), 200);
    }, 3600);
  }

  /* ------------------------------------------------------- confirm dialog */

  function ensureConfirm() {
    let modal = document.getElementById('confirm-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'confirm-modal';
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <h3 id="confirm-title">Are you sure?</h3>
      <p id="confirm-body"></p>
      <div class="modal__actions">
        <button class="btn btn--secondary" type="button" data-confirm="cancel">Cancel</button>
        <button class="btn btn--danger" type="button" data-confirm="ok">Delete</button>
      </div>`;
    document.body.append(modal);
    return modal;
  }

  function confirmDialog({ title = 'Are you sure?', body = '', confirmLabel = 'Delete', danger = true } = {}) {
    const modal = ensureConfirm();
    const scrim = document.getElementById('confirm-scrim') || (() => {
      const s = document.createElement('div');
      s.id = 'confirm-scrim';
      s.className = 'scrim';
      document.body.append(s);
      return s;
    })();

    $('#confirm-title', modal).textContent = title;
    $('#confirm-body', modal).textContent = body;
    const ok = $('[data-confirm="ok"]', modal);
    ok.textContent = confirmLabel;
    ok.className = `btn ${danger ? 'btn--danger' : 'btn--primary'}`;

    return new Promise((resolve) => {
      const finish = (result) => {
        modal.classList.remove('is-open');
        scrim.classList.remove('is-open');
        modal.removeEventListener('click', onClick);
        document.removeEventListener('keydown', onKey);
        setTimeout(() => { scrim.hidden = true; }, 200);
        resolve(result);
      };
      const onClick = (event) => {
        const action = event.target.closest('[data-confirm]')?.dataset.confirm;
        if (action === 'ok') finish(true);
        if (action === 'cancel') finish(false);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') finish(false);
      };
      scrim.hidden = false;
      requestAnimationFrame(() => {
        scrim.classList.add('is-open');
        modal.classList.add('is-open');
      });
      modal.addEventListener('click', onClick);
      document.addEventListener('keydown', onKey);
      setTimeout(() => ok.focus(), 60);
    });
  }

  /* ----------------------------------------------------------------- shell */

  function initSidebar() {
    const sidebar = document.getElementById('sidebar');
    const toggle = document.getElementById('sidebar-toggle');
    const scrim = document.getElementById('sidebar-scrim');
    if (!sidebar || !toggle || !scrim) return;

    const setOpen = (open) => {
      sidebar.classList.toggle('is-open', open);
      scrim.hidden = false;
      scrim.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      document.body.style.overflow = open && window.innerWidth < 1024 ? 'hidden' : '';
    };

    toggle.addEventListener('click', () => setOpen(!sidebar.classList.contains('is-open')));
    scrim.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(false);
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth >= 1024) setOpen(false);
    });
  }

  function initUserMenu() {
    const menu = document.getElementById('user-menu');
    const trigger = document.getElementById('user-menu-trigger');
    const dropdown = document.getElementById('user-menu-dropdown');
    if (!menu || !trigger || !dropdown) return;

    const close = () => {
      dropdown.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
    };
    trigger.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = !dropdown.classList.contains('is-open');
      dropdown.classList.toggle('is-open', open);
      trigger.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', (event) => {
      if (!menu.contains(event.target)) close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
  }

  function initLogout() {
    $$('[data-action="logout"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
        window.location.href = '/login';
      });
    });
  }

  window.App = {
    api, toast, confirm: confirmDialog, escapeHtml, initials,
    formatDate, relativeTime, parseSqlDate,
  };

  document.addEventListener('DOMContentLoaded', () => {
    initSidebar();
    initUserMenu();
    initLogout();
  });
})();
