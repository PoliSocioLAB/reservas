// Plantillas de correo institucional para PoliSocioLAB (UGR).
// Siguen el sistema visual «Plano de Aulario» del portal web (DESIGN.md):
// cabecera blanca (#FFFFFF) con logotipo oficial de la facultad en su color naranja original,
// acento naranja institucional (#B84408) en acciones primarias, superficie mineral
// (#F4F5F7 / #EAECEF / #FFFFFF), filetes de 1px (#D4D8E0 / #E5E8EE),
// cero sombras en reposo y cero barras laterales de acento.

const PORTAL_URL = 'https://polisociolab.github.io/reservas/';
const PORTAL_DISPLAY_URL = 'https://polisociolab.github.io/reservas';
const MY_BOOKINGS_URL = 'https://polisociolab.github.io/reservas/?vista=mis-reservas';
const FACULTY_LOGO_URL = 'https://polisociolab.github.io/reservas/assets/logo-facultad-color.png';
const FEEDBACK_SURVEY_URL =
  'https://ucip.ugr.es/vicerrectorado/administracion/preguntas/responder?pantalla_uuid=159c1576-0b6b-11ee-8533-005056af5026';
const FEEDBACK_FACES_URL = 'https://polisociolab.github.io/reservas/assets/encuesta-caritas.png';

const RADIO_PDF_URL =
  'https://polisocio.ugr.es/sites/centros/polisocio/public/inline-files/Tutoriales%20e%20informacio%CC%81n%20para%20el%20uso%20del%20Laboratorio%20de%20Radio.pdf';
const RADIO_PAGE_URL = 'https://polisocio.ugr.es/investigacion/polisociolab/tallerradio';

function buildRadioTutorialsBlock(): { html: string; text: string } {
  const a = (href: string, label: string) =>
    `<a href="${href}" style="color:#963605;text-decoration:underline;">${escapeHtml(label)}</a>`;

  const html = `<div style="margin-top:20px;">
              <p style="margin:0 0 8px;font-size:14px;line-height:1.55;color:#171B20;"><strong>El uso del laboratorio de radio es autónomo.</strong> Antes de acudir a tu turno es obligatorio ver los videotutoriales de uso:</p>
              <ul style="margin:8px 0 0;padding-left:18px;font-size:14px;line-height:1.65;color:#171B20;">
                <li style="margin:0 0 4px;">${a('https://www.youtube.com/watch?v=10j30A0BUe8', 'Introducción al laboratorio')} y ${a('https://youtu.be/b5IVe5NcBw0', 'cómo prepararlo para grabar')}</li>
                <li style="margin:0 0 4px;">${a('https://youtu.be/vU_tUyDlEng', 'Mesa de sonido')}, ${a('https://youtu.be/d50Gn3GsER0', 'OBS desde control')} y ${a('https://youtu.be/k0zz5IaTqBE', 'uso del croma')}</li>
                <li style="margin:0 0 4px;">Podcasts (Audacity): ${a('https://youtu.be/c6CWc_yL_E0', 'preparación')}, ${a('https://youtu.be/fEtY5xEda1k', 'parte 1')}, ${a('https://youtu.be/5ujw4uTWudw', 'parte 2')} y ${a('https://youtu.be/YRf1lv5K1AA', 'parte 3')}</li>
                <li style="margin:0;">${a(RADIO_PDF_URL, 'Guía en PDF')} y ${a(RADIO_PAGE_URL, 'información del laboratorio de radio')}</li>
              </ul>
            </div>`;

  const text = [
    '',
    'El uso del laboratorio de radio es autónomo. Antes de acudir a tu turno es obligatorio ver los videotutoriales de uso:',
    '- Introducción al laboratorio: https://www.youtube.com/watch?v=10j30A0BUe8',
    '- Cómo prepararlo para grabar: https://youtu.be/b5IVe5NcBw0',
    '- Mesa de sonido: https://youtu.be/vU_tUyDlEng',
    '- OBS desde control: https://youtu.be/d50Gn3GsER0',
    '- Uso del croma: https://youtu.be/k0zz5IaTqBE',
    '- Podcasts (Audacity): https://youtu.be/c6CWc_yL_E0 | https://youtu.be/fEtY5xEda1k | https://youtu.be/5ujw4uTWudw | https://youtu.be/YRf1lv5K1AA',
    `- Guía en PDF: ${RADIO_PDF_URL}`,
    `- Información del laboratorio de radio: ${RADIO_PAGE_URL}`,
  ].join('\n');

  return { html, text };
}

