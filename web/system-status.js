import { RESOURCE_LABELS } from './shared.js?v=plazas-stepper';

const numeral = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', day: 'numeric', month: 'short',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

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
      ['Capacidad de Cualitativo 2', 'Hasta 10 plazas simultáneas'],
      ['GitHub Pages', '1 GB de sitio publicado, 100 GB al mes de transferencia (límite flexible)'],
    ],
  },
];

function row(label, value, note = '') {
  const item = document.createElement('div');
  item.className = 'system-status-row';
  const name = document.createElement('span');
  name.textContent = label;
  const reading = document.createElement('div');
  const actual = document.createElement('strong');
  actual.textContent = value;
  reading.append(actual);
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
  for (const group of LIMIT_GROUPS) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = group.label;
    const source = document.createElement('a');
    source.href = group.source;
    source.textContent = 'Documentación';
    source.setAttribute('aria-label', `Documentación de ${group.label}`);
    const list = document.createElement('div');
    list.className = 'sheet system-status-sheet';
    list.append(...group.rows.map(([label, limit]) => row(label, limit)));
    section.append(heading, list, source);
    container.append(section);
  }
}

function roomRow(room, holiday) {
  const label = RESOURCE_LABELS[room.room] || room.room;
  if (!room.total) return row(label, 'No disponible');
  if (!room.open) return row(label, 'Cerrado', holiday || 'Fuera del horario de apertura');
  if (room.teaching) return row(label, 'Reservado para docencia');
  if (room.room !== 'CUALITATIVO2') {
    return row(label, room.blocked ? 'Bloqueado' : room.booked ? 'Reservado' : 'Disponible');
  }

  return row(
    label,
    `${room.free} de ${room.total} plazas libres`,
    `${room.booked} reservadas · ${room.blocked} bloqueadas`
  );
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

      const relayValue = data.relay ? numeral.format(data.relay.remaining) : 'Sin lectura';
      rooms.replaceChildren(...data.rooms.map((room) => roomRow(room, data.holiday)));
      mail.replaceChildren(
        row('Destinatarios disponibles', relayValue,
          data.relay ? 'Saldo diario de la cuenta remitente' : 'El puente de correo no ha devuelto el saldo'),
        row('Envíos de hoy', numeral.format(data.mail.sent), 'Aceptados por el servicio de correo'),
        row('Fallos de hoy', numeral.format(data.mail.failed), 'Intentos registrados, incluidos los reenvíos fallidos'),
        row('Límite del puente', `${data.relay?.perMinute ?? 20} por minuto`)
      );
      const size = numeral.format(data.database_bytes / 1_000_000);
      database.replaceChildren(row('Base de datos', `${size} MB de 500 MB`, 'Tamaño actual · límite del plan Free'));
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
