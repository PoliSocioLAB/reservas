// Supabase Edge Function: process-pending-bookings
// Invocada periódicamente de forma interna (pg_cron / webhook privado con CRON_SECRET):
// 1) Caduca automáticamente solicitudes PENDIENTE cuando faltan <= PENDING_EXPIRE_MINUTES (por defecto 30 min)
//    para su inicio en Europe/Madrid y envía un aviso amable al solicitante.
// 2) En las ventanas privadas definidas en STAFF_DIGEST_SCHEDULE (solo días laborables no festivos),
//    envía un único correo resumen al personal cuando existen solicitudes pendientes.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { recordMailOutcome } from '../_shared/mail-outcome.ts';
import {
  buildBookingStatusEmail,
  buildStaffDigestEmail,
  getAlternativeUgrEmail,
  type DigestBookingRow,
} from '../_shared/email-templates.ts';

const DEFAULT_EXPIRE_MINUTES = 30;
const DIGEST_WINDOW_MINUTES = 20;

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (i < ab.length ? ab[i] : 0) ^ (i < bb.length ? bb[i] : 0);
  }
  return diff === 0;
}

function getMadridClock(now = new Date()): {
  isoDate: string;
  isoDay: number;
  minutesOfDay: number;
} {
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
  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);
  const utcDate = new Date(`${isoDate}T00:00:00Z`);
  const day = utcDate.getUTCDay();
  const isoDay = day === 0 ? 7 : day;
  return { isoDate, isoDay, minutesOfDay: hour * 60 + minute };
}

