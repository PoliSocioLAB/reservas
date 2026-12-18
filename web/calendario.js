import { createClient } from './vendor/supabase-js.mjs';
import { CONFIG, isConfigured } from './config.js';
import {
  isValidUgrEmail,
  isValidGoUgrEmail,
  getUgrEmailPair,
  resolvePreferredUgrEmail,
  buildStaffBookingMailto,
  normalizeSearchText,
  initOfflineBanner,
  getGoogleIdentityDisplayName,
  getSafeGoogleAvatarUrl,
  renderUserAvatar,
  addDays,
  mondayOf,
  formatDateShortEs,
  formatDateLongEs,
  formatReviewerAttribution,
  isBookingUpcoming,
  initDialogLightDismissFallback,
} from './shared.js';
import {
  createStaffBookingEditor,
  formatMinutesToHm,
  snapMinutes30,
  formatDurationSpanish,
  isBookingNotEnded,
  invokeNotifyBooking,
  formatBookingMutationFeedback,
} from './booking-editor.js';
import {
  CALENDAR_ROOMS,
  ROOM_BY_KEY,
  GRID_START_HOUR,
  GRID_END_HOUR,
  GRID_START_MIN,
  GRID_END_MIN,
  GRID_TOTAL_MIN,
  formatDurationCompact,
  getMadridNowParts,
  isoDayOfWeek,
  addMonthsIso,
  buildMonthMatrix,
  getViewDateRange,
  normalizeCalendarEvents,
  computeOverlapColumns,
  computeRoomNowStatus,
} from './calendar-layout.js';

const $ = (id) => document.getElementById(id);
const configured = isConfigured();
const supabase = configured
  ? createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: false,
      },
    })
  : null;

const CONCIERGE_STORAGE_KEY = 'polisociolab-concierge-session-v1';
const CONCIERGE_ENDPOINT = configured
  ? `${CONFIG.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/concierge-calendar`
  : '';
const VALID_VIEWS = ['day', 'week', 'month', 'agenda'];
const AUTO_REFRESH_MS = 5 * 60 * 1000;

const WEEKDAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const WEEKDAY_MINI = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

const madridClock = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  hour: '2-digit',
  minute: '2-digit',
});

const monthTitleFmt = new Intl.DateTimeFormat('es-ES', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const shortMonthFmt = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

const state = {
  authMode: null, // 'staff' | 'concierge' | null
  account: null,
  conciergeToken: '',
  staffDirectory: {},
  view: 'day',
  anchorDate: getMadridNowParts().isoDate,
  miniMonthDate: getMadridNowParts().isoDate,
  visibleRooms: new Set(CALENDAR_ROOMS.map((r) => r.key)),
  showApproved: true,
  showBlocks: true,
  showPending: false,
  searchQuery: '',
  pendingCount: 0,
  events: [],
  holidays: new Map(), // isoDate -> { holiday_date, name, scope }
  loadedRange: null,
  loading: false,
  lastFetchAt: 0,
  requestSeq: 0,
  detailEvent: null,
  pendingMove: null,
  pendingCancelEvent: null,
  suppressNextClickUntil: 0,
  shouldScrollToNow: true,
};

let staffEditor = null;

function isStaffMode() {
  return state.authMode === 'staff' && Boolean(supabase);
}

function getHolidaysRecord() {
  const out = {};
  for (const [iso, item] of state.holidays.entries()) {
    if (item?.name) out[iso] = item.name;
  }
  return out;
}

function ensureStaffEditor() {
  if (!isStaffMode()) return null;
  if (!staffEditor) {
    staffEditor = createStaffBookingEditor({
      supabase,
      getBookings: () =>
        state.events.filter((ev) => ev.kind === 'booking' && ev.raw).map((ev) => ev.raw),
      getBlocks: () =>
        state.events.filter((ev) => ev.kind === 'block' && ev.raw).map((ev) => ev.raw),
      getHolidays: getHolidaysRecord,
      onSaved: async ({ message, kind }) => {
        setBanner(message, kind);
        announceLive(message);
        await fetchScheduleRange({ force: true });
      },
    });
  }
  return staffEditor;
}

function announceLive(message) {
  const el = $('calLiveAnnounce');
  if (!el) return;
  el.textContent = '';
  window.setTimeout(() => {
    el.textContent = message;
  }, 40);
}

function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function parseIsoUtc(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function readInitialUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view');
  const date = params.get('date');
  if (view && VALID_VIEWS.includes(view)) state.view = view;
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    state.anchorDate = date;
    state.miniMonthDate = date;
  }
}

function syncUrlParams() {
  const params = new URLSearchParams();
  params.set('view', state.view);
  params.set('date', state.anchorDate);
  const next = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState(null, '', next);
}

function setBanner(message, kind = 'info') {
  const el = $('status');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.dataset.kind = kind;
  el.hidden = false;
}

function loadStoredConciergeSession() {
  try {
    const raw = window.localStorage.getItem(CONCIERGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token || !parsed?.expiresAt) return null;
    if (Date.parse(parsed.expiresAt) <= Date.now() + 30_000) {
      window.localStorage.removeItem(CONCIERGE_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveConciergeSession(session) {
  try {
    window.localStorage.setItem(CONCIERGE_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignorar fallo de cuota en navegación privada
  }
}

function clearConciergeSession() {
  state.conciergeToken = '';
  try {
    window.localStorage.removeItem(CONCIERGE_STORAGE_KEY);
  } catch {
    // Ignorar
  }
}

async function callConciergeApi(payload, token = '') {
  const headers = {
    'Content-Type': 'application/json',
    apikey: CONFIG.SUPABASE_ANON_KEY,
  };
  if (token) headers['x-concierge-token'] = token;

  const response = await fetch(CONCIERGE_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

function createCopyEmailButton(email) {
  const pair = getUgrEmailPair(email);
  let activeMode = pair.institutional ? 'institutional' : 'google';
  let currentEmail = resolvePreferredUgrEmail(email, activeMode);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'admin-email-copy';

  const label = document.createElement('span');
  label.className = 'admin-email-address';

  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('width', '13');
  icon.setAttribute('height', '13');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  icon.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', '9');
  rect.setAttribute('y', '9');
  rect.setAttribute('width', '13');
  rect.setAttribute('height', '13');
  rect.setAttribute('rx', '2');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
  icon.append(rect, path);

  btn.append(label, icon);

  const syncBtn = () => {
    currentEmail = resolvePreferredUgrEmail(email, activeMode);
    label.textContent = currentEmail;
    const modeLabel = activeMode === 'google' ? 'de Google' : 'institucional';
    btn.title = `Haz clic para copiar el correo ${modeLabel}`;
    btn.setAttribute('aria-label', `Copiar correo ${modeLabel} ${currentEmail}`);
  };
  syncBtn();

  let resetTimer;
  btn.addEventListener('click', async (event) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(currentEmail);
      window.clearTimeout(resetTimer);
      btn.dataset.copied = 'true';
      label.textContent = 'Correo copiado';
      resetTimer = window.setTimeout(() => {
        delete btn.dataset.copied;
        label.textContent = currentEmail;
      }, 1500);
    } catch {
      setBanner('No se pudo copiar el correo al portapapeles.', 'error');
    }
  });

  if (!pair.hasPair) return btn;

  const group = document.createElement('span');
  group.className = 'admin-email-group';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'admin-email-switch';
  const syncSwitch = () => {
    const showingGoogle = activeMode === 'google';
    const nextEmail = showingGoogle ? pair.institutional : pair.google;
    const instShort = pair.institutional.endsWith('@correo.ugr.es') ? '@correo' : '@ugr';
    switchBtn.textContent = showingGoogle ? instShort : '@go';
    switchBtn.title = showingGoogle
      ? `Cambiar a institucional: ${nextEmail}`
      : `Cambiar a Google: ${nextEmail}`;
    switchBtn.setAttribute(
      'aria-label',
      showingGoogle
        ? `Cambiar a correo institucional ${nextEmail}`
        : `Cambiar a correo de Google ${nextEmail}`
    );
  };
  syncSwitch();

  switchBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    activeMode = activeMode === 'google' ? 'institutional' : 'google';
    window.clearTimeout(resetTimer);
    delete btn.dataset.copied;
    syncBtn();
    syncSwitch();
  });

  group.append(btn, switchBtn);
  return group;
}

function getFilteredEvents() {
  const normQuery = normalizeSearchText(state.searchQuery);
  const tokens = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];
  return state.events.filter((ev) => {
    if (!state.visibleRooms.has(ev.room)) return false;
    if (ev.kind === 'block' && !state.showBlocks) return false;
    if (ev.kind === 'booking') {
      if (ev.status === 'APROBADA' && !state.showApproved) return false;
      if (ev.status === 'PENDIENTE' && !state.showPending) return false;
    }
    if (!tokens.length) return true;
    const pair = ev.requesterEmail ? getUgrEmailPair(ev.requesterEmail) : { institutional: '', google: '' };
    const blob = normalizeSearchText(`${ev.searchBlob || ''} ${pair.institutional} ${pair.google}`);
    return tokens.every((t) => blob.includes(t));
  });
}

function updateToolbarPeriodTitle() {
  const el = $('calPeriodTitle');
  const printStamp = $('calPrintStamp');
  if (!el) return;

  let title = '';
  if (state.view === 'day') {
    title = capitalize(formatDateLongEs(state.anchorDate));
  } else if (state.view === 'week') {
    const mon = mondayOf(state.anchorDate);
    const fri = addDays(mon, 4);
    const sun = addDays(mon, 6);
    const hasWeekend = shouldShowWeekendInWeek(mon);
    const endIso = hasWeekend ? sun : fri;
    const startDate = parseIsoUtc(mon);
    const endDate = parseIsoUtc(endIso);
    const sameYear = startDate.getUTCFullYear() === endDate.getUTCFullYear();
    const startTxt = shortMonthFmt.format(startDate);
    const endTxt = shortMonthFmt.format(endDate);
    title = sameYear
      ? `${startTxt} – ${endTxt} de ${endDate.getUTCFullYear()}`
      : `${startTxt} ${startDate.getUTCFullYear()} – ${endTxt} ${endDate.getUTCFullYear()}`;
  } else if (state.view === 'month') {
    title = capitalize(monthTitleFmt.format(parseIsoUtc(state.anchorDate)));
  } else {
    const endIso = addDays(state.anchorDate, 13);
    title = `Agenda: ${shortMonthFmt.format(parseIsoUtc(state.anchorDate))} – ${shortMonthFmt.format(parseIsoUtc(endIso))}`;
  }

  el.textContent = title;
  if (printStamp) {
    printStamp.textContent = `PoliSocioLAB — ${title} (actualizado ${madridClock.format(new Date())})`;
  }
}

function shouldShowWeekendInWeek(monIso) {
  const sat = addDays(monIso, 5);
  const sun = addDays(monIso, 6);
  if (isoDayOfWeek(state.anchorDate) >= 6) return true;
  return state.events.some((ev) => ev.date === sat || ev.date === sun);
}

function updateViewButtons() {
  for (const v of VALID_VIEWS) {
    const btn = document.querySelector(`[data-cal-view="${v}"]`);
    if (btn) btn.setAttribute('aria-pressed', String(state.view === v));
  }
}

function updateSidebarCounts() {
  const range = getViewDateRange(state.view, state.anchorDate);
  const inRange = state.events.filter(
    (ev) => ev.date >= range.visibleFrom && ev.date <= range.visibleTo
  );

  for (const room of CALENDAR_ROOMS) {
    const countEl = document.querySelector(`[data-room-count="${room.key}"]`);
    if (!countEl) continue;
    const n = inRange.filter((ev) => {
      if (ev.room !== room.key) return false;
      if (ev.kind === 'block') return state.showBlocks;
      if (ev.status === 'PENDIENTE') return state.showPending;
      return state.showApproved;
    }).length;
    countEl.textContent = String(n);
    countEl.hidden = n === 0;
  }

  const pendingBadge = $('calPendingCountBadge');
  if (pendingBadge) {
    const count = state.pendingCount;
    pendingBadge.textContent = String(count);
    pendingBadge.hidden = count === 0;
  }
}

function renderMiniCalendar() {
  const grid = $('miniCalGrid');
  const titleEl = $('miniCalTitle');
  if (!grid || !titleEl) return;

  const [year, month1] = state.miniMonthDate.split('-').map(Number);
  titleEl.textContent = capitalize(monthTitleFmt.format(new Date(Date.UTC(year, month1 - 1, 1))));

  const todayIso = getMadridNowParts().isoDate;
  const activeWeekStart = mondayOf(state.anchorDate);
  const activeWeekEnd = addDays(activeWeekStart, 6);
  const occupiedDates = new Set(
    state.events
      .filter((ev) => {
        if (!state.visibleRooms.has(ev.room)) return false;
        if (ev.kind === 'block') return state.showBlocks;
        if (ev.status === 'PENDIENTE') return state.showPending;
        return state.showApproved;
      })
      .map((ev) => ev.date)
  );

  const frag = document.createDocumentFragment();
  for (const wd of WEEKDAY_MINI) {
    const head = document.createElement('span');
    head.className = 'mini-cal-wd';
    head.textContent = wd;
    head.setAttribute('aria-hidden', 'true');
    frag.appendChild(head);
  }

  const cells = buildMonthMatrix(year, month1 - 1);
  for (const cell of cells) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-cal-day';
    if (!cell.inMonth) btn.classList.add('is-outside');
    if (cell.isoDate === todayIso) btn.classList.add('is-today');
    if (cell.isoDate === state.anchorDate) btn.classList.add('is-selected');
    if (state.view === 'week' && cell.isoDate >= activeWeekStart && cell.isoDate <= activeWeekEnd) {
      btn.classList.add('is-in-week');
    }
    if (occupiedDates.has(cell.isoDate)) btn.classList.add('has-events');
    if (state.holidays.has(cell.isoDate)) btn.classList.add('is-holiday');
    btn.textContent = String(cell.dayNumber);
    btn.setAttribute('aria-label', formatDateLongEs(cell.isoDate));
    btn.setAttribute('aria-pressed', String(cell.isoDate === state.anchorDate));
    btn.addEventListener('click', () => {
      state.anchorDate = cell.isoDate;
      state.miniMonthDate = cell.isoDate;
      syncUrlParams();
      ensureRangeAndRender();
      closeMobileFiltersIfOpen();
    });
    frag.appendChild(btn);
  }

  grid.replaceChildren(frag);
}

function renderNowStrip() {
  const strip = $('calNowStrip');
  if (!strip) return;
  const now = getMadridNowParts();
  const showStrip = state.view === 'day' && state.anchorDate === now.isoDate;
  strip.hidden = !showStrip;
  if (!showStrip) return;

  const holiday = state.holidays.get(now.isoDate) || null;
  const statuses = computeRoomNowStatus(state.events, holiday, now.isoDate, now.minutes);
  const frag = document.createDocumentFragment();

  for (const item of statuses) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'cal-now-card';
    card.dataset.state = item.state;
    card.dataset.room = item.room.key;
    if (!state.visibleRooms.has(item.room.key)) card.classList.add('is-muted');

    const top = document.createElement('div');
    top.className = 'cal-now-card-head';

    const roomWrap = document.createElement('span');
    roomWrap.className = 'cal-now-room';
    const dot = document.createElement('span');
    dot.className = 'cal-room-dot';
    dot.dataset.room = item.room.key;
    dot.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = item.room.shortLabel;
    roomWrap.append(dot, name);

    const badge = document.createElement('span');
    badge.className = 'cal-now-badge';
    badge.dataset.state = item.state;
    badge.textContent = item.badge;
    top.append(roomWrap, badge);

    const loc = document.createElement('span');
    loc.className = 'cal-now-loc';
    loc.textContent = item.room.location;

    const summary = document.createElement('p');
    summary.className = 'cal-now-summary';
    summary.textContent = item.summary;

    card.append(top, loc, summary);

    if (item.nextText) {
      const next = document.createElement('p');
      next.className = 'cal-now-next';
      next.textContent = item.nextText;
      card.appendChild(next);
    }

    card.addEventListener('click', () => {
      if (item.activeEvent) {
        openEventDetail(item.activeEvent);
      } else {
        // Asegurar que la sala está visible y desplazar suavemente al horario
        state.visibleRooms.add(item.room.key);
        syncRoomCheckboxes();
        renderCalendar();
      }
    });

    frag.appendChild(card);
  }

  strip.replaceChildren(frag);
}

