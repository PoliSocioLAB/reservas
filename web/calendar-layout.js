// Utilidades puras de diseño y cálculo para el calendario de ocupación de salas (calendario.html).
// Independiente del DOM para facilitar pruebas unitarias deterministas.

import {
  ROOM_NAMES,
  addDays,
  mondayOf,
  isWeekendIso,
  normalizeToWeekday,
  getBookingRoomKey,
  getBookingSeatCount,
  isPooledRoom,
  isTeachingResourceId,
} from './shared.js';

export const GRID_START_HOUR = 8;
export const GRID_END_HOUR = 21;
export const GRID_START_MIN = GRID_START_HOUR * 60; // 480
export const GRID_END_MIN = GRID_END_HOUR * 60; // 1260
export const GRID_TOTAL_MIN = GRID_END_MIN - GRID_START_MIN; // 780

export const CALENDAR_ROOMS = [
  {
    key: 'RADIO',
    shortLabel: 'Radio',
    fullName: ROOM_NAMES.RADIO,
    location: 'Planta 1, ala B',
    capacity: 1,
  },
  {
    key: 'CUALITATIVO1',
    shortLabel: 'Cualitativo 1',
    fullName: ROOM_NAMES.CUALITATIVO1,
    location: 'Planta 2, aula 27',
    capacity: 1,
  },
  {
    key: 'CUALITATIVO2',
    shortLabel: 'Cualitativo 2',
    fullName: ROOM_NAMES.CUALITATIVO2,
    location: 'Planta 2, aula 27',
    capacity: 10,
  },
  {
    key: 'CUANTITATIVO',
    shortLabel: 'Cuantitativo',
    fullName: ROOM_NAMES.CUANTITATIVO,
    location: 'Planta 2, aula 29',
    capacity: 10,
  },
];

export const ROOM_BY_KEY = Object.fromEntries(CALENDAR_ROOMS.map((r) => [r.key, r]));

export function parseTimeMinutes(timeStr) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(timeStr || '').trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatMinutesHm(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function formatDurationCompact(startMin, endMin) {
  const diff = Math.max(0, endMin - startMin);
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  if (h > 0 && m > 0) return `${h} h ${m} min`;
  if (h > 0) return `${h} h`;
  return `${m} min`;
}

export function getMadridNowParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type) => parts.find((p) => p.type === type)?.value || '00';
  const isoDate = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const hour = Number(pick('hour'));
  const minute = Number(pick('minute'));
  return {
    isoDate,
    hour,
    minute,
    minutes: hour * 60 + minute,
    hm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function isoDayOfWeek(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day; // 1 = lunes .. 7 = domingo
}

export function addMonthsIso(isoDate, deltaMonths) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const targetYear = first.getUTCFullYear();
  const targetMonth = first.getUTCMonth();
  const daysInTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, daysInTarget);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function buildMonthMatrix(year, monthIndex0) {
  const firstOfMonth = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}-01`;
  const lastDayNum = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const lastOfMonth = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}-${String(lastDayNum).padStart(2, '0')}`;

  const firstWeekday = normalizeToWeekday(firstOfMonth, 1);
  const lastWeekday = normalizeToWeekday(lastOfMonth, -1);
  const startIso = mondayOf(firstWeekday);
  const endIso = addDays(mondayOf(lastWeekday), 4);

  const cells = [];
  let cursor = startIso;
  while (cursor <= endIso && cells.length < 30) {
    if (!isWeekendIso(cursor)) {
      const [cy, cm, cd] = cursor.split('-').map(Number);
      cells.push({
        isoDate: cursor,
        dayNumber: cd,
        inMonth: cy === year && cm - 1 === monthIndex0,
        isWeekend: false,
      });
    }
    cursor = addDays(cursor, 1);
  }
  return cells;
}

