import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isValidUgrEmail,
  isValidGoUgrEmail,
  getUgrEmailPair,
  resolvePreferredUgrEmail,
  buildStaffBookingMailto,
  getGoogleIdentityDisplayName,
  getSafeGoogleAvatarUrl,
  sanitizeGoogleAvatarUrl,
  computeConsecutiveHours,
  TEACHING_ROOM_ID,
  CUANTITATIVO_TEACHING_ROOM_ID,
  addDays,
  addWeekdays,
  mondayOf,
  isWeekendIso,
  normalizeToWeekday,
  formatDateShortEs,
  formatDayNumberEs,
  formatBookingResourceLabel,
  classifySlotOccupancy,
  formatSlotOccupancyDetail,
  detectSpaceMismatch,
  getBookingRoomKey,
  findBookingOverlaps,
  translateAdminError,
  classifyRelativeDate,
  buildBookingsCsv,
  formatReviewerAttribution,
  meetsBookingLeadTime,
  classifyClosureNotice,
  classifyShortNoticeBooking,
  formatPendingExpiryTime,
  isBookingUpcoming,
  isBlockActive,
  buildBookingIcs,
  normalizeSearchText,
  matchesHistorySearch,
  matchesHistoryPeriod,
  sortHistoryBookings,
  sortPendingBookings,
  RECENT_EXPIRED_WINDOW_DAYS,
  isRecentExpiredBooking,
  getRecentExpiredBookings,
  WITHDRAWN_BY_REQUESTER_NOTE,
  RECENT_WITHDRAWN_WINDOW_HOURS,
  isBookingWithdrawnByRequester,
  summarizeRequesterBookings,
  getRecentWithdrawnBookings,
  readStaffHintEmail,
  writeStaffHintEmail,
  clearStaffHintEmail,
} from '../web/shared.js';

const root = path.resolve(import.meta.dirname, '..');

test('valida correos institucionales terminados en ugr.es y rechaza otros dominios', () => {
  const valid = [
    'estudiante@go.ugr.es',
    'nombre.apellido@correo.ugr.es',
    'docente@ugr.es',
    'tecnico+lab@sub.depto.ugr.es',
    'MAYUSCULAS@GO.UGR.ES',
  ];
  for (const email of valid) {
    assert.equal(isValidUgrEmail(email), true, `Debería aceptar ${email}`);
  }

  const invalid = [
    'persona@gmail.com',
    'persona@fakeugr.es',
    'persona@ugr.es.evil.com',
    'persona@.ugr.es',
    '@ugr.es',
    'sin-arroba.ugr.es',
    '',
  ];
  for (const email of invalid) {
    assert.equal(isValidUgrEmail(email), false, `Debería rechazar ${email}`);
  }
});

test('calcula horas consecutivas disponibles respetando huecos ocupados y límite de 6 horas', () => {
  const slots = [
    { room: 'CUALITATIVO2', start: '09:00', end: '10:00', available: ['C01', 'C02'] },
    { room: 'CUALITATIVO2', start: '10:00', end: '11:00', available: ['C01', 'C02'] },
    { room: 'CUALITATIVO2', start: '11:00', end: '12:00', available: ['C02'] }, // C01 ocupado aquí
    { room: 'CUALITATIVO2', start: '12:00', end: '13:00', available: ['C01', 'C02'] },
  ];

  const c01 = computeConsecutiveHours(slots, 'CUALITATIVO2', '09:00', 'C01');
  assert.deepEqual(
    c01.map((o) => [o.hours, o.end]),
    [
      [1, '10:00'],
      [2, '11:00'],
    ]
  );

  const c02 = computeConsecutiveHours(slots, 'CUALITATIVO2', '09:00', 'C02');
  assert.deepEqual(
    c02.map((o) => [o.hours, o.end]),
    [
      [1, '10:00'],
      [2, '11:00'],
      [3, '12:00'],
      [4, '13:00'],
    ]
  );

  // Modo aforo de 10 plazas (CUALITATIVO2): encuentra automáticamente las 4 horas porque C02 está libre en todas
  const pool = computeConsecutiveHours(slots, 'CUALITATIVO2', '09:00', 'CUALITATIVO2');
  assert.deepEqual(
    pool.map((o) => [o.hours, o.end]),
    [
      [1, '10:00'],
      [2, '11:00'],
      [3, '12:00'],
      [4, '13:00'],
    ]
  );
});

test('la duración docente termina en la primera franja que no tiene la sala completa libre', () => {
  const room = 'CUALITATIVO2';
  const slots = [
    { room, start: '09:00', end: '10:00', available: ['C01', 'C02'], whole_room_available: true },
    { room, start: '10:00', end: '11:00', available: ['C02'], whole_room_available: false },
    { room, start: '11:00', end: '12:00', available: ['C01', 'C02'], whole_room_available: true },
  ];

  assert.deepEqual(computeConsecutiveHours(slots, room, '09:00', TEACHING_ROOM_ID).map(({ hours }) => hours), [1]);
  assert.deepEqual(computeConsecutiveHours(slots, room, '10:00', TEACHING_ROOM_ID), []);
  assert.equal(computeConsecutiveHours(slots, room, '09:00', room).length, 3);
});

test('utilidades de fechas y semanas ISO', () => {
  assert.equal(addDays('2026-11-19', 1), '2026-11-20');
  assert.equal(mondayOf('2026-11-19'), '2026-11-16'); // Jueves -> Lunes
  assert.equal(mondayOf('2026-11-22'), '2026-11-16'); // Domingo -> Lunes
  assert.equal(formatDateShortEs('2026-11-19'), '19/11/2026');
  assert.equal(formatDayNumberEs('2026-11-19'), '19');
});

test('migración SQL y Edge Function existen y contienen restricciones críticas', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase/migrations/001_initial_schema.sql'), 'utf8');
  assert.match(sql, /bookings_no_approved_overlap/);
  assert.match(sql, /exclude using gist/i);
  assert.match(sql, /is_valid_ugr_email/);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /submit_booking_request/);
  assert.match(sql, /resolve_booking/);

  const fn = fs.readFileSync(path.join(root, 'supabase/functions/notify-booking/index.ts'), 'utf8');
  assert.match(fn, /BEGIN:VCALENDAR/);
  assert.match(fn, /api\.brevo\.com/);
  assert.match(fn, /staff_users/);
  assert.match(fn, /escapeIcsText/);
  assert.match(fn, /hasOAuthAmr/);
  assert.match(fn, /Deno\.env\.get\('MAIL_REPLY_TO'\)\s*\|\|\s*'vcalero@ugr\.es'/);
  assert.doesNotMatch(fn, /'Access-Control-Allow-Origin': '\*'/);

  const fnAlert = fs.readFileSync(path.join(root, 'supabase/functions/notify-new-request/index.ts'), 'utf8');
  assert.match(fnAlert, /hasOAuthAmr/);
  assert.match(fnAlert, /is_verified_go_ugr_user/);
  assert.doesNotMatch(fnAlert, /'Access-Control-Allow-Origin': '\*'/);
  assert.doesNotMatch(fnAlert, /notified:\s*staffNotifyEmail/);

  const sqlAuth = fs.readFileSync(
    path.join(root, 'supabase/migrations/003_require_go_ugr_google_auth.sql'),
    'utf8'
  );
  assert.match(sqlAuth, /is_valid_go_ugr_email/);
  assert.match(sqlAuth, /is_verified_go_ugr_user/);
  assert.match(sqlAuth, /revoke all on function public\.submit_booking_request/i);
  assert.match(sqlAuth, /revoke all on function public\.get_public_availability/i);

  const sqlPool = fs.readFileSync(
    path.join(root, 'supabase/migrations/004_cualitativo2_capacity_pool.sql'),
    'utf8'
  );
  assert.match(sqlPool, /aforo máximo de 10 plazas/i);
  assert.match(sqlPool, /p_resource_id = 'CUALITATIVO2'/);
});

test('migración 007 endurece auth Google OAuth, RLS, anti-TOCTOU e identidad inmutable', () => {
  const sqlHardening = fs.readFileSync(
    path.join(root, 'supabase/migrations/007_security_hardening.sql'),
    'utf8'
  );
  assert.match(sqlHardening, /entry ->> 'method' = 'oauth'/);
  assert.match(sqlHardening, /from auth\.identities i/i);
  assert.match(sqlHardening, /revoke all on function public\.has_resource_conflict/i);
  assert.match(sqlHardening, /revoke all on function public\.range_within_opening_hours/i);
  assert.match(sqlHardening, /revoke all on function public\.is_staff\(\) from public, anon/i);
  assert.match(sqlHardening, /drop policy if exists "bookings_staff_update" on public\.bookings/i);
  assert.match(sqlHardening, /pg_advisory_xact_lock/);
  assert.match(sqlHardening, /create or replace function public\.is_admin\(\)/i);
  assert.doesNotMatch(sqlHardening, /auth\.jwt\(\)\s*->\s*'user_metadata'/);
});

test('frontend evita CDNs externos, inline styles, innerHTML y window.prompt', () => {
  const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const privHtml = fs.readFileSync(path.join(root, 'web/privacidad.html'), 'utf8');

  assert.ok(fs.existsSync(path.join(root, 'web/vendor/supabase-js.mjs')));
  assert.ok(fs.existsSync(path.join(root, 'web/assets/fonts/schibsted-grotesk-latin.woff2')));
  assert.ok(fs.existsSync(path.join(root, 'web/assets/fonts/schibsted-grotesk-latin-ext.woff2')));
  assert.ok(fs.existsSync(path.join(root, 'web/favicon.ico')));
  // Google exige favicons cuadrados de tamaño múltiplo de 48 px.
  for (const icon of ['favicon-48.png', 'favicon-96.png', 'favicon-192.png', 'apple-touch-icon.png', 'og-image.png']) {
    assert.ok(fs.existsSync(path.join(root, 'web/assets', icon)), icon);
  }
  for (const js of [appJs, adminJs]) {
    assert.match(js, /from '\.\/vendor\/supabase-js\.mjs'/);
    assert.match(js, /flowType:\s*'pkce'/);
    assert.doesNotMatch(js, /https:\/\/esm\.sh/);
    assert.doesNotMatch(js, /\.innerHTML\s*=/);
    assert.doesNotMatch(js, /window\.prompt/);
    assert.doesNotMatch(js, /window\.confirm/);
  }

  for (const html of [indexHtml, adminHtml, privHtml]) {
    assert.match(html, /http-equiv="Content-Security-Policy"/);
    assert.match(html, /name="referrer"\s+content="strict-origin-when-cross-origin"/);
    assert.match(html, /<link rel="icon" href="favicon\.ico" sizes="48x48">/);
    assert.match(html, /<link rel="icon" type="image\/png" sizes="192x192" href="assets\/favicon-192\.png">/);
    assert.doesNotMatch(html, /\sstyle="/);
    assert.doesNotMatch(html, /frame-ancestors/); // ignorada en <meta>
    assert.doesNotMatch(html, /fonts\.googleapis\.com/);
  }

  // Resultados de búsqueda: nombre del sitio, canonical y vista previa social.
  assert.match(indexHtml, /<link rel="canonical" href="https:\/\/polisociolab\.github\.io\/reservas\/">/);
  assert.match(indexHtml, /<meta property="og:site_name" content="PoliSocioLAB">/);
  const ldJson = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldJson);
  const graph = JSON.parse(ldJson[1])['@graph'];
  assert.equal(graph.find(node => node['@type'] === 'WebSite').name, 'PoliSocioLAB');
  assert.match(adminHtml, /<meta name="robots" content="noindex, nofollow">/);

  assert.match(indexHtml, /id="spacePicker"/);
  assert.match(indexHtml, /id="homeLink"/);
  assert.match(indexHtml, /id="backToSpacesBtn"/);
  assert.match(indexHtml, /id="requestModeField"[^>]*hidden/);
  assert.match(appJs, /state\.loadedDate === state\.date && !state\.loadingSlots/);
  assert.match(appJs, /renderSlotsSkeleton\(\)/);
  const gateHtml = indexHtml.split('id="authGate"')[1].split('id="spacePicker"')[0];
  assert.doesNotMatch(gateHtml, /<a\b/i, 'La pantalla de acceso inicial no debe incluir enlaces salientes en las fichas');
  assert.match(gateHtml, /Entrar con Google para reservar/);
  const pickerHtml = indexHtml.split('id="spacePicker"')[1].split('</section>')[0];
  assert.doesNotMatch(pickerHtml, /sala completa/i);
  assert.match(pickerHtml, /Ficha del espacio/);
  assert.match(pickerHtml, /aria-label="Ficha y equipamiento en polisocio\.ugr\.es: Laboratorio de radio/);
  assert.match(adminHtml, /<dialog id="cancelDialog"/);
  assert.match(adminHtml, /<dialog id="deleteBlockDialog"/);
  const adminHtmlNoComments = adminHtml.replace(/<!--[\s\S]*?-->/g, '');
  assert.doesNotMatch(adminHtmlNoComments, /role="dialog"|aria-modal/);
});

test('Code.gs aplica comparación en tiempo constante, lista blanca de asuntos y rate limit', () => {
  const gs = fs.readFileSync(path.join(root, 'supabase/mail-relay/Code.gs'), 'utf8');
  assert.match(gs, /function timingSafeEqual_/);
  assert.match(gs, /ALLOWED_SUBJECT_PREFIXES_/);
  assert.match(gs, /checkRateLimit_/);
  assert.doesNotMatch(gs, /PoliSocioLAB Mail Relay/);
});

test('valida correos exclusivos @go.ugr.es para acceso autenticado', () => {
  assert.equal(isValidGoUgrEmail('estudiante@go.ugr.es'), true);
  assert.equal(isValidGoUgrEmail('VCALERO@GO.UGR.ES'), true);
  assert.equal(isValidGoUgrEmail('docente@ugr.es'), false);
  assert.equal(isValidGoUgrEmail('persona@correo.ugr.es'), false);
  assert.equal(isValidGoUgrEmail('externo@gmail.com'), false);
  assert.equal(isValidGoUgrEmail('falso@sub.go.ugr.es'), false);
});

test('filtra de forma segura la URL de avatar de Google y prioriza identity_data', () => {
  assert.equal(
    getSafeGoogleAvatarUrl({
      user_metadata: { avatar_url: 'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c' },
    }),
    'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c'
  );
  assert.equal(
    getSafeGoogleAvatarUrl({
      identities: [
        {
          provider: 'google',
          identity_data: {
            full_name: 'Nombre Real Google',
            picture: 'https://lh3.googleusercontent.com/a/RealPic',
          },
        },
      ],
      user_metadata: {
        full_name: 'Nombre Editado',
        avatar_url: 'https://lh3.googleusercontent.com/a/FakePic',
      },
    }),
    'https://lh3.googleusercontent.com/a/RealPic'
  );
  assert.equal(
    getGoogleIdentityDisplayName({
      identities: [{ provider: 'google', identity_data: { full_name: 'Nombre Real Google' } }],
      user_metadata: { full_name: 'Nombre Editado' },
    }),
    'Nombre Real Google'
  );
  assert.equal(
    getSafeGoogleAvatarUrl({
      user_metadata: { picture: 'https://www.google.com/redirect?url=https://evil.example' },
    }),
    ''
  );
  assert.equal(
    getSafeGoogleAvatarUrl({
      user_metadata: { picture: 'https://evil.example.com/pic.png' },
    }),
    ''
  );
  assert.equal(
    getSafeGoogleAvatarUrl({
      user_metadata: { avatar_url: 'javascript:alert(1)' },
    }),
    ''
  );
});

test('login directo con Google (OIDC id_token): URL, state y nonce', async () => {
  const {
    buildGoogleAuthUrl,
    takeGoogleCallback,
    getGoogleRedirectUri,
    sha256Hex,
    GOOGLE_OIDC_STORAGE_KEY,
  } = await import('../web/google-auth.js');

  const memoryStorage = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    };
  };

  assert.equal(
    getGoogleRedirectUri({ origin: 'https://polisociolab.github.io', pathname: '/reservas/' }),
    'https://polisociolab.github.io/reservas/index.html'
  );
  assert.equal(
    getGoogleRedirectUri({ origin: 'https://polisociolab.github.io', pathname: '/reservas/admin.html' }),
    'https://polisociolab.github.io/reservas/admin.html'
  );

  const storage = memoryStorage();
  const now = 1_800_000_000_000;
  const url = new URL(
    await buildGoogleAuthUrl({
      clientId: 'cliente.apps.googleusercontent.com',
      redirectUri: 'https://polisociolab.github.io/reservas/index.html',
      hostedDomain: 'go.ugr.es',
      storage,
      now,
    })
  );
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('response_type'), 'id_token');
  assert.equal(url.searchParams.get('hd'), 'go.ugr.es');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  const saved = JSON.parse(storage.getItem(GOOGLE_OIDC_STORAGE_KEY));
  assert.equal(url.searchParams.get('state'), saved.state);
  // Supabase compara SHA-256(hex) del nonce en claro con el nonce del id_token.
  assert.equal(url.searchParams.get('nonce'), await sha256Hex(saved.nonce));
  assert.notEqual(url.searchParams.get('nonce'), saved.nonce);

  const fakeLoc = (hash) => ({ hash, pathname: '/reservas/index.html', search: '?vista=mis-reservas' });
  let replaced = '';
  const hist = { state: null, replaceState: (_s, _t, u) => { replaced = u; } };

  assert.equal(takeGoogleCallback({ loc: fakeLoc(''), hist, storage, now }), null);
  assert.equal(takeGoogleCallback({ loc: fakeLoc('#mainContent'), hist, storage, now }), null);
  assert.ok(storage.getItem(GOOGLE_OIDC_STORAGE_KEY), 'No debe consumir el estado si no es una vuelta de Google');

  const ok = takeGoogleCallback({
    loc: fakeLoc(`#state=${saved.state}&id_token=abc.def.ghi`),
    hist,
    storage,
    now: now + 5000,
  });
  assert.deepEqual(ok, { idToken: 'abc.def.ghi', nonce: saved.nonce });
  assert.equal(replaced, '/reservas/index.html?vista=mis-reservas');
  assert.equal(storage.getItem(GOOGLE_OIDC_STORAGE_KEY), null, 'El estado es de un solo uso');

  // Repetición del mismo fragmento: rechazada.
  assert.deepEqual(
    takeGoogleCallback({ loc: fakeLoc(`#state=${saved.state}&id_token=abc`), hist, storage, now }),
    { error: 'invalid_state' }
  );

  storage.setItem(GOOGLE_OIDC_STORAGE_KEY, JSON.stringify({ state: 's1', nonce: 'n1', createdAt: now }));
  assert.deepEqual(
    takeGoogleCallback({ loc: fakeLoc('#state=otro&id_token=abc'), hist, storage, now }),
    { error: 'invalid_state' }
  );
  storage.setItem(GOOGLE_OIDC_STORAGE_KEY, JSON.stringify({ state: 's1', nonce: 'n1', createdAt: now }));
  assert.deepEqual(
    takeGoogleCallback({ loc: fakeLoc('#state=s1&id_token=abc'), hist, storage, now: now + 60 * 60 * 1000 }),
    { error: 'invalid_state' }
  );
  storage.setItem(GOOGLE_OIDC_STORAGE_KEY, JSON.stringify({ state: 's1', nonce: 'n1', createdAt: now }));
  assert.deepEqual(
    takeGoogleCallback({ loc: fakeLoc('#state=s1&error=access_denied'), hist, storage, now }),
    { error: 'access_denied' }
  );
});

