// Utilidades compartidas (fechas, validación de dominio *ugr.es, duración consecutiva y accesibilidad)

export const UGR_EMAIL_PATTERN = '^[a-zA-Z0-9][a-zA-Z0-9._+\\-]{0,63}@([a-zA-Z0-9\\-]+\\.)*ugr\\.es$';
export const UGR_EMAIL_REGEX = new RegExp(UGR_EMAIL_PATTERN, 'i');

export const GO_UGR_EMAIL_PATTERN = '^[a-zA-Z0-9][a-zA-Z0-9._+\\-]{0,63}@go\\.ugr\\.es$';
export const GO_UGR_EMAIL_REGEX = new RegExp(GO_UGR_EMAIL_PATTERN, 'i');

export const ROOM_NAMES = {
  RADIO: 'Laboratorio de radio',
  CUALITATIVO1: 'Laboratorio cualitativo 1',
  CUALITATIVO2: 'Laboratorio cualitativo 2',
  CUANTITATIVO: 'Laboratorio cuantitativo',
};

export const TEACHING_ROOM_ID = 'CUALITATIVO2_DOCENCIA';
export const CUANTITATIVO_TEACHING_ROOM_ID = 'CUANTITATIVO_DOCENCIA';

export const POOLED_ROOMS = ['CUALITATIVO2', 'CUANTITATIVO'];

export function isPooledRoom(room) {
  return room === 'CUALITATIVO2' || room === 'CUANTITATIVO';
}

export function getTeachingRoomId(room) {
  if (room === 'CUALITATIVO2') return TEACHING_ROOM_ID;
  if (room === 'CUANTITATIVO') return CUANTITATIVO_TEACHING_ROOM_ID;
  return '';
}

export function isTeachingResourceId(resourceId) {
  return resourceId === TEACHING_ROOM_ID || resourceId === CUANTITATIVO_TEACHING_ROOM_ID;
}

export const RESOURCE_LABELS = Object.fromEntries([
  ['RADIO', 'Laboratorio de radio'],
  ['CUALITATIVO1', 'Laboratorio cualitativo 1'],
  ['CUALITATIVO2', 'Laboratorio cualitativo 2'],
  ['CUANTITATIVO', 'Laboratorio cuantitativo'],
  [TEACHING_ROOM_ID, 'Laboratorio cualitativo 2 (sala completa para docencia)'],
  [CUANTITATIVO_TEACHING_ROOM_ID, 'Laboratorio cuantitativo (sala completa para docencia)'],
  ...Array.from({ length: 10 }, (_, i) => {
    const num = String(i + 1).padStart(2, '0');
    return ['C' + num, 'Laboratorio cualitativo 2'];
  }),
  ...Array.from({ length: 10 }, (_, i) => {
    const num = String(i + 1).padStart(2, '0');
    return ['Q' + num, 'Laboratorio cuantitativo'];
  }),
]);

export function isValidUgrEmail(value) {
  return UGR_EMAIL_REGEX.test(String(value || '').trim());
}

export function isValidGoUgrEmail(value) {
  return GO_UGR_EMAIL_REGEX.test(String(value || '').trim());
}

export function getAlternativeUgrEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  const match = clean.match(/^([a-z0-9][a-z0-9._+-]{0,63})@go\.ugr\.es$/);
  if (!match) return '';
  const local = match[1];
  if (local.startsWith('e.')) {
    const studentUser = local.slice(2);
    return /^[a-z0-9][a-z0-9._+-]{0,63}$/.test(studentUser) ? `${studentUser}@correo.ugr.es` : '';
  }
  return `${local}@ugr.es`;
}

export function getUgrEmailPair(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) {
    return { raw: '', institutional: '', google: '', all: [], hasPair: false };
  }

  let institutional = '';
  let google = '';

  if (/^[a-z0-9][a-z0-9._+-]{0,63}@go\.ugr\.es$/.test(clean)) {
    google = clean;
    institutional = getAlternativeUgrEmail(clean);
  } else {
    const studentMatch = clean.match(/^([a-z0-9][a-z0-9._+-]{0,63})@correo\.ugr\.es$/);
    if (studentMatch) {
      institutional = clean;
      const local = studentMatch[1];
      if (!local.startsWith('e.') && local.length <= 62) {
        google = `e.${local}@go.ugr.es`;
      }
    } else {
      const staffMatch = clean.match(/^([a-z0-9][a-z0-9._+-]{0,63})@ugr\.es$/);
      if (staffMatch) {
        institutional = clean;
        google = `${staffMatch[1]}@go.ugr.es`;
      } else {
        institutional = clean;
      }
    }
  }

  const all = [institutional, google].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
  return {
    raw: clean,
    institutional,
    google,
    all,
    hasPair: Boolean(institutional && google && institutional !== google),
  };
}

export function resolvePreferredUgrEmail(email, mode = 'institutional') {
  const pair = getUgrEmailPair(email);
  if (mode === 'google') return pair.google || pair.institutional || pair.raw;
  return pair.institutional || pair.google || pair.raw;
}

export function buildStaffBookingMailto(booking) {
  const pair = getUgrEmailPair(booking?.requester_email);
  if (!pair.all.length) return '';
  const label = formatBookingResourceLabel(booking);
  const dateIso = String(booking?.booking_date || '');
  const dateShort = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? formatDateShortEs(dateIso) : '';
  const start = String(booking?.start_time || '').slice(0, 5);
  const end = String(booking?.end_time || '').slice(0, 5);
  const timeRange = start && end ? `${start}–${end}` : '';
  const slot = [dateShort, timeRange].filter(Boolean).join(', ');
  const subject = slot
    ? `PoliSocioLAB: ${label || 'Reserva'} (${slot})`
    : `PoliSocioLAB: ${label || 'Reserva'}`;
  return `mailto:${pair.all.join(',')}?subject=${encodeURIComponent(subject)}`;
}

function getGoogleIdentityData(user) {
  const identities = Array.isArray(user?.identities) ? user.identities : [];
  const google = identities.find((i) => i?.provider === 'google');
  return google?.identity_data || null;
}

export function getGoogleIdentityDisplayName(user) {
  const idData = getGoogleIdentityData(user);
  const fromIdentity = String(idData?.full_name || idData?.name || '').trim();
  if (fromIdentity) return fromIdentity;
  return String(user?.user_metadata?.full_name || user?.user_metadata?.name || '').trim();
}

export function sanitizeGoogleAvatarUrl(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    const isGoogleAvatarHost =
      host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com');
    return isGoogleAvatarHost ? parsed.href : '';
  } catch {
    return '';
  }
}

export function getSafeGoogleAvatarUrl(user) {
  const idData = getGoogleIdentityData(user);
  return sanitizeGoogleAvatarUrl(
    idData?.avatar_url ||
      idData?.picture ||
      user?.user_metadata?.avatar_url ||
      user?.user_metadata?.picture ||
      ''
  );
}

