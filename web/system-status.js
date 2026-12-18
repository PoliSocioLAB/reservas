import { RESOURCE_LABELS, isPooledRoom } from './shared.js';

const numeral = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const ROOM_LOCATIONS = {
  RADIO: 'Primera planta, ala B',
  CUALITATIVO1: 'Segunda planta, aula 27',
  CUALITATIVO2: 'Segunda planta, aula 27 (10 puestos Mac)',
  CUANTITATIVO: 'Segunda planta, aula 29 (10 puestos CATI)',
};

const LIMIT_GROUPS = [
  {
    label: 'Reglas del portal',
    source: 'https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits',
    rows: [
      ['Solicitudes por cuenta', 'Hasta 20 en 24 horas'],
      ['Antelación y duración', 'Hasta 60 días; entre 1 y 6 horas consecutivas'],
      ['Aforo compartido', '10 puestos en Cualitativo 2 y 10 en Cuantitativo'],
      ['Caducidad automática', '30 min antes del inicio si no se ha resuelto'],
    ],
  },
  {
    label: 'Correo y base de datos',
    source: 'https://developers.google.com/apps-script/guides/services/quotas',
    rows: [
      ['Cuota diaria de correo', '1.500 destinatarios al día (Google Workspace)'],
      ['Puente de avisos', '20 envíos por minuto; espera de 30 s entre reenvíos'],
      ['Base de datos (Supabase Free)', '500 MB de almacenamiento y 50.000 cuentas activas/mes'],
    ],
  },
];

function createStatusTag(text, state) {
  const tag = document.createElement('span');
  tag.className = 'status-tag';
  if (state) tag.dataset.state = state;
  tag.textContent = text;
  return tag;
}

function row(label, value, { note = '', tone = '', meter = null, action = null } = {}) {
  const item = document.createElement('div');
  item.className = 'system-status-row';
  const name = document.createElement('span');
  name.className = 'system-status-label';
  name.textContent = label;

  const reading = document.createElement('div');
  reading.className = 'system-status-reading';
  const headLine = document.createElement('div');
  headLine.className = 'system-status-value-line';
  const actual = document.createElement('strong');
  if (tone) actual.dataset.tone = tone;
  actual.textContent = value;
  headLine.append(actual);
  if (action && typeof action.onClick === 'function' && action.label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'system-inline-action';
    btn.textContent = action.label;
    btn.addEventListener('click', action.onClick);
    headLine.append(btn);
  }
  reading.append(headLine);

  if (meter) {
    const prog = document.createElement('progress');
    prog.className = 'system-meter';
    prog.max = meter.max;
    prog.value = Math.max(0, Math.min(meter.max, meter.value));
    if (meter.tone) prog.dataset.tone = meter.tone;
    prog.setAttribute('aria-label', meter.label || label);
    reading.append(prog);
  }

  if (note) {
    const detail = document.createElement('span');
    detail.className = 'muted system-status-note';
    detail.textContent = note;
    reading.append(detail);
  }
  item.append(name, reading);
  return item;
}

function createSkeletonRows(count) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const sk = document.createElement('div');
    sk.className = 'skeleton-row';
    const b1 = document.createElement('div');
    b1.className = 'skeleton-bar';
    const b2 = document.createElement('div');
    b2.className = 'skeleton-bar';
    sk.append(b1, b2);
    rows.push(sk);
  }
  return rows;
}

function renderLimits(container) {
  if (!container) return;
  for (const group of LIMIT_GROUPS) {
    const section = document.createElement('section');
    const head = document.createElement('div');
    head.className = 'system-limit-head';
    const heading = document.createElement('h3');
    heading.textContent = group.label;
    const source = document.createElement('a');
    source.href = group.source;
    source.target = '_blank';
    source.rel = 'noopener';
    source.textContent = 'Documentación oficial';
    source.setAttribute('aria-label', `Documentación oficial de ${group.label} (se abre en otra pestaña)`);
    head.append(heading, source);

    const list = document.createElement('div');
    list.className = 'sheet system-status-sheet';
    list.append(...group.rows.map(([label, limit]) => row(label, limit)));
    section.append(head, list);
    container.append(section);
  }
}

