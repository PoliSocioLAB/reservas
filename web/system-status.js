import { RESOURCE_LABELS, isPooledRoom } from './shared.js?v=cuantitativo';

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
    label: 'Supabase Free',
    source: 'https://supabase.com/pricing',
    rows: [
      ['Base de datos', '500 MB por proyecto'],
      ['Transferencia sin caché', '5 GB al mes'],
      ['Transferencia con caché', '5 GB al mes'],
      ['Usuarios activos (Auth)', '50.000 al mes'],
      ['Usuarios activos de terceros', '50.000 al mes'],
      ['Funciones Edge', '500.000 invocaciones al mes'],
      ['Almacenamiento de archivos', '1 GB'],
      ['Realtime', '2 millones de mensajes al mes, 200 conexiones simultáneas'],
      ['Registros', '1 día de retención, 1 GB de ingesta y 100 GB de consultas al mes'],
      ['Peticiones a la API de datos', 'Sin cuota mensual de peticiones'],
      ['Proyectos activos e inactividad', '2 proyectos; posible pausa tras una semana sin actividad'],
      ['Recursos por ejecución Edge', '256 MB de memoria, 2 s de CPU, 150 s de duración máxima e inactividad'],
    ],
  },
  {
    label: 'Correo y Apps Script',
    source: 'https://developers.google.com/apps-script/guides/services/quotas',
    rows: [
      ['Cuota de referencia de Google Workspace', '1.500 destinatarios al día; 2.000 dentro del dominio'],
      ['Puente de reservas', '20 envíos por minuto; un destinatario por aviso'],
      ['Reenvío de un aviso de resolución', '30 s entre reenvíos recientes'],
      ['Apps Script por ejecución', '6 min; 30 ejecuciones simultáneas por usuario'],
      ['Tamaño admitido por el puente', 'Asunto de 200 caracteres; texto e .ics de 10.000 y HTML de 30.000 caracteres'],
    ],
  },
  {
    label: 'Portal y alojamiento',
    source: 'https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits',
    rows: [
      ['Reservas por cuenta', '20 solicitudes en 24 horas'],
      ['Antelación y duración', 'Hasta 60 días; entre 1 y 6 horas consecutivas'],
      ['Capacidad de Cualitativo 2 y Cuantitativo', 'Hasta 10 plazas simultáneas en cada sala'],
      ['GitHub Pages', '1 GB de sitio publicado, 100 GB al mes de transferencia (límite flexible)'],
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

function row(label, value, { note = '', tone = '', meter = null } = {}) {
  const item = document.createElement('div');
  item.className = 'system-status-row';
  const name = document.createElement('span');
  name.className = 'system-status-label';
  name.textContent = label;

  const reading = document.createElement('div');
  reading.className = 'system-status-reading';
  const actual = document.createElement('strong');
  if (tone) actual.dataset.tone = tone;
  actual.textContent = value;
  reading.append(actual);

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

export function createSystemStatus(client) {
  const status = document.getElementById('systemState');
  const rooms = document.getElementById('systemRooms');
  const mail = document.getElementById('systemMail');
  const database = document.getElementById('systemDatabase');
  const panel = document.getElementById('panelSystem');
  let generation = 0;
  let previousReading = '';

  renderLimits(document.getElementById('systemLimits'));

  function reset() {
    generation += 1;
    previousReading = '';
    status.textContent = '';
    panel.removeAttribute('aria-busy');
    for (const group of [rooms, mail, database]) group.replaceChildren();
  }

  async function refresh() {
    if (!client) return;
    const request = ++generation;
    status.textContent = 'Consultando el estado…';
    panel.setAttribute('aria-busy', 'true');

    try {
      const { data, error } = await client.functions.invoke('system-status', { body: {} });
      if (request !== generation) return;
      if (error || !data?.checked_at) throw new Error('Estado no disponible');

      const hasRelay = Boolean(data.relay && Number.isFinite(Number(data.relay.remaining)));
      const remaining = hasRelay ? Number(data.relay.remaining) : 0;
      const relayRefMax = Math.max(1500, remaining);
      const relayTone = !hasRelay ? '' : remaining < 100 ? 'error' : remaining < 300 ? 'warn' : 'ok';

      rooms.replaceChildren(...data.rooms.map((room) => roomRow(room, data.holiday)));

      const failedToday = Number(data.mail?.failed) || 0;
      mail.replaceChildren(
        row('Destinatarios disponibles', hasRelay ? numeral.format(remaining) : 'Sin lectura', {
          note: hasRelay
            ? 'Saldo diario restante de la cuenta remitente'
            : 'El puente de correo no ha devuelto el saldo',
          meter: hasRelay
            ? { value: remaining, max: relayRefMax, tone: relayTone, label: 'Cuota diaria de correo disponible' }
            : null,
        }),
        row('Envíos de hoy', numeral.format(data.mail?.sent ?? 0), {
          note: 'Aceptados por el servicio de correo',
        }),
        row('Fallos de hoy', numeral.format(failedToday), {
          note: 'Intentos registrados, incluidos los reenvíos fallidos',
          tone: failedToday > 0 ? 'error' : '',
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
      status.textContent = `Actualizado el ${previousReading} (hora peninsular).`;
    } catch {
      if (request !== generation) return;
      status.textContent = previousReading
        ? `No se pudo actualizar. Última lectura del ${previousReading}.`
        : 'No se pudo consultar el estado. Pulsa «Actualizar» para volver a intentarlo.';
    } finally {
      if (request === generation) panel.removeAttribute('aria-busy');
    }
  }

  return { refresh, reset };
}