export function getViewDateRange(view, anchorDate) {
  const cleanAnchor = normalizeToWeekday(anchorDate, 1);
  if (view === 'day') {
    const mon = mondayOf(cleanAnchor);
    // Cargamos la semana laborable completa (L–V) para cambio rápido Día <-> Semana
    return {
      visibleFrom: cleanAnchor,
      visibleTo: cleanAnchor,
      fetchFrom: mon,
      fetchTo: addDays(mon, 4),
    };
  }
  if (view === 'week') {
    const mon = mondayOf(cleanAnchor);
    const fri = addDays(mon, 4);
    return {
      visibleFrom: mon,
      visibleTo: fri,
      fetchFrom: mon,
      fetchTo: fri,
    };
  }
  if (view === 'month') {
    const [y, m] = cleanAnchor.split('-').map(Number);
    const cells = buildMonthMatrix(y, m - 1);
    const from = cells[0].isoDate;
    const to = cells[cells.length - 1].isoDate;
    return { visibleFrom: from, visibleTo: to, fetchFrom: from, fetchTo: to };
  }
  // agenda: 14 días a partir de cleanAnchor
  const end = addDays(cleanAnchor, 13);
  return { visibleFrom: cleanAnchor, visibleTo: end, fetchFrom: cleanAnchor, fetchTo: end };
}

export function resolveBlockTarget(target) {
  const raw = String(target || '').trim().toUpperCase();
  if (raw === 'RADIO') return { room: 'RADIO', isWholeRoom: true, seatId: '' };
  if (raw === 'CUALITATIVO1') return { room: 'CUALITATIVO1', isWholeRoom: true, seatId: '' };
  if (raw === 'CUALITATIVO2') return { room: 'CUALITATIVO2', isWholeRoom: true, seatId: '' };
  if (raw === 'CUANTITATIVO') return { room: 'CUANTITATIVO', isWholeRoom: true, seatId: '' };
  if (/^C\d{2}$/.test(raw)) return { room: 'CUALITATIVO2', isWholeRoom: false, seatId: raw };
  if (/^Q\d{2}$/.test(raw)) return { room: 'CUANTITATIVO', isWholeRoom: false, seatId: raw };
  return { room: '', isWholeRoom: false, seatId: raw };
}

export function formatSeatTag(booking) {
  const room = booking.room || getBookingRoomKey(booking);
  if (!isPooledRoom(room)) return '';
  if (isTeachingResourceId(booking.resource_id)) return 'Sala completa';
  const count = getBookingSeatCount(booking);
  if (count >= 10) return 'Sala completa';
  return count === 1 ? '1 plaza' : `${count} plazas`;
}

/**
 * Normaliza reservas y bloqueos en un catálogo uniforme de eventos de calendario.
 * Agrupa bloqueos parciales hermanos (mismo laboratorio, fecha, tramo y motivo) en una sola tarjeta.
 */