function buildTimeRail() {
  const rail = document.createElement('div');
  rail.className = 'cal-time-axis';
  rail.setAttribute('aria-hidden', 'true');
  for (let h = GRID_START_HOUR; h < GRID_END_HOUR; h += 1) {
    const label = document.createElement('div');
    label.className = 'cal-time-label';
    label.textContent = `${String(h).padStart(2, '0')}:00`;
    rail.appendChild(label);
  }
  return rail;
}

function buildHourGridLines() {
  const lines = document.createElement('div');
  lines.className = 'cal-hour-lines';
  lines.setAttribute('aria-hidden', 'true');
  for (let h = GRID_START_HOUR; h < GRID_END_HOUR; h += 1) {
    const row = document.createElement('div');
    row.className = 'cal-hour-slot';
    lines.appendChild(row);
  }
  return lines;
}

function buildNowLine(nowMinutes, showClockPill = false) {
  if (nowMinutes < GRID_START_MIN || nowMinutes > GRID_END_MIN) return null;
  const pct = ((nowMinutes - GRID_START_MIN) / GRID_TOTAL_MIN) * 100;
  const line = document.createElement('div');
  line.className = 'cal-now-line';
  line.style.setProperty('--now-pct', `${pct}%`);
  line.setAttribute('aria-hidden', 'true');
  if (showClockPill) {
    const pill = document.createElement('span');
    pill.className = 'cal-now-pill';
    pill.textContent = getMadridNowParts().hm;
    line.appendChild(pill);
  }
  return line;
}

function compactSeatTag(tag, narrow) {
  if (!tag || !narrow) return tag;
  return tag
    .replace(/^(\d+)\s+plazas bloqueadas$/i, '$1 pl. bloq.')
    .replace(/^1\s+plaza bloqueada$/i, '1 pl. bloq.')
    .replace(/^(\d+)\s+plazas$/i, '$1 pl.')
    .replace(/^1\s+plaza$/i, '1 pl.')
    .replace(/^Sala completa$/i, 'Completa')
    .replace(/^Sala bloqueada$/i, 'Bloqueo');
}

function createLockIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '11');
  svg.setAttribute('height', '11');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.3');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', '4');
  rect.setAttribute('y', '11');
  rect.setAttribute('width', '16');
  rect.setAttribute('height', '10');
  rect.setAttribute('rx', '2');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M8 11V7a4 4 0 0 1 8 0v4');
  svg.append(rect, path);
  return svg;
}

function createEventBlock(positioned, { showRoomTag = false } = {}) {
  const { event: ev, col, colCount, colSpan } = positioned;
  const clampedStart = Math.max(GRID_START_MIN, ev.startMin);
  const clampedEnd = Math.min(GRID_END_MIN, ev.endMin);
  if (clampedEnd <= clampedStart) return null;

  const topPct = ((clampedStart - GRID_START_MIN) / GRID_TOTAL_MIN) * 100;
  const heightPct = ((clampedEnd - clampedStart) / GRID_TOTAL_MIN) * 100;
  const leftPct = (col / colCount) * 100;
  const widthPct = (colSpan / colCount) * 100;
  const durationMin = clampedEnd - clampedStart;
  const isSplit = colCount > 1 && colSpan < colCount;
  const isNarrowWeek = showRoomTag && colCount >= 2 && colSpan < colCount;
  const isVeryNarrowWeek = showRoomTag && colCount >= 3 && colSpan === 1;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cal-event';
  if (durationMin <= 60) btn.classList.add('is-compact');
  if (isNarrowWeek) btn.classList.add('is-narrow');
  if (isVeryNarrowWeek) btn.classList.add('is-very-narrow');
  if (ev.kind === 'block') {
    btn.dataset.kind = 'block';
  } else if (ev.status === 'PENDIENTE') {
    btn.dataset.kind = 'pending';
  } else {
    btn.dataset.kind = 'approved';
  }
  btn.dataset.room = ev.room;
  btn.style.setProperty('--ev-top', `${topPct}%`);
  btn.style.setProperty('--ev-height', `${heightPct}%`);
  btn.style.setProperty('--ev-left', `${leftPct}%`);
  btn.style.setProperty('--ev-width', `${widthPct}%`);

  const roomInfo = ROOM_BY_KEY[ev.room];
  const ariaParts = [
    ev.kind === 'block'
      ? `Bloqueo en ${roomInfo.fullName}`
      : `${ev.status === 'PENDIENTE' ? 'Pendiente' : 'Aprobada'}: ${ev.title} en ${roomInfo.fullName}`,
    `${ev.startTime} a ${ev.endTime}`,
    ev.seatTag || '',
    ev.purpose || '',
  ].filter(Boolean);
  btn.setAttribute('aria-label', ariaParts.join(', '));

  const head = document.createElement('div');
  head.className = 'cal-event-head';

  const timeEl = document.createElement('span');
  timeEl.className = 'cal-event-time';
  timeEl.textContent = isNarrowWeek ? ev.startTime : `${ev.startTime}–${ev.endTime}`;
  head.appendChild(timeEl);

  if (!isVeryNarrowWeek) {
    if (ev.kind === 'block') {
      const tag = document.createElement('span');
      tag.className = 'cal-event-tag';
      tag.append(createLockIcon(), document.createTextNode(compactSeatTag(ev.isWholeRoom ? 'Bloqueo' : ev.seatTag, isSplit)));
      head.appendChild(tag);
    } else if (ev.status === 'PENDIENTE') {
      const tag = document.createElement('span');
      tag.className = 'cal-event-tag';
      tag.textContent = isSplit ? 'Pend.' : 'Pendiente';
      head.appendChild(tag);
    } else if (ev.seatTag && !isNarrowWeek) {
      const tag = document.createElement('span');
      tag.className = 'cal-event-tag';
      tag.textContent = compactSeatTag(ev.seatTag, isSplit);
      head.appendChild(tag);
    }
  }

  const titleEl = document.createElement('strong');
  titleEl.className = 'cal-event-title';
  titleEl.textContent = ev.title;

  btn.append(head, titleEl);

  if (showRoomTag && !isVeryNarrowWeek) {
    const roomLine = document.createElement('span');
    roomLine.className = 'cal-event-room-line';
    const dot = document.createElement('span');
    dot.className = 'cal-room-dot';
    dot.dataset.room = ev.room;
    dot.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    txt.textContent = roomInfo.shortLabel;
    roomLine.append(dot, txt);
    btn.appendChild(roomLine);
  } else if (!showRoomTag && ev.purpose && ev.purpose !== ev.title && durationMin >= 90) {
    const purposeEl = document.createElement('span');
    purposeEl.className = 'cal-event-purpose';
    purposeEl.textContent = ev.purpose;
    btn.appendChild(purposeEl);
  }

  const canEditEvent = isStaffMode() && ev.kind === 'booking' && isBookingNotEnded(ev.raw || ev);
  if (canEditEvent) {
    btn.classList.add('is-editable');
    const handle = document.createElement('span');
    handle.className = 'cal-event-resize-handle';
    handle.setAttribute('aria-hidden', 'true');
    btn.appendChild(handle);
    attachStaffEventDragAndResize(btn, ev, handle);
  }

  btn.addEventListener('click', () => {
    if (Date.now() < state.suppressNextClickUntil) return;
    openEventDetail(ev);
  });
  return btn;
}