export function renderUserAvatar(slotEl, fallbackEl, { avatarUrl = '', name = '', email = '' } = {}) {
  if (!slotEl || !fallbackEl) return;
  const initial = (String(name || email || '?').trim().charAt(0) || '?').toUpperCase();
  fallbackEl.textContent = initial;

  const removeExistingImg = () => {
    slotEl.querySelector('img.user-avatar')?.remove();
  };

  const showFallback = () => {
    removeExistingImg();
    fallbackEl.hidden = false;
  };

  if (!avatarUrl) {
    showFallback();
    return;
  }

  removeExistingImg();
  const img = document.createElement('img');
  img.className = 'user-avatar';
  img.width = 36;
  img.height = 36;
  img.referrerPolicy = 'no-referrer';
  img.alt = name ? `Foto de perfil de ${name}` : 'Foto de perfil';
  img.addEventListener('error', showFallback, { once: true });
  img.src = avatarUrl;
  fallbackEl.hidden = true;
  slotEl.prepend(img);
}

export function parseUtcDate(iso) {
  return new Date(iso + 'T00:00:00Z');
}

export function addDays(iso, delta) {
  const d = parseUtcDate(iso);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function mondayOf(iso) {
  const d = parseUtcDate(iso);
  const isoDay = d.getUTCDay() || 7;
  return addDays(iso, -(isoDay - 1));
}

export function isWeekendIso(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
  const dow = parseUtcDate(iso).getUTCDay();
  return dow === 0 || dow === 6;
}

export function normalizeToWeekday(iso, direction = 1) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return String(iso || '');
  const dow = parseUtcDate(iso).getUTCDay();
  if (dow === 6) return addDays(iso, direction < 0 ? -1 : 2);
  if (dow === 0) return addDays(iso, direction < 0 ? -2 : 1);
  return String(iso);
}

export function addWeekdays(iso, delta) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return String(iso || '');
  const step = delta >= 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(Number(delta) || 0));
  let cursor = String(iso);
  if (remaining === 0) return normalizeToWeekday(cursor, 1);
  while (remaining > 0) {
    cursor = addDays(cursor, step);
    if (!isWeekendIso(cursor)) remaining--;
  }
  return cursor;
}

export function computeConsecutiveHours(
  slots,
  room,
  start,
  resourceId,
  maxHours = 6,
  seatCount = 1
) {
  const roomSlots = (slots || []).filter((s) => s.room === room);
  const isCapacityPool = isPooledRoom(room) && resourceId === room;
  const requiredSeats = Math.max(1, Number(seatCount) || 1);
  let cursor = start;
  let sharedCandidates = null;
  const options = [];
  for (let h = 1; h <= maxHours; h++) {
    const next = roomSlots.find((s) => s.start === cursor);
    if (!next || !Array.isArray(next.available)) break;

    if (isCapacityPool) {
      sharedCandidates =
        sharedCandidates === null
          ? [...next.available]
          : sharedCandidates.filter((id) => next.available.includes(id));
      if (sharedCandidates.length < requiredSeats) break;
    } else if (isTeachingResourceId(resourceId) ? !next.whole_room_available : !next.available.includes(resourceId)) {
      break;
    }

    options.push({
      hours: h,
      start,
      end: next.end,
      label: (h === 1 ? '1 hora' : `${h} horas`) + ` (${start}–${next.end})`,
    });
    cursor = next.end;
  }
  return options;
}

export function formatBookingResourceLabel(booking) {
  const resourceId = booking?.resource_id || '';
  if (isTeachingResourceId(resourceId)) {
    return RESOURCE_LABELS[resourceId];
  }
  const seatCount = Array.isArray(booking?.seat_ids)
    ? booking.seat_ids.length
    : Number(booking?.seat_count) || 1;
  if (seatCount > 1 && /^C(0[1-9]|10)$|^CUALITATIVO2$/.test(resourceId)) {
    return `${ROOM_NAMES.CUALITATIVO2} (${seatCount} plazas)`;
  }
  if (seatCount > 1 && /^Q(0[1-9]|10)$|^CUANTITATIVO$/.test(resourceId)) {
    return `${ROOM_NAMES.CUANTITATIVO} (${seatCount} plazas)`;
  }
  return RESOURCE_LABELS[resourceId] || resourceId;
}

export function formatMadridToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function formatDateLongEs(iso) {
  return new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parseUtcDate(iso));
}

export function formatWeekdayShortEs(iso) {
  return new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    timeZone: 'UTC',
  })
    .format(parseUtcDate(iso))
    .replace('.', '');
}

export function formatDayNumberEs(iso) {
  return new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    timeZone: 'UTC',
  }).format(parseUtcDate(iso));
}

export function formatDateShortEs(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return iso;
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parseUtcDate(iso));
}

// Fallback de light-dismiss para navegadores sin <dialog closedby="any"> (p. ej. Safari)
export function initDialogLightDismissFallback(root = document) {
  if (typeof HTMLDialogElement === 'undefined') return;
  if ('closedBy' in HTMLDialogElement.prototype) return;

  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  for (const dialog of root.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dialog)) dialog.close();
      pressedOutside = false;
    });
  }
}