test('app y admin consumen la vuelta de Google antes de crear el cliente Supabase', () => {
  for (const file of ['web/app.js', 'web/admin.js']) {
    const js = fs.readFileSync(path.join(root, file), 'utf8');
    const takeIdx = js.indexOf('takeGoogleCallback()');
    const clientIdx = js.indexOf('createClient(CONFIG.SUPABASE_URL');
    assert.ok(takeIdx > 0 && clientIdx > 0 && takeIdx < clientIdx, `${file}: orden incorrecto`);
    assert.match(js, /signInWithIdToken\(\{\s*provider: 'google'/);
    assert.match(js, /signInWithOAuth\(/, `${file}: debe conservar el flujo clásico como respaldo`);
  }
});

test('diferencia franjas libres, reservadas, bloqueadas, mixtas y respaldo sin desglose', () => {
  assert.deepEqual(
    classifySlotOccupancy({ available: ['RADIO'], booked_count: 0, blocked_count: 0 }, 1),
    { total: 1, freeCount: 1, bookedCount: 0, blockedCount: 0, unknownOccupied: 0, state: 'AVAILABLE' }
  );
  assert.equal(
    classifySlotOccupancy({ available: [], booked_count: 1, blocked_count: 0 }, 1).state,
    'RESERVADO'
  );
  assert.equal(
    classifySlotOccupancy({ available: [], booked_count: 0, blocked_count: 1 }, 1).state,
    'BLOQUEADO'
  );
  assert.equal(
    classifySlotOccupancy({ available: [] }, 1).state,
    'COMPLETO'
  );

  const partial = classifySlotOccupancy(
    { available: ['C01', 'C02'], booked_count: 5, blocked_count: 3 },
    10
  );
  assert.equal(partial.state, 'AVAILABLE');
  assert.equal(formatSlotOccupancyDetail(partial), '5 reservadas, 3 bloqueadas');

  const mixedFull = classifySlotOccupancy({ available: [], booked_count: 6, blocked_count: 4 }, 10);
  assert.equal(mixedFull.state, 'MIXTO');
  assert.equal(formatSlotOccupancyDetail(mixedFull), '6 reservadas, 4 bloqueadas');
  assert.equal(formatSlotOccupancyDetail({ bookedCount: 1, blockedCount: 1 }), '1 reservada, 1 bloqueada');

  const sqlBlocked = fs.readFileSync(
    path.join(root, 'supabase/migrations/011_slot_blocked_status.sql'),
    'utf8'
  );
  assert.match(sqlBlocked, /'booked_count'/);
  assert.match(sqlBlocked, /'blocked_count'/);
  assert.match(sqlBlocked, /revoke all on function public\.get_public_availability\(date\) from public, anon/i);
  assert.doesNotMatch(sqlBlocked, /bl\.reason/);
});

test('el selector mensual genera rejillas laborables (L–V) en español y sin innerHTML', async () => {
  const { buildMonthGrid, formatMonthTitleEs, shiftYearMonth, WEEKDAY_SHORT_ES } = await import(
    '../web/calendar-picker.js'
  );
  assert.deepEqual(WEEKDAY_SHORT_ES, ['Lun', 'Mar', 'Mié', 'Jue', 'Vie']);
  assert.equal(formatMonthTitleEs(2026, 12), 'Diciembre 2026');
  assert.deepEqual(shiftYearMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftYearMonth(2026, 1, -1), { year: 2025, month: 12 });

  // Diciembre 2026: martes 1 dic -> lunes 30 nov hasta viernes 1 ene (5 semanas × 5 días = 25)
  const grid = buildMonthGrid(2026, 12);
  assert.equal(grid.length, 25);
  assert.deepEqual(grid[0], { iso: '2026-11-30', day: 30, inMonth: false, isWeekend: false });
  assert.deepEqual(grid[1], { iso: '2026-12-01', day: 1, inMonth: true, isWeekend: false });
  assert.equal(grid[4].iso, '2026-12-04'); // Viernes
  assert.equal(grid[5].iso, '2026-12-07'); // Salta sábado 5 y domingo 6 directamente al lunes 7
  assert.ok(grid.every((c) => !isWeekendIso(c.iso) && c.isWeekend === false));

  // Noviembre 2026 empieza en domingo 1 -> empieza en lunes 2 sin fila vacía de octubre
  const novGrid = buildMonthGrid(2026, 11);
  assert.equal(novGrid[0].iso, '2026-11-02');
  assert.equal(novGrid.length % 5, 0);
  assert.ok(novGrid.every((c) => !isWeekendIso(c.iso)));

  // Auxiliares de días laborables (salto de sábado y domingo)
  assert.equal(isWeekendIso('2026-12-19'), true);
  assert.equal(isWeekendIso('2026-12-20'), true);
  assert.equal(isWeekendIso('2026-12-21'), false);
  assert.equal(normalizeToWeekday('2026-12-19', 1), '2026-12-21');
  assert.equal(normalizeToWeekday('2026-12-20', 1), '2026-12-21');
  assert.equal(normalizeToWeekday('2026-12-19', -1), '2026-12-18');
  assert.equal(addWeekdays('2026-12-18', 1), '2026-12-21');
  assert.equal(addWeekdays('2026-12-21', -1), '2026-12-18');

  const pickerJs = fs.readFileSync(path.join(root, 'web/calendar-picker.js'), 'utf8');
  assert.doesNotMatch(pickerJs, /\.innerHTML\s*=/);
  assert.doesNotMatch(pickerJs, /\.style\./);
});

test('reserva multi-plaza calcula horas consecutivas, formatea etiquetas y valida migración 012', () => {
  const room = 'CUALITATIVO2';
  const slots = [
    { room, start: '09:00', end: '10:00', available: ['C01', 'C02', 'C03', 'C04', 'C05'] },
    { room, start: '10:00', end: '11:00', available: ['C01', 'C02', 'C03'] },
    { room, start: '11:00', end: '12:00', available: ['C01', 'C02', 'C03', 'C04', 'C05'] },
  ];

  // Con 4 plazas solo cabe 1 hora (en 10:00 solo hay 3 libres); con 3 plazas caben 3 horas seguidas.
  assert.deepEqual(
    computeConsecutiveHours(slots, room, '09:00', room, 6, 4).map((o) => o.hours),
    [1]
  );
  assert.deepEqual(
    computeConsecutiveHours(slots, room, '09:00', room, 6, 3).map((o) => o.hours),
    [1, 2, 3]
  );

  assert.equal(
    formatBookingResourceLabel({ resource_id: 'C01', seat_ids: ['C01', 'C02', 'C03', 'C04'] }),
    'Laboratorio cualitativo 2 (4 plazas)'
  );
  assert.equal(
    formatBookingResourceLabel({ resource_id: 'C01', seat_count: 5 }),
    'Laboratorio cualitativo 2 (5 plazas)'
  );
  assert.equal(
    formatBookingResourceLabel({ resource_id: TEACHING_ROOM_ID, seat_count: 10 }),
    'Laboratorio cualitativo 2 (sala completa para docencia)'
  );

  const sqlMulti = fs.readFileSync(
    path.join(root, 'supabase/migrations/012_cualitativo2_multi_seat_bookings.sql'),
    'utf8'
  );
  assert.match(sqlMulti, /p_seat_count integer default 1/i);
  assert.match(sqlMulti, /can_request_teaching_room\(\)/);
  assert.match(sqlMulti, /bookings_multi_seats_valid/);
  assert.match(sqlMulti, /trg_bookings_check_cualitativo2_seats/);
});

test('migración 013 y Edge Function sync-holidays bloquean festivos de España, Andalucía y Granada', () => {
  const sqlHolidays = fs.readFileSync(
    path.join(root, 'supabase/migrations/013_holidays.sql'),
    'utf8'
  );
  assert.match(sqlHolidays, /create table if not exists public\.holidays/i);
  assert.match(sqlHolidays, /get_active_holiday/);
  assert.match(sqlHolidays, /Corpus Christi \(Granada\)/);
  assert.match(sqlHolidays, /Día de la Toma de Granada/);
  assert.match(sqlHolidays, /'holiday_name'/);
  assert.match(sqlHolidays, /'holidays'/);

  const fnSync = fs.readFileSync(
    path.join(root, 'supabase/functions/sync-holidays/index.ts'),
    'utf8'
  );
  assert.match(fnSync, /hasOAuthAmr/);
  assert.match(fnSync, /staff_users/);
  assert.match(fnSync, /date\.nager\.at/);
  assert.match(fnSync, /openholidaysapi\.org/);
  assert.match(fnSync, /computeEasterSunday/);
  assert.doesNotMatch(fnSync, /'Access-Control-Allow-Origin': '\*'/);

  const sqlChristmas = fs.readFileSync(
    path.join(root, 'supabase/migrations/014_christmas_closure.sql'),
    'utf8'
  );
  assert.match(sqlChristmas, /is_default_christmas_closure/);
  assert.match(sqlChristmas, /Vacaciones de Navidad/);

  const sqlEaster = fs.readFileSync(
    path.join(root, 'supabase/migrations/033_easter_closure.sql'),
    'utf8'
  );
  assert.match(sqlEaster, /function public\.easter_sunday/);
  assert.match(sqlEaster, /default_easter_closure_name\(p_date\)/);
  assert.match(sqlEaster, /is_default_christmas_closure\(p_date\)/);
  assert.match(sqlEaster, /'2027-03-22', 'Vacaciones de Semana Santa'/);
  assert.match(sqlEaster, /'2027-03-29', 'Lunes de Pascua \(vacaciones UGR\)'/);
  assert.match(sqlEaster, /'2027-03-19', 'Día de la Facultad'/);
  assert.match(fnSync, /offset = -6; offset <= -2/);
  assert.match(fnSync, /addDaysIso\(easter, 1\)/);

  const sqlSummer = fs.readFileSync(
    path.join(root, 'supabase/migrations/034_summer_closure.sql'),
    'utf8'
  );
  assert.match(sqlSummer, /is_default_summer_closure/);
  assert.match(sqlSummer, /extract\(month from p_date\) = 8/);
  assert.match(sqlSummer, /default_easter_closure_name\(p_date\)/);
  assert.match(sqlSummer, /is_default_christmas_closure\(p_date\)/);
  assert.match(fnSync, /`\$\{year\}-08-\$\{pad2\(day\)\}`/);
  assert.match(fnSync, /'Cierre de verano'/);
});

test('la regla de Semana Santa UGR reproduce los calendarios oficiales 2025-26 y 2026-27', () => {
  const fnSync = fs.readFileSync(
    path.join(root, 'supabase/functions/sync-holidays/index.ts'),
    'utf8'
  );
  const body = fnSync.match(/function computeEasterSunday\(year: number\): string \{([\s\S]*?)\n\}/)[1];
  const pad2 = (n) => String(n).padStart(2, '0');
  const computeEasterSunday = new Function('year', 'pad2', body.replaceAll(': number', ''));
  const shift = (iso, delta) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  };
  const range = (year) => {
    const easter = computeEasterSunday(year, pad2);
    return [shift(easter, -6), shift(easter, 1)];
  };
  assert.deepEqual(range(2026), ['2026-03-30', '2026-04-06']);
  assert.deepEqual(range(2027), ['2027-03-22', '2027-03-29']);
});

test('el detalle estacional de diciembre solo se activa en diciembre y cumple CSP', async () => {
  const { isDecemberInMadrid } = await import('../web/december-egg.js');
  assert.equal(isDecemberInMadrid(new Date('2026-12-02T10:00:00Z')), true);
  assert.equal(isDecemberInMadrid(new Date('2026-11-30T10:00:00Z')), false);
  assert.equal(isDecemberInMadrid(new Date('2027-01-01T10:00:00Z')), false);

  const eggJs = fs.readFileSync(path.join(root, 'web/december-egg.js'), 'utf8');
  assert.doesNotMatch(eggJs, /\.innerHTML\s*=/);
  assert.doesNotMatch(eggJs, /\.style\./);
});

test('plantillas de correo siguen el sistema visual Plano de Aulario y prefijos permitidos', () => {
  const tpl = fs.readFileSync(
    path.join(root, 'supabase/functions/_shared/email-templates.ts'),
    'utf8'
  );
  const notifyBooking = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-booking/index.ts'),
    'utf8'
  );
  const notifyNewRequest = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-new-request/index.ts'),
    'utf8'
  );

  assert.match(notifyBooking, /from '\.\.\/_shared\/email-templates\.ts'/);
  assert.match(notifyNewRequest, /from '\.\.\/_shared\/email-templates\.ts'/);
  // Cabecera clara alineada con la web y paleta de DESIGN.md
  assert.match(tpl, /#B84408/);
  assert.match(tpl, /#F4F5F7/);
  assert.match(tpl, /#EAECEF/);
  assert.match(tpl, /background-color:#FFFFFF;border-bottom:1px solid #D4D8E0/);
  assert.match(tpl, /logo-facultad-color\.png/);
  assert.match(
    tpl,
    /Recuerda que debes pasar por conserjería para registrar la entrada y salida del laboratorio\./
  );
  // Aviso obligatorio de uso autónomo y videotutoriales oficiales solo para confirmaciones de Radio
  assert.match(tpl, /El uso del laboratorio de radio es autónomo/);
  assert.match(tpl, /es obligatorio ver los videotutoriales de uso/);
  assert.match(tpl, /https:\/\/www\.youtube\.com\/watch\?v=10j30A0BUe8/);
  assert.match(tpl, /https:\/\/polisocio\.ugr\.es\/investigacion\/polisociolab\/tallerradio/);
  assert.doesNotMatch(tpl, /utm_source=/i);
  assert.doesNotMatch(tpl, /Adjuntamos el archivo de calendario/);
  assert.doesNotMatch(tpl, /Tu turno en PoliSocioLAB está confirmado/);
  // Sin barras laterales de acento ni paleta genérica Tailwind
  assert.doesNotMatch(tpl, /border-left\s*:/i);
  assert.doesNotMatch(tpl, /#f37020|#f8fafc|#0f172a/i);
  // Prefijos exactos aceptados por Code.gs
  for (const prefix of [
    'Reserva aprobada: ',
    'Solicitud rechazada: ',
    'Reserva cancelada: ',
    'Nueva solicitud de reserva: ',
    '¿Qué tal tu experiencia en PoliSocioLAB? ',
    'Recordatorio de reserva: ',
  ]) {
    assert.ok(tpl.includes(prefix), `Falta prefijo de asunto permitido: ${prefix}`);
  }

  // Copia a dirección alternativa UGR (estudiantes @correo.ugr.es sin prefijo e., personal @ugr.es)
  assert.match(tpl, /export function getAlternativeUgrEmail/);
  assert.match(notifyBooking, /getAlternativeUgrEmail\(booking\.requester_email\)/);
  assert.match(notifyNewRequest, /getAlternativeUgrEmail\(requesterEmail\)/);
  const processPending = fs.readFileSync(
    path.join(root, 'supabase/functions/process-pending-bookings/index.ts'),
    'utf8'
  );
  // Los 3 correos a usuarios en process-pending-bookings (caducidad, encuesta y recordatorio) envían copia institucional
  const altEmailCalls = processPending.match(/getAlternativeUgrEmail\(/g) || [];
  assert.equal(altEmailCalls.length, 3);
  const feedbackBlock = processPending.split('buildPostVisitFeedbackEmail')[1]?.split('buildBookingReminderEmail')[0] || '';
  assert.match(feedbackBlock, /\bccEmail,/);
  const gs = fs.readFileSync(path.join(root, 'supabase/mail-relay/Code.gs'), 'utf8');
  assert.match(gs, /if \(cc && !isValidUgrEmail_\(cc\)\)/);
  assert.match(gs, /if \(cc && cc !== to\) options\.cc = cc;/);
  assert.match(gs, /function sanitizeUgrReplyTo_/);
});

test('detecta desajustes entre motivo y laboratorio sin falsos positivos en usos mixtos', () => {
  // Software de análisis en Radio o Cualitativo 1 -> sugiere Cualitativo 2
  const nvivoInRadio = detectSpaceMismatch('RADIO', 'Usar Nvivo para analizar entrevistas del TFG');
  assert.equal(nvivoInRadio?.suggestedRoom, 'CUALITATIVO2');
  assert.equal(nvivoInRadio?.matchedLabel, 'NVivo');
  assert.match(nvivoInRadio?.reason || '', /Laboratorio cualitativo 2/);

  const davinciInQual1 = detectSpaceMismatch('CUALITATIVO1', 'Edición con DaVinci Resolve');
  assert.equal(davinciInQual1?.suggestedRoom, 'CUALITATIVO2');

  const atlasInRadio = detectSpaceMismatch('RADIO', 'Codificación con ATLAS.ti');
  assert.equal(atlasInRadio?.suggestedRoom, 'CUALITATIVO2');

  // SPSS, Stata y CATI sugieren Laboratorio cuantitativo
  const spssInRadio = detectSpaceMismatch('RADIO', 'Práctica con SPSS');
  assert.equal(spssInRadio?.suggestedRoom, 'CUANTITATIVO');
  assert.equal(spssInRadio?.matchedLabel, 'SPSS');
  assert.match(spssInRadio?.reason || '', /Laboratorio cuantitativo/);

  const stataInQual2 = detectSpaceMismatch('CUALITATIVO2', 'Regresión con Stata para el TFG');
  assert.equal(stataInQual2?.suggestedRoom, 'CUANTITATIVO');

  const catiInQual1 = detectSpaceMismatch('CUALITATIVO1', 'Encuestas telefónicas CATI');
  assert.equal(catiInQual1?.suggestedRoom, 'CUANTITATIVO');

  // Podcast o croma en Cualitativo 2 -> sugiere Radio
  const podcastInQual2 = detectSpaceMismatch('CUALITATIVO2', 'Grabación de podcast para asignatura');
  assert.equal(podcastInQual2?.suggestedRoom, 'RADIO');

  const chromaInQual1 = detectSpaceMismatch('CUALITATIVO1', 'Vídeo con croma');
  assert.equal(chromaInQual1?.suggestedRoom, 'RADIO');

  // Grupo de discusión en Radio -> sugiere Cualitativo 1
  const focusInRadio = detectSpaceMismatch('RADIO', 'Grupo de discusión para TFG');
  assert.equal(focusInRadio?.suggestedRoom, 'CUALITATIVO1');

  // Sin aviso cuando el espacio ya corresponde o cuando el motivo combina un uso propio de la sala actual
  assert.equal(detectSpaceMismatch('CUALITATIVO2', 'Análisis con NVivo y ATLAS.ti'), null);
  assert.equal(detectSpaceMismatch('CUANTITATIVO', 'Análisis con SPSS y Stata'), null);
  assert.equal(detectSpaceMismatch('RADIO', 'Grabar un podcast comentando resultados de NVivo'), null);
  assert.equal(detectSpaceMismatch('CUALITATIVO2', 'Transcribir entrevistas del grupo de discusión en NVivo'), null);
  assert.equal(detectSpaceMismatch('RADIO', 'Edición de audio de la práctica'), null);
  assert.equal(detectSpaceMismatch('RADIO', 'TFG'), null);
});

test('utilidades del panel de gestión: conflictos, urgencia relativa y exportación CSV segura', () => {
  assert.equal(getBookingRoomKey({ resource_id: 'RADIO' }), 'RADIO');
  assert.equal(getBookingRoomKey({ resource_id: 'C04' }), 'CUALITATIVO2');
  assert.equal(getBookingRoomKey({ resource_id: TEACHING_ROOM_ID }), 'CUALITATIVO2');

  // Conflicto en sala exclusiva (Radio)
  const radioTarget = {
    id: 'p1',
    resource_id: 'RADIO',
    booking_date: '2026-12-14',
    start_time: '10:00:00',
    end_time: '12:00:00',
    status: 'PENDIENTE',
  };
  const radioOverlap = findBookingOverlaps(radioTarget, {
    approved: [
      { id: 'a1', resource_id: 'RADIO', booking_date: '2026-12-14', start_time: '11:00:00', end_time: '12:00:00', status: 'APROBADA' },
    ],
    pending: [
      radioTarget,
      { id: 'p2', resource_id: 'RADIO', booking_date: '2026-12-14', start_time: '09:00:00', end_time: '11:00:00', status: 'PENDIENTE' },
    ],
  });
  assert.equal(radioOverlap.hasApprovedConflict, true);
  assert.equal(radioOverlap.hasPendingConflict, true);

  // Capacidad compartida en Cualitativo 2 (7 aprobadas + 4 solicitadas > 10 = conflicto)
  const qual2Target = {
    id: 'q1',
    resource_id: 'C01',
    seat_ids: ['C01', 'C02', 'C03', 'C04'],
    booking_date: '2026-12-14',
    start_time: '10:00:00',
    end_time: '11:00:00',
    status: 'PENDIENTE',
  };
  const qual2Overlap = findBookingOverlaps(qual2Target, {
    approved: [
      { id: 'qa1', resource_id: 'C05', seat_count: 7, booking_date: '2026-12-14', start_time: '10:00:00', end_time: '11:00:00', status: 'APROBADA' },
    ],
  });
  assert.equal(qual2Overlap.hasApprovedConflict, true);
  assert.equal(qual2Overlap.approvedSeatsUsed, 7);

  // Urgencia relativa
  assert.equal(classifyRelativeDate('2026-12-13', '2026-12-14').kind, 'past');
  assert.equal(classifyRelativeDate('2026-12-14', '2026-12-14').label, 'Hoy');
  assert.equal(classifyRelativeDate('2026-12-15', '2026-12-14').label, 'Mañana');
  assert.equal(classifyRelativeDate('2026-12-17', '2026-12-14').label, 'En 3 días');

  // CSV con BOM UTF-8, separador ; y protección contra inyección de fórmulas
  const csv = buildBookingsCsv([
    {
      booking_date: '2026-12-14',
      start_time: '08:00:00',
      end_time: '09:00:00',
      resource_id: 'RADIO',
      status: 'APROBADA',
      reviewed_by: 'vcalero@go.ugr.es',
      mail_status: 'ENVIADO',
      requester_name: 'Ana Pérez',
      requester_email: 'ana@go.ugr.es',
      purpose: '=HYPERLINK("http://evil")',
      review_note: 'Todo correcto; traer USB',
    },
  ], { 'vcalero@go.ugr.es': 'Virginia Calero' });
  assert.ok(csv.startsWith('\uFEFFFecha;Inicio;Fin;Laboratorio;Estado;Resuelta por;'));
  assert.match(csv, /Virginia Calero/);
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil""\)"/);
  assert.match(csv, /"Todo correcto; traer USB"/);

  // Atribución de revisión y comprobación de turno futuro
  assert.match(
    formatReviewerAttribution(
      { status: 'RECHAZADA', reviewed_by: 'vcalero@go.ugr.es', reviewed_at: '2026-12-13T18:15:00Z' },
      { 'vcalero@go.ugr.es': 'Virginia Calero' }
    ),
    /^Rechazada por Virginia Calero el /
  );
  assert.equal(
    formatReviewerAttribution({ status: 'APROBADA', reviewed_by: 'godoy@go.ugr.es' }, {}),
    'Aprobada por godoy@go.ugr.es'
  );
  assert.equal(
    isBookingUpcoming({ booking_date: '2026-12-14', start_time: '14:00:00' }, new Date('2026-12-13T19:00:00Z')),
    true
  );
  assert.equal(
    isBookingUpcoming({ booking_date: '2026-12-13', start_time: '14:00:00' }, new Date('2026-12-13T19:00:00Z')),
    false
  );
});

test('Laboratorio cuantitativo soporta aforo de 10 plazas, docencia y migración 016', () => {
  assert.ok(fs.existsSync(path.join(root, 'web/assets/space-cuantitativo.webp')));
  assert.equal(getBookingRoomKey({ resource_id: 'Q03' }), 'CUANTITATIVO');
  assert.equal(getBookingRoomKey({ resource_id: CUANTITATIVO_TEACHING_ROOM_ID }), 'CUANTITATIVO');
  assert.equal(
    formatBookingResourceLabel({ resource_id: 'Q01', seat_ids: ['Q01', 'Q02', 'Q03'] }),
    'Laboratorio cuantitativo (3 plazas)'
  );
  assert.equal(
    formatBookingResourceLabel({ resource_id: CUANTITATIVO_TEACHING_ROOM_ID }),
    'Laboratorio cuantitativo (sala completa para docencia)'
  );

  const slots = [
    { room: 'CUANTITATIVO', start: '09:00', end: '10:00', available: ['Q01', 'Q02', 'Q03'], whole_room_available: false },
    { room: 'CUANTITATIVO', start: '10:00', end: '11:00', available: ['Q01', 'Q02'], whole_room_available: false },
  ];
  assert.deepEqual(
    computeConsecutiveHours(slots, 'CUANTITATIVO', '09:00', 'CUANTITATIVO', 6, 2).map((o) => o.hours),
    [1, 2]
  );
  assert.deepEqual(
    computeConsecutiveHours(slots, 'CUANTITATIVO', '09:00', 'CUANTITATIVO', 6, 3).map((o) => o.hours),
    [1]
  );

  const sqlCuant = fs.readFileSync(
    path.join(root, 'supabase/migrations/016_laboratorio_cuantitativo.sql'),
    'utf8'
  );
  assert.match(sqlCuant, /'CUANTITATIVO_DOCENCIA'/);
  assert.match(sqlCuant, /bookings_no_cuantitativo_teaching_overlap/);
  assert.match(sqlCuant, /create_room_seat_block/);
  assert.match(sqlCuant, /'Q01'/);
  assert.match(sqlCuant, /'Q10'/);

  const sqlReopen = fs.readFileSync(
    path.join(root, 'supabase/migrations/017_staff_reopen_and_reassign_booking.sql'),
    'utf8'
  );
  assert.match(sqlReopen, /staff_reassign_or_approve_booking/);
  assert.match(sqlReopen, /p_allow_reopen/);
  assert.match(sqlReopen, /length\(v_clean_note\) < 5/);
  assert.match(sqlReopen, /revoke all on function public\.staff_reassign_or_approve_booking/i);
});

test('motor del calendario: empaquetado de solapes, agrupación de bloqueos y estado en vivo', async () => {
  const {
    computeOverlapColumns,
    normalizeCalendarEvents,
    computeRoomNowStatus,
    buildMonthMatrix,
    getViewDateRange,
  } = await import('../web/calendar-layout.js');

  const events = normalizeCalendarEvents(
    [
      {
        id: 'b1',
        resource_id: 'RADIO',
        booking_date: '2026-12-14',
        start_time: '09:00:00',
        end_time: '11:00:00',
        status: 'APROBADA',
        requester_name: 'Elena Morales',
        requester_email: 'melenamorales@go.ugr.es',
        purpose: 'Grabación de podcast',
      },
      {
        id: 'b2',
        resource_id: 'C01',
        seat_count: 1,
        booking_date: '2026-12-14',
        start_time: '10:00:00',
        end_time: '12:00:00',
        status: 'APROBADA',
        requester_name: 'Ana Ruiz',
        requester_email: 'e.anaruiz@go.ugr.es',
        purpose: 'Codificación NVivo',
      },
      {
        id: 'b3',
        resource_id: 'C02',
        seat_count: 2,
        booking_date: '2026-12-14',
        start_time: '11:00:00',
        end_time: '13:00:00',
        status: 'APROBADA',
        requester_name: 'Carlos Vega',
        requester_email: 'e.carlosvega@go.ugr.es',
        purpose: 'Transcripción de entrevistas',
      },
      {
        id: 'b4',
        resource_id: 'Q01',
        seat_count: 1,
        booking_date: '2026-12-14',
        start_time: '14:00:00',
        end_time: '16:00:00',
        status: 'PENDIENTE',
        requester_name: 'Lucía Eloise',
        requester_email: 'e.lueloise@go.ugr.es',
        purpose: 'Análisis SPSS',
      },
    ],
    [
      {
        id: 'bl1',
        target: 'Q01',
        block_date: '2026-12-14',
        start_time: '08:00:00',
        end_time: '10:00:00',
        reason: 'Actualización SPSS',
      },
      {
        id: 'bl2',
        target: 'Q02',
        block_date: '2026-12-14',
        start_time: '08:00:00',
        end_time: '10:00:00',
        reason: 'Actualización SPSS',
      },
      {
        id: 'bl3',
        target: 'Q03',
        block_date: '2026-12-14',
        start_time: '08:00:00',
        end_time: '10:00:00',
        reason: 'Actualización SPSS',
      },
    ]
  );

  // Los 3 puestos bloqueados idénticos se consolidan en una sola tarjeta de 3 plazas bloqueadas
  const blockEvents = events.filter((e) => e.kind === 'block');
  assert.equal(blockEvents.length, 1);
  assert.equal(blockEvents[0].room, 'CUANTITATIVO');
  assert.equal(blockEvents[0].seatTag, '3 plazas bloqueadas');
  assert.deepEqual(blockEvents[0].assignedSeatIds, ['Q01', 'Q02', 'Q03']);

  // Dos reservas solapadas en Cualitativo 2 (10-12 y 11-13) se reparten en 2 columnas sin taparse
  const c2Events = events.filter((e) => e.room === 'CUALITATIVO2');
  const packed = computeOverlapColumns(c2Events);
  assert.equal(packed.length, 2);
  assert.equal(packed[0].colCount, 2);
  assert.equal(packed[1].colCount, 2);
  assert.notEqual(packed[0].col, packed[1].col);

  // Estado «Ahora en salas» a las 10:30 del lunes 14/12/2026
  const statuses = computeRoomNowStatus(events, null, '2026-12-14', 10 * 60 + 30);
  const radioNow = statuses.find((s) => s.room.key === 'RADIO');
  const c1Now = statuses.find((s) => s.room.key === 'CUALITATIVO1');
  const c2Now = statuses.find((s) => s.room.key === 'CUALITATIVO2');
  assert.equal(radioNow.state, 'occupied');
  assert.match(radioNow.summary, /Elena Morales/);
  assert.equal(c1Now.state, 'free');
  assert.equal(c2Now.state, 'occupied');
  assert.match(c2Now.nextText, /11:00/);

  // Rejilla mensual laborable (L–V) empieza en lunes y excluye sábados y domingos
  const decCells = buildMonthMatrix(2026, 11);
  assert.equal(decCells[0].isoDate, '2026-11-30');
  assert.equal(decCells.length % 5, 0);
  assert.ok(decCells.every((c) => !isWeekendIso(c.isoDate)));
  assert.equal(getViewDateRange('week', '2026-12-16').visibleFrom, '2026-12-14');
  assert.equal(getViewDateRange('week', '2026-12-16').visibleTo, '2026-12-18');
});

test('calendario de conserjería cumple CSP, invisibilidad en portal público y aislamiento de solo lectura', () => {
  const calHtml = fs.readFileSync(path.join(root, 'web/calendario.html'), 'utf8');
  const calJs = fs.readFileSync(path.join(root, 'web/calendario.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const sqlConcierge = fs.readFileSync(
    path.join(root, 'supabase/migrations/018_concierge_calendar.sql'),
    'utf8'
  );
  const fnConcierge = fs.readFileSync(
    path.join(root, 'supabase/functions/concierge-calendar/index.ts'),
    'utf8'
  );

  // CSP, sin inline style, sin innerHTML, sin role="dialog" redundante y noindex
  assert.match(calHtml, /http-equiv="Content-Security-Policy"/);
  assert.match(calHtml, /name="robots"\s+content="noindex, nofollow"/);
  assert.doesNotMatch(calHtml, /\sstyle="/);
  assert.doesNotMatch(calHtml, /fonts\.googleapis\.com/);
  assert.doesNotMatch(calHtml.replace(/<!--[\s\S]*?-->/g, ''), /role="dialog"|aria-modal/);
  assert.doesNotMatch(calJs, /\.innerHTML\s*=/);
  assert.doesNotMatch(calJs, /window\.prompt|window\.confirm/);
  assert.match(calJs, /from '\.\/vendor\/supabase-js\.mjs'/);

  // Invisibilidad total del acceso de conserjería en el portal público (index.html)
  assert.doesNotMatch(indexHtml, /calendario\.html/i);
  assert.doesNotMatch(indexHtml, /conserjer/i);

  // En admin.html el enlace solo vive dentro de #topbarStaffActions (oculto antes del login Google)
  const topbarBlock = adminHtml.split('id="topbarStaffActions"')[1].split('</header>')[0];
  assert.match(topbarBlock, /href="calendario\.html"/);
  const loginBlock = adminHtml.split('id="loginSection"')[1].split('</section>')[0];
  assert.doesNotMatch(loginBlock, /calendario\.html|conserjer/i);

  // Endurecimiento SQL y Edge Function
  assert.match(sqlConcierge, /gen_salt\('bf', 12\)/);
  assert.match(sqlConcierge, /revoke all on table public\.concierge_accounts from public, anon, authenticated/i);
  assert.match(sqlConcierge, /revoke all on function public\.get_concierge_calendar_range/i);
  assert.match(sqlConcierge, /b\.status = 'APROBADA'/);
  assert.doesNotMatch(sqlConcierge, /'RECHAZADA'|'CANCELADA'/);
  assert.match(fnConcierge, /timingSafeEqual/);
  assert.match(fnConcierge, /CONCIERGE_TOKEN_SECRET/);
  assert.doesNotMatch(fnConcierge, /'Access-Control-Allow-Origin': '\*'/);
});

test('El calendario respeta seat_ids en reservas y bloqueos parciales', async () => {
  const { normalizeCalendarEvents } = await import('../web/calendar-layout.js');
  const slot = {start_time:'10:00:00', end_time:'12:00:00', seat_ids:['Q01','Q02']};
  const events = normalizeCalendarEvents(
    [{ ...slot, id:1, booking_date:'2026-12-14', resource_id:'Q01' }],
    [{ ...slot, id:2, block_date:'2026-12-15', target:'CUANTITATIVO' }]
  );
  assert.equal(events.length, 2);
  for (const event of events) {
    assert.equal(event.isWholeRoom, false);
    assert.equal(event.seatCount, 2);
    assert.deepEqual(event.assignedSeatIds, slot.seat_ids);
  }
});

test('Las acciones de una reserva expiran al comenzar el turno en Madrid', () => {
  for (const [date, utcHour] of [['2026-12-14', '09'], ['2026-06-15', '08']]) {
    const booking = { booking_date: date, start_time: '10:00:00', end_time: '12:00:00' };
    const start = Date.parse(`${date}T${utcHour}:00:00Z`);
    for (const delta of [-86400000, -1, 0, 3600000, 86400000]) {
      assert.equal(isBookingUpcoming(booking, new Date(start + delta)), delta < 0);
    }
  }
});

test('Exige al menos 1 hora de antelación en Madrid (incluyendo fronteras y cambio de hora) y migración 020', () => {
  // Invierno (CET +01): turno 10:00 Madrid = 09:00 UTC -> límite exacto 08:00 UTC (09:00 Madrid)
  assert.equal(meetsBookingLeadTime('2026-12-14', '10:00', new Date('2026-12-14T08:00:00.000Z')), true);
  assert.equal(meetsBookingLeadTime('2026-12-14', '10:00', new Date('2026-12-14T08:00:00.001Z')), false);
  assert.equal(meetsBookingLeadTime('2026-12-14', '10:00', new Date('2026-12-14T08:00:01.000Z')), false);
  assert.equal(meetsBookingLeadTime('2026-12-14', '11:00', new Date('2026-12-14T08:32:00.000Z')), true);

  // Verano (CEST +02): turno 10:00 Madrid = 08:00 UTC -> límite exacto 07:00 UTC (09:00 Madrid)
  assert.equal(meetsBookingLeadTime('2026-06-15', '10:00', new Date('2026-06-15T07:00:00.000Z')), true);
  assert.equal(meetsBookingLeadTime('2026-06-15', '10:00', new Date('2026-06-15T07:00:01.000Z')), false);

  // Cruce de medianoche y cambio de hora (primavera 2026-03-29: 02:00 -> 03:00)
  assert.equal(meetsBookingLeadTime('2026-12-14', '08:00', new Date('2026-12-13T22:30:00.000Z')), true);
  assert.equal(meetsBookingLeadTime('2026-03-29', '03:00', new Date('2026-03-29T00:30:00.000Z')), false);
  assert.equal(meetsBookingLeadTime('2026-03-29', '04:00', new Date('2026-03-29T00:30:00.000Z')), true);

  // Migración 020 actualiza tanto get_public_availability como submit_booking_request
  const sql020 = fs.readFileSync(path.join(root, 'supabase/migrations/020_min_booking_lead_time.sql'), 'utf8');
  assert.match(sql020, /create or replace function public\.get_public_availability/i);
  assert.match(sql020, /create or replace function public\.submit_booking_request/i);
  assert.match(sql020, /interval '1 hour'/i);
  assert.match(sql020, /al menos 1 hora de antelación/);
  assert.match(sql020, /revoke all on function public\.get_public_availability\(date\) from public, anon/i);
  assert.match(sql020, /revoke all on function public\.submit_booking_request\(/i);
});

test('caducidad automática, aviso contextual en fechas próximas, ficha copiable y migración 021', () => {
  // Lunes -> hoy y martes muestran aviso; miércoles ya no muestra aviso
  assert.equal(classifyShortNoticeBooking('2026-12-14', '2026-12-14')?.kind, 'today');
  assert.equal(classifyShortNoticeBooking('2026-12-15', '2026-12-14')?.kind, 'soon');
  assert.equal(classifyShortNoticeBooking('2026-12-16', '2026-12-14'), null);
  assert.equal(classifyShortNoticeBooking('2026-12-13', '2026-12-14'), null);

  // Viernes -> hoy y lunes muestran aviso; martes ya no
  assert.equal(classifyShortNoticeBooking('2026-12-18', '2026-12-18')?.kind, 'today');
  assert.equal(classifyShortNoticeBooking('2026-12-21', '2026-12-18')?.kind, 'soon');
  assert.equal(classifyShortNoticeBooking('2026-12-22', '2026-12-18'), null);

  // Sábado -> lunes muestra aviso; martes ya no
  assert.equal(classifyShortNoticeBooking('2026-12-21', '2026-12-19')?.kind, 'soon');
  assert.equal(classifyShortNoticeBooking('2026-12-22', '2026-12-19'), null);

  // Hora de caducidad (30 min antes del inicio)
  assert.equal(formatPendingExpiryTime('10:00:00'), '09:30');
  assert.equal(formatPendingExpiryTime('08:00'), '07:30');
  assert.equal(formatPendingExpiryTime('00:15'), '');
  assert.equal(formatPendingExpiryTime('invalida'), '');

  // Atribución de caducidad automática
  const autoAttr = formatReviewerAttribution({
    status: 'CADUCADA',
    reviewed_by: 'sistema',
    reviewed_at: '2026-12-14T08:30:00Z',
  });
  assert.match(autoAttr, /^Caducada automáticamente el 14\/12, 09:30$/);

  // Migración 021 y Edge Functions
  const sql021 = fs.readFileSync(
    path.join(root, 'supabase/migrations/021_pending_expiration_and_digest.sql'),
    'utf8'
  );
  assert.match(sql021, /'CADUCADA'/);
  assert.match(sql021, /create or replace function public\.expire_unconfirmed_bookings/i);
  assert.match(sql021, /create table if not exists public\.staff_digest_log/i);
  assert.match(sql021, /create or replace function public\.get_pending_bookings_for_digest/i);
  assert.match(
    sql021,
    /revoke all on function public\.expire_unconfirmed_bookings\(integer\) from public, anon, authenticated/i
  );
  assert.match(
    sql021,
    /grant execute on function public\.expire_unconfirmed_bookings\(integer\) to service_role/i
  );

  const fnProcess = fs.readFileSync(
    path.join(root, 'supabase/functions/process-pending-bookings/index.ts'),
    'utf8'
  );
  assert.match(fnProcess, /timingSafeEqual/);
  assert.match(fnProcess, /CRON_SECRET/);
  assert.match(fnProcess, /STAFF_DIGEST_SCHEDULE/);
  assert.match(fnProcess, /expire_unconfirmed_bookings/);

  const notifyBooking = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-booking/index.ts'),
    'utf8'
  );
  assert.match(notifyBooking, /'CADUCADA'/);

  // Plantillas de correo para CADUCADA y resumen usan prefijos permitidos por Code.gs
  const tpl = fs.readFileSync(
    path.join(root, 'supabase/functions/_shared/email-templates.ts'),
    'utf8'
  );
  assert.match(tpl, /CADUCADA:\s*\{[\s\S]*?subject:\s*`Reserva cancelada: /);
  assert.match(tpl, /export function buildStaffDigestEmail/);
  assert.match(tpl, /Nueva solicitud de reserva: /);

  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(adminJs, /function createNameCopyButton/);
  assert.match(adminJs, /createNameCopyButton\(booking\.requester_name\)/);
  assert.match(adminJs, /createRequesterChip\(b\)/);
  assert.match(adminJs, /openCancelDialog\(b,\s*\{\s*mode:\s*'reject'/);

  // Privacidad: nunca exponer plazos internos ni horarios laborales confidenciales en archivos públicos
  for (const rel of [
    'web/index.html',
    'web/app.js',
    'web/shared.js',
    'web/admin.html',
    'web/admin.js',
    'supabase/migrations/021_pending_expiration_and_digest.sql',
    'supabase/functions/process-pending-bookings/index.ts',
    'supabase/functions/_shared/email-templates.ts',
  ]) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(content, /5 días hábiles/i, `${rel} no debe mencionar plazos internos`);
    assert.doesNotMatch(content, /08:00\s*[–-]\s*15:00/, `${rel} no debe exponer horarios laborales privados`);
  }
});

test('encuesta orgánica post-uso: migración 022, plantilla UCIP, prefijo en Code.gs y límites de cuota', () => {
  const sql022 = fs.readFileSync(
    path.join(root, 'supabase/migrations/022_post_visit_feedback.sql'),
    'utf8'
  );
  assert.match(sql022, /create table if not exists public\.feedback_config/i);
  assert.match(sql022, /create table if not exists public\.feedback_email_log/i);
  assert.match(sql022, /create or replace function public\.get_bookings_due_for_feedback/i);
  assert.match(sql022, /enabled_since/);
  assert.match(sql022, /cooldown_days integer not null default 30/);
  assert.match(
    sql022,
    /revoke all on function public\.get_bookings_due_for_feedback\(integer\) from public, anon, authenticated/i
  );

  const gs = fs.readFileSync(path.join(root, 'supabase/mail-relay/Code.gs'), 'utf8');
  assert.match(gs, /'¿Qué tal tu experiencia en PoliSocioLAB\? '/);

  const tpl = fs.readFileSync(
    path.join(root, 'supabase/functions/_shared/email-templates.ts'),
    'utf8'
  );
  assert.match(tpl, /export function buildPostVisitFeedbackEmail/);
  assert.match(tpl, /pantalla_uuid=159c1576-0b6b-11ee-8533-005056af5026/);
  assert.match(tpl, /encuesta-caritas\.png/);
  assert.match(tpl, /vcalero@ugr\.es/);
  assert.match(tpl, /godoy@go\.ugr\.es/);

  const fnProcess = fs.readFileSync(
    path.join(root, 'supabase/functions/process-pending-bookings/index.ts'),
    'utf8'
  );
  assert.match(fnProcess, /get_bookings_due_for_feedback/);
  assert.match(fnProcess, /fetchMailRelayRemainingQuota/);
  assert.match(fnProcess, /FEEDBACK_MIN_QUOTA_HEADROOM/);
});

test('avatares de solicitantes en gestión: saneamiento estricto y migración 023 exclusiva de personal', () => {
  assert.equal(
    sanitizeGoogleAvatarUrl('https://lh3.googleusercontent.com/a/ACg8ocK=s96-c'),
    'https://lh3.googleusercontent.com/a/ACg8ocK=s96-c'
  );
  assert.equal(sanitizeGoogleAvatarUrl('http://lh3.googleusercontent.com/a/insecure'), '');
  assert.equal(sanitizeGoogleAvatarUrl('https://googleusercontent.com.evil.example/a.png'), '');
  assert.equal(sanitizeGoogleAvatarUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeGoogleAvatarUrl(''), '');

  const sql023 = fs.readFileSync(
    path.join(root, 'supabase/migrations/023_staff_requester_avatars.sql'),
    'utf8'
  );
  assert.match(sql023, /create or replace function public\.get_requester_avatars\(\)/i);
  assert.match(sql023, /if not public\.is_staff\(\)/i);
  assert.match(sql023, /googleusercontent/i);
  assert.match(sql023, /revoke all on function public\.get_requester_avatars\(\) from public, anon/i);

  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(adminJs, /supabase\.rpc\('get_requester_avatars'\)/);
  assert.match(adminJs, /sanitizeGoogleAvatarUrl/);
  assert.match(adminJs, /img\.referrerPolicy = 'no-referrer'/);
});

test('Code.gs sincroniza reservas con la hoja de espacios respetando formato de Virginia y privacidad', async () => {
  const vm = await import('node:vm');
  const gs = fs.readFileSync(path.join(root, 'supabase/mail-relay/Code.gs'), 'utf8');
  const ctx = {};
  vm.runInNewContext(gs, ctx);

  // Curso académico (septiembre inicia nuevo curso)
  assert.equal(ctx.getAcademicYearCode_('2026-12-14'), '2627');
  assert.equal(ctx.getAcademicYearCode_('2027-02-10'), '2627');
  assert.equal(ctx.getAcademicYearCode_('2027-09-01'), '2728');

  // Nomenclatura y colores exactos por laboratorio
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('RADIO', [])), { label: 'Lab.Radio', fontColor: '#38761D' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('CUALITATIVO1', [])), { label: 'Lab. Cualitativo, 1', fontColor: '#0000FF' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('C03', [])), { label: 'Lab. Cualitativo 2, puesto 3', fontColor: '#0000FF' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('C01', ['C01', 'C02'])), { label: 'Lab. Cualitativo 2, puesto 1 y 2', fontColor: '#0000FF' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('C02', ['C02', 'C03', 'C04', 'C05'])), { label: 'Lab. Cualitativo 2, puesto 2-5', fontColor: '#0000FF' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('CUALITATIVO2_DOCENCIA', [])), { label: 'Lab. Cualitativo 2 (sala completa)', fontColor: '#0000FF' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('Q04', [])), { label: 'Lab. Cuantitativo, puesto 4', fontColor: '#CC0000' });
  assert.deepEqual(plain(ctx.formatSpaceForSheet_('CUANTITATIVO_DOCENCIA', [])), { label: 'Lab. Cuantitativo (sala completa)', fontColor: '#CC0000' });

  // Categoría corta (col H) y detalle (col I)
  assert.deepEqual(plain(ctx.extractUsageSummary_('Análisis con SPSS para comportamiento')), {
    category: 'SPSS',
    detail: 'Análisis con SPSS para comportamiento',
  });
  assert.deepEqual(plain(ctx.extractUsageSummary_('NVivo')), { category: 'NVivo', detail: '' });
  assert.deepEqual(plain(ctx.extractUsageSummary_('Trabajo con Atlas.ti y NVivo del TFG')), {
    category: 'Atlas.ti - NVivo',
    detail: 'Trabajo con Atlas.ti y NVivo del TFG',
  });
  assert.deepEqual(plain(ctx.extractUsageSummary_('Grabación de podcast para asignatura de radio')), {
    category: 'Grabación de podcast',
    detail: 'Grabación de podcast para asignatura de radio',
  });

  // Protección contra inyección de fórmulas
  assert.equal(ctx.sanitizeSheetText_('=IMPORTXML("http://evil")'), '\'=IMPORTXML("http://evil")');
  assert.equal(ctx.sanitizeSheetText_('+SUM(A1:A2)'), '\'+SUM(A1:A2)');

  // Reply-To múltiple restringido a UGR (máx. 2 direcciones sin duplicados)
  assert.equal(
    ctx.sanitizeUgrReplyTo_('e.paula@go.ugr.es, paula@correo.ugr.es'),
    'e.paula@go.ugr.es, paula@correo.ugr.es'
  );
  assert.equal(
    ctx.sanitizeUgrReplyTo_('godoy@go.ugr.es, externo@gmail.com, godoy@ugr.es, tercero@ugr.es'),
    'godoy@go.ugr.es, godoy@ugr.es'
  );
  assert.equal(ctx.sanitizeUgrReplyTo_('vcalero@ugr.es, vcalero@ugr.es'), 'vcalero@ugr.es');

  // DeveloperMetadata ROW devuelve loc.getSheet() === null; debe resolverse vía loc.getRow().getSheet()
  ctx.SpreadsheetApp = { DeveloperMetadataLocationType: { ROW: 'ROW' } };
  const fakeSheet = { getName: () => 'Res.espacios 2627' };
  const fakeSs = {
    createDeveloperMetadataFinder: () => ({
      withKey() { return this; },
      withValue() { return this; },
      withLocationType() { return this; },
      find: () => [
        {
          getLocation: () => ({
            getSheet: () => null,
            getRow: () => ({ getSheet: () => fakeSheet, getRow: () => 218 }),
          }),
        },
      ],
    }),
  };
  const found = ctx.findBookingMetadataLocation_(fakeSs, '00000000-0000-4000-8000-000000000099');
  assert.equal(found.sheet, fakeSheet);
  assert.equal(found.row, 218);

  // Coincidencia flexible de pestañas de curso académico ("Res.espacios 26/27", "Res. espacios  24/25", "Res.espacios 2627")
  const s2627 = { getName: () => 'Res.espacios 26/27' };
  const s2425 = { getName: () => 'Res. espacios  24/25' };
  const ssTabs = { getSheets: () => [s2627, s2425] };
  assert.equal(ctx.findAcademicYearSheet_(ssTabs, '2627', false), s2627);
  assert.equal(ctx.findAcademicYearSheet_(ssTabs, '2425', false), s2425);
  assert.equal(ctx.findAcademicYearSheet_(ssTabs, '2728', false), null);

  // Privacidad: el ID de la hoja vive solo en Script Properties, nunca en el repositorio público
  assert.match(gs, /getProperty\('BOOKINGS_SHEET_ID'\)/);
  assert.doesNotMatch(gs, /spreadsheets\/d\//i);
  const notifyBooking = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-booking/index.ts'),
    'utf8'
  );
  assert.match(notifyBooking, /action:\s*'sync_sheet'/);
  assert.doesNotMatch(notifyBooking, /spreadsheets\/d\//i);
});

test('recordatorio orgánico de reservas: migración 024, plantilla, prefijo en Code.gs y límites de cuota', () => {
  const sql024 = fs.readFileSync(
    path.join(root, 'supabase/migrations/024_booking_reminders.sql'),
    'utf8'
  );
  assert.match(sql024, /create table if not exists public\.reminder_config/i);
  assert.match(sql024, /min_lead_hours integer not null default 48/i);
  assert.match(sql024, /create table if not exists public\.reminder_email_log/i);
  assert.match(sql024, /unique \(requester_email, booking_date\)/i);
  assert.match(sql024, /create or replace function public\.get_bookings_due_for_reminder/i);
  assert.match(sql024, /revoke all on function public\.get_bookings_due_for_reminder/i);

  const tpl = fs.readFileSync(
    path.join(root, 'supabase/functions/_shared/email-templates.ts'),
    'utf8'
  );
  assert.match(tpl, /export function buildBookingReminderEmail/);
  assert.match(tpl, /Recordatorio de reserva: /);
  assert.match(tpl, /Si al final no vas a poder acudir, responde a este correo/);

  const gs = fs.readFileSync(path.join(root, 'supabase/mail-relay/Code.gs'), 'utf8');
  assert.match(gs, /'Recordatorio de reserva: '/);

  const fnProcess = fs.readFileSync(
    path.join(root, 'supabase/functions/process-pending-bookings/index.ts'),
    'utf8'
  );
  assert.match(fnProcess, /get_bookings_due_for_reminder/);
  assert.match(fnProcess, /REMINDER_MIN_QUOTA_HEADROOM/);
  assert.match(fnProcess, /REMINDER_START_MINUTE = 18 \* 60/);
  assert.match(fnProcess, /buildBookingReminderEmail/);
});

test('ni la web ni los correos usan el separador de punto medio (·)', () => {
  const files = [
    'web/index.html',
    'web/admin.html',
    'web/calendario.html',
    'web/privacidad.html',
    'web/404.html',
    'web/app.js',
    'web/admin.js',
    'web/calendario.js',
    'web/booking-editor.js',
    'web/shared.js',
    'web/toast.js',
    'web/theme.js',
    'web/styles.css',
    'supabase/functions/_shared/email-templates.ts',
    'supabase/functions/notify-booking/index.ts',
    'supabase/functions/notify-new-request/index.ts',
    'supabase/functions/process-pending-bookings/index.ts',
    'supabase/mail-relay/Code.gs',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(content, /·|&middot;|&#183;/i, `${rel} no debe usar punto medio`);
  }
});

test('edición flexible para personal (migración 025, editor compartido y calendario Google Calendar solo admin)', async () => {
  const editor = await import('../web/booking-editor.js');
  assert.equal(editor.formatMinutesToHm(9 * 60 + 30), '09:30');
  assert.equal(editor.parseHmToMinutes('14:30:00'), 14 * 60 + 30);
  assert.equal(editor.snapMinutes30(10 * 60 + 18), 10 * 60 + 30);
  assert.equal(editor.snapMinutes30(7 * 60, 8 * 60, 21 * 60), 8 * 60);
  assert.equal(editor.formatDurationSpanish('09:30', '11:00'), '1 h 30 min');
  assert.equal(editor.formatDurationSpanish('16:00', '18:00'), '2 h');

  // isBookingNotEnded permite editar reservas en curso y futuras, pero no ya finalizadas
  const midShift = new Date('2026-12-15T10:30:00Z'); // 11:30 Madrid
  assert.equal(
    editor.isBookingNotEnded({ booking_date: '2026-12-15', end_time: '12:00:00' }, midShift),
    true
  );
  assert.equal(
    editor.isBookingNotEnded({ booking_date: '2026-12-15', end_time: '11:30:00' }, midShift),
    false
  );
  assert.equal(
    editor.isBookingNotEnded({ booking_date: '2026-12-16', end_time: '09:00:00' }, midShift),
    true
  );

  // Nota sugerida adaptada al cambio y sin punto medio
  const note = editor.buildSuggestedBookingNote({
    original: { resource_id: 'RADIO', booking_date: '2026-12-15', start_time: '10:00:00', end_time: '12:00:00' },
    next: { room: 'CUANTITATIVO', seatCount: 3, date: '2026-12-16', startTime: '09:30', endTime: '11:30' },
  });
  assert.match(note, /Laboratorio cuantitativo/);
  assert.match(note, /3 plazas/);
  assert.match(note, /09:30–11:30/);
  assert.doesNotMatch(note, /·/);

  // Mensaje de feedback cubre envío de correo, edición silenciosa y sincronización con la hoja
  const silentOk = editor.formatBookingMutationFeedback({
    actionLabel: 'Reserva movida',
    resourceLabel: 'Laboratorio de radio',
    notifyEmail: false,
    notifyRes: { ok: true, skippedEmail: true, sheetSync: { ok: true, action: 'moved' } },
  });
  assert.equal(silentOk.kind, 'ok');
  assert.match(silentOk.message, /sin enviar correo/i);
  assert.match(silentOk.message, /hoja de espacios actualizada/i);

  // Migración 025: solo personal autorizado, bloqueos anti-deadlock y preservación de puestos
  const sql025 = fs.readFileSync(
    path.join(root, 'supabase/migrations/025_staff_flexible_booking_management.sql'),
    'utf8'
  );
  assert.match(sql025, /create or replace function public\.staff_update_booking/i);
  assert.match(sql025, /create or replace function public\.staff_create_booking/i);
  assert.match(sql025, /if not public\.is_staff\(\) then/i);
  assert.match(sql025, /revoke all on function public\.staff_update_booking[\s\S]*?from public, anon/i);
  assert.match(sql025, /revoke all on function public\.staff_create_booking[\s\S]*?from public, anon/i);
  assert.match(sql025, /r\.id = any\(v_prev_seats\)/i);

  // Edge Function notify-booking soporta syncOnly y reservas manuales sin correo UGR
  const notifyBooking = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-booking/index.ts'),
    'utf8'
  );
  assert.match(notifyBooking, /const syncOnly = body\?\.syncOnly === true;/);
  assert.match(notifyBooking, /const effectiveSyncOnly = syncOnly \|\| !canEmailUgr;/);
  assert.match(notifyBooking, /if \(effectiveSyncOnly\) \{/);

  const sql026 = fs.readFileSync(
    path.join(root, 'supabase/migrations/026_staff_optional_requester_email.sql'),
    'utf8'
  );
  assert.match(sql026, /create or replace function public\.is_valid_optional_email/i);
  assert.match(sql026, /and public\.is_valid_ugr_email\(b\.requester_email\)/i);

  // Aislamiento de conserjería: controles de edición/creación ocultos por defecto y protegidos por isStaffMode()
  const calHtml = fs.readFileSync(path.join(root, 'web/calendario.html'), 'utf8');
  const calJs = fs.readFileSync(path.join(root, 'web/calendario.js'), 'utf8');
  const editorJs = fs.readFileSync(path.join(root, 'web/booking-editor.js'), 'utf8');
  assert.match(calHtml, /id="calNewBookingBtn"[^>]*hidden/);
  assert.match(calHtml, /id="detailEditBookingBtn"[^>]*hidden/);
  assert.match(calHtml, /id="detailApproveBookingBtn"[^>]*hidden/);
  assert.match(calHtml, /id="detailCancelBookingBtn"[^>]*hidden/);
  assert.match(calJs, /function isStaffMode\(\)/);
  assert.match(calJs, /document\.body\.classList\.toggle\('is-staff-calendar', isStaff\)/);
  assert.doesNotMatch(editorJs, /\.innerHTML\s*=/);
  assert.doesNotMatch(editorJs, /window\.prompt|window\.confirm/);
});

test('pantalla posterior al envío de solicitud: estado pendiente claro, sin verde engañoso ni duplicación', async () => {
  const { getAlternativeUgrEmail } = await import('../web/shared.js');
  assert.equal(getAlternativeUgrEmail('e.ana@go.ugr.es'), 'ana@correo.ugr.es');
  assert.equal(getAlternativeUgrEmail('godoy@go.ugr.es'), 'godoy@ugr.es');
  assert.equal(getAlternativeUgrEmail('E.Carlos_1@go.ugr.es'), 'carlos_1@correo.ugr.es');
  assert.equal(getAlternativeUgrEmail('externo@gmail.com'), '');

  const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

  // Estructura de recibo dentro del diálogo nativo con badge Pendiente en ámbar
  assert.match(indexHtml, /id="requestTitleState"[^>]*data-state="PENDIENTE"/);
  assert.match(indexHtml, /id="requestComposer"/);
  assert.match(indexHtml, /id="requestReceipt"[^>]*hidden/);
  assert.match(indexHtml, /Tu reserva aún no está confirmada/);
  assert.match(indexHtml, /id="receiptDoneBtn"/);
  assert.match(indexHtml, /id="receiptMyBookingsBtn"/);

  // El envío muestra el recibo en el propio modal y no dispara un banner verde ('ok') engañoso
  assert.match(appJs, /function showRequestReceipt\(/);
  assert.match(appJs, /function resetRequestDialogMode\(/);
  assert.match(appJs, /showRequestReceipt\(\{/);
  assert.doesNotMatch(appJs, /Pendiente de confirmación: espera el correo en[\s\S]{0,80}'ok'/);
  assert.doesNotMatch(appJs, /\.innerHTML\s*=/);

  // El aviso de estado pendiente usa borde completo en ámbar (sin franja lateral tipo AI slop)
  const receiptBoxCss = stylesCss.split('.receipt-status-box {')[1]?.split('}')[0] || '';
  assert.match(receiptBoxCss, /border:\s*1px solid var\(--warn-line\)/);
  assert.match(receiptBoxCss, /background:\s*var\(--warn-bg\)/);
  assert.doesNotMatch(receiptBoxCss, /border-left/);
});

test('correos de reservas manuales invitan con sobriedad a usar el portal y conservan intactos los del portal', () => {
  const sql027 = fs.readFileSync(
    path.join(root, 'supabase/migrations/027_manual_booking_origin.sql'),
    'utf8'
  );
  assert.match(sql027, /add column if not exists created_by_staff boolean not null default false/i);
  assert.match(sql027, /create or replace function public\.staff_create_booking/i);
  assert.match(sql027, /created_by_staff\s*boolean/i);
  assert.match(sql027, /revoke all on function public\.get_bookings_due_for_reminder/i);

  const notifyBooking = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-booking/index.ts'),
    'utf8'
  );
  assert.match(notifyBooking, /created_by_staff/);

  const processPending = fs.readFileSync(
    path.join(root, 'supabase/functions/process-pending-bookings/index.ts'),
    'utf8'
  );
  assert.match(processPending, /created_by_staff:\s*row\.created_by_staff === true/);

  const tpl = fs.readFileSync(
    path.join(root, 'supabase/functions/_shared/email-templates.ts'),
    'utf8'
  );
  assert.match(tpl, /function buildManualPortalHintBlock\(/);
  assert.match(tpl, /Para próximas ocasiones, puedes utilizar la plataforma/);
  assert.match(tpl, /https:\/\/polisociolab\.github\.io\/reservas/);
  assert.match(tpl, /Hemos registrado tu reserva en PoliSocioLAB\./);
  assert.match(tpl, /const isManual = booking\.created_by_staff === true;/);
  assert.match(tpl, /const hasManual = list\.some\(\(b\) => b\.created_by_staff === true\);/);
  assert.match(tpl, /const allManual = list\.length > 0 && list\.every\(\(b\) => b\.created_by_staff === true\);/);
});

test('Mis reservas ofrece enlace mailto a vcalero@ugr.es para solicitar cancelación de turnos próximos', async () => {
  const { buildBookingCancelMailto, CANCEL_CONTACT_EMAIL } = await import('../web/shared.js');
  assert.equal(CANCEL_CONTACT_EMAIL, 'vcalero@ugr.es');

  const href = buildBookingCancelMailto(
    {
      id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
      resource_id: 'RADIO',
      seat_count: 1,
      booking_date: '2026-12-22',
      start_time: '10:00:00',
      end_time: '12:00:00',
      status: 'APROBADA',
    },
    { requesterName: 'Ana Ruiz', requesterEmail: 'e.anaruiz@go.ugr.es' }
  );

  assert.ok(href.startsWith('mailto:vcalero@ugr.es?subject='));
  assert.doesNotMatch(href, /\+/); // Usa %20 y nunca '+' en mailto:
  const decoded = decodeURIComponent(href);
  assert.match(decoded, /Solicitud de cancelación de reserva: Laboratorio de radio \(22\/12\/2026, 10:00–12:00\)/);
  assert.match(decoded, /Estado actual: Aprobada/);
  assert.match(decoded, /Solicitante: Ana Ruiz \(e\.anaruiz@go\.ugr\.es\)/);
  assert.match(decoded, /Referencia: 3fa85f64-5717-4562-b3fc-2c963f66afa6/);
  assert.doesNotMatch(decoded, /·/);

  const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  assert.match(appJs, /buildBookingCancelMailto\(/);
  assert.match(appJs, /\(booking\.status === 'PENDIENTE' \|\| booking\.status === 'APROBADA'\) &&\s*isBookingUpcoming\(booking\)/);
  assert.match(appJs, /Solicitar cancelación/);
});

test('migración 028 permite bloqueos de Laboratorio cuantitativo y puestos Q01..Q10 en blocks_target_valid', () => {
  const sql028 = fs.readFileSync(
    path.join(root, 'supabase/migrations/028_fix_blocks_target_cuantitativo.sql'),
    'utf8'
  );
  assert.match(sql028, /drop constraint if exists blocks_target_valid/i);
  assert.match(sql028, /add constraint blocks_target_valid/i);
  assert.match(sql028, /'CUANTITATIVO'/);
  for (let i = 1; i <= 10; i++) {
    const id = `Q${String(i).padStart(2, '0')}`;
    assert.ok(sql028.includes(`'${id}'`), `Falta ${id} en blocks_target_valid`);
  }
});

test('bloqueos recurrentes: expansión semanal/quincenal/laborables, omisión de festivos y migración 029', async () => {
  const { expandBlockRecurrence, MAX_RECURRING_BLOCK_DATES } = await import('../web/shared.js');

  // Sin repetición
  const single = expandBlockRecurrence({ startDate: '2026-12-18', frequency: 'none' });
  assert.deepEqual(single.dates, ['2026-12-18']);
  assert.equal(single.truncated, false);

  // Semanal (martes y jueves) omitiendo Navidad (24 y 25 dic)
  const weekly = expandBlockRecurrence({
    startDate: '2026-12-15',
    frequency: 'weekly',
    untilDate: '2026-12-31',
    weekdays: [2, 4],
    holidays: { '2026-12-24': 'Vacaciones de Navidad', '2026-12-31': 'Vacaciones de Navidad' },
  });
  assert.deepEqual(weekly.dates, ['2026-12-15', '2026-12-17', '2026-12-22', '2026-12-29']);
  assert.equal(weekly.skippedHolidays.length, 2);

  // Quincenal cada 14 días
  const biweekly = expandBlockRecurrence({
    startDate: '2026-12-18',
    frequency: 'biweekly',
    untilDate: '2027-01-29',
    holidays: { '2027-01-01': 'Año Nuevo' },
  });
  assert.deepEqual(biweekly.dates, ['2026-12-18', '2027-01-15', '2027-01-29']);
  assert.equal(biweekly.skippedHolidays.length, 1);

  // Laborables L-V omitiendo fin de semana y festivo
  const weekdays = expandBlockRecurrence({
    startDate: '2026-12-17',
    frequency: 'weekdays',
    untilDate: '2026-12-22',
    holidays: { '2026-12-18': 'Festivo prueba' },
  });
  assert.deepEqual(weekdays.dates, ['2026-12-17', '2026-12-21', '2026-12-22']);
  assert.equal(weekdays.skippedHolidays.length, 1);

  // Tope máximo de 60 ocurrencias
  const capped = expandBlockRecurrence({
    startDate: '2026-01-05',
    frequency: 'weekdays',
    untilDate: '2026-12-31',
  });
  assert.equal(capped.dates.length, MAX_RECURRING_BLOCK_DATES);
  assert.equal(capped.truncated, true);

  // Rango invertido devuelve vacío
  const inverted = expandBlockRecurrence({
    startDate: '2026-12-22',
    frequency: 'weekly',
    untilDate: '2026-12-18',
  });
  assert.deepEqual(inverted.dates, []);

  // Contrato SQL de migración 029
  const sql029 = fs.readFileSync(
    path.join(root, 'supabase/migrations/029_recurring_blocks.sql'),
    'utf8'
  );
  assert.match(sql029, /add column if not exists series_id uuid/i);
  assert.match(sql029, /create or replace function public\.create_recurring_blocks/i);
  assert.match(sql029, /if not public\.is_staff\(\) then/i);
  assert.match(sql029, /public\.get_active_holiday\(/i);
  assert.match(sql029, /revoke all on function public\.create_recurring_blocks[\s\S]*?from public, anon/i);
  assert.match(sql029, /grant execute on function public\.create_recurring_blocks[\s\S]*?to authenticated/i);

  // Contrato UI en admin.html y admin.js
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(adminHtml, /id="blockRepeat"/);
  assert.match(adminHtml, /id="blockRepeatOptions"/);
  assert.match(adminHtml, /id="blockRepeatUntil"/);
  assert.match(adminHtml, /id="blockWeekdaysGroup"/);
  assert.match(adminHtml, /id="deleteBlockSeriesBtn"/);
  assert.match(adminJs, /create_recurring_blocks/);
  assert.match(adminJs, /expandBlockRecurrence\(/);
  assert.doesNotMatch(adminJs, /\.innerHTML\s*=/);
});

test('edición de bloqueos individuales y por serie: migración 030 y modal en admin', () => {
  const sql030 = fs.readFileSync(
    path.join(root, 'supabase/migrations/030_staff_update_block.sql'),
    'utf8'
  );
  assert.match(sql030, /create or replace function public\.staff_update_block/i);
  assert.match(sql030, /if not public\.is_staff\(\) then/i);
  assert.match(sql030, /other_bl\.id <> v_bl\.id/i);
  assert.match(sql030, /revoke all on function public\.staff_update_block[\s\S]*?from public, anon/i);
  assert.match(sql030, /grant execute on function public\.staff_update_block[\s\S]*?to authenticated/i);

  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(adminHtml, /id="editBlockDialog"/);
  assert.match(adminHtml, /id="editBlockScopeField"/);
  assert.match(adminHtml, /id="editBlockRepeat"/);
  assert.match(adminHtml, /id="editBlockRepeatOptions"/);
  assert.match(adminHtml, /id="editBlockForm"/);
  assert.match(adminJs, /function openEditBlockDialog\(/);
  assert.match(adminJs, /supabase\.rpc\('staff_update_block'/);
  assert.match(adminJs, /p_replace_dates:\s*replaceDates/);

  const sql031 = fs.readFileSync(
    path.join(root, 'supabase/migrations/031_staff_update_block_recurrence.sql'),
    'utf8'
  );
  assert.match(sql031, /p_replace_dates date\[\] default null/i);
  assert.match(sql031, /public\.get_active_holiday\(/i);
  assert.match(sql031, /revoke all on function public\.staff_update_block[\s\S]*?from public, anon/i);
});

test('isBlockActive excluye bloqueos de hoy cuya hora de fin ya ha pasado en Madrid', () => {
  // 2026-12-18 12:23 CET (UTC+1 -> 11:23Z)
  const now = new Date('2026-12-18T11:23:00Z');

  assert.equal(isBlockActive({ block_date: '2026-12-17', end_time: '21:00:00' }, now), false);
  assert.equal(isBlockActive({ block_date: '2026-12-18', end_time: '11:30:00' }, now), false);
  assert.equal(isBlockActive({ block_date: '2026-12-18', end_time: '12:23:00' }, now), false);
  assert.equal(isBlockActive({ block_date: '2026-12-18', end_time: '12:24:00' }, now), true);
  assert.equal(isBlockActive({ block_date: '2026-12-18', end_time: '16:00:00' }, now), true);
  assert.equal(isBlockActive({ block_date: '2026-12-19', end_time: '09:00:00' }, now), true);
  assert.equal(isBlockActive({ block_date: '', end_time: '12:00' }, now), false);
  assert.equal(isBlockActive({ block_date: '2026-12-18', end_time: '' }, now), false);

  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(adminJs, /isBlockActive/);
  assert.match(adminJs, /filter\(\(bl\) => isBlockActive\(bl\)\)/);
});

test('panel de gestión: cola serializada en segundo plano, toasts accesibles y cumplimiento CSP', async () => {
  const { createSerialQueue } = await import('../web/toast.js');
  const events = [];
  const counts = [];
  let runningNow = 0;
  let maxConcurrent = 0;

  const queue = createSerialQueue({
    onCountChange: (n) => counts.push(n),
  });

  const makeTask = (label, { fail = false, delayMs = 15 } = {}) => async () => {
    runningNow += 1;
    maxConcurrent = Math.max(maxConcurrent, runningNow);
    events.push(`start:${label}`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    runningNow -= 1;
    events.push(`end:${label}`);
    if (fail) throw new Error(`boom:${label}`);
    return `ok:${label}`;
  };

  const first = queue.enqueue(makeTask('A'), { onStart: () => events.push('hook:A') });
  const second = queue.enqueue(makeTask('B', { fail: true }), { onStart: () => events.push('hook:B') });
  const third = queue.enqueue(makeTask('C'), { onStart: () => events.push('hook:C') });

  assert.equal(first.queuedBehind, false);
  assert.equal(second.queuedBehind, true);
  assert.equal(third.queuedBehind, true);
  assert.equal(queue.size(), 3);

  const [r1, r2, r3] = await Promise.allSettled([first.promise, second.promise, third.promise]);
  assert.equal(r1.status, 'fulfilled');
  assert.equal(r1.value, 'ok:A');
  assert.equal(r2.status, 'rejected');
  assert.match(r2.reason.message, /boom:B/);
  assert.equal(r3.status, 'fulfilled');
  assert.equal(r3.value, 'ok:C');
  assert.equal(maxConcurrent, 1, 'La cola debe ejecutar las notificaciones estrictamente en serie');
  assert.equal(queue.size(), 0);
  assert.equal(counts[counts.length - 1], 0);
  assert.deepEqual(events, [
    'hook:A',
    'start:A',
    'end:A',
    'hook:B',
    'start:B',
    'end:B',
    'hook:C',
    'start:C',
    'end:C',
  ]);

  // Contrato CSP, accesibilidad y desacoplamiento en admin.html, admin.js, toast.js y booking-editor.js
  const toastJs = fs.readFileSync(path.join(root, 'web/toast.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  const editorJs = fs.readFileSync(path.join(root, 'web/booking-editor.js'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

  assert.doesNotMatch(toastJs, /\.innerHTML\s*=/);
  assert.doesNotMatch(toastJs, /\.style\./);
  assert.doesNotMatch(toastJs, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
  assert.match(toastJs, /ariaNotify/);
  assert.match(toastJs, /showPopover/);

  assert.match(adminHtml, /id="toastStack"[^>]*role="region"[^>]*popover="manual"/s);
  assert.match(adminHtml, /id="toastAnnouncer"[^>]*aria-live="polite"/);
  assert.match(adminJs, /from '\.\/toast\.js'/);
  assert.match(adminJs, /deferNotification:\s*true/);
  assert.match(adminJs, /beforeunload/);
  assert.match(adminJs, /refreshPendingOverlapsInPlace\(/);
  assert.match(editorJs, /deferNotification\s*=\s*false/);

  assert.match(stylesCss, /\.toast-stack:is\(:popover-open, \[data-open="true"\]\)/);
  assert.match(stylesCss, /@starting-style/);
  assert.match(stylesCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(stylesCss, /var\(--accent\)/, 'No deben quedar referencias a var(--accent) sin definir');
  assert.doesNotMatch(
    stylesCss.slice(stylesCss.indexOf('.toast {'), stylesCss.indexOf('.toast-icon {')),
    /border-inline-start:\s*3px/,
    'Las tarjetas toast redondeadas no deben llevar barra lateral decorativa de color'
  );
});

test('mejoras operativas del panel de gestión: conflictos con detalle, traducción de errores, deshacer y atajos', () => {
  // findBookingOverlaps devuelve detalle de reservas conflictivas manteniendo compatibilidad
  const conflict = findBookingOverlaps(
    {
      id: 'p1',
      resource_id: 'RADIO',
      booking_date: '2026-12-18',
      start_time: '16:00:00',
      end_time: '18:00:00',
    },
    {
      approved: [
        {
          id: 'a1',
          status: 'APROBADA',
          resource_id: 'RADIO',
          booking_date: '2026-12-18',
          start_time: '16:00:00',
          end_time: '17:00:00',
          requester_name: 'Carlos Pérez',
        },
      ],
      pending: [
        {
          id: 'p2',
          status: 'PENDIENTE',
          resource_id: 'RADIO',
          booking_date: '2026-12-18',
          start_time: '17:00:00',
          end_time: '19:00:00',
          requester_name: 'Sofía Romero',
        },
      ],
    }
  );
  assert.equal(conflict.hasApprovedConflict, true);
  assert.equal(conflict.hasPendingConflict, true);
  assert.equal(conflict.approvedConflicts.length, 1);
  assert.equal(conflict.approvedConflicts[0].requester_name, 'Carlos Pérez');
  assert.equal(conflict.approvedConflicts[0].start_time, '16:00');
  assert.equal(conflict.pendingConflicts[0].requester_name, 'Sofía Romero');

  // Traducción de errores técnicos a español llano
  assert.match(translateAdminError(new Error('Failed to fetch')), /Sin conexión/i);
  assert.match(translateAdminError(new Error('JWT expired')), /sesión ha caducado/i);
  assert.match(
    translateAdminError(new Error('Edge Function returned a non-2xx status code')),
    /servicio de avisos/i
  );
  assert.equal(
    translateAdminError(new Error('Ya existe una reserva aprobada en esa franja.')),
    'Ya existe una reserva aprobada en esa franja.'
  );

  // Contratos de agilidad y seguridad en admin.html, admin.js, booking-editor.js y system-status.js
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  const editorJs = fs.readFileSync(path.join(root, 'web/booking-editor.js'), 'utf8');
  const systemJs = fs.readFileSync(path.join(root, 'web/system-status.js'), 'utf8');

  assert.match(adminHtml, /id="adminHelpDialog"/);
  assert.doesNotMatch(adminHtml, /id="cancelQuickChips"/);
  assert.match(adminHtml, /id="resendAllFailedBtn"/);
  assert.match(adminHtml, /id="blocksSubBlocksBtn"/);
  assert.match(adminHtml, /id="blockOverlapWarning"/);
  assert.match(adminJs, /function queueApprovalWithUndo\(/);
  assert.match(adminJs, /function moveFocusBeforeRowRemoval\(/);
  assert.match(adminJs, /function updateBlockOverlapWarning\(/);
  assert.match(adminJs, /STALE_TAB_REFRESH_MS/);
  assert.match(adminJs, /scrollIntoView\(\{\s*inline:\s*'nearest'/);
  assert.match(editorJs, /closedby.*closerequest/);
  assert.match(editorJs, /enhanceDateInput\(/);
  assert.match(editorJs, /editorAvailabilityHint/);
  assert.match(systemJs, /createSkeletonRows/);
  assert.match(systemJs, /onOpenMailErrors/);
});

test('filtros avanzados y ordenación inteligente en Agenda e historial y Pendientes', () => {
  const today = '2026-12-18';

  // Normalización y búsqueda multipalabra sin tildes (incluyendo revisor y fecha corta)
  assert.equal(normalizeSearchText('  Grabación Política España  '), 'grabacion politica espana');
  const sampleBooking = {
    id: 'b-search',
    resource_id: 'RADIO',
    booking_date: '2026-12-21',
    start_time: '13:00:00',
    end_time: '15:00:00',
    status: 'APROBADA',
    requester_name: 'Inma López',
    requester_email: 'inmalopezf@correo.ugr.es',
    purpose: 'Grabación de vídeo podcast sobre análisis político',
    review_note: 'Recoger llaves en conserjería',
    reviewed_by: 'vcalero@ugr.es',
  };
  const staff = { 'vcalero@ugr.es': 'Virginia Santofimia Calero' };
  const statuses = { APROBADA: 'Aprobada' };

  assert.equal(matchesHistorySearch(sampleBooking, 'grabacion analisis', { staffDirectory: staff, statusLabels: statuses }), true);
  assert.equal(matchesHistorySearch(sampleBooking, 'radio virginia 21/12', { staffDirectory: staff, statusLabels: statuses }), true);
  assert.equal(matchesHistorySearch(sampleBooking, 'inma lopez llaves', { staffDirectory: staff, statusLabels: statuses }), true);
  assert.equal(matchesHistorySearch(sampleBooking, 'cuantitativo virginia', { staffDirectory: staff, statusLabels: statuses }), false);

  // Periodos (incluyendo 7 días y día concreto prioritario)
  assert.equal(matchesHistoryPeriod('2026-12-18', { period: 'TODAY', todayIso: today }), true);
  assert.equal(matchesHistoryPeriod('2026-12-19', { period: 'TODAY', todayIso: today }), false);
  assert.equal(matchesHistoryPeriod('2026-12-18', { period: 'NEXT_7', todayIso: today }), true);
  assert.equal(matchesHistoryPeriod('2026-12-24', { period: 'NEXT_7', todayIso: today }), true);
  assert.equal(matchesHistoryPeriod('2026-12-25', { period: 'NEXT_7', todayIso: today }), false);
  assert.equal(matchesHistoryPeriod('2026-12-17', { period: 'NEXT_7', todayIso: today }), false);
  assert.equal(matchesHistoryPeriod('2026-12-17', { period: 'PAST', todayIso: today }), true);
  assert.equal(matchesHistoryPeriod('2026-12-18', { period: 'PAST', todayIso: today }), false);
  assert.equal(matchesHistoryPeriod('2026-12-21', { period: 'TODAY', todayIso: today, exactDate: '2026-12-21' }), true);
  assert.equal(matchesHistoryPeriod('2026-12-18', { period: 'TODAY', todayIso: today, exactDate: '2026-12-21' }), false);

  // Ordenación de historial: AGENDA (hoy primero -> futuras ASC -> anteriores DESC)
  const historyRows = [
    { id: 'far', booking_date: '2027-01-20', start_time: '09:00:00', requester_name: 'Claudia', reviewed_at: '2026-12-16T10:10:00Z' },
    { id: 'past-old', booking_date: '2026-12-10', start_time: '11:00:00', requester_name: 'Álvaro', reviewed_at: '2026-12-09T09:00:00Z' },
    { id: 'today-pm', booking_date: '2026-12-18', start_time: '18:00:00', requester_name: 'Diego', reviewed_at: '2026-12-18T08:52:00Z' },
    { id: 'next-mon', booking_date: '2026-12-21', start_time: '13:00:00', requester_name: 'Anna', reviewed_at: '2026-12-15T12:19:00Z' },
    { id: 'past-recent', booking_date: '2026-12-17', start_time: '16:00:00', requester_name: 'Beatriz', reviewed_at: '2026-12-17T11:00:00Z' },
    { id: 'today-am', booking_date: '2026-12-18', start_time: '10:00:00', requester_name: 'Elena', reviewed_at: '2026-12-18T09:15:00Z' },
  ];

  assert.deepEqual(
    sortHistoryBookings(historyRows, 'AGENDA', today).map((r) => r.id),
    ['today-am', 'today-pm', 'next-mon', 'far', 'past-recent', 'past-old']
  );
  assert.deepEqual(
    sortHistoryBookings(historyRows, 'RECENT_REVIEW', today).map((r) => r.id),
    ['today-am', 'today-pm', 'past-recent', 'far', 'next-mon', 'past-old']
  );
  assert.deepEqual(
    sortHistoryBookings(historyRows, 'DATE_ASC', today).map((r) => r.id),
    ['past-old', 'past-recent', 'today-am', 'today-pm', 'next-mon', 'far']
  );
  assert.deepEqual(
    sortHistoryBookings(historyRows, 'DATE_DESC', today).map((r) => r.id),
    ['far', 'next-mon', 'today-pm', 'today-am', 'past-recent', 'past-old']
  );
  assert.deepEqual(
    sortHistoryBookings(historyRows, 'REQUESTER_ASC', today).map((r) => r.id),
    ['past-old', 'next-mon', 'past-recent', 'far', 'today-pm', 'today-am']
  );

  // Ordenación de pendientes (incluyendo conflictos y urgentes primero)
  const approvedRef = [
    { id: 'app-1', status: 'APROBADA', resource_id: 'RADIO', booking_date: '2026-12-22', start_time: '10:00:00', end_time: '12:00:00' },
  ];
  const pendingRows = [
    { id: 'p-normal', status: 'PENDIENTE', resource_id: 'CUALITATIVO1', booking_date: '2026-12-20', start_time: '09:00:00', end_time: '11:00:00', created_at: '2026-12-17T08:00:00Z' },
    { id: 'p-conflict', status: 'PENDIENTE', resource_id: 'RADIO', booking_date: '2026-12-22', start_time: '10:00:00', end_time: '12:00:00', created_at: '2026-12-18T11:00:00Z' },
    { id: 'p-today', status: 'PENDIENTE', resource_id: 'RADIO', booking_date: '2026-12-18', start_time: '17:00:00', end_time: '19:00:00', created_at: '2026-12-18T09:00:00Z' },
    { id: 'p-comp-1', status: 'PENDIENTE', resource_id: 'RADIO', booking_date: '2026-12-23', start_time: '10:00:00', end_time: '12:00:00', created_at: '2026-12-16T08:00:00Z' },
    { id: 'p-comp-2', status: 'PENDIENTE', resource_id: 'RADIO', booking_date: '2026-12-23', start_time: '11:00:00', end_time: '13:00:00', created_at: '2026-12-18T12:00:00Z' },
  ];
  assert.deepEqual(
    sortPendingBookings(pendingRows, 'DATE_ASC', { approved: approvedRef, todayIso: today }).map((r) => r.id),
    ['p-today', 'p-normal', 'p-conflict', 'p-comp-1', 'p-comp-2']
  );
  assert.deepEqual(
    sortPendingBookings(pendingRows, 'CONFLICT_FIRST', { approved: approvedRef, todayIso: today }).map((r) => r.id),
    ['p-conflict', 'p-today', 'p-comp-1', 'p-comp-2', 'p-normal']
  );
  assert.deepEqual(
    sortPendingBookings(pendingRows, 'RECEIVED_DESC').map((r) => r.id),
    ['p-comp-2', 'p-conflict', 'p-today', 'p-normal', 'p-comp-1']
  );
  assert.deepEqual(
    sortPendingBookings(pendingRows, 'RECEIVED_ASC').map((r) => r.id),
    ['p-comp-1', 'p-normal', 'p-today', 'p-conflict', 'p-comp-2']
  );

  // Contratos DOM y JS de filtros/ordenación
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  const pickerJs = fs.readFileSync(path.join(root, 'web/calendar-picker.js'), 'utf8');
  assert.match(adminHtml, /id="historyPeriodFilters"/);
  assert.match(adminHtml, /data-history-period="NEXT_7"/);
  assert.match(adminHtml, /id="historySortFilter"/);
  assert.match(adminHtml, /id="historyDateFilter"/);
  assert.match(adminHtml, /id="historyActiveFilters"/);
  assert.match(adminHtml, /id="pendingSortFilter"/);
  assert.match(adminJs, /sortHistoryBookings\(/);
  assert.match(adminJs, /sortPendingBookings\(/);
  assert.match(adminJs, /matchesHistoryPeriod\(/);
  assert.match(adminJs, /matchesHistorySearch\(/);
  assert.match(adminJs, /allowClear:\s*true/);
  assert.match(pickerJs, /cal-clear-btn/);
});

test('correos UGR institucional/Google por defecto, conmutación y mailto a ambos correos', () => {
  // Estudiante @go.ugr.es -> institucional @correo.ugr.es + Google @go.ugr.es
  const studentFromGo = getUgrEmailPair('E.Clau18112003@go.ugr.es');
  assert.equal(studentFromGo.institutional, 'clau18112003@correo.ugr.es');
  assert.equal(studentFromGo.google, 'e.clau18112003@go.ugr.es');
  assert.equal(studentFromGo.hasPair, true);
  assert.deepEqual(studentFromGo.all, ['clau18112003@correo.ugr.es', 'e.clau18112003@go.ugr.es']);

  // Personal @go.ugr.es -> institucional @ugr.es + Google @go.ugr.es
  const staffFromGo = getUgrEmailPair('godoy@go.ugr.es');
  assert.equal(staffFromGo.institutional, 'godoy@ugr.es');
  assert.equal(staffFromGo.google, 'godoy@go.ugr.es');
  assert.equal(staffFromGo.hasPair, true);
  assert.deepEqual(staffFromGo.all, ['godoy@ugr.es', 'godoy@go.ugr.es']);

  // Inverso desde institucional (reservas manuales)
  const studentFromInst = getUgrEmailPair('annamelnikova@correo.ugr.es');
  assert.equal(studentFromInst.institutional, 'annamelnikova@correo.ugr.es');
  assert.equal(studentFromInst.google, 'e.annamelnikova@go.ugr.es');
  assert.equal(studentFromInst.hasPair, true);

  const staffFromInst = getUgrEmailPair('vcalero@ugr.es');
  assert.equal(staffFromInst.institutional, 'vcalero@ugr.es');
  assert.equal(staffFromInst.google, 'vcalero@go.ugr.es');
  assert.equal(staffFromInst.hasPair, true);

  // Subdominio u otra dirección sin equivalente determinista
  const sub = getUgrEmailPair('tecnico@sub.depto.ugr.es');
  assert.equal(sub.institutional, 'tecnico@sub.depto.ugr.es');
  assert.equal(sub.google, '');
  assert.equal(sub.hasPair, false);
  assert.deepEqual(sub.all, ['tecnico@sub.depto.ugr.es']);
  assert.deepEqual(getUgrEmailPair('').all, []);

  // Preferencia por defecto institucional y opción Google
  assert.equal(resolvePreferredUgrEmail('e.clau18112003@go.ugr.es'), 'clau18112003@correo.ugr.es');
  assert.equal(resolvePreferredUgrEmail('e.clau18112003@go.ugr.es', 'google'), 'e.clau18112003@go.ugr.es');
  assert.equal(resolvePreferredUgrEmail('annamelnikova@correo.ugr.es'), 'annamelnikova@correo.ugr.es');
  assert.equal(resolvePreferredUgrEmail('annamelnikova@correo.ugr.es', 'google'), 'e.annamelnikova@go.ugr.es');

  // Mailto dirigido a ambos correos con asunto contextual
  const mailtoBoth = buildStaffBookingMailto({
    resource_id: 'RADIO',
    booking_date: '2026-12-21',
    start_time: '13:00:00',
    end_time: '15:00:00',
    requester_email: 'e.clau18112003@go.ugr.es',
  });
  assert.ok(mailtoBoth.startsWith('mailto:clau18112003@correo.ugr.es,e.clau18112003@go.ugr.es?subject='));
  assert.match(decodeURIComponent(mailtoBoth), /PoliSocioLAB: Laboratorio de radio \(21\/12\/2026, 13:00–15:00\)/);
  assert.equal(buildStaffBookingMailto({ resource_id: 'RADIO', requester_email: '' }), '');

  // La búsqueda encuentra por cualquiera de los dos correos aunque solo se guarde uno
  const bookingWithGo = {
    resource_id: 'RADIO',
    booking_date: '2026-12-21',
    requester_name: 'Claudia',
    requester_email: 'e.clau18112003@go.ugr.es',
    status: 'APROBADA',
  };
  assert.equal(matchesHistorySearch(bookingWithGo, 'clau18112003@correo.ugr.es'), true);
  assert.equal(matchesHistorySearch(bookingWithGo, 'e.clau18112003@go.ugr.es'), true);

  // CSV respeta el modo institucional por defecto y el modo Google
  const csvInst = buildBookingsCsv([bookingWithGo], {}, { emailMode: 'institutional' });
  const csvGo = buildBookingsCsv([bookingWithGo], {}, { emailMode: 'google' });
  assert.match(csvInst, /clau18112003@correo\.ugr\.es/);
  assert.match(csvGo, /e\.clau18112003@go\.ugr\.es/);

  // Contratos DOM y JS en admin.html y admin.js
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(adminHtml, /data-email-mode="institutional"/);
  assert.match(adminHtml, /data-email-mode="google"/);
  assert.match(adminJs, /getUgrEmailPair\(/);
  assert.match(adminJs, /resolvePreferredUgrEmail\(/);
  assert.match(adminJs, /buildStaffBookingMailto\(/);
  assert.match(adminJs, /function createBookingMailtoLink\(/);
});

test('destacado temporal y respetuoso de solicitudes caducadas recientes y limpieza del contador de historial', () => {
  const today = '2026-12-18';
  assert.equal(RECENT_EXPIRED_WINDOW_DAYS, 7);

  // Ventana temporal exacta de 7 días (inclusive hoy y -7 días; excluye -8 días y otros estados)
  assert.equal(isRecentExpiredBooking({ status: 'CADUCADA', booking_date: '2026-12-18' }, today), true);
  assert.equal(isRecentExpiredBooking({ status: 'CADUCADA', booking_date: '2026-12-11' }, today), true);
  assert.equal(isRecentExpiredBooking({ status: 'CADUCADA', booking_date: '2026-12-10' }, today), false);
  assert.equal(isRecentExpiredBooking({ status: 'CADUCADA', booking_date: '2026-12-19' }, today), false);
  assert.equal(isRecentExpiredBooking({ status: 'APROBADA', booking_date: '2026-12-18' }, today), false);
  assert.equal(isRecentExpiredBooking({ status: 'RECHAZADA', booking_date: '2026-12-18' }, today), false);

  const mixed = [
    { id: 'exp-old', status: 'CADUCADA', booking_date: '2026-12-09', reviewed_at: '2026-12-09T08:30:00Z' },
    { id: 'exp-1', status: 'CADUCADA', booking_date: '2026-12-15', reviewed_at: '2026-12-15T09:30:00Z' },
    { id: 'ok-1', status: 'APROBADA', booking_date: '2026-12-18', reviewed_at: '2026-12-18T11:00:00Z' },
    { id: 'exp-2', status: 'CADUCADA', booking_date: '2026-12-18', reviewed_at: '2026-12-18T10:30:00Z' },
  ];
  assert.deepEqual(
    getRecentExpiredBookings(mixed, today).map((b) => b.id),
    ['exp-2', 'exp-1']
  );

  // Contratos DOM/JS y ausencia de contador ruidoso en Agenda e historial
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.doesNotMatch(adminHtml, /id="historyCount"/);
  assert.match(adminHtml, /id="pendingExpiredNotice"/);
  assert.match(adminHtml, /id="pendingExpiredOpenBtn"/);
  assert.match(adminHtml, /id="pendingExpiredDismissBtn"/);
  assert.match(adminHtml, /id="historyRecentExpiredBtn"/);
  assert.match(adminJs, /getRecentExpiredBookings\(/);
  assert.match(adminJs, /isRecentExpiredBooking\(/);
  assert.match(adminJs, /SEEN_EXPIRED_STORAGE_KEY/);
  assert.match(adminJs, /Caducada reciente/);

  // Regresión: editor de reservas sincroniza el datePicker al abrir y nunca marca fechas pasadas como disponibles
  const editorJs = fs.readFileSync(path.join(root, 'web/booking-editor.js'), 'utf8');
  const syncCalls = editorJs.match(/datePicker\?\.sync\(\)/g) || [];
  assert.ok(syncCalls.length >= 2, 'booking-editor debe sincronizar datePicker en openEdit y openCreate');
  assert.match(editorJs, /Esa fecha ya ha pasado/);
  assert.match(editorJs, /Fin de semana: los laboratorios abren de lunes a viernes/);
  assert.match(editorJs, /ui\.dateInput\.min = todayIso/);
});

test('mejoras transversales UX: ICS, búsqueda por fecha de resolución, sin "turno", migración 032 y calendario', () => {
  // Generación .ics válida con zona Europe/Madrid y escape RFC 5545
  const ics = buildBookingIcs(
    {
      id: 'bk-42',
      resource_id: 'RADIO',
      booking_date: '2026-12-21',
      start_time: '13:00:00',
      end_time: '15:00:00',
      purpose: 'Grabación; entrevista, práctica',
      review_note: 'Recoger llaves en conserjería',
    },
    { location: 'Planta 1, ala B' }
  );
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /TZID:Europe\/Madrid/);
  assert.match(ics, /DTSTART;TZID=Europe\/Madrid:20261221T130000/);
  assert.match(ics, /DTEND;TZID=Europe\/Madrid:20261221T150000/);
  assert.match(ics, /SUMMARY:PoliSocioLAB: Laboratorio de radio/);
  assert.match(ics, /LOCATION:Planta 1\\, ala B\\, Facultad/);
  assert.match(ics, /Grabación\\; entrevista\\, práctica/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.equal(buildBookingIcs({ booking_date: 'bad', start_time: '10:00', end_time: '11:00' }), '');

  // Búsqueda por fecha de resolución (reviewed_at en Madrid)
  const resolvedBooking = {
    resource_id: 'RADIO',
    booking_date: '2026-12-21',
    requester_name: 'Anna Melnikova',
    requester_email: 'annamelnikova@correo.ugr.es',
    reviewed_by: 'vcalero@ugr.es',
    reviewed_at: '2026-12-17T17:25:00Z',
    status: 'APROBADA',
  };
  assert.equal(
    matchesHistorySearch(resolvedBooking, 'virginia 17/12', {
      staffDirectory: { 'vcalero@ugr.es': 'Virginia Santofimia Calero' },
    }),
    true
  );
  assert.equal(matchesHistorySearch(resolvedBooking, '2026-12-17'), true);

  // Prohibición explícita del término «turno» en toda la interfaz web
  for (const name of fs.readdirSync(path.join(root, 'web'))) {
    if (!/\.(html|js)$/.test(name)) continue;
    const content = fs.readFileSync(path.join(root, 'web', name), 'utf8');
    assert.doesNotMatch(content, /\bturnos?\b/i, `web/${name} no debe usar la palabra «turno»`);
  }

  // Migración 032: detalles en Mis reservas y retirada segura de solicitudes pendientes
  const sql032 = fs.readFileSync(
    path.join(root, 'supabase/migrations/032_my_bookings_details_and_withdraw.sql'),
    'utf8'
  );
  assert.match(sql032, /create function public\.get_my_bookings\(\)/i);
  assert.match(sql032, /purpose text,/i);
  assert.match(sql032, /review_note text/i);
  assert.match(sql032, /create or replace function public\.cancel_my_pending_booking\(p_booking_id uuid\)/i);
  assert.match(sql032, /v_booking\.status <> 'PENDIENTE'/i);
  assert.match(sql032, /revoke all on function public\.cancel_my_pending_booking\(uuid\) from public, anon/i);
  assert.match(sql032, /grant execute on function public\.cancel_my_pending_booking\(uuid\) to authenticated/i);

  // Contratos UI en index.html, app.js, calendario.html, calendario.js y admin.js
  const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const calHtml = fs.readFileSync(path.join(root, 'web/calendario.html'), 'utf8');
  const calJs = fs.readFileSync(path.join(root, 'web/calendario.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');

  assert.match(indexHtml, /id="withdrawBookingDialog"/);
  assert.match(indexHtml, /id="receiptAnotherBtn"/);
  assert.match(appJs, /function downloadBookingIcs\(/);
  assert.match(appJs, /cancel_my_pending_booking/);
  assert.match(appJs, /initOfflineBanner\(/);
  assert.match(calHtml, /id="calPrintSheet"/);
  assert.match(calHtml, /id="detailMailtoLink"/);
  assert.match(calJs, /normalizeSearchText\(/);
  assert.match(calJs, /renderPrintSheet\(/);
  assert.match(calJs, /scrollNowLineIntoView\(/);
  assert.match(calJs, /getHolidays:\s*getHolidaysRecord/);
  assert.match(calJs, /initOfflineBanner\(/);
  assert.match(adminJs, /admin-when-link/);
  assert.match(adminJs, /initOfflineBanner\(/);
});

test('recuperación automática si se cierra o abandona la pantalla de acceso de Google', async () => {
  const {
    consumeAbandonedGoogleSignIn,
    createGoogleSignInGuard,
    GOOGLE_OIDC_STORAGE_KEY,
  } = await import('../web/google-auth.js');

  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  const now = 1_765_000_000_000;
  assert.equal(consumeAbandonedGoogleSignIn({ storage, now }), false);

  storage.setItem(GOOGLE_OIDC_STORAGE_KEY, JSON.stringify({ state: 's1', nonce: 'n1', createdAt: now - 5000 }));
  assert.equal(consumeAbandonedGoogleSignIn({ storage, now }), true);
  assert.equal(storage.getItem(GOOGLE_OIDC_STORAGE_KEY), null);
  assert.equal(consumeAbandonedGoogleSignIn({ storage, now }), false);

  // Estado caducado (>15 min) se limpia sin mostrar falso aviso
  storage.setItem(GOOGLE_OIDC_STORAGE_KEY, JSON.stringify({ state: 's2', nonce: 'n2', createdAt: now - 30 * 60_000 }));
  assert.equal(consumeAbandonedGoogleSignIn({ storage, now }), false);
  assert.equal(storage.getItem(GOOGLE_OIDC_STORAGE_KEY), null);

  // Guard restablece botón deshabilitado / aria-busy y emite aviso claro
  let attrs = new Map();
  const fakeBtn = {
    disabled: false,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    removeAttribute: (k) => attrs.delete(k),
  };
  let lastReset = null;
  const guard = createGoogleSignInGuard({
    button: fakeBtn,
    storage,
    timeoutMs: 0,
    onReset: (info) => {
      lastReset = info;
    },
  });
  storage.setItem(GOOGLE_OIDC_STORAGE_KEY, JSON.stringify({ state: 's3', createdAt: now }));
  guard.begin();
  assert.equal(fakeBtn.disabled, true);
  assert.equal(fakeBtn.getAttribute('aria-busy'), 'true');
  assert.equal(guard.reset('pageshow'), true);
  assert.equal(fakeBtn.disabled, false);
  assert.equal(fakeBtn.getAttribute('aria-busy'), null);
  assert.equal(storage.getItem(GOOGLE_OIDC_STORAGE_KEY), null);
  assert.equal(lastReset?.kind, 'info');
  assert.match(lastReset?.message || '', /No se completó el inicio de sesión con Google/);

  // Guard en timeout avisa con kind error
  guard.begin();
  guard.reset('timeout');
  assert.equal(lastReset?.kind, 'error');
  assert.match(lastReset?.message || '', /No se pudo abrir la pantalla de acceso de Google/);

  // app.js y admin.js usan ambos mecanismos
  for (const file of ['web/app.js', 'web/admin.js']) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(src, /createGoogleSignInGuard\(/, `${file} debe proteger el botón de acceso con Google`);
    assert.match(src, /consumeAbandonedGoogleSignIn\(/, `${file} debe detectar accesos abandonados`);
  }
});

test('retiradas de solicitudes pendientes por el solicitante: atribución, aviso 48h y enlace directo ?booking=', () => {
  assert.equal(RECENT_WITHDRAWN_WINDOW_HOURS, 48);

  const now = new Date('2026-12-18T21:30:00Z');
  const recentWithdrawn = {
    id: 'w-recent-1',
    resource_id: 'RADIO',
    booking_date: '2026-12-21',
    start_time: '10:00:00',
    end_time: '12:00:00',
    status: 'CANCELADA',
    requester_name: 'Carlos Mendoza',
    requester_email: 'cmendoza@go.ugr.es',
    reviewed_by: 'cmendoza@go.ugr.es',
    reviewed_at: '2026-12-18T20:15:00Z',
    review_note: WITHDRAWN_BY_REQUESTER_NOTE,
    mail_status: 'NO_APLICA',
    purpose: 'Grabación de podcast académico',
  };
  const oldWithdrawn = {
    ...recentWithdrawn,
    id: 'w-old-1',
    reviewed_at: '2026-12-16T19:00:00Z', // > 48 h antes
  };
  const staffSelfCancel = {
    ...recentWithdrawn,
    id: 'staff-cancel-1',
    requester_name: 'Jesús Martín',
    requester_email: 'godoy@go.ugr.es',
    reviewed_by: 'godoy@go.ugr.es',
    review_note: 'Incidencia técnica sobrevenida en el laboratorio.',
    mail_status: 'ENVIADO',
  };
  const staffCancelOther = {
    ...recentWithdrawn,
    id: 'staff-cancel-2',
    reviewed_by: 'vcalero@ugr.es',
    review_note: 'Cambio de horario coordinado con el solicitante.',
    mail_status: 'ENVIADO',
  };

  assert.equal(isBookingWithdrawnByRequester(recentWithdrawn), true);
  assert.equal(isBookingWithdrawnByRequester(oldWithdrawn), true);
  assert.equal(isBookingWithdrawnByRequester(staffSelfCancel), false);
  assert.equal(isBookingWithdrawnByRequester(staffCancelOther), false);
  assert.equal(isBookingWithdrawnByRequester({ ...recentWithdrawn, status: 'PENDIENTE' }), false);

  const recentList = getRecentWithdrawnBookings(
    [oldWithdrawn, staffSelfCancel, staffCancelOther, recentWithdrawn],
    now
  );
  assert.deepEqual(
    recentList.map((b) => b.id),
    ['w-recent-1']
  );

  // Atribución humana (nunca email crudo del estudiante), CSV y búsqueda
  const attr = formatReviewerAttribution(recentWithdrawn, { 'vcalero@ugr.es': 'Virginia' });
  assert.match(attr, /^Retirada por el solicitante el 18\/12, 21:15$/);
  const csv = buildBookingsCsv([recentWithdrawn], {});
  assert.match(csv, /;Retirada por el solicitante;NO_APLICA;/);
  assert.equal(matchesHistorySearch(recentWithdrawn, 'retirada solicitante'), true);
  assert.equal(matchesHistorySearch(staffCancelOther, 'retirada'), false);

  // Contratos en admin.html, admin.js y notify-new-request/index.ts (y sin envío de correo extra en migración 032)
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  const notifyNewReq = fs.readFileSync(
    path.join(root, 'supabase/functions/notify-new-request/index.ts'),
    'utf8'
  );
  assert.match(adminHtml, /id="pendingWithdrawnNotice"/);
  assert.match(adminHtml, /id="pendingWithdrawnOpenBtn"/);
  assert.match(adminHtml, /id="pendingWithdrawnDismissBtn"/);
  assert.match(adminJs, /SEEN_WITHDRAWN_STORAGE_KEY/);
  assert.match(adminJs, /DEEP_LINK_BOOKING_STORAGE_KEY/);
  assert.match(adminJs, /async function handleDeepLinkBooking\(/);
  assert.match(notifyNewReq, /booking=\$\{encodeURIComponent\(booking\.id\)\}/);
});

test('cambio fluido entre portal y gestión: sin bucle ?_rev=, sin flash inicial ni doble carga de sesión', () => {
  // Pista de sesión de personal en sessionStorage (solo UI, siempre revalidada en servidor)
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  assert.equal(readStaffHintEmail(storage), '');
  writeStaffHintEmail('  GODOY@go.ugr.es ', storage);
  assert.equal(readStaffHintEmail(storage), 'godoy@go.ugr.es');
  clearStaffHintEmail(storage);
  assert.equal(readStaffHintEmail(storage), '');

  // check-version.js revalida la URL limpia en caché HTTP sin redirigir con ?_rev=
  const checkVersionJs = fs.readFileSync(path.join(root, 'web/check-version.js'), 'utf8');
  assert.doesNotMatch(checkVersionJs, /searchParams\.set\('_rev'/);
  assert.doesNotMatch(checkVersionJs, /location\.replace\(/);
  assert.match(checkVersionJs, /cache:\s*'reload'/);
  assert.match(checkVersionJs, /warmSiblingPages/);
  assert.match(checkVersionJs, /location\.reload\(\)/);

  // index.html no muestra el banner "Comprobando sesión…" en el HTML inicial
  const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  assert.doesNotMatch(indexHtml, /id="status"[^>]*>Comprobando sesión/);
  assert.match(indexHtml, /id="status"[^>]*hidden/);

  // app.js y admin.js comparten la pista de personal y deduplican la sesión inicial
  const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'web/admin.js'), 'utf8');
  assert.match(appJs, /readStaffHintEmail\(\)/);
  assert.match(appJs, /writeStaffHintEmail\(/);
  assert.match(adminJs, /readStaffHintEmail\(\)/);
  assert.match(adminJs, /activeCheckEmail/);
});

test('summarizeRequesterBookings agrupa la ficha del solicitante', () => {
  const base = { requester_email: 'ana@go.ugr.es', requester_name: 'Ana' };
  const summary = summarizeRequesterBookings(
    [
      { ...base, id: '1', status: 'APROBADA', resource_id: 'RADIO', booking_date: '2026-12-10', start_time: '10:00:00', end_time: '12:00:00', created_at: '2026-12-01T09:00:00Z' },
      { ...base, id: '2', status: 'APROBADA', resource_id: 'C03', booking_date: '2026-12-28', start_time: '09:00:00', end_time: '10:30:00', created_at: '2026-12-15T09:00:00Z' },
      { ...base, id: '3', status: 'APROBADA', resource_id: 'RADIO', booking_date: '2026-11-03', start_time: '16:00:00', end_time: '17:00:00', created_at: '2026-10-20T09:00:00Z' },
      { ...base, id: '4', status: 'PENDIENTE', resource_id: 'CUANTITATIVO', booking_date: '2026-12-22', start_time: '10:00:00', end_time: '11:00:00', created_at: '2026-12-20T09:00:00Z' },
      { ...base, id: '5', status: 'CANCELADA', review_note: WITHDRAWN_BY_REQUESTER_NOTE, resource_id: 'RADIO', booking_date: '2026-12-23', start_time: '10:00:00', end_time: '11:00:00', created_at: '2026-12-18T09:00:00Z' },
      { ...base, id: '6', status: 'CADUCADA', resource_id: 'RADIO', booking_date: '2026-12-01', start_time: '10:00:00', end_time: '11:00:00', created_at: '2026-11-28T09:00:00Z' },
    ],
    '2026-12-21'
  );
  assert.equal(summary.total, 6);
  assert.equal(summary.counts.APROBADA, 3);
  assert.equal(summary.counts.RETIRADA, 1);
  assert.equal(summary.counts.CANCELADA, 0);
  assert.equal(summary.counts.CADUCADA, 1);
  assert.equal(summary.approvedMinutes, 270);
  assert.equal(summary.topRoom, 'RADIO');
  assert.equal(summary.firstRequestAt, '2026-10-20T09:00:00Z');
  assert.equal(summary.lastRequestAt, '2026-12-20T09:00:00Z');
  assert.deepEqual(summary.pending.map((b) => b.id), ['4']);
  assert.deepEqual(summary.upcoming.map((b) => b.id), ['5', '2']);
  assert.deepEqual(summary.past.map((b) => b.id), ['1', '6', '3']);
});

test('la consulta pública de cierres solo devuelve fechas', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase/migrations/035_public_closure_dates.sql'), 'utf8');
  assert.match(sql, /grant execute on function public\.get_public_closure_dates\(\) to anon, authenticated;/);
  assert.match(sql, /public\.get_active_holiday\(d::date\) is not null/);
  assert.doesNotMatch(sql, /h\.name|created_by|public\.bookings|on table|create policy/);
});

test('cierres de la Facultad: aviso a solicitantes, silencio para el personal y preferencia en el panel', () => {
  const holidays = {
    '2026-12-24': 'Vacaciones de Navidad',
    '2026-12-25': 'Navidad',
    '2026-12-28': 'Vacaciones de Navidad',
  };
  // Día laborable: sin aviso de cierre, aunque la reserva sea para después de un festivo
  assert.equal(classifyClosureNotice('2026-12-29', '2026-12-23', holidays), null);
  // La reapertura salta festivos y fines de semana
  const closed = classifyClosureNotice('2027-01-12', '2026-12-24', holidays);
  assert.equal(closed.reopensOn, '2026-12-29');
  assert.equal(closed.isTight, false);
  assert.match(closed.text, /hasta la reapertura, el martes 29 de diciembre\.$/);
  // Reserva para el propio día de reapertura
  assert.match(classifyClosureNotice('2026-12-29', '2026-12-24', holidays).text, /no dé tiempo a aprobarla\.$/);
  // Fin de semana ordinario
  assert.equal(classifyClosureNotice('2027-01-13', '2027-01-09', {})?.reopensOn, '2027-01-11');

  const sql = fs.readFileSync(path.join(root, 'supabase/migrations/036_closure_alert_preferences.sql'), 'utf8');
  assert.match(sql, /notify_during_closures boolean not null default false/);
  assert.match(sql, /if not public\.is_staff\(\)/);
  assert.match(sql, /revoke all on function public\.get_new_request_alert_policy\(date\) from public, anon, authenticated/);

  const fn = fs.readFileSync(path.join(root, 'supabase/functions/notify-new-request/index.ts'), 'utf8');
  assert.match(fn, /get_new_request_alert_policy/);
  const adminHtml = fs.readFileSync(path.join(root, 'web/admin.html'), 'utf8');
  assert.match(adminHtml, /id="closureAlertsToggle" type="checkbox"/);
  assert.doesNotMatch(adminHtml, /id="closureAlertsToggle"[^>]*checked/);
});

test('resumen de reapertura: destaca lo recibido en el cierre y cabe en el puente de correo', () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const tpl = read('supabase/functions/_shared/email-templates.ts');
  const gs = read('supabase/mail-relay/Code.gs');
  const limits = gs.match(/text\.length > (\d+) \|\| html\.length > (\d+)/);
  assert.ok(Number(tpl.match(/MAX_DIGEST_TEXT = (\d+)/)[1]) < Number(limits[1]));
  assert.ok(Number(tpl.match(/MAX_DIGEST_HTML = (\d+)/)[1]) < Number(limits[2]));

  const builder = tpl.slice(tpl.indexOf('export function buildClosureDigestEmail'));
  assert.match(builder, /const subject = `Nueva solicitud de reserva: /);
  const fn = read('supabase/functions/process-pending-bookings/index.ts');
  assert.match(fn, /findClosureEndedYesterday\(/);
  assert.match(fn, /buildClosureDigestEmail\(/);
});

test('«facultad» lleva mayúscula solo en la denominación completa (norma RAE)', () => {
  const files = [
    ...fs.readdirSync(path.join(root, 'web')).filter((f) => /\.(html|js)$/.test(f)).map((f) => `web/${f}`),
    ...fs.readdirSync(path.join(root, 'supabase/functions'), { recursive: true })
      .filter((f) => String(f).endsWith('.ts'))
      .map((f) => `supabase/functions/${f}`),
    'supabase/mail-relay/Code.gs',
  ];
  for (const rel of files) {
    // «Día de la Facultad» es el nombre propio de la festividad
    const content = fs.readFileSync(path.join(root, rel), 'utf8').replaceAll('Día de la Facultad', '');
    assert.doesNotMatch(content, /\b([Ll]a|[Uu]na|[Ee]sta|[Nn]uestra) Facultad(?! de Ciencias Políticas)/, rel);
    assert.doesNotMatch(content, /facultad de [Cc]iencias/, rel);
  }
});
