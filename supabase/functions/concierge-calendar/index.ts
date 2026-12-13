// Supabase Edge Function: concierge-calendar
// Autenticación independiente (usuario + contraseña) de solo lectura para conserjería
// y consulta acotada de ocupación de laboratorios para calendario.html.
//
// Acciones (POST JSON):
//   - { action: 'login', username, password } -> devuelve token HMAC-SHA256 (12 h)
//   - { action: 'verify' } (cabecera X-Concierge-Token) -> valida sesión activa
//   - { action: 'schedule', from_date, to_date } (cabecera X-Concierge-Token)
//       -> devuelve reservas aprobadas (y opcionalmente pendientes), bloqueos y festivos.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';

const DEFAULT_ALLOWED_ORIGINS = ['https://polisociolab.github.io'];
const TOKEN_TTL_SECONDS = 12 * 60 * 60; // 12 horas (cubre un turno completo 08:00-21:00)
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;

function getAllowedOrigins(): string[] {
  const configured = Deno.env.get('ALLOWED_ORIGINS') || '';
  const list = configured
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_ALLOWED_ORIGINS;
}

function buildCorsHeaders(req: Request): { headers: Headers; originAllowed: boolean } {
  const origin = req.headers.get('Origin') || '';
  const allowed = getAllowedOrigins();
  const originAllowed = !origin || allowed.includes(origin);
  const headers = new Headers({
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-concierge-token',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  });
  if (origin && allowed.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return { headers, originAllowed };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

interface ConciergeTokenPayload {
  sub: string;
  name: string;
  role: 'conserjeria';
  iat: number;
  exp: number;
  v: 1;
}

async function signConciergeToken(
  payload: ConciergeTokenPayload,
  secret: string
): Promise<string> {
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload))
  );
  return `${encodedPayload}.${toBase64Url(sig)}`;
}

async function verifyConciergeToken(
  token: string,
  secret: string
): Promise<ConciergeTokenPayload | null> {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  const sigBytes = fromBase64Url(encodedSig);
  const payloadBytes = fromBase64Url(encodedPayload);
  if (!sigBytes || !payloadBytes) return null;

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload))
  );
  if (!timingSafeEqual(sigBytes, expectedSig)) return null;

  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as ConciergeTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      parsed.v !== 1 ||
      parsed.role !== 'conserjeria' ||
      typeof parsed.sub !== 'string' ||
      !USERNAME_REGEX.test(parsed.sub) ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function hashClientIp(req: Request, secret: string): Promise<string> {
  const forwarded = req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || 'unknown';
  const ip = forwarded.split(',')[0].trim().slice(0, 80);
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${secret}:ip:${ip}`))
  );
  return toBase64Url(digest).slice(0, 32);
}

Deno.serve(async (req) => {
  const { headers, originAllowed } = buildCorsHeaders(req);
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (!originAllowed) return reply({ error: 'Origen no autorizado.' }, 403);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply({ error: 'Método no permitido.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const tokenSecret = Deno.env.get('CONCIERGE_TOKEN_SECRET') || '';
  if (!supabaseUrl || !serviceRoleKey || tokenSecret.length < 32) {
    return reply({ error: 'Servicio de calendario de conserjería no configurado.' }, 503);
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: 'Cuerpo JSON no válido.' }, 400);
  }

  const action = String(body.action || '').trim();
  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (action === 'login') {
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!USERNAME_REGEX.test(username) || password.length < 1 || password.length > 160) {
      return reply({ error: 'Usuario o contraseña incorrectos.' }, 401);
    }

    const ipHash = await hashClientIp(req, tokenSecret);
    const { data: allowed, error: rateErr } = await serviceClient.rpc('check_concierge_rate_limit', {
      p_username: username,
      p_ip_hash: ipHash,
      p_window_minutes: 15,
      p_max_attempts: 5,
    });
    if (rateErr) {
      return reply({ error: 'No se pudo comprobar el acceso. Inténtalo de nuevo en unos segundos.' }, 503);
    }
    if (allowed !== true) {
      return reply(
        { error: 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentarlo.' },
        429
      );
    }

    const { data: check, error: loginErr } = await serviceClient.rpc('verify_concierge_login', {
      p_username: username,
      p_password: password,
    });

    if (loginErr || !check || check.ok !== true) {
      await serviceClient.from('concierge_login_attempts').insert({
        username,
        ip_hash: ipHash,
      });
      return reply({ error: 'Usuario o contraseña incorrectos.' }, 401);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + TOKEN_TTL_SECONDS;
    const payload: ConciergeTokenPayload = {
      sub: String(check.username),
      name: String(check.display_name || check.username),
      role: 'conserjeria',
      iat: nowSec,
      exp: expSec,
      v: 1,
    };
    const token = await signConciergeToken(payload, tokenSecret);
    return reply({
      ok: true,
      token,
      expires_at: new Date(expSec * 1000).toISOString(),
      account: {
        username: payload.sub,
        display_name: payload.name,
        role: payload.role,
      },
    });
  }

  // Las acciones 'verify' y 'schedule' requieren un token HMAC de conserjería vigente y cuenta activa.
  const rawToken = req.headers.get('x-concierge-token') || '';
  const claims = await verifyConciergeToken(rawToken, tokenSecret);
  if (!claims) {
    return reply({ error: 'Sesión de conserjería caducada o no válida.' }, 401);
  }

  const { data: accountRow, error: accErr } = await serviceClient
    .from('concierge_accounts')
    .select('username, display_name, active')
    .eq('username', claims.sub)
    .maybeSingle();

  if (accErr || !accountRow || accountRow.active !== true) {
    return reply({ error: 'La cuenta de conserjería está desactivada o no existe.' }, 401);
  }

  if (action === 'verify') {
    return reply({
      ok: true,
      expires_at: new Date(claims.exp * 1000).toISOString(),
      account: {
        username: accountRow.username,
        display_name: accountRow.display_name,
        role: 'conserjeria',
      },
    });
  }

  if (action === 'schedule') {
    const fromDate = String(body.from_date || '').trim();
    const toDate = String(body.to_date || '').trim();
    if (!ISO_DATE_REGEX.test(fromDate) || !ISO_DATE_REGEX.test(toDate)) {
      return reply({ error: 'Fechas de consulta no válidas (formato YYYY-MM-DD).' }, 400);
    }

    const { data, error } = await serviceClient.rpc('get_concierge_calendar_range', {
      p_from_date: fromDate,
      p_to_date: toDate,
    });
    if (error || !data) {
      return reply({ error: error?.message || 'No se pudo consultar la ocupación de salas.' }, 400);
    }

    return reply({
      ok: true,
      ...data,
    });
  }

  return reply({ error: 'Acción no reconocida.' }, 400);
});
