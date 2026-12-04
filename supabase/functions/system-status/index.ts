import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';

async function readRelayStatus() {
  const url = Deno.env.get('MAIL_RELAY_URL');
  const secret = Deno.env.get('MAIL_RELAY_SECRET');
  if (!url || !secret) return null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status', secret }),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data.ok !== true || data.action !== 'status' ||
        !Number.isSafeInteger(data.remaining) || data.remaining < 0 ||
        !Number.isSafeInteger(data.perMinute) || data.perMinute < 1) return null;
    return { remaining: data.remaining, perMinute: data.perMinute };
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get('Origin');
  const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') || 'https://polisociolab.github.io')
    .split(',').map((value) => value.trim());
  const headers = new Headers({
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  });
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });

  if (origin && !allowedOrigins.includes(origin)) return reply({ error: 'Origen no autorizado.' }, 403);
  if (origin) headers.set('Access-Control-Allow-Origin', origin);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'Método no permitido.' }, 405);

  const auth = request.headers.get('Authorization');
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_ANON_KEY');
  if (!auth?.startsWith('Bearer ')) return reply({ error: 'Se requiere sesión.' }, 401);
  if (!url || !key) return reply({ error: 'Servicio no disponible.' }, 503);

  // The caller's JWT is verified by PostgREST. The RPC checks the existing staff policy.
  const client = createClient(url, key, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc('get_admin_system_status');
  if (error || !data) {
    const denied = error?.code === '42501' || error?.code === 'PGRST301' || error?.code === 'PGRST303';
    return reply({ error: denied ? 'Acceso de personal requerido.' : 'No se pudo consultar el estado.' }, denied ? 403 : 503);
  }

  return reply({
    ...data,
    relay: await readRelayStatus(),
    relay_configured: Boolean(Deno.env.get('MAIL_RELAY_URL') && Deno.env.get('MAIL_RELAY_SECRET')),
  });
});
