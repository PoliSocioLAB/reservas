// Supabase Edge Function: process-pending-bookings
// Invocada periódicamente de forma interna (pg_cron / webhook privado con CRON_SECRET):
// 1) Caduca automáticamente solicitudes PENDIENTE cuando faltan <= PENDING_EXPIRE_MINUTES (por defecto 30 min)
//    para su inicio en Europe/Madrid y envía un aviso amable al solicitante.
// 2) En las ventanas privadas definidas en STAFF_DIGEST_SCHEDULE (solo días laborables no festivos),
//    envía un único correo resumen al personal cuando existen solicitudes pendientes.
//    El primer resumen completo tras festivos o vacaciones destaca lo recibido durante el cierre.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { recordMailOutcome } from '../_shared/mail-outcome.ts';
import {
  buildBookingReminderEmail,
  buildBookingStatusEmail,
  buildClosureDigestEmail,
  buildPostVisitFeedbackEmail,
  buildStaffDigestEmail,
  getAlternativeUgrEmail,
  type DigestBookingRow,
  type ReminderBookingItem,
} from '../_shared/email-templates.ts';
import {
  addIsoDays,
  findClosureEndedYesterday,
  getIsoDay,
  getMadridClock,
  type ClosurePeriod,
} from '../_shared/madrid-dates.ts';

const DEFAULT_EXPIRE_MINUTES = 30;
const DIGEST_WINDOW_MINUTES = 20;
const FEEDBACK_MIN_QUOTA_HEADROOM = 25;
const FEEDBACK_BATCH_LIMIT = 5;
const FEEDBACK_START_MINUTE = 9 * 60; // 09:00 Europe/Madrid
const FEEDBACK_END_MINUTE = 21 * 60; // 21:00 Europe/Madrid
const REMINDER_MIN_QUOTA_HEADROOM = 20;
const REMINDER_BATCH_LIMIT = 15;
const REMINDER_START_MINUTE = 18 * 60; // 18:00 Europe/Madrid (víspera)
const REMINDER_END_MINUTE = 21 * 60; // 21:00 Europe/Madrid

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

/** Solicitudes recibidas durante el cierre que caducaron antes de que el personal pudiera verlas. */
async function getExpiredDuringClosure(
  client: SupabaseClient,
  closure: ClosurePeriod
): Promise<DigestBookingRow[]> {
  const { data, error } = await client
    .from('bookings')
    .select(
      'id, created_at, requester_name, requester_email, purpose, resource_id, seat_ids, booking_date, start_time, end_time, resources(label, room)'
    )
    .eq('status', 'CADUCADA')
    .gte('created_at', `${addIsoDays(closure.start, -1)}T00:00:00Z`)
    .order('booking_date', { ascending: true })
    .order('start_time', { ascending: true });
  if (error) {
    console.error('Error consultando caducadas durante el cierre:', error.message);
    return [];
  }
  return (data || [])
    .filter((row) => isWithinClosure(row.created_at, closure))
    .map((row) => {
      const rel = (Array.isArray(row.resources) ? row.resources[0] : row.resources) as {
        label?: string;
        room?: string;
      } | null;
      const room = rel?.room || row.resource_id;
      const seats = Array.isArray(row.seat_ids) ? row.seat_ids.length : 0;
      const roomName = room === 'CUANTITATIVO' ? 'Laboratorio cuantitativo' : 'Laboratorio cualitativo 2';
      return {
        ...row,
        room,
        resource_label: seats > 1 ? `${roomName} (${seats} plazas)` : rel?.label || row.resource_id,
      };
    });
}

