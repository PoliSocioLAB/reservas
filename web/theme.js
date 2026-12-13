(() => {
  'use strict';

  const STORAGE_KEY = 'polisociolab-color-scheme';

  function readStored() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  function writeStored(scheme) {
    try {
      if (scheme === 'dark') localStorage.setItem(STORAGE_KEY, 'dark');
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* Funciona en la pestaña actual incluso con almacenamiento bloqueado. */
    }
  }

  let currentScheme = readStored();

  function syncThemeColorMeta(scheme) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    if (!meta.dataset.lightColor) {
      meta.dataset.lightColor = meta.getAttribute('content') || '#FFFFFF';
    }
    const darkColor = meta.getAttribute('data-dark-color') || '#181D24';
    meta.setAttribute('content', scheme === 'dark' ? darkColor : meta.dataset.lightColor);
  }

  function syncDarkReaderLock(scheme) {
    let lock = document.querySelector('meta[name="darkreader-lock"]');
    if (scheme === 'dark') {
      if (!lock && document.head) {
        lock = document.createElement('meta');
        lock.setAttribute('name', 'darkreader-lock');
        document.head.appendChild(lock);
      }
    } else if (lock) {
      lock.remove();
    }
  }

  function applyScheme(scheme, { emit = false } = {}) {
    currentScheme = scheme === 'dark' ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta && meta.getAttribute('content') !== currentScheme) {
      meta.setAttribute('content', currentScheme);
    }
    syncThemeColorMeta(currentScheme);
    syncDarkReaderLock(currentScheme);
    if (emit) {
      window.dispatchEvent(new CustomEvent('polisociolab:themechange', {
        detail: { stored: currentScheme === 'dark' ? 'dark' : null, resolved: currentScheme },
      }));
    }
  }

  // Modo claro por defecto; el modo oscuro solo se activa si el usuario lo elige.
  function toggleScheme() {
    const next = currentScheme === 'dark' ? 'light' : 'dark';
    writeStored(next);
    applyScheme(next, { emit: true });
    return currentScheme;
  }

  // Aplicación síncrona antes del primer pintado para evitar destello (FOUC).
  applyScheme(currentScheme);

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

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    applyScheme(readStored(), { emit: true });
  });

  window.poliSocioTheme = {
    getStored: () => (currentScheme === 'dark' ? 'dark' : null),
    getResolved: () => currentScheme,
    toggle: toggleScheme,
  };
})();