function buildLiveSeatMeter(room) {
  const total = Math.max(1, Number(room.total) || 10);
  const free = Math.max(0, Math.min(total, Number(room.free) || 0));
  const booked = Math.max(0, Math.min(total - free, Number(room.booked) || 0));
  const blocked = Math.max(0, Math.min(total - free - booked, Number(room.blocked) || 0));
  const meter = document.createElement('div');
  meter.className = 'seat-meter';
  meter.setAttribute('role', 'img');
  meter.setAttribute('aria-label', `${free} de ${total} plazas libres`);

  const isLow = free > 0 && free <= 3;
  const bookedEnd = free + booked;
  const blockedStart = Math.max(free, total - blocked);
  for (let i = 0; i < total; i++) {
    const cell = document.createElement('span');
    cell.className = 'seat-cell';
    if (i < free) {
      if (isLow) cell.classList.add('is-low');
    } else if (i >= blockedStart) {
      cell.classList.add('is-blocked');
    } else if (i < bookedEnd) {
      cell.classList.add('is-used');
    } else {
      cell.classList.add('is-used');
    }
    meter.appendChild(cell);
  }
  return meter;
}

function roomRow(room, holiday) {
  const item = document.createElement('div');
  item.className = 'system-room-row';

  const copy = document.createElement('div');
  copy.className = 'system-room-copy';
  const title = document.createElement('strong');
  title.textContent = RESOURCE_LABELS[room.room] || room.room;
  copy.append(title);
  if (ROOM_LOCATIONS[room.room]) {
    const loc = document.createElement('span');
    loc.className = 'muted system-status-note';
    loc.textContent = ROOM_LOCATIONS[room.room];
    copy.append(loc);
  }

  const right = document.createElement('div');
  right.className = 'system-room-state';

  if (!room.total) {
    right.append(createStatusTag('No disponible', 'COMPLETO'));
  } else if (!room.open) {
    right.append(createStatusTag('Cerrado', 'COMPLETO'));
    const note = document.createElement('span');
    note.className = 'muted system-status-note';
    note.textContent = holiday || 'Fuera del horario de apertura';
    right.append(note);
  } else if (room.teaching) {
    right.append(createStatusTag('Docencia (sala completa)', 'RESERVADO'));
  } else if (!isPooledRoom(room.room)) {
    if (room.blocked) right.append(createStatusTag('Bloqueado', 'BLOQUEADO'));
    else if (room.booked) right.append(createStatusTag('Reservado', 'RESERVADO'));
    else right.append(createStatusTag('Disponible', 'APROBADA'));
  } else {
    const statusState = room.free === 0 ? 'COMPLETO' : room.free <= 3 ? 'PENDIENTE' : 'APROBADA';
    right.append(
      buildLiveSeatMeter(room),
      createStatusTag(`${room.free} de ${room.total} plazas libres`, statusState)
    );
    const detail = document.createElement('span');
    detail.className = 'muted system-status-note';
    detail.textContent = `${room.booked} reservadas, ${room.blocked} bloqueadas`;
    right.append(detail);
  }

  item.append(copy, right);
  return item;
}