export function normalizeCalendarEvents(bookings = [], blocks = []) {
  const events = [];

  for (const b of bookings || []) {
    if (!b || !b.booking_date) continue;
    const room = b.room || getBookingRoomKey(b);
    if (!ROOM_BY_KEY[room]) continue;
    const startMin = parseTimeMinutes(b.start_time);
    const endMin = parseTimeMinutes(b.end_time);
    if (endMin <= startMin) continue;

    const seatCount = getBookingSeatCount(b);
    const isWholeRoom = !isPooledRoom(room) || isTeachingResourceId(b.resource_id) || seatCount >= 10;
    const seatTag = formatSeatTag({ ...b, room });
    const searchBlob = [
      b.requester_name,
      b.requester_email,
      b.purpose,
      ROOM_BY_KEY[room].fullName,
      ROOM_BY_KEY[room].location,
      seatTag,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    events.push({
      id: `booking:${b.id}`,
      bookingId: b.id,
      kind: 'booking',
      status: b.status || 'APROBADA',
      room,
      date: b.booking_date,
      startTime: formatMinutesHm(startMin),
      endTime: formatMinutesHm(endMin),
      startMin,
      endMin,
      title: String(b.requester_name || '').trim() || 'Reserva sin nombre',
      requesterName: String(b.requester_name || '').trim(),
      requesterEmail: String(b.requester_email || '').trim(),
      purpose: String(b.purpose || '').trim(),
      seatCount,
      isWholeRoom,
      seatTag,
      assignedSeatIds: b.seat_ids || b.assigned_seat_ids || [],
      reviewedBy: b.reviewed_by || '',
      reviewedAt: b.reviewed_at || '',
      reviewNote: b.review_note || '',
      searchBlob,
      raw: b,
    });
  }

  // Agrupar bloqueos parciales de puestos del mismo laboratorio, tramo y motivo
  const blockGroups = new Map();
  for (const bl of blocks || []) {
    if (!bl || !bl.block_date) continue;
    const parsed = resolveBlockTarget(bl.target);
    const seats = bl.seat_ids?.length ? bl.seat_ids : parsed.seatId ? [parsed.seatId] : [];
    if (seats.length) parsed.isWholeRoom = false;
    if (!ROOM_BY_KEY[parsed.room]) continue;
    const startMin = parseTimeMinutes(bl.start_time);
    const endMin = parseTimeMinutes(bl.end_time);
    if (endMin <= startMin) continue;

    const reason = String(bl.reason || '').trim();
    const groupKey = parsed.isWholeRoom
      ? `whole:${bl.id}`
      : `seats:${parsed.room}:${bl.block_date}:${startMin}:${endMin}:${reason}`;

    if (!blockGroups.has(groupKey)) {
      blockGroups.set(groupKey, {
        id: `block:${bl.id}`,
        blockIds: [bl.id],
        room: parsed.room,
        date: bl.block_date,
        startMin,
        endMin,
        reason,
        isWholeRoom: parsed.isWholeRoom,
        seatIds: [...seats],
      });
    } else {
      const existing = blockGroups.get(groupKey);
      existing.blockIds.push(bl.id);
      existing.seatIds = [...new Set([...existing.seatIds, ...seats])];
    }
  }

  for (const group of blockGroups.values()) {
    group.seatIds.sort();
    const seatCount = group.isWholeRoom ? ROOM_BY_KEY[group.room].capacity : group.seatIds.length;
    const seatTag = group.isWholeRoom
      ? 'Sala bloqueada'
      : seatCount === 1
        ? '1 plaza bloqueada'
        : `${seatCount} plazas bloqueadas`;
    const title = group.reason || 'Bloqueo de horario';
    const searchBlob = [
      title,
      'bloqueo',
      ROOM_BY_KEY[group.room].fullName,
      ROOM_BY_KEY[group.room].location,
      seatTag,
      group.seatIds.join(' '),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    events.push({
      id: group.id,
      kind: 'block',
      status: 'BLOQUEO',
      room: group.room,
      date: group.date,
      startTime: formatMinutesHm(group.startMin),
      endTime: formatMinutesHm(group.endMin),
      startMin: group.startMin,
      endMin: group.endMin,
      title,
      requesterName: '',
      requesterEmail: '',
      purpose: group.reason,
      seatCount,
      isWholeRoom: group.isWholeRoom || seatCount >= ROOM_BY_KEY[group.room].capacity,
      seatTag,
      assignedSeatIds: group.seatIds,
      searchBlob,
    });
  }

  events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.startMin !== b.startMin) return a.startMin - b.startMin;
    if (a.endMin !== b.endMin) return b.endMin - a.endMin;
    return a.room.localeCompare(b.room);
  });

  return events;
}

/**
 * Empaquetado estilo Google Calendar para eventos solapados dentro de una misma columna.
 * Devuelve cada evento con { event, col, colCount, colSpan }.
 */