function findTrackAtPoint(clientX, clientY) {
  const tracks = document.querySelectorAll('.cal-col-track');
  for (const track of tracks) {
    const r = track.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return track;
    }
  }
  return null;
}

function buildDragGhost(startMin, endMin, labelText) {
  const ghost = document.createElement('div');
  ghost.className = 'cal-drag-ghost';
  const timeEl = document.createElement('strong');
  const nameEl = document.createElement('span');
  nameEl.textContent = labelText;
  ghost.append(timeEl, nameEl);
  updateDragGhost(ghost, startMin, endMin);
  return ghost;
}

function updateDragGhost(ghost, startMin, endMin) {
  const topPct = ((startMin - GRID_START_MIN) / GRID_TOTAL_MIN) * 100;
  const heightPct = ((endMin - startMin) / GRID_TOTAL_MIN) * 100;
  ghost.style.setProperty('--ev-top', `${topPct}%`);
  ghost.style.setProperty('--ev-height', `${heightPct}%`);
  const startHm = formatMinutesToHm(startMin);
  const endHm = formatMinutesToHm(endMin);
  const dur = formatDurationSpanish(startHm, endHm);
  const strong = ghost.querySelector('strong');
  if (strong) strong.textContent = `${startHm}–${endHm} (${dur})`;
}

