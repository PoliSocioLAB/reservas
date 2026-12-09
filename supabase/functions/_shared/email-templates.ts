// Plantillas de correo institucional para PoliSocioLAB (UGR).
// Siguen el sistema visual «Plano de Aulario» del portal web (DESIGN.md):
// cabecera naranja institucional (#B84408) con logotipo oficial en blanco,
// superficie mineral (#F4F5F7 / #EAECEF / #FFFFFF), filetes de 1px (#D4D8E0 / #E5E8EE),
// cero sombras en reposo y cero barras laterales de acento.

const PORTAL_URL = 'https://polisociolab.github.io/reservas/';
const MY_BOOKINGS_URL = 'https://polisociolab.github.io/reservas/?vista=mis-reservas';
const FACULTY_LOGO_URL = 'https://polisociolab.github.io/reservas/assets/logo-facultad-blanco.png';

const FONT_SANS =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_MONO = "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";

const WEEKDAYS_ES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export function escapeHtml(text: string): string {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function stripHeaderControls(text: string): string {
  return String(text || '').replace(/[\r\n\x00-\x1F\x7F]+/g, ' ').trim();
}

const GO_UGR_LOCAL_RE = /^([a-z0-9][a-z0-9._+-]{0,63})@go\.ugr\.es$/i;
const VALID_LOCAL_RE = /^[a-z0-9][a-z0-9._+-]{0,63}$/i;

// Dirección alternativa institucional (no Google) de la UGR para poner en copia:
// - Estudiantado: e.usuario@go.ugr.es -> usuario@correo.ugr.es
// - PDI / PTGAS:  usuario@go.ugr.es   -> usuario@ugr.es
export function getAlternativeUgrEmail(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const match = clean.match(GO_UGR_LOCAL_RE);
  if (!match) return '';
  const local = match[1];
  if (local.startsWith('e.')) {
    const studentUser = local.slice(2);
    return VALID_LOCAL_RE.test(studentUser) ? `${studentUser}@correo.ugr.es` : '';
  }
  return `${local}@ugr.es`;
}

export function formatDateShortEs(isoDate: string): string {
  const parts = String(isoDate || '').split('-');
  if (parts.length !== 3) return String(isoDate || '');
  const [y, m, d] = parts;
  return `${d}/${m}/${y}`;
}

export function formatDateLongEs(isoDate: string): string {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return formatDateShortEs(isoDate);
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, monthIdx, day));
  if (Number.isNaN(dt.getTime())) return formatDateShortEs(isoDate);
  const weekday = WEEKDAYS_ES[dt.getUTCDay()];
  const month = MONTHS_ES[monthIdx];
  return `${weekday}, ${day} de ${month} de ${year}`;
}

export function formatTimeShort(t: string): string {
  return String(t || '').slice(0, 5);
}

interface LedgerRow {
  label: string;
  valueHtml: string;
  strong?: boolean;
  tabular?: boolean;
}

interface StatusBadge {
  label: string;
  bg: string;
  border: string;
  color: string;
}

interface ActionLink {
  label: string;
  href: string;
  variant: 'primary' | 'secondary';
}