// Sincronización de aria-invalid, aria-describedby y live region con :user-invalid
export function initAccessibleValidation(root = document) {
  if (typeof document === 'undefined') return;

  const supportsUserInvalid = typeof CSS !== 'undefined' && CSS.supports?.('selector(:user-invalid)');
  const dirtyState = new WeakMap();
  const flagged = new WeakSet();
  const announced = new WeakSet();

  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.classList.add('visually-hidden');
  document.body.append(announcer);

  let announceTimer;
  let announcedField;

  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const spokenText = (node) => {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
      n.replaceWith(`${n.getAttribute('aria-label')}: `);
    });
    return copy.textContent.replace(/\s+/g, ' ').trim();
  };

  const announceError = (el) => {
    const error = document.getElementById(el.dataset.error || '');
    if (!error) return;
    const label = el.labels?.[0] ? `${spokenText(el.labels[0])}: ` : '';
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announcedField = el;
    announceTimer = setTimeout(() => {
      announcer.textContent = label + spokenText(error);
    }, 500);
  };

  const syncAria = (el, announce = false) => {
    if (!el?.matches?.('input, select, textarea')) return;
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : el.classList.contains('user-invalid-fallback');
    if (invalid) {
      if (announce && !announced.has(el)) {
        announceError(el);
        announced.add(el);
      }
      el.setAttribute('aria-invalid', 'true');
      linkError(el, true);
      flagged.add(el);
    } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      linkError(el, false);
      flagged.delete(el);
      announced.delete(el);
      if (announcedField === el) {
        clearTimeout(announceTimer);
        announcer.textContent = '';
      }
    }
  };

  const updateFallback = (el) => {
    if (supportsUserInvalid || !el?.checkValidity) return;
    const valid = el.validity.valid;
    el.classList.toggle('user-invalid-fallback', !valid);
    el.classList.toggle('user-valid-fallback', valid);
  };

  root.querySelectorAll('input, select, textarea').forEach((el) => syncAria(el));

  root.addEventListener(
    'blur',
    (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el?.checkValidity) {
        const s = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
        s.hasBlurred = true;
        dirtyState.set(el, s);
        if (s.hasInteracted) updateFallback(el);
      }
      syncAria(el, true);
    },
    true
  );

  root.addEventListener('input', (e) => {
    const el = e.target;
    if (!supportsUserInvalid && el?.checkValidity) {
      const s = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      s.hasInteracted = true;
      dirtyState.set(el, s);
      if (s.hasBlurred) updateFallback(el);
    }
    if (el?.hasAttribute?.('aria-invalid')) syncAria(el);
  });

  root.addEventListener(
    'change',
    (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el?.checkValidity) {
        const s = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
        s.hasInteracted = true;
        dirtyState.set(el, s);
        if (s.hasBlurred) updateFallback(el);
      }
      syncAria(el, true);
    },
    true
  );

  root.addEventListener(
    'invalid',
    (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el?.checkValidity) {
        dirtyState.set(el, { hasInteracted: true, hasBlurred: true });
        updateFallback(el);
      }
      announced.add(el);
      syncAria(el);
    },
    true
  );

  root.addEventListener(
    'reset',
    (e) => {
      const form = e.target;
      setTimeout(() => {
        for (const el of form.elements || []) {
          dirtyState.delete(el);
          el.classList?.remove('user-invalid-fallback', 'user-valid-fallback');
          syncAria(el);
        }
      });
    },
    true
  );
}

export function classifySlotOccupancy(slot, capacity = 1) {
  const total = Math.max(1, Number(capacity) || 1);
  const freeCount = Math.min(total, Array.isArray(slot?.available) ? slot.available.length : 0);
  const occupiedCount = Math.max(0, total - freeCount);
  const hasBreakdown =
    Number.isInteger(slot?.blocked_count) && Number.isInteger(slot?.booked_count);

  const blockedCount = hasBreakdown
    ? Math.max(0, Math.min(occupiedCount, slot.blocked_count))
    : 0;
  const bookedCount = hasBreakdown
    ? Math.max(0, Math.min(occupiedCount - blockedCount, slot.booked_count))
    : 0;
  const unknownOccupied = Math.max(0, occupiedCount - blockedCount - bookedCount);

  let state = 'AVAILABLE';
  if (freeCount === 0) {
    if (blockedCount > 0 && bookedCount === 0 && unknownOccupied === 0) {
      state = 'BLOQUEADO';
    } else if (bookedCount > 0 && blockedCount === 0 && unknownOccupied === 0) {
      state = 'RESERVADO';
    } else if (bookedCount > 0 && blockedCount > 0) {
      state = 'MIXTO';
    } else {
      state = 'COMPLETO';
    }
  }

  return {
    total,
    freeCount,
    bookedCount,
    blockedCount,
    unknownOccupied,
    state,
  };
}

export function formatSlotOccupancyDetail({ bookedCount = 0, blockedCount = 0 } = {}) {
  const parts = [];
  if (bookedCount > 0) {
    parts.push(`${bookedCount} ${bookedCount === 1 ? 'reservada' : 'reservadas'}`);
  }
  if (blockedCount > 0) {
    parts.push(`${blockedCount} ${blockedCount === 1 ? 'bloqueada' : 'bloqueadas'}`);
  }
  return parts.join(', ');
}

function normalizeMatchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const ROOM_SIGNAL_RULES = {
  CUANTITATIVO: {
    location: '2.ª planta, aula 29',
    patterns: [
      { re: /\bspss\b/, label: 'SPSS', kind: 'software' },
      { re: /\bstata\b/, label: 'Stata', kind: 'software' },
      { re: /\brstudio\b/, label: 'RStudio', kind: 'software' },
      { re: /\bgephi\b/, label: 'Gephi', kind: 'software' },
      { re: /\borange\s+data\s+mining\b/, label: 'Orange Data Mining', kind: 'software' },
      { re: /\bgraphext\b/, label: 'Graphext', kind: 'software' },
      { re: /\bgandia\s+(?:quest|integra)\b/, label: 'Gandía Qüest / Integra', kind: 'software' },
      { re: /\b(?:cati|encuestas?\s+telefonicas?|puestos?\s+de\s+encuestacion)\b/, label: 'encuestas telefónicas (CATI)', kind: 'activity' },
    ],
  },
  CUALITATIVO2: {
    location: '2.ª planta, aula 27',
    patterns: [
      { re: /\bnvivo\b/, label: 'NVivo', kind: 'software' },
      { re: /\batlas(?:\.|\s|-)?ti\b/, label: 'ATLAS.ti', kind: 'software' },
      { re: /\bdavinci(?:\s+resolve)?\b/, label: 'DaVinci Resolve', kind: 'software' },
      { re: /\bmaxqda\b/, label: 'MAXQDA', kind: 'software' },
      {
        re: /\b(?:puestos?\s+mac|ordenadores?\s+mac|imacs?)\b/,
        label: 'puestos Mac',
        kind: 'equipment',
      },
    ],
  },
  RADIO: {
    location: '1.ª planta, ala B',
    patterns: [
      { re: /\bpodcasts?\b/, label: 'grabación de podcast', kind: 'activity' },
      {
        re: /\b(?:programa\s+de\s+radio|cuna\s+de\s+radio|taller\s+de\s+radio|estudio\s+de\s+radio|cabina\s+de\s+radio|emision\s+de\s+radio|locucion)\b/,
        label: 'locución o radio',
        kind: 'activity',
      },
      { re: /\b(?:croma|chroma)\b/, label: 'grabación con croma', kind: 'activity' },
    ],
  },
  CUALITATIVO1: {
    location: '2.ª planta, aula 27',
    patterns: [
      {
        re: /\b(?:grupos?\s+de\s+discusion|focus\s+groups?|dinamicas?\s+de\s+grupo)\b/,
        label: 'un grupo de discusión',
        kind: 'activity',
      },
    ],
  },
};