function addIsoDays(isoDate: string, delta: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getIsoDay(isoDate: string): number {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

interface DigestSlot {
  key: string;
  minutes: number;
  mode: 'all' | 'urgent';
}

function parseDigestSchedule(raw: string): DigestSlot[] {
  const slots: DigestSlot[] = [];
  for (const token of String(raw || '').split(',')) {
    const clean = token.trim();
    if (!clean) continue;
    const match = clean.match(/^([01]\d|2[0-3]):([0-5]\d)(?::(all|urgent))?$/i);
    if (!match) continue;
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    const mode = (match[3]?.toLowerCase() === 'urgent' ? 'urgent' : 'all') as 'all' | 'urgent';
    const key = `${match[1]}:${match[2]}:${mode}`;
    slots.push({ key, minutes: hh * 60 + mm, mode });
  }
  return slots;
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
    throw new Error(`El servicio de correo rechazó el envío (${parsed?.error || `HTTP ${res.status}`}).`);
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Método no permitido.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const expectedSecret = (Deno.env.get('CRON_SECRET') || '').trim();
  const headerSecret = (req.headers.get('x-cron-secret') || '').trim();
  const authHeader = req.headers.get('Authorization') ?? '';
  const bearerSecret = authHeader.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  const providedSecret = headerSecret || bearerSecret;

  if (!expectedSecret || !providedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ ok: false, error: 'No autorizado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const relayUrl = Deno.env.get('MAIL_RELAY_URL') || '';
    const relaySecret = Deno.env.get('MAIL_RELAY_SECRET') || '';
    const fromName =
      Deno.env.get('MAIL_FROM_NAME') || 'PoliSocioLAB · Facultad de Ciencias Políticas y Sociología';
    const replyTo = Deno.env.get('MAIL_REPLY_TO') || 'vcalero@ugr.es';
    const staffNotifyEmail = (Deno.env.get('STAFF_NOTIFY_EMAIL') || 'vcalero@ugr.es')
      .trim()
      .toLowerCase();
    const backupNotifyEmail = (Deno.env.get('STAFF_BACKUP_NOTIFY_EMAIL') || '')
      .trim()
      .toLowerCase();
    const adminUrl =
      Deno.env.get('ADMIN_PANEL_URL') || 'https://polisociolab.github.io/reservas/admin.html';
    const rawCutoff = Number.parseInt(Deno.env.get('PENDING_EXPIRE_MINUTES') || '', 10);
    const cutoffMinutes = Number.isFinite(rawCutoff)
      ? Math.max(5, Math.min(120, rawCutoff))
      : DEFAULT_EXPIRE_MINUTES;

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const hasRelay = Boolean(relayUrl && relaySecret);

    // 1. Caducar solicitudes pendientes cuyo inicio esté a <= cutoffMinutes
    const { data: expiredRows, error: expireErr } = await adminClient.rpc(
      'expire_unconfirmed_bookings',
      { p_cutoff_minutes: cutoffMinutes }
    );

    if (expireErr) {
      console.error('Error en expire_unconfirmed_bookings:', expireErr.message);
      throw new Error('No se pudieron caducar las solicitudes vencidas.');
    }

    const expiredList = Array.isArray(expiredRows) ? expiredRows : [];
    let expiredMailed = 0;
    let expiredMailErrors = 0;

    for (const row of expiredList) {
      if (!hasRelay) {
        await recordMailOutcome(adminClient, false);
        await adminClient
          .from('bookings')
          .update({ mail_status: 'ERROR', mail_error: 'Servicio de correo no configurado.' })
          .eq('id', row.id);
        expiredMailErrors++;
        continue;
      }

      const { subject, html, text } = buildBookingStatusEmail({
        id: row.id,
        requester_name: row.requester_name,
        booking_date: row.booking_date,
        start_time: row.start_time,
        end_time: row.end_time,
        status: 'CADUCADA',
        review_note: row.review_note || '',
        purpose: row.purpose || '',
        resource_label: row.resource_label || row.resource_id,
      });
      const ccEmail = getAlternativeUgrEmail(row.requester_email);

      try {
        await sendViaMailRelay({
          relayUrl,
          relaySecret,
          fromName,
          replyTo,
          toEmail: row.requester_email,
          ccEmail,
          subject,
          html,
          text,
        });
        await adminClient
          .from('bookings')
          .update({
            mail_status: 'ENVIADO',
            mail_error: '',
            mail_sent_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        await recordMailOutcome(adminClient, true);
        expiredMailed++;
      } catch (mailErr) {
        await recordMailOutcome(adminClient, false);
        const errMsg = mailErr instanceof Error ? mailErr.message : 'Error al enviar el correo.';
        await adminClient
          .from('bookings')
          .update({ mail_status: 'ERROR', mail_error: errMsg.slice(0, 200) })
          .eq('id', row.id);
        expiredMailErrors++;
      }
    }

    // 2. Resumen interno programado al personal (solo en ventanas privadas y solo si hay pendientes)
    const digestSlots = parseDigestSchedule(Deno.env.get('STAFF_DIGEST_SCHEDULE') || '');
    const digestSent: string[] = [];

    if (hasRelay && digestSlots.length > 0) {
      const madrid = getMadridClock();
      const matchingSlots =
        madrid.isoDay <= 5
          ? digestSlots.filter(
              (s) =>
                madrid.minutesOfDay >= s.minutes &&
                madrid.minutesOfDay < s.minutes + DIGEST_WINDOW_MINUTES
            )
          : [];

      if (matchingSlots.length > 0) {
        const { data: todayHoliday } = await adminClient.rpc('get_active_holiday', {
          p_date: madrid.isoDate,
        });

        if (!todayHoliday) {
          const { data: pendingData, error: pendingErr } = await adminClient.rpc(
            'get_pending_bookings_for_digest'
          );

          if (pendingErr) {
            console.error('Error en get_pending_bookings_for_digest:', pendingErr.message);
          } else if (Array.isArray(pendingData) && pendingData.length > 0) {
            // Próximo día laborable (salta fines de semana y festivos hasta +7 días)
            let urgentCutoffIso = addIsoDays(madrid.isoDate, 1);
            for (let step = 0; step < 7; step++) {
              const candidate = addIsoDays(madrid.isoDate, 1 + step);
              if (getIsoDay(candidate) > 5) continue;
              const { data: candHoliday } = await adminClient.rpc('get_active_holiday', {
                p_date: candidate,
              });
              if (!candHoliday) {
                urgentCutoffIso = candidate;
                break;
              }
            }

            const allPending = pendingData as DigestBookingRow[];

            for (const slot of matchingSlots) {
              const targetBookings =
                slot.mode === 'urgent'
                  ? allPending.filter((b) => b.booking_date <= urgentCutoffIso)
                  : allPending;

              if (targetBookings.length === 0) continue;

              // Reclamo idempotente por (día, ventana)
              const { error: claimErr } = await adminClient.from('staff_digest_log').insert({
                digest_day: madrid.isoDate,
                slot_key: slot.key,
                pending_count: targetBookings.length,
              });

              if (claimErr) {
                if (claimErr.code === '23505') continue;
                console.error('Error registrando staff_digest_log:', claimErr.message);
                continue;
              }

              const { subject, html, text } = buildStaffDigestEmail(targetBookings, adminUrl, {
                mode: slot.mode,
                todayIso: madrid.isoDate,
                urgentCutoffIso,
              });

              const ccEmail =
                slot.mode === 'urgent' && backupNotifyEmail && backupNotifyEmail !== staffNotifyEmail
                  ? backupNotifyEmail
                  : '';

              try {
                await sendViaMailRelay({
                  relayUrl,
                  relaySecret,
                  fromName,
                  toEmail: staffNotifyEmail,
                  ccEmail,
                  subject,
                  html,
                  text,
                });
                await recordMailOutcome(adminClient, true);
                digestSent.push(slot.key);
              } catch (digestErr) {
                await recordMailOutcome(adminClient, false);
                console.error('Error enviando resumen interno:', digestErr);
                // Liberar el reclamo si falló el correo para reintentar en la siguiente ejecución
                await adminClient
                  .from('staff_digest_log')
                  .delete()
                  .eq('digest_day', madrid.isoDate)
                  .eq('slot_key', slot.key);
              }
            }
          }
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        expired: expiredList.length,
        expiredMailed,
        expiredMailErrors,
        digestSent,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    console.error('Error inesperado en process-pending-bookings:', err);
    return new Response(JSON.stringify({ ok: false, error: 'Error interno al procesar pendientes.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
