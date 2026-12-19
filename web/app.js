import { createClient } from './vendor/supabase-js.mjs';
import { CONFIG, isConfigured } from './config.js';
import {
  ROOM_NAMES,
  RESOURCE_LABELS,
  TEACHING_ROOM_ID,
  isPooledRoom,
  getTeachingRoomId,
  isTeachingResourceId,
  isValidGoUgrEmail,
  getAlternativeUgrEmail,
  getGoogleIdentityDisplayName,
  getSafeGoogleAvatarUrl,
  renderUserAvatar,
  addDays,
  mondayOf,
  isWeekendIso,
  normalizeToWeekday,
  computeConsecutiveHours,
  meetsBookingLeadTime,
  classifyShortNoticeBooking,
  isBookingUpcoming,
  buildBookingCancelMailto,
  buildBookingIcs,
  getBookingRoomKey,
  sortHistoryBookings,
  initOfflineBanner,
  readStaffHintEmail,
  writeStaffHintEmail,
  clearStaffHintEmail,
  formatMadridToday,
  formatDateLongEs,
  formatWeekdayShortEs,
  formatDayNumberEs,
  formatDateShortEs,
  formatBookingResourceLabel,
  classifySlotOccupancy,
  formatSlotOccupancyDetail,
  detectSpaceMismatch,
  initDialogLightDismissFallback,
  initAccessibleValidation,
} from './shared.js';
import {
  takeGoogleCallback,
  startGoogleSignIn,
  describeGoogleCallbackError,
  consumeAbandonedGoogleSignIn,
  createGoogleSignInGuard,
} from './google-auth.js';
import { enhanceDateInput } from './calendar-picker.js';
import { createPendingCounter, createPendingSound } from './pending-counter.js';
import { initDecemberEasterEgg } from './december-egg.js';

const $ = (id) => document.getElementById(id);
const demoMode = !isConfigured();
const useDirectGoogle = !demoMode && Boolean(CONFIG.GOOGLE_CLIENT_ID);
// Debe ejecutarse antes de crear el cliente Supabase para que este no intente procesar el fragmento.
const googleCallback = useDirectGoogle ? takeGoogleCallback() : null;
const supabase = demoMode
  ? null
  : createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: true,
      },
    });

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOOKINGS_PAGE_SIZE = 12;

const SPACE_META = {
  RADIO: {
    name: ROOM_NAMES.RADIO,
    location: 'Planta 1, ala B',
    summary: 'Primera planta, ala B. Estudio de locución, edición de audio y grabación con croma.',
    caption: 'Cabina de locución, control de audio y croma.',
    placeholder: 'Ej.: grabación de podcast de asignatura, programa de radio, vídeo en croma…',
    image: 'assets/space-radio.webp',
    alt: 'Cabina y mesa de control del Laboratorio de radio',
    width: 958,
    height: 1128,
    capacity: 1,
  },
  CUALITATIVO1: {
    name: ROOM_NAMES.CUALITATIVO1,
    location: 'Planta 2, aula 27',
    summary: 'Segunda planta, aula 27. Sala para entrevistas y grupos de discusión, con grabación y pantalla de 65".',
    caption: 'Sala de entrevistas y grupos de discusión.',
    placeholder: 'Ej.: grupo de discusión de TFG, entrevista en profundidad de asignatura…',
    image: 'assets/space-cualitativo1.webp',
    alt: 'Grupo reunido alrededor de la mesa del Laboratorio cualitativo 1',
    width: 1440,
    height: 1080,
    capacity: 1,
  },
  CUALITATIVO2: {
    name: ROOM_NAMES.CUALITATIVO2,
    location: 'Planta 2, aula 27',
    summary: 'Segunda planta, aula 27. Equipos Mac con NVivo, ATLAS.ti y DaVinci Resolve.',
    caption: 'NVivo, ATLAS.ti y DaVinci Resolve.',
    placeholder: 'Ej.: análisis cualitativo con NVivo o ATLAS.ti, edición en DaVinci Resolve…',
    groupPlaceholder: 'Ej.: práctica con NVivo o ATLAS.ti de la asignatura Métodos de Investigación…',
    image: 'assets/space-cualitativo2.webp',
    alt: 'Fila de puestos informáticos del Laboratorio cualitativo 2',
    width: 1440,
    height: 1084,
    capacity: 10,
  },
  CUANTITATIVO: {
    name: ROOM_NAMES.CUANTITATIVO,
    location: 'Planta 2, aula 29',
    summary: 'Segunda planta, aula 29. SPSS, Stata, RStudio, Gephi, Orange y encuestas CATI.',
    caption: 'CATI, SPSS, Stata, RStudio, Gephi y Orange.',
    placeholder: 'Ej.: análisis estadístico con SPSS o Stata, práctica de RStudio, encuestas CATI…',
    groupPlaceholder: 'Ej.: práctica con SPSS o Stata de la asignatura Estadística Aplicada…',
    image: 'assets/space-cuantitativo.webp',
    alt: 'Puestos de trabajo con ordenadores y teléfonos del Laboratorio cuantitativo',
    width: 1440,
    height: 1080,
    capacity: 10,
  },
};

function getDemoSampleDate() {
  const today = formatMadridToday();
  let cursor = today;
  for (let i = 0; i < 7; i++) {
    const isoDay = new Date(cursor + 'T00:00:00Z').getUTCDay() || 7;
    if (isoDay >= 1 && isoDay <= 5) return cursor;
    cursor = addDays(cursor, 1);
  }
  return today;
}

function createSyntheticDemoBookings() {
  const sampleDate = getDemoSampleDate();

  const bookings = [
    { id: 'demo-r1', resource_id: 'RADIO', date: sampleDate, start: '10:00', end: '11:00', status: 'APROBADA' },
    { id: 'demo-q1', resource_id: 'CUALITATIVO1', date: sampleDate, start: '12:00', end: '13:00', status: 'APROBADA' },
  ];

  // Ocupación parcial (6 libres), escasa mixta (2 libres: 5 reservadas + 3 bloqueadas) y completa reservada en Cualitativo 2
  for (let i = 1; i <= 4; i++) {
    bookings.push({
      id: `demo-c-part-${i}`,
      resource_id: 'C' + String(i).padStart(2, '0'),
      date: sampleDate,
      start: '10:00',
      end: '11:00',
      status: 'APROBADA',
    });
  }
  for (let i = 1; i <= 5; i++) {
    bookings.push({
      id: `demo-c-low-${i}`,
      resource_id: 'C' + String(i).padStart(2, '0'),
      date: sampleDate,
      start: '11:00',
      end: '12:00',
      status: 'APROBADA',
    });
  }
  for (let i = 1; i <= 10; i++) {
    bookings.push({
      id: `demo-c-full-${i}`,
      resource_id: 'C' + String(i).padStart(2, '0'),
      date: sampleDate,
      start: '12:00',
      end: '13:00',
      status: 'APROBADA',
    });
  }
  for (let i = 1; i <= 3; i++) {
    bookings.push({
      id: `demo-q-part-${i}`,
      resource_id: 'Q' + String(i).padStart(2, '0'),
      date: sampleDate,
      start: '10:00',
      end: '11:00',
      status: 'APROBADA',
    });
  }
  return bookings;
}

function createSyntheticDemoBlocks() {
  const sampleDate = getDemoSampleDate();
  return [
    { id: 'demo-b-r1', target: 'RADIO', seat_ids: null, date: sampleDate, start: '11:00', end: '12:00' },
    { id: 'demo-b-q1', target: 'CUALITATIVO1', seat_ids: null, date: sampleDate, start: '13:00', end: '14:00' },
    {
      id: 'demo-b-c-part',
      target: 'CUALITATIVO2',
      seat_ids: ['C08', 'C09', 'C10'],
      date: sampleDate,
      start: '11:00',
      end: '12:00',
    },
    {
      id: 'demo-b-c-full',
      target: 'CUALITATIVO2',
      seat_ids: null,
      date: sampleDate,
      start: '13:00',
      end: '14:00',
    },
  ];
}

const demoState = {
  bookings: demoMode ? createSyntheticDemoBookings() : [],
  blocks: demoMode ? createSyntheticDemoBlocks() : [],
};

const DEMO_HOLIDAYS = {
  '2026-01-01': 'Año Nuevo',
  '2026-01-02': 'Día de la Toma de Granada',
  '2026-01-06': 'Epifanía del Señor',
  '2026-02-28': 'Día de Andalucía',
  '2026-04-02': 'Jueves Santo',
  '2026-04-03': 'Viernes Santo',
  '2026-05-01': 'Fiesta del Trabajo',
  '2026-06-04': 'Corpus Christi (Granada)',
  '2026-08-15': 'Asunción de la Virgen',
  '2026-10-12': 'Fiesta Nacional de España',
  '2026-11-01': 'Todos los Santos',
  '2026-11-02': 'Todos los Santos (traslado a lunes)',
  '2026-12-06': 'Día de la Constitución Española',
  '2026-12-07': 'Día de la Constitución (traslado a lunes)',
  '2026-12-08': 'Inmaculada Concepción',
  '2026-12-24': 'Vacaciones de Navidad',
  '2026-12-25': 'Navidad',
  '2026-12-26': 'Vacaciones de Navidad',
  '2026-12-27': 'Vacaciones de Navidad',
  '2026-12-28': 'Vacaciones de Navidad',
  '2026-12-29': 'Vacaciones de Navidad',
  '2026-12-30': 'Vacaciones de Navidad',
  '2026-12-31': 'Vacaciones de Navidad',
  '2027-01-01': 'Año Nuevo',
  '2027-01-02': 'Día de la Toma de Granada',
  '2027-01-03': 'Vacaciones de Navidad',
  '2027-01-04': 'Vacaciones de Navidad',
  '2027-01-05': 'Vacaciones de Navidad',
  '2027-01-06': 'Epifanía del Señor',
};