export function createSystemStatus(client, { onOpenMailErrors } = {}) {
  const status = document.getElementById('systemState');
  const rooms = document.getElementById('systemRooms');
  const mail = document.getElementById('systemMail');
  const database = document.getElementById('systemDatabase');
  const panel = document.getElementById('panelSystem');
  let generation = 0;
  let previousReading = '';

  renderLimits(document.getElementById('systemLimits'));

  function setStatusMessage(text, { isError = false, withRetry = false } = {}) {
    status.replaceChildren();
    delete status.dataset.kind;
    status.setAttribute('role', isError ? 'alert' : 'status');
    if (isError) status.dataset.kind = 'error';
    if (!text) return;
    const span = document.createElement('span');
    span.textContent = text;
    status.appendChild(span);
    if (withRetry) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'system-inline-action';
      retryBtn.textContent = 'Reintentar';
      retryBtn.addEventListener('click', () => refresh());
      status.appendChild(retryBtn);
    }
  }

  function reset() {
    generation += 1;
    previousReading = '';
    setStatusMessage('');
    panel.removeAttribute('aria-busy');
    for (const group of [rooms, mail, database]) group.replaceChildren();
  }

  async function refresh() {
    if (!client) return false;
    const request = ++generation;
    setStatusMessage('Consultando el estado…');
    panel.setAttribute('aria-busy', 'true');
    if (!rooms.childElementCount) rooms.replaceChildren(...createSkeletonRows(4));
    if (!mail.childElementCount) mail.replaceChildren(...createSkeletonRows(3));
    if (!database.childElementCount) database.replaceChildren(...createSkeletonRows(1));

    try {
      const { data, error } = await client.functions.invoke('system-status', { body: {} });
      if (request !== generation) return false;
      if (error || !data?.checked_at) throw new Error('Estado no disponible');

      const hasRelay = Boolean(data.relay && Number.isFinite(Number(data.relay.remaining)));
      const remaining = hasRelay ? Math.max(0, Number(data.relay.remaining)) : 0;
      const sentToday = Math.max(0, Number(data.mail?.sent) || 0);
      const relayRefMax = Math.max(1500, remaining + sentToday);
      const relayUsed = hasRelay ? Math.max(0, relayRefMax - remaining) : sentToday;
      const relayPct = Math.min(100, Math.round((relayUsed / relayRefMax) * 1000) / 10);
      const relayTone = !hasRelay ? '' : remaining < 100 ? 'error' : remaining < 300 ? 'warn' : 'ok';

      rooms.replaceChildren(...data.rooms.map((room) => roomRow(room, data.holiday)));

      const failedToday = Number(data.mail?.failed) || 0;
      mail.replaceChildren(
        row(
          'Cuota diaria usada',
          hasRelay
            ? `${numeral.format(relayUsed)} de ${numeral.format(relayRefMax)} (${numeral.format(relayPct)} %)`
            : 'Sin lectura',
          {
            note: hasRelay
              ? `${numeral.format(remaining)} destinatarios disponibles hoy`
              : 'El puente de correo no ha devuelto el saldo',
            meter: hasRelay
              ? { value: relayUsed, max: relayRefMax, tone: relayTone, label: 'Uso de cuota diaria de correo' }
              : null,
          }
        ),
        row('Envíos de hoy', numeral.format(sentToday), {
          note: 'Aceptados por el servicio de correo',
        }),
        row('Fallos de hoy', numeral.format(failedToday), {
          note: 'Intentos registrados, incluidos los reenvíos fallidos',
          tone: failedToday > 0 ? 'error' : '',
          action:
            failedToday > 0 && typeof onOpenMailErrors === 'function'
              ? { label: 'Ver fallos', onClick: onOpenMailErrors }
              : null,
        }),
        row('Límite del puente', `${data.relay?.perMinute ?? 20} por minuto`)
      );

      const usedMb = (Number(data.database_bytes) || 0) / 1_000_000;
      const pct = Math.min(100, Math.round((usedMb / 500) * 1000) / 10);
      const dbTone = pct >= 90 ? 'error' : pct >= 75 ? 'warn' : 'ok';
      database.replaceChildren(
        row('Espacio ocupado', `${numeral.format(usedMb)} MB de 500 MB (${numeral.format(pct)} %)`, {
          note: 'Tamaño actual frente al límite del plan Free',
          meter: { value: usedMb, max: 500, tone: dbTone, label: 'Uso de base de datos en Supabase' },
        })
      );

      previousReading = time.format(new Date(data.checked_at));
      setStatusMessage(`Actualizado el ${previousReading} (hora peninsular).`);
      return true;
    } catch {
      if (request !== generation) return false;
      if (!previousReading) {
        for (const group of [rooms, mail, database]) group.replaceChildren();
      }
      setStatusMessage(
        previousReading
          ? `No se pudo actualizar. Última lectura del ${previousReading}.`
          : 'No se pudo consultar el estado del sistema.',
        { isError: true, withRetry: true }
      );
      return false;
    } finally {
      if (request === generation) panel.removeAttribute('aria-busy');
    }
  }

  return { refresh, reset };
}
