// Supabase Edge Function: sync-holidays
// Sincroniza festivos oficiales de España, Andalucía (ES-AN) y Granada ciudad en public.holidays,
// más los cierres propios de la UGR (Semana Santa, agosto y Navidad).
// Solo ejecutable por personal autorizado (staff_users) con sesión OAuth verificada.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';

const DEFAULT_ALLOWED_ORIGINS = ['https://polisociolab.github.io'];

interface HolidayEntry {
  holiday_date: string;
  name: string;
  scope: 'NACIONAL' | 'ANDALUCIA' | 'GRANADA' | 'FACULTAD';
}

function getAllowedOrigins(): string[] {
  const configured = Deno.env.get('ALLOWED_ORIGINS') || '';
  const list = configured
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_ALLOWED_ORIGINS;
}

function getCorsHeaders(req: Request): { headers: Record<string, string>; originAllowed: boolean } {
  const origin = req.headers.get('Origin') || '';
  const allowed = getAllowedOrigins();
  const originAllowed = !origin || allowed.includes(origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return { headers, originAllowed };
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function hasOAuthAmr(token: string): boolean {
  const payload = decodeJwtPayload(token);
  const amr = payload?.amr;
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => typeof entry === 'object' && entry !== null && (entry as { method?: unknown }).method === 'oauth');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcIso(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function addDaysIso(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return formatUtcIso(d);
}

// Algoritmo gregoriano de Meeus/Jones/Butcher para Domingo de Pascua.
function computeEasterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function buildGranadaLocalHolidays(year: number): HolidayEntry[] {
  const easter = computeEasterSunday(year);
  const corpus = addDaysIso(easter, 60); // Jueves de Corpus Christi
  const entries: HolidayEntry[] = [
    { holiday_date: `${year}-01-02`, name: 'Día de la Toma de Granada', scope: 'GRANADA' },
    { holiday_date: corpus, name: 'Corpus Christi (Granada)', scope: 'GRANADA' },
  ];
  // Vacaciones de Semana Santa de la UGR: del lunes siguiente al Domingo de Ramos al Lunes de
  // Pascua, ambos incluidos (curso 2025-26: 30 mar-6 abr; curso 2026-27: 22-29 mar). Jueves y
  // Viernes Santo suelen llegar ya de la API oficial y conservan su nombre.
  for (let offset = -6; offset <= -2; offset++) {
    entries.push({
      holiday_date: addDaysIso(easter, offset),
      name: 'Vacaciones de Semana Santa',
      scope: 'FACULTAD',
    });
  }
  entries.push({
    holiday_date: addDaysIso(easter, 1),
    name: 'Lunes de Pascua (vacaciones UGR)',
    scope: 'FACULTAD',
  });
  // Cierre de verano de la UGR: centros cerrados del 1 al 31 de agosto (solo días laborables;
  // el 15 de agosto llega de la API con su nombre).
  for (let day = 1; day <= 31; day++) {
    const iso = `${year}-08-${pad2(day)}`;
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    entries.push({ holiday_date: iso, name: 'Cierre de verano', scope: 'FACULTAD' });
  }
  // Cierre navideño recurrente (24 de diciembre a 6 de enero, ambos incluidos)
  for (let day = 1; day <= 6; day++) {
    entries.push({
      holiday_date: `${year}-01-${pad2(day)}`,
      name: 'Vacaciones de Navidad',
      scope: 'FACULTAD',
    });
  }
  for (let day = 24; day <= 31; day++) {
    entries.push({
      holiday_date: `${year}-12-${pad2(day)}`,
      name: 'Vacaciones de Navidad',
      scope: 'FACULTAD',
    });
  }
  return entries;
}

async function fetchNagerHolidays(year: number): Promise<HolidayEntry[]> {
  const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/ES`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Nager.Date respondió ${res.status}`);
  const rows = (await res.json()) as Array<{
    date?: string;
    localName?: string;
    global?: boolean;
    counties?: string[] | null;
  }>;

  const out: HolidayEntry[] = [];
  for (const row of rows) {
    if (!row.date || !row.localName) continue;
    const isNational = row.global === true;
    const isAndalusia = Array.isArray(row.counties) && row.counties.includes('ES-AN');
    if (!isNational && !isAndalusia) continue;
    out.push({
      holiday_date: row.date,
      name: row.localName.trim().slice(0, 120),
      scope: isNational ? 'NACIONAL' : 'ANDALUCIA',
    });
  }
  return out;
}

async function fetchOpenHolidays(year: number): Promise<HolidayEntry[]> {
  const url =
    `https://openholidaysapi.org/PublicHolidays?countryIsoCode=ES&subdivisionCode=ES-AN&languageIsoCode=ES&validFrom=${year}-01-01&validTo=${year}-12-31`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`OpenHolidays respondió ${res.status}`);
  const rows = (await res.json()) as Array<{
    startDate?: string;
    regionalScope?: string;
    name?: Array<{ language?: string; text?: string }>;
  }>;

  const out: HolidayEntry[] = [];
  for (const row of rows) {
    const text = row.name?.find((n) => n.language === 'ES')?.text || row.name?.[0]?.text || '';
    if (!row.startDate || !text) continue;
    out.push({
      holiday_date: row.startDate,
      name: text.trim().slice(0, 120),
      scope: row.regionalScope === 'National' ? 'NACIONAL' : 'ANDALUCIA',
    });
  }
  return out;
}

async function collectYearHolidays(year: number): Promise<HolidayEntry[]> {
  let base: HolidayEntry[];
  try {
    base = await fetchNagerHolidays(year);
  } catch {
    base = await fetchOpenHolidays(year);
  }

  const byDate = new Map<string, HolidayEntry>();
  for (const h of base) {
    byDate.set(h.holiday_date, h);
  }

  // En Andalucía, los festivos nacionales o autonómicos que caen en domingo se trasladan al lunes.
  for (const h of base) {
    const dow = new Date(`${h.holiday_date}T00:00:00Z`).getUTCDay();
    if (dow === 0) {
      const monday = addDaysIso(h.holiday_date, 1);
      if (monday.startsWith(`${year}-`) && !byDate.has(monday)) {
        byDate.set(monday, {
          holiday_date: monday,
          name: `${h.name} (traslado a lunes)`.slice(0, 120),
          scope: 'ANDALUCIA',
        });
      }
    }
  }

  for (const local of buildGranadaLocalHolidays(year)) {
    if (!byDate.has(local.holiday_date)) {
      byDate.set(local.holiday_date, local);
    }
  }

  return [...byDate.values()].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
}

Deno.serve(async (req) => {
  const { headers: corsHeaders, originAllowed } = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: originAllowed ? 204 : 403, headers: corsHeaders });
  }
  if (!originAllowed) {
    return new Response(JSON.stringify({ error: 'Origen no autorizado.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Método no permitido.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

    const authHeader = req.headers.get('Authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt || !hasOAuthAmr(jwt)) {
      return new Response(JSON.stringify({ error: 'Sesión de personal no válida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
    const email = (userData?.user?.email || '').trim().toLowerCase();
    if (userErr || !email) {
      return new Response(JSON.stringify({ error: 'No se pudo verificar tu sesión.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: staffRow } = await adminClient
      .from('staff_users')
      .select('email')
      .eq('email', email)
      .maybeSingle();

    if (!staffRow) {
      return new Response(JSON.stringify({ error: 'Acceso reservado al personal autorizado.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json().catch(() => ({}));
    const currentYear = new Date().getUTCFullYear();
    const rawYears: unknown[] = Array.isArray(body?.years) ? body.years : [currentYear, currentYear + 1];
    const years = [...new Set(
      rawYears
        .map((y) => Number(y))
        .filter((y) => Number.isInteger(y) && y >= currentYear - 1 && y <= currentYear + 3)
    )];
    if (!years.length) {
      years.push(currentYear, currentYear + 1);
    }

    const collected: HolidayEntry[] = [];
    for (const year of years) {
      const items = await collectYearHolidays(year);
      collected.push(...items);
    }

    const dates = collected.map((h) => h.holiday_date);
    const { data: existingRows, error: existingErr } = await adminClient
      .from('holidays')
      .select('holiday_date, source')
      .in('holiday_date', dates);

    if (existingErr) throw new Error(existingErr.message);

    const existingMap = new Map(
      (existingRows || []).map((r: { holiday_date: string; source: string }) => [r.holiday_date, r.source])
    );

    const toInsert = collected
      .filter((h) => !existingMap.has(h.holiday_date))
      .map((h) => ({
        holiday_date: h.holiday_date,
        name: h.name,
        scope: h.scope,
        source: 'API',
        active: true,
        created_by: email,
      }));

    if (toInsert.length) {
      const { error: insertErr } = await adminClient.from('holidays').insert(toInsert);
      if (insertErr) throw new Error(insertErr.message);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        years,
        fetched: collected.length,
        added: toInsert.length,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