function buildDemoAvailability(requestedDate) {
  const today = formatMadridToday();
  const lastDate = addDays(today, 60);
  let date = requestedDate && ISO_DATE_RE.test(requestedDate) ? requestedDate : today;
  if (date < today) date = today;
  if (date > lastDate) date = lastDate;

  const isoDay = new Date(date + 'T00:00:00Z').getUTCDay() || 7;
  const holidayName = DEMO_HOLIDAYS[date] || null;
  const slots = [];

  if (isoDay >= 1 && isoDay <= 5 && !holidayName) {
    const rooms = [
      { room: 'RADIO', ids: ['RADIO'] },
      { room: 'CUALITATIVO1', ids: ['CUALITATIVO1'] },
      { room: 'CUALITATIVO2', ids: Array.from({ length: 10 }, (_, i) => 'C' + String(i + 1).padStart(2, '0')) },
      { room: 'CUANTITATIVO', ids: Array.from({ length: 10 }, (_, i) => 'Q' + String(i + 1).padStart(2, '0')) },
    ];
    for (let h = 8; h < 21; h++) {
      const start = String(h).padStart(2, '0') + ':00';
      const end = String(h + 1).padStart(2, '0') + ':00';
      if (!meetsBookingLeadTime(date, start)) continue;
      for (const r of rooms) {
        const available = [];
        let bookedCount = 0;
        let blockedCount = 0;
        const teachingId = getTeachingRoomId(r.room);
        for (const id of r.ids) {
          const isBlocked = demoState.blocks.some(
            (bl) =>
              bl.date === date &&
              bl.start < end &&
              start < bl.end &&
              (bl.target === id || bl.target === r.room) &&
              (!bl.seat_ids || bl.seat_ids.includes(id))
          );
          if (isBlocked) {
            blockedCount++;
            continue;
          }
          const isBooked = demoState.bookings.some(
            (b) =>
              b.status === 'APROBADA' &&
              (b.resource_id === id || (teachingId && b.resource_id === teachingId)) &&
              b.date === date &&
              b.start < end &&
              start < b.end
          );
          if (isBooked) {
            bookedCount++;
            continue;
          }
          available.push(id);
        }
        slots.push({
          room: r.room,
          date,
          start,
          end,
          available,
          booked_count: bookedCount,
          blocked_count: blockedCount,
          whole_room_available: isPooledRoom(r.room) && available.length === r.ids.length,
        });
      }
    }
  }
  return {
    date,
    today,
    last_date: lastDate,
    can_request_whole_room: true,
    holiday_name: holidayName,
    holidays: DEMO_HOLIDAYS,
    slots,
  };
}

function readInitialUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room');
  const date = params.get('date');
  return {
    room: room && SPACE_META[room] ? room : '',
    date: date && ISO_DATE_RE.test(date) ? date : '',
    showingBookings: params.get('vista') === 'mis-reservas',
  };
}

const initialUrl = readInitialUrlParams();

const state = {
  selectedRoom: initialUrl.room,
  date: initialUrl.date,
  loadedDate: '',
  loadingSlots: false,
  today: '',
  lastDate: '',
  holidayName: '',
  holidays: {},
  slots: [],
  activeSlot: null,
  selectedResource: '',
  selectedSeatCount: 1,
  lastSubmittedPurpose: '',
  reuseLastPurposeOnce: false,
  withdrawTarget: null,
  canRequestWholeRoom: false,
  loadSeq: 0,
  userEmail: '',
  userName: '',
  showingBookings: initialUrl.showingBookings,
  bookingsLoadSeq: 0,
  staffCheckSeq: 0,
};

function syncUrlState({ push = false } = {}) {
  const current = new URLSearchParams(window.location.search);
  if (current.has('code') || current.has('error')) return;
  const next = new URLSearchParams();
  if (state.showingBookings) {
    next.set('vista', 'mis-reservas');
  } else if (state.selectedRoom) {
    next.set('room', state.selectedRoom);
    if (state.date) next.set('date', state.date);
  }
  const query = next.toString();
  const target = query ? `${window.location.pathname}?${query}` : window.location.pathname;
  const currentFull = `${window.location.pathname}${window.location.search}`;
  if (target === currentFull) return;
  if (push) {
    window.history.pushState(null, '', target);
  } else {
    window.history.replaceState(null, '', target);
  }
}

function setStatus(message, kind = 'info') {
  const el = $('status');
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.dataset.kind = kind;
  el.textContent = message;
}

function clampDate(iso, direction = 1) {
  let candidate = normalizeToWeekday(iso, direction);
  if (!state.today || !state.lastDate) return candidate;
  const minW = normalizeToWeekday(state.today, 1);
  const maxW = normalizeToWeekday(state.lastDate, -1);
  if (candidate < minW) candidate = minW;
  if (candidate > maxW) candidate = maxW;
  return candidate;
}

function nextWeekdayAfter(iso) {
  let cursor = addDays(iso, 1);
  for (let i = 0; i < 30; i++) {
    const isoDay = new Date(cursor + 'T00:00:00Z').getUTCDay() || 7;
    if (isoDay >= 1 && isoDay <= 5 && !state.holidays[cursor]) return clampDate(cursor);
    cursor = addDays(cursor, 1);
  }
  return clampDate(cursor);
}

function getCleanRedirectUrl() {
  return window.location.origin + window.location.pathname;
}

function showAuthGate(message = '', kind = 'info') {
  state.userEmail = '';
  state.userName = '';
  state.loadedDate = '';
  state.loadingSlots = false;
  state.slots = [];
  $('topbarSession').hidden = true;
  $('accountMenu').open = false;
  hideStaffLink({ clearHint: true });
  state.canRequestWholeRoom = false;
  $('authGate').hidden = false;
  $('spacePicker').hidden = true;
  $('appContent').hidden = true;
  $('myBookingsPanel').hidden = true;
  $('homeLink')?.removeAttribute('aria-current');
  $('myBookingsLink').removeAttribute('aria-current');
  clearMyBookings();
  googleLoginGuard.clear();
  document.title = 'Reservas de laboratorios | PoliSocioLAB (UGR)';
  if ($('requestDialog').open) $('requestDialog').close();
  setStatus(message, kind);
}

function renderActiveView({ focusHeading = false } = {}) {
  const hasRoom = Boolean(state.selectedRoom && SPACE_META[state.selectedRoom]);
  $('authGate').hidden = true;
  $('myBookingsPanel').hidden = !state.showingBookings;
  const homeLink = $('homeLink');
  const bookingsLink = $('myBookingsLink');
  if (state.showingBookings) {
    homeLink?.removeAttribute('aria-current');
    bookingsLink.setAttribute('aria-current', 'page');
    $('spacePicker').hidden = true;
    $('appContent').hidden = true;
    document.title = 'Mis reservas | PoliSocioLAB (UGR)';
    if (focusHeading) $('myBookingsTitle').focus();
    return;
  }
  bookingsLink.removeAttribute('aria-current');
  if (!hasRoom) {
    homeLink?.setAttribute('aria-current', 'page');
  } else {
    homeLink?.removeAttribute('aria-current');
  }
  $('spacePicker').hidden = hasRoom;
  $('appContent').hidden = !hasRoom;

  if (hasRoom) {
    updateRoomHeader();
    updateRoomRailMeta();
    const switcher = $('roomSwitcher');
    scrollStripChildIntoView(
      switcher,
      switcher?.querySelector(`.room-tab[data-room="${state.selectedRoom}"]`)
    );
    if (state.date && state.loadedDate === state.date && !state.loadingSlots) {
      renderWeek();
      renderSelectedRoomSlots();
    } else {
      if (state.date) $('selectedDate').textContent = formatDateLongEs(state.date);
      renderSlotsSkeleton();
    }
    if (focusHeading) $('detailSpaceTitle').focus();
  } else {
    document.title = 'Reservas de laboratorios | PoliSocioLAB (UGR)';
    if (focusHeading) $('spacePickerTitle').focus();
  }
}

function showAppForUser(email, fullName = '', avatarUrl = '') {
  state.userEmail = email;
  state.userName = fullName;
  const displayName = fullName || email;
  const displaySub = fullName ? email : 'Cuenta UGR verificada';
  $('sessionName').textContent = displayName;
  $('sessionEmail').textContent = displaySub;
  if ($('sessionMenuName')) $('sessionMenuName').textContent = displayName;
  if ($('sessionMenuEmail')) $('sessionMenuEmail').textContent = displaySub;
  renderUserAvatar($('sessionAvatarSlot'), $('sessionAvatarFallback'), {
    avatarUrl,
    name: fullName,
    email,
  });
  if (!demoMode && readStaffHintEmail() === email) {
    $('staffPanelLink').hidden = false;
  }
  $('topbarSession').hidden = false;
  renderActiveView();
}

function renderSlotsSkeleton() {
  const summary = $('slotsSummary');
  summary.textContent = '';
  summary.hidden = true;
  const box = $('spaceSlots');
  box.setAttribute('aria-busy', 'true');
  box.replaceChildren();
  for (let i = 0; i < 6; i++) {
    const row = document.createElement('div');
    row.className = 'skeleton-row';
    for (let j = 0; j < 3; j++) {
      const bar = document.createElement('div');
      bar.className = 'skeleton-bar';
      row.appendChild(bar);
    }
    box.appendChild(row);
  }
}

function fillSeatMeterCells(container, occupancy) {
  container.replaceChildren();
  const { total, freeCount, bookedCount, blockedCount } = occupancy;
  const isLow = freeCount > 0 && freeCount <= 3;
  const bookedEnd = freeCount + bookedCount;
  const blockedStart = Math.max(freeCount, total - blockedCount);

  for (let i = 0; i < total; i++) {
    const cell = document.createElement('span');
    cell.className = 'seat-cell';
    if (i < freeCount) {
      if (isLow) cell.classList.add('is-low');
      cell.dataset.tooltip = 'Plaza libre';
    } else if (i >= blockedStart) {
      cell.classList.add('is-blocked');
      cell.dataset.tooltip = 'Plaza bloqueada';
    } else if (i < bookedEnd) {
      cell.classList.add('is-used');
      cell.dataset.tooltip = 'Plaza reservada';
    } else {
      cell.classList.add('is-used');
      cell.dataset.tooltip = 'Plaza ocupada';
    }
    container.appendChild(cell);
  }
}

