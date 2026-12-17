/* Authentication pages — sign in, forgot password, reset password. */
(() => {
  'use strict';

  const API = (window.__API_BASE__ || 'http://localhost:3001').replace(/\/$/, '');
  const $ = (id) => document.getElementById(id);

  const post = async (path, payload) => {
    const res = await fetch(`${API}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    const body = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw Object.assign(new Error(body?.error || `Request failed (${res.status})`), {
        status: res.status,
        details: body?.details || null,
      });
    }
    return body;
  };

  function alertBox(id, kind, message) {
    const box = $(id);
    if (!box) return;
    box.className = `auth__alert auth__alert--${kind}`;
    box.textContent = message;
    box.hidden = false;
  }

  function hideAlert(id) {
    const box = $(id);
    if (box) box.hidden = true;
  }

  // Password visibility toggles.
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.togglePassword);
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
      btn.setAttribute('aria-label', input.type === 'password' ? 'Show password' : 'Hide password');
    });
  });

  const busy = (button, on, label) => {
    button.disabled = on;
    if (label) button.textContent = on ? label : button.dataset.label || button.textContent;
  };

  /* -------------------------------------------------------------- sign in */

  const loginForm = $('login-form');
  if (loginForm) {
    const button = $('login-submit');
    button.dataset.label = button.textContent;

    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      hideAlert('login-error');

      const identifier = $('identifier').value.trim();
      const password = $('password').value;
      if (!identifier || !password) {
        alertBox('login-error', 'error', 'Enter your username or email and your password.');
        return;
      }

      busy(button, true, 'Signing in…');
      try {
        await post('/api/auth/login', {
          identifier,
          password,
          remember: Boolean($('remember')?.checked),
        });
        window.location.replace(window.__NEXT__ || '/dashboard');
      } catch (err) {
        alertBox('login-error', 'error', err.message);
        busy(button, false);
        $('password').select();
      }
    });
  }

  /* ------------------------------------------------------- forgot password */

  const forgotForm = $('forgot-form');
  if (forgotForm) {
    const button = $('forgot-submit');
    button.dataset.label = button.textContent;

    forgotForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      hideAlert('forgot-error');
      hideAlert('forgot-info');

      const identifier = $('identifier').value.trim();
      if (!identifier) {
        alertBox('forgot-error', 'error', 'Enter your username or email.');
        return;
      }

      busy(button, true, 'Creating link…');
      try {
        const result = await post('/api/auth/forgot-password', { identifier });
        const link = result?.devReset?.url;
        const box = $('forgot-info');
        box.className = 'auth__alert auth__alert--info';
        box.hidden = false;
        box.textContent = '';

        const line = document.createElement('div');
        line.textContent = link
          ? 'Reset link created. Because email delivery is not configured, open it directly:'
          : result?.message || 'If an account matches those details, a reset link has been created.';
        box.append(line);

        if (link) {
          const anchor = document.createElement('a');
          anchor.href = link;
          anchor.textContent = 'Open reset link →';
          anchor.style.display = 'inline-block';
          anchor.style.marginTop = '8px';
          anchor.style.fontWeight = '600';
          anchor.style.overflowWrap = 'anywhere';
          box.append(anchor);
        }
      } catch (err) {
        alertBox('forgot-error', 'error', err.message);
      } finally {
        busy(button, false);
      }
    });
  }

  /* -------------------------------------------------------- reset password */

  const resetForm = $('reset-form');
  if (resetForm) {
    const button = $('reset-submit');
    const token = window.__RESET_TOKEN__ || '';
    button.dataset.label = button.textContent;

    if (!token) {
      alertBox('reset-error', 'error', 'This link is missing its reset token. Request a new link.');
      button.disabled = true;
    }

    resetForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      hideAlert('reset-error');
      hideAlert('reset-success');

      const password = $('new_password').value;
      const confirmation = $('confirm_password').value;
      const error = document.querySelector('[data-error-for="confirm_password"]');

      if (error) error.textContent = '';
      if (password !== confirmation) {
        if (error) error.textContent = 'Passwords do not match.';
        return;
      }
      if (password.length < 8) {
        if (error) error.textContent = 'Use at least 8 characters.';
        return;
      }

      busy(button, true, 'Updating…');
      try {
        const result = await post('/api/auth/reset-password', { token, password });
        resetForm.reset();
        alertBox('reset-success', 'success', result?.message || 'Password reset. You can sign in now.');
        button.textContent = 'Password updated';
        setTimeout(() => { window.location.href = '/login'; }, 1800);
      } catch (err) {
        alertBox('reset-error', 'error', err.message);
        busy(button, false);
      }
    });

    // Validate the token up front so a stale link fails early.
    if (token) {
      post('/api/auth/validate-reset-token', { token })
        .then((result) => {
          if (!result?.valid) {
            alertBox('reset-error', 'error', 'This reset link is invalid or has expired.');
            button.disabled = true;
          }
        })
        .catch(() => { /* the submit path reports real errors */ });
    }
  }
})();