function attachStaffEventDragAndResize(btn, ev, handle) {
  const durationMin = Math.max(30, ev.endMin - ev.startMin);

  // 1) Redimensionar duración arrastrando el borde inferior
  handle.addEventListener('pointerdown', (downEvent) => {
    if (!isStaffMode() || downEvent.button !== 0) return;
    downEvent.preventDefault();
    downEvent.stopPropagation();

    const track = btn.closest('.cal-col-track');
    const layer = track?.querySelector('.cal-events-layer');
    if (!track || !layer) return;

    const startY = downEvent.clientY;
    let active = false;
    let currentEndMin = ev.endMin;
    let ghost = null;

    const onMove = (moveEvent) => {
      if (!active && Math.abs(moveEvent.clientY - startY) < 5) return;
      if (!active) {
        active = true;
        btn.classList.add('is-resizing', 'is-dragging');
        ghost = buildDragGhost(ev.startMin, currentEndMin, ev.title);
        layer.appendChild(ghost);
      }
      const rect = track.getBoundingClientRect();
      const relY = Math.max(0, Math.min(rect.height, moveEvent.clientY - rect.top));
      const rawMin = GRID_START_MIN + (relY / rect.height) * GRID_TOTAL_MIN;
      currentEndMin = snapMinutes30(rawMin, ev.startMin + 30, GRID_END_MIN);
      updateDragGhost(ghost, ev.startMin, currentEndMin);
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      btn.classList.remove('is-resizing', 'is-dragging');
      if (ghost) ghost.remove();
    };

    const onCancel = () => {
      if (active) state.suppressNextClickUntil = Date.now() + 250;
      cleanup();
    };

    const onUp = () => {
      cleanup();
      if (!active) return;
      state.suppressNextClickUntil = Date.now() + 250;
      if (currentEndMin !== ev.endMin) {
        openMoveConfirmDialog({
          ev,
          kind: 'resize',
          targetRoom: ev.room,
          targetDate: ev.date,
          targetStartMin: ev.startMin,
          targetEndMin: currentEndMin,
        });
      }
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
  });

  // 2) Arrastrar bloque para cambiar hora, laboratorio (vista Día) o día (vista Semana)
  btn.addEventListener('pointerdown', (downEvent) => {
    if (!isStaffMode() || downEvent.button !== 0) return;
    if (downEvent.target.closest('.cal-event-resize-handle')) return;

    const originTrack = btn.closest('.cal-col-track');
    if (!originTrack) return;

    const btnRect = btn.getBoundingClientRect();
    const grabOffsetY = downEvent.clientY - btnRect.top;
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    let active = false;
    let ghost = null;
    let activeTrack = originTrack;
    let targetRoom = ev.room;
    let targetDate = ev.date;
    let targetStartMin = ev.startMin;

    const onMove = (moveEvent) => {
      const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
      if (!active && dist < 8) return;
      if (!active) {
        active = true;
        btn.classList.add('is-dragging');
        ghost = buildDragGhost(targetStartMin, targetStartMin + durationMin, ev.title);
        originTrack.querySelector('.cal-events-layer')?.appendChild(ghost);
        originTrack.classList.add('is-drop-target');
      }

      const hovered = findTrackAtPoint(moveEvent.clientX, moveEvent.clientY) || activeTrack;
      if (hovered && hovered !== activeTrack) {
        activeTrack?.classList.remove('is-drop-target');
        activeTrack = hovered;
        activeTrack.classList.add('is-drop-target');
        activeTrack.querySelector('.cal-events-layer')?.appendChild(ghost);
      }

      if (activeTrack) {
        if (activeTrack.dataset.room) targetRoom = activeTrack.dataset.room;
        if (activeTrack.dataset.date) targetDate = activeTrack.dataset.date;
        const rect = activeTrack.getBoundingClientRect();
        const topY = Math.max(0, Math.min(rect.height, moveEvent.clientY - rect.top - grabOffsetY));
        const rawStart = GRID_START_MIN + (topY / rect.height) * GRID_TOTAL_MIN;
        targetStartMin = snapMinutes30(rawStart, GRID_START_MIN, GRID_END_MIN - durationMin);
        updateDragGhost(ghost, targetStartMin, targetStartMin + durationMin);
      }
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      btn.classList.remove('is-dragging');
      document.querySelectorAll('.cal-col-track.is-drop-target').forEach((el) => {
        el.classList.remove('is-drop-target');
      });
      if (ghost) ghost.remove();
    };

    const onCancel = () => {
      if (active) state.suppressNextClickUntil = Date.now() + 250;
      cleanup();
    };

    const onUp = () => {
      cleanup();
      if (!active) return;
      state.suppressNextClickUntil = Date.now() + 250;
      const changed =
        targetRoom !== ev.room ||
        targetDate !== ev.date ||
        targetStartMin !== ev.startMin;
      if (changed) {
        openMoveConfirmDialog({
          ev,
          kind: 'move',
          targetRoom,
          targetDate,
          targetStartMin,
          targetEndMin: targetStartMin + durationMin,
        });
      }
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
  });
}

function attachEmptySlotClickCreate(col, { date, room = '' }) {
  if (!isStaffMode()) return;
  col.addEventListener('click', (event) => {
    if (Date.now() < state.suppressNextClickUntil) return;
    if (event.target.closest('.cal-event')) return;
    if (state.holidays.has(date)) {
      setBanner(`El ${formatDateShortEs(date)} es festivo (${state.holidays.get(date).name}).`, 'info');
      return;
    }
    const dow = isoDayOfWeek(date);
    if (dow > 5) {
      setBanner('Los laboratorios abren de lunes a viernes.', 'info');
      return;
    }

    const rect = col.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    const rawMin = GRID_START_MIN + (relY / rect.height) * GRID_TOTAL_MIN;
    const startMin = Math.max(
      GRID_START_MIN,
      Math.min(GRID_END_MIN - 60, Math.floor(rawMin / 30) * 30)
    );
    const endMin = Math.min(GRID_END_MIN, startMin + 60);
    const fallbackRoom =
      room || CALENDAR_ROOMS.find((r) => state.visibleRooms.has(r.key))?.key || 'RADIO';

    const editor = ensureStaffEditor();
    if (!editor) return;
    editor.openCreate({
      room: fallbackRoom,
      date,
      startTime: formatMinutesToHm(startMin),
      endTime: formatMinutesToHm(endMin),
    });
  });
}

function openMoveConfirmDialog(move) {
  if (!isStaffMode()) return;
  state.pendingMove = move;
  const dialog = $('calMoveConfirmDialog');
  const errBox = $('calMoveError');
  errBox.hidden = true;
  errBox.textContent = '';

  const { ev, kind, targetRoom, targetDate, targetStartMin, targetEndMin } = move;
  const fromRoom = ROOM_BY_KEY[ev.room]?.shortLabel || ev.room;
  const toRoom = ROOM_BY_KEY[targetRoom]?.shortLabel || targetRoom;
  const newStartHm = formatMinutesToHm(targetStartMin);
  const newEndHm = formatMinutesToHm(targetEndMin);

  $('calMoveTitle').textContent =
    kind === 'resize'
      ? `Cambiar duración de ${ev.requesterName}`
      : `Mover reserva de ${ev.requesterName}`;

  const diffBox = $('calMoveDiff');
  const beforeRow = document.createElement('div');
  beforeRow.className = 'cal-move-diff-row is-before';
  const beforeLbl = document.createElement('span');
  beforeLbl.textContent = 'Antes';
  const beforeVal = document.createElement('strong');
  beforeVal.textContent = `${fromRoom}, ${formatDateShortEs(ev.date)} (${ev.startTime}–${ev.endTime})`;
  beforeRow.append(beforeLbl, beforeVal);

  const afterRow = document.createElement('div');
  afterRow.className = 'cal-move-diff-row';
  const afterLbl = document.createElement('span');
  afterLbl.textContent = 'Después';
  const afterVal = document.createElement('strong');
  afterVal.textContent = `${toRoom}, ${formatDateShortEs(targetDate)} (${newStartHm}–${newEndHm})`;
  afterRow.append(afterLbl, afterVal);

  diffBox.replaceChildren(beforeRow, afterRow);
  const canMail = isValidUgrEmail(ev.requesterEmail || '');
  $('calMoveNotifyBtn').hidden = !canMail;
  $('calMoveSilentBtn').className = canMail ? '' : 'primary';
  $('calMoveSilentBtn').textContent = canMail ? 'Guardar sin avisar' : 'Guardar cambio';
  dialog.showModal();
  (canMail ? $('calMoveNotifyBtn') : $('calMoveSilentBtn')).focus();
}

async function commitPendingMove({ notifyEmail }) {
  const move = state.pendingMove;
  if (!move || !isStaffMode()) return;

  const notifyBtn = $('calMoveNotifyBtn');
  const silentBtn = $('calMoveSilentBtn');
  const cancelBtn = $('calMoveCancelBtn');
  const errBox = $('calMoveError');
  errBox.hidden = true;

  const prevNotify = notifyBtn.textContent;
  const prevSilent = silentBtn.textContent;
  notifyBtn.disabled = true;
  silentBtn.disabled = true;
  cancelBtn.disabled = true;
  (notifyEmail ? notifyBtn : silentBtn).textContent = 'Guardando…';

  try {
    const startHm = formatMinutesToHm(move.targetStartMin);
    const endHm = formatMinutesToHm(move.targetEndMin);
    const { data, error } = await supabase.rpc('staff_update_booking', {
      p_booking_id: move.ev.raw.id,
      p_target_room: move.targetRoom,
      p_seat_count: move.ev.seatCount || 1,
      p_booking_date: move.targetDate,
      p_start_time: `${startHm}:00`,
      p_end_time: `${endHm}:00`,
      p_target_status: move.ev.status === 'PENDIENTE' ? 'PENDIENTE' : 'APROBADA',
      p_mark_mail_queued: notifyEmail && move.ev.status !== 'PENDIENTE',
    });
    if (error) throw new Error(error.message);

    $('calMoveConfirmDialog').close();

    let notifyRes = null;
    let notifyError = null;
    if (data?.status === 'APROBADA') {
      try {
        notifyRes = await invokeNotifyBooking(supabase, move.ev.raw.id, {
          syncOnly: !notifyEmail,
        });
      } catch (err) {
        notifyError = err instanceof Error ? err : new Error(String(err));
      }
    }

    const fb = formatBookingMutationFeedback({
      actionLabel: move.kind === 'resize' ? 'Duración actualizada' : 'Reserva movida',
      resourceLabel: data?.resource_label || ROOM_BY_KEY[move.targetRoom]?.fullName || '',
      notifyEmail: notifyEmail && data?.status === 'APROBADA',
      notifyRes,
      notifyError,
    });
    setBanner(fb.message, fb.kind);
    announceLive(fb.message);
    await fetchScheduleRange({ force: true });
  } catch (err) {
    errBox.textContent = err?.message || 'No se pudo aplicar el cambio.';
    errBox.hidden = false;
  } finally {
    notifyBtn.disabled = false;
    silentBtn.disabled = false;
    cancelBtn.disabled = false;
    notifyBtn.textContent = prevNotify;
    silentBtn.textContent = prevSilent;
  }
}

function openCalendarCancelDialog(ev) {
  if (!isStaffMode() || ev.kind !== 'booking') return;
  state.pendingCancelEvent = ev;
  $('calCancelReason').value = '';
  $('calCancelError').hidden = true;
  const meta = $('calCancelMeta');
  const p = document.createElement('p');
  p.className = 'admin-dialog-compact-meta';
  p.textContent = `${ev.requesterName} (${ROOM_BY_KEY[ev.room]?.shortLabel || ev.room}, ${formatDateShortEs(ev.date)} ${ev.startTime}–${ev.endTime})`;
  meta.replaceChildren(p);
  $('calCancelConfirmDialog').showModal();
  $('calCancelReason').focus();
}

function renderHolidayBannerIfNeeded(isoDate) {
  const holiday = state.holidays.get(isoDate);
  if (!holiday) return null;
  const bar = document.createElement('div');
  bar.className = 'cal-holiday-banner';
  bar.setAttribute('role', 'status');
  const label = document.createElement('strong');
  label.textContent = 'Día festivo (laboratorios cerrados): ';
  const name = document.createElement('span');
  name.textContent = holiday.name;
  bar.append(label, name);
  return bar;
}

function renderDayView(events) {
  const container = $('calCanvas');
  const rooms = CALENDAR_ROOMS.filter((r) => state.visibleRooms.has(r.key));
  if (rooms.length === 0) {
    renderEmptyRoomsNotice(container);
    return;
  }

  const frag = document.createDocumentFragment();
  const holidayBanner = renderHolidayBannerIfNeeded(state.anchorDate);
  if (holidayBanner) frag.appendChild(holidayBanner);

  const dayEvents = events.filter((ev) => ev.date === state.anchorDate);
  const now = getMadridNowParts();
  const isToday = state.anchorDate === now.isoDate;

  const board = document.createElement('div');
  board.className = 'cal-timegrid-board';
  board.style.setProperty('--cal-cols', String(rooms.length));

  // Cabecera fija de salas
  const headRow = document.createElement('div');
  headRow.className = 'cal-timegrid-head';

  const corner = document.createElement('div');
  corner.className = 'cal-time-corner';
  corner.textContent = 'Hora';
  headRow.appendChild(corner);

  for (const room of rooms) {
    const colHead = document.createElement('div');
    colHead.className = 'cal-col-head';
    colHead.dataset.room = room.key;

    const titleRow = document.createElement('div');
    titleRow.className = 'cal-col-head-title';
    const dot = document.createElement('span');
    dot.className = 'cal-room-dot';
    dot.dataset.room = room.key;
    dot.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = room.shortLabel;
    titleRow.append(dot, name);

    const sub = document.createElement('span');
    sub.className = 'cal-col-head-sub';
    const roomDayCount = dayEvents.filter((e) => e.room === room.key).length;
    sub.textContent =
      roomDayCount > 0
        ? `${room.location} (${roomDayCount})`
        : room.location;

    colHead.append(titleRow, sub);
    headRow.appendChild(colHead);
  }
  board.appendChild(headRow);

  // Cuerpo horario 08:00 - 21:00
  const body = document.createElement('div');
  body.className = 'cal-timegrid-body';
  body.appendChild(buildTimeRail());

  rooms.forEach((room, idx) => {
    const col = document.createElement('div');
    col.className = 'cal-col-track';
    col.dataset.room = room.key;
    col.dataset.date = state.anchorDate;
    if (state.holidays.has(state.anchorDate)) col.classList.add('is-holiday');
    col.appendChild(buildHourGridLines());
    attachEmptySlotClickCreate(col, { date: state.anchorDate, room: room.key });

    const layer = document.createElement('div');
    layer.className = 'cal-events-layer';

    const roomEvents = dayEvents.filter((ev) => ev.room === room.key);
    const positioned = computeOverlapColumns(roomEvents);
    for (const item of positioned) {
      const node = createEventBlock(item, { showRoomTag: false });
      if (node) layer.appendChild(node);
    }

    if (isToday) {
      const nowLine = buildNowLine(now.minutes, idx === 0);
      if (nowLine) layer.appendChild(nowLine);
    }

    col.appendChild(layer);
    body.appendChild(col);
  });

  board.appendChild(body);
  frag.appendChild(board);
  container.replaceChildren(frag);
}

function renderWeekView(events) {
  const container = $('calCanvas');
  if (state.visibleRooms.size === 0) {
    renderEmptyRoomsNotice(container);
    return;
  }

  const mon = mondayOf(state.anchorDate);
  const numDays = shouldShowWeekendInWeek(mon) ? 7 : 5;
  const days = Array.from({ length: numDays }, (_, i) => addDays(mon, i));
  const now = getMadridNowParts();

  const board = document.createElement('div');
  board.className = 'cal-timegrid-board is-week';
  board.style.setProperty('--cal-cols', String(days.length));

  const headRow = document.createElement('div');
  headRow.className = 'cal-timegrid-head';
  const corner = document.createElement('div');
  corner.className = 'cal-time-corner';
  corner.textContent = 'Hora';
  headRow.appendChild(corner);

  for (const iso of days) {
    const dow = isoDayOfWeek(iso);
    const dayNum = Number(iso.slice(8, 10));
    const isToday = iso === now.isoDate;
    const holiday = state.holidays.get(iso);

    const colHeadBtn = document.createElement('button');
    colHeadBtn.type = 'button';
    colHeadBtn.className = 'cal-col-head cal-col-head-btn';
    if (isToday) colHeadBtn.classList.add('is-today');
    if (holiday) colHeadBtn.classList.add('is-holiday');
    colHeadBtn.setAttribute('aria-label', `Ver día completo: ${formatDateLongEs(iso)}`);

    const wd = document.createElement('span');
    wd.className = 'cal-week-wd';
    wd.textContent = WEEKDAY_SHORT[dow - 1];

    const num = document.createElement('span');
    num.className = 'cal-week-daynum';
    num.textContent = String(dayNum);

    colHeadBtn.append(wd, num);
    if (holiday) {
      const holTag = document.createElement('span');
      holTag.className = 'cal-week-holiday-tag';
      holTag.textContent = holiday.name;
      colHeadBtn.appendChild(holTag);
    }

    colHeadBtn.addEventListener('click', () => {
      state.anchorDate = iso;
      state.miniMonthDate = iso;
      state.view = 'day';
      syncUrlParams();
      updateViewButtons();
      ensureRangeAndRender();
    });

    headRow.appendChild(colHeadBtn);
  }
  board.appendChild(headRow);

  const body = document.createElement('div');
  body.className = 'cal-timegrid-body';
  body.appendChild(buildTimeRail());

  for (const iso of days) {
    const col = document.createElement('div');
    col.className = 'cal-col-track';
    col.dataset.date = iso;
    if (iso === now.isoDate) col.classList.add('is-today');
    if (state.holidays.has(iso)) col.classList.add('is-holiday');
    col.appendChild(buildHourGridLines());
    attachEmptySlotClickCreate(col, { date: iso });

    const layer = document.createElement('div');
    layer.className = 'cal-events-layer';

    const dayEvents = events.filter((ev) => ev.date === iso);
    const positioned = computeOverlapColumns(dayEvents);
    for (const item of positioned) {
      const node = createEventBlock(item, { showRoomTag: true });
      if (node) layer.appendChild(node);
    }

    if (iso === now.isoDate) {
      const nowLine = buildNowLine(now.minutes, true);
      if (nowLine) layer.appendChild(nowLine);
    }

    col.appendChild(layer);
    body.appendChild(col);
  }

  board.appendChild(body);
  container.replaceChildren(board);
}

function renderMonthView(events) {
  const container = $('calCanvas');
  if (state.visibleRooms.size === 0) {
    renderEmptyRoomsNotice(container);
    return;
  }

  const [year, month1] = state.anchorDate.split('-').map(Number);
  const cells = buildMonthMatrix(year, month1 - 1);
  const nowIso = getMadridNowParts().isoDate;

  const eventsByDate = new Map();
  for (const ev of events) {
    if (!eventsByDate.has(ev.date)) eventsByDate.set(ev.date, []);
    eventsByDate.get(ev.date).push(ev);
  }

  const wrap = document.createElement('div');
  wrap.className = 'cal-month-board';

  const headRow = document.createElement('div');
  headRow.className = 'cal-month-head';
  for (const wd of WEEKDAY_SHORT) {
    const cell = document.createElement('div');
    cell.className = 'cal-month-wd';
    cell.textContent = wd;
    headRow.appendChild(cell);
  }
  wrap.appendChild(headRow);

  const grid = document.createElement('div');
  grid.className = 'cal-month-grid';
  const MAX_PILLS = 4;

  for (const cell of cells) {
    const cellEl = document.createElement('div');
    cellEl.className = 'cal-month-cell';
    if (!cell.inMonth) cellEl.classList.add('is-outside');
    if (cell.isWeekend) cellEl.classList.add('is-weekend');
    if (cell.isoDate === nowIso) cellEl.classList.add('is-today');
    if (cell.isoDate === state.anchorDate) cellEl.classList.add('is-selected');

    const holiday = state.holidays.get(cell.isoDate);
    if (holiday) cellEl.classList.add('is-holiday');

    const top = document.createElement('div');
    top.className = 'cal-month-cell-top';

    const dayBtn = document.createElement('button');
    dayBtn.type = 'button';
    dayBtn.className = 'cal-month-daynum';
    dayBtn.textContent = String(cell.dayNumber);
    dayBtn.setAttribute('aria-label', `Abrir día ${formatDateLongEs(cell.isoDate)}`);
    dayBtn.addEventListener('click', () => {
      state.anchorDate = cell.isoDate;
      state.miniMonthDate = cell.isoDate;
      state.view = 'day';
      syncUrlParams();
      updateViewButtons();
      ensureRangeAndRender();
    });
    top.appendChild(dayBtn);

    if (holiday) {
      const holBadge = document.createElement('span');
      holBadge.className = 'cal-month-holiday';
      holBadge.textContent = holiday.name;
      holBadge.title = holiday.name;
      dayBtn.setAttribute('aria-label', dayBtn.getAttribute('aria-label') + ', ' + holiday.name);
      top.appendChild(holBadge);
    }

    cellEl.appendChild(top);

    const list = document.createElement('div');
    list.className = 'cal-month-events';
    const dayEvents = eventsByDate.get(cell.isoDate) || [];
    const shown = dayEvents.slice(0, MAX_PILLS);

    for (const ev of shown) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'cal-month-pill';
      pill.dataset.room = ev.room;
      pill.dataset.kind =
        ev.kind === 'block' ? 'block' : ev.status === 'PENDIENTE' ? 'pending' : 'approved';

      const dot = document.createElement('span');
      dot.className = 'cal-room-dot';
      dot.dataset.room = ev.room;
      dot.setAttribute('aria-hidden', 'true');

      const time = document.createElement('span');
      time.className = 'cal-month-pill-time';
      time.textContent = ev.startTime;

      const label = document.createElement('span');
      label.className = 'cal-month-pill-label';
      label.textContent = ev.title;

      pill.append(dot, time, label);
      pill.title = `${ev.startTime}–${ev.endTime} ${ROOM_BY_KEY[ev.room].shortLabel}: ${ev.title}`;
      pill.setAttribute('aria-label', pill.title);
      pill.addEventListener('click', () => openEventDetail(ev));
      list.appendChild(pill);
    }

    if (dayEvents.length > MAX_PILLS) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'cal-month-more';
      more.textContent = `+${dayEvents.length - MAX_PILLS} más`;
      more.addEventListener('click', () => {
        state.anchorDate = cell.isoDate;
        state.miniMonthDate = cell.isoDate;
        state.view = 'day';
        syncUrlParams();
        updateViewButtons();
        ensureRangeAndRender();
      });
      list.appendChild(more);
    }

    cellEl.appendChild(list);
    grid.appendChild(cellEl);
  }

  wrap.appendChild(grid);
  container.replaceChildren(wrap);
}

