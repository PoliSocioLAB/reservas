// Supabase Edge Function: notify-new-request
// Envía un aviso por correo al personal (STAFF_NOTIFY_EMAIL)
// cada vez que entra una nueva solicitud de reserva PENDIENTE de un usuario autenticado con Google (@go.ugr.es).
// Con la facultad cerrada (fin de semana, festivo o vacaciones) solo escribe a quien lo haya activado en el panel;
// el resto de solicitudes llega en el resumen del siguiente día laborable (process-pending-bookings).

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { recordMailOutcome } from '../_shared/mail-outcome.ts';
import { buildStaffAlertEmail, getAlternativeUgrEmail } from '../_shared/email-templates.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GO_UGR_EMAIL_REGEX = /^[a-z0-9][a-z0-9._+-]{0,63}@go\.ugr\.es$/i;
const DEFAULT_ALLOWED_ORIGINS = ['https://polisociolab.github.io'];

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

/** Destinatarios del aviso de hoy. Lista vacía: facultad cerrada y nadie quiere avisos durante el cierre. */
async function getAlertRecipients(
  adminClient: SupabaseClient,
  staffNotifyEmail: string
): Promise<string[]> {
  const { data, error } = await adminClient.rpc('get_new_request_alert_policy');
  if (error) {
    // Ante la duda se avisa como un día normal para no perder solicitudes.
    console.error('Error en get_new_request_alert_policy:', error.message);
    return [staffNotifyEmail];
  }
  const policy = data as { closed?: boolean; closure_recipients?: unknown } | null;
  if (policy?.closed !== true) return [staffNotifyEmail];

  const optedIn = Array.isArray(policy.closure_recipients) ? policy.closure_recipients : [];
  const recipients = optedIn
    .map((email) => String(email || '').trim().toLowerCase())
    .filter((email) => GO_UGR_EMAIL_REGEX.test(email))
    // Quien ya recibe los avisos habituales los mantiene en su mismo buzón.
    .map((email) => (getAlternativeUgrEmail(email) === staffNotifyEmail ? staffNotifyEmail : email));
  return [...new Set(recipients)];
}

async function sendViaMailRelay(params: {
  relayUrl: string;
  relaySecret: string;
  fromName: string;
  replyTo?: string;
  toEmail: string;
  subject: string;
  html: string;
  text: string;
}) {
  const res = await fetch(params.relayUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: params.relaySecret,
      to: params.toEmail,
      subject: params.subject,
      text: params.text,
      html: params.html,
      name: params.fromName,
      replyTo: params.replyTo || '',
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

Deno.serve(async (req) => {
  const { headers: corsHeaders, originAllowed } = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    if (!originAllowed) {
      return new Response('Forbidden', { status: 403, headers: corsHeaders });
    }
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Método no permitido.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (!originAllowed) {
    return new Response(JSON.stringify({ ok: false, error: 'Origen no autorizado.' }), {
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
      return new Response(
        JSON.stringify({ ok: false, error: 'Se requiere sesión verificada @go.ugr.es.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 1. Verificar JWT de usuario autenticado con Google (@go.ugr.es) y correo confirmado
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    const user = userData?.user;
    const userEmail = (user?.email || '').trim().toLowerCase();

    if (userErr || !user || !user.email_confirmed_at || !GO_UGR_EMAIL_REGEX.test(userEmail) || !hasOAuthAmr(jwt)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Se requiere sesión verificada @go.ugr.es.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { data: isVerified, error: verifyErr } = await userClient.rpc('is_verified_go_ugr_user');
    if (verifyErr || isVerified !== true) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Se requiere sesión verificada @go.ugr.es.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const bookingId = typeof body?.bookingId === 'string' ? body.bookingId.trim() : '';

    if (!UUID_REGEX.test(bookingId)) {
      return new Response(JSON.stringify({ ok: false, error: 'bookingId no válido.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const relayUrl = Deno.env.get('MAIL_RELAY_URL') || '';
    const relaySecret = Deno.env.get('MAIL_RELAY_SECRET') || '';
    const fromName = Deno.env.get('MAIL_FROM_NAME') || 'PoliSocioLAB - Facultad de Ciencias Políticas y Sociología';
    const staffNotifyEmail = (Deno.env.get('STAFF_NOTIFY_EMAIL') || 'vcalero@ugr.es').trim().toLowerCase();
    const adminUrl =
      Deno.env.get('ADMIN_PANEL_URL') || 'https://polisociolab.github.io/reservas/admin.html';

    if (!relayUrl || !relaySecret) {
      console.error('Falta configurar MAIL_RELAY_URL y MAIL_RELAY_SECRET en Supabase Secrets.');
      return new Response(
        JSON.stringify({ ok: false, error: 'Servicio de avisos no disponible.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const recipients = await getAlertRecipients(adminClient, staffNotifyEmail);
    if (recipients.length === 0) {
      return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'closed' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Reclamo atómico: solo notifica una vez, solo para la solicitud PENDIENTE del propio usuario creada hace <10 min
    const claimStamp = new Date().toISOString();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: booking, error: claimErr } = await adminClient
      .from('bookings')
      .update({ staff_notified_at: claimStamp })
      .eq('id', bookingId)
      .eq('requester_email', userEmail)
      .eq('status', 'PENDIENTE')
      .is('staff_notified_at', null)
      .gte('created_at', tenMinutesAgo)
      .select('id, requester_name, requester_email, purpose, resource_id, seat_ids, booking_date, start_time, end_time, resources(label)')
      .maybeSingle();

    if (claimErr) {
      console.error('Error reclamando reserva en notify-new-request:', claimErr.message);
      throw new Error('No se pudo preparar el aviso.');
    }

    if (!booking) {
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

    const bookingAdminUrl = `${adminUrl}${adminUrl.includes('?') ? '&' : '?'}booking=${encodeURIComponent(booking.id)}`;
    const { subject, html, text } = buildStaffAlertEmail(
      { ...booking, resource_label: resourceLabel },
      bookingAdminUrl
    );

    const requesterEmail = booking.requester_email.trim().toLowerCase();
    const altEmail = getAlternativeUgrEmail(requesterEmail);
    const replyTo =
      altEmail && altEmail !== requesterEmail ? `${requesterEmail}, ${altEmail}` : requesterEmail;

    let delivered = 0;
    let lastError: unknown = null;
    for (const toEmail of recipients) {
      try {
        await sendViaMailRelay({ relayUrl, relaySecret, fromName, replyTo, toEmail, subject, html, text });
        delivered++;
        await recordMailOutcome(adminClient, true);
      } catch (relayErr) {
        lastError = relayErr;
        console.error('Error enviando aviso al personal:', relayErr);
        await recordMailOutcome(adminClient, false);
      }
    }

    if (delivered === 0) {
      // Revertir reclamo si no salió ningún envío para no perder el aviso ante un error transitorio
      await adminClient
        .from('bookings')
        .update({ staff_notified_at: null })
        .eq('id', booking.id)
        .eq('staff_notified_at', claimStamp);
      throw lastError;
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('Error en notify-new-request:', err);
    return new Response(JSON.stringify({ ok: false, error: 'No se pudo enviar el aviso al personal.' }), {
      status: 502,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