export function detectSpaceMismatch(currentRoom, text) {
  if (!currentRoom || !ROOM_SIGNAL_RULES[currentRoom]) return null;
  const normalized = normalizeMatchText(text).trim();
  if (normalized.length < 3) return null;

  // Si el texto también menciona un uso propio de la sala actual, no mostrar falso aviso.
  const currentRules = ROOM_SIGNAL_RULES[currentRoom];
  if (currentRules.patterns.some(({ re }) => re.test(normalized))) {
    return null;
  }

  for (const [roomKey, config] of Object.entries(ROOM_SIGNAL_RULES)) {
    if (roomKey === currentRoom) continue;
    const match = config.patterns.find(({ re }) => re.test(normalized));
    if (!match) continue;

    const targetName = ROOM_NAMES[roomKey] || roomKey;
    let reason;
    if (match.kind === 'software') {
      const hardware = roomKey === 'CUALITATIVO2' ? 'los puestos Mac del ' : 'el ';
      reason = `${match.label} está instalado en ${hardware}${targetName} (${config.location}).`;
    } else if (match.kind === 'equipment') {
      reason = `Los ${match.label} están en el ${targetName} (${config.location}).`;
    } else {
      reason = `Para ${match.label} corresponde el ${targetName} (${config.location}).`;
    }

    return {
      suggestedRoom: roomKey,
      suggestedRoomName: targetName,
      matchedLabel: match.label,
      reason,
    };
  }
  return null;
}

export function getBookingRoomKey(booking) {
  const id = String(booking?.resource_id || '');
  if (id === 'RADIO' || id === 'CUALITATIVO1' || id === 'CUALITATIVO2' || id === 'CUANTITATIVO') {
    return id;
  }
  if (id === TEACHING_ROOM_ID || /^C(0[1-9]|10)$/.test(id)) return 'CUALITATIVO2';
  if (id === CUANTITATIVO_TEACHING_ROOM_ID || /^Q(0[1-9]|10)$/.test(id)) return 'CUANTITATIVO';
  return '';
}

export function getBookingSeatCount(booking) {
  const id = String(booking?.resource_id || '');
  if (isTeachingResourceId(id)) return 10;
  if (Array.isArray(booking?.seat_ids) && booking.seat_ids.length > 0) {
    return booking.seat_ids.length;
  }
  const n = Number(booking?.seat_count);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function findBookingOverlaps(target, { approved = [], pending = [] } = {}) {
  const room = getBookingRoomKey(target);
  const date = target?.booking_date;
  const start = String(target?.start_time || '').slice(0, 5);
  const end = String(target?.end_time || '').slice(0, 5);
  if (!room || !date || !start || !end) {
    return {
      hasApprovedConflict: false,
      hasPendingConflict: false,
      approvedCount: 0,
      pendingCount: 0,
      approvedSeatsUsed: 0,
      pendingSeatsRequested: 0,
      approvedConflicts: [],
      pendingConflicts: [],
    };
  }

  const overlaps = (other) => {
    if (!other || other.id === target.id) return false;
    if (other.booking_date !== date) return false;
    if (getBookingRoomKey(other) !== room) return false;
    const oStart = String(other.start_time || '').slice(0, 5);
    const oEnd = String(other.end_time || '').slice(0, 5);
    return start < oEnd && oStart < end;
  };

  const toConflictSummary = (b) => ({
    id: b.id,
    requester_name: String(b.requester_name || '').trim(),
    start_time: String(b.start_time || '').slice(0, 5),
    end_time: String(b.end_time || '').slice(0, 5),
    seat_count: getBookingSeatCount(b),
    resource_id: b.resource_id || '',
  });

  const approvedMatches = approved.filter((b) => b.status === 'APROBADA' && overlaps(b));
  const pendingMatches = pending.filter((b) => b.status === 'PENDIENTE' && overlaps(b));
  const approvedConflicts = approvedMatches.map(toConflictSummary);
  const pendingConflicts = pendingMatches.map(toConflictSummary);

  const targetSeats = getBookingSeatCount(target);
  const approvedSeatsUsed = approvedMatches.reduce((sum, b) => sum + getBookingSeatCount(b), 0);
  const pendingSeatsRequested = pendingMatches.reduce((sum, b) => sum + getBookingSeatCount(b), 0);

  if (isPooledRoom(room)) {
    const teachingId = getTeachingRoomId(room);
    const targetWhole = target.resource_id === teachingId || targetSeats >= 10;
    const approvedWhole = approvedMatches.some(
      (b) => b.resource_id === teachingId || getBookingSeatCount(b) >= 10
    );
    const hasApprovedConflict =
      approvedMatches.length > 0 && (targetWhole || approvedWhole || approvedSeatsUsed + targetSeats > 10);
    const hasPendingConflict =
      pendingMatches.length > 0 &&
      (targetWhole ||
        pendingMatches.some((b) => b.resource_id === teachingId) ||
        approvedSeatsUsed + pendingSeatsRequested + targetSeats > 10);
    return {
      hasApprovedConflict,
      hasPendingConflict,
      approvedCount: approvedMatches.length,
      pendingCount: pendingMatches.length,
      approvedSeatsUsed,
      pendingSeatsRequested,
      approvedConflicts,
      pendingConflicts,
    };
  }

  return {
    hasApprovedConflict: approvedMatches.length > 0,
    hasPendingConflict: pendingMatches.length > 0,
    approvedCount: approvedMatches.length,
    pendingCount: pendingMatches.length,
    approvedSeatsUsed,
    pendingSeatsRequested,
    approvedConflicts,
    pendingConflicts,
  };
}

export function translateAdminError(err, fallback = 'No se pudo completar la operación.') {
  const raw = String(err?.message || err || '').trim();
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('network request failed')
  ) {
    return 'Sin conexión con el servidor. Comprueba tu red e inténtalo de nuevo.';
  }
  if (
    lower.includes('jwt') ||
    lower.includes('not authenticated') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid claim') ||
    lower.includes('auth session missing')
  ) {
    return 'Tu sesión ha caducado. Vuelve a iniciar sesión.';
  }
  if (
    lower.includes('edge function returned a non-2xx') ||
    lower.includes('functionsfetcherror') ||
    lower.includes('functionshttperror')
  ) {
    return 'El servicio de avisos no respondió correctamente. Reinténtalo en unos segundos.';
  }
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    lower.includes('504') ||
    lower.includes('502')
  ) {
    return 'El servidor ha tardado demasiado en responder. Vuelve a intentarlo en unos segundos.';
  }
  if (
    lower.includes('exclusion') ||
    lower.includes('bookings_no_overlap') ||
    lower.includes('duplicate key')
  ) {
    return 'Esa franja ya está ocupada por otra reserva aprobada o un bloqueo.';
  }
  if (lower.includes('permission denied') || lower.includes('row-level security')) {
    return 'No tienes permisos para realizar esta acción con la sesión actual.';
  }
  return raw;
}