function renderAgendaView(events) {
  const container = $('calCanvas');
  if (state.visibleRooms.size === 0) {
    renderEmptyRoomsNotice(container);
    return;
  }

  const range = getViewDateRange('agenda', state.anchorDate);
  const inRange = events.filter((ev) => ev.date >= range.visibleFrom && ev.date <= range.visibleTo);

  const grouped = new Map();
  let cursor = range.visibleFrom;
  while (cursor <= range.visibleTo) {
    const dayEvents = inRange.filter((ev) => ev.date === cursor);
    const holiday = state.holidays.get(cursor);
    if (dayEvents.length > 0 || holiday) {
      grouped.set(cursor, { events: dayEvents, holiday });
    }
    cursor = addDays(cursor, 1);
  }

  if (grouped.size === 0) {
    const empty = document.createElement('div');
    empty.className = 'cal-empty-state';
    const title = document.createElement('strong');
    title.textContent = state.searchQuery.trim()
      ? 'No hay coincidencias en los próximos 14 días'
      : 'Sin ocupaciones programadas en los próximos 14 días';
    const sub = document.createElement('p');
    sub.textContent = state.searchQuery.trim()
      ? 'Prueba con otro apellido, correo o borra el buscador.'
      : 'Cambia de semana o activa «Solicitudes pendientes» para revisar peticiones aún sin aprobar.';
    empty.append(title, sub);
    container.replaceChildren(empty);
    return;
  }

  const nowIso = getMadridNowParts().isoDate;
  const wrap = document.createElement('div');
  wrap.className = 'cal-agenda-list';

  for (const [iso, { events: dayEvents, holiday }] of grouped.entries()) {
    const section = document.createElement('section');
    section.className = 'cal-agenda-day';

    const header = document.createElement('header');
    header.className = 'cal-agenda-day-head';

    const dayHeading = document.createElement('h2');
    dayHeading.textContent = capitalize(formatDateLongEs(iso));
    header.appendChild(dayHeading);

    if (iso === nowIso) {
      const todayBadge = document.createElement('span');
      todayBadge.className = 'cal-agenda-today-tag';
      todayBadge.textContent = 'Hoy';
      header.appendChild(todayBadge);
    }

    if (holiday) {
      const hol = document.createElement('span');
      hol.className = 'cal-agenda-holiday-tag';
      hol.textContent = `Festivo: ${holiday.name}`;
      header.appendChild(hol);
    }

    section.appendChild(header);

    if (dayEvents.length > 0) {
      const list = document.createElement('ul');
      list.className = 'cal-agenda-items';
      list.setAttribute('role', 'list');

      for (const ev of dayEvents) {
        const li = document.createElement('li');
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'cal-agenda-row';
        row.dataset.room = ev.room;
        row.dataset.kind =
          ev.kind === 'block' ? 'block' : ev.status === 'PENDIENTE' ? 'pending' : 'approved';

        const time = document.createElement('span');
        time.className = 'cal-agenda-time';
        time.textContent = `${ev.startTime}–${ev.endTime}`;

        const roomCol = document.createElement('span');
        roomCol.className = 'cal-agenda-room';
        const dot = document.createElement('span');
        dot.className = 'cal-room-dot';
        dot.dataset.room = ev.room;
        dot.setAttribute('aria-hidden', 'true');
        const roomName = document.createElement('strong');
        roomName.textContent = ROOM_BY_KEY[ev.room].shortLabel;
        const roomLoc = document.createElement('small');
        roomLoc.textContent = ROOM_BY_KEY[ev.room].location;
        roomCol.append(dot, roomName, roomLoc);

        const body = document.createElement('span');
        body.className = 'cal-agenda-main';
        const title = document.createElement('strong');
        title.textContent = ev.title;
        body.appendChild(title);
        if (ev.purpose && ev.purpose !== ev.title) {
          const desc = document.createElement('span');
          desc.className = 'cal-agenda-purpose';
          desc.textContent = ev.purpose;
          body.appendChild(desc);
        }

        const meta = document.createElement('span');
        meta.className = 'cal-agenda-meta';
        if (ev.seatTag) {
          const seatPill = document.createElement('span');
          seatPill.className = 'cal-agenda-pill';
          seatPill.textContent = ev.seatTag;
          meta.appendChild(seatPill);
        }
        const statusPill = document.createElement('span');
        statusPill.className = 'cal-agenda-status';
        statusPill.dataset.kind = row.dataset.kind;
        statusPill.textContent =
          ev.kind === 'block'
            ? 'Bloqueo'
            : ev.status === 'PENDIENTE'
              ? 'Pendiente'
              : 'Aprobada';
        meta.appendChild(statusPill);

        row.append(time, roomCol, body, meta);
        row.addEventListener('click', () => openEventDetail(ev));
        li.appendChild(row);
        list.appendChild(li);
      }

      section.appendChild(list);
    }

    wrap.appendChild(section);
  }

  container.replaceChildren(wrap);
}

function renderEmptyRoomsNotice(container) {
  const box = document.createElement('div');
  box.className = 'cal-empty-state';
  const title = document.createElement('strong');
  title.textContent = 'Ningún espacio seleccionado';
  const sub = document.createElement('p');
  sub.textContent = 'Activa al menos un laboratorio en el panel lateral para ver su ocupación.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'primary';
  btn.textContent = 'Mostrar todos los espacios';
  btn.addEventListener('click', () => {
    state.visibleRooms = new Set(CALENDAR_ROOMS.map((r) => r.key));
    syncRoomCheckboxes();
    renderCalendar();
  });
  box.append(title, sub, btn);
  container.replaceChildren(box);
}