function updateRoomRailMeta() {
  for (const roomKey of Object.keys(SPACE_META)) {
    const btn = document.querySelector(`.room-tab[data-room="${roomKey}"]`);
    if (btn) {
      btn.setAttribute('aria-pressed', roomKey === state.selectedRoom ? 'true' : 'false');
    }
  }
}

function updateRoomHeader() {
  const meta = SPACE_META[state.selectedRoom];
  if (!meta) return;
  $('detailSpaceTitle').textContent = meta.name;
  const detailImage = $('detailSpaceImg');
  detailImage.width = meta.width;
  detailImage.height = meta.height;
  detailImage.alt = meta.alt;
  detailImage.src = meta.image;
  $('detailSpaceLocation').textContent = meta.location;
  $('detailSpaceCaption').textContent = meta.caption;
  const roomInfo = document.querySelector(`.space-card [data-room-info="${state.selectedRoom}"]`);
  const detailInfo = $('detailSpaceInfo');
  detailInfo.href = roomInfo.href;
  detailInfo.setAttribute('aria-label', roomInfo.getAttribute('aria-label'));
  document.title = `${meta.name} | PoliSocioLAB (UGR)`;
}

function renderWeek() {
  const wrap = $('week');
  wrap.replaceChildren();
  if (!state.date) return;

  const minWeekday = normalizeToWeekday(state.today, 1);
  const maxWeekday = normalizeToWeekday(state.lastDate, -1);
  const first = mondayOf(state.date);
  for (let i = 0; i < 5; i++) {
    const d = addDays(first, i);
    const holidayName = state.holidays[d] || '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = holidayName ? 'day-btn is-holiday' : 'day-btn';
    btn.disabled = d < minWeekday || d > maxWeekday;
    if (holidayName) btn.title = `Festivo: ${holidayName}`;
    if (d === state.date) btn.setAttribute('aria-current', 'date');
    btn.setAttribute(
      'aria-label',
      holidayName
        ? `${formatDateLongEs(d)} (festivo: ${holidayName})`
        : formatDateLongEs(d)
    );

    const wd = document.createElement('small');
    wd.textContent = formatWeekdayShortEs(d);
    const num = document.createElement('strong');
    num.textContent = formatDayNumberEs(d);
    btn.append(wd, num);

    btn.addEventListener('click', () => loadDay(d));
    wrap.appendChild(btn);
  }

  const activeDay = wrap.querySelector('.day-btn[aria-current="date"]');
  if (activeDay && wrap.scrollWidth > wrap.clientWidth + 1) {
    const outRight = activeDay.offsetLeft + activeDay.offsetWidth > wrap.scrollLeft + wrap.clientWidth;
    const outLeft = activeDay.offsetLeft < wrap.scrollLeft;
    if (outRight || outLeft) {
      scrollStripChildIntoView(wrap, activeDay);
    }
  }

  $('selectedDate').textContent = formatDateLongEs(state.date);
  $('date').value = state.date;
  $('date').min = minWeekday;
  $('date').max = maxWeekday;
  datePicker.sync();
  $('today').hidden = isWeekendIso(state.today);
  $('prev').disabled = first <= mondayOf(minWeekday);
  $('next').disabled = addDays(first, 7) > maxWeekday;
}

function buildSeatMeter(occupancy) {
  const meter = document.createElement('div');
  meter.className = 'seat-meter';
  meter.setAttribute('role', 'img');
  const detail = formatSlotOccupancyDetail(occupancy);
  meter.setAttribute(
    'aria-label',
    detail
      ? `${occupancy.freeCount} de ${occupancy.total} plazas libres (${detail})`
      : `${occupancy.freeCount} de ${occupancy.total} plazas libres`
  );
  fillSeatMeterCells(meter, occupancy);
  return meter;
}

function renderSelectedRoomSlots() {
  const box = $('spaceSlots');
  box.removeAttribute('aria-busy');
  box.replaceChildren();
  const roomKey = state.selectedRoom;
  if (!roomKey) return;

  const list = state.slots.filter((s) => s.room === roomKey);
  const isCapacityPool = isPooledRoom(roomKey);

  const isToday = state.date === state.today;
  const isoDay = state.date ? new Date(state.date + 'T00:00:00Z').getUTCDay() || 7 : 1;
  const isTodayEnded = !list.length && !state.holidayName && isoDay <= 5 && isToday;

  const summary = $('slotsSummary');
  summary.hidden = isTodayEnded || (list.length > 0 && !isCapacityPool);
  summary.textContent = list.length
    ? isCapacityPool
      ? 'Hasta 10 plazas por franja'
      : ''
    : state.holidayName
      ? `Festivo: ${state.holidayName}`
      : isTodayEnded
        ? ''
        : 'Cerrado este día';

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('strong');
    title.textContent = state.holidayName
      ? `Festivo: ${state.holidayName}`
      : isTodayEnded
        ? 'No quedan franjas disponibles para hoy'
        : 'Cerrado este día';
    empty.appendChild(title);
    if (!isTodayEnded) {
      const copy = document.createElement('p');
      copy.textContent = state.holidayName
        ? 'Los laboratorios permanecen cerrados los días festivos en Granada.'
        : 'Los laboratorios abren de lunes a viernes, de 08:00 a 21:00.';
      empty.appendChild(copy);
    }

    if (state.date && state.lastDate && state.date < state.lastDate) {
      const nextDate = nextWeekdayAfter(state.date);
      if (nextDate !== state.date) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'primary';
        jumpBtn.textContent = `Ver ${formatDateShortEs(nextDate)}`;
        jumpBtn.addEventListener('click', () => loadDay(nextDate));
        empty.appendChild(jumpBtn);
      }
    }
    box.appendChild(empty);
    return;
  }

  const ul = document.createElement('ul');
  ul.className = 'slot-list';

  for (const slot of list) {
    const li = document.createElement('li');
    const capacity = isCapacityPool ? 10 : 1;
    const occupancy = classifySlotOccupancy(slot, capacity);
    const { freeCount, state: slotState } = occupancy;
    li.className = freeCount
      ? 'slot-row'
      : slotState === 'BLOQUEADO'
        ? 'slot-row is-full is-blocked'
        : 'slot-row is-full';

    const timeEl = document.createElement('div');
    timeEl.className = 'slot-time';
    timeEl.textContent = `${slot.start} – ${slot.end}`;

    const visualEl = document.createElement('div');
    visualEl.className = 'slot-visual';
    if (isCapacityPool) {
      visualEl.appendChild(buildSeatMeter(occupancy));
    } else {
      const bar = document.createElement('div');
      bar.className = 'room-bar';
      const track = document.createElement('span');
      track.className = freeCount
        ? 'room-bar-track'
        : slotState === 'BLOQUEADO'
          ? 'room-bar-track is-blocked'
          : 'room-bar-track is-full';
      track.dataset.tooltip = freeCount
        ? 'Libre'
        : slotState === 'BLOQUEADO'
          ? 'Bloqueado'
          : slotState === 'RESERVADO'
            ? 'Reservado'
            : 'Ocupado';
      track.setAttribute('aria-hidden', 'true');
      bar.appendChild(track);
      visualEl.appendChild(bar);
    }

    const capEl = document.createElement('div');
    capEl.className = 'slot-capacity';
    if (isCapacityPool) {
      capEl.textContent = freeCount ? `${freeCount} / 10 plazas` : '0 / 10 plazas';
      if (freeCount === 0) capEl.classList.add('is-full');
      else if (freeCount <= 3) capEl.classList.add('is-low');
    } else {
      capEl.textContent = freeCount ? 'Libre' : 'No disponible';
      if (!freeCount) capEl.classList.add('is-full');
    }

    const actionEl = document.createElement('div');
    actionEl.className = 'slot-action';
    if (!freeCount) {
      const tag = document.createElement('span');
      tag.className = 'status-tag';
      if (slotState === 'BLOQUEADO') {
        tag.dataset.state = 'BLOQUEADO';
        tag.textContent = 'Bloqueado';
      } else if (slotState === 'RESERVADO') {
        tag.dataset.state = 'RESERVADO';
        tag.textContent = 'Reservado';
      } else {
        tag.dataset.state = 'COMPLETO';
        tag.textContent = isCapacityPool ? 'Sin plazas' : 'Ocupado';
      }
      actionEl.appendChild(tag);
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'primary';
      btn.textContent = 'Solicitar';
      btn.setAttribute(
        'aria-label',
        `Solicitar ${ROOM_NAMES[roomKey]} de ${slot.start} a ${slot.end}`
      );
      btn.addEventListener('click', () => openRequestDialog(slot));
      actionEl.appendChild(btn);
    }

    li.append(timeEl, visualEl, capEl, actionEl);
    ul.appendChild(li);
  }

  box.appendChild(ul);

  const allSlotsFull = list.every((s) => !(Array.isArray(s.available) && s.available.length > 0));
  if (allSlotsFull && state.date && state.lastDate && state.date < state.lastDate) {
    const nextDate = nextWeekdayAfter(state.date);
    if (nextDate !== state.date) {
      const fullBar = document.createElement('div');
      fullBar.className = 'slot-full-footer';
      const note = document.createElement('span');
      note.textContent = 'Todas las franjas de este día están ocupadas.';
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.textContent = `Ir al próximo día laborable (${formatDateShortEs(nextDate)})`;
      jumpBtn.addEventListener('click', () => loadDay(nextDate));
      fullBar.append(note, jumpBtn);
      box.appendChild(fullBar);
    }
  }
}

function scrollStripChildIntoView(container, child) {
  if (!container || !child || container.scrollWidth <= container.clientWidth + 1) return;
  const target = child.offsetLeft - (container.clientWidth - child.offsetWidth) / 2;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  container.scrollTo({ left: Math.max(0, target), behavior: reduceMotion ? 'auto' : 'smooth' });
}