function renderInstitutionalEmail(params: {
  preheader: string;
  heading: string;
  badge: StatusBadge;
  greeting?: string;
  lead: string;
  rows: LedgerRow[];
  note?: { label: string; text: string };
  action?: ActionLink;
  footnote?: string;
  referenceId: string;
}): string {
  const rowsHtml = params.rows
    .map((row, idx) => {
      const borderTop = idx === 0 ? '' : 'border-top:1px solid #E5E8EE;';
      const weight = row.strong ? 'font-weight:600;' : 'font-weight:400;';
      const tabular = row.tabular ? 'font-variant-numeric:tabular-nums;' : '';
      return `<tr>
                  <td valign="top" style="${borderTop}padding:10px 14px 10px 0;width:112px;font-size:13px;font-weight:600;line-height:1.45;color:#4C525C;">${escapeHtml(row.label)}</td>
                  <td valign="top" style="${borderTop}padding:10px 0;font-size:14px;${weight}${tabular}line-height:1.45;color:#171B20;">${row.valueHtml}</td>
                </tr>`;
    })
    .join('\n');

  const noteHtml = params.note
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;border-collapse:separate;border-spacing:0;background-color:#F9FAFB;border:1px solid #D4D8E0;border-radius:6px;">
              <tr>
                <td style="padding:14px 16px;">
                  <div style="font-size:12px;font-weight:700;line-height:1.3;color:#4C525C;margin-bottom:4px;">${escapeHtml(params.note.label)}</div>
                  <div style="font-size:14px;line-height:1.55;color:#171B20;">${escapeHtml(params.note.text).replaceAll('\n', '<br>')}</div>
                </td>
              </tr>
            </table>`
    : '';

  const actionHtml = params.action
    ? (() => {
        const isPrimary = params.action.variant === 'primary';
        const btnStyle = isPrimary
          ? 'display:inline-block;padding:11px 18px;background-color:#B84408;border:1px solid #B84408;border-radius:6px;color:#FFFFFF;font-size:14px;font-weight:700;line-height:1.2;text-decoration:none;'
          : 'display:inline-block;padding:10px 16px;background-color:#FFFFFF;border:1px solid #D4D8E0;border-radius:6px;color:#171B20;font-size:14px;font-weight:600;line-height:1.2;text-decoration:none;';
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;">
              <tr>
                <td><a href="${escapeHtml(params.action.href)}" style="${btnStyle}">${escapeHtml(params.action.label)}</a></td>
              </tr>
            </table>`;
      })()
    : '';

  const footnoteHtml = params.footnote
    ? `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#4C525C;">${escapeHtml(params.footnote)}</p>`
    : '';

  const greetingHtml = params.greeting
    ? `<p style="margin:18px 0 6px;font-size:15px;line-height:1.55;color:#171B20;">${escapeHtml(params.greeting)}</p>`
    : '';

  const leadTopMargin = params.greeting ? '0' : '14px';

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(params.heading)} · PoliSocioLAB</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F5F7;color:#171B20;font-family:${FONT_SANS};-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(params.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F5F7;">
    <tr>
      <td align="center" style="padding:28px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#FFFFFF;border:1px solid #D4D8E0;border-radius:8px;overflow:hidden;border-collapse:separate;border-spacing:0;">
          <tr>
            <td style="background-color:#B84408;border-bottom:1px solid #963605;padding:16px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:14px;border-right:1px solid rgba(255,255,255,0.28);">
                    <img src="${FACULTY_LOGO_URL}" width="128" height="34" alt="Facultad de Ciencias Políticas y Sociología, UGR" style="display:block;border:0;height:auto;color:#FFFFFF;font-size:11px;font-weight:700;">
                  </td>
                  <td valign="middle" style="padding-left:14px;">
                    <div style="font-size:17px;font-weight:800;line-height:1.15;letter-spacing:-0.02em;color:#FFFFFF;">PoliSocioLAB</div>
                    <div style="font-size:12px;line-height:1.3;color:#FDE4D4;margin-top:1px;">Reservas de laboratorios</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:12px;">
                    <h1 style="margin:0;font-size:21px;font-weight:800;line-height:1.2;letter-spacing:-0.025em;color:#171B20;">${escapeHtml(params.heading)}</h1>
                  </td>
                  <td align="right" valign="middle" style="white-space:nowrap;">
                    <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;line-height:1.2;background-color:${params.badge.bg};border:1px solid ${params.badge.border};color:${params.badge.color};">${escapeHtml(params.badge.label)}</span>
                  </td>
                </tr>
              </table>
              ${greetingHtml}
              <p style="margin:${leadTopMargin} 0 0;font-size:15px;line-height:1.55;color:#4C525C;">${escapeHtml(params.lead)}</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;border-collapse:collapse;border-top:1px solid #D4D8E0;border-bottom:1px solid #D4D8E0;">
                ${rowsHtml}
              </table>
              ${noteHtml}
              ${actionHtml}
              ${footnoteHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#EAECEF;border-top:1px solid #D4D8E0;padding:14px 24px;">
              <div style="font-size:12px;line-height:1.45;color:#4C525C;">PoliSocioLAB · Facultad de Ciencias Políticas y Sociología · Universidad de Granada</div>
              <div style="font-size:11px;line-height:1.4;color:#4C525C;margin-top:4px;">Referencia: <span style="font-family:${FONT_MONO};">${escapeHtml(params.referenceId)}</span></div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildBookingStatusEmail(booking: {
  id: string;
  requester_name: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  status: string;
  review_note: string;
  purpose: string;
  resource_label: string;
}): { subject: string; html: string; text: string } {
  const dateShort = formatDateShortEs(booking.booking_date);
  const dateLong = formatDateLongEs(booking.booking_date);
  const start = formatTimeShort(booking.start_time);
  const end = formatTimeShort(booking.end_time);
  const cleanLabel = stripHeaderControls(booking.resource_label);

  const metaByStatus: Record<
    string,
    {
      subject: string;
      heading: string;
      lead: string;
      badge: StatusBadge;
      noteLabel: string;
      action: ActionLink;
    }
  > = {
    APROBADA: {
      subject: `Reserva aprobada · ${cleanLabel} (${dateShort} ${start}–${end})`,
      heading: 'Reserva aprobada',
      lead: 'Tu turno en PoliSocioLAB está confirmado. Adjuntamos el archivo de calendario (.ics) por si quieres añadirlo a tu agenda.',
      badge: { label: 'Aprobada', bg: '#E7F4EF', border: '#9FD4C3', color: '#0B5542' },
      noteLabel: 'Observación del personal',
      action: { label: 'Ver mis reservas', href: MY_BOOKINGS_URL, variant: 'primary' },
    },
    RECHAZADA: {
      subject: `Solicitud rechazada · ${cleanLabel} (${dateShort} ${start}–${end})`,
      heading: 'Solicitud no aprobada',
      lead: 'No hemos podido aprobar esta solicitud de reserva.',
      badge: { label: 'Rechazada', bg: '#FDECEC', border: '#E8B4B4', color: '#9B1C1C' },
      noteLabel: 'Motivo indicado',
      action: { label: 'Consultar otros horarios', href: PORTAL_URL, variant: 'secondary' },
    },
    CANCELADA: {
      subject: `Reserva cancelada · ${cleanLabel} (${dateShort} ${start}–${end})`,
      heading: 'Reserva cancelada',
      lead: 'Esta reserva ha sido cancelada por el personal de la facultad.',
      badge: { label: 'Cancelada', bg: '#EAECEF', border: '#D4D8E0', color: '#4C525C' },
      noteLabel: 'Motivo indicado',
      action: { label: 'Consultar otros horarios', href: PORTAL_URL, variant: 'secondary' },
    },
  };

  const meta = metaByStatus[booking.status] ?? metaByStatus.RECHAZADA;
  const rows: LedgerRow[] = [
    { label: 'Espacio', valueHtml: escapeHtml(booking.resource_label), strong: true },
    { label: 'Fecha', valueHtml: escapeHtml(dateLong), strong: true, tabular: true },
    { label: 'Horario', valueHtml: `${escapeHtml(start)} – ${escapeHtml(end)}`, strong: true, tabular: true },
  ];
  if (booking.purpose) {
    rows.push({ label: 'Actividad', valueHtml: escapeHtml(booking.purpose) });
  }

  const cleanNote = String(booking.review_note || '').trim();
  const html = renderInstitutionalEmail({
    preheader: `${booking.resource_label} · ${dateLong}, ${start}–${end}`,
    heading: meta.heading,
    badge: meta.badge,
    greeting: `Hola, ${booking.requester_name}:`,
    lead: meta.lead,
    rows,
    note: cleanNote ? { label: meta.noteLabel, text: cleanNote } : undefined,
    action: meta.action,
    referenceId: booking.id,
  });

  const text = [
    `${meta.heading} (${meta.badge.label})`,
    '',
    `Hola, ${booking.requester_name}:`,
    meta.lead,
    '',
    `Espacio: ${booking.resource_label}`,
    `Fecha: ${dateLong}`,
    `Horario: ${start}–${end}`,
    booking.purpose ? `Actividad: ${booking.purpose}` : '',
    cleanNote ? `${meta.noteLabel}: ${cleanNote}` : '',
    `Referencia: ${booking.id}`,
    '',
    `${meta.action.label}: ${meta.action.href}`,
    '',
    'PoliSocioLAB · Facultad de Ciencias Políticas y Sociología · Universidad de Granada',
  ]
    .filter(Boolean)
    .join('\n');

  return { subject: meta.subject, html, text };
}

export function buildStaffAlertEmail(
  booking: {
    id: string;
    requester_name: string;
    requester_email: string;
    booking_date: string;
    start_time: string;
    end_time: string;
    purpose: string;
    resource_label: string;
  },
  adminUrl: string
): { subject: string; html: string; text: string } {
  const dateShort = formatDateShortEs(booking.booking_date);
  const dateLong = formatDateLongEs(booking.booking_date);
  const start = formatTimeShort(booking.start_time);
  const end = formatTimeShort(booking.end_time);
  const cleanLabel = stripHeaderControls(booking.resource_label);

  const subject = `Nueva solicitud de reserva · ${cleanLabel} (${dateShort} ${start}–${end})`;

  const requesterHtml =
    `<strong>${escapeHtml(booking.requester_name)}</strong><br>` +
    `<a href="mailto:${escapeHtml(booking.requester_email)}" style="color:#A63C06;text-decoration:underline;font-weight:400;">${escapeHtml(booking.requester_email)}</a>`;

  const rows: LedgerRow[] = [
    { label: 'Solicitante', valueHtml: requesterHtml },
    { label: 'Espacio', valueHtml: escapeHtml(booking.resource_label), strong: true },
    { label: 'Fecha', valueHtml: escapeHtml(dateLong), strong: true, tabular: true },
    { label: 'Horario', valueHtml: `${escapeHtml(start)} – ${escapeHtml(end)}`, strong: true, tabular: true },
  ];
  if (booking.purpose) {
    rows.push({ label: 'Actividad', valueHtml: escapeHtml(booking.purpose) });
  }

  const html = renderInstitutionalEmail({
    preheader: `${booking.requester_name} solicita ${booking.resource_label} (${dateShort}, ${start}–${end})`,
    heading: 'Nueva solicitud de reserva',
    badge: { label: 'Pendiente', bg: '#FEF4E2', border: '#E7C58B', color: '#7A4106' },
    lead: 'Tienes una solicitud pendiente de revisión en el panel de gestión.',
    rows,
    action: { label: 'Revisar en el panel de gestión', href: adminUrl, variant: 'primary' },
    footnote:
      'Si necesitas aclarar algún detalle antes de resolverla, puedes responder directamente a este correo.',
    referenceId: booking.id,
  });

  const text = [
    'Nueva solicitud de reserva (Pendiente)',
    '',
    'Tienes una solicitud pendiente de revisión en el panel de gestión.',
    '',
    `Solicitante: ${booking.requester_name} (${booking.requester_email})`,
    `Espacio: ${booking.resource_label}`,
    `Fecha: ${dateLong}`,
    `Horario: ${start}–${end}`,
    booking.purpose ? `Actividad: ${booking.purpose}` : '',
    `Referencia: ${booking.id}`,
    '',
    `Panel de gestión: ${adminUrl}`,
    '',
    'PoliSocioLAB · Facultad de Ciencias Políticas y Sociología · Universidad de Granada',
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}