export function computeOverlapColumns(events) {
  if (!Array.isArray(events) || events.length === 0) return [];

  const sorted = [...events].sort((a, b) => {
    if (a.startMin !== b.startMin) return a.startMin - b.startMin;
    if (a.endMin !== b.endMin) return b.endMin - a.endMin;
    return String(a.id).localeCompare(String(b.id));
  });

  const clusters = [];
  let currentCluster = [];
  let clusterMaxEnd = -1;

  for (const ev of sorted) {
    if (currentCluster.length === 0 || ev.startMin < clusterMaxEnd) {
      currentCluster.push(ev);
      clusterMaxEnd = Math.max(clusterMaxEnd, ev.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [ev];
      clusterMaxEnd = ev.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const positioned = [];

  for (const cluster of clusters) {
    const colEndTimes = [];
    const placed = [];

    for (const ev of cluster) {
      let assignedCol = -1;
      for (let c = 0; c < colEndTimes.length; c += 1) {
        if (colEndTimes[c] <= ev.startMin) {
          assignedCol = c;
          break;
        }
      }
      if (assignedCol === -1) {
        assignedCol = colEndTimes.length;
        colEndTimes.push(ev.endMin);
      } else {
        colEndTimes[assignedCol] = ev.endMin;
      }
      placed.push({ event: ev, col: assignedCol, colCount: 1, colSpan: 1 });
    }

    const totalCols = Math.max(1, colEndTimes.length);
    for (const item of placed) {
      item.colCount = totalCols;
      // Expandir horizontalmente hacia la derecha si no solapa con ningún vecino en columnas contiguas
      let span = 1;
      for (let nextCol = item.col + 1; nextCol < totalCols; nextCol += 1) {
        const collides = placed.some(
          (other) =>
            other.col === nextCol &&
            other.event.startMin < item.event.endMin &&
            other.event.endMin > item.event.startMin
        );
        if (collides) break;
        span += 1;
      }
      item.colSpan = span;
      positioned.push(item);
    }
  }

  return positioned;
}

/**
 * Calcula el estado instantáneo «Ahora en salas» para conserjería en la fecha actual.
 */
export function computeRoomNowStatus(events, holiday, todayIso, nowMinutes) {
  const isWeekend = isoDayOfWeek(todayIso) >= 6;
  const approvedAndBlocksToday = (events || []).filter(
    (ev) => ev.date === todayIso && (ev.kind === 'block' || ev.status === 'APROBADA')
  );

  return CALENDAR_ROOMS.map((room) => {
    if (holiday) {
      return {
        room,
        state: 'holiday',
        badge: 'Festivo',
        summary: holiday.name,
        nextText: '',
        activeEvent: null,
      };
    }

    const roomEvents = approvedAndBlocksToday.filter((ev) => ev.room === room.key);
    const active = roomEvents.filter((ev) => ev.startMin <= nowMinutes && nowMinutes < ev.endMin);
    const upcoming = roomEvents
      .filter((ev) => ev.startMin > nowMinutes)
      .sort((a, b) => a.startMin - b.startMin);
    const nextApproved = upcoming.find((ev) => ev.kind === 'booking') || upcoming[0] || null;

    const wholeBlock = active.find((ev) => ev.kind === 'block' && ev.isWholeRoom);
    if (wholeBlock) {
      return {
        room,
        state: 'blocked',
        badge: 'Bloqueada',
        summary: `${wholeBlock.title} (hasta ${wholeBlock.endTime})`,
        nextText: nextApproved
          ? `Siguiente a las ${nextApproved.startTime}: ${nextApproved.title}`
          : '',
        activeEvent: wholeBlock,
      };
    }

    const activeBookings = active.filter((ev) => ev.kind === 'booking');
    if (activeBookings.length > 0) {
      const seatsOccupied = activeBookings.reduce((sum, ev) => sum + ev.seatCount, 0);
      const maxEnd = Math.max(...activeBookings.map((ev) => ev.endMin));
      const summary =
        activeBookings.length === 1
          ? `${activeBookings[0].title} (hasta ${activeBookings[0].endTime})`
          : `${activeBookings.length} reservas activas (${Math.min(room.capacity, seatsOccupied)}/${room.capacity} plazas, hasta ${formatMinutesHm(maxEnd)})`;
      return {
        room,
        state: 'occupied',
        badge: 'En uso ahora',
        summary,
        nextText: nextApproved
          ? `Próxima a las ${nextApproved.startTime}: ${nextApproved.title}`
          : '',
        activeEvent: activeBookings[0],
      };
    }

    if (isWeekend || nowMinutes < GRID_START_MIN || nowMinutes >= GRID_END_MIN) {
      return {
        room,
        state: 'closed',
        badge: isWeekend ? 'Fin de semana' : 'Cerrada',
        summary: isWeekend
          ? 'Sin apertura habitual'
          : nowMinutes < GRID_START_MIN
            ? 'Fuera del horario de apertura'
            : 'Horario finalizado',
        nextText: nextApproved
          ? `Primera reserva a las ${nextApproved.startTime}: ${nextApproved.title}`
          : '',
        activeEvent: nextApproved,
      };
    }

    return {
      room,
      state: 'free',
      badge: 'Libre ahora',
      summary: nextApproved
        ? `Próxima a las ${nextApproved.startTime}: ${nextApproved.title}`
        : 'Sin más reservas hoy',
      nextText: '',
      activeEvent: nextApproved,
    };
  });
}