function selectRoom(roomKey, { pushHistory = false, focusHeading = false } = {}) {
  if (!SPACE_META[roomKey]) return;
  state.selectedRoom = roomKey;
  renderActiveView({ focusHeading });
  const switcher = $('roomSwitcher');
  const activeTab = switcher?.querySelector(`.room-tab[data-room="${roomKey}"]`);
  scrollStripChildIntoView(switcher, activeTab);
  syncUrlState({ push: pushHistory });
  if (!state.loadingSlots && (!state.loadedDate || (state.date && state.loadedDate !== state.date))) {
    loadDay(state.date || '');
  }
}

function showSpacePicker({ pushHistory = true, focusHeading = true } = {}) {
  if (state.showingBookings) clearMyBookings();
  state.showingBookings = false;
  state.selectedRoom = '';
  renderActiveView({ focusHeading });
  syncUrlState({ push: pushHistory });
}

function formatDateCompactEs(iso) {
  if (!ISO_DATE_RE.test(String(iso || ''))) return iso;
  const formatted = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(iso + 'T00:00:00Z'))
    .replace(/[.,]/g, '');
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function updatePurposeCounter() {
  const input = $('purpose');
  input.setCustomValidity('');
  $('purposeCounter').textContent = `${input.value.length} / 400`;
  updatePurposeMismatch();
}

function updatePurposeMismatch() {
  const box = $('purposeMismatch');
  if (!box) return;
  const slot = state.activeSlot;
  const mismatch = slot ? detectSpaceMismatch(slot.room, $('purpose').value) : null;
  const textEl = $('purposeMismatchText');
  const switchBtn = $('purposeMismatchSwitchBtn');
  const switchLabel = $('purposeMismatchSwitchLabel');
  if (!mismatch) {
    box.hidden = true;
    textEl.replaceChildren();
    if (switchLabel) switchLabel.textContent = '';
    delete switchBtn.dataset.targetRoom;
    return;
  }
  textEl.replaceChildren();
  const roomName = mismatch.suggestedRoomName || '';
  const idx = roomName ? mismatch.reason.indexOf(roomName) : -1;
  if (idx >= 0) {
    const before = mismatch.reason.slice(0, idx);
    const after = mismatch.reason.slice(idx + roomName.length);
    const strong = document.createElement('strong');
    strong.textContent = roomName;
    textEl.append(document.createTextNode(before), strong, document.createTextNode(after));
  } else {
    textEl.textContent = mismatch.reason;
  }
  const actionText = `Cambiar a ${mismatch.suggestedRoomName}`;
  if (switchLabel) {
    switchLabel.textContent = actionText;
  } else {
    switchBtn.textContent = actionText;
  }
  const wasHidden = box.hidden;
  switchBtn.dataset.targetRoom = mismatch.suggestedRoom;
  box.hidden = false;
  if (wasHidden && typeof box.scrollIntoView === 'function') {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    box.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }
}

function updateRequestScheduleSummary() {
  const slot = state.activeSlot;
  if (!slot) return;
  const isCapacityPool = isPooledRoom(slot.room);
  const seatCount = isCapacityPool && state.canRequestWholeRoom ? state.selectedSeatCount : 1;
  const wholeRoom = isCapacityPool && state.canRequestWholeRoom && slot.whole_room_available && seatCount === 10;

  const hours = Math.max(1, Number($('duration').value) || 1);
  const startHour = Number(slot.start.slice(0, 2));
  const endTime = Number.isFinite(startHour)
    ? `${String(startHour + hours).padStart(2, '0')}:${slot.start.slice(3, 5)}`
    : slot.end;

  $('requestSummaryDate').textContent = formatDateCompactEs(slot.date);
  $('requestSummaryRange').textContent = `${slot.start}–${endTime} (${hours} h)`;

  const canPickSeats =
    state.canRequestWholeRoom && isCapacityPool && slot.available.length > 1;
  const capLabelEl = $('requestSummaryCapLabel');
  if (capLabelEl) {
    capLabelEl.textContent = isCapacityPool && !wholeRoom ? 'Disponibilidad' : 'Modalidad';
  }
  const capEl = $('requestSummaryCapacity');
  capEl.replaceChildren();
  if (wholeRoom) {
    capEl.textContent = 'Sala completa (10)';
  } else if (isCapacityPool && canPickSeats) {
    const free = document.createElement('span');
    free.className = 'dialog-schedule-free';
    free.textContent = `${slot.available.length}/10 libres`;
    capEl.append(free);
  } else if (isCapacityPool) {
    const main = document.createTextNode('1 plaza ');
    const free = document.createElement('span');
    free.className = 'dialog-schedule-free';
    free.textContent = `(${slot.available.length}/10 libres)`;
    capEl.append(main, free);
  } else {
    capEl.textContent = 'Sala completa';
  }
}

function updateDurationSelect() {
  const slot = state.activeSlot;
  if (!slot || !state.selectedResource) return;

  const prevValue = $('duration').value;
  const opts = computeConsecutiveHours(
    state.slots,
    slot.room,
    slot.start,
    state.selectedResource,
    6,
    state.selectedSeatCount
  );
  const select = $('duration');
  select.replaceChildren();

  for (const item of opts) {
    const opt = document.createElement('option');
    opt.value = String(item.hours);
    opt.textContent = item.label;
    select.appendChild(opt);
  }
  if (opts.some((item) => String(item.hours) === prevValue)) {
    select.value = prevValue;
  }
  updateRequestScheduleSummary();
}

function setSelectedSeatCount(rawCount) {
  const slot = state.activeSlot;
  if (!slot) return;
  const isCapacityPool = isPooledRoom(slot.room);
  const maxSeats = isCapacityPool && state.canRequestWholeRoom ? Math.max(1, slot.available.length) : 1;
  const parsed = Number.parseInt(String(rawCount), 10);
  const next = Number.isFinite(parsed) ? Math.min(maxSeats, Math.max(1, parsed)) : 1;
  state.selectedSeatCount = next;

  const input = $('seatCountInput');
  if (input) {
    input.min = '1';
    input.max = String(maxSeats);
    input.value = String(next);
  }
  if ($('seatCountUnit')) {
    $('seatCountUnit').textContent = next === 1 ? 'plaza' : 'plazas';
  }
  if ($('seatDecBtn')) $('seatDecBtn').disabled = next <= 1;
  if ($('seatIncBtn')) $('seatIncBtn').disabled = next >= maxSeats;

  const wholeBtn = $('seatWholeRoomBtn');
  if (wholeBtn) {
    const canWhole = isCapacityPool && state.canRequestWholeRoom && slot.whole_room_available && maxSeats === 10;
    wholeBtn.hidden = !canWhole;
    wholeBtn.setAttribute('aria-pressed', canWhole && next === 10 ? 'true' : 'false');
  }
  if ($('seatStepperHint')) {
    $('seatStepperHint').textContent =
      next === 10 && slot.whole_room_available
        ? 'Sala completa para docencia (10 de 10 plazas).'
        : `Hasta ${maxSeats} plazas disponibles en esta franja.`;
  }

  updateRequestMode();
}

function updateRequestMode() {
  const slot = state.activeSlot;
  const meta = SPACE_META[slot.room];
  const isCapacityPool = isPooledRoom(slot.room);
  const seatCount = isCapacityPool && state.canRequestWholeRoom ? state.selectedSeatCount : 1;
  const wholeRoom = isCapacityPool && state.canRequestWholeRoom && slot.whole_room_available && seatCount === 10;
  state.selectedResource = wholeRoom
    ? getTeachingRoomId(slot.room)
    : isCapacityPool
      ? slot.room
      : slot.available[0];

  if (meta) {
    $('requestSpaceName').textContent = meta.name;
    const locEl = $('requestSpaceLocation');
    if (locEl) {
      locEl.textContent = meta.location || '';
      locEl.hidden = !meta.location;
    }
    $('submitRequest').textContent = 'Solicitar';
  }

  if ($('purposeHint')) {
    $('purposeHint').textContent = wholeRoom || seatCount > 1
      ? 'Asignatura o actividad del grupo.'
      : 'Actividad, práctica o asignatura.';
  }
  $('purpose').placeholder =
    wholeRoom || seatCount > 1
      ? meta?.groupPlaceholder || meta?.placeholder || ''
      : meta?.placeholder || '';
  $('requestError').hidden = true;
  updateDurationSelect();
  updatePurposeMismatch();
}

function resetRequestDialogMode() {
  const composer = $('requestComposer');
  const receipt = $('requestReceipt');
  const stateTag = $('requestTitleState');
  if (composer) composer.hidden = false;
  if (receipt) receipt.hidden = true;
  if (stateTag) stateTag.hidden = true;
  $('requestTitle').textContent = 'Solicitar reserva';
}