function renderSearchBanner(filteredEvents) {
  const bar = $('calSearchStatus');
  if (!bar) return;
  const q = state.searchQuery.trim();
  if (!q) {
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }

  bar.hidden = false;
  const text = document.createElement('span');
  text.textContent =
    filteredEvents.length === 0
      ? `Sin coincidencias para «${q}» en este periodo.`
      : `${filteredEvents.length} ${filteredEvents.length === 1 ? 'coincidencia' : 'coincidencias'} para «${q}» en este periodo.`;

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'admin-suggest-link';
  clearBtn.textContent = 'Limpiar búsqueda';
  clearBtn.addEventListener('click', () => {
    state.searchQuery = '';
    $('calSearch').value = '';
    renderCalendar();
    $('calSearch').focus();
  });

  bar.replaceChildren(text, clearBtn);
}

function renderPrintSheet(filteredEvents) {
  const sheet = $('calPrintSheet');
  if (!sheet) return;
  const range = getViewDateRange(state.view, state.anchorDate);
  const periodEvents = (filteredEvents || [])
    .filter((ev) => ev.date >= range.visibleFrom && ev.date <= range.visibleTo)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.startTime.localeCompare(b.startTime) ||
        a.room.localeCompare(b.room)
    );

  if (!periodEvents.length) {
    const empty = document.createElement('p');
    empty.className = 'cal-print-empty';
    empty.textContent = 'No hay reservas ni bloqueos registrados en este periodo.';
    sheet.replaceChildren(empty);
    return;
  }

  const table = document.createElement('table');
  table.className = 'cal-print-table';
  const thead = document.createElement('thead');
  const headTr = document.createElement('tr');
  const cols = state.view === 'day'
    ? ['Horario', 'Espacio y aula', 'Solicitante / motivo', 'Plazas', 'Estado']
    : ['Fecha', 'Horario', 'Espacio y aula', 'Solicitante / motivo', 'Plazas', 'Estado'];
  for (const label of cols) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    headTr.appendChild(th);
  }
  thead.appendChild(headTr);

  const tbody = document.createElement('tbody');
  for (const ev of periodEvents) {
    const tr = document.createElement('tr');
    const room = ROOM_BY_KEY[ev.room];
    const who =
      ev.kind === 'block'
        ? ev.purpose || 'Bloqueo de mantenimiento o docencia'
        : ev.purpose
          ? `${ev.requesterName} — ${ev.purpose}`
          : ev.requesterName;
    const statusText =
      ev.kind === 'block'
        ? 'Bloqueo'
        : ev.status === 'PENDIENTE'
          ? 'Pendiente'
          : 'Aprobada';
    const values = [
      ...(state.view === 'day' ? [] : [formatDateShortEs(ev.date)]),
      `${ev.startTime}–${ev.endTime}`,
      room ? `${room.shortLabel} (${room.location})` : ev.room,
      who,
      ev.seatTag || 'Sala',
      statusText,
    ];
    for (const val of values) {
      const td = document.createElement('td');
      td.textContent = val;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }

  table.append(thead, tbody);
  sheet.replaceChildren(table);
}

function scrollNowLineIntoView() {
  if (!state.shouldScrollToNow) return;
  const line = $('calCanvas')?.querySelector('.cal-now-line');
  if (!line || typeof line.scrollIntoView !== 'function') return;
  state.shouldScrollToNow = false;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.requestAnimationFrame(() => {
    line.scrollIntoView({
      block: 'center',
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  });
}

function renderCalendar() {
  updateToolbarPeriodTitle();
  updateViewButtons();
  updateSidebarCounts();
  renderMiniCalendar();
  renderNowStrip();

  const filtered = getFilteredEvents();
  renderSearchBanner(filtered);
  renderPrintSheet(filtered);

  if (state.view === 'day') {
    renderDayView(filtered);
    scrollNowLineIntoView();
  } else if (state.view === 'week') {
    renderWeekView(filtered);
    scrollNowLineIntoView();
  } else if (state.view === 'month') {
    renderMonthView(filtered);
  } else {
    renderAgendaView(filtered);
  }
}

function openEventDetail(ev) {
  state.detailEvent = ev;
  const dialog = $('eventDetailDialog');
  const room = ROOM_BY_KEY[ev.room];

  const statusBadge = $('detailStatusBadge');
  if (ev.kind === 'block') {
    statusBadge.dataset.kind = 'block';
    statusBadge.textContent = 'Bloqueo de horario (sala no disponible)';
  } else if (ev.status === 'PENDIENTE') {
    statusBadge.dataset.kind = 'pending';
    statusBadge.textContent = 'Pendiente de aprobación (no autorizada todavía)';
  } else {
    statusBadge.dataset.kind = 'approved';
    statusBadge.textContent = 'Reserva aprobada (autorizada para abrir)';
  }

  $('detailTitle').textContent =
    ev.kind === 'block' ? 'Bloqueo de espacio' : ev.requesterName;

  const body = $('detailBody');
  const frag = document.createDocumentFragment();

  const addField = (label, valueNode) => {
    const item = document.createElement('div');
    item.className = 'cal-detail-item';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (typeof valueNode === 'string') {
      dd.textContent = valueNode;
    } else {
      dd.appendChild(valueNode);
    }
    item.append(dt, dd);
    frag.appendChild(item);
  };

  const spaceWrap = document.createElement('div');
  spaceWrap.className = 'cal-detail-space';
  const spaceTitle = document.createElement('strong');
  spaceTitle.textContent = room.fullName;
  const spaceLoc = document.createElement('span');
  spaceLoc.className = 'cal-detail-muted';
  spaceLoc.textContent = ev.seatTag ? `${room.location} (${ev.seatTag})` : room.location;
  spaceWrap.append(spaceTitle, spaceLoc);
  addField('Espacio y ubicación', spaceWrap);

  const whenWrap = document.createElement('div');
  whenWrap.className = 'cal-detail-space';
  const whenDate = document.createElement('strong');
  whenDate.textContent = capitalize(formatDateLongEs(ev.date));
  const whenHours = document.createElement('span');
  whenHours.className = 'cal-detail-hours';
  whenHours.textContent = `${ev.startTime} – ${ev.endTime} (${formatDurationCompact(ev.startMin, ev.endMin)})`;
  whenWrap.append(whenDate, whenHours);
  addField('Fecha y horario', whenWrap);

  if (ev.kind === 'booking') {
    if (ev.requesterEmail) {
      addField('Correo institucional', createCopyEmailButton(ev.requesterEmail));
    }
    if (ev.purpose) {
      addField('Actividad declarada', ev.purpose);
    }
    if (state.authMode === 'staff') {
      const reviewer = formatReviewerAttribution(ev.raw || {}, state.staffDirectory);
      if (reviewer) addField('Resolución', reviewer);
    }
  } else {
    addField('Motivo', ev.purpose || 'Bloqueo de mantenimiento o docencia');
    if (ev.assignedSeatIds.length > 0) {
      addField('Puestos afectados', ev.assignedSeatIds.join(', '));
    }
  }

  body.replaceChildren(frag);

  const staffLink = $('detailOpenAdminLink');
  const mailtoLink = $('detailMailtoLink');
  const editBtn = $('detailEditBookingBtn');
  const approveBtn = $('detailApproveBookingBtn');
  const cancelBookingBtn = $('detailCancelBookingBtn');

  if (isStaffMode() && ev.kind === 'booking' && ev.raw) {
    const tab = ev.status === 'PENDIENTE' ? 'pending' : 'history';
    const params = new URLSearchParams({ tab });
    if (tab === 'history') {
      if (ev.date) params.set('date', ev.date);
      if (ev.room) params.set('room', ev.room);
      if (ev.requesterEmail) params.set('q', resolvePreferredUgrEmail(ev.requesterEmail, 'institutional'));
    }
    staffLink.href = `admin.html?${params.toString()}`;
    staffLink.hidden = false;

    if (mailtoLink) {
      const href = buildStaffBookingMailto(ev.raw);
      if (href) {
        const pair = getUgrEmailPair(ev.raw.requester_email);
        mailtoLink.href = href;
        mailtoLink.title = pair.hasPair
          ? `Escribir a ambos correos: ${pair.institutional} y ${pair.google}`
          : `Escribir a ${pair.all[0]}`;
        mailtoLink.hidden = false;
      } else {
        mailtoLink.hidden = true;
      }
    }

    const notEnded = isBookingNotEnded(ev.raw);
    const upcoming = isBookingUpcoming(ev.raw);
    editBtn.hidden = !notEnded;
    approveBtn.hidden = !(ev.status === 'PENDIENTE' && notEnded);
    cancelBookingBtn.hidden = !(ev.status === 'APROBADA' && upcoming);
  } else {
    staffLink.hidden = true;
    if (mailtoLink) mailtoLink.hidden = true;
    editBtn.hidden = true;
    approveBtn.hidden = true;
    cancelBookingBtn.hidden = true;
  }

  dialog.showModal();
  $('closeDetailBtn').focus();
}

async function fetchScheduleRange({ force = false } = {}) {
  if (!state.authMode) return;
  const range = getViewDateRange(state.view, state.anchorDate);

  // Añadir cobertura del mes visible en el mini-calendario si coincide con el mismo rango cercano
  let fetchFrom = range.fetchFrom;
  let fetchTo = range.fetchTo;

  const sameLoaded =
    !force &&
    state.loadedRange &&
    state.loadedRange.from <= fetchFrom &&
    state.loadedRange.to >= fetchTo &&
    state.loadedRange.includePending === state.showPending;
  if (sameLoaded) {
    renderCalendar();
    return;
  }

  const seq = ++state.requestSeq;
  state.loading = true;
  const refreshBtn = $('calRefreshBtn');
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    let bookings = [];
    let blocks = [];
    let holidays = [];
    let pendingCount = 0;

    if (state.authMode === 'staff') {
      const statuses = state.showPending ? ['APROBADA', 'PENDIENTE'] : ['APROBADA'];
      const [bookingsRes, pendingCountRes, blocksRes, holidaysRes] = await Promise.all([
        supabase
          .from('bookings')
          .select('*')
          .in('status', statuses)
          .gte('booking_date', fetchFrom)
          .lte('booking_date', fetchTo)
          .order('booking_date', { ascending: true })
          .order('start_time', { ascending: true }),
        supabase
          .from('bookings')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'PENDIENTE')
          .gte('booking_date', fetchFrom)
          .lte('booking_date', fetchTo),
        supabase
          .from('blocks')
          .select('*')
          .gte('block_date', fetchFrom)
          .lte('block_date', fetchTo)
          .order('block_date', { ascending: true })
          .order('start_time', { ascending: true }),
        supabase
          .from('holidays')
          .select('holiday_date, name, scope')
          .eq('active', true)
          .gte('holiday_date', fetchFrom)
          .lte('holiday_date', fetchTo),
      ]);

      if (bookingsRes.error || blocksRes.error || holidaysRes.error) {
        const err = bookingsRes.error || blocksRes.error || holidaysRes.error;
        throw new Error(err.message || 'No se pudo consultar la ocupación.');
      }

      bookings = bookingsRes.data || [];
      blocks = blocksRes.data || [];
      holidays = holidaysRes.data || [];
      pendingCount = pendingCountRes.count || 0;
    } else if (state.authMode === 'concierge') {
      const res = await callConciergeApi(
        {
          action: 'schedule',
          from_date: fetchFrom,
          to_date: fetchTo,
        },
        state.conciergeToken
      );

      if (res.status === 401) {
        clearConciergeSession();
        state.authMode = null;
        state.account = null;
        showLoginView('La sesión ha caducado. Vuelve a iniciar sesión para consultar el calendario.');
        return;
      }

      if (!res.ok || !res.data?.ok) {
        throw new Error(res.data?.error || 'No se pudo cargar la ocupación de salas.');
      }

      bookings = res.data.bookings || [];
      blocks = res.data.blocks || [];
      holidays = res.data.holidays || [];
      pendingCount = Number(res.data.pending_count) || 0;
    }

    if (seq !== state.requestSeq) return;

    state.events = normalizeCalendarEvents(bookings, blocks);
    state.holidays = new Map(holidays.map((h) => [h.holiday_date, h]));
    state.pendingCount = pendingCount;
    state.loadedRange = { from: fetchFrom, to: fetchTo, includePending: state.showPending };
    state.lastFetchAt = Date.now();

    const updatedEl = $('calUpdatedLabel');
    if (updatedEl) {
      updatedEl.textContent = `Actualizado ${madridClock.format(new Date())}`;
      updatedEl.hidden = false;
    }

    setBanner('');
    renderCalendar();
  } catch (err) {
    if (seq !== state.requestSeq) return;
    setBanner(err?.message || 'Error cargando el calendario. Pulsa «Actualizar».', 'error');
  } finally {
    if (seq === state.requestSeq) {
      state.loading = false;
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }
}

function ensureRangeAndRender() {
  fetchScheduleRange({ force: false });
}

function syncRoomCheckboxes() {
  for (const room of CALENDAR_ROOMS) {
    const input = document.querySelector(`[data-room-toggle="${room.key}"]`);
    if (input) input.checked = state.visibleRooms.has(room.key);
  }
}

function closeMobileFiltersIfOpen() {
  const rail = $('calSidebar');
  const toggleBtn = $('calToggleFiltersBtn');
  if (rail && rail.classList.contains('is-open')) {
    rail.classList.remove('is-open');
    toggleBtn?.setAttribute('aria-expanded', 'false');
  }
}

function showLoginView(message = '') {
  state.requestSeq++;
  state.events = [];
  state.loadedRange = null;
  state.loading = false;
  state.detailEvent = null;
  state.pendingMove = null;
  state.pendingCancelEvent = null;
  document.body.classList.remove('is-staff-calendar');
  $('eventDetailDialog').close();
  $('calMoveConfirmDialog')?.close();
  $('calCancelConfirmDialog')?.close();
  staffEditor?.close();
  $('calNewBookingBtn').hidden = true;
  $('calCanvas').replaceChildren();
  $('calNowStrip').replaceChildren();
  $('calSearch').value = state.searchQuery = '';
  $('topbarCalendarActions').hidden = true;
  $('calendarWorkspace').hidden = true;
  $('conciergeLoginSection').hidden = false;
  const errBox = $('conciergeLoginError');
  if (message) {
    errBox.textContent = message;
    errBox.hidden = false;
  } else {
    errBox.hidden = true;
    errBox.textContent = '';
  }
  $('conciergeUsername')?.focus();
}

function showCalendarWorkspace() {
  $('conciergeLoginSection').hidden = true;
  $('calendarWorkspace').hidden = false;
  $('topbarCalendarActions').hidden = false;

  const isStaff = state.authMode === 'staff';
  document.body.classList.toggle('is-staff-calendar', isStaff);
  $('togglePending').closest('li').hidden = !isStaff;
  if (!isStaff) state.showPending = $('togglePending').checked = false;
  $('calAdminLink').hidden = !isStaff;
  $('calPortalLink').hidden = !isStaff;
  $('calNewBookingBtn').hidden = !isStaff;

  const name = state.account?.displayName || 'Personal';
  const sub = isStaff ? state.account?.email || '' : 'Solo lectura';
  $('calAccountName').textContent = name;
  $('calAccountSub').textContent = sub;
  if ($('calAccountMenuName')) $('calAccountMenuName').textContent = name;
  if ($('calAccountMenuSub')) $('calAccountMenuSub').textContent = sub;

  renderUserAvatar($('calAvatarSlot'), $('calAvatarFallback'), {
    avatarUrl: isStaff ? state.account?.avatarUrl || '' : '',
    name,
    email: sub,
  });
}

async function detectInitialSession() {
  if (!configured) {
    $('unconfiguredState').hidden = false;
    $('conciergeLoginSection').hidden = true;
    $('calendarWorkspace').hidden = true;
    return;
  }

  $('unconfiguredState').hidden = true;

  // 1. Comprobar si ya existe sesión Google activa de personal (staff_users)
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const email = session?.user?.email?.trim().toLowerCase() || '';
    if (email && isValidGoUgrEmail(email)) {
      const [{ data: staffRow, error: staffErr }, { data: staffAll }] = await Promise.all([
        supabase.from('staff_users').select('email, display_name').eq('email', email).maybeSingle(),
        supabase.from('staff_users').select('email, display_name'),
      ]);
      if (!staffErr && staffRow) {
        state.authMode = 'staff';
        state.account = {
          displayName:
            staffRow.display_name || getGoogleIdentityDisplayName(session.user) || email,
          email,
          avatarUrl: getSafeGoogleAvatarUrl(session.user),
        };
        if (Array.isArray(staffAll)) {
          state.staffDirectory = Object.fromEntries(
            staffAll
              .filter((s) => s?.email)
              .map((s) => [s.email.toLowerCase(), s.display_name || s.email])
          );
        }
        showCalendarWorkspace();
        await fetchScheduleRange({ force: true });
        return;
      }
    }
  } catch {
    // Continuar comprobando sesión de conserjería
  }

  // 2. Comprobar si existe sesión vigente de conserjería
  const stored = loadStoredConciergeSession();
  if (stored?.token) {
    try {
      const verified = await callConciergeApi({ action: 'verify' }, stored.token);
      if (verified.ok && verified.data?.ok) {
        state.authMode = 'concierge';
        state.conciergeToken = stored.token;
        state.account = {
          displayName: verified.data.account?.display_name || 'Conserjería',
          username: verified.data.account?.username || '',
        };
        showCalendarWorkspace();
        await fetchScheduleRange({ force: true });
        return;
      }
    } catch {
      // Si falla la red al verificar, mostrar acceso con aviso claro
    }
    clearConciergeSession();
  }

  showLoginView();
}

