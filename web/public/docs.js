/* Design-doc runtime — scroll reveal, table of contents spy,
   animated workflow steppers and diagram liveness. */
(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasIO = 'IntersectionObserver' in window;

  /* ---------------------------------------------------------------- reveal */

  const reveals = [...document.querySelectorAll('.reveal')];

  const activate = (el) => {
    el.classList.add('is-visible');
    // Start dash-flowing the diagrams once their figure is on screen.
    el.querySelectorAll('.figure__canvas').forEach((canvas) => canvas.classList.add('is-live'));
    el.querySelectorAll('.bars').forEach(fillBars);
  };

  if (hasIO && !reduceMotion) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        activate(entry.target);
        io.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach(activate);
  }

  function fillBars(host) {
    host.querySelectorAll('.bars__fill[data-value]').forEach((bar) => {
      const value = Math.max(0, Math.min(100, Number(bar.dataset.value) || 0));
      requestAnimationFrame(() => { bar.style.width = `${value}%`; });
    });
  }

  /* ------------------------------------------------------------------- toc */

  const tocLinks = [...document.querySelectorAll('.doc__toc-link')];
  const sections = [...document.querySelectorAll('.doc-section[id]')];

  if (tocLinks.length && sections.length && hasIO) {
    tocLinks[0].classList.add('is-active');
    const map = new Map();
    tocLinks.forEach((link) => {
      const id = decodeURIComponent(link.getAttribute('href').slice(1));
      map.set(id, link);
    });
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        tocLinks.forEach((l) => l.classList.remove('is-active'));
        map.get(entry.target.id)?.classList.add('is-active');
      });
    }, { rootMargin: '-15% 0px -72% 0px', threshold: 0 });
    sections.forEach((section) => spy.observe(section));
  }

  /* -------------------------------------------------------- flow steppers */

  document.querySelectorAll('[data-flow]').forEach((flow) => {
    const steps = [...flow.querySelectorAll('.flow__step')];
    if (!steps.length) return;

    const toggle = flow.querySelector('[data-flow-toggle]');
    const state = flow.querySelector('[data-flow-state]');
    let index = 0;
    let timer = null;
    let inView = false;

    const paint = () => {
      steps.forEach((step, i) => {
        step.classList.toggle('is-active', i === index);
        step.classList.toggle('is-done', i < index);
      });
      if (state) {
        state.textContent = `Step ${index + 1} of ${steps.length} · ${steps[index].dataset.label || ''}`;
      }
    };

    const setToggle = (playing) => {
      if (!toggle) return;
      toggle.setAttribute('aria-pressed', String(playing));
      const label = toggle.querySelector('[data-flow-label]');
      if (label) label.textContent = playing ? 'Pause' : 'Play';
      toggle.querySelector('[data-icon-pause]')?.toggleAttribute('hidden', !playing);
      toggle.querySelector('[data-icon-play]')?.toggleAttribute('hidden', playing);
    };

    const play = () => {
      if (timer) return;
      setToggle(true);
      timer = setInterval(() => {
        index = (index + 1) % steps.length;
        paint();
      }, 2200);
    };

    const pause = () => {
      clearInterval(timer);
      timer = null;
      setToggle(false);
    };

    steps.forEach((step, i) => {
      step.addEventListener('click', () => {
        index = i;
        paint();
      });
    });

    toggle?.addEventListener('click', () => (timer ? pause() : play()));

    paint();
    if (reduceMotion) {
      steps.forEach((step) => step.classList.add('is-done'));
      setToggle(false);
    } else if (hasIO) {
      const watcher = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          inView = entry.isIntersecting;
          if (inView) play();
          else pause();
        });
      }, { threshold: 0.25 });
      watcher.observe(flow);
    } else {
      play();
    }
  });

  /* ---------------------------------------------------------------- print */

  document.querySelectorAll('[data-print]').forEach((button) => {
    button.addEventListener('click', () => window.print());
  });
})();