function showRequestReceipt({ slot, created, hours, seatCount, wholeRoom, purpose }) {
  const composer = $('requestComposer');
  const receipt = $('requestReceipt');
  const stateTag = $('requestTitleState');
  if (!composer || !receipt) return;

  const targetEmail = created.requester_email || state.userEmail || '';
  const altEmail = getAlternativeUgrEmail(targetEmail);
  const bookingDate = created.date || slot.date;
  const startTime = created.start || slot.start;
  const endTime = created.end || slot.end;
  const meta = SPACE_META[slot.room];
  const shortNotice = classifyShortNoticeBooking(bookingDate, state.today || formatMadridToday());

  $('requestTitle').textContent = 'Solicitud enviada';
  if (stateTag) stateTag.hidden = false;
  $('receiptStatusTitle').textContent = 'Tu reserva aún no está confirmada';

  const statusBody = $('receiptStatusBody');
  statusBody.replaceChildren();
  const makeEmailNode = (addr) => {
    const span = document.createElement('span');
    span.className = 'receipt-email';
    span.textContent = addr;
    return span;
  };
  if (shortNotice) {
    statusBody.append(
      document.createTextNode(
        'Al ser para hoy, es posible que no podamos revisarla y aprobarla a tiempo. Espera el correo de confirmación en '
      ),
      makeEmailNode(targetEmail)
    );
    if (altEmail) {
      statusBody.append(document.createTextNode(' o en '), makeEmailNode(altEmail));
    }
    statusBody.append(document.createTextNode(' antes de acudir al laboratorio.'));
  } else {
    statusBody.append(
      document.createTextNode('El personal debe revisarla antes. Recibirás un correo en '),
      makeEmailNode(targetEmail)
    );
    if (altEmail) {
      statusBody.append(document.createTextNode(' y en '), makeEmailNode(altEmail));
    }
    statusBody.append(
      document.createTextNode(' cuando se apruebe; no acudas al laboratorio hasta recibirlo.')
    );
  }

  $('receiptSpaceName').textContent = meta?.name || created.resource_label || ROOM_NAMES[slot.room] || '';
  const locEl = $('receiptSpaceLocation');
  if (locEl) {
    locEl.textContent = meta?.location || '';
    locEl.hidden = !meta?.location;
  }

  const longDate = formatDateLongEs(bookingDate);
  $('receiptDate').textContent = longDate ? longDate.charAt(0).toUpperCase() + longDate.slice(1) : bookingDate;
  $('receiptHours').textContent = `${startTime} – ${endTime} (${hours} h)`;

  const seatsRow = $('receiptSeatsRow');
  const seatsEl = $('receiptSeats');
  if (seatsRow && seatsEl) {
    if (isPooledRoom(slot.room)) {
      seatsEl.textContent = wholeRoom
        ? 'Sala completa (10 plazas)'
        : seatCount > 1
          ? `${seatCount} plazas`
          : '1 plaza';
      seatsRow.hidden = false;
    } else {
      seatsEl.textContent = '';
      seatsRow.hidden = true;
    }
  }

  const purposeRow = $('receiptPurposeRow');
  const purposeEl = $('receiptPurpose');
  if (purposeRow && purposeEl) {
    purposeEl.textContent = purpose || '';
    purposeRow.hidden = !purpose;
  }

  composer.hidden = true;
  receipt.hidden = false;
  $('requestDialog').scrollTop = 0;
  $('requestTitle').focus();
}

function openRequestDialog(slot, { initialPurpose = '', focusTarget = '' } = {}) {
  if (!meetsBookingLeadTime(slot.date, slot.start)) {
    if ($('requestDialog').open) $('requestDialog').close();
    loadDay(
      slot.date,
      'Las reservas deben solicitarse con al menos 1 hora de antelación. Se han actualizado las franjas disponibles.',
      'error'
    );
    return;
  }
  resetRequestDialogMode();
  state.activeSlot = slot;
  $('requestForm').reset();
  const reusedPurpose = !initialPurpose && state.reuseLastPurposeOnce ? state.lastSubmittedPurpose : '';
  state.reuseLastPurposeOnce = false;
  if (initialPurpose || reusedPurpose) {
    $('purpose').value = initialPurpose || reusedPurpose;
  }
  const requestModeField = $('requestModeField');
  const canPickSeats =
    state.canRequestWholeRoom && isPooledRoom(slot.room) && slot.available.length > 1;
  if (requestModeField) requestModeField.hidden = !canPickSeats;
  const shortNoticeBox = $('shortNoticeHint');
  const shortNoticeTitle = $('shortNoticeHintTitle');
  const shortNoticeText = $('shortNoticeHintText');
  if (shortNoticeBox && shortNoticeTitle && shortNoticeText) {
    const shortNotice = classifyShortNoticeBooking(slot.date, state.today || formatMadridToday());
    if (shortNotice) {
      shortNoticeTitle.textContent = `${shortNotice.title}. `;
      shortNoticeText.textContent = shortNotice.text;
      shortNoticeBox.hidden = false;
    } else {
      shortNoticeTitle.textContent = '';
      shortNoticeText.textContent = '';
      shortNoticeBox.hidden = true;
    }
  }
  updatePurposeCounter();
  setSelectedSeatCount(1);
  if (!$('requestDialog').open) {
    $('requestDialog').showModal();
  }
  const formBody = $('requestDialog').querySelector('.request-form-body');
  if (formBody) formBody.scrollTop = 0;
  if (focusTarget === 'purpose') {
    $('purpose').focus();
  } else {
    $('duration').focus();
  }
}

$('seatDecBtn')?.addEventListener('click', () => setSelectedSeatCount(state.selectedSeatCount - 1));
$('seatIncBtn')?.addEventListener('click', () => setSelectedSeatCount(state.selectedSeatCount + 1));
$('seatCountInput')?.addEventListener('change', (e) => setSelectedSeatCount(e.target.value));
$('seatWholeRoomBtn')?.addEventListener('click', () => {
  setSelectedSeatCount(state.selectedSeatCount === 10 ? 1 : 10);
});
$('duration')?.addEventListener('change', updateRequestScheduleSummary);
$('closeRequestBtn')?.addEventListener('click', () => $('requestDialog').close());
$('switchSpaceInDialogBtn')?.addEventListener('click', () => {
  $('requestDialog').close();
  showSpacePicker({ pushHistory: true, focusHeading: true });
});
$('purposeMismatchSwitchBtn')?.addEventListener('click', (e) => {
  const targetRoom = e.currentTarget.dataset.targetRoom;
  if (!targetRoom || !SPACE_META[targetRoom]) return;
  const savedPurpose = $('purpose').value;
  const currentStart = state.activeSlot?.start;
  selectRoom(targetRoom, { pushHistory: false, focusHeading: false });
  const matchingSlot = state.slots.find(
    (s) => s.room === targetRoom && s.start === currentStart && Array.isArray(s.available) && s.available.length > 0
  );
  if (matchingSlot) {
    openRequestDialog(matchingSlot, { initialPurpose: savedPurpose, focusTarget: 'purpose' });
  } else {
    $('requestDialog').close();
    $('detailSpaceTitle')?.focus();
    setStatus(
      `Has cambiado a ${ROOM_NAMES[targetRoom]}. La franja de las ${currentStart} no está disponible; elige otro horario libre.`,
      'info'
    );
  }
});

async function loadDay(date, bannerMessage = '', bannerKind = 'ok') {
  const seq = ++state.loadSeq;
  state.loadingSlots = true;
  if (!bannerMessage) {
    setStatus('');
  }
  if (state.selectedRoom) {
    renderSlotsSkeleton();
  }

  try {
    const requestedDate = date
      ? clampDate(date)
      : normalizeToWeekday(state.today || formatMadridToday(), 1);
    let data;
    if (demoMode) {
      data = buildDemoAvailability(requestedDate);
    } else {
      const { data: rpcData, error } = await supabase.rpc('get_public_availability', {
        p_date: requestedDate,
      });
      if (error) throw new Error(error.message);
      data = rpcData;
    }
    if (seq !== state.loadSeq) return;

    if (isWeekendIso(data.date)) {
      const fallbackWeekday = normalizeToWeekday(data.date, 1);
      const bounded =
        data.last_date && fallbackWeekday > data.last_date
          ? normalizeToWeekday(data.last_date, -1)
          : fallbackWeekday;
      if (bounded && bounded !== requestedDate) {
        return loadDay(bounded, bannerMessage, bannerKind);
      }
    }

    state.date = data.date;
    state.loadedDate = data.date;
    state.loadingSlots = false;
    state.today = data.today;
    state.lastDate = data.last_date;
    state.holidayName = typeof data.holiday_name === 'string' ? data.holiday_name : '';
    state.holidays = data.holidays && typeof data.holidays === 'object' ? data.holidays : {};
    state.slots = data.slots || [];
    state.canRequestWholeRoom = data.can_request_whole_room === true;

    if (state.selectedRoom) {
      updateRoomHeader();
      updateRoomRailMeta();
      renderWeek();
      renderSelectedRoomSlots();
    }
    syncUrlState();
    if (!state.showingBookings) setStatus(bannerMessage, bannerKind);
  } catch (err) {
    if (seq !== state.loadSeq) return;
    state.loadingSlots = false;
    $('spaceSlots').removeAttribute('aria-busy');
    $('spaceSlots').replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('strong');
    title.textContent = 'No se pudo cargar la disponibilidad';
    const msg = document.createElement('p');
    msg.textContent = `${err?.message || err} Comprueba tu conexión e inténtalo de nuevo.`;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'primary';
    retry.textContent = 'Reintentar';
    retry.addEventListener('click', () => loadDay(date));
    empty.append(title, msg, retry);
    $('spaceSlots').appendChild(empty);
    if (!state.showingBookings) {
      setStatus('No se pudo cargar la disponibilidad. Comprueba tu conexión y pulsa «Actualizar».', 'error');
    }
  }
}

const MY_BOOKING_STATUS_LABELS = {
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
  CADUCADA: 'Caducada',
};

const MY_BOOKING_STATUS_HINTS = {
  PENDIENTE: 'Espera el correo de confirmación',
  CADUCADA: 'Sin confirmar antes del inicio',
};