export function classifyRelativeDate(isoDate, todayIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || ''))) {
    return { kind: 'future', label: '' };
  }
  const diffDays = Math.round((parseUtcDate(isoDate) - parseUtcDate(todayIso)) / 86_400_000);
  if (diffDays < 0) return { kind: 'past', label: 'Fecha pasada' };
  if (diffDays === 0) return { kind: 'today', label: 'Hoy' };
  if (diffDays === 1) return { kind: 'tomorrow', label: 'Mañana' };
  if (diffDays <= 7) return { kind: 'soon', label: `En ${diffDays} días` };
  return { kind: 'future', label: '' };
}

function escapeCsvCell(value) {
  let str = String(value ?? '').replace(/\r\n|\r|\n/g, ' ').trim();
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",;]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function buildBookingsCsv(bookings, staffMap = {}, { emailMode = 'institutional' } = {}) {
  const header = [
    'Fecha',
    'Inicio',
    'Fin',
    'Laboratorio',
    'Estado',
    'Resuelta por',
    'Correo',
    'Solicitante',
    'Email',
    'Actividad',
    'Comentario',
  ];
  const lines = [header.map(escapeCsvCell).join(';')];
  for (const b of bookings || []) {
    const reviewerEmail = String(b.reviewed_by || '').trim().toLowerCase();
    const reviewerLabel = isBookingWithdrawnByRequester(b)
      ? 'Retirada por el solicitante'
      : reviewerEmail
        ? staffMap[reviewerEmail] || reviewerEmail
        : '';
    const displayEmail = resolvePreferredUgrEmail(b.requester_email, emailMode);
    lines.push(
      [
        formatDateShortEs(b.booking_date),
        String(b.start_time || '').slice(0, 5),
        String(b.end_time || '').slice(0, 5),
        formatBookingResourceLabel(b),
        b.status || '',
        reviewerLabel,
        b.mail_status || '',
        b.requester_name || '',
        displayEmail || '',
        b.purpose || '',
        b.review_note || '',
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

const REVIEW_STATUS_PREFIX = {
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
  CADUCADA: 'Caducada',
};

export function formatReviewerAttribution(booking, staffMap = {}) {
  const reviewerEmail = String(booking?.reviewed_by || '').trim().toLowerCase();
  const withdrawnByRequester = isBookingWithdrawnByRequester(booking);
  if (!reviewerEmail && !withdrawnByRequester) return '';
  let when = '';
  if (booking?.reviewed_at) {
    const parsed = new Date(booking.reviewed_at);
    if (!Number.isNaN(parsed.getTime())) {
      when = new Intl.DateTimeFormat('es-ES', {
        timeZone: 'Europe/Madrid',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(parsed);
    }
  }
  if (withdrawnByRequester) {
    return when ? `Retirada por el solicitante el ${when}` : 'Retirada por el solicitante';
  }
  if (reviewerEmail === 'sistema') {
    const base = booking?.status === 'CADUCADA' ? 'Caducada automáticamente' : 'Gestionada automáticamente';
    return when ? `${base} el ${when}` : base;
  }
  const verb = REVIEW_STATUS_PREFIX[booking?.status] || 'Gestionada';
  const name = staffMap[reviewerEmail] || reviewerEmail;
  return when ? `${verb} por ${name} el ${when}` : `${verb} por ${name}`;
}

export const MIN_BOOKING_LEAD_MINUTES = 60;
export const PENDING_EXPIRE_BEFORE_MINUTES = 30;

export function classifyShortNoticeBooking(dateIso, todayIso) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(String(dateIso || '')) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || ''))
  ) {
    return null;
  }
  const targetUtc = parseUtcDate(dateIso);
  const todayUtc = parseUtcDate(todayIso);
  const diffDays = Math.round((targetUtc - todayUtc) / 86_400_000);
  if (diffDays < 0) return null;
  if (diffDays === 0) {
    return {
      kind: 'today',
      title: 'Sin confirmación inmediata',
      text: 'Al ser para hoy la reserva, es posible que no podamos revisarla y aprobarla a tiempo. No acudas al laboratorio hasta recibir el correo de aprobación.',
    };
  }
  const todayDow = todayUtc.getUTCDay(); // 0=dom, 5=vie, 6=sáb
  const isNextWeekday =
    diffDays === 1 || (todayDow === 5 && diffDays <= 3) || (todayDow === 6 && diffDays <= 2);
  if (isNextWeekday) {
    return {
      kind: 'soon',
      title: 'Sin confirmación inmediata',
      text: 'Al ser para una fecha muy próxima, es posible que no podamos revisarla y aprobarla a tiempo. No acudas al laboratorio hasta recibir el correo de aprobación.',
    };
  }
  return null;
}

// Aviso para quien solicita con la Facultad cerrada (fin de semana, festivo o vacaciones).
// Devuelve null si hoy es laborable. `holidays` es el mapa fecha: nombre de get_public_availability.
export function classifyClosureNotice(dateIso, todayIso, holidays = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || ''))) return null;
  const isClosed = (iso) => isWeekendIso(iso) || Boolean(holidays?.[iso]);
  if (!isClosed(todayIso)) return null;

  let reopensOn = addDays(todayIso, 1);
  for (let i = 0; i < 60 && isClosed(reopensOn); i++) reopensOn = addDays(reopensOn, 1);

  const reopenLabel = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
    .format(parseUtcDate(reopensOn))
    .replace(',', '');
  const isTight = dateIso === reopensOn;
  return {
    kind: 'closed',
    reopensOn,
    isTight,
    title: 'La Facultad está cerrada',
    text: `Tu solicitud no se gestionará hasta la reapertura, el ${reopenLabel}.${
      isTight ? ' Como la reserva es para ese mismo día, es posible que no dé tiempo a aprobarla.' : ''
    }`,
  };
}

export function formatPendingExpiryTime(startTime, cutoffMinutes = PENDING_EXPIRE_BEFORE_MINUTES) {
  const match = String(startTime || '').match(/^(\d{2}):(\d{2})/);
  if (!match) return '';
  const totalMins = Number(match[1]) * 60 + Number(match[2]) - Math.max(0, Number(cutoffMinutes) || 0);
  if (!Number.isFinite(totalMins) || totalMins < 0) return '';
  const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mm = String(totalMins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function meetsBookingLeadTime(
  dateIso,
  startTime,
  now = new Date(),
  minLeadMinutes = MIN_BOOKING_LEAD_MINUTES
) {
  const date = String(dateIso || '');
  const start = String(startTime || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start)) return false;

  const cutoffMs = now.getTime() + Math.max(0, Number(minLeadMinutes) || 0) * 60_000;
  // Redondeo al segundo superior para que 59 min 59,5 s nunca pase como >= 60 min.
  const cutoffInstant = new Date(Math.ceil(cutoffMs / 1000) * 1000);

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(cutoffInstant);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const cutoffDate = `${map.year}-${map.month}-${map.day}`;
  const cutoffHms = `${map.hour === '24' ? '00' : map.hour}:${map.minute}:${map.second}`;
  if (date > cutoffDate) return true;
  if (date < cutoffDate) return false;
  return `${start}:00` >= cutoffHms;
}

export function isBookingUpcoming(booking, now = new Date()) {
  const date = String(booking?.booking_date || '');
  const start = String(booking?.start_time || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start)) return false;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const todayIso = `${map.year}-${map.month}-${map.day}`;
  const nowHm = `${map.hour === '24' ? '00' : map.hour}:${map.minute}`;
  if (date > todayIso) return true;
  if (date < todayIso) return false;
  return start > nowHm;
}