function stepAnchorDate(delta) {
  if (state.view === 'day') {
    state.anchorDate = addDays(state.anchorDate, delta);
  } else if (state.view === 'week') {
    state.anchorDate = addDays(state.anchorDate, delta * 7);
  } else if (state.view === 'month') {
    state.anchorDate = addMonthsIso(state.anchorDate, delta);
  } else {
    state.anchorDate = addDays(state.anchorDate, delta * 14);
  }
  state.miniMonthDate = state.anchorDate;
  syncUrlParams();
  ensureRangeAndRender();
}

function jumpToToday() {
  const today = getMadridNowParts().isoDate;
  state.anchorDate = today;
  state.miniMonthDate = today;
  state.shouldScrollToNow = true;
  syncUrlParams();
  ensureRangeAndRender();
}

function switchView(nextView) {
  if (!VALID_VIEWS.includes(nextView) || state.view === nextView) return;
  state.view = nextView;
  if (nextView === 'day' || nextView === 'week') {
    state.shouldScrollToNow = true;
  }
  syncUrlParams();
  updateViewButtons();
  ensureRangeAndRender();
}

function initToolbarKeyboardFallback() {
  if ('focusGroup' in HTMLElement.prototype) return;
  const bar = $('calToolbar');
  if (!bar) return;
  const items = () =>
    Array.from(bar.querySelectorAll('button:not([hidden]):not(:disabled)'));

  const list = items();
  list.forEach((b, i) => {
    b.tabIndex = i === 0 ? 0 : -1;
  });

  bar.addEventListener('focusin', ({ target }) => {
    const current = items();
    if (!current.includes(target)) return;
    current.forEach((b) => {
      b.tabIndex = b === target ? 0 : -1;
    });
  });

  bar.addEventListener('keydown', (event) => {
    const current = items();
    const idx = current.indexOf(document.activeElement);
    if (idx === -1) return;
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % current.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + current.length) % current.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = current.length - 1;
    if (nextIdx !== -1) {
      event.preventDefault();
      current[nextIdx].focus();
    }
  });
}