function downloadBookingIcs(booking) {
  const roomKey = getBookingRoomKey(booking);
  const location = SPACE_META[roomKey]?.location || '';
  const ics = buildBookingIcs(booking, { location });
  if (!ics) return;
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `reserva-polisociolab-${booking.booking_date}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openWithdrawBookingDialog(booking) {
  const dialog = $('withdrawBookingDialog');
  if (!dialog) return;
  state.withdrawTarget = booking;
  const label = formatBookingResourceLabel(booking);
  const start = String(booking.start_time || '').slice(0, 5);
  const end = String(booking.end_time || '').slice(0, 5);
  $('withdrawSummary').textContent = `¿Seguro que quieres retirar tu solicitud pendiente para ${label} el ${formatDateShortEs(booking.booking_date)} (${start}–${end})?`;
  $('withdrawError').hidden = true;
  $('withdrawError').textContent = '';
  $('withdrawFallbackWrap').hidden = true;
  $('confirmWithdrawBtn').hidden = false;
  $('confirmWithdrawBtn').disabled = false;
  $('confirmWithdrawBtn').textContent = 'Retirar solicitud';
  dialog.showModal();
  $('cancelWithdrawBtn')?.focus();
}

function renderMyBooking(booking) {
  const row = document.createElement('li');
  row.className = 'bookings-grid';
  const primaryCell = document.createElement('div');
  primaryCell.className = 'booking-primary-cell';
  const room = document.createElement('strong');
  room.textContent = formatBookingResourceLabel(booking);
  primaryCell.appendChild(room);
  if (booking.purpose) {
    const purpose = document.createElement('p');
    purpose.className = 'booking-purpose';
    purpose.textContent = booking.purpose;
    primaryCell.appendChild(purpose);
  }
  if (booking.review_note) {
    const note = document.createElement('p');
    note.className = 'booking-review-note';
    note.textContent = `Comentario: ${booking.review_note}`;
    primaryCell.appendChild(note);
  }

  const schedule = document.createElement('div');
  const date = document.createElement('time');
  date.className = 'booking-date';
  date.dateTime = booking.booking_date;
  date.textContent = formatDateShortEs(booking.booking_date);
  const hours = document.createElement('span');
  hours.className = 'booking-hours';
  hours.textContent = `${booking.start_time.slice(0, 5)}–${booking.end_time.slice(0, 5)}`;
  schedule.append(date, hours);

  const statusCell = document.createElement('div');
  statusCell.className = 'booking-status-cell';
  const status = document.createElement('span');
  status.className = 'status-tag';
  status.dataset.state = booking.status;
  status.textContent =
    MY_BOOKING_STATUS_LABELS[booking.status] ||
    booking.status[0] + booking.status.slice(1).toLowerCase();
  statusCell.appendChild(status);

  const hintText = MY_BOOKING_STATUS_HINTS[booking.status];
  if (hintText) {
    const hint = document.createElement('span');
    hint.className = 'booking-status-hint';
    hint.textContent = hintText;
    statusCell.appendChild(hint);
  }

  const actionsCell = document.createElement('div');
  actionsCell.className = 'booking-actions-cell';
  const canRequestCancel =
    (booking.status === 'PENDIENTE' || booking.status === 'APROBADA') &&
    isBookingUpcoming(booking);
  if (canRequestCancel) {
    const label = formatBookingResourceLabel(booking);
    const start = String(booking.start_time || '').slice(0, 5);
    const end = String(booking.end_time || '').slice(0, 5);
    const svgNS = 'http://www.w3.org/2000/svg';

    if (booking.status === 'APROBADA') {
      const icsBtn = document.createElement('button');
      icsBtn.type = 'button';
      icsBtn.className = 'booking-ics-btn';
      icsBtn.setAttribute(
        'aria-label',
        `Añadir al calendario ${label} (${formatDateShortEs(booking.booking_date)}, ${start}–${end})`
      );
      const calIcon = document.createElementNS(svgNS, 'svg');
      calIcon.setAttribute('viewBox', '0 0 24 24');
      calIcon.setAttribute('width', '14');
      calIcon.setAttribute('height', '14');
      calIcon.setAttribute('fill', 'none');
      calIcon.setAttribute('stroke', 'currentColor');
      calIcon.setAttribute('stroke-width', '2');
      calIcon.setAttribute('stroke-linecap', 'round');
      calIcon.setAttribute('stroke-linejoin', 'round');
      calIcon.setAttribute('aria-hidden', 'true');
      const calRect = document.createElementNS(svgNS, 'rect');
      calRect.setAttribute('x', '3');
      calRect.setAttribute('y', '4');
      calRect.setAttribute('width', '18');
      calRect.setAttribute('height', '18');
      calRect.setAttribute('rx', '2');
      const l1 = document.createElementNS(svgNS, 'line');
      l1.setAttribute('x1', '16');
      l1.setAttribute('y1', '2');
      l1.setAttribute('x2', '16');
      l1.setAttribute('y2', '6');
      const l2 = document.createElementNS(svgNS, 'line');
      l2.setAttribute('x1', '8');
      l2.setAttribute('y1', '2');
      l2.setAttribute('x2', '8');
      l2.setAttribute('y2', '6');
      const l3 = document.createElementNS(svgNS, 'line');
      l3.setAttribute('x1', '3');
      l3.setAttribute('y1', '10');
      l3.setAttribute('x2', '21');
      l3.setAttribute('y2', '10');
      calIcon.append(calRect, l1, l2, l3);
      const icsText = document.createElement('span');
      icsText.textContent = 'Añadir al calendario';
      icsBtn.append(calIcon, icsText);
      icsBtn.addEventListener('click', () => downloadBookingIcs(booking));
      actionsCell.appendChild(icsBtn);
    }

    if (booking.status === 'PENDIENTE') {
      const withdrawBtn = document.createElement('button');
      withdrawBtn.type = 'button';
      withdrawBtn.className = 'booking-withdraw-btn';
      withdrawBtn.textContent = 'Retirar solicitud';
      withdrawBtn.addEventListener('click', () => openWithdrawBookingDialog(booking));
      actionsCell.appendChild(withdrawBtn);
    } else {
      const link = document.createElement('a');
      link.className = 'booking-cancel-link';
      link.href = buildBookingCancelMailto(booking, {
        requesterName: state.userName,
        requesterEmail: state.userEmail,
      });
      link.setAttribute(
        'aria-label',
        `Solicitar cancelación por correo para ${label} (${formatDateShortEs(booking.booking_date)}, ${start}–${end})`
      );
      const icon = document.createElementNS(svgNS, 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('width', '14');
      icon.setAttribute('height', '14');
      icon.setAttribute('fill', 'none');
      icon.setAttribute('stroke', 'currentColor');
      icon.setAttribute('stroke-width', '2');
      icon.setAttribute('stroke-linecap', 'round');
      icon.setAttribute('stroke-linejoin', 'round');
      icon.setAttribute('aria-hidden', 'true');
      const rect = document.createElementNS(svgNS, 'rect');
      rect.setAttribute('x', '2');
      rect.setAttribute('y', '4');
      rect.setAttribute('width', '20');
      rect.setAttribute('height', '16');
      rect.setAttribute('rx', '2');
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7');
      icon.append(rect, path);
      const text = document.createElement('span');
      text.textContent = 'Solicitar cancelación';
      link.append(icon, text);
      actionsCell.appendChild(link);
    }
  } else {
    actionsCell.classList.add('is-empty');
  }

  row.append(primaryCell, schedule, statusCell, actionsCell);
  return row;
}

function clearMyBookings() {
  state.bookingsLoadSeq++;
  const list = $('myBookingsList');
  list.replaceChildren();
  list.removeAttribute('aria-busy');
  $('myBookingsStatus').textContent = '';
  $('myBookingsColumns').hidden = true;
  $('myBookingsPagination').hidden = true;
}

async function loadMyBookings({ append = false } = {}) {
  const seq = ++state.bookingsLoadSeq;
  const email = state.userEmail;
  const list = $('myBookingsList');
  const columns = $('myBookingsColumns');
  const message = $('myBookingsStatus');
  const pagination = $('myBookingsPagination');
  const more = $('moreBookingsBtn');
  const refresh = $('refreshBookingsBtn');
  const period = $('bookingsPeriod').value;
  const status = $('bookingsState').value;
  const today = formatMadridToday();
  const ascending = period === 'upcoming';
  const offset = append ? list.childElementCount : 0;
  if (!append) {
    list.replaceChildren();
    columns.hidden = true;
    pagination.hidden = true;
  }
  message.textContent = 'Cargando tus reservas…';
  list.setAttribute('aria-busy', 'true');
  more.disabled = true;
  refresh.disabled = true;
  const isCurrent = () => seq === state.bookingsLoadSeq && state.showingBookings && state.userEmail === email;

  try {
    let bookings;
    let count;
    if (demoMode) {
      const mappedDemo = demoState.bookings
        .filter((booking) => booking.ownRequest)
        .filter((booking) => !status || booking.status === status)
        .filter((booking) => !period || (ascending ? booking.date >= today : booking.date < today))
        .map(({ id, resource_id, seat_ids, date, start, end, status: st, purpose, review_note }) => ({
          id,
          resource_id,
          seat_count: Array.isArray(seat_ids) ? seat_ids.length : isTeachingResourceId(resource_id) ? 10 : 1,
          booking_date: date,
          start_time: start,
          end_time: end,
          status: st,
          purpose: purpose || '',
          review_note: review_note || '',
        }));
      const matching = period
        ? mappedDemo.sort((a, b) => (ascending ? 1 : -1) * (a.booking_date.localeCompare(b.booking_date) || a.start_time.localeCompare(b.start_time)))
        : sortHistoryBookings(mappedDemo, 'AGENDA', today);
      count = matching.length;
      bookings = matching.slice(offset, offset + BOOKINGS_PAGE_SIZE);
    } else {
      let query = supabase.rpc('get_my_bookings', {}, { get: true, count: 'exact' });
      if (status) query = query.eq('status', status);
      if (period === 'upcoming') query = query.gte('booking_date', today);
      if (period === 'past') query = query.lt('booking_date', today);
      const result = await query
        .order('booking_date', { ascending })
        .order('start_time', { ascending })
        .order('id')
        .range(offset, offset + BOOKINGS_PAGE_SIZE - 1);
      if (result.error) throw result.error;
      bookings = !period && !append
        ? sortHistoryBookings(result.data || [], 'AGENDA', today)
        : result.data || [];
      count = result.count;
    }
    if (!isCurrent()) return;

    list.append(...bookings.map(renderMyBooking));
    const shown = list.childElementCount;
    columns.hidden = !shown;
    pagination.hidden = !bookings.length || shown >= count;
    if (append && list.children[offset]) {
      list.children[offset].tabIndex = -1;
      list.children[offset].focus();
    }
    if (shown) {
      message.textContent = shown < count
        ? `${shown} de ${count} solicitudes`
        : `${shown} ${shown === 1 ? 'solicitud' : 'solicitudes'}`;
    } else {
      message.textContent = period || status
        ? 'No hay solicitudes que coincidan con estos filtros.'
        : 'Todavía no tienes solicitudes de reserva.';
    }
  } catch {
    if (!isCurrent()) return;
    message.textContent = 'No se pudieron cargar tus reservas. Vuelve a intentarlo.';
  } finally {
    if (isCurrent()) {
      list.removeAttribute('aria-busy');
      more.disabled = false;
      refresh.disabled = false;
    }
  }
}

const pendingSound = createPendingSound($('pendingSound'));
const pendingCounter = createPendingCounter({
  onArrival: pendingSound.play,
  badge: $('staffPendingCount'),
  label: $('staffPendingLabel'),
  getPending: async () => {
    const { data, count, error } = await supabase
      .from('bookings')
      .select('created_at', { count: 'exact' })
      .eq('status', 'PENDIENTE')
      .order('created_at', { ascending: false })
      .limit(1);
    return error ? null : { count, latest: data[0]?.created_at };
  },
});

document.addEventListener('visibilitychange', () => pendingCounter.refresh());
window.addEventListener('pageshow', event => {
  if (event.persisted && !demoMode && state.userEmail) refreshStaffLink();
});

function hideStaffLink({ clearHint = false } = {}) {
  pendingSound.setStaff(false);
  pendingCounter.setEnabled(false);
  state.staffCheckSeq++;
  $('staffPanelLink').hidden = true;
  if (clearHint) clearStaffHintEmail();
}

async function refreshStaffLink() {
  const seq = ++state.staffCheckSeq;
  const email = state.userEmail;
  const { data, error } = await supabase.rpc('is_staff', {}, { get: true });
  if (seq !== state.staffCheckSeq) return;
  const isStaff = !error && data === true;
  if (isStaff && email) writeStaffHintEmail(email);
  else if (!error) clearStaffHintEmail();
  $('staffPanelLink').hidden = !isStaff;
  pendingSound.setStaff(isStaff);
  pendingCounter.setEnabled(isStaff);
}

async function syncAuthSession(session, { recheckStaff = false } = {}) {
  if (demoMode) {
    showAppForUser('demo@go.ugr.es', 'Usuario demo');
    await (state.showingBookings ? loadMyBookings() : loadDay(state.date || ''));
    return;
  }

  if (!session?.user?.email) {
    showAuthGate('', 'info');
    return;
  }

  const email = session.user.email.trim().toLowerCase();
  if (!isValidGoUgrEmail(email)) {
    hideStaffLink();
    await supabase.auth.signOut();
    showAuthGate(
      `La cuenta ${email} no pertenece al dominio @go.ugr.es. Cierra sesión en Google o selecciona tu cuenta institucional de la UGR (@go.ugr.es).`,
      'error'
    );
    return;
  }

  const fullName = getGoogleIdentityDisplayName(session.user);
  const avatarUrl = getSafeGoogleAvatarUrl(session.user);
  const sameUser = state.userEmail === email && $('authGate').hidden;

  if (!sameUser) {
    if (readStaffHintEmail() !== email) hideStaffLink();
    clearMyBookings();
    if (sessionStorage.getItem('polisociolab-open-bookings') === '1') {
      sessionStorage.removeItem('polisociolab-open-bookings');
      state.showingBookings = true;
      syncUrlState();
    }
  }
  showAppForUser(email, fullName, avatarUrl);
  if (!sameUser || recheckStaff) refreshStaffLink();
  if (!sameUser) {
    if (state.showingBookings) setStatus('');
    await (state.showingBookings ? loadMyBookings() : loadDay(state.date || ''));
  }
}

const googleLoginGuard = createGoogleSignInGuard({
  button: $('googleLoginBtn'),
  onReset: ({ message, kind }) => {
    try {
      sessionStorage.removeItem('polisociolab-open-bookings');
    } catch {
      // Ignorar
    }
    setStatus(message, kind);
  },
});

async function signInWithGoogle() {
  if (demoMode) return;
  googleLoginGuard.begin();
  setStatus('Redirigiendo a Google (@go.ugr.es)…', 'info');
  if (state.showingBookings) sessionStorage.setItem('polisociolab-open-bookings', '1');

  if (useDirectGoogle) {
    try {
      await startGoogleSignIn({
        clientId: CONFIG.GOOGLE_CLIENT_ID,
        hostedDomain: CONFIG.GOOGLE_HOSTED_DOMAIN || 'go.ugr.es',
      });
    } catch (err) {
      sessionStorage.removeItem('polisociolab-open-bookings');
      googleLoginGuard.clear();
      setStatus(`No se pudo iniciar sesión con Google (${err?.message || err}). Reinténtalo o comprueba tu conexión.`, 'error');
    }
    return;
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: getCleanRedirectUrl(),
      queryParams: {
        hd: 'go.ugr.es',
        prompt: 'select_account',
      },
    },
  });

  if (error) {
    sessionStorage.removeItem('polisociolab-open-bookings');
    googleLoginGuard.clear();
    setStatus(`No se pudo iniciar sesión con Google (${error.message}). Reinténtalo o comprueba tu conexión.`, 'error');
  }
}

$('googleLoginBtn').addEventListener('click', signInWithGoogle);

function openMyBookingsView({ resetFilters = false } = {}) {
  if (resetFilters) {
    $('bookingsPeriod').value = 'upcoming';
    $('bookingsState').value = '';
  }
  if (state.showingBookings) {
    loadMyBookings();
    return;
  }
  state.showingBookings = true;
  syncUrlState({ push: true });
  setStatus('');
  renderActiveView({ focusHeading: true });
  loadMyBookings();
}

$('myBookingsLink').addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (state.showingBookings) return;
  openMyBookingsView();
});
$('newBookingBtn').addEventListener('click', () => showSpacePicker());
$('bookingsPeriod').addEventListener('change', () => loadMyBookings());
$('bookingsState').addEventListener('change', () => loadMyBookings());
$('refreshBookingsBtn').addEventListener('click', () => loadMyBookings());
$('moreBookingsBtn').addEventListener('click', () => loadMyBookings({ append: true }));

const accountMenu = $('accountMenu');
document.addEventListener('click', (event) => {
  if (accountMenu.open && !accountMenu.contains(event.target)) accountMenu.open = false;
});
accountMenu.addEventListener('focusout', (event) => {
  if (event.relatedTarget && !accountMenu.contains(event.relatedTarget)) accountMenu.open = false;
});
accountMenu.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !accountMenu.open) return;
  accountMenu.open = false;
  accountMenu.querySelector('summary').focus();
});

$('logoutBtn').addEventListener('click', async () => {
  accountMenu.open = false;
  if (demoMode) {
    setStatus('Estás en modo demostración local. Conecta Supabase en web/config.js para iniciar sesión real con @go.ugr.es.', 'info');
    return;
  }
  await supabase.auth.signOut();
  showAuthGate('Has cerrado sesión. Puedes volver a entrar con tu cuenta @go.ugr.es.', 'info');
  $('googleLoginBtn').focus();
});

for (const btn of document.querySelectorAll('[data-pick-room]')) {
  btn.addEventListener('click', () =>
    selectRoom(btn.dataset.pickRoom, { pushHistory: true, focusHeading: true })
  );
}

for (const btn of document.querySelectorAll('.room-tab[data-room]')) {
  btn.addEventListener('click', () => selectRoom(btn.dataset.room));
}

$('backToSpacesBtn').addEventListener('click', () =>
  showSpacePicker({ pushHistory: true, focusHeading: true })
);

const homeTriggers = [
  $('homeLink'),
  document.querySelector('.topbar-brand-link'),
].filter(Boolean);

for (const trigger of new Set(homeTriggers)) {
  trigger.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!state.userEmail) return;
    event.preventDefault();
    if (!state.showingBookings && !state.selectedRoom) return;
    showSpacePicker({ pushHistory: true, focusHeading: true });
  });
}

window.addEventListener('popstate', () => {
  const next = readInitialUrlParams();
  const changedView = state.showingBookings !== next.showingBookings;
  if (changedView && !next.showingBookings) clearMyBookings();
  state.showingBookings = next.showingBookings;
  state.selectedRoom = next.room;
  if (!state.userEmail) return;
  renderActiveView({ focusHeading: changedView });
  if (state.showingBookings) {
    setStatus('');
    if (changedView) loadMyBookings();
  } else if ((next.date && next.date !== state.date) || (!state.date && next.room)) {
    loadDay(next.date ? clampDate(next.date) : '');
  }
});

$('purpose').addEventListener('input', updatePurposeCounter);

window.addEventListener('beforeunload', (e) => {
  const showingComposer = $('requestComposer') && !$('requestComposer').hidden;
  if ($('requestDialog').open && showingComposer && $('purpose').value.trim().length > 0) {
    e.preventDefault();
  }
});

$('requestForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const errBox = $('requestError');
  errBox.hidden = true;

  const purposeInput = $('purpose');
  const trimmedPurpose = purposeInput.value.trim();
  if (trimmedPurpose.length < 3) {
    purposeInput.setCustomValidity('Escribe el motivo o la asignatura (mínimo 3 caracteres).');
  } else {
    purposeInput.setCustomValidity('');
  }

  if (!form.checkValidity()) {
    const firstInvalid = form.querySelector(':invalid');
    if (firstInvalid) {
      firstInvalid.dispatchEvent(new Event('invalid', { cancelable: true }));
      firstInvalid.focus();
    }
    return;
  }

  const slot = state.activeSlot;
  if (!slot || !meetsBookingLeadTime(slot.date, slot.start)) {
    errBox.textContent = 'Las reservas deben solicitarse con al menos 1 hora de antelación. Cierra esta ventana para elegir una franja posterior.';
    errBox.hidden = false;
    return;
  }

  const submitBtn = $('submitRequest');
  const cancelBtn = $('cancelRequest');
  const prevLabel = submitBtn.textContent;
  submitBtn.disabled = true;
  cancelBtn.disabled = true;
  submitBtn.setAttribute('aria-busy', 'true');
  submitBtn.textContent = 'Enviando…';

  const hours = Number($('duration').value);
  const seatCount =
    isPooledRoom(slot.room) && state.canRequestWholeRoom ? state.selectedSeatCount : 1;
  const wholeRoom = isTeachingResourceId(state.selectedResource);
  let created;

  try {
    const payload = {
      p_name: state.userName || state.userEmail.split('@')[0] || '',
      p_email: state.userEmail,
      p_resource_id: state.selectedResource,
      p_date: slot.date,
      p_start_time: slot.start,
      p_hours: hours,
      p_purpose: trimmedPurpose,
    };
    if (seatCount > 1 && !wholeRoom) {
      payload.p_seat_count = seatCount;
    }

    if (demoMode) {
      const endHour = Number(slot.start.slice(0, 2)) + hours;
      const end = String(endHour).padStart(2, '0') + ':00';
      const isPoolTarget = isPooledRoom(state.selectedResource);
      const assignedSeats =
        isPoolTarget && seatCount > 1
          ? slot.available.slice(0, seatCount)
          : null;
      const assigned = assignedSeats
        ? assignedSeats[0]
        : isPoolTarget
          ? slot.available[0]
          : state.selectedResource;
      created = {
        id: 'demo-' + Math.random().toString(36).slice(2, 10),
        resource_label: assignedSeats
          ? `${ROOM_NAMES[slot.room]} (${assignedSeats.length} plazas)`
          : RESOURCE_LABELS[state.selectedResource] || state.selectedResource,
        requester_email: state.userEmail,
        date: slot.date,
        start: slot.start,
        end,
      };
      demoState.bookings.push({
        id: created.id,
        ownRequest: true,
        resource_id: assigned,
        seat_ids: assignedSeats,
        date: slot.date,
        start: slot.start,
        end,
        status: 'PENDIENTE',
        purpose: trimmedPurpose,
        review_note: '',
      });
    } else {
      const { data, error } = await supabase.rpc('submit_booking_request', payload);
      if (error) throw new Error(error.message);
      created = data;
      pendingCounter.refresh();
    }
  } catch (err) {
    errBox.textContent = `${err?.message || 'No se pudo enviar la solicitud.'} Revisa los datos o vuelve a intentarlo.`;
    errBox.hidden = false;
    return;
  } finally {
    submitBtn.disabled = false;
    cancelBtn.disabled = false;
    submitBtn.removeAttribute('aria-busy');
    submitBtn.textContent = prevLabel;
  }

  state.lastSubmittedPurpose = trimmedPurpose;
  showRequestReceipt({
    slot,
    created,
    hours,
    seatCount,
    wholeRoom,
    purpose: trimmedPurpose,
  });

  const notifyPromise = demoMode
    ? Promise.resolve()
    : supabase.functions
        .invoke('notify-new-request', { body: { bookingId: created.id } })
        .catch((notifyErr) => {
          console.warn('No se pudo enviar el aviso al personal:', notifyErr);
        });

  await Promise.all([loadDay(slot.date), notifyPromise]);
});

$('requestDialog').addEventListener('close', () => {
  $('requestDialog').returnValue = '';
  resetRequestDialogMode();
});
$('cancelRequest').addEventListener('click', () => $('requestDialog').close());
$('receiptDoneBtn')?.addEventListener('click', () => $('requestDialog').close());
$('receiptAnotherBtn')?.addEventListener('click', () => {
  state.reuseLastPurposeOnce = Boolean(state.lastSubmittedPurpose);
  $('requestDialog').close();
  setStatus('Elige otro día u horario: hemos guardado el mismo motivo para agilizar la siguiente reserva.', 'info');
  $('date')?.parentElement?.querySelector('.cal-trigger')?.focus();
});
$('receiptMyBookingsBtn')?.addEventListener('click', () => {
  $('requestDialog').close();
  openMyBookingsView({ resetFilters: true });
});

$('closeWithdrawBtn')?.addEventListener('click', () => $('withdrawBookingDialog')?.close());
$('cancelWithdrawBtn')?.addEventListener('click', () => $('withdrawBookingDialog')?.close());
$('confirmWithdrawBtn')?.addEventListener('click', async () => {
  const booking = state.withdrawTarget;
  if (!booking) return;
  const confirmBtn = $('confirmWithdrawBtn');
  const errBox = $('withdrawError');
  const fallbackWrap = $('withdrawFallbackWrap');
  const fallbackLink = $('withdrawFallbackMailto');
  confirmBtn.disabled = true;
  confirmBtn.textContent = 'Retirando…';
  errBox.hidden = true;
  fallbackWrap.hidden = true;

  try {
    if (demoMode) {
      const found = demoState.bookings.find((item) => item.id === booking.id);
      if (found) {
        found.status = 'CANCELADA';
        found.review_note = 'Retirada por la persona solicitante';
      }
    } else {
      const { error } = await supabase.rpc('cancel_my_pending_booking', {
        p_booking_id: booking.id,
      });
      if (error) {
        const msg = String(error.message || '');
        if (/cancel_my_pending_booking|PGRST202|could not find the function/i.test(msg)) {
          fallbackLink.href = buildBookingCancelMailto(booking, {
            requesterName: state.userName,
            requesterEmail: state.userEmail,
          });
          errBox.textContent =
            'La retirada directa aún no está activada en el servidor. Puedes solicitar la cancelación por correo desde aquí:';
          errBox.hidden = false;
          fallbackWrap.hidden = false;
          confirmBtn.hidden = true;
          return;
        }
        throw new Error(msg || 'No se pudo retirar la solicitud.');
      }
      pendingCounter.refresh();
    }
    state.withdrawTarget = null;
    $('withdrawBookingDialog')?.close();
    setStatus('Solicitud pendiente retirada correctamente.', 'ok');
    await loadMyBookings();
  } catch (err) {
    errBox.textContent = String(err?.message || err || 'No se pudo retirar la solicitud.');
    errBox.hidden = false;
  } finally {
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Retirar solicitud';
  }
});
$('prev').addEventListener('click', () => loadDay(clampDate(addDays(state.date, -7), -1)));
$('next').addEventListener('click', () => loadDay(clampDate(addDays(state.date, 7), 1)));
$('today').hidden = isWeekendIso(formatMadridToday());
$('today').addEventListener('click', () => loadDay(clampDate(state.today || formatMadridToday(), 1)));
$('refresh').addEventListener('click', () => loadDay(state.date));
const datePicker = enhanceDateInput($('date'), {
  markWeekends: true,
  footerNote: 'L–V, 08:00–21:00',
  getHolidays: () => state.holidays,
});

$('date').addEventListener('change', (e) => {
  if (e.target.value) loadDay(clampDate(e.target.value));
});

if (demoMode) {
  $('demoBanner').hidden = false;
}

initDialogLightDismissFallback();
initAccessibleValidation();
initDecemberEasterEgg();
initOfflineBanner({
  onOffline: () =>
    setStatus('Sin conexión a internet. Comprueba tu red antes de consultar o enviar reservas.', 'error'),
  onOnline: () => {
    setStatus('Conexión recuperada.', 'info');
    if (state.showingBookings) loadMyBookings();
    else if (state.selectedRoom && state.date) loadDay(state.date);
  },
});

if (demoMode) {
  syncAuthSession(null);
} else {
  // Mensaje que se mantiene en la pantalla de acceso mientras no haya sesión (vuelta de Google).
  let pendingGateMessage = null;
  if (googleCallback?.idToken) {
    pendingGateMessage = { text: 'Completando el inicio de sesión con Google…', kind: 'info' };
  } else if (googleCallback?.error) {
    sessionStorage.removeItem('polisociolab-open-bookings');
    pendingGateMessage = {
      text: describeGoogleCallbackError(googleCallback.error),
      kind: googleCallback.error === 'access_denied' ? 'info' : 'error',
    };
  } else if (useDirectGoogle && consumeAbandonedGoogleSignIn()) {
    sessionStorage.removeItem('polisociolab-open-bookings');
    pendingGateMessage = {
      text: 'No se completó el inicio de sesión con Google. Vuelve a pulsar «Entrar con Google» para intentarlo de nuevo.',
      kind: 'info',
    };
  }
  let sessionHintTimer = window.setTimeout(() => {
    if (!state.userEmail && $('authGate').hidden && !$('status').textContent) {
      setStatus('Comprobando sesión…', 'info');
    }
  }, 400);
  let lastHandledSessionKey = null;

  const handleSession = (session, opts) => {
    if (sessionHintTimer) {
      window.clearTimeout(sessionHintTimer);
      sessionHintTimer = 0;
    }
    const sessionKey = session?.user?.email
      ? `${session.user.email.trim().toLowerCase()}:${opts?.recheckStaff ? 'recheck' : 'init'}`
      : 'anon';
    if (lastHandledSessionKey === sessionKey && !opts?.recheckStaff) return;
    lastHandledSessionKey = sessionKey;
    if (!session && pendingGateMessage) {
      showAuthGate(pendingGateMessage.text, pendingGateMessage.kind);
      return;
    }
    if (session) {
      pendingGateMessage = null;
      if ($('status').textContent === 'Comprobando sesión…') setStatus('');
    }
    syncAuthSession(session, opts);
  };

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') lastHandledSessionKey = null;
    handleSession(session, { recheckStaff: event === 'TOKEN_REFRESHED' });
  });
  supabase.auth.getSession().then(({ data: { session } }) => {
    handleSession(session);
  });

  if (googleCallback?.idToken) {
    supabase.auth
      .signInWithIdToken({
        provider: 'google',
        token: googleCallback.idToken,
        nonce: googleCallback.nonce,
      })
      .then(({ error }) => {
        if (!error) {
          if ($('status').textContent.startsWith('Completando el inicio de sesión')) setStatus('');
          return;
        }
        sessionStorage.removeItem('polisociolab-open-bookings');
        pendingGateMessage = {
          text: `No se pudo completar el inicio de sesión con Google (${error.message}). Reinténtalo.`,
          kind: 'error',
        };
        showAuthGate(pendingGateMessage.text, pendingGateMessage.kind);
      });
  }
}
