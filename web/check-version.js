// La versión se añade al empaquetar Pages. En desarrollo no hay comprobación.
(() => {
  const script = new URL(document.currentScript.src);
  const current = script.searchParams.get('v');
  if (!current) return;

  const WARMED_KEY = 'polisociolab-warmed-release';
  const RELOADED_KEY = 'polisociolab-reloaded-release';
  const SIBLING_PAGES = ['./', 'index.html', 'admin.html', 'calendario.html'];

  // Dejar que la aplicación complete el retorno de Google o Supabase sin interrupciones.
  const entry = new URL(location.href);
  if (entry.hash || ['code', 'state', 'error', 'token_hash'].some((key) => entry.searchParams.has(key))) return;

  // Limpiar cualquier parámetro heredado _rev de versiones anteriores sin provocar redirecciones.
  if (entry.searchParams.has('_rev')) {
    entry.searchParams.delete('_rev');
    history.replaceState(history.state, '', entry);
  }

  function readSessionValue(key) {
    try {
      return sessionStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }

  function writeSessionValue(key, value) {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // Almacenamiento restringido
    }
  }

  // Revalida la caché HTTP de las páginas hermanas para que navegar entre portal,
  // panel de gestión y calendario sirva siempre la última versión sin redirecciones.
  function warmSiblingPages(release, { skipCurrent = true } = {}) {
    if (readSessionValue(WARMED_KEY) === release) return Promise.resolve();
    writeSessionValue(WARMED_KEY, release);
    const currentPath = location.pathname;
    const targets = SIBLING_PAGES
      .map((rel) => new URL(rel, script))
      .filter((url) => !skipCurrent || url.pathname !== currentPath);
    return Promise.allSettled(
      targets.map((url) =>
        fetch(url, {
          cache: 'reload',
          credentials: 'same-origin',
          headers: { Accept: 'text/html' },
          signal: AbortSignal.timeout(8000),
        })
      )
    );
  }

  let interacted = false;
  for (const event of ['pointerdown', 'keydown', 'input', 'change', 'submit', 'click']) {
    document.addEventListener(
      event,
      (e) => {
        if (e.isTrusted) interacted = true;
      },
      true
    );
  }

  let checking = false;
  let lastCheck = 0;
  function busy() {
    if (interacted || document.hidden || document.querySelector('dialog[open], form [aria-busy="true"]')) {
      return true;
    }
    // También protege valores restaurados o autocompletados sin eventos de teclado.
    const fields = document.querySelectorAll(
      'textarea, input[type="text"], input[type="email"], input[type="password"], input[type="search"]'
    );
    return [...fields].some((field) => field.value && field.value !== field.defaultValue);
  }

  async function check() {
    if (checking || Date.now() - lastCheck < 30000 || busy()) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const url = new URL('version.json', script);
      url.searchParams.set('t', String(lastCheck));
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return;
      const { release } = await response.json();
      if (typeof release !== 'string' || !/^[a-f0-9]{16}$/.test(release)) return;
      if (release === current) {
        warmSiblingPages(current);
        return;
      }
      if (busy()) return;

      const reloadStamp = `${location.pathname}@${release}`;
      if (readSessionValue(RELOADED_KEY) === reloadStamp) return;

      // Actualiza en la caché HTTP la URL limpia actual (sin ?_rev=) antes de recargar,
      // de modo que futuras navegaciones nunca vuelvan a leer el HTML antiguo.
      const cleanPageUrl = new URL(location.pathname, location.origin);
      const freshRes = await fetch(cleanPageUrl, {
        cache: 'reload',
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
        signal: AbortSignal.timeout(6000),
      });
      if (!freshRes.ok) return;
      const freshHtml = await freshRes.text();
      if (!freshHtml.includes(`check-version.js?v=${release}`)) return;

      if (location.search) {
        await fetch(location.href, {
          cache: 'reload',
          credentials: 'same-origin',
          headers: { Accept: 'text/html' },
          signal: AbortSignal.timeout(6000),
        }).catch(() => {});
      }
      await warmSiblingPages(release);
      if (busy()) return;
      writeSessionValue(RELOADED_KEY, reloadStamp);
      location.reload();
    } catch {
      // La aplicación sigue funcionando aunque falle esta consulta opcional.
    } finally {
      checking = false;
    }
  }

  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  window.setTimeout(() => {
    if (!document.hidden) warmSiblingPages(current);
  }, 800);
})();