function buildManualPortalHintBlock(): { html: string; text: string } {
  const html = `<p style="margin:20px 0 0;padding-top:16px;border-top:1px solid #E5E8EE;font-size:13.5px;line-height:1.55;color:#4C525C;">Para próximas ocasiones, puedes utilizar la plataforma <a href="${PORTAL_URL}" style="color:#963605;font-weight:600;text-decoration:underline;">${PORTAL_DISPLAY_URL}</a> para reservar los laboratorios de la facultad.</p>`;
  const text = `Para próximas ocasiones, puedes utilizar la plataforma ${PORTAL_DISPLAY_URL} para reservar los laboratorios de la facultad.`;
  return { html, text };
}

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

function renderLedgerRows(rows: LedgerRow[]): string {
  return rows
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
}

function renderInstitutionalEmail(params: {
  preheader: string;
  heading: string;
  badge?: StatusBadge;
  greeting?: string;
  lead: string;
  rows: LedgerRow[];
  callout?: { label: string; text: string };
  customBlockHtml?: string;
  note?: { label: string; text: string };
  action?: ActionLink;
  footnote?: string;
  postFootnoteHtml?: string;
  referenceId: string;
}): string {
  const rowsHtml = renderLedgerRows(params.rows);

  const calloutHtml = params.callout
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;border-collapse:separate;border-spacing:0;background-color:#FEF4E2;border:1px solid #E7C58B;border-radius:6px;">
              <tr>
                <td style="padding:14px 16px;">
                  <div style="font-size:12px;font-weight:700;line-height:1.3;letter-spacing:0.02em;text-transform:uppercase;color:#7A4106;margin-bottom:5px;">${escapeHtml(params.callout.label)}</div>
                  <div style="font-size:14px;font-weight:600;line-height:1.5;color:#171B20;">${escapeHtml(params.callout.text)}</div>
                </td>
              </tr>
            </table>`
    : '';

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
  const postFootnoteHtml = params.postFootnoteHtml || '';

  const greetingHtml = params.greeting
    ? `<p style="margin:18px 0 6px;font-size:15px;line-height:1.55;color:#171B20;">${escapeHtml(params.greeting)}</p>`
    : '';

  const rowsBlockHtml = params.rows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;border-collapse:collapse;border-top:1px solid #D4D8E0;border-bottom:1px solid #D4D8E0;">
                ${rowsHtml}
              </table>`
    : '';
  const customBlockHtml = params.customBlockHtml || '';

  const badgeCellHtml = params.badge
    ? `<td align="right" valign="middle" style="white-space:nowrap;">
                    <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;line-height:1.2;background-color:${params.badge.bg};border:1px solid ${params.badge.border};color:${params.badge.color};">${escapeHtml(params.badge.label)}</span>
                  </td>`
    : '';

  const leadTopMargin = params.greeting ? '0' : '14px';

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(params.heading)} | PoliSocioLAB</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F5F7;color:#171B20;font-family:${FONT_SANS};-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(params.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F5F7;">
    <tr>
      <td align="center" style="padding:28px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#FFFFFF;border:1px solid #D4D8E0;border-radius:8px;overflow:hidden;border-collapse:separate;border-spacing:0;">
          <tr>
            <td style="background-color:#FFFFFF;border-bottom:1px solid #D4D8E0;padding:16px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:14px;border-right:1px solid #D4D8E0;">
                    <img src="${FACULTY_LOGO_URL}" width="136" height="36" alt="Facultad de Ciencias Políticas y Sociología, UGR" style="display:block;border:0;height:auto;color:#B84408;font-size:11px;font-weight:700;">
                  </td>
                  <td valign="middle" style="padding-left:14px;">
                    <div style="font-size:17px;font-weight:800;line-height:1.15;letter-spacing:-0.025em;color:#171B20;">PoliSocioLAB</div>
                    <div style="font-size:12px;line-height:1.3;color:#4C525C;margin-top:1px;">Reservas de laboratorios</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="${params.badge ? 'padding-right:12px;' : ''}">
                    <h1 style="margin:0;font-size:21px;font-weight:800;line-height:1.2;letter-spacing:-0.025em;color:#171B20;">${escapeHtml(params.heading)}</h1>
                  </td>
                  ${badgeCellHtml}
                </tr>
              </table>
              ${greetingHtml}
              <p style="margin:${leadTopMargin} 0 0;font-size:15px;line-height:1.55;color:#4C525C;">${escapeHtml(params.lead)}</p>
              ${rowsBlockHtml}
              ${calloutHtml}
              ${customBlockHtml}
              ${noteHtml}
              ${actionHtml}
              ${footnoteHtml}
              ${postFootnoteHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#EAECEF;border-top:1px solid #D4D8E0;padding:14px 24px;">
              <div style="font-size:12px;line-height:1.45;color:#4C525C;">PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)</div>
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
  resource_id?: string;
  created_by_staff?: boolean;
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
      callout?: { label: string; text: string };
      noteLabel: string;
      action: ActionLink;
    }
  > = {
    APROBADA: {
      subject: `Reserva aprobada: ${cleanLabel} (${dateShort}, ${start}–${end})`,
      heading: 'Reserva aprobada',
      lead: 'Hemos aprobado tu solicitud de reserva.',
      badge: { label: 'Aprobada', bg: '#E7F4EF', border: '#9FD4C3', color: '#0B5542' },
      callout: {
        label: 'Acceso al laboratorio',
        text: 'Recuerda que debes pasar por conserjería para registrar la entrada y salida del laboratorio.',
      },
      noteLabel: 'Observación del personal',
      action: { label: 'Ver mis reservas', href: MY_BOOKINGS_URL, variant: 'primary' },
    },
    RECHAZADA: {
      subject: `Solicitud rechazada: ${cleanLabel} (${dateShort}, ${start}–${end})`,
      heading: 'Solicitud no aprobada',
      lead: 'No hemos podido aprobar esta solicitud de reserva.',
      badge: { label: 'Rechazada', bg: '#FDECEC', border: '#E8B4B4', color: '#9B1C1C' },
      noteLabel: 'Motivo indicado',
      action: { label: 'Consultar otros horarios', href: PORTAL_URL, variant: 'secondary' },
    },
    CANCELADA: {
      subject: `Reserva cancelada: ${cleanLabel} (${dateShort}, ${start}–${end})`,
      heading: 'Reserva cancelada',
      lead: 'Esta reserva ha sido cancelada por el personal de la facultad.',
      badge: { label: 'Cancelada', bg: '#EAECEF', border: '#D4D8E0', color: '#4C525C' },
      noteLabel: 'Motivo indicado',
      action: { label: 'Consultar otros horarios', href: PORTAL_URL, variant: 'secondary' },
    },
    CADUCADA: {
      subject: `Reserva cancelada: solicitud no confirmada (${cleanLabel}, ${dateShort}, ${start}–${end})`,
      heading: 'Solicitud no confirmada a tiempo',
      lead: 'Tu solicitud no ha podido confirmarse antes del inicio del turno y ha quedado sin efecto. Si sigues necesitando el laboratorio, puedes solicitar otra franja desde el portal.',
      badge: { label: 'Caducada', bg: '#EAECEF', border: '#D4D8E0', color: '#4C525C' },
      noteLabel: 'Detalle',
      action: { label: 'Solicitar otro horario', href: PORTAL_URL, variant: 'primary' },
    },
  };

  const meta = metaByStatus[booking.status] ?? metaByStatus.RECHAZADA;
  const isManual = booking.created_by_staff === true;
  const lead =
    isManual && booking.status === 'APROBADA'
      ? 'Hemos registrado tu reserva en PoliSocioLAB.'
      : meta.lead;
  const manualPortalHint = isManual ? buildManualPortalHintBlock() : null;
  const action = isManual ? undefined : meta.action;
  const rows: LedgerRow[] = [
    { label: 'Espacio', valueHtml: escapeHtml(booking.resource_label), strong: true },
    { label: 'Fecha', valueHtml: escapeHtml(dateLong), strong: true, tabular: true },
    { label: 'Horario', valueHtml: `${escapeHtml(start)} – ${escapeHtml(end)}`, strong: true, tabular: true },
  ];
  if (booking.purpose) {
    rows.push({ label: 'Actividad', valueHtml: escapeHtml(booking.purpose) });
  }

  const isApprovedRadio =
    booking.status === 'APROBADA' &&
    (String(booking.resource_id || '').trim().toUpperCase() === 'RADIO' ||
      /\bradio\b/i.test(booking.resource_label));
  const radioTutorials = isApprovedRadio ? buildRadioTutorialsBlock() : null;

  const rawNote = String(booking.review_note || '').trim();
  const cleanNote =
    booking.status === 'CADUCADA' && rawNote === 'Solicitud no confirmada antes del inicio del turno.'
      ? ''
      : rawNote;
  const html = renderInstitutionalEmail({
    preheader: `${booking.resource_label}: ${dateLong}, ${start}–${end}`,
    heading: meta.heading,
    badge: meta.badge,
    greeting: `Hola, ${booking.requester_name}:`,
    lead,
    rows,
    callout: meta.callout,
    customBlockHtml: radioTutorials?.html,
    note: cleanNote ? { label: meta.noteLabel, text: cleanNote } : undefined,
    action,
    postFootnoteHtml: manualPortalHint?.html,
    referenceId: booking.id,
  });

  const text = [
    `${meta.heading} (${meta.badge.label})`,
    '',
    `Hola, ${booking.requester_name}:`,
    lead,
    '',
    `Espacio: ${booking.resource_label}`,
    `Fecha: ${dateLong}`,
    `Horario: ${start}–${end}`,
    booking.purpose ? `Actividad: ${booking.purpose}` : '',
    meta.callout ? `\n${meta.callout.label}: ${meta.callout.text}` : '',
    radioTutorials ? radioTutorials.text : '',
    cleanNote ? `${meta.noteLabel}: ${cleanNote}` : '',
    `Referencia: ${booking.id}`,
    '',
    action ? `${action.label}: ${action.href}` : '',
    manualPortalHint ? manualPortalHint.text : '',
    '',
    'PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)',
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

  const subject = `Nueva solicitud de reserva: ${cleanLabel} (${dateShort}, ${start}–${end})`;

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
    'PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)',
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

const ROOM_LOCATIONS_DIGEST: Record<string, string> = {
  RADIO: '1.ª planta, ala B',
  CUALITATIVO1: '2.ª planta, aula 27',
  CUALITATIVO2: '2.ª planta, aula 27',
  CUANTITATIVO: '2.ª planta, aula 29',
};

export interface DigestBookingRow {
  id: string;
  created_at?: string;
  requester_name: string;
  requester_email: string;
  purpose: string;
  room: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  resource_label: string;
}

interface DigestRowOptions {
  todayIso: string;
  urgentCutoffIso: string;
  /** Sin motivo, para que quepan más solicitudes. */
  compact?: boolean;
}

function buildDigestRow(b: DigestBookingRow, options: DigestRowOptions): LedgerRow {
  const start = formatTimeShort(b.start_time);
  const end = formatTimeShort(b.end_time);
  const shortDate = formatDateShortEs(b.booking_date);
  const isToday = b.booking_date === options.todayIso;
  const isNear = !isToday && b.booking_date <= options.urgentCutoffIso;
  const dayTag = isToday ? ' (HOY)' : isNear ? ' (Próxima)' : '';
  const loc = ROOM_LOCATIONS_DIGEST[b.room] || '';
  const cleanPurpose = String(b.purpose || '').trim();
  const shortPurpose =
    cleanPurpose.length > 90 ? `${cleanPurpose.slice(0, 89).trimEnd()}…` : cleanPurpose;

  const valueParts = [
    `<strong>${escapeHtml(b.resource_label)}</strong>${loc ? ` <span style="color:#4C525C;">(${escapeHtml(loc)})</span>` : ''}`,
    `${escapeHtml(b.requester_name)} (<a href="mailto:${escapeHtml(b.requester_email)}" style="color:#A63C06;text-decoration:underline;">${escapeHtml(b.requester_email)}</a>)`,
  ];
  if (shortPurpose && !options.compact) {
    valueParts.push(`<span style="color:#4C525C;">${escapeHtml(shortPurpose)}</span>`);
  }

  return {
    label: `${shortDate} ${start}–${end}${dayTag}`,
    valueHtml: valueParts.join('<br>'),
    tabular: true,
  };
}

function buildDigestTextLine(b: DigestBookingRow, options: DigestRowOptions): string {
  const start = formatTimeShort(b.start_time);
  const end = formatTimeShort(b.end_time);
  const shortDate = formatDateShortEs(b.booking_date);
  const isToday = b.booking_date === options.todayIso;
  const dayTag = isToday ? ' [HOY]' : b.booking_date <= options.urgentCutoffIso ? ' [PRÓXIMA]' : '';
  const loc = ROOM_LOCATIONS_DIGEST[b.room] ? ` (${ROOM_LOCATIONS_DIGEST[b.room]})` : '';
  const cleanPurpose = String(b.purpose || '').trim();
  const shortPurpose =
    cleanPurpose.length > 90 ? `${cleanPurpose.slice(0, 89).trimEnd()}…` : cleanPurpose;
  return `- ${shortDate} ${start}–${end}${dayTag}: ${b.resource_label}${loc}, ${b.requester_name} (${b.requester_email})${shortPurpose && !options.compact ? ` - ${shortPurpose}` : ''}`;
}

export function buildStaffDigestEmail(
  bookings: DigestBookingRow[],
  adminUrl: string,
  options: { mode: 'all' | 'urgent'; todayIso: string; urgentCutoffIso: string }
): { subject: string; html: string; text: string } {
  const total = bookings.length;
  const urgentCount = bookings.filter((b) => b.booking_date <= options.urgentCutoffIso).length;
  const dateShort = formatDateShortEs(options.todayIso);
  const isUrgent = options.mode === 'urgent';

  const subject = isUrgent
    ? `Nueva solicitud de reserva: ${total} ${total === 1 ? 'pendiente próxima' : 'pendientes próximas'} (${dateShort})`
    : `Nueva solicitud de reserva: resumen de ${total} ${total === 1 ? 'pendiente' : 'pendientes'}${urgentCount ? ` (${urgentCount} ${urgentCount === 1 ? 'próxima' : 'próximas'})` : ''} (${dateShort})`;

  const heading = isUrgent
    ? 'Solicitudes pendientes próximas'
    : 'Resumen de solicitudes pendientes';

  const badgeLabel = isUrgent
    ? `${total} ${total === 1 ? 'próxima' : 'próximas'}`
    : `${total} ${total === 1 ? 'pendiente' : 'pendientes'}`;

  const lead = isUrgent
    ? 'Quedan solicitudes pendientes para fechas próximas que requieren confirmación antes del inicio del turno.'
    : 'Solicitudes actualmente pendientes de revisión en el panel de gestión, ordenadas por proximidad.';

  const MAX_ITEMS = 15;
  const shown = bookings.slice(0, MAX_ITEMS);
  const overflow = total - shown.length;

  const rows = shown.map((b) => buildDigestRow(b, options));

  const footnoteParts = [
    overflow > 0
      ? `Se muestran las ${MAX_ITEMS} más próximas; hay ${overflow} más en el panel de gestión.`
      : '',
    'Las solicitudes sin confirmar caducan automáticamente 30 minutos antes del inicio del turno con aviso al solicitante.',
  ].filter(Boolean);

  const html = renderInstitutionalEmail({
    preheader: `${total} ${total === 1 ? 'solicitud pendiente' : 'solicitudes pendientes'} de revisión en PoliSocioLAB`,
    heading,
    badge: { label: badgeLabel, bg: '#FEF4E2', border: '#E7C58B', color: '#7A4106' },
    lead,
    rows,
    action: { label: 'Abrir panel de gestión', href: adminUrl, variant: 'primary' },
    footnote: footnoteParts.join(' '),
    referenceId: `resumen-${options.todayIso}-${options.mode}`,
  });

  const textLines = [
    `${heading} (${badgeLabel})`,
    '',
    lead,
    '',
    ...shown.map((b) => buildDigestTextLine(b, options)),
    overflow > 0 ? `… y ${overflow} solicitudes más en el panel de gestión.` : '',
    '',
    `Panel de gestión: ${adminUrl}`,
    '',
    'Las solicitudes sin confirmar caducan automáticamente 30 minutos antes del inicio del turno con aviso al solicitante.',
    'PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)',
  ];

  return {
    subject,
    html,
    text: textLines.filter((line) => line !== undefined && line !== null).join('\n').trim(),
  };
}

// El puente de correo (Code.gs) rechaza mensajes de más de 30000 caracteres en HTML o 10000 en texto.
const MAX_DIGEST_HTML = 28000;
const MAX_DIGEST_TEXT = 9000;

function formatDayMonthEs(isoDate: string): string {
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${isoDate}T00:00:00Z`)
  );
}

/** Resumen del primer día laborable tras festivos o vacaciones. */
export function buildClosureDigestEmail(
  groups: { received: DigestBookingRow[]; earlier: DigestBookingRow[]; expired: DigestBookingRow[] },
  adminUrl: string,
  options: { closure: { start: string; end: string }; todayIso: string; urgentCutoffIso: string }
): { subject: string; html: string; text: string } {
  const { closure } = options;
  const singleDay = closure.start === closure.end;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const range = singleDay
    ? formatDateShortEs(closure.start)
    : `${formatDateShortEs(closure.start)} al ${formatDateShortEs(closure.end)}`;
  const received = groups.received.length;
  const subject = `Nueva solicitud de reserva: ${
    received
      ? count(received, 'recibida', 'recibidas')
      : count(groups.expired.length, 'caducada', 'caducadas')
  } durante el cierre (${range})`;
  const heading = 'Solicitudes recibidas durante el cierre';
  const lead = singleDay
    ? `La facultad cerró el ${formatDayMonthEs(closure.start)}.`
    : `La facultad cerró del ${formatDayMonthEs(closure.start)} al ${formatDayMonthEs(closure.end)}.`;
  const badgeLabel = received
    ? count(received, 'pendiente', 'pendientes')
    : count(groups.expired.length, 'caducada', 'caducadas');
  const footnote =
    'Las solicitudes sin confirmar caducan automáticamente 30 minutos antes de la hora reservada, con aviso al solicitante.';

  const render = (limit: number, compact: boolean) => {
    // El espacio se reparte por prioridad: recibidas en el cierre, caducadas y pendientes anteriores.
    let left = limit;
    const sections = [
      { title: 'Pendientes de revisar', items: groups.received },
      { title: 'Caducadas antes de poder revisarlas', items: groups.expired },
      { title: 'Pendientes desde antes del cierre', items: groups.earlier },
    ]
      .filter((section) => section.items.length > 0)
      .map((section) => {
        const shown = section.items.slice(0, left);
        left -= shown.length;
        const hidden = section.items.length - shown.length;
        return { ...section, shown, more: hidden > 0 ? `Hay ${hidden} más en el panel de gestión.` : '' };
      });
    const rowOptions = { ...options, compact };

    const sectionsHtml = sections
      .map(
        (section) => `<h2 style="margin:24px 0 8px;font-size:15px;font-weight:700;line-height:1.3;color:#171B20;">${escapeHtml(section.title)} (${section.items.length})</h2>
              ${
                section.shown.length
                  ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border-top:1px solid #D4D8E0;border-bottom:1px solid #D4D8E0;">
                ${renderLedgerRows(section.shown.map((b) => buildDigestRow(b, rowOptions)))}
              </table>`
                  : ''
              }${section.more ? `<p style="margin:8px 0 0;font-size:13px;line-height:1.5;color:#4C525C;">${section.more}</p>` : ''}`
      )
      .join('\n');

    const html = renderInstitutionalEmail({
      preheader: `${badgeLabel} en PoliSocioLAB`,
      heading,
      badge: { label: badgeLabel, bg: '#FEF4E2', border: '#E7C58B', color: '#7A4106' },
      lead,
      rows: [],
      customBlockHtml: sectionsHtml,
      action: { label: 'Abrir panel de gestión', href: adminUrl, variant: 'primary' },
      footnote,
      referenceId: `resumen-${options.todayIso}-reapertura`,
    });
    const text = [
      heading,
      '',
      lead,
      ...sections.flatMap((section) => [
        '',
        `${section.title} (${section.items.length})`,
        ...section.shown.map((b) => buildDigestTextLine(b, rowOptions)),
        ...(section.more ? [section.more] : []),
      ]),
      '',
      `Panel de gestión: ${adminUrl}`,
      '',
      footnote,
      'PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)',
    ].join('\n');
    return { html, text };
  };

  const fits = (email: { html: string; text: string }) =>
    email.html.length <= MAX_DIGEST_HTML && email.text.length <= MAX_DIGEST_TEXT;
  const total = received + groups.expired.length + groups.earlier.length;
  let email = render(total, false);
  if (!fits(email)) email = render(total, true);
  for (let limit = Math.min(total, 60); limit > 0 && !fits(email); limit--) email = render(limit, true);

  return { subject, ...email };
}

