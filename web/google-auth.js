// Inicio de sesión con Google mediante OpenID Connect (id_token + nonce), sin pasar por el
// callback de Supabase (<ref>.supabase.co). Así la pantalla de Google muestra el dominio de la
// web (o el nombre de la app) en lugar del identificador del proyecto de Supabase.
//
// Flujo:
//   1. startGoogleSignIn() guarda `state` y `nonce` aleatorios en sessionStorage y redirige a
//      Google con response_type=id_token y nonce=SHA-256(nonce).
//   2. Google vuelve a esta misma página con #id_token=…&state=… en el fragmento.
//   3. takeGoogleCallback() (síncrono, ANTES de crear el cliente Supabase) limpia el fragmento,
//      valida `state` y devuelve { idToken, nonce } para supabase.auth.signInWithIdToken().
//      Supabase verifica la firma del token, el `aud` (Client ID) y que SHA-256(nonce) coincida.

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OIDC_STORAGE_KEY = 'polisociolab-google-oidc';
const MAX_AGE_MS = 15 * 60 * 1000;

function base64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomUrlSafeString(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** URL de vuelta exacta (debe figurar en «URIs de redirección autorizados» del cliente OAuth). */
export function getGoogleRedirectUri(loc = window.location) {
  let path = loc.pathname || '/';
  if (path.endsWith('/')) path += 'index.html';
  return loc.origin + path;
}

export async function buildGoogleAuthUrl({
  clientId,
  redirectUri,
  hostedDomain = '',
  storage = window.sessionStorage,
  now = Date.now(),
}) {
  const state = randomUrlSafeString();
  const nonce = randomUrlSafeString();
  storage.setItem(
    GOOGLE_OIDC_STORAGE_KEY,
    JSON.stringify({ state, nonce, redirectUri, createdAt: now })
  );
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce: await sha256Hex(nonce),
    state,
    prompt: 'select_account',
  });
  if (hostedDomain) params.set('hd', hostedDomain);
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export async function startGoogleSignIn(options) {
  const url = await buildGoogleAuthUrl({
    redirectUri: getGoogleRedirectUri(),
    ...options,
  });
  window.location.assign(url);
}

/**
 * Detecta y consume la respuesta de Google en el fragmento de la URL.
 * Devuelve null si la URL no es una vuelta de Google; si lo es, limpia la URL y devuelve
 * { idToken, nonce } o { error }.
 */
export function takeGoogleCallback({
  loc = window.location,
  hist = window.history,
  storage = window.sessionStorage,
  now = Date.now(),
} = {}) {
  const hash = String(loc.hash || '').replace(/^#/, '');
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  if (!params.has('state') || !(params.has('id_token') || params.has('error'))) return null;

  hist.replaceState(hist.state, '', loc.pathname + loc.search);

  let saved = null;
  try {
    saved = JSON.parse(storage.getItem(GOOGLE_OIDC_STORAGE_KEY) || 'null');
  } catch {
    saved = null;
  }
  storage.removeItem(GOOGLE_OIDC_STORAGE_KEY);

  if (
    !saved ||
    typeof saved.state !== 'string' ||
    saved.state !== params.get('state') ||
    !Number.isFinite(saved.createdAt) ||
    now - saved.createdAt > MAX_AGE_MS ||
    now < saved.createdAt - 60_000
  ) {
    return { error: 'invalid_state' };
  }
  if (params.get('error')) return { error: params.get('error') };
  const idToken = params.get('id_token') || '';
  if (!idToken) return { error: 'missing_token' };
  return { idToken, nonce: saved.nonce };
}

export function describeGoogleCallbackError(code) {
  switch (code) {
    case 'access_denied':
      return 'Has cancelado el inicio de sesión con Google. Puedes intentarlo de nuevo cuando quieras.';
    case 'invalid_state':
      return 'El inicio de sesión con Google ha caducado o no se ha podido validar. Vuelve a pulsar «Entrar con Google».';
    default:
      return `No se pudo completar el inicio de sesión con Google (${code}). Reinténtalo.`;
  }
}

/**
 * Detecta un inicio de sesión con Google abandonado (p. ej. al pulsar «Atrás» o cerrar
 * la pantalla de Google sin completar el acceso) y limpia el estado pendiente.
 */
export function consumeAbandonedGoogleSignIn({
  storage = window.sessionStorage,
  now = Date.now(),
} = {}) {
  let raw = null;
  try {
    raw = storage.getItem(GOOGLE_OIDC_STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    storage.removeItem(GOOGLE_OIDC_STORAGE_KEY);
  } catch {
    // Ignorar en almacenamiento restringido
  }
  try {
    const saved = JSON.parse(raw);
    return (
      Boolean(saved) &&
      Number.isFinite(saved.createdAt) &&
      now - saved.createdAt <= MAX_AGE_MS &&
      now >= saved.createdAt - 60_000
    );
  } catch {
    return false;
  }
}

/**
 * Restablece el botón de acceso con Google si el navegador vuelve desde caché atrás/adelante
 * (bfcache), si el usuario interrumpe la redirección o si el salto a Google no llega a abrirse.
 */
export function createGoogleSignInGuard({
  button,
  onReset,
  storage = typeof window !== 'undefined' ? window.sessionStorage : null,
  timeoutMs = 10_000,
} = {}) {
  let pendingSince = 0;
  let stallTimer = 0;

  const clearTimer = () => {
    if (stallTimer) {
      window.clearTimeout(stallTimer);
      stallTimer = 0;
    }
  };

  const reset = (reason = 'cancelled') => {
    clearTimer();
    const wasPending =
      pendingSince > 0 ||
      Boolean(button && (button.disabled || button.getAttribute('aria-busy') === 'true'));
    pendingSince = 0;
    if (button) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
    if (!wasPending) return false;
    try {
      storage?.removeItem(GOOGLE_OIDC_STORAGE_KEY);
    } catch {
      // Ignorar
    }
    if (typeof onReset === 'function') {
      const isTimeout = reason === 'timeout';
      onReset({
        reason,
        kind: isTimeout ? 'error' : 'info',
        message: isTimeout
          ? 'No se pudo abrir la pantalla de acceso de Google. Comprueba tu conexión e inténtalo de nuevo.'
          : 'No se completó el inicio de sesión con Google. Vuelve a pulsar «Entrar con Google» para intentarlo de nuevo.',
      });
    }
    return true;
  };

  const handlePageShow = (event) => {
    if (event.persisted || pendingSince > 0 || button?.getAttribute('aria-busy') === 'true') {
      reset('pageshow');
    }
  };

  const handlePageHide = () => {
    clearTimer();
  };

  const handleReturnToTab = () => {
    if (document.visibilityState !== 'visible') return;
    if (pendingSince > 0 && Date.now() - pendingSince >= 800) {
      reset('cancelled');
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('focus', handleReturnToTab);
    document.addEventListener('visibilitychange', handleReturnToTab);
  }

  return {
    begin() {
      clearTimer();
      pendingSince = Date.now();
      if (button) {
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
      }
      if (typeof window !== 'undefined' && timeoutMs > 0) {
        stallTimer = window.setTimeout(() => {
          if (pendingSince > 0 && document.visibilityState === 'visible') {
            reset('timeout');
          }
        }, timeoutMs);
      }
    },
    clear() {
      clearTimer();
      pendingSince = 0;
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    },
    reset,
  };
}