function wireEvents() {
  initDialogLightDismissFallback();
  initToolbarKeyboardFallback();

  // Formulario de acceso de conserjería
  $('conciergeLoginForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const userInput = $('conciergeUsername');
    const passInput = $('conciergePassword');
    const submitBtn = $('conciergeLoginSubmit');
    const errBox = $('conciergeLoginError');

    const username = userInput.value.trim().toLowerCase();
    const password = passInput.value;
    errBox.hidden = true;

    if (!username || !password) {
      errBox.textContent = 'Introduce tu usuario y contraseña.';
      errBox.hidden = false;
      (!username ? userInput : passInput).focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Comprobando…';

    try {
      const res = await callConciergeApi({ action: 'login', username, password });
      if (!res.ok || !res.data?.ok || !res.data?.token) {
        errBox.textContent = res.data?.error || 'Usuario o contraseña incorrectos.';
        errBox.hidden = false;
        passInput.value = '';
        passInput.focus();
        return;
      }

      saveConciergeSession({
        token: res.data.token,
        expiresAt: res.data.expires_at,
        account: res.data.account,
      });

      state.authMode = 'concierge';
      state.conciergeToken = res.data.token;
      state.account = {
        displayName: res.data.account?.display_name || 'Conserjería',
        username: res.data.account?.username || username,
      };
      passInput.value = '';
      showCalendarWorkspace();
      await fetchScheduleRange({ force: true });
    } catch {
      errBox.textContent = 'No se pudo conectar con el servidor. Inténtalo de nuevo.';
      errBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Entrar al calendario';
    }
  });

  // Mostrar / ocultar contraseña
  $('togglePasswordBtn')?.addEventListener('click', () => {
    const input = $('conciergePassword');
    const btn = $('togglePasswordBtn');
    const visible = input.type === 'text';
    input.type = visible ? 'password' : 'text';
    btn.setAttribute('aria-pressed', String(!visible));
    btn.textContent = visible ? 'Mostrar' : 'Ocultar';
    input.focus();
  });

  // Cerrar sesión
  $('calLogoutBtn')?.addEventListener('click', async () => {
    if (state.authMode === 'staff' && supabase) {
      await supabase.auth.signOut();
    }
    clearConciergeSession();
    state.authMode = null;
    state.account = null;
    state.events = [];
    state.loadedRange = null;
    $('calAccountMenu')?.removeAttribute('open');
    showLoginView();
  });

  // Navegación del calendario
  $('calTodayBtn')?.addEventListener('click', jumpToToday);
  $('calPrevBtn')?.addEventListener('click', () => stepAnchorDate(-1));
  $('calNextBtn')?.addEventListener('click', () => stepAnchorDate(1));
  $('calRefreshBtn')?.addEventListener('click', () => fetchScheduleRange({ force: true }));
  $('calPrintBtn')?.addEventListener('click', () => window.print());

  document.querySelectorAll('[data-cal-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.calView));
  });

  // Mini-calendario
  $('miniCalPrevBtn')?.addEventListener('click', () => {
    state.miniMonthDate = addMonthsIso(state.miniMonthDate, -1);
    renderMiniCalendar();
  });
  $('miniCalNextBtn')?.addEventListener('click', () => {
    state.miniMonthDate = addMonthsIso(state.miniMonthDate, 1);
    renderMiniCalendar();
  });

  // Filtros de salas
  document.querySelectorAll('[data-room-toggle]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const key = checkbox.dataset.roomToggle;
      if (checkbox.checked) state.visibleRooms.add(key);
      else state.visibleRooms.delete(key);
      renderCalendar();
    });
  });

  // Filtros de visibilidad (aprobadas, bloqueos, pendientes)
  $('toggleApproved')?.addEventListener('change', (e) => {
    state.showApproved = e.currentTarget.checked;
    renderCalendar();
  });
  $('toggleBlocks')?.addEventListener('change', (e) => {
    state.showBlocks = e.currentTarget.checked;
    renderCalendar();
  });
  $('togglePending')?.addEventListener('change', (e) => {
    state.showPending = e.currentTarget.checked;
    fetchScheduleRange({ force: true });
  });

  // Buscador instantáneo
  $('calSearch')?.addEventListener('input', (e) => {
    state.searchQuery = e.currentTarget.value;
    renderCalendar();
  });

  // Drawer de filtros en móvil / tablet
  $('calToggleFiltersBtn')?.addEventListener('click', () => {
    const rail = $('calSidebar');
    const isOpen = rail.classList.toggle('is-open');
    $('calToggleFiltersBtn').setAttribute('aria-expanded', String(isOpen));
  });

  // Cierre y acciones de personal en el diálogo de detalle
  $('closeDetailBtn')?.addEventListener('click', () => $('eventDetailDialog').close());
  $('detailCloseActionBtn')?.addEventListener('click', () => $('eventDetailDialog').close());

  $('calNewBookingBtn')?.addEventListener('click', () => {
    const editor = ensureStaffEditor();
    if (!editor) return;
    const defaultRoom = CALENDAR_ROOMS.find((r) => state.visibleRooms.has(r.key))?.key || 'RADIO';
    editor.openCreate({
      room: defaultRoom,
      date: state.anchorDate,
    });
  });

  $('detailEditBookingBtn')?.addEventListener('click', () => {
    const ev = state.detailEvent;
    if (!isStaffMode() || !ev?.raw) return;
    $('eventDetailDialog').close();
    const editor = ensureStaffEditor();
    if (!editor) return;
    editor.openEdit(ev.raw, {
      reviewerText: formatReviewerAttribution(ev.raw, state.staffDirectory),
    });
  });

  $('detailApproveBookingBtn')?.addEventListener('click', async () => {
    const ev = state.detailEvent;
    if (!isStaffMode() || !ev?.raw) return;
    const btn = $('detailApproveBookingBtn');
    btn.disabled = true;
    btn.textContent = 'Aprobando…';
    try {
      const { error } = await supabase.rpc('resolve_booking', {
        p_booking_id: ev.raw.id,
        p_decision: 'APROBADA',
        p_note: '',
      });
      if (error) throw new Error(error.message);
      $('eventDetailDialog').close();
      let notifyRes = null;
      let notifyError = null;
      try {
        notifyRes = await invokeNotifyBooking(supabase, ev.raw.id);
      } catch (err) {
        notifyError = err instanceof Error ? err : new Error(String(err));
      }
      const fb = formatBookingMutationFeedback({
        actionLabel: 'Reserva aprobada',
        resourceLabel: ROOM_BY_KEY[ev.room]?.fullName || '',
        notifyEmail: true,
        notifyRes,
        notifyError,
      });
      setBanner(fb.message, fb.kind);
      announceLive(fb.message);
      await fetchScheduleRange({ force: true });
    } catch (err) {
      setBanner(err?.message || 'No se pudo aprobar la reserva.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Aprobar';
    }
  });

  $('detailCancelBookingBtn')?.addEventListener('click', () => {
    const ev = state.detailEvent;
    if (!isStaffMode() || !ev?.raw) return;
    $('eventDetailDialog').close();
    openCalendarCancelDialog(ev);
  });

  // Confirmación de movimiento / redimensión en calendario (solo personal)
  $('closeCalMoveBtn')?.addEventListener('click', () => $('calMoveConfirmDialog').close());
  $('calMoveCancelBtn')?.addEventListener('click', () => $('calMoveConfirmDialog').close());
  $('calMoveConfirmDialog')?.addEventListener('close', () => {
    state.pendingMove = null;
  });
  $('calMoveNotifyBtn')?.addEventListener('click', () => commitPendingMove({ notifyEmail: true }));
  $('calMoveSilentBtn')?.addEventListener('click', () => commitPendingMove({ notifyEmail: false }));

  // Confirmación de cancelación desde el calendario (solo personal)
  $('closeCalCancelBtn')?.addEventListener('click', () => $('calCancelConfirmDialog').close());
  $('calCancelBackBtn')?.addEventListener('click', () => $('calCancelConfirmDialog').close());
  $('calCancelConfirmDialog')?.addEventListener('close', () => {
    state.pendingCancelEvent = null;
  });
  $('calCancelForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ev = state.pendingCancelEvent;
    if (!isStaffMode() || !ev?.raw) return;
    const submitBtn = $('calCancelSubmitBtn');
    const backBtn = $('calCancelBackBtn');
    const errBox = $('calCancelError');
    errBox.hidden = true;
    submitBtn.disabled = true;
    backBtn.disabled = true;
    submitBtn.textContent = 'Cancelando…';
    try {
      const { error } = await supabase.rpc('resolve_booking', {
        p_booking_id: ev.raw.id,
        p_decision: 'CANCELADA',
        p_note: $('calCancelReason').value.trim(),
      });
      if (error) throw new Error(error.message);
      $('calCancelConfirmDialog').close();
      let notifyRes = null;
      let notifyError = null;
      try {
        notifyRes = await invokeNotifyBooking(supabase, ev.raw.id);
      } catch (err) {
        notifyError = err instanceof Error ? err : new Error(String(err));
      }
      const fb = formatBookingMutationFeedback({
        actionLabel: 'Reserva cancelada',
        notifyEmail: true,
        notifyRes,
        notifyError,
      });
      setBanner(fb.message, fb.kind);
      announceLive(fb.message);
      await fetchScheduleRange({ force: true });
    } catch (err) {
      errBox.textContent = err?.message || 'No se pudo cancelar la reserva.';
      errBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
      backBtn.disabled = false;
      submitBtn.textContent = 'Confirmar cancelación';
    }
  });

  // Atajos de teclado estilo Google Calendar (cuando el foco no está en un campo de texto)
  document.addEventListener('keydown', (event) => {
    if (!state.authMode || document.querySelector('dialog[open]')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const key = event.key.toLowerCase();
    if (key === 'c' && isStaffMode()) {
      event.preventDefault();
      $('calNewBookingBtn')?.click();
    } else if (key === 't' || key === 'h') {
      event.preventDefault();
      jumpToToday();
    } else if (key === 'd') {
      event.preventDefault();
      switchView('day');
    } else if (key === 'w' || key === 's') {
      event.preventDefault();
      switchView('week');
    } else if (key === 'm') {
      event.preventDefault();
      switchView('month');
    } else if (key === 'a') {
      event.preventDefault();
      switchView('agenda');
    } else if (key === 'j' || event.key === 'ArrowLeft') {
      event.preventDefault();
      stepAnchorDate(-1);
    } else if (key === 'k' || event.key === 'ArrowRight') {
      event.preventDefault();
      stepAnchorDate(1);
    } else if (event.key === '/') {
      event.preventDefault();
      $('calSearch')?.focus();
    }
  });

  // Actualización periódica en segundo plano y reloj de línea actual
  window.setInterval(() => {
    if (!state.authMode || document.visibilityState !== 'visible') return;
    if (state.view === 'day' || state.view === 'week') {
      renderNowStrip();
      const now = getMadridNowParts();
      const pct = ((now.minutes - GRID_START_MIN) / GRID_TOTAL_MIN) * 100;
      document.querySelectorAll('.cal-now-line').forEach((line) => {
        if (now.minutes >= GRID_START_MIN && now.minutes <= GRID_END_MIN) {
          line.style.setProperty('--now-pct', `${pct}%`);
          const pill = line.querySelector('.cal-now-pill');
          if (pill) pill.textContent = now.hm;
        }
      });
    }
  }, 60_000);

  window.setInterval(() => {
    if (!state.authMode || document.visibilityState !== 'visible') return;
    fetchScheduleRange({ force: true });
  }, AUTO_REFRESH_MS);

  document.addEventListener('visibilitychange', () => {
    if (!state.authMode || document.visibilityState !== 'visible') return;
    if (Date.now() - state.lastFetchAt > 2 * 60 * 1000) {
      fetchScheduleRange({ force: true });
    }
  });

  initOfflineBanner({
    onOffline: () =>
      setBanner('Sin conexión a internet. Los datos mostrados pueden no estar actualizados.', 'error'),
    onOnline: () => {
      setBanner('Conexión recuperada. Actualizando calendario…', 'info');
      if (state.authMode) fetchScheduleRange({ force: true });
    },
  });
}

readInitialUrlParams();
wireEvents();
detectInitialSession();
