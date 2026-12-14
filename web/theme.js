(() => {
  'use strict';

  const STORAGE_KEY = 'polisociolab-color-scheme';
  const DARK_QUERY = '(prefers-color-scheme: dark)';
  const media = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia(DARK_QUERY)
    : null;

  function normalize(value) {
    return value === 'dark' || value === 'light' ? value : null;
  }

  function readStored() {
    try {
      return normalize(localStorage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  }

  function writeStored(value) {
    try {
      if (value) localStorage.setItem(STORAGE_KEY, value);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* Funciona en la pestaña actual incluso con almacenamiento bloqueado. */
    }
  }

  let currentStored = readStored();

  function getSystemScheme() {
    return media && media.matches ? 'dark' : 'light';
  }

  function getResolvedScheme() {
    return currentStored || getSystemScheme();
  }

  function getMode() {
    return currentStored || 'auto';
  }

  function getNextStored() {
    const system = getSystemScheme();
    const opposite = system === 'dark' ? 'light' : 'dark';
    if (currentStored === null) return opposite;
    if (currentStored === opposite) return system;
    return null;
  }

  function describeToggleState() {
    const resolvedEs = getResolvedScheme() === 'dark' ? 'oscuro' : 'claro';
    const next = getNextStored();
    const nextAction = next === null
      ? 'volver a automático'
      : `cambiar a ${next === 'dark' ? 'oscuro' : 'claro'}`;
    if (currentStored === null) {
      return `Auto (sistema: ${resolvedEs}). Pulsa para ${nextAction}`;
    }
    if (currentStored === 'light') {
      return `Claro. Pulsa para ${nextAction}`;
    }
    return `Oscuro. Pulsa para ${nextAction}`;
  }

  function syncToggleButtons() {
    const label = describeToggleState();
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
    }
  }

  function syncThemeColorMeta(stored) {
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    if (!metas.length) return;
    const resolved = stored || getSystemScheme();
    for (const meta of metas) {
      if (!meta.dataset.defaultContent) {
        meta.dataset.defaultContent = meta.getAttribute('content') || '';
      }
    }
    if (!stored) {
      for (const meta of metas) {
        meta.setAttribute('content', meta.dataset.defaultContent);
      }
      return;
    }
    const matching = document.querySelector(
      `meta[name="theme-color"][media="(prefers-color-scheme: ${resolved})"]`
    );
    const targetColor = matching
      ? matching.dataset.defaultContent || matching.getAttribute('content')
      : (resolved === 'dark' ? '#181D24' : '#FFFFFF');
    for (const meta of metas) {
      if (targetColor) meta.setAttribute('content', targetColor);
    }
  }

  function applyScheme(stored, { emit = false } = {}) {
    currentStored = normalize(stored);
    const meta = document.querySelector('meta[name="color-scheme"]');
    const content = currentStored || 'light dark';
    if (meta && meta.getAttribute('content') !== content) {
      meta.setAttribute('content', content);
    }
    syncThemeColorMeta(currentStored);
    syncToggleButtons();
    if (emit) {
      window.dispatchEvent(new CustomEvent('polisociolab:themechange', {
        detail: {
          mode: getMode(),
          stored: currentStored,
          resolved: getResolvedScheme(),
        },
      }));
    }
  }

  function setMode(mode) {
    const nextStored = mode === 'auto' ? null : normalize(mode);
    writeStored(nextStored);
    applyScheme(nextStored, { emit: true });
    return getMode();
  }

  // Ciclo de 3 estados (Automático · Claro · Oscuro) con cambio visual inmediato en el 1.er toque.
  function toggleScheme() {
    const nextStored = getNextStored();
    writeStored(nextStored);
    applyScheme(nextStored, { emit: true });
    return getResolvedScheme();
  }

  // Aplicación síncrona antes del primer pintado para evitar destello (FOUC).
  applyScheme(currentStored);

  function bindToggles() {
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      if (button.dataset.themeBound === '1') continue;
      button.dataset.themeBound = '1';
      button.addEventListener('click', toggleScheme);
    }
    syncToggleButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindToggles, { once: true });
  } else {
    bindToggles();
  }

  if (media) {
    const onSystemChange = () => {
      syncToggleButtons();
      // Nunca borrar una preferencia fijada manualmente cuando el SO cambia de tema.
      if (!currentStored) applyScheme(null, { emit: true });
    };
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    applyScheme(readStored(), { emit: true });
  });

  window.poliSocioTheme = {
    getMode,
    getStored: () => currentStored,
    getResolved: getResolvedScheme,
    setMode,
    toggle: toggleScheme,
  };
})();
