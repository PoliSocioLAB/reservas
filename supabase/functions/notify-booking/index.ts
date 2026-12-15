// Supabase Edge Function: notify-booking
// Envía correos automáticos de aprobación, rechazo o cancelación desde la cuenta institucional de PoliSocioLAB
// Soporta puente Mail Relay (Apps Script), Brevo o Resend.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { recordMailOutcome } from '../_shared/mail-outcome.ts';
import {
  buildBookingStatusEmail,
  formatTimeShort,
  getAlternativeUgrEmail,
} from '../_shared/email-templates.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UGR_EMAIL_REGEX = /^[a-z0-9][a-z0-9._+-]{0,63}@([a-z0-9-]+\.)*ugr\.es$/i;
const DEFAULT_ALLOWED_ORIGINS = ['https://polisociolab.github.io'];
const RESEND_COOLDOWN_MS = 30_000;

function getAllowedOrigins(): string[] {
  const configured = Deno.env.get('ALLOWED_ORIGINS') || '';
  const list = configured
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_ALLOWED_ORIGINS;
}

function getCorsHeaders(req: Request): { headers: Record<string, string>; originAllowed: boolean } {
  const origin = req.headers.get('Origin') || '';
  const allowed = getAllowedOrigins();
  const originAllowed = !origin || allowed.includes(origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return { headers, originAllowed };
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function hasOAuthAmr(token: string): boolean {
  const payload = decodeJwtPayload(token);
  const amr = payload?.amr;
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => typeof entry === 'object' && entry !== null && (entry as { method?: unknown }).method === 'oauth');
}

// Escape RFC 5545 (§3.3.11) para valores TEXT en archivos .ics (evita inyección CRLF/propiedades)
function escapeIcsText(text: string): string {
  return String(text || '')
    .replace(/\r\n|\r/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\n', '\\n');
}

function buildIcs(booking: {
  id: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  resource_label: string;
  purpose: string;
}): string {
  const ymd = booking.booking_date.replaceAll('-', '');
  const startHm = formatTimeShort(booking.start_time).replace(':', '') + '00';
  const endHm = formatTimeShort(booking.end_time).replace(':', '') + '00';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const safeId = escapeIcsText(booking.id);
  const safeLabel = escapeIcsText(booking.resource_label);
  const safePurpose = booking.purpose ? escapeIcsText(booking.purpose) : '';

  const desc = [
    `Reserva aprobada en PoliSocioLAB (${safeLabel}).`,
    safePurpose ? `Actividad: ${safePurpose}` : '',
    `Referencia: ${safeId}`,
  ]
    .filter(Boolean)
    .join('\\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PoliSocioLAB UGR//Reservas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${safeId}@polisociolab.ugr.es`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=Europe/Madrid:${ymd}T${startHm}`,
    `DTEND;TZID=Europe/Madrid:${ymd}T${endHm}`,
    `SUMMARY:PoliSocioLAB: ${safeLabel}`,
    'LOCATION:Facultad de Ciencias Políticas y Sociología\\, Universidad de Granada',
    `DESCRIPTION:${desc}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function toBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function sendViaMailRelay(params: {
  relayUrl: string;
  relaySecret: string;
  fromName: string;
  replyTo?: string;
  toEmail: string;
  ccEmail?: string;
  subject: string;
  html: string;
  text: string;
  icsContent?: string;
}) {
  const res = await fetch(params.relayUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: params.relaySecret,
      to: params.toEmail,
      cc: params.ccEmail || '',
      subject: params.subject,
      text: params.text,
      html: params.html,
      name: params.fromName,
      replyTo: params.replyTo || '',
      ics: params.icsContent || '',
    }),
  });

  const raw = await res.text();
  let parsed: { ok?: boolean; error?: string } | null = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error('Mail relay respuesta no JSON:', res.status, raw.slice(0, 300));
    throw new Error(`Error del servicio de correo (HTTP ${res.status}).`);
  }
  if (!res.ok || !parsed?.ok) {
    console.error('Mail relay devolvió error:', res.status, parsed?.error || 'sin detalle');
    throw new Error(`El servicio de correo rechazó el envío (HTTP ${res.status}).`);
  }
}

async function syncBookingSheetViaRelay(params: {
  relayUrl: string;
  relaySecret: string;
  booking: {
    id: string;
    status: string;
    date: string;
    start: string;
    end: string;
    resource_id: string;
    seat_ids: string[];
    requester_name: string;
    requester_email: string;
    contact_email: string;
    purpose: string;
  };
}): Promise<{ ok: boolean; action?: string; sheet?: string; row?: number; skipped?: boolean; error?: string }> {
  try {
    const res = await fetch(params.relayUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        secret: params.relaySecret,
        action: 'sync_sheet',
        booking: params.booking,
      }),
    });
    const raw = await res.text();
    const parsed = JSON.parse(raw);
    if (!res.ok || !parsed?.ok) {
      return {
        ok: false,
        skipped: Boolean(parsed?.skipped),
        error: parsed?.error || `HTTP ${res.status}`,
      };
    }
    return parsed;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error sincronizando la hoja de cálculo.',
    };
  }
}

async function sendViaBrevo(params: {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  replyTo?: string;
  toEmail: string;
  toName: string;
  ccEmail?: string;
  subject: string;
  html: string;
  text: string;
  icsContent?: string;
}) {
  const payload: Record<string, unknown> = {
    sender: { name: params.fromName, email: params.fromEmail },
    to: [{ email: params.toEmail, name: params.toName }],
    subject: params.subject,
    htmlContent: params.html,
    textContent: params.text,
  };
  if (params.ccEmail) {
    payload.cc = [{ email: params.ccEmail, name: params.toName }];
  }
  if (params.replyTo) {
    payload.replyTo = { email: params.replyTo, name: params.fromName };
  }
  if (params.icsContent) {
    payload.attachment = [
      {
        name: 'reserva-polisociolab.ics',
        content: toBase64(params.icsContent),
      },
    ];
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': params.apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = await res.text();
    console.error('Brevo error:', res.status, errBody.slice(0, 300));
    throw new Error(`Error en el proveedor de correo Brevo (HTTP ${res.status}).`);
  }
}

async function sendViaResend(params: {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  replyTo?: string;
  toEmail: string;
  ccEmail?: string;
  subject: string;
  html: string;
  text: string;
  icsContent?: string;
}) {
  const payload: Record<string, unknown> = {
    from: `${params.fromName} <${params.fromEmail}>`,
    to: [params.toEmail],
    subject: params.subject,
    html: params.html,
    text: params.text,
  };
  if (params.ccEmail) {
    payload.cc = [params.ccEmail];
  }
  if (params.replyTo) {
    payload.reply_to = params.replyTo;
  }
  if (params.icsContent) {
    payload.attachments = [
      {
        filename: 'reserva-polisociolab.ics',
        content: toBase64(params.icsContent),
      },
    ];
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = await res.text();
    console.error('Resend error:', res.status, errBody.slice(0, 300));
    throw new Error(`Error en el proveedor de correo Resend (HTTP ${res.status}).`);
  }
}

Deno.serve(async (req) => {
  const { headers: corsHeaders, originAllowed } = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    if (!originAllowed) {
      return new Response('Forbidden', { status: 403, headers: corsHeaders });
    }
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Método no permitido.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (!originAllowed) {
    return new Response(JSON.stringify({ error: 'Origen no autorizado.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authHeader = req.headers.get('Authorization') ?? '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const jwt = bearerMatch?.[1]?.trim() || '';

    if (!jwt) {
      return new Response(JSON.stringify({ error: 'Sesión de personal no válida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Verificar JWT de usuario activo, correo confirmado y sesión OAuth (Google)
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    const user = userData?.user;

    if (userErr || !user?.email || !user.email_confirmed_at || !hasOAuthAmr(jwt)) {
      return new Response(JSON.stringify({ error: 'Sesión de personal no válida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: isStaffRpc, error: staffRpcErr } = await userClient.rpc('is_staff');
    if (staffRpcErr || isStaffRpc !== true) {
      return new Response(JSON.stringify({ error: 'Acceso reservado al personal autorizado.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // 2. Doble comprobación en staff_users
    const { data: staffRow } = await adminClient
      .from('staff_users')
      .select('email')
      .eq('email', user.email.toLowerCase())
      .maybeSingle();

    if (!staffRow) {
      return new Response(JSON.stringify({ error: 'Acceso reservado al personal autorizado.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json().catch(() => ({}));
    const bookingId = typeof body?.bookingId === 'string' ? body.bookingId.trim() : '';
    const syncOnly = body?.syncOnly === true;
    if (!UUID_REGEX.test(bookingId)) {
      return new Response(JSON.stringify({ error: 'bookingId no válido.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 3. Obtener datos de la reserva y su recurso
    const { data: booking, error: fetchErr } = await adminClient
      .from('bookings')
      .select('id, requester_name, requester_email, purpose, resource_id, seat_ids, booking_date, start_time, end_time, status, review_note, mail_status, mail_sent_at, created_by_staff, resources(label)')
      .eq('id', bookingId)
      .single();

    if (fetchErr || !booking) {
      return new Response(JSON.stringify({ error: 'Reserva no encontrada.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const canEmailUgr = UGR_EMAIL_REGEX.test(String(booking.requester_email || '').trim().toLowerCase());
    const effectiveSyncOnly = syncOnly || !canEmailUgr;

    if (!effectiveSyncOnly && !['APROBADA', 'RECHAZADA', 'CANCELADA', 'CADUCADA'].includes(booking.status)) {
      return new Response(JSON.stringify({ error: 'La reserva todavía está pendiente.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Evitar envíos duplicados accidentales por doble clic (30 s de margen si ya figura como ENVIADO)
    if (
      !effectiveSyncOnly &&
      booking.mail_status === 'ENVIADO' &&
      booking.mail_sent_at &&
      Date.now() - Date.parse(booking.mail_sent_at) < RESEND_COOLDOWN_MS
    ) {
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const resourceRel = booking.resources as { label?: string } | { label?: string }[] | null;
    const seatIds = Array.isArray((booking as { seat_ids?: unknown }).seat_ids)
      ? ((booking as { seat_ids?: string[] }).seat_ids ?? [])
      : [];
    const multiSeatRoomName = /^Q(0[1-9]|10)$/.test(booking.resource_id)
      ? 'Laboratorio cuantitativo'
      : 'Laboratorio cualitativo 2';
    const resourceLabel =
      seatIds.length > 1
        ? `${multiSeatRoomName} (${seatIds.length} plazas)`
        : Array.isArray(resourceRel)
          ? resourceRel[0]?.label || booking.resource_id
          : resourceRel?.label || booking.resource_id;

    const fullBooking = {
      ...booking,
      resource_label: resourceLabel,
    };

    const { subject, html, text } = buildBookingStatusEmail(fullBooking);
    const ccEmail = getAlternativeUgrEmail(booking.requester_email);
    const icsContent = booking.status === 'APROBADA' ? buildIcs(fullBooking) : undefined;

    const relayUrl = Deno.env.get('MAIL_RELAY_URL') || '';
    const relaySecret = Deno.env.get('MAIL_RELAY_SECRET') || '';
    const fromEmail = Deno.env.get('MAIL_FROM_EMAIL') || '';
    const fromName = Deno.env.get('MAIL_FROM_NAME') || 'PoliSocioLAB - Facultad de Ciencias Políticas y Sociología';
    const replyTo = Deno.env.get('MAIL_REPLY_TO') || 'vcalero@ugr.es';
    const brevoKey = Deno.env.get('BREVO_API_KEY') || '';
    const resendKey = Deno.env.get('RESEND_API_KEY') || '';

    const hasRelay = Boolean(relayUrl && relaySecret);
    const hasThirdParty = Boolean(fromEmail && (brevoKey || resendKey));

    if (!hasRelay && !hasThirdParty) {
      console.error('Faltan credenciales de envío de correo en Supabase Secrets.');
      const msg = 'Servicio de correo no configurado.';
      await recordMailOutcome(adminClient, false);
      await adminClient
        .from('bookings')
        .update({ mail_status: 'ERROR', mail_error: msg })
        .eq('id', booking.id);
      return new Response(JSON.stringify({ ok: false, error: msg }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let sheetSync:
      | { ok: boolean; action?: string; sheet?: string; row?: number; skipped?: boolean; error?: string }
      | null = null;
    const shouldSyncSheet =
      hasRelay && (effectiveSyncOnly || booking.status === 'APROBADA' || booking.status === 'CANCELADA');
    const runSheetSync = async () => {
      if (!shouldSyncSheet) return null;
      const result = await syncBookingSheetViaRelay({
        relayUrl,
        relaySecret,
        booking: {
          id: booking.id,
          status: booking.status,
          date: booking.booking_date,
          start: formatTimeShort(booking.start_time),
          end: formatTimeShort(booking.end_time),
          resource_id: booking.resource_id,
          seat_ids: seatIds,
          requester_name: booking.requester_name,
          requester_email: booking.requester_email,
          contact_email: ccEmail || booking.requester_email,
          purpose: booking.purpose || '',
        },
      });
      if (!result.ok && !result.skipped) {
        console.error('Error sincronizando hoja de reservas:', result.error);
      }
      return result;
    };

    if (effectiveSyncOnly) {
      if (!canEmailUgr && booking.mail_status !== 'NO_APLICA') {
        await adminClient
          .from('bookings')
          .update({ mail_status: 'NO_APLICA', mail_error: '' })
          .eq('id', booking.id);
      }
      sheetSync = await runSheetSync();
      return new Response(JSON.stringify({ ok: true, skippedEmail: true, sheetSync }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    try {
      if (hasRelay) {
        await sendViaMailRelay({
          relayUrl,
          relaySecret,
          fromName,
          replyTo,
          toEmail: booking.requester_email,
          ccEmail,
          subject,
          html,
          text,
          icsContent,
        });
      } else if (brevoKey) {
        await sendViaBrevo({
          apiKey: brevoKey,
          fromEmail,
          fromName,
          replyTo,
          toEmail: booking.requester_email,
          toName: booking.requester_name,
          ccEmail,
          subject,
          html,
          text,
          icsContent,
        });
      } else {
        await sendViaResend({
          apiKey: resendKey,
          fromEmail,
          fromName,
          replyTo,
          toEmail: booking.requester_email,
          ccEmail,
          subject,
          html,
          text,
          icsContent,
        });
      }

      await adminClient
        .from('bookings')
        .update({
          mail_status: 'ENVIADO',
          mail_error: '',
          mail_sent_at: new Date().toISOString(),
        })
        .eq('id', booking.id);
      await recordMailOutcome(adminClient, true);

      sheetSync = await runSheetSync();

      return new Response(JSON.stringify({ ok: true, sheetSync }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    } catch (sendErr) {
      await recordMailOutcome(adminClient, false);
      const errMsg = sendErr instanceof Error ? sendErr.message : 'Error al enviar el correo.';
      await adminClient
        .from('bookings')
        .update({ mail_status: 'ERROR', mail_error: errMsg.slice(0, 200) })
        .eq('id', booking.id);
      sheetSync = await runSheetSync();
      return new Response(JSON.stringify({ ok: false, error: errMsg, sheetSync }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  } catch (err) {
    console.error('Error inesperado en notify-booking:', err);
    return new Response(JSON.stringify({ error: 'Error interno al procesar la notificación.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
