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
    if (emit) {
      window.dispatchEvent(new CustomEvent('polisociolab:themechange', {
        detail: { stored: currentStored, resolved: getResolvedScheme() },
      }));
    }
  }

  // Estrategia de dos estados con vuelta automática al sistema (estándar web moderno).
  function toggleScheme() {
    const target = getResolvedScheme() === 'dark' ? 'light' : 'dark';
    const nextStored = target === getSystemScheme() ? null : target;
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
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindToggles, { once: true });
  } else {
    bindToggles();
  }

  if (media) {
    const onSystemChange = () => {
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
    getStored: () => currentStored,
    getResolved: getResolvedScheme,
    toggle: toggleScheme,
  };
})();