export function buildPostVisitFeedbackEmail(booking: {
  id: string;
  requester_name: string;
  resource_label: string;
  booking_date: string;
  start_time: string;
  end_time: string;
}): { subject: string; html: string; text: string } {
  const cleanLabel = stripHeaderControls(booking.resource_label);
  const dateShort = formatDateShortEs(booking.booking_date);
  const start = formatTimeShort(booking.start_time);
  const end = formatTimeShort(booking.end_time);

  const subject = `¿Qué tal tu experiencia en PoliSocioLAB? (${cleanLabel})`;
  const lead = `Gracias por visitar el ${booking.resource_label} (${dateShort}, ${start}–${end}).`;

  const ratingCardHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;border-collapse:separate;border-spacing:0;background-color:#F9FAFB;border:1px solid #D4D8E0;border-radius:8px;">
              <tr>
                <td align="center" style="padding:22px 18px 18px;">
                  <a href="${FEEDBACK_SURVEY_URL}" style="display:inline-block;text-decoration:none;border:0;">
                    <img src="${FEEDBACK_FACES_URL}" width="290" height="50" alt="Escala de satisfacción de 1 a 5: No me gusta, Decepción, Conforme, Me gusta, Me encanta" style="display:block;border:0;height:auto;max-width:100%;margin:0 auto;">
                  </a>
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px auto 0;">
                    <tr>
                      <td align="center"><a href="${FEEDBACK_SURVEY_URL}" style="display:inline-block;padding:11px 20px;background-color:#B84408;border:1px solid #B84408;border-radius:6px;color:#FFFFFF;font-size:14px;font-weight:700;line-height:1.2;text-decoration:none;">Valorar el laboratorio</a></td>
                    </tr>
                  </table>
                  <div style="font-size:12px;line-height:1.4;color:#4C525C;margin-top:10px;">Encuesta anónima de Calidad UGR</div>
                </td>
              </tr>
            </table>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;border-collapse:separate;border-spacing:0;background-color:#FEF4E2;border:1px solid #E7C58B;border-radius:6px;">
              <tr>
                <td style="padding:14px 16px;">
                  <div style="font-size:14px;line-height:1.5;color:#171B20;"><strong>Esta encuesta valora solo tu experiencia en el laboratorio.</strong> Para comentarios sobre el portal de reservas, escribe a <a href="mailto:vcalero@ugr.es" style="color:#963605;font-weight:700;text-decoration:underline;">vcalero@ugr.es</a> o <a href="mailto:godoy@go.ugr.es" style="color:#963605;font-weight:700;text-decoration:underline;">godoy@go.ugr.es</a>.</div>
                </td>
              </tr>
            </table>`;

  const html = renderInstitutionalEmail({
    preheader: `Valora tu experiencia en el ${booking.resource_label}.`,
    heading: '¿Qué tal el laboratorio?',
    greeting: `Hola, ${booking.requester_name}:`,
    lead,
    rows: [],
    customBlockHtml: ratingCardHtml,
    referenceId: booking.id,
  });

  const text = [
    '¿Qué tal el laboratorio?',
    '',
    `Hola, ${booking.requester_name}:`,
    lead,
    '',
    `Valorar el laboratorio (encuesta anónima de Calidad UGR): ${FEEDBACK_SURVEY_URL}`,
    '',
    'Esta encuesta valora solo tu experiencia en el laboratorio. Para comentarios sobre el portal de reservas, escribe a vcalero@ugr.es o godoy@go.ugr.es.',
    '',
    'PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)',
  ].join('\n');

  return { subject, html, text };
}

export interface ReminderBookingItem {
  id: string;
  resource_id?: string;
  resource_label: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  purpose?: string;
  created_by_staff?: boolean;
}

export function buildBookingReminderEmail(params: {
  requester_name: string;
  booking_date: string;
  bookings: ReminderBookingItem[];
}): { subject: string; html: string; text: string } {
  const list = params.bookings;
  const single = list.length === 1 ? list[0] : null;
  const dateShort = formatDateShortEs(params.booking_date);
  const dateLong = formatDateLongEs(params.booking_date);
  const hasRadio = list.some(
    (b) =>
      String(b.resource_id || '').trim().toUpperCase() === 'RADIO' ||
      /\bradio\b/i.test(b.resource_label)
  );

  const subject = single
    ? `Recordatorio de reserva: ${stripHeaderControls(single.resource_label)} (mañana, ${formatTimeShort(single.start_time)}–${formatTimeShort(single.end_time)})`
    : `Recordatorio de reserva: ${list.length} turnos mañana (${dateShort})`;

  const heading = single ? 'Recordatorio de tu reserva' : 'Recordatorio de tus reservas';
  const lead = single
    ? `Te recordamos que mañana, ${dateLong}, tienes reserva en PoliSocioLAB.`
    : `Te recordamos que mañana, ${dateLong}, tienes ${list.length} reservas en PoliSocioLAB.`;

  const rows: LedgerRow[] = single
    ? [
        { label: 'Espacio', valueHtml: escapeHtml(single.resource_label), strong: true },
        { label: 'Fecha', valueHtml: escapeHtml(dateLong), strong: true, tabular: true },
        {
          label: 'Horario',
          valueHtml: `${escapeHtml(formatTimeShort(single.start_time))} – ${escapeHtml(formatTimeShort(single.end_time))}`,
          strong: true,
          tabular: true,
        },
        ...(single.purpose ? [{ label: 'Actividad', valueHtml: escapeHtml(single.purpose) }] : []),
      ]
    : list.map((b) => {
        const slot = `${formatTimeShort(b.start_time)} – ${formatTimeShort(b.end_time)}`;
        const detail = b.purpose
          ? `${escapeHtml(b.resource_label)}<br><span style="font-size:13px;font-weight:400;color:#4C525C;">${escapeHtml(b.purpose)}</span>`
          : escapeHtml(b.resource_label);
        return { label: slot, valueHtml: detail, strong: true, tabular: true };
      });

  const radioTutorials = hasRadio ? buildRadioTutorialsBlock() : null;
  const hasManual = list.some((b) => b.created_by_staff === true);
  const allManual = list.length > 0 && list.every((b) => b.created_by_staff === true);
  const manualPortalHint = hasManual ? buildManualPortalHintBlock() : null;
  const reminderAction: ActionLink | undefined = allManual
    ? undefined
    : { label: 'Ver mis reservas', href: MY_BOOKINGS_URL, variant: 'primary' };
  const callout = {
    label: 'Acceso al laboratorio',
    text: 'Recuerda que debes pasar por conserjería para registrar la entrada y salida del laboratorio.',
  };
  const footnote =
    'Si al final no vas a poder acudir, responde a este correo para que podamos liberar el espacio.';

  const html = renderInstitutionalEmail({
    preheader: single
      ? `Mañana: ${single.resource_label} (${formatTimeShort(single.start_time)}–${formatTimeShort(single.end_time)}).`
      : `Mañana tienes ${list.length} reservas en PoliSocioLAB.`,
    heading,
    greeting: `Hola, ${params.requester_name}:`,
    lead,
    rows,
    callout,
    customBlockHtml: radioTutorials?.html,
    action: reminderAction,
    footnote,
    postFootnoteHtml: manualPortalHint?.html,
    referenceId: list[0]?.id || `reminder-${params.booking_date}`,
  });

  const textLines: Array<string | null> = [
    heading,
    '',
    `Hola, ${params.requester_name}:`,
    lead,
    '',
    ...list.map(
      (b) =>
        `- ${formatTimeShort(b.start_time)}–${formatTimeShort(b.end_time)}: ${b.resource_label}${b.purpose ? ` (${b.purpose})` : ''}`
    ),
    '',
    `${callout.label}: ${callout.text}`,
    radioTutorials ? radioTutorials.text : null,
    '',
    footnote,
    reminderAction ? `${reminderAction.label}: ${reminderAction.href}` : null,
    manualPortalHint ? manualPortalHint.text : null,
    '',
    'PoliSocioLAB, Facultad de Ciencias Políticas y Sociología (Universidad de Granada)',
  ];

  return { subject, html, text: textLines.filter((line): line is string => line !== null).join('\n') };
}
