// La versión se añade al empaquetar Pages. En desarrollo no hay comprobación.
(() => {
  const script = new URL(document.currentScript.src);
  const current = script.searchParams.get('v');
  if (!current) return;

  // Dejar que la aplicación complete el retorno de Google o Supabase sin interrupciones.
  const entry = new URL(location.href);
  if (entry.hash || ['code', 'state', 'error', 'token_hash'].some(key => entry.searchParams.has(key))) return;

  // Una navegación de actualización nunca dispara otra, incluso si un nodo sirve HTML antiguo.
  const requested = entry.searchParams.get('_rev');
  if (requested !== null) {
    entry.searchParams.delete('_rev');
    history.replaceState(history.state, '', entry);
    if (requested !== current) return;
  }

  let interacted = false;
  for (const event of ['pointerdown', 'keydown', 'input', 'change', 'submit', 'click']) {
    document.addEventListener(event, e => {
      if (e.isTrusted) interacted = true;
    }, true);
  }

  let checking = false;
  let lastCheck = requested ? Date.now() : 0;
  function busy() {
    if (interacted || document.hidden || document.querySelector('dialog[open], form [aria-busy="true"]')) {
      return true;
    }
    // También protege valores restaurados o autocompletados sin eventos de teclado.
    const fields = document.querySelectorAll('textarea, input[type="text"], input[type="email"], input[type="password"], input[type="search"]');
    return [...fields].some(field => field.value && field.value !== field.defaultValue);
  }

  async function check() {
    if (checking || Date.now() - lastCheck < 30000 || busy()) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const url = new URL('version.json', script);
      url.searchParams.set('t', String(lastCheck));
      const response = await fetch(url, {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return;
      const { release } = await response.json();
      if (typeof release !== 'string' || !/^[a-f0-9]{16}$/.test(release)) return;
      if (release === current || busy()) return;
      const next = new URL(location.href);
      next.searchParams.set('_rev', release);
      location.replace(next);
    } catch {
      // La aplicación sigue funcionando aunque falle esta consulta opcional.
    } finally {
      checking = false;
    }
  }

  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
})();