function isWithinClosure(createdAt: string | undefined, closure: ClosurePeriod): boolean {
  if (!createdAt) return false;
  const day = getMadridClock(new Date(createdAt)).isoDate;
  return day >= closure.start && day <= closure.end;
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

async function fetchMailRelayRemainingQuota(params: {
  relayUrl: string;
  relaySecret: string;
}): Promise<number | null> {
  try {
    const res = await fetch(params.relayUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: params.relaySecret, action: 'status' }),
    });
    const parsed = await res.json().catch(() => null);
    if (res.ok && parsed?.ok && typeof parsed.remaining === 'number') {
      return parsed.remaining;
    }
    return null;
  } catch {
    return null;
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
      Deno.env.get('MAIL_FROM_NAME') || 'PoliSocioLAB - Facultad de Ciencias Políticas y Sociología';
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
    const madrid = getMadridClock();
    const digestSlots = parseDigestSchedule(Deno.env.get('STAFF_DIGEST_SCHEDULE') || '');
    const digestSent: string[] = [];
    let todayHolidayCache: string | null | undefined = undefined;
    const getTodayHoliday = async (): Promise<string | null> => {
      if (todayHolidayCache !== undefined) return todayHolidayCache;
      const { data } = await adminClient.rpc('get_active_holiday', { p_date: madrid.isoDate });
      todayHolidayCache = typeof data === 'string' && data ? data : null;
      return todayHolidayCache;
    };

    if (hasRelay && digestSlots.length > 0) {
      const matchingSlots =
        madrid.isoDay <= 5
          ? digestSlots.filter(
              (s) =>
                madrid.minutesOfDay >= s.minutes &&
                madrid.minutesOfDay < s.minutes + DIGEST_WINDOW_MINUTES
            )
          : [];

      if (matchingSlots.length > 0) {
        const todayHoliday = await getTodayHoliday();

        if (!todayHoliday) {
          const { data: pendingData, error: pendingErr } = await adminClient.rpc(
            'get_pending_bookings_for_digest'
          );

          // Tras festivos o vacaciones, el primer resumen completo del día es el de reapertura
          const firstFullSlot = digestSlots
            .filter((s) => s.mode === 'all')
            .sort((a, b) => a.minutes - b.minutes)[0];
          const closure =
            firstFullSlot && matchingSlots.includes(firstFullSlot)
              ? await findClosureEndedYesterday(madrid.isoDate, async (isoDate) => {
                  const { data } = await adminClient.rpc('get_active_holiday', { p_date: isoDate });
                  return Boolean(data);
                })
              : null;
          const expiredInClosure = closure ? await getExpiredDuringClosure(adminClient, closure) : [];

          if (pendingErr) {
            console.error('Error en get_pending_bookings_for_digest:', pendingErr.message);
          } else if (
            Array.isArray(pendingData) &&
            (pendingData.length > 0 || expiredInClosure.length > 0)
          ) {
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

              const receivedInClosure =
                closure && slot === firstFullSlot
                  ? targetBookings.filter((b) => isWithinClosure(b.created_at, closure))
                  : [];
              const isReopening =
                closure !== null &&
                slot === firstFullSlot &&
                receivedInClosure.length + expiredInClosure.length > 0;

              if (targetBookings.length === 0 && !isReopening) continue;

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

              const { subject, html, text } = isReopening
                ? buildClosureDigestEmail(
                    {
                      received: receivedInClosure,
                      earlier: targetBookings.filter((b) => !receivedInClosure.includes(b)),
                      expired: expiredInClosure,
                    },
                    adminUrl,
                    { closure: closure!, todayIso: madrid.isoDate, urgentCutoffIso }
                  )
                : buildStaffDigestEmail(targetBookings, adminUrl, {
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

    // 3. Encuesta orgánica post-uso (solo en horario diurno L–V, sin saturar ni agotar cuota)
    let feedbackSent = 0;
    let feedbackSkippedLowQuota = false;

    if (
      hasRelay &&
      madrid.isoDay <= 5 &&
      madrid.minutesOfDay >= FEEDBACK_START_MINUTE &&
      madrid.minutesOfDay < FEEDBACK_END_MINUTE &&
      !(await getTodayHoliday())
    ) {
      const { data: dueFeedback, error: dueErr } = await adminClient.rpc(
        'get_bookings_due_for_feedback',
        { p_limit: FEEDBACK_BATCH_LIMIT }
      );

      if (dueErr) {
        console.error('Error en get_bookings_due_for_feedback:', dueErr.message);
      } else if (Array.isArray(dueFeedback) && dueFeedback.length > 0) {
        let remainingQuota = await fetchMailRelayRemainingQuota({ relayUrl, relaySecret });
        if (remainingQuota !== null && remainingQuota < FEEDBACK_MIN_QUOTA_HEADROOM) {
          feedbackSkippedLowQuota = true;
        } else {
          for (const row of dueFeedback) {
            const cleanEmail = String(row.requester_email || '').trim().toLowerCase();
            if (!cleanEmail || !row.booking_id) continue;

            const ccEmail = getAlternativeUgrEmail(cleanEmail);
            const cost = ccEmail && ccEmail !== cleanEmail ? 2 : 1;
            if (remainingQuota !== null && remainingQuota - cost < FEEDBACK_MIN_QUOTA_HEADROOM) {
              feedbackSkippedLowQuota = true;
              break;
            }

            const { error: claimErr } = await adminClient.from('feedback_email_log').insert({
              booking_id: row.booking_id,
              requester_email: cleanEmail,
            });
            if (claimErr) {
              if (claimErr.code === '23505') continue;
              console.error('Error registrando feedback_email_log:', claimErr.message);
              continue;
            }

            const { subject, html, text } = buildPostVisitFeedbackEmail({
              id: row.booking_id,
              requester_name: row.requester_name,
              resource_label: row.resource_label || row.resource_id,
              booking_date: row.booking_date,
              start_time: row.start_time,
              end_time: row.end_time,
            });

            try {
              await sendViaMailRelay({
                relayUrl,
                relaySecret,
                fromName,
                replyTo,
                toEmail: cleanEmail,
                ccEmail,
                subject,
                html,
                text,
              });
              await recordMailOutcome(adminClient, true);
              if (remainingQuota !== null) remainingQuota -= cost;
              feedbackSent++;
            } catch (fbErr) {
              await recordMailOutcome(adminClient, false);
              console.error('Error enviando correo de valoración:', fbErr);
              await adminClient
                .from('feedback_email_log')
                .delete()
                .eq('booking_id', row.booking_id);
            }
          }
        }
      }
    }

    // 4. Recordatorio orgánico la víspera (18:00–20:59 Madrid) para reservas aprobadas con >= 48 h de antelación
    let remindersSent = 0;
    let remindersSkippedLowQuota = false;
    const tomorrowIso = addIsoDays(madrid.isoDate, 1);

    if (
      hasRelay &&
      getIsoDay(tomorrowIso) <= 5 &&
      madrid.minutesOfDay >= REMINDER_START_MINUTE &&
      madrid.minutesOfDay < REMINDER_END_MINUTE
    ) {
      const { data: dueReminders, error: remErr } = await adminClient.rpc(
        'get_bookings_due_for_reminder',
        { p_target_date: tomorrowIso, p_limit: REMINDER_BATCH_LIMIT }
      );

      if (remErr) {
        console.error('Error en get_bookings_due_for_reminder:', remErr.message);
      } else if (Array.isArray(dueReminders) && dueReminders.length > 0) {
        let remainingQuota = await fetchMailRelayRemainingQuota({ relayUrl, relaySecret });
        if (remainingQuota !== null && remainingQuota < REMINDER_MIN_QUOTA_HEADROOM) {
          remindersSkippedLowQuota = true;
        } else {
          // Agrupar todas las reservas de mañana por persona para enviar un único correo
          const byUser = new Map<
            string,
            { requester_name: string; booking_date: string; bookings: ReminderBookingItem[] }
          >();
          for (const row of dueReminders) {
            const cleanEmail = String(row.requester_email || '').trim().toLowerCase();
            if (!cleanEmail || !row.booking_id) continue;
            let entry = byUser.get(cleanEmail);
            if (!entry) {
              entry = {
                requester_name: row.requester_name,
                booking_date: row.booking_date,
                bookings: [],
              };
              byUser.set(cleanEmail, entry);
            }
            entry.bookings.push({
              id: row.booking_id,
              resource_id: row.resource_id,
              resource_label: row.resource_label || row.resource_id,
              booking_date: row.booking_date,
              start_time: row.start_time,
              end_time: row.end_time,
              purpose: row.purpose || '',
              created_by_staff: row.created_by_staff === true,
            });
          }

          for (const [cleanEmail, group] of byUser.entries()) {
            const ccEmail = getAlternativeUgrEmail(cleanEmail);
            const cost = ccEmail && ccEmail !== cleanEmail ? 2 : 1;
            if (remainingQuota !== null && remainingQuota - cost < REMINDER_MIN_QUOTA_HEADROOM) {
              remindersSkippedLowQuota = true;
              break;
            }

            const bookingIds = group.bookings.map((b) => b.id);
            const { error: claimErr } = await adminClient.from('reminder_email_log').insert({
              requester_email: cleanEmail,
              booking_date: group.booking_date,
              booking_ids: bookingIds,
            });
            if (claimErr) {
              if (claimErr.code === '23505') continue;
              console.error('Error registrando reminder_email_log:', claimErr.message);
              continue;
            }

            const { subject, html, text } = buildBookingReminderEmail(group);
            try {
              await sendViaMailRelay({
                relayUrl,
                relaySecret,
                fromName,
                replyTo,
                toEmail: cleanEmail,
                ccEmail,
                subject,
                html,
                text,
              });
              await recordMailOutcome(adminClient, true);
              if (remainingQuota !== null) remainingQuota -= cost;
              remindersSent++;
            } catch (sendRemErr) {
              await recordMailOutcome(adminClient, false);
              console.error('Error enviando recordatorio de reserva:', sendRemErr);
              await adminClient
                .from('reminder_email_log')
                .delete()
                .eq('requester_email', cleanEmail)
                .eq('booking_date', group.booking_date);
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
        feedbackSent,
        feedbackSkippedLowQuota,
        remindersSent,
        remindersSkippedLowQuota,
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