export function isBlockActive(block, now = new Date()) {
  const date = String(block?.block_date || '').trim();
  const end = String(block?.end_time || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(end)) return false;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const todayIso = `${map.year}-${map.month}-${map.day}`;
  const nowHm = `${map.hour === '24' ? '00' : map.hour}:${map.minute}`;
  if (date > todayIso) return true;
  if (date < todayIso) return false;
  return end > nowHm;
}

export const CANCEL_CONTACT_EMAIL = 'vcalero@ugr.es';

const CANCEL_STATUS_LABELS = {
  PENDIENTE: 'Pendiente de confirmación',
  APROBADA: 'Aprobada',
};

export function buildBookingCancelMailto(booking, { requesterName = '', requesterEmail = '' } = {}) {
  const label = formatBookingResourceLabel(booking);
  const dateShort = formatDateShortEs(booking?.booking_date);
  const dateLong = booking?.booking_date ? formatDateLongEs(booking.booking_date) : '';
  const start = String(booking?.start_time || '').slice(0, 5);
  const end = String(booking?.end_time || '').slice(0, 5);
  const statusLabel = CANCEL_STATUS_LABELS[booking?.status] || String(booking?.status || '');
  const cleanName = String(requesterName || '').trim();
  const cleanEmail = String(requesterEmail || '').trim();
  const requesterLine =
    cleanName && cleanEmail
      ? `${cleanName} (${cleanEmail})`
      : cleanName || cleanEmail;

  const subject = `Solicitud de cancelación de reserva: ${label} (${dateShort}, ${start}–${end})`;
  const lines = [
    'Hola Virginia,',
    '',
    'Solicito la cancelación de mi reserva en PoliSocioLAB:',
    '',
    `- Espacio: ${label}`,
    `- Fecha: ${dateLong || dateShort}`,
    `- Horario: ${start}–${end}`,
    statusLabel ? `- Estado actual: ${statusLabel}` : '',
    requesterLine ? `- Solicitante: ${requesterLine}` : '',
    booking?.id ? `- Referencia: ${booking.id}` : '',
    '',
    'Un saludo.',
  ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

  const body = lines.join('\r\n');
  return `mailto:${CANCEL_CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const MAX_RECURRING_BLOCK_DATES = 60;

export function expandBlockRecurrence({
  startDate = '',
  frequency = 'none',
  untilDate = '',
  weekdays = [],
  holidays = {},
  maxOccurrences = MAX_RECURRING_BLOCK_DATES,
} = {}) {
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoRe.test(startDate)) {
    return { dates: [], skippedHolidays: [], truncated: false };
  }
  if (frequency === 'none') {
    return { dates: [startDate], skippedHolidays: [], truncated: false };
  }
  if (!isoRe.test(untilDate) || untilDate < startDate) {
    return { dates: [], skippedHolidays: [], truncated: false };
  }

  const cap = Math.max(1, Math.min(MAX_RECURRING_BLOCK_DATES, Number(maxOccurrences) || MAX_RECURRING_BLOCK_DATES));
  const holidayMap = holidays && typeof holidays === 'object' ? holidays : {};
  const isoDayOf = (iso) => parseUtcDate(iso).getUTCDay() || 7;
  const dates = [];
  const skippedHolidays = [];
  let truncated = false;

  const tryPush = (iso) => {
    const holidayName = holidayMap[iso];
    if (holidayName) {
      skippedHolidays.push({ date: iso, name: String(holidayName) });
      return true;
    }
    if (dates.length >= cap) {
      truncated = true;
      return false;
    }
    dates.push(iso);
    return true;
  };

  if (frequency === 'biweekly') {
    let cursor = startDate;
    while (cursor <= untilDate) {
      if (isoDayOf(cursor) <= 5) {
        if (!tryPush(cursor)) break;
      }
      cursor = addDays(cursor, 14);
    }
    return { dates, skippedHolidays, truncated };
  }

  let daySet;
  if (frequency === 'weekdays') {
    daySet = new Set([1, 2, 3, 4, 5]);
  } else {
    const validDays = (Array.isArray(weekdays) ? weekdays : [])
      .map((d) => Number(d))
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 5);
    if (validDays.length) {
      daySet = new Set(validDays);
    } else {
      const startDay = isoDayOf(startDate);
      daySet = startDay <= 5 ? new Set([startDay]) : new Set();
    }
  }

  let cursor = startDate;
  while (cursor <= untilDate) {
    if (daySet.has(isoDayOf(cursor))) {
      if (!tryPush(cursor)) break;
    }
    cursor = addDays(cursor, 1);
  }
  return { dates, skippedHolidays, truncated };
}

export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesHistorySearch(booking, query, { staffDirectory = {}, statusLabels = {} } = {}) {
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return true;
  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;

  const reviewerEmail = String(booking?.reviewed_by || '').trim().toLowerCase();
  const reviewerName = isBookingWithdrawnByRequester(booking)
    ? 'retirada por el solicitante'
    : reviewerEmail === 'sistema'
      ? 'automática sistema'
      : staffDirectory[reviewerEmail] || '';
  const dateIso = String(booking?.booking_date || '');
  const dateShort = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? formatDateShortEs(dateIso) : '';
  const statusLabel = statusLabels[booking?.status] || booking?.status || '';
  let reviewedDateIso = '';
  let reviewedDateShort = '';
  if (booking?.reviewed_at) {
    const parsedRev = new Date(booking.reviewed_at);
    if (!Number.isNaN(parsedRev.getTime())) {
      reviewedDateIso = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Madrid',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(parsedRev);
      reviewedDateShort = formatDateShortEs(reviewedDateIso);
    }
  }

  const emailPair = getUgrEmailPair(booking?.requester_email);
  const haystack = normalizeSearchText(
    [
      booking?.requester_name,
      booking?.requester_email,
      emailPair.institutional,
      emailPair.google,
      booking?.purpose,
      booking?.review_note,
      reviewerEmail,
      reviewerName,
      formatBookingResourceLabel(booking),
      dateIso,
      dateShort,
      reviewedDateIso,
      reviewedDateShort,
      statusLabel,
    ]
      .filter(Boolean)
      .join(' ')
  );

  return tokens.every((token) => haystack.includes(token));
}

export function matchesHistoryPeriod(bookingDate, { period = 'ALL', todayIso = '', exactDate = '' } = {}) {
  const date = String(bookingDate || '');
  const cleanExact = /^\d{4}-\d{2}-\d{2}$/.test(String(exactDate || '')) ? String(exactDate) : '';
  if (cleanExact) return date === cleanExact;

  const cleanToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? String(todayIso) : '';
  if (!cleanToday || period === 'ALL') return true;
  if (period === 'TODAY') return date === cleanToday;
  if (period === 'NEXT_7') {
    const endIso = addDays(cleanToday, 6);
    return date >= cleanToday && date <= endIso;
  }
  if (period === 'UPCOMING') return date >= cleanToday;
  if (period === 'PAST') return date < cleanToday;
  return true;
}

function cmpBookingSlotAsc(a, b) {
  return (
    String(a?.booking_date || '').localeCompare(String(b?.booking_date || '')) ||
    String(a?.start_time || '').localeCompare(String(b?.start_time || '')) ||
    String(a?.id || '').localeCompare(String(b?.id || ''))
  );
}

function cmpBookingSlotDesc(a, b) {
  return (
    String(b?.booking_date || '').localeCompare(String(a?.booking_date || '')) ||
    String(b?.start_time || '').localeCompare(String(a?.start_time || '')) ||
    String(a?.id || '').localeCompare(String(b?.id || ''))
  );
}

export function sortHistoryBookings(list, sortKey = 'AGENDA', todayIso = '') {
  const items = Array.isArray(list) ? [...list] : [];
  const cleanToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? String(todayIso) : '';

  if (sortKey === 'RECENT_REVIEW') {
    return items.sort((a, b) => {
      const ta = Date.parse(a?.reviewed_at || a?.created_at || '') || 0;
      const tb = Date.parse(b?.reviewed_at || b?.created_at || '') || 0;
      return tb - ta || cmpBookingSlotDesc(a, b);
    });
  }
  if (sortKey === 'DATE_ASC') {
    return items.sort(cmpBookingSlotAsc);
  }
  if (sortKey === 'DATE_DESC') {
    return items.sort(cmpBookingSlotDesc);
  }
  if (sortKey === 'REQUESTER_ASC') {
    return items.sort(
      (a, b) =>
        String(a?.requester_name || '').localeCompare(String(b?.requester_name || ''), 'es', {
          sensitivity: 'base',
        }) || cmpBookingSlotAsc(a, b)
    );
  }

  // Modo AGENDA (por defecto): próximas y hoy de más cercana a más lejana; anteriores debajo de más reciente a más antigua.
  return items.sort((a, b) => {
    if (!cleanToday) return cmpBookingSlotDesc(a, b);
    const aPast = String(a?.booking_date || '') < cleanToday;
    const bPast = String(b?.booking_date || '') < cleanToday;
    if (aPast !== bPast) return aPast ? 1 : -1;
    return aPast ? cmpBookingSlotDesc(a, b) : cmpBookingSlotAsc(a, b);
  });
}

export function sortPendingBookings(list, sortKey = 'DATE_ASC', { approved = [], todayIso = '' } = {}) {
  const items = Array.isArray(list) ? [...list] : [];
  if (sortKey === 'RECEIVED_DESC') {
    return items.sort((a, b) => {
      const ta = Date.parse(a?.created_at || '') || 0;
      const tb = Date.parse(b?.created_at || '') || 0;
      return tb - ta || cmpBookingSlotAsc(a, b);
    });
  }
  if (sortKey === 'RECEIVED_ASC') {
    return items.sort((a, b) => {
      const ta = Date.parse(a?.created_at || '') || 0;
      const tb = Date.parse(b?.created_at || '') || 0;
      return ta - tb || cmpBookingSlotAsc(a, b);
    });
  }
  if (sortKey === 'CONFLICT_FIRST') {
    const cleanToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? String(todayIso) : '';
    const priorityByItem = new Map();
    for (const item of items) {
      const overlaps = findBookingOverlaps(item, { approved, pending: items });
      let prio = 3;
      if (overlaps.hasApprovedConflict) prio = 0;
      else if (cleanToday && item?.booking_date === cleanToday) prio = 1;
      else if (overlaps.hasPendingConflict) prio = 2;
      priorityByItem.set(item, prio);
    }
    return items.sort((a, b) => (priorityByItem.get(a) ?? 3) - (priorityByItem.get(b) ?? 3) || cmpBookingSlotAsc(a, b));
  }
  return items.sort(cmpBookingSlotAsc);
}

export const RECENT_EXPIRED_WINDOW_DAYS = 7;

export function isRecentExpiredBooking(
  booking,
  todayIso,
  { windowDays = RECENT_EXPIRED_WINDOW_DAYS } = {}
) {
  if (booking?.status !== 'CADUCADA') return false;
  const dateIso = String(booking?.booking_date || '');
  const cleanToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? String(todayIso) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || !cleanToday) return false;
  const safeDays = Math.max(0, Number(windowDays) || 0);
  const cutoffIso = addDays(cleanToday, -safeDays);
  return dateIso >= cutoffIso && dateIso <= cleanToday;
}

export function getRecentExpiredBookings(
  bookings,
  todayIso,
  { windowDays = RECENT_EXPIRED_WINDOW_DAYS } = {}
) {
  const list = Array.isArray(bookings) ? bookings : [];
  return list
    .filter((b) => isRecentExpiredBooking(b, todayIso, { windowDays }))
    .sort((a, b) => {
      const ta = Date.parse(a?.reviewed_at || a?.created_at || '') || 0;
      const tb = Date.parse(b?.reviewed_at || b?.created_at || '') || 0;
      return tb - ta || cmpBookingSlotDesc(a, b);
    });
}

export const WITHDRAWN_BY_REQUESTER_NOTE = 'Retirada por la persona solicitante';
export const RECENT_WITHDRAWN_WINDOW_HOURS = 48;

export function isBookingWithdrawnByRequester(booking) {
  if (booking?.status !== 'CANCELADA') return false;
  const note = String(booking?.review_note || '').trim();
  if (note === WITHDRAWN_BY_REQUESTER_NOTE) return true;
  const reviewerEmail = String(booking?.reviewed_by || '').trim().toLowerCase();
  const requesterEmail = String(booking?.requester_email || '').trim().toLowerCase();
  return Boolean(
    reviewerEmail &&
      requesterEmail &&
      reviewerEmail === requesterEmail &&
      booking?.mail_status === 'NO_APLICA' &&
      !note
  );
}

function timeToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

function compareBookingSlot(a, b) {
  const dateCmp = String(a?.booking_date || '').localeCompare(String(b?.booking_date || ''));
  if (dateCmp) return dateCmp;
  return String(a?.start_time || '').localeCompare(String(b?.start_time || ''));
}

// Resumen de la ficha de un solicitante: recuentos por estado, horas aprobadas,
// laboratorio habitual y listas separadas de pendientes, próximas y anteriores.
export function summarizeRequesterBookings(bookings = [], todayIso = '') {
  const list = Array.isArray(bookings) ? bookings.filter((b) => b && typeof b === 'object') : [];
  const counts = { PENDIENTE: 0, APROBADA: 0, RECHAZADA: 0, CANCELADA: 0, CADUCADA: 0, RETIRADA: 0 };
  const roomMinutes = {};
  let approvedMinutes = 0;
  let firstRequestAt = '';
  let lastRequestAt = '';
  const pending = [];
  const upcoming = [];
  const past = [];

  for (const booking of list) {
    const status = isBookingWithdrawnByRequester(booking) ? 'RETIRADA' : booking.status;
    if (Object.hasOwn(counts, status)) counts[status] += 1;

    if (booking.status === 'APROBADA') {
      const minutes = timeToMinutes(booking.end_time) - timeToMinutes(booking.start_time);
      if (Number.isFinite(minutes) && minutes > 0) {
        approvedMinutes += minutes;
        const room = getBookingRoomKey(booking);
        if (room) roomMinutes[room] = (roomMinutes[room] || 0) + minutes;
      }
    }

    const created = String(booking.created_at || '');
    const createdTime = Date.parse(created);
    if (Number.isFinite(createdTime)) {
      if (!firstRequestAt || createdTime < Date.parse(firstRequestAt)) firstRequestAt = created;
      if (!lastRequestAt || createdTime > Date.parse(lastRequestAt)) lastRequestAt = created;
    }

    if (booking.status === 'PENDIENTE') pending.push(booking);
    else if (todayIso && String(booking.booking_date || '') >= todayIso) upcoming.push(booking);
    else past.push(booking);
  }

  pending.sort(compareBookingSlot);
  upcoming.sort(compareBookingSlot);
  past.sort((a, b) => compareBookingSlot(b, a));

  let topRoom = '';
  for (const [room, minutes] of Object.entries(roomMinutes)) {
    if (!topRoom || minutes > roomMinutes[topRoom]) topRoom = room;
  }

  return {
    total: list.length,
    counts,
    approvedMinutes,
    topRoom,
    firstRequestAt,
    lastRequestAt,
    pending,
    upcoming,
    past,
  };
}

export function getRecentWithdrawnBookings(
  bookings,
  now = new Date(),
  { windowHours = RECENT_WITHDRAWN_WINDOW_HOURS } = {}
) {
  const list = Array.isArray(bookings) ? bookings : [];
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(String(now || ''));
  if (!Number.isFinite(nowMs)) return [];
  const safeHours = Math.max(0, Number(windowHours) || 0);
  const minMs = nowMs - safeHours * 3_600_000;
  const maxMs = nowMs + 60_000;
  return list
    .filter((b) => {
      if (!isBookingWithdrawnByRequester(b)) return false;
      const reviewedMs = Date.parse(b?.reviewed_at || '');
      return Number.isFinite(reviewedMs) && reviewedMs >= minMs && reviewedMs <= maxMs;
    })
    .sort((a, b) => {
      const ta = Date.parse(a?.reviewed_at || '') || 0;
      const tb = Date.parse(b?.reviewed_at || '') || 0;
      return tb - ta || cmpBookingSlotDesc(a, b);
    });
}

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function buildBookingIcs(booking, { location = '' } = {}) {
  const dateIso = String(booking?.booking_date || '');
  const startHm = String(booking?.start_time || '').slice(0, 5);
  const endHm = String(booking?.end_time || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || !/^\d{2}:\d{2}$/.test(startHm) || !/^\d{2}:\d{2}$/.test(endHm)) {
    return '';
  }
  const ymd = dateIso.replaceAll('-', '');
  const dtStart = `${ymd}T${startHm.replace(':', '')}00`;
  const dtEnd = `${ymd}T${endHm.replace(':', '')}00`;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const safeId = String(booking?.id || `${ymd}-${startHm.replace(':', '')}`).replace(/[^a-zA-Z0-9._-]/g, '');
  const label = formatBookingResourceLabel(booking) || 'Reserva PoliSocioLAB';
  const loc = [location, 'Facultad de Ciencias Políticas y Sociología (UGR)'].filter(Boolean).join(', ');
  const descParts = [
    booking?.purpose ? `Actividad: ${String(booking.purpose).trim()}` : '',
    booking?.review_note ? `Nota del personal: ${String(booking.review_note).trim()}` : '',
    'Reserva confirmada en PoliSocioLAB (Universidad de Granada).',
  ].filter(Boolean);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PoliSocioLAB UGR//Reservas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Madrid',
    'BEGIN:STANDARD',
    'DTSTART:19701025T030000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'TZNAME:CET',
    'END:STANDARD',
    'BEGIN:DAYLIGHT',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'TZNAME:CEST',
    'END:DAYLIGHT',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${safeId}@polisociolab.ugr.es`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=Europe/Madrid:${dtStart}`,
    `DTEND;TZID=Europe/Madrid:${dtEnd}`,
    `SUMMARY:${escapeIcsText(`PoliSocioLAB: ${label}`)}`,
    `LOCATION:${escapeIcsText(loc)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function initOfflineBanner({ onOffline, onOnline } = {}) {
  if (typeof window === 'undefined') return () => {};
  const handleOffline = () => {
    if (typeof onOffline === 'function') onOffline();
  };
  const handleOnline = () => {
    if (typeof onOnline === 'function') onOnline();
  };
  window.addEventListener('offline', handleOffline);
  window.addEventListener('online', handleOnline);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    handleOffline();
  }
  return () => {
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('online', handleOnline);
  };
}

const STAFF_HINT_STORAGE_KEY = 'polisociolab-staff-hint';

export function readStaffHintEmail(storage = typeof window !== 'undefined' ? window.sessionStorage : null) {
  try {
    return String(storage?.getItem(STAFF_HINT_STORAGE_KEY) || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

export function writeStaffHintEmail(email, storage = typeof window !== 'undefined' ? window.sessionStorage : null) {
  const clean = String(email || '').trim().toLowerCase();
  try {
    if (clean) storage?.setItem(STAFF_HINT_STORAGE_KEY, clean);
    else storage?.removeItem(STAFF_HINT_STORAGE_KEY);
  } catch {
    // Almacenamiento bloqueado en navegación privada estricta
  }
}

export function clearStaffHintEmail(storage = typeof window !== 'undefined' ? window.sessionStorage : null) {
  try {
    storage?.removeItem(STAFF_HINT_STORAGE_KEY);
  } catch {
    // Almacenamiento bloqueado en navegación privada estricta
  }
}
