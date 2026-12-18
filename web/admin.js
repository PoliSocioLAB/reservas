import { createClient } from './vendor/supabase-js.mjs';
import { CONFIG, isConfigured } from './config.js';
import {
  RESOURCE_LABELS,
  ROOM_NAMES,
  isPooledRoom,
  isValidUgrEmail,
  isValidGoUgrEmail,
  getGoogleIdentityDisplayName,
  getSafeGoogleAvatarUrl,
  sanitizeGoogleAvatarUrl,
  renderUserAvatar,
  parseUtcDate,
  addDays,
  formatDateShortEs,
  formatBookingResourceLabel,
  formatMadridToday,
  expandBlockRecurrence,
  MAX_RECURRING_BLOCK_DATES,
  detectSpaceMismatch,
  getBookingRoomKey,
  getBookingSeatCount,
  findBookingOverlaps,
  classifyRelativeDate,
  buildBookingsCsv,
  formatReviewerAttribution,
  formatPendingExpiryTime,
  isBookingUpcoming,
  isBlockActive,
  initDialogLightDismissFallback,
  initAccessibleValidation,
} from './shared.js';
import {
  takeGoogleCallback,
  startGoogleSignIn,
  describeGoogleCallbackError,
} from './google-auth.js';
import { enhanceDateInput } from './calendar-picker.js';
import { createSystemStatus } from './system-status.js';
import {
  createStaffBookingEditor,
  isBookingNotEnded,
  isReopenableBookingStatus,
} from './booking-editor.js';
import {
  createToastManager,
  createSerialQueue,
  waitElementAnimations,
} from './toast.js';

const $ = (id) => document.getElementById(id);
const configured = isConfigured();
const useDirectGoogle = configured && Boolean(CONFIG.GOOGLE_CLIENT_ID);
// Debe ejecutarse antes de crear el cliente Supabase para que este no intente procesar el fragmento.
const googleCallback = useDirectGoogle ? takeGoogleCallback() : null;
const supabase = configured
  ? createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: true,
      },
    })
  : null;

const TARGET_LABELS = {
  ...RESOURCE_LABELS,
  CUALITATIVO2: 'Laboratorio cualitativo 2 (todas las plazas)',
  CUANTITATIVO: 'Laboratorio cuantitativo (todas las plazas)',
};

const STATUS_LABELS = {
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
  CADUCADA: 'Caducada',
};

const HOLIDAY_SCOPE_LABELS = {
  NACIONAL: 'España',
  ANDALUCIA: 'Andalucía',
  GRANADA: 'Granada',
  FACULTAD: 'Facultad',
};

const SECTION_COPY = {
  pending: {
    title: 'Solicitudes pendientes',
    sub: 'Revisa conflictos de horario y envía la resolución automática por correo al solicitante.',
  },
  history: {
    title: 'Agenda e historial',
    sub: 'Filtra reservas por laboratorio o fecha, exporta a CSV, reenvía avisos fallidos o cancela reservas antes de que empiecen.',
  },
  blocks: {
    title: 'Bloqueos y festivos',
    sub: 'Retira salas o plazas de la disponibilidad por mantenimiento, docencia o cierres de facultad.',
  },
  system: {
    title: 'Estado del sistema',
    sub: 'Ocupación actual de los laboratorios, saldo de correo y uso de la base de datos.',
  },
};

const ADMIN_TABS = [
  ['pending', 'tabPending', 'panelPending'],
  ['history', 'tabHistory', 'panelHistory'],
  ['blocks', 'tabBlocks', 'panelBlocks'],
  ['system', 'tabSystem', 'panelSystem'],
];
const VALID_TABS = ADMIN_TABS.map(([key]) => key);
const VALID_FILTERS = ['ALL', 'APROBADA', 'RECHAZADA', 'CANCELADA', 'CADUCADA', 'MAIL_ERROR'];
const VALID_ROOMS = ['ALL', 'RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO'];
const VALID_PERIODS = ['ALL', 'TODAY', 'UPCOMING', 'PAST'];

const systemStatus = createSystemStatus(supabase);

let activeTab = 'pending';
let pendingRoomFilter = 'ALL';
let pendingBookings = [];
let historyBookings = [];
let lastFilteredHistory = [];
let activeBlocksCount = 0;
let activeHolidaysMap = {};
let currentUserEmail = '';
let staffDirectory = {};
let requesterAvatars = {};
let bookingEditor = null;

const toasts = createToastManager({
  container: $('toastStack'),
  liveRegion: $('toastAnnouncer'),
  maxVisible: 4,
});
const inFlightBookings = new Set();
const inFlightMailIds = new Set();
const notificationQueue = createSerialQueue();

window.addEventListener('beforeunload', (event) => {
  if (inFlightBookings.size > 0 || notificationQueue.size() > 0) {
    event.preventDefault();
  }
});

function showToast(title, { detail = '', kind = 'ok', duration, action = null } = {}) {
  setStatus('');
  const defaultDuration =
    kind === 'ok' ? 4200 : kind === 'info' ? 3500 : 0;
  return toasts.show({
    title,
    detail,
    kind,
    duration: duration !== undefined ? duration : defaultDuration,
    action,
  });
}

function formatBookingToastTitle(verb, booking) {
  const name = String(booking?.requester_name || '').trim();
  if (name) return `${verb}: ${name}`;
  const label = formatBookingResourceLabel(booking);
  return label ? `${verb}: ${label}` : verb;
}

function setCounterText(el, nextValue, { animate = false } = {}) {
  if (!el) return;
  const text = String(nextValue);
  const changed = el.textContent !== text;
  el.textContent = text;
  if (!animate || !changed) return;
  delete el.dataset.bump;
  void el.offsetWidth;
  el.dataset.bump = 'true';
  const clear = () => {
    delete el.dataset.bump;
  };
  el.addEventListener('animationend', clear, { once: true });
  window.setTimeout(clear, 360);
}

async function animateRowExit(row, outcome = 'deleted') {
  if (!row || !row.isConnected) return;
  row.dataset.exitOutcome = outcome;
  row.dataset.exiting = 'true';
  await waitElementAnimations(row, 320);
  row.remove();
}

function flashRowHighlight(container, selector) {
  if (!container || !selector) return;
  const target = container.querySelector(selector);
  if (!target) return;
  delete target.dataset.highlight;
  void target.offsetWidth;
  target.dataset.highlight = 'true';
  const clear = () => {
    delete target.dataset.highlight;
  };
  target.addEventListener('animationend', clear, { once: true });
  window.setTimeout(clear, 1300);
}

function shakeRowError(row) {
  if (!row || !row.isConnected) return;
  delete row.dataset.shake;
  void row.offsetWidth;
  row.dataset.shake = 'true';
  const clear = () => {
    delete row.dataset.shake;
  };
  row.addEventListener('animationend', clear, { once: true });
  window.setTimeout(clear, 460);
}

function upsertHistoryBooking(record) {
  if (!record?.id) return;
  const idx = historyBookings.findIndex((item) => item.id === record.id);
  if (idx !== -1) {
    historyBookings[idx] = { ...historyBookings[idx], ...record };
  } else {
    historyBookings.unshift(record);
  }
}

function patchBookingMailState(bookingId, patch) {
  if (!bookingId || !patch) return;
  let touched = false;
  const histIdx = historyBookings.findIndex((item) => item.id === bookingId);
  if (histIdx !== -1) {
    historyBookings[histIdx] = { ...historyBookings[histIdx], ...patch };
    touched = true;
  }
  const pendIdx = pendingBookings.findIndex((item) => item.id === bookingId);
  if (pendIdx !== -1) {
    pendingBookings[pendIdx] = { ...pendingBookings[pendIdx], ...patch };
    touched = true;
  }
  if (touched) {
    updateKpis();
    renderHistory();
  }
}

function enqueueBookingNotification({
  booking,
  title,
  pendingDetail,
  queuedDetail,
  runTask,
  onSuccess,
  onFailure,
  existingToast = null,
}) {
  const bookingId = booking?.id;
  if (!bookingId || inFlightMailIds.has(bookingId)) return;

  inFlightMailIds.add(bookingId);
  renderHistory();

  let toast = existingToast;
  const queuedBehind = notificationQueue.size() > 0;
  const initialKind = queuedBehind ? 'queued' : 'pending';
  const initialDetail = queuedBehind ? queuedDetail : pendingDetail;

  if (toast) {
    toast.update({
      title,
      detail: initialDetail,
      kind: initialKind,
      duration: 0,
      action: null,
      shouldAnnounce: false,
    });
  } else {
    toast = showToast(title, {
      detail: initialDetail,
      kind: initialKind,
      duration: 0,
    });
  }

  const { promise } = notificationQueue.enqueue(
    async () => {
      return await runTask();
    },
    {
      onStart: () => {
        toast.update({
          detail: pendingDetail,
          kind: 'pending',
          duration: 0,
          shouldAnnounce: false,
        });
      },
    }
  );

  promise
    .then((result) => {
      inFlightMailIds.delete(bookingId);
      onSuccess(result, toast);
    })
    .catch((err) => {
      inFlightMailIds.delete(bookingId);
      onFailure(err, toast);
    });
}

function scheduleStandardMailNotification(booking, { decision, title, existingToast = null }) {
  const updatesSheet = decision === 'APROBADA' || decision === 'CANCELADA';
  const pendingDetail =
    decision === 'APROBADA'
      ? 'Enviando correo y actualizando hoja de espacios…'
      : decision === 'CANCELADA'
        ? 'Enviando aviso y actualizando hoja de espacios…'
        : 'Enviando aviso por correo…';
  const queuedDetail = updatesSheet
    ? 'En cola para enviar correo y actualizar hoja…'
    : 'En cola para enviar aviso por correo…';

  enqueueBookingNotification({
    booking,
    title,
    pendingDetail,
    queuedDetail,
    existingToast,
    runTask: () => sendNotification(booking.id),
    onSuccess: (notifyRes, toast) => {
      const nextMailStatus = notifyRes?.skippedEmail ? booking.mail_status || 'NO_APLICA' : 'ENVIADO';
      patchBookingMailState(booking.id, { mail_status: nextMailStatus, mail_error: '' });

      let detail = 'Correo automático enviado al solicitante.';
      let kind = 'ok';
      if (decision === 'CANCELADA') {
        const sheetNote =
          notifyRes?.sheetSync?.ok && notifyRes.sheetSync.action === 'deleted'
            ? ' y fila eliminada de la hoja de espacios.'
            : '.';
        const sheetWarn =
          notifyRes?.sheetSync && !notifyRes.sheetSync.ok && !notifyRes.sheetSync.skipped;
        if (sheetWarn) {
          detail = `Aviso enviado, pero no se pudo borrar de la hoja (${notifyRes.sheetSync.error}).`;
          kind = 'error';
        } else {
          detail = `Aviso enviado al solicitante${sheetNote}`;
        }
      } else if (
        notifyRes?.sheetSync?.ok &&
        ['inserted', 'updated', 'moved'].includes(notifyRes.sheetSync.action)
      ) {
        detail = 'Correo enviado y hoja de espacios actualizada.';
      } else if (
        notifyRes?.sheetSync &&
        !notifyRes.sheetSync.ok &&
        !notifyRes.sheetSync.skipped
      ) {
        detail = `Correo enviado, pero no se pudo actualizar la hoja (${notifyRes.sheetSync.error}).`;
        kind = 'error';
      }

      toast.update({
        detail,
        kind,
        duration: kind === 'ok' ? 4200 : 0,
        action: null,
      });
    },
    onFailure: (mailErr, toast) => {
      const errMsg = mailErr?.message || 'Error enviando el correo.';
      patchBookingMailState(booking.id, { mail_status: 'ERROR', mail_error: errMsg });
      toast.update({
        detail: `No se pudo enviar el correo (${errMsg}).`,
        kind: 'error',
        duration: 0,
        action: {
          label: 'Reintentar',
          onClick: (activeToast) => {
            scheduleStandardMailNotification(booking, {
              decision,
              title,
              existingToast: activeToast,
            });
          },
        },
      });
    },
  });
}

function ensureBookingEditor() {
  if (!bookingEditor && supabase) {
    bookingEditor = createStaffBookingEditor({
      supabase,
      deferNotification: true,
      onSaved: async ({
        previousStatus,
        booking,
        actionLabel,
        resourceLabel,
        shouldNotifyEmail,
        needsNotification,
        runNotification,
      }) => {
        if (booking?.status === 'PENDIENTE') {
          historyBookings = historyBookings.filter((item) => item.id !== booking.id);
          const idx = pendingBookings.findIndex((item) => item.id === booking.id);
          if (idx !== -1) {
            pendingBookings[idx] = { ...pendingBookings[idx], ...booking };
          } else {
            pendingBookings.push(booking);
          }
          updateKpis({ animate: true });
          renderPending();
          flashRowHighlight($('pendingList'), `[data-booking-id="${booking.id}"]`);
        } else if (booking?.id) {
          const wasPending =
            previousStatus === 'PENDIENTE' ||
            pendingBookings.some((item) => item.id === booking.id);
          pendingBookings = pendingBookings.filter((item) => item.id !== booking.id);
          upsertHistoryBooking(booking);
          updateKpis({ animate: true });

          if (wasPending) {
            const pendingRow = $('pendingList')?.querySelector(`[data-booking-id="${booking.id}"]`);
            if (pendingRow) {
              animateRowExit(pendingRow, 'approved').then(() => {
                syncPendingEmptyAndSummary();
              });
            }
            syncPendingEmptyAndSummary();
            refreshPendingOverlapsInPlace();
          }
          renderHistory();
          flashRowHighlight($('historyList'), `[data-booking-id="${booking.id}"]`);
        }

        const toastTitle = formatBookingToastTitle(actionLabel, booking);
        if (!needsNotification) {
          showToast(toastTitle, {
            detail: resourceLabel ? `${resourceLabel}.` : '',
            kind: 'ok',
          });
          return;
        }

        const pendingDetail = shouldNotifyEmail
          ? 'Enviando correo y actualizando hoja de espacios…'
          : 'Sincronizando hoja de espacios…';
        const queuedDetail = shouldNotifyEmail
          ? 'En cola para enviar correo y actualizar hoja…'
          : 'En cola para sincronizar hoja de espacios…';

        enqueueBookingNotification({
          booking,
          title: toastTitle,
          pendingDetail,
          queuedDetail,
          runTask: runNotification,
          onSuccess: ({ notifyRes, notifyError, feedback }, toast) => {
            if (shouldNotifyEmail) {
              if (notifyError || notifyRes?.ok === false) {
                patchBookingMailState(booking.id, {
                  mail_status: 'ERROR',
                  mail_error: notifyError?.message || notifyRes?.error || 'Error enviando el correo.',
                });
              } else {
                patchBookingMailState(booking.id, { mail_status: 'ENVIADO', mail_error: '' });
              }
            } else {
              renderHistory();
            }

            const isError = feedback.kind === 'error';
            toast.update({
              detail: feedback.message,
              kind: isError ? 'error' : 'ok',
              duration: isError ? 0 : 4200,
              action:
                shouldNotifyEmail && (notifyError || notifyRes?.ok === false)
                  ? {
                      label: 'Reintentar',
                      onClick: (activeToast) => {
                        scheduleStandardMailNotification(booking, {
                          decision: booking.status || 'APROBADA',
                          title: toastTitle,
                          existingToast: activeToast,
                        });
                      },
                    }
                  : null,
            });
          },
          onFailure: (err, toast) => {
            const errMsg = err?.message || 'Error al notificar la reserva.';
            if (shouldNotifyEmail) {
              patchBookingMailState(booking.id, { mail_status: 'ERROR', mail_error: errMsg });
            } else {
              renderHistory();
            }
            toast.update({
              detail: errMsg,
              kind: 'error',
              duration: 0,
              action: shouldNotifyEmail
                ? {
                    label: 'Reintentar',
                    onClick: (activeToast) => {
                      scheduleStandardMailNotification(booking, {
                        decision: booking.status || 'APROBADA',
                        title: toastTitle,
                        existingToast: activeToast,
                      });
                    },
                  }
                : null,
            });
          },
        });
      },
    });
  }
  return bookingEditor;
}

const madridClock = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  hour: '2-digit',
  minute: '2-digit',
});

function readInitialAdminParams() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const status = params.get('status');
  const room = params.get('room');
  const period = params.get('period');
  const q = params.get('q');
  if (tab && VALID_TABS.includes(tab)) activeTab = tab;
  if (status && VALID_FILTERS.includes(status)) $('statusFilter').value = status;
  if (room && VALID_ROOMS.includes(room)) $('historyRoomFilter').value = room;
  if (period && VALID_PERIODS.includes(period)) $('historyPeriodFilter').value = period;
  if (typeof q === 'string' && q.trim()) $('historySearch').value = q.trim();
}

function syncAdminUrl() {
  const current = new URLSearchParams(window.location.search);
  if (current.has('code') || current.has('error')) return;
  const next = new URLSearchParams();
  next.set('tab', activeTab);
  if (activeTab === 'history') {
    if ($('statusFilter').value !== 'ALL') next.set('status', $('statusFilter').value);
    if ($('historyRoomFilter').value !== 'ALL') next.set('room', $('historyRoomFilter').value);
    if ($('historyPeriodFilter').value !== 'ALL') next.set('period', $('historyPeriodFilter').value);
    const q = $('historySearch').value.trim();
    if (q) next.set('q', q);
  }
  window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}`);
}

function setStatus(message, kind = 'info') {
  const el = $('status');
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.dataset.kind = kind;
  el.textContent = message;
}

function shortTime(t) {
  return String(t || '').slice(0, 5);
}

function formatCreatedShort(isoStamp) {
  if (!isoStamp) return '';
  const d = new Date(isoStamp);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function createSummaryList(entries) {
  const dl = document.createElement('dl');
  dl.className = 'dialog-schedule admin-dialog-dl';
  for (const [label, value] of entries) {
    if (!value) continue;
    const item = document.createElement('div');
    item.className = 'dialog-schedule-item';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    item.append(dt, dd);
    dl.appendChild(item);
  }
  return dl;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createCopyIcon(copied = false) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (copied) {
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute('points', '20 6 9 17 4 12');
    svg.appendChild(poly);
  } else {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', '9');
    rect.setAttribute('y', '9');
    rect.setAttribute('width', '13');
    rect.setAttribute('height', '13');
    rect.setAttribute('rx', '2');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
    svg.append(rect, path);
  }
  return svg;
}

function createInlineCopyButton({
  value,
  textClass,
  buttonClass,
  title,
  ariaLabel,
  fallbackPrefix,
}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = buttonClass;
  btn.title = title;
  btn.setAttribute('aria-label', ariaLabel);

  const label = document.createElement('span');
  label.className = textClass;
  label.textContent = value;

  const iconSlot = document.createElement('span');
  iconSlot.className = 'admin-email-icon';
  iconSlot.appendChild(createCopyIcon(false));

  const feedback = document.createElement('span');
  feedback.className = 'admin-email-copied';
  feedback.textContent = 'Copiado';
  feedback.hidden = true;

  btn.append(label, iconSlot, feedback);

  let resetTimer;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(value);
      clearTimeout(resetTimer);
      btn.dataset.copied = 'true';
      iconSlot.replaceChildren(createCopyIcon(true));
      feedback.hidden = false;
      resetTimer = setTimeout(() => {
        delete btn.dataset.copied;
        iconSlot.replaceChildren(createCopyIcon(false));
        feedback.hidden = true;
      }, 1600);
    } catch {
      showToast(`${fallbackPrefix}: ${value}`, { kind: 'info' });
    }
  });
  return btn;
}

function createRequesterAvatar(name, email) {
  const wrap = document.createElement('span');
  wrap.className = 'admin-requester-avatar';

  const fallback = document.createElement('span');
  fallback.className = 'admin-requester-avatar-fallback';
  fallback.setAttribute('aria-hidden', 'true');
  fallback.textContent = (String(name || email || '?').trim().charAt(0) || '?').toUpperCase();
  wrap.appendChild(fallback);

  const key = String(email || '').trim().toLowerCase();
  const safeUrl = sanitizeGoogleAvatarUrl(requesterAvatars[key] || '');
  if (!safeUrl) return wrap;

  const img = document.createElement('img');
  img.className = 'admin-requester-avatar-img';
  img.width = 28;
  img.height = 28;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.alt = '';
  img.addEventListener(
    'error',
    () => {
      img.remove();
      fallback.hidden = false;
    },
    { once: true }
  );
  img.src = safeUrl;
  fallback.hidden = true;
  wrap.prepend(img);
  return wrap;
}

function createRequesterChip(booking) {
  const chip = document.createElement('span');
  chip.className = 'admin-requester-chip';
  chip.append(
    createRequesterAvatar(booking.requester_name, booking.requester_email),
    createNameCopyButton(booking.requester_name)
  );
  return chip;
}

function createNameCopyButton(name) {
  return createInlineCopyButton({
    value: name,
    textClass: 'admin-requester-name',
    buttonClass: 'admin-email-copy admin-name-copy',
    title: 'Haz clic para copiar el nombre',
    ariaLabel: `Copiar nombre ${name}`,
    fallbackPrefix: 'Nombre del solicitante',
  });
}

function createEmailCopyButton(email) {
  return createInlineCopyButton({
    value: email,
    textClass: 'admin-email-address',
    buttonClass: 'admin-email-copy',
    title: 'Haz clic para copiar el correo',
    ariaLabel: `Copiar correo ${email}`,
    fallbackPrefix: 'Correo del solicitante',
  });
}

function createAlertIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '10');
  const l1 = document.createElementNS(SVG_NS, 'line');
  l1.setAttribute('x1', '12');
  l1.setAttribute('y1', '8');
  l1.setAttribute('x2', '12');
  l1.setAttribute('y2', '12');
  const l2 = document.createElementNS(SVG_NS, 'line');
  l2.setAttribute('x1', '12');
  l2.setAttribute('y1', '16');
  l2.setAttribute('x2', '12.01');
  l2.setAttribute('y2', '16');
  svg.append(circle, l1, l2);
  return svg;
}

function createCompactFlag(text, tone = 'warn', title = '') {
  const pill = document.createElement('span');
  pill.className = 'admin-flag-pill';
  pill.dataset.tone = tone;
  if (title) pill.title = title;
  const label = document.createElement('span');
  label.textContent = text;
  pill.append(createAlertIcon(), label);
  return pill;
}

function syncKpiActiveState() {
  const isPending = activeTab === 'pending';
  const isToday =
    activeTab === 'history' &&
    $('statusFilter').value === 'APROBADA' &&
    $('historyPeriodFilter').value === 'TODAY';
  const isMailErr = activeTab === 'history' && $('statusFilter').value === 'MAIL_ERROR';

  $('kpiPendingBtn').setAttribute('aria-pressed', isPending ? 'true' : 'false');
  $('kpiTodayBtn').setAttribute('aria-pressed', isToday ? 'true' : 'false');
  $('kpiMailErrBtn').setAttribute('aria-pressed', isMailErr ? 'true' : 'false');
}

function selectTab(active, { focusTab = false } = {}) {
  if (!VALID_TABS.includes(active)) return;
  activeTab = active;
  for (const [key, tabId, panelId] of ADMIN_TABS) {
    const selected = key === active;
    const tabEl = $(tabId);
    tabEl.setAttribute('aria-selected', selected ? 'true' : 'false');
    tabEl.tabIndex = selected ? 0 : -1;
    $(panelId).hidden = !selected;
    if (selected && focusTab) tabEl.focus();
  }
  $('adminSectionTitle').textContent = SECTION_COPY[active].title;
  $('adminSectionSub').textContent = SECTION_COPY[active].sub;
  $('bookingKpis').hidden = active === 'system' || active === 'blocks';
  if ($('lastUpdatedLabel')) {
    $('lastUpdatedLabel').hidden = active === 'system' || !$('lastUpdatedLabel').textContent;
  }
  syncKpiActiveState();
  syncAdminUrl();
  if (active === 'system') systemStatus.refresh();
}

function updateKpis({ animate = false } = {}) {
  const today = formatMadridToday();
  const approvedToday = historyBookings.filter(
    (b) => b.status === 'APROBADA' && b.booking_date === today
  ).length;
  const mailErrors = historyBookings.filter((b) => b.mail_status === 'ERROR').length;

  setCounterText($('pendingCount'), pendingBookings.length, { animate });
  setCounterText($('historyCount'), historyBookings.length, { animate });
  setCounterText($('blocksCount'), activeBlocksCount, { animate });

  setCounterText($('kpiPending'), pendingBookings.length, { animate });
  setCounterText($('kpiApprovedToday'), approvedToday, { animate });
  setCounterText($('kpiMailErrors'), mailErrors, { animate });

  $('kpiPendingBtn').dataset.tone = pendingBookings.length > 0 ? 'warn' : 'calm';
  $('kpiTodayBtn').dataset.tone = approvedToday > 0 ? 'ok' : 'calm';
  $('kpiMailErrBtn').dataset.tone = mailErrors > 0 ? 'error' : 'calm';
  syncKpiActiveState();
}

async function sendNotification(bookingId) {
  const { data, error } = await supabase.functions.invoke('notify-booking', {
    body: { bookingId },
  });
  if (error) throw new Error(error.message || 'No se pudo invocar el envío de correo.');
  if (data && data.ok === false) throw new Error(data.error || 'Error enviando el correo.');
  return data;
}

function openCancelDialog(booking, { mode = 'cancel', initialNote = '' } = {}) {
  const dialog = $('cancelDialog');
  const form = $('cancelForm');
  const reasonInput = $('cancelReason');
  const isReject = mode === 'reject';
  form.reset();
  dialog.returnValue = '';

  $('cancelTitle').textContent = isReject ? 'Rechazar solicitud' : 'Cancelar reserva aprobada';
  if ($('cancelReasonLabel')) {
    $('cancelReasonLabel').textContent = isReject
      ? 'Motivo del rechazo (opcional)'
      : 'Motivo de cancelación (opcional)';
  }
  reasonInput.placeholder = isReject
    ? 'Ej.: espacio ocupado en otra plataforma, elige otra franja…'
    : 'Ej.: incidencia técnica en la cabina, cambio de horario…';
  if (initialNote) reasonInput.value = initialNote;
  if ($('cancelKeepBtn')) {
    $('cancelKeepBtn').textContent = isReject ? 'Volver' : 'Mantener reserva';
  }
  if ($('cancelConfirmBtn')) {
    $('cancelConfirmBtn').textContent = isReject ? 'Confirmar rechazo' : 'Confirmar cancelación';
  }

  const meta = $('cancelMeta');
  meta.replaceChildren(
    createSummaryList([
      ['Espacio', formatBookingResourceLabel(booking)],
      ['Fecha y horario', `${formatDateShortEs(booking.booking_date)}, ${shortTime(booking.start_time)}–${shortTime(booking.end_time)}`],
      ['Solicitante', `${booking.requester_name} (${booking.requester_email})`],
    ])
  );

  return new Promise((resolve) => {
    const onClose = () => {
      const choice = dialog.returnValue;
      dialog.returnValue = '';
      resolve(choice === 'confirm' ? reasonInput.value.trim() : null);
    };
    dialog.addEventListener('close', onClose, { once: true });
    dialog.showModal();
  });
}

function openConfirmDeleteDialog({ title, entries, body, keepLabel, confirmLabel, seriesLabel = '' }) {
  const dialog = $('deleteBlockDialog');
  dialog.returnValue = '';
  $('deleteBlockTitle').textContent = title;
  $('deleteBlockMeta').replaceChildren(createSummaryList(entries));
  $('deleteBlockBody').textContent = body;
  $('deleteBlockKeepBtn').textContent = keepLabel;
  const confirmBtn = $('deleteBlockConfirmBtn');
  const seriesBtn = $('deleteBlockSeriesBtn');
  confirmBtn.textContent = confirmLabel;
  if (seriesBtn) {
    if (seriesLabel) {
      seriesBtn.textContent = seriesLabel;
      seriesBtn.hidden = false;
      confirmBtn.className = 'danger';
    } else {
      seriesBtn.hidden = true;
      confirmBtn.className = 'danger-solid';
    }
  }

  return new Promise((resolve) => {
    const onClose = () => {
      const choice = dialog.returnValue;
      dialog.returnValue = '';
      if (choice === 'series' && seriesLabel) resolve('series');
      else if (choice === 'confirm') resolve('confirm');
      else resolve(false);
    };
    dialog.addEventListener('close', onClose, { once: true });
    dialog.showModal();
  });
}

function renderEmpty(container, heading, copy, actionLabel = '', onAction = null) {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  const strong = document.createElement('strong');
  strong.textContent = heading;
  const p = document.createElement('p');
  p.textContent = copy;
  wrap.append(strong, p);
  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = actionLabel;
    btn.addEventListener('click', onAction);
    wrap.appendChild(btn);
  }
  container.appendChild(wrap);
}

function hasUnsavedAdminInput() {
  if ($('blockReason').value.trim().length > 0) return true;
  if ($('cancelDialog').open && $('cancelReason').value.trim().length > 0) return true;
  if ($('editBlockDialog')?.open) return true;
  if (bookingEditor?.hasUnsavedChanges()) return true;
  for (const input of document.querySelectorAll('#pendingList input[name="review_note"]')) {
    if (input.value.trim().length > 0) return true;
  }
  return false;
}

function openManageBookingDialog(booking, { suggestedRoom = '' } = {}) {
  const editor = ensureBookingEditor();
  if (!editor) return;
  editor.openEdit(booking, {
    suggestedRoom,
    reviewerText: formatReviewerAttribution(booking, staffDirectory),
  });
}

window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedAdminInput()) e.preventDefault();
});

function formatCompactScheduleDate(isoDate, todayIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return String(isoDate || '');
  const parts = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).formatToParts(parseUtcDate(isoDate));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value.replace(/\.$/, '')]));
  const weekday = map.weekday
    ? map.weekday.charAt(0).toUpperCase() + map.weekday.slice(1).toLowerCase()
    : '';
  const month = (map.month || '').toLowerCase();
  const base = `${weekday} ${map.day || ''} ${month}`.trim();
  const sameYear = String(todayIso || '').slice(0, 4) === isoDate.slice(0, 4);
  return sameYear ? base : `${base} ${isoDate.slice(2, 4)}`;
}

function formatReviewerCompact(booking, staffMap = {}) {
  const reviewerEmail = String(booking?.reviewed_by || '').trim().toLowerCase();
  if (!reviewerEmail) return '';
  let when = '';
  if (booking?.reviewed_at) {
    const parsed = new Date(booking.reviewed_at);
    if (!Number.isNaN(parsed.getTime())) {
      when = new Intl.DateTimeFormat('es-ES', {
        timeZone: 'Europe/Madrid',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(parsed);
    }
  }
  if (reviewerEmail === 'sistema') {
    return when ? `automática, ${when}` : 'automática';
  }
  const name = staffMap[reviewerEmail] || reviewerEmail;
  return when ? `por ${name}, ${when}` : `por ${name}`;
}

function createMailSentIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', '2');
  rect.setAttribute('y', '4');
  rect.setAttribute('width', '20');
  rect.setAttribute('height', '16');
  rect.setAttribute('rx', '2');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7');
  svg.append(rect, path);
  return svg;
}

function createNoteIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z');
  svg.appendChild(path);
  return svg;
}

function buildBookingRowWhen(booking, today) {
  const when = document.createElement('div');
  when.className = 'admin-row-when';

  const dateEl = document.createElement('time');
  dateEl.className = 'admin-when-date';
  dateEl.dateTime = booking.booking_date || '';
  dateEl.title = formatDateShortEs(booking.booking_date);
  dateEl.textContent = formatCompactScheduleDate(booking.booking_date, today);

  const timeEl = document.createElement('span');
  timeEl.className = 'admin-when-time';
  timeEl.textContent = `${shortTime(booking.start_time)}–${shortTime(booking.end_time)}`;

  when.append(dateEl, timeEl);

  const rel = classifyRelativeDate(booking.booking_date, today);
  if (rel.label && (booking.status === 'PENDIENTE' || (booking.status === 'APROBADA' && rel.kind !== 'past'))) {
    const relTag = document.createElement('span');
    relTag.className = 'admin-date-tag';
    relTag.dataset.urgency = rel.kind;
    relTag.textContent = rel.label;
    when.appendChild(relTag);
  }

  return when;
}

function buildBookingRowStatus(booking, { showMailException = false } = {}) {
  const badges = document.createElement('div');
  badges.className = 'admin-row-status admin-badges';

  if (showMailException && inFlightMailIds.has(booking.id)) {
    const mailTag = document.createElement('span');
    mailTag.className = 'status-tag';
    mailTag.dataset.state = 'ENVIANDO';
    mailTag.textContent = 'Enviando correo…';
    badges.appendChild(mailTag);
  } else if (showMailException && booking.mail_status && booking.mail_status !== 'ENVIADO' && booking.mail_status !== 'NO_APLICA') {
    const mailTag = document.createElement('span');
    mailTag.className = 'status-tag';
    mailTag.dataset.state = booking.mail_status;
    mailTag.textContent =
      booking.mail_status === 'ERROR' ? 'Error de correo' : 'Correo pendiente';
    badges.appendChild(mailTag);
  }

  const stateTag = document.createElement('span');
  stateTag.className = 'status-tag';
  stateTag.dataset.state = booking.status;
  stateTag.textContent = STATUS_LABELS[booking.status] || booking.status;
  badges.appendChild(stateTag);

  return badges;
}

function buildBookingRowPrimary(booking) {
  const primary = document.createElement('div');
  primary.className = 'admin-row-primary';

  const title = document.createElement('strong');
  title.className = 'admin-row-title';
  title.textContent = formatBookingResourceLabel(booking);
  primary.appendChild(title);

  if (booking.purpose) {
    const sep = document.createElement('span');
    sep.className = 'admin-row-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '\u00A0— ';

    const purpose = document.createElement('span');
    purpose.className = 'admin-purpose-text';
    purpose.textContent = booking.purpose;
    primary.append(sep, purpose);
  }

  return primary;
}

function updatePendingRoomPills() {
  const counts = {
    ALL: pendingBookings.length,
    RADIO: 0,
    CUALITATIVO1: 0,
    CUALITATIVO2: 0,
    CUANTITATIVO: 0,
  };
  for (const b of pendingBookings) {
    const key = getBookingRoomKey(b);
    if (key && key in counts) counts[key]++;
  }
  const labels = {
    ALL: 'Todos',
    RADIO: 'Radio',
    CUALITATIVO1: 'Cualitativo 1',
    CUALITATIVO2: 'Cualitativo 2',
    CUANTITATIVO: 'Cuantitativo',
  };
  for (const btn of document.querySelectorAll('[data-pending-room]')) {
    const key = btn.dataset.pendingRoom;
    btn.textContent = `${labels[key]} (${counts[key] ?? 0})`;
    btn.setAttribute('aria-pressed', key === pendingRoomFilter ? 'true' : 'false');
  }
}

function buildPendingFlagsElement(b, today) {
  const roomKey = getBookingRoomKey(b);
  const overlaps = findBookingOverlaps(b, { approved: historyBookings, pending: pendingBookings });
  const mismatch = detectSpaceMismatch(roomKey, b.purpose || '');
  const relInfo = classifyRelativeDate(b.booking_date, today);
  const expiryTime = relInfo.kind === 'today' ? formatPendingExpiryTime(b.start_time) : '';
  const hasInlineFlags =
    overlaps.hasApprovedConflict ||
    overlaps.hasPendingConflict ||
    Boolean(mismatch) ||
    Boolean(expiryTime);

  if (!hasInlineFlags) return { flagsEl: null, mismatch };

  const flags = document.createElement('div');
  flags.className = 'admin-row-flags';

  if (expiryTime) {
    flags.appendChild(
      createCompactFlag(
        `Caduca a las ${expiryTime}`,
        'warn',
        'Si no se confirma 30 minutos antes del inicio, caduca automáticamente con aviso al solicitante.'
      )
    );
  }

  if (overlaps.hasApprovedConflict) {
    flags.appendChild(
      createCompactFlag(
        isPooledRoom(roomKey)
          ? `Aforo completo (${overlaps.approvedSeatsUsed}/10 aprobadas)`
          : 'Solapa con reserva aprobada',
        'error'
      )
    );
  } else if (overlaps.hasPendingConflict) {
    flags.appendChild(
      createCompactFlag(
        overlaps.pendingCount === 1
          ? 'Compite con otra pendiente'
          : `Compite con ${overlaps.pendingCount} pendientes`,
        'warn'
      )
    );
  }

  if (mismatch) {
    const shortRoom = mismatch.suggestedRoomName.replace(/^Laboratorio\s+/i, '');
    flags.appendChild(
      createCompactFlag(
        `${mismatch.matchedLabel}: suele ir en ${shortRoom}`,
        'warn',
        mismatch.reason
      )
    );
  }

  return { flagsEl: flags, mismatch };
}

function refreshPendingOverlapsInPlace() {
  const box = $('pendingList');
  if (!box) return;
  const today = formatMadridToday();
  const byId = new Map(pendingBookings.map((item) => [item.id, item]));
  for (const row of box.querySelectorAll('.admin-row-pending:not([data-exiting="true"])')) {
    const b = byId.get(row.dataset.bookingId);
    const slot = row.querySelector('.admin-row-flags-slot');
    if (!b || !slot) continue;
    const { flagsEl } = buildPendingFlagsElement(b, today);
    slot.replaceChildren();
    if (flagsEl) {
      slot.appendChild(flagsEl);
      slot.hidden = false;
    } else {
      slot.hidden = true;
    }
  }
}

function syncPendingEmptyAndSummary({ skipEmptyRender = false } = {}) {
  const box = $('pendingList');
  const toolbar = $('pendingToolbar');
  const total = pendingBookings.length;
  const visibleCount =
    pendingRoomFilter === 'ALL'
      ? total
      : pendingBookings.filter((b) => getBookingRoomKey(b) === pendingRoomFilter).length;

  updatePendingRoomPills();
  if (toolbar) toolbar.hidden = total === 0;
  if ($('pendingSummary')) {
    $('pendingSummary').textContent =
      pendingRoomFilter === 'ALL'
        ? `${visibleCount} ${visibleCount === 1 ? 'solicitud pendiente' : 'solicitudes pendientes'}`
        : `${visibleCount} de ${total} en ${ROOM_NAMES[pendingRoomFilter] || pendingRoomFilter}`;
  }

  if (skipEmptyRender || !box) return;
  const remainingDomRows = box.querySelectorAll('.admin-row-pending').length;
  if (remainingDomRows > 0) return;

  box.replaceChildren();
  if (!total) {
    renderEmpty(
      box,
      'No hay solicitudes pendientes',
      'No quedan peticiones por revisar. Pulsa «Actualizar» para comprobar nuevas entradas.'
    );
    return;
  }
  if (!visibleCount) {
    renderEmpty(
      box,
      'Sin solicitudes en este laboratorio',
      'No hay peticiones pendientes para el laboratorio seleccionado.',
      'Ver todos los laboratorios',
      () => {
        pendingRoomFilter = 'ALL';
        renderPending();
      }
    );
  }
}

function renderPending() {
  const box = $('pendingList');
  box.replaceChildren();
  const toolbar = $('pendingToolbar');
  const today = formatMadridToday();

  const sorted = [...pendingBookings].sort(
    (a, b) => a.booking_date.localeCompare(b.booking_date) || a.start_time.localeCompare(b.start_time)
  );

  toolbar.hidden = !sorted.length;
  updatePendingRoomPills();

  if (!sorted.length) {
    if ($('pendingSummary')) $('pendingSummary').textContent = '0 solicitudes pendientes';
    renderEmpty(
      box,
      'No hay solicitudes pendientes',
      'No quedan peticiones por revisar. Pulsa «Actualizar» para comprobar nuevas entradas.'
    );
    return;
  }

  const visible =
    pendingRoomFilter === 'ALL'
      ? sorted
      : sorted.filter((b) => getBookingRoomKey(b) === pendingRoomFilter);

  $('pendingSummary').textContent =
    pendingRoomFilter === 'ALL'
      ? `${visible.length} ${visible.length === 1 ? 'solicitud pendiente' : 'solicitudes pendientes'}`
      : `${visible.length} de ${sorted.length} en ${ROOM_NAMES[pendingRoomFilter] || pendingRoomFilter}`;

  if (!visible.length) {
    renderEmpty(
      box,
      'Sin solicitudes en este laboratorio',
      'No hay peticiones pendientes para el laboratorio seleccionado.',
      'Ver todos los laboratorios',
      () => {
        pendingRoomFilter = 'ALL';
        renderPending();
      }
    );
    return;
  }

  for (const b of visible) {
    const row = document.createElement('article');
    row.className = 'admin-row admin-row-pending';
    row.dataset.bookingId = b.id;

    const when = buildBookingRowWhen(b, today);
    const status = buildBookingRowStatus(b);

    const { flagsEl, mismatch } = buildPendingFlagsElement(b, today);

    const body = document.createElement('div');
    body.className = 'admin-row-body';
    body.appendChild(buildBookingRowPrimary(b));

    const metaLine = document.createElement('div');
    metaLine.className = 'admin-row-meta';
    metaLine.append(createRequesterChip(b));
    if (b.requester_email) metaLine.append(createEmailCopyButton(b.requester_email));
    if (b.created_at) {
      const created = document.createElement('span');
      created.className = 'admin-created-at';
      created.textContent = `Enviada ${formatCreatedShort(b.created_at)}`;
      metaLine.appendChild(created);
    }
    body.appendChild(metaLine);

    const flagsSlot = document.createElement('div');
    flagsSlot.className = 'admin-row-flags-slot';
    if (flagsEl) {
      flagsSlot.appendChild(flagsEl);
    } else {
      flagsSlot.hidden = true;
    }
    body.appendChild(flagsSlot);

    const decisionBar = document.createElement('div');
    decisionBar.className = 'admin-decision-bar';

    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.name = 'review_note';
    noteInput.maxLength = 500;
    noteInput.autocomplete = 'off';
    noteInput.placeholder = 'Comentario opcional para el correo…';
    noteInput.setAttribute('aria-label', `Comentario opcional para ${b.requester_name}`);

    const actions = document.createElement('div');
    actions.className = 'admin-actions';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'primary';
    approveBtn.textContent = 'Aprobar';

    const reassignBtn = document.createElement('button');
    reassignBtn.type = 'button';
    reassignBtn.textContent = 'Editar';
    reassignBtn.addEventListener('click', () => {
      openManageBookingDialog(b, { suggestedRoom: mismatch?.suggestedRoom || '' });
    });

    const rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.className = 'danger';
    rejectBtn.textContent = 'Rechazar';

    const handleDecision = async (decision, noteOverride = null) => {
      if (inFlightBookings.has(b.id)) return;
      const finalNote = noteOverride !== null ? noteOverride : noteInput.value.trim();
      inFlightBookings.add(b.id);
      approveBtn.disabled = true;
      reassignBtn.disabled = true;
      rejectBtn.disabled = true;
      noteInput.disabled = true;
      const activeBtn = decision === 'APROBADA' ? approveBtn : rejectBtn;
      const prevText = activeBtn.textContent;
      activeBtn.setAttribute('aria-busy', 'true');
      activeBtn.textContent = decision === 'APROBADA' ? 'Aprobando…' : 'Rechazando…';
      try {
        const { error } = await supabase.rpc('resolve_booking', {
          p_booking_id: b.id,
          p_decision: decision,
          p_note: finalNote,
        });
        if (error) throw new Error(error.message);

        inFlightBookings.delete(b.id);
        const canMail = isValidUgrEmail(b.requester_email);
        const resolvedBooking = {
          ...b,
          status: decision,
          review_note: finalNote,
          reviewed_by: currentUserEmail,
          reviewed_at: new Date().toISOString(),
          mail_status: canMail ? 'EN_COLA' : 'NO_APLICA',
          mail_error: '',
        };

        pendingBookings = pendingBookings.filter((item) => item.id !== b.id);
        upsertHistoryBooking(resolvedBooking);
        updateKpis({ animate: true });
        syncPendingEmptyAndSummary({ skipEmptyRender: true });
        refreshPendingOverlapsInPlace();
        renderHistory();

        animateRowExit(row, decision === 'APROBADA' ? 'approved' : 'rejected').then(() => {
          syncPendingEmptyAndSummary();
        });

        const verb = decision === 'APROBADA' ? 'Aprobada' : 'Rechazada';
        const title = formatBookingToastTitle(verb, resolvedBooking);
        if (canMail || decision === 'APROBADA') {
          scheduleStandardMailNotification(resolvedBooking, { decision, title });
        } else {
          showToast(title, {
            detail: `${formatBookingResourceLabel(resolvedBooking)}.`,
            kind: 'ok',
          });
        }
      } catch (err) {
        inFlightBookings.delete(b.id);
        showToast(
          decision === 'APROBADA' ? 'No se pudo aprobar la solicitud' : 'No se pudo rechazar la solicitud',
          {
            detail: `${err?.message || 'No se pudo resolver la solicitud.'} Actualiza los datos e inténtalo de nuevo.`,
            kind: 'error',
            duration: 0,
          }
        );
        approveBtn.disabled = false;
        reassignBtn.disabled = false;
        rejectBtn.disabled = false;
        noteInput.disabled = false;
        activeBtn.removeAttribute('aria-busy');
        activeBtn.textContent = prevText;
        shakeRowError(row);
      }
    };

    approveBtn.addEventListener('click', () => handleDecision('APROBADA'));
    rejectBtn.addEventListener('click', async () => {
      const confirmedNote = await openCancelDialog(b, {
        mode: 'reject',
        initialNote: noteInput.value.trim(),
      });
      if (confirmedNote === null) return;
      noteInput.value = confirmedNote;
      await handleDecision('RECHAZADA', confirmedNote);
    });
    actions.append(approveBtn, reassignBtn, rejectBtn);
    decisionBar.append(noteInput, actions);

    row.append(when, body, status, decisionBar);
    box.appendChild(row);
  }
}

function clearHistoryFilters() {
  $('statusFilter').value = 'ALL';
  $('historyRoomFilter').value = 'ALL';
  $('historyPeriodFilter').value = 'ALL';
  $('historySearch').value = '';
  syncKpiActiveState();
  syncAdminUrl();
  renderHistory();
}

// Retirar las acciones al empezar el primer turno visible, sin consultar de nuevo la base de datos.
let nextHistoryBooking = null;
let historyTimer;

function checkHistoryTime() {
  clearTimeout(historyTimer);
  if (!nextHistoryBooking || document.hidden) return;
  if (!isBookingUpcoming(nextHistoryBooking)) {
    renderHistory();
    return;
  }
  historyTimer = setTimeout(checkHistoryTime, 60000 - (Date.now() % 60000));
}
document.addEventListener('visibilitychange', checkHistoryTime);

function cancellationExpired(booking) {
  if (isBookingUpcoming(booking)) return false;
  renderHistory();
  showToast('Turno ya iniciado', {
    detail: 'El turno ya ha comenzado y no se puede cancelar.',
    kind: 'error',
    duration: 4500,
  });
  return true;
}

function renderHistory() {
  clearTimeout(historyTimer);
  nextHistoryBooking = null;
  const box = $('historyList');
  box.replaceChildren();
  const filter = $('statusFilter').value;
  const roomFilter = $('historyRoomFilter').value;
  const periodFilter = $('historyPeriodFilter').value;
  const query = $('historySearch').value.trim().toLowerCase();
  const today = formatMadridToday();

  const hasFilters =
    filter !== 'ALL' || roomFilter !== 'ALL' || periodFilter !== 'ALL' || query.length > 0;
  $('clearHistoryFiltersBtn').hidden = !hasFilters;

  const filtered = historyBookings.filter((b) => {
    if (filter === 'MAIL_ERROR') {
      if (b.mail_status !== 'ERROR') return false;
    } else if (filter !== 'ALL' && b.status !== filter) {
      return false;
    }
    if (roomFilter !== 'ALL' && getBookingRoomKey(b) !== roomFilter) {
      return false;
    }
    if (periodFilter === 'TODAY' && b.booking_date !== today) return false;
    if (periodFilter === 'UPCOMING' && b.booking_date < today) return false;
    if (periodFilter === 'PAST' && b.booking_date >= today) return false;

    if (!query) return true;
    const reviewerEmail = String(b.reviewed_by || '').toLowerCase();
    const reviewerName = staffDirectory[reviewerEmail] || '';
    const haystack = `${b.requester_name} ${b.requester_email} ${b.purpose || ''} ${b.review_note || ''} ${reviewerEmail} ${reviewerName} ${formatBookingResourceLabel(b)}`.toLowerCase();
    return haystack.includes(query);
  });

  const ascending = periodFilter === 'TODAY' || periodFilter === 'UPCOMING';
  filtered.sort((a, b) => {
    const dir = ascending ? 1 : -1;
    return dir * (a.booking_date.localeCompare(b.booking_date) || a.start_time.localeCompare(b.start_time));
  });

  lastFilteredHistory = filtered;
  const list = filtered.slice(0, 150);
  $('exportHistoryBtn').disabled = filtered.length === 0;
  $('historySummary').textContent =
    filtered.length === historyBookings.length
      ? `${filtered.length} ${filtered.length === 1 ? 'registro' : 'registros'}`
      : `${filtered.length} de ${historyBookings.length} registros`;

  if (!list.length) {
    renderEmpty(
      box,
      'No hay registros que coincidan',
      'Prueba a cambiar los filtros de laboratorio, periodo o estado.',
      hasFilters ? 'Limpiar filtros' : '',
      hasFilters ? clearHistoryFilters : null
    );
    return;
  }

  for (const b of list) {
    const row = document.createElement('article');
    row.className = 'admin-row admin-row-history';
    row.dataset.bookingId = b.id;

    const when = buildBookingRowWhen(b, today);
    const status = buildBookingRowStatus(b, { showMailException: true });

    const body = document.createElement('div');
    body.className = 'admin-row-body';
    body.appendChild(buildBookingRowPrimary(b));

    const metaLine = document.createElement('div');
    metaLine.className = 'admin-row-meta';
    metaLine.append(createRequesterChip(b));
    if (b.requester_email) metaLine.append(createEmailCopyButton(b.requester_email));

    const fullAttribution = formatReviewerAttribution(b, staffDirectory);
    const compactAttribution = formatReviewerCompact(b, staffDirectory);
    if (compactAttribution || b.mail_status === 'ENVIADO') {
      const auditGroup = document.createElement('span');
      auditGroup.className = 'admin-audit-group';
      if (compactAttribution) {
        const reviewerLine = document.createElement('span');
        reviewerLine.className = 'admin-reviewer-line';
        reviewerLine.textContent = compactAttribution;
        if (fullAttribution) {
          reviewerLine.title = fullAttribution;
          reviewerLine.setAttribute('aria-label', fullAttribution);
        }
        auditGroup.appendChild(reviewerLine);
      }
      if (b.mail_status === 'ENVIADO') {
        const mailOk = document.createElement('span');
        mailOk.className = 'admin-mail-sent';
        mailOk.setAttribute('role', 'img');
        mailOk.setAttribute('aria-label', 'Correo de aviso enviado');
        mailOk.title = 'Correo de aviso enviado';
        mailOk.appendChild(createMailSentIcon());
        auditGroup.appendChild(mailOk);
      }
      metaLine.appendChild(auditGroup);
    }

    body.appendChild(metaLine);

    if (b.review_note) {
      const note = document.createElement('div');
      note.className = 'admin-staff-note';
      const iconWrap = document.createElement('span');
      iconWrap.className = 'admin-staff-note-icon';
      iconWrap.appendChild(createNoteIcon());
      const noteText = document.createElement('p');
      noteText.className = 'admin-staff-note-text';
      const noteLabel = document.createElement('strong');
      noteLabel.className = 'admin-staff-note-label';
      noteLabel.textContent = 'Nota: ';
      noteText.append(noteLabel, document.createTextNode(b.review_note));
      note.append(iconWrap, noteText);
      body.appendChild(note);
    }
    if (b.mail_error) {
      const err = document.createElement('div');
      err.className = 'mail-error';
      err.textContent = `Detalle del correo: ${b.mail_error}`;
      body.appendChild(err);
    }

    const actions = document.createElement('div');
    actions.className = 'admin-row-actions admin-actions';
    const upcoming = isBookingUpcoming(b);
    if (upcoming && (!nextHistoryBooking ||
        b.booking_date + b.start_time < nextHistoryBooking.booking_date + nextHistoryBooking.start_time)) {
      nextHistoryBooking = b;
    }

    if (
      !inFlightMailIds.has(b.id) &&
      b.mail_status !== 'ENVIADO' &&
      b.mail_status !== 'NO_APLICA' &&
      isValidUgrEmail(b.requester_email)
    ) {
      const resendBtn = document.createElement('button');
      resendBtn.type = 'button';
      resendBtn.textContent = 'Reenviar correo';
      resendBtn.addEventListener('click', () => {
        scheduleStandardMailNotification(b, {
          decision: b.status,
          title: formatBookingToastTitle('Reenvío de correo', b),
        });
      });
      actions.appendChild(resendBtn);
    }

    const editable = isBookingNotEnded(b);
    if (b.status === 'APROBADA' && editable) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.textContent = 'Editar';
      editBtn.addEventListener('click', () => {
        openManageBookingDialog(b);
      });
      actions.appendChild(editBtn);
    }

    if (isReopenableBookingStatus(b.status) && (editable || b.status === 'CADUCADA')) {
      const mismatch = detectSpaceMismatch(getBookingRoomKey(b), b.purpose || '');
      const reopenBtn = document.createElement('button');
      reopenBtn.type = 'button';
      reopenBtn.textContent = 'Reabrir y editar';
      reopenBtn.addEventListener('click', () => {
        openManageBookingDialog(b, { suggestedRoom: mismatch?.suggestedRoom || '' });
      });
      actions.appendChild(reopenBtn);
    }

    if (b.status === 'APROBADA' && upcoming) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'danger';
      cancelBtn.textContent = 'Cancelar reserva';
      cancelBtn.addEventListener('click', async () => {
        if (cancellationExpired(b) || inFlightBookings.has(b.id)) return;
        const reason = await openCancelDialog(b);
        if (reason === null || cancellationExpired(b)) return;
        inFlightBookings.add(b.id);
        cancelBtn.disabled = true;
        cancelBtn.setAttribute('aria-busy', 'true');
        cancelBtn.textContent = 'Cancelando…';
        try {
          const { error } = await supabase.rpc('resolve_booking', {
            p_booking_id: b.id,
            p_decision: 'CANCELADA',
            p_note: reason,
          });
          if (error) throw new Error(error.message);

          inFlightBookings.delete(b.id);
          const canMail = isValidUgrEmail(b.requester_email);
          const cancelledBooking = {
            ...b,
            status: 'CANCELADA',
            review_note: reason,
            reviewed_by: currentUserEmail,
            reviewed_at: new Date().toISOString(),
            mail_status: canMail ? 'EN_COLA' : 'NO_APLICA',
            mail_error: '',
          };
          upsertHistoryBooking(cancelledBooking);
          updateKpis({ animate: true });

          const currentStatusFilter = $('statusFilter')?.value || 'ALL';
          if (currentStatusFilter === 'APROBADA') {
            await animateRowExit(row, 'rejected');
            renderHistory();
          } else {
            renderHistory();
            flashRowHighlight($('historyList'), `[data-booking-id="${b.id}"]`);
          }

          scheduleStandardMailNotification(cancelledBooking, {
            decision: 'CANCELADA',
            title: formatBookingToastTitle('Cancelada', cancelledBooking),
          });
        } catch (err) {
          inFlightBookings.delete(b.id);
          showToast('No se pudo cancelar la reserva', {
            detail: `${err.message} Actualiza los datos e inténtalo de nuevo.`,
            kind: 'error',
            duration: 0,
          });
          cancelBtn.disabled = false;
          cancelBtn.removeAttribute('aria-busy');
          cancelBtn.textContent = 'Cancelar reserva';
          shakeRowError(row);
        }
      });
      actions.appendChild(cancelBtn);
    }

    row.append(when, body, status);
    if (actions.children.length) row.appendChild(actions);
    box.appendChild(row);
  }
  checkHistoryTime();
}

function getBlockTargetText(block) {
  const count = block.seat_ids?.length ?? 0;
  if (count) {
    const baseRoom =
      block.target === 'CUANTITATIVO' || /^Q(0[1-9]|10)$/.test(block.seat_ids?.[0] || '')
        ? RESOURCE_LABELS.CUANTITATIVO
        : RESOURCE_LABELS.CUALITATIVO2;
    return `${baseRoom} (${count} ${count === 1 ? 'plaza' : 'plazas'})`;
  }
  return TARGET_LABELS[block.target] || block.target;
}

async function renderBlocks() {
  const box = $('blocksList');
  const today = formatMadridToday();
  const { data, error } = await supabase
    .from('blocks')
    .select('*')
    .gte('block_date', today)
    .order('block_date', { ascending: true })
    .order('start_time', { ascending: true });

  box.replaceChildren();
  if (error) {
    renderEmpty(
      box,
      'Error cargando bloqueos',
      `${error.message} Pulsa «Actualizar» para reintentarlo.`
    );
    return;
  }

  const activeBlocks = (data || []).filter((bl) => isBlockActive(bl));
  activeBlocksCount = activeBlocks.length;
  updateKpis();
  $('blocksListSummary').textContent =
    activeBlocksCount === 0
      ? 'Sin bloqueos activos'
      : `${activeBlocksCount} ${activeBlocksCount === 1 ? 'bloqueo activo' : 'bloqueos activos'}`;

  if (!activeBlocks.length) {
    renderEmpty(
      box,
      'No hay bloqueos programados',
      'Usa el formulario superior para bloquear una sala o varias plazas.'
    );
    return;
  }

  const seriesCounts = new Map();
  for (const bl of activeBlocks) {
    if (bl.series_id) {
      seriesCounts.set(bl.series_id, (seriesCounts.get(bl.series_id) || 0) + 1);
    }
  }

  for (const bl of activeBlocks) {
    const row = document.createElement('div');
    row.className = 'block-row';
    row.dataset.blockId = bl.id;
    row.dataset.blockDate = bl.block_date;
    const copy = document.createElement('div');
    copy.className = 'block-row-copy';

    const head = document.createElement('div');
    head.className = 'block-row-head';
    const title = document.createElement('strong');
    title.textContent = getBlockTargetText(bl);
    const schedule = document.createElement('span');
    schedule.className = 'admin-row-schedule';
    schedule.textContent = `${formatDateShortEs(bl.block_date)}, ${shortTime(bl.start_time)}–${shortTime(bl.end_time)}`;
    head.append(title, schedule);
    const seriesTotal = bl.series_id ? seriesCounts.get(bl.series_id) || 0 : 0;
    if (seriesTotal > 1) {
      const seriesTag = document.createElement('span');
      seriesTag.className = 'block-series-tag';
      seriesTag.textContent = `Serie (${seriesTotal})`;
      head.appendChild(seriesTag);
    }

    const sub = document.createElement('span');
    sub.className = 'muted';
    sub.textContent = bl.reason || 'Sin motivo especificado';
    copy.append(head, sub);

    const rowActions = document.createElement('div');
    rowActions.className = 'block-row-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.textContent = 'Editar';
    editBtn.addEventListener('click', () => {
      const seriesItems =
        bl.series_id && seriesTotal > 1
          ? activeBlocks.filter((item) => item.series_id === bl.series_id && item.block_date >= bl.block_date)
          : [];
      const seriesLastDate = seriesItems.length ? seriesItems[seriesItems.length - 1].block_date : '';
      openEditBlockDialog(bl, {
        seriesTotal,
        remainingInSeries: seriesItems.length,
        seriesLastDate,
      });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'danger';
    delBtn.textContent = 'Eliminar';
    delBtn.addEventListener('click', async () => {
      const remainingInSeries =
        bl.series_id && seriesTotal > 1
          ? activeBlocks.filter((item) => item.series_id === bl.series_id && item.block_date >= bl.block_date).length
          : 0;
      const isMultiSeries = remainingInSeries > 1;
      const choice = await openConfirmDeleteDialog({
        title: isMultiSeries ? 'Eliminar bloqueo recurrente' : 'Eliminar bloqueo de horario',
        entries: [
          ['Espacio', getBlockTargetText(bl)],
          ['Fecha y horario', `${formatDateShortEs(bl.block_date)}, ${shortTime(bl.start_time)}–${shortTime(bl.end_time)}`],
          ['Motivo', bl.reason || 'Sin motivo especificado'],
        ],
        body: isMultiSeries
          ? 'Puedes eliminar solo esta fecha o retirar también las repeticiones siguientes de esta serie.'
          : 'El horario volverá a quedar disponible para reservas.',
        keepLabel: 'Mantener bloqueo',
        confirmLabel: isMultiSeries ? 'Solo este día' : 'Eliminar bloqueo',
        seriesLabel: isMultiSeries
          ? remainingInSeries === seriesTotal
            ? `Toda la serie (${seriesTotal})`
            : `Este y siguientes (${remainingInSeries})`
          : '',
      });
      if (!choice) return;
      delBtn.disabled = true;
      delBtn.setAttribute('aria-busy', 'true');
      delBtn.textContent = 'Eliminando…';
      const { error: delErr } =
        choice === 'series'
          ? await supabase
              .from('blocks')
              .delete()
              .eq('series_id', bl.series_id)
              .gte('block_date', bl.block_date)
          : await supabase.from('blocks').delete().eq('id', bl.id);
      if (delErr) {
        showToast('No se pudo eliminar el bloqueo', {
          detail: `${delErr.message} Actualiza e inténtalo de nuevo.`,
          kind: 'error',
          duration: 0,
        });
        delBtn.disabled = false;
        delBtn.removeAttribute('aria-busy');
        delBtn.textContent = 'Eliminar';
        shakeRowError(row);
        return;
      }
      await animateRowExit(row, 'deleted');
      if (choice === 'series' || seriesTotal > 1) {
        await renderBlocks();
      } else {
        activeBlocksCount = Math.max(0, activeBlocksCount - 1);
        updateKpis({ animate: true });
        $('blocksListSummary').textContent =
          activeBlocksCount === 0
            ? 'Sin bloqueos activos'
            : `${activeBlocksCount} ${activeBlocksCount === 1 ? 'bloqueo activo' : 'bloqueos activos'}`;
        if (activeBlocksCount === 0) {
          renderEmpty(
            box,
            'No hay bloqueos programados',
            'Usa el formulario superior para bloquear una sala o varias plazas.'
          );
        }
      }
      showToast(
        choice === 'series'
          ? `Eliminados ${remainingInSeries} bloqueos de la serie`
          : 'Bloqueo eliminado',
        { kind: 'ok' }
      );
    });

    rowActions.append(editBtn, delBtn);
    row.append(copy, rowActions);
    box.appendChild(row);
  }
}

async function renderHolidays() {
  const box = $('holidaysList');
  if (!box) return;
  const today = formatMadridToday();
  const { data, error } = await supabase
    .from('holidays')
    .select('*')
    .gte('holiday_date', today)
    .order('holiday_date', { ascending: true })
    .limit(60);

  box.replaceChildren();
  if (error) {
    renderEmpty(
      box,
      'No se pudieron cargar los festivos',
      `${error.message} Pulsa «Actualizar» para reintentarlo.`
    );
    return;
  }

  activeHolidaysMap = {};
  for (const h of data || []) {
    if (h.active !== false && h.holiday_date) {
      activeHolidaysMap[h.holiday_date] = h.name || 'Festivo';
    }
  }
  updateBlockRepeatUi();

  const count = (data || []).length;
  $('holidaysListSummary').textContent =
    count === 0 ? 'Sin festivos próximos' : `${count} ${count === 1 ? 'festivo próximo' : 'festivos próximos'}`;

  if (!count) {
    renderEmpty(
      box,
      'No hay festivos próximos registrados',
      'Pulsa «Sincronizar festivos» para cargar el calendario oficial de España, Andalucía y Granada.'
    );
    return;
  }

  for (const h of data) {
    const row = document.createElement('div');
    row.className = 'block-row';

    const copy = document.createElement('div');
    copy.className = 'block-row-copy';

    const head = document.createElement('div');
    head.className = 'block-row-head';
    const title = document.createElement('strong');
    title.textContent = h.name;
    const dateEl = document.createElement('span');
    dateEl.className = 'admin-row-schedule';
    dateEl.textContent = formatDateShortEs(h.holiday_date);
    head.append(title, dateEl);

    const meta = document.createElement('div');
    meta.className = 'admin-badges';
    const scopeTag = document.createElement('span');
    scopeTag.className = 'admin-scope-tag';
    scopeTag.textContent = HOLIDAY_SCOPE_LABELS[h.scope] || h.scope;

    const stateTag = document.createElement('span');
    stateTag.className = 'status-tag';
    stateTag.dataset.state = h.active ? 'BLOQUEADO' : 'APROBADA';
    stateTag.textContent = h.active ? 'Cerrado para reservas' : 'Abierto excepcionalmente';
    meta.append(scopeTag, stateTag);

    copy.append(head, meta);

    const actions = document.createElement('div');
    actions.className = 'admin-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.textContent = h.active ? 'Abrir este día' : 'Volver a cerrar';
    toggleBtn.addEventListener('click', async () => {
      toggleBtn.disabled = true;
      const { error: updErr } = await supabase
        .from('holidays')
        .update({ active: !h.active, updated_at: new Date().toISOString() })
        .eq('holiday_date', h.holiday_date);
      if (updErr) {
        toggleBtn.disabled = false;
        showToast('No se pudo actualizar el festivo', {
          detail: updErr.message,
          kind: 'error',
          duration: 0,
        });
        return;
      }
      await renderHolidays();
      showToast(
        h.active
          ? `Día ${formatDateShortEs(h.holiday_date)} abierto excepcionalmente`
          : `Festivo ${formatDateShortEs(h.holiday_date)} activado de nuevo`,
        { kind: 'ok' }
      );
    });
    actions.appendChild(toggleBtn);

    if (h.source === 'MANUAL') {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'danger';
      delBtn.textContent = 'Eliminar';
      delBtn.addEventListener('click', async () => {
        const confirmed = await openConfirmDeleteDialog({
          title: 'Eliminar festivo manual',
          entries: [
            ['Festivo', h.name],
            ['Fecha', formatDateShortEs(h.holiday_date)],
            ['Ámbito', HOLIDAY_SCOPE_LABELS[h.scope] || h.scope],
          ],
          body: 'Si es día laborable, volverá a quedar abierto para solicitudes de reserva.',
          keepLabel: 'Mantener festivo',
          confirmLabel: 'Eliminar festivo',
        });
        if (!confirmed) return;
        delBtn.disabled = true;
        const { error: delErr } = await supabase
          .from('holidays')
          .delete()
          .eq('holiday_date', h.holiday_date);
        if (delErr) {
          delBtn.disabled = false;
          showToast('No se pudo eliminar el festivo', {
            detail: delErr.message,
            kind: 'error',
            duration: 0,
          });
          return;
        }
        await animateRowExit(row, 'deleted');
        await renderHolidays();
        showToast('Festivo eliminado', { kind: 'ok' });
      });
      actions.appendChild(delBtn);
    }

    row.append(copy, actions);
    box.appendChild(row);
  }
}

async function refreshData(statusMessage = '', statusKind = 'ok') {
  const [pendingRes, historyRes, staffRes, avatarsRes] = await Promise.all([
    supabase
      .from('bookings')
      .select('*')
      .eq('status', 'PENDIENTE')
      .order('booking_date', { ascending: true })
      .order('start_time', { ascending: true }),
    supabase
      .from('bookings')
      .select('*')
      .neq('status', 'PENDIENTE')
      .order('created_at', { ascending: false })
      .limit(300),
    supabase.from('staff_users').select('email, display_name'),
    supabase.rpc('get_requester_avatars'),
  ]);

  if (pendingRes.error || historyRes.error) {
    const err = pendingRes.error || historyRes.error;
    setStatus(`No se pudieron cargar las solicitudes (${err.message}). Comprueba tu conexión y pulsa «Actualizar».`, 'error');
    return;
  }

  if (!staffRes.error && Array.isArray(staffRes.data)) {
    staffDirectory = Object.fromEntries(
      staffRes.data
        .filter((s) => s?.email)
        .map((s) => [s.email.toLowerCase(), s.display_name || s.email])
    );
  }

  if (!avatarsRes.error && Array.isArray(avatarsRes.data)) {
    requesterAvatars = Object.fromEntries(
      avatarsRes.data
        .filter((row) => row?.email && row?.avatar_url)
        .map((row) => [row.email.toLowerCase(), sanitizeGoogleAvatarUrl(row.avatar_url)])
        .filter(([, url]) => Boolean(url))
    );
  }

  pendingBookings = pendingRes.data || [];
  historyBookings = historyRes.data || [];
  updateKpis();
  renderPending();
  renderHistory();
  await Promise.all([renderBlocks(), renderHolidays()]);

  const stamp = $('lastUpdatedLabel');
  if (stamp) {
    stamp.textContent = `Actualizado a las ${madridClock.format(new Date())}`;
    stamp.hidden = activeTab === 'system';
  }
  if (statusMessage) setStatus(statusMessage, statusKind);
}

async function checkSession() {
  if (!configured) {
    $('demoBanner').hidden = false;
    $('unconfiguredState').hidden = false;
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = true;
    $('adminPanel').hidden = true;
    return;
  }

  $('unconfiguredState').hidden = true;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.email) {
    systemStatus.reset();
    requesterAvatars = {};
    currentUserEmail = '';
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = false;
    $('adminPanel').hidden = true;
    return;
  }

  const sessionEmail = session.user.email.trim().toLowerCase();
  if (currentUserEmail !== sessionEmail) systemStatus.reset();
  currentUserEmail = sessionEmail;
  if (!isValidGoUgrEmail(currentUserEmail)) {
    await supabase.auth.signOut();
    currentUserEmail = '';
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = false;
    $('adminPanel').hidden = true;
    setStatus(
      'El acceso está restringido a cuentas institucionales de Google (@go.ugr.es) autorizadas como personal. Selecciona tu cuenta @go.ugr.es.',
      'error'
    );
    return;
  }

  const { data: staffRow, error } = await supabase
    .from('staff_users')
    .select('email, display_name')
    .eq('email', currentUserEmail)
    .maybeSingle();

  if (error || !staffRow) {
    systemStatus.reset();
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = false;
    $('adminPanel').hidden = true;
    setStatus(
      `La cuenta ${currentUserEmail} no está autorizada como personal de revisión. Si quieres reservar un laboratorio, vuelve al portal de reservas, o inicia sesión con una cuenta de personal.`,
      'error'
    );
    return;
  }

  $('loginSection').hidden = true;
  $('adminPanel').hidden = false;
  $('topbarStaffActions').hidden = false;
  const displayName = staffRow.display_name || getGoogleIdentityDisplayName(session.user) || currentUserEmail;
  $('staffName').textContent = displayName;
  $('staffAccount').textContent = currentUserEmail;
  if ($('staffMenuName')) $('staffMenuName').textContent = displayName;
  if ($('staffMenuAccount')) $('staffMenuAccount').textContent = currentUserEmail;
  renderUserAvatar($('staffAvatarSlot'), $('staffAvatarFallback'), {
    avatarUrl: getSafeGoogleAvatarUrl(session.user),
    name: displayName,
    email: currentUserEmail,
  });
  $('blockDate').value = formatMadridToday();
  blockDatePicker.sync();
  syncRepeatWeekdayWithStartDate({ force: true });
  updateBlockRepeatUi();
  if ($('holidayDate')) {
    $('holidayDate').value = formatMadridToday();
    holidayDatePicker.sync();
  }
  selectTab(activeTab);
  await refreshData();
}

$('googleStaffLoginBtn').addEventListener('click', async () => {
  if (!configured) return;
  const btn = $('googleStaffLoginBtn');
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  setStatus('Redirigiendo a Google (@go.ugr.es)…', 'info');
  if (useDirectGoogle) {
    try {
      await startGoogleSignIn({
        clientId: CONFIG.GOOGLE_CLIENT_ID,
        hostedDomain: CONFIG.GOOGLE_HOSTED_DOMAIN || 'go.ugr.es',
      });
    } catch (err) {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      setStatus(`No se pudo iniciar sesión con Google (${err?.message || err}). Reinténtalo o comprueba tu conexión.`, 'error');
    }
    return;
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + window.location.pathname,
      queryParams: {
        hd: 'go.ugr.es',
        prompt: 'select_account',
      },
    },
  });
  if (error) {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    setStatus(`No se pudo iniciar sesión con Google (${error.message}). Reinténtalo o comprueba tu conexión.`, 'error');
  }
});

function syncTimePresetButtons() {
  const start = $('blockStart').value;
  const end = $('blockEnd').value;
  for (const btn of document.querySelectorAll('[data-preset-start]')) {
    const active = btn.dataset.presetStart === start && btn.dataset.presetEnd === end;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function validateBlockTimes() {
  const start = $('blockStart').value;
  const endInput = $('blockEnd');
  if (start && endInput.value && endInput.value <= start) {
    endInput.setCustomValidity('La hora de fin debe ser posterior a la hora de inicio.');
  } else {
    endInput.setCustomValidity('');
  }
  syncTimePresetButtons();
}

$('blockStart').addEventListener('change', validateBlockTimes);
$('blockEnd').addEventListener('change', validateBlockTimes);
$('blockEnd').addEventListener('input', () => {
  $('blockEnd').setCustomValidity('');
  syncTimePresetButtons();
});

for (const btn of document.querySelectorAll('[data-preset-start]')) {
  btn.addEventListener('click', () => {
    $('blockStart').value = btn.dataset.presetStart;
    $('blockEnd').value = btn.dataset.presetEnd;
    validateBlockTimes();
  });
}

function updateBlockSeatsField() {
  const partialCapacity = isPooledRoom($('blockTarget').value);
  $('blockSeatsField').hidden = !partialCapacity;
  $('blockSeats').disabled = !partialCapacity;
}

$('blockTarget').addEventListener('change', updateBlockSeatsField);
updateBlockSeatsField();

let userCustomizedRepeatWeekdays = false;

function getSelectedRepeatWeekdays() {
  return [...document.querySelectorAll('#blockWeekdaysGroup .weekday-pill[aria-pressed="true"]')]
    .map((btn) => Number(btn.dataset.weekday))
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 5);
}

function setSelectedRepeatWeekdays(days) {
  const set = new Set(days);
  for (const btn of document.querySelectorAll('#blockWeekdaysGroup .weekday-pill')) {
    btn.setAttribute('aria-pressed', set.has(Number(btn.dataset.weekday)) ? 'true' : 'false');
  }
}

function syncRepeatWeekdayWithStartDate({ force = false } = {}) {
  if (!force && userCustomizedRepeatWeekdays) return;
  const startDate = $('blockDate')?.value || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return;
  const isoDay = parseUtcDate(startDate).getUTCDay() || 7;
  setSelectedRepeatWeekdays(isoDay >= 1 && isoDay <= 5 ? [isoDay] : [1]);
}

function computeCurrentBlockRecurrence() {
  const startDate = $('blockDate')?.value || '';
  const frequency = $('blockRepeat')?.value || 'none';
  const untilDate = $('blockRepeatUntil')?.value || '';
  const weekdays = getSelectedRepeatWeekdays();
  return expandBlockRecurrence({
    startDate,
    frequency,
    untilDate,
    weekdays,
    holidays: activeHolidaysMap,
    maxOccurrences: MAX_RECURRING_BLOCK_DATES,
  });
}

function updateBlockRepeatUi({ autoFillUntil = false } = {}) {
  const repeatSelect = $('blockRepeat');
  const optionsBox = $('blockRepeatOptions');
  const untilInput = $('blockRepeatUntil');
  const weekdaysField = $('blockWeekdaysField');
  const summaryEl = $('blockRepeatSummary');
  const submitBtn = $('addBlockBtn');
  if (!repeatSelect || !optionsBox || !untilInput || !summaryEl || !submitBtn) return;

  const frequency = repeatSelect.value || 'none';
  const isRepeating = frequency !== 'none';
  const startDate = $('blockDate')?.value || '';

  optionsBox.hidden = !isRepeating;
  untilInput.disabled = !isRepeating;
  untilInput.required = isRepeating;
  if (weekdaysField) weekdaysField.hidden = frequency !== 'weekly';

  if (!isRepeating) {
    untilInput.setCustomValidity('');
    summaryEl.textContent = '';
    delete summaryEl.dataset.empty;
    if (!submitBtn.disabled) submitBtn.textContent = 'Guardar bloqueo';
    return;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    untilInput.min = startDate;
    if (autoFillUntil || !untilInput.value || untilInput.value < startDate) {
      untilInput.value = addDays(startDate, frequency === 'weekdays' ? 4 : 28);
      blockRepeatUntilPicker?.sync();
    }
  }

  if (frequency === 'weekly' && getSelectedRepeatWeekdays().length === 0) {
    syncRepeatWeekdayWithStartDate({ force: true });
  }

  const untilDate = untilInput.value;
  if (!untilDate || (startDate && untilDate < startDate)) {
    untilInput.setCustomValidity('La fecha final debe ser igual o posterior a la fecha de inicio.');
    summaryEl.textContent = 'La fecha final debe ser igual o posterior a la fecha de inicio.';
    summaryEl.dataset.empty = 'true';
    if (!submitBtn.disabled) submitBtn.textContent = 'Guardar bloqueo';
    return;
  }

  const plan = computeCurrentBlockRecurrence();
  if (!plan.dates.length) {
    untilInput.setCustomValidity('No hay días laborables disponibles en ese rango.');
    summaryEl.textContent = plan.skippedHolidays.length
      ? 'No hay días laborables disponibles en ese rango (todas las fechas coinciden con festivos).'
      : 'No hay días laborables disponibles en ese rango.';
    summaryEl.dataset.empty = 'true';
    if (!submitBtn.disabled) submitBtn.textContent = 'Guardar bloqueo';
    return;
  }

  untilInput.setCustomValidity('');
  delete summaryEl.dataset.empty;
  const count = plan.dates.length;
  const firstStr = formatDateShortEs(plan.dates[0]);
  const lastStr = formatDateShortEs(plan.dates[count - 1]);
  const skipped = plan.skippedHolidays.length;
  const skippedNote = skipped
    ? `, ${skipped} ${skipped === 1 ? 'festivo omitido' : 'festivos omitidos'}`
    : '';
  const rangeNote = count === 1 ? firstStr : `${firstStr} al ${lastStr}`;
  summaryEl.textContent = plan.truncated
    ? `Máximo ${MAX_RECURRING_BLOCK_DATES} bloqueos por serie: se crearán los primeros ${count} (${rangeNote}${skippedNote}).`
    : `Se crearán ${count} ${count === 1 ? 'bloqueo' : 'bloqueos'} (${rangeNote}${skippedNote}).`;
  if (!submitBtn.disabled) {
    submitBtn.textContent = count > 1 ? `Guardar ${count} bloqueos` : 'Guardar bloqueo';
  }
}

$('blockRepeat')?.addEventListener('change', () => {
  if ($('blockRepeat').value === 'weekly') {
    userCustomizedRepeatWeekdays = false;
    syncRepeatWeekdayWithStartDate({ force: true });
  }
  updateBlockRepeatUi({ autoFillUntil: true });
});

$('blockDate')?.addEventListener('change', () => {
  syncRepeatWeekdayWithStartDate();
  updateBlockRepeatUi();
});

$('blockRepeatUntil')?.addEventListener('change', () => {
  updateBlockRepeatUi();
});

for (const pill of document.querySelectorAll('#blockWeekdaysGroup .weekday-pill')) {
  pill.addEventListener('click', () => {
    const isPressed = pill.getAttribute('aria-pressed') === 'true';
    const activeCount = getSelectedRepeatWeekdays().length;
    if (isPressed && activeCount <= 1) return;
    userCustomizedRepeatWeekdays = true;
    pill.setAttribute('aria-pressed', isPressed ? 'false' : 'true');
    updateBlockRepeatUi();
  });
}

$('blockForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  validateBlockTimes();
  updateBlockRepeatUi();
  const form = e.currentTarget;
  if (!form.checkValidity()) {
    const firstInvalid = form.querySelector(':invalid');
    if (firstInvalid) {
      firstInvalid.dispatchEvent(new Event('invalid', { cancelable: true }));
      firstInvalid.focus();
    }
    return;
  }

  const btn = $('addBlockBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = 'Guardando…';
  const payload = {
    target: $('blockTarget').value,
    block_date: $('blockDate').value,
    start_time: $('blockStart').value,
    end_time: $('blockEnd').value,
    reason: $('blockReason').value.trim(),
    created_by: currentUserEmail,
  };
  const seatCount = Number($('blockSeats').value);
  const frequency = $('blockRepeat')?.value || 'none';
  let error = null;
  let createdCount = 1;
  let skippedHolidaysCount = 0;

  if (frequency !== 'none') {
    const plan = computeCurrentBlockRecurrence();
    const res = await supabase.rpc('create_recurring_blocks', {
      p_target: payload.target,
      p_seat_count: isPooledRoom(payload.target) ? seatCount : 10,
      p_dates: plan.dates,
      p_start: payload.start_time,
      p_end: payload.end_time,
      p_reason: payload.reason,
    });
    error = res.error;
    if (!error && res.data) {
      createdCount = Number(res.data.created_count) || plan.dates.length;
      const serverSkipped = Array.isArray(res.data.skipped_holidays) ? res.data.skipped_holidays.length : 0;
      skippedHolidaysCount = plan.skippedHolidays.length + serverSkipped;
    }
  } else {
    const res =
      isPooledRoom(payload.target) && seatCount < 10
        ? await supabase.rpc('create_room_seat_block', {
            p_room: payload.target,
            p_count: seatCount,
            p_date: payload.block_date,
            p_start: payload.start_time,
            p_end: payload.end_time,
            p_reason: payload.reason,
          })
        : await supabase.from('blocks').insert(payload);
    error = res.error;
  }

  btn.disabled = false;
  btn.removeAttribute('aria-busy');
  if (error) {
    updateBlockRepeatUi();
    showToast('No se pudo crear el bloqueo', {
      detail: `${error.message} Revisa el horario e inténtalo de nuevo.`,
      kind: 'error',
      duration: 0,
    });
    return;
  }
  $('blockReason').value = '';
  if ($('blockRepeat')) $('blockRepeat').value = 'none';
  userCustomizedRepeatWeekdays = false;
  updateBlockRepeatUi();
  await renderBlocks();
  flashRowHighlight($('blocksList'), `[data-block-date="${payload.block_date}"]`);
  if (frequency !== 'none' && createdCount > 1) {
    const skipNote = skippedHolidaysCount
      ? `${skippedHolidaysCount} ${skippedHolidaysCount === 1 ? 'festivo omitido' : 'festivos omitidos'}.`
      : '';
    showToast(`${createdCount} bloqueos guardados`, { detail: skipNote, kind: 'ok' });
  } else {
    showToast('Bloqueo guardado', {
      detail: `${formatDateShortEs(payload.block_date)}, ${shortTime(payload.start_time)}–${shortTime(payload.end_time)}.`,
      kind: 'ok',
    });
  }
});

const staffAccountMenu = $('staffAccountMenu');
if (staffAccountMenu) {
  document.addEventListener('click', (event) => {
    if (staffAccountMenu.open && !staffAccountMenu.contains(event.target)) {
      staffAccountMenu.open = false;
    }
  });
  staffAccountMenu.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !staffAccountMenu.contains(event.relatedTarget)) {
      staffAccountMenu.open = false;
    }
  });
  staffAccountMenu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !staffAccountMenu.open) return;
    staffAccountMenu.open = false;
    staffAccountMenu.querySelector('summary')?.focus();
  });
}

$('logoutBtn').addEventListener('click', async () => {
  if (staffAccountMenu) staffAccountMenu.open = false;
  await supabase.auth.signOut();
  systemStatus.reset();
  toasts.clearAll();
  requesterAvatars = {};
  currentUserEmail = '';
  $('topbarStaffActions').hidden = true;
  $('adminPanel').hidden = true;
  $('loginSection').hidden = false;
  setStatus('Sesión cerrada.', 'info');
});

$('closeCancelDialogBtn')?.addEventListener('click', () => $('cancelDialog').close());
$('closeDeleteDialogBtn')?.addEventListener('click', () => $('deleteBlockDialog').close());
$('closeEditBlockBtn')?.addEventListener('click', () => $('editBlockDialog').close());
$('cancelEditBlockBtn')?.addEventListener('click', () => $('editBlockDialog').close());

let editingBlockState = null;
let userCustomizedEditWeekdays = false;

function getSelectedEditWeekdays() {
  return [...document.querySelectorAll('#editBlockWeekdaysGroup .weekday-pill[aria-pressed="true"]')]
    .map((btn) => Number(btn.dataset.editWeekday))
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 5);
}

function setSelectedEditWeekdays(days) {
  const set = new Set(days);
  for (const btn of document.querySelectorAll('#editBlockWeekdaysGroup .weekday-pill')) {
    btn.setAttribute('aria-pressed', set.has(Number(btn.dataset.editWeekday)) ? 'true' : 'false');
  }
}

function syncEditWeekdayWithDate({ force = false } = {}) {
  if (!force && userCustomizedEditWeekdays) return;
  const startDate = $('editBlockDate')?.value || editingBlockState?.block?.block_date || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return;
  const isoDay = parseUtcDate(startDate).getUTCDay() || 7;
  setSelectedEditWeekdays(isoDay >= 1 && isoDay <= 5 ? [isoDay] : [1]);
}

function computeEditBlockRecurrence() {
  const isFollowing = Boolean($('editBlockScopeFollowing')?.checked) && Boolean(editingBlockState?.isMultiSeries);
  const startDate = isFollowing
    ? editingBlockState?.block?.block_date || ''
    : $('editBlockDate')?.value || editingBlockState?.block?.block_date || '';
  const frequency = $('editBlockRepeat')?.value || 'none';
  const untilDate = $('editBlockRepeatUntil')?.value || '';
  const weekdays = getSelectedEditWeekdays();
  return expandBlockRecurrence({
    startDate,
    frequency,
    untilDate,
    weekdays,
    holidays: activeHolidaysMap,
    maxOccurrences: MAX_RECURRING_BLOCK_DATES,
  });
}

function resolveBlockRoomAndSeats(bl) {
  const target = String(bl?.target || '').toUpperCase();
  if (/^C(0[1-9]|10)$/.test(target)) {
    return { room: 'CUALITATIVO2', seats: 1 };
  }
  if (/^Q(0[1-9]|10)$/.test(target)) {
    return { room: 'CUANTITATIVO', seats: 1 };
  }
  const seatCount = Array.isArray(bl?.seat_ids) && bl.seat_ids.length ? bl.seat_ids.length : 10;
  return { room: target || 'RADIO', seats: isPooledRoom(target) ? seatCount : 10 };
}

function validateEditBlockTimes() {
  const start = $('editBlockStart')?.value || '';
  const endInput = $('editBlockEnd');
  if (!endInput) return;
  if (start && endInput.value && endInput.value <= start) {
    endInput.setCustomValidity('La hora de fin debe ser posterior a la hora de inicio.');
  } else {
    endInput.setCustomValidity('');
  }
}

function syncEditBlockUi({ autoFillUntil = false, resetRepeat = false } = {}) {
  const target = $('editBlockTarget')?.value || 'RADIO';
  const pooled = isPooledRoom(target);
  const seatsField = $('editBlockSeatsField');
  const seatsSelect = $('editBlockSeats');
  if (seatsField) seatsField.hidden = !pooled;
  if (seatsSelect) seatsSelect.disabled = !pooled;

  const isMultiSeries = Boolean(editingBlockState?.isMultiSeries);
  const isFollowing = Boolean($('editBlockScopeFollowing')?.checked) && isMultiSeries;
  const dateField = $('editBlockDateField');
  const dateInput = $('editBlockDate');
  const dateHint = $('editBlockDateHint');
  if (dateField) dateField.classList.toggle('is-series-locked', isFollowing);
  if (dateInput) {
    dateInput.disabled = isFollowing;
    dateInput.required = !isFollowing;
  }
  if (dateHint) dateHint.hidden = !isFollowing;

  const repeatField = $('editBlockRepeatField');
  const repeatSelect = $('editBlockRepeat');
  const keepOpt = $('editBlockRepeatKeepOpt');
  const noneOpt = repeatSelect?.querySelector('option[value="none"]');
  const repeatOptions = $('editBlockRepeatOptions');
  const untilInput = $('editBlockRepeatUntil');
  const weekdaysField = $('editBlockWeekdaysField');
  const summaryEl = $('editBlockRepeatSummary');
  const noteEl = $('editBlockRepeatNote');
  const saveBtn = $('saveEditBlockBtn');

  // En una serie, el selector de repetición solo se muestra al editar "Toda la serie / Este y siguientes".
  // En un bloqueo puntual (sin serie), siempre se muestra para poder convertirlo en repetitivo.
  const showRepeatField = !isMultiSeries || isFollowing;
  if (repeatField) repeatField.hidden = !showRepeatField;
  if (keepOpt) {
    keepOpt.hidden = !isFollowing;
    keepOpt.disabled = !isFollowing;
    if (isFollowing) {
      keepOpt.textContent = `Mantener fechas actuales (${editingBlockState.remainingInSeries})`;
    }
  }
  if (noneOpt) {
    noneOpt.textContent = isFollowing ? 'No se repite (dejar solo este día)' : 'No se repite';
  }
  if (repeatSelect && (resetRepeat || (!isFollowing && repeatSelect.value === 'keep'))) {
    repeatSelect.value = isFollowing ? 'keep' : 'none';
  }

  const repeatVal = showRepeatField && repeatSelect ? repeatSelect.value : 'none';
  const isExpanding = showRepeatField && ['weekly', 'biweekly', 'weekdays'].includes(repeatVal);
  const isCollapsingSeries = isFollowing && repeatVal === 'none';

  if (repeatOptions) repeatOptions.hidden = !isExpanding;
  if (untilInput) {
    untilInput.disabled = !isExpanding;
    untilInput.required = isExpanding;
  }
  if (weekdaysField) weekdaysField.hidden = repeatVal !== 'weekly';

  if (noteEl) {
    if (isCollapsingSeries && editingBlockState?.block) {
      const removed = Math.max(0, editingBlockState.remainingInSeries - 1);
      noteEl.textContent = `Se mantendrá solo el ${formatDateShortEs(editingBlockState.block.block_date)} y se eliminarán las otras ${removed} ${removed === 1 ? 'fecha siguiente' : 'fechas siguientes'}.`;
      noteEl.hidden = false;
    } else {
      noteEl.textContent = '';
      noteEl.hidden = true;
    }
  }

  if (!isExpanding) {
    if (untilInput) untilInput.setCustomValidity('');
    if (summaryEl) {
      summaryEl.textContent = '';
      delete summaryEl.dataset.empty;
    }
    if (saveBtn && !saveBtn.disabled) {
      if (isCollapsingSeries) {
        saveBtn.textContent = 'Dejar solo este día';
      } else if (isFollowing) {
        saveBtn.textContent = `Guardar en ${editingBlockState.remainingInSeries} fechas`;
      } else {
        saveBtn.textContent = 'Guardar cambios';
      }
    }
    return;
  }

  const startDate = isFollowing
    ? editingBlockState?.block?.block_date || ''
    : dateInput?.value || editingBlockState?.block?.block_date || '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && untilInput) {
    untilInput.min = startDate;
    if (autoFillUntil || !untilInput.value || untilInput.value < startDate) {
      const suggestedEnd =
        isFollowing && editingBlockState?.seriesLastDate && editingBlockState.seriesLastDate >= startDate
          ? editingBlockState.seriesLastDate
          : addDays(startDate, repeatVal === 'weekdays' ? 4 : 28);
      untilInput.value = suggestedEnd;
    }
    editBlockRepeatUntilPicker?.sync();
  }

  if (repeatVal === 'weekly' && getSelectedEditWeekdays().length === 0) {
    syncEditWeekdayWithDate({ force: true });
  }

  const untilDate = untilInput?.value || '';
  if (!untilDate || (startDate && untilDate < startDate)) {
    untilInput?.setCustomValidity('La fecha final debe ser igual o posterior a la fecha de inicio.');
    if (summaryEl) {
      summaryEl.textContent = 'La fecha final debe ser igual o posterior a la fecha de inicio.';
      summaryEl.dataset.empty = 'true';
    }
    if (saveBtn && !saveBtn.disabled) saveBtn.textContent = 'Guardar cambios';
    return;
  }

  const plan = computeEditBlockRecurrence();
  if (!plan.dates.length) {
    untilInput?.setCustomValidity('No hay días laborables disponibles en ese rango.');
    if (summaryEl) {
      summaryEl.textContent = plan.skippedHolidays.length
        ? 'No hay días laborables disponibles en ese rango (todas las fechas coinciden con festivos).'
        : 'No hay días laborables disponibles en ese rango.';
      summaryEl.dataset.empty = 'true';
    }
    if (saveBtn && !saveBtn.disabled) saveBtn.textContent = 'Guardar cambios';
    return;
  }

  untilInput?.setCustomValidity('');
  if (summaryEl) {
    delete summaryEl.dataset.empty;
    const count = plan.dates.length;
    const firstStr = formatDateShortEs(plan.dates[0]);
    const lastStr = formatDateShortEs(plan.dates[count - 1]);
    const skipped = plan.skippedHolidays.length;
    const skippedNote = skipped
      ? `, ${skipped} ${skipped === 1 ? 'festivo omitido' : 'festivos omitidos'}`
      : '';
    const rangeNote = count === 1 ? firstStr : `${firstStr} al ${lastStr}`;
    summaryEl.textContent = plan.truncated
      ? `Máximo ${MAX_RECURRING_BLOCK_DATES} bloqueos por serie: quedarán los primeros ${count} (${rangeNote}${skippedNote}).`
      : `Quedarán ${count} ${count === 1 ? 'bloqueo' : 'bloqueos'} (${rangeNote}${skippedNote}).`;
  }
  if (saveBtn && !saveBtn.disabled) {
    saveBtn.textContent =
      plan.dates.length > 1 ? `Guardar en ${plan.dates.length} fechas` : 'Guardar cambios';
  }
}

function openEditBlockDialog(bl, { seriesTotal = 0, remainingInSeries = 0, seriesLastDate = '' } = {}) {
  const dialog = $('editBlockDialog');
  if (!dialog) return;
  const { room, seats } = resolveBlockRoomAndSeats(bl);
  const isMultiSeries = Boolean(bl.series_id) && remainingInSeries > 1;
  editingBlockState = { block: bl, seriesTotal, remainingInSeries, seriesLastDate, isMultiSeries };
  userCustomizedEditWeekdays = false;

  $('editBlockTitle').textContent = isMultiSeries ? 'Editar bloqueo recurrente' : 'Editar bloqueo';
  $('editBlockTarget').value = room;
  $('editBlockDate').value = bl.block_date;
  editBlockDatePicker.sync();
  $('editBlockStart').value = shortTime(bl.start_time);
  $('editBlockEnd').value = shortTime(bl.end_time);
  $('editBlockSeats').value = String(seats);
  $('editBlockReason').value = bl.reason || '';
  if ($('editBlockRepeatUntil')) {
    $('editBlockRepeatUntil').value = '';
    editBlockRepeatUntilPicker?.sync();
  }

  const errBox = $('editBlockError');
  if (errBox) {
    errBox.hidden = true;
    errBox.textContent = '';
  }

  const scopeField = $('editBlockScopeField');
  if (scopeField) {
    scopeField.hidden = !isMultiSeries;
    $('editBlockScopeSingle').checked = true;
    $('editBlockScopeFollowing').checked = false;
    $('editBlockScopeSingleLabel').textContent = `Solo este día (${formatDateShortEs(bl.block_date)})`;
    $('editBlockScopeFollowingLabel').textContent =
      remainingInSeries === seriesTotal
        ? `Toda la serie (${seriesTotal} fechas)`
        : `Este y siguientes (${remainingInSeries} fechas)`;
  }

  syncEditWeekdayWithDate({ force: true });
  validateEditBlockTimes();
  syncEditBlockUi({ resetRepeat: true });
  dialog.showModal();
  $('editBlockStart').focus();
}

$('editBlockTarget')?.addEventListener('change', () => syncEditBlockUi());
$('editBlockDate')?.addEventListener('change', () => {
  syncEditWeekdayWithDate();
  syncEditBlockUi();
});
$('editBlockScopeSingle')?.addEventListener('change', () => syncEditBlockUi({ resetRepeat: true }));
$('editBlockScopeFollowing')?.addEventListener('change', () => syncEditBlockUi({ resetRepeat: true }));
$('editBlockRepeat')?.addEventListener('change', () => {
  if ($('editBlockRepeat').value === 'weekly') {
    userCustomizedEditWeekdays = false;
    syncEditWeekdayWithDate({ force: true });
  }
  syncEditBlockUi({ autoFillUntil: true });
});
$('editBlockRepeatUntil')?.addEventListener('change', () => syncEditBlockUi());
for (const pill of document.querySelectorAll('#editBlockWeekdaysGroup .weekday-pill')) {
  pill.addEventListener('click', () => {
    const isPressed = pill.getAttribute('aria-pressed') === 'true';
    if (isPressed && getSelectedEditWeekdays().length <= 1) return;
    userCustomizedEditWeekdays = true;
    pill.setAttribute('aria-pressed', isPressed ? 'false' : 'true');
    syncEditBlockUi();
  });
}
$('editBlockStart')?.addEventListener('change', validateEditBlockTimes);
$('editBlockEnd')?.addEventListener('change', validateEditBlockTimes);
$('editBlockEnd')?.addEventListener('input', () => $('editBlockEnd').setCustomValidity(''));

$('editBlockForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editingBlockState?.block) return;
  validateEditBlockTimes();
  syncEditBlockUi();
  const form = e.currentTarget;
  const errBox = $('editBlockError');
  if (errBox) errBox.hidden = true;

  if (!form.checkValidity()) {
    const firstInvalid = form.querySelector(':invalid');
    if (firstInvalid) {
      firstInvalid.dispatchEvent(new Event('invalid', { cancelable: true }));
      firstInvalid.focus();
    }
    return;
  }

  const saveBtn = $('saveEditBlockBtn');
  const cancelBtn = $('cancelEditBlockBtn');
  if (saveBtn.disabled) return;
  saveBtn.disabled = true;
  cancelBtn.disabled = true;
  saveBtn.setAttribute('aria-busy', 'true');
  saveBtn.textContent = 'Guardando…';

  const target = $('editBlockTarget').value;
  const seatCount = isPooledRoom(target) ? Number($('editBlockSeats').value) : 10;
  const scope =
    editingBlockState.isMultiSeries && $('editBlockScopeFollowing').checked ? 'following' : 'single';
  const showRepeatField = !editingBlockState.isMultiSeries || scope === 'following';
  const repeatVal = showRepeatField ? $('editBlockRepeat')?.value || 'none' : 'none';

  let replaceDates = null;
  let clientSkippedHolidays = 0;
  if (showRepeatField && ['weekly', 'biweekly', 'weekdays'].includes(repeatVal)) {
    const plan = computeEditBlockRecurrence();
    replaceDates = plan.dates;
    clientSkippedHolidays = plan.skippedHolidays.length;
  } else if (scope === 'following' && repeatVal === 'none') {
    replaceDates = [editingBlockState.block.block_date];
  }

  const { data, error } = await supabase.rpc('staff_update_block', {
    p_block_id: editingBlockState.block.id,
    p_target: target,
    p_seat_count: seatCount,
    p_block_date: scope === 'single' ? $('editBlockDate').value : null,
    p_start: $('editBlockStart').value,
    p_end: $('editBlockEnd').value,
    p_reason: $('editBlockReason').value.trim(),
    p_scope: scope,
    p_replace_dates: replaceDates,
  });

  saveBtn.disabled = false;
  cancelBtn.disabled = false;
  saveBtn.removeAttribute('aria-busy');

  if (error) {
    syncEditBlockUi();
    if (errBox) {
      errBox.textContent = `No se pudo actualizar el bloqueo (${error.message}).`;
      errBox.hidden = false;
    }
    return;
  }

  const updatedCount = Number(data?.updated_count) || 1;
  const serverSkipped = Array.isArray(data?.skipped_holidays) ? data.skipped_holidays.length : 0;
  const totalSkipped = clientSkippedHolidays + serverSkipped;
  const editedBlockId = editingBlockState.block.id;
  $('editBlockDialog').close();
  editingBlockState = null;
  await renderBlocks();
  flashRowHighlight($('blocksList'), `[data-block-id="${editedBlockId}"]`);
  const skipNote = totalSkipped
    ? `${totalSkipped} ${totalSkipped === 1 ? 'festivo omitido' : 'festivos omitidos'}.`
    : '';
  showToast(
    updatedCount > 1
      ? `Actualizados ${updatedCount} bloqueos de la serie`
      : scope === 'following' && repeatVal === 'none'
        ? 'Serie reducida a este único bloqueo'
        : 'Bloqueo actualizado',
    { detail: skipNote, kind: 'ok' }
  );
});
$('adminNewBookingBtn')?.addEventListener('click', () => {
  const editor = ensureBookingEditor();
  if (!editor) return;
  editor.openCreate({ date: formatMadridToday() });
});

$('refreshAll').addEventListener('click', async () => {
  const btn = $('refreshAll');
  if (btn.disabled) return;
  if (activeTab === 'system') return systemStatus.refresh();
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    await refreshData();
    showToast('Datos actualizados', { kind: 'info', duration: 2600 });
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
});

for (const btn of document.querySelectorAll('[data-pending-room]')) {
  btn.addEventListener('click', () => {
    pendingRoomFilter = btn.dataset.pendingRoom;
    renderPending();
  });
}

for (const id of ['statusFilter', 'historyRoomFilter', 'historyPeriodFilter']) {
  $(id)?.addEventListener('change', () => {
    syncKpiActiveState();
    syncAdminUrl();
    renderHistory();
  });
}

$('historySearch').addEventListener('input', () => {
  syncAdminUrl();
  renderHistory();
});

$('clearHistoryFiltersBtn')?.addEventListener('click', clearHistoryFilters);

$('exportHistoryBtn')?.addEventListener('click', () => {
  if (!lastFilteredHistory.length) return;
  const csv = buildBookingsCsv(lastFilteredHistory, staffDirectory);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `reservas-polisociolab-${formatMadridToday()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exportadas ${lastFilteredHistory.length} reservas`, {
    detail: 'Archivo CSV descargado.',
    kind: 'ok',
  });
});

for (const [key, tabId] of ADMIN_TABS) {
  $(tabId).addEventListener('click', () => selectTab(key));
}

// Navegación por teclado estándar de ARIA tablist (flechas, Inicio, Fin)
const tabOrder = VALID_TABS;
const tabElements = ADMIN_TABS.map(([, tabId]) => $(tabId));
for (let i = 0; i < tabElements.length; i++) {
  tabElements[i].addEventListener('keydown', (e) => {
    let nextIdx = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (i + 1) % tabOrder.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (i - 1 + tabOrder.length) % tabOrder.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabOrder.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      selectTab(tabOrder[nextIdx], { focusTab: true });
    }
  });
}

$('kpiPendingBtn').addEventListener('click', () => selectTab('pending'));
$('kpiTodayBtn').addEventListener('click', () => {
  $('statusFilter').value = 'APROBADA';
  $('historyPeriodFilter').value = 'TODAY';
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = '';
  selectTab('history');
  renderHistory();
});
$('kpiMailErrBtn').addEventListener('click', () => {
  $('statusFilter').value = 'MAIL_ERROR';
  $('historyPeriodFilter').value = 'ALL';
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = '';
  selectTab('history');
  renderHistory();
});

const blockDatePicker = enhanceDateInput($('blockDate'), {
  markWeekends: true,
  fullWidth: true,
  footerNote: 'Fecha del bloqueo',
  getHolidays: () => activeHolidaysMap,
});

const blockRepeatUntilPicker = enhanceDateInput($('blockRepeatUntil'), {
  markWeekends: true,
  fullWidth: true,
  footerNote: 'Última fecha de la serie',
  getHolidays: () => activeHolidaysMap,
});

const editBlockDatePicker = enhanceDateInput($('editBlockDate'), {
  markWeekends: true,
  fullWidth: true,
  footerNote: 'Fecha del bloqueo',
  getHolidays: () => activeHolidaysMap,
});

const editBlockRepeatUntilPicker = enhanceDateInput($('editBlockRepeatUntil'), {
  markWeekends: true,
  fullWidth: true,
  footerNote: 'Última fecha de la serie',
  getHolidays: () => activeHolidaysMap,
});

const holidayDatePicker = enhanceDateInput($('holidayDate'), {
  markWeekends: true,
  fullWidth: true,
  footerNote: 'Fecha del festivo',
});

updateBlockRepeatUi();

$('syncHolidaysBtn')?.addEventListener('click', async () => {
  const btn = $('syncHolidaysBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  const prev = btn.textContent;
  btn.textContent = 'Sincronizando…';
  try {
    const { data, error } = await supabase.functions.invoke('sync-holidays', { body: {} });
    if (error) throw new Error(error.message);
    if (data?.error) throw new Error(data.error);
    await renderHolidays();
    const added = Number(data?.added) || 0;
    showToast(
      added > 0
        ? `Festivos sincronizados (${added} nuevos)`
        : 'Calendario de festivos al día',
      {
        detail: (data?.years || []).length ? `Años ${(data.years || []).join(' y ')}.` : '',
        kind: 'ok',
      }
    );
  } catch (err) {
    showToast('No se pudieron sincronizar los festivos', {
      detail: String(err?.message || err),
      kind: 'error',
      duration: 0,
    });
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = prev;
  }
});

$('holidayForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const date = $('holidayDate')?.value || '';
  const name = ($('holidayName')?.value || '').trim();
  if (!date || name.length < 2) {
    showToast('Faltan datos del festivo', {
      detail: 'Indica una fecha y el nombre del festivo (mínimo 2 caracteres).',
      kind: 'error',
      duration: 4500,
    });
    $('holidayName')?.focus();
    return;
  }
  const btn = $('addHolidayBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  const { error } = await supabase.from('holidays').upsert(
    {
      holiday_date: date,
      name,
      scope: 'FACULTAD',
      source: 'MANUAL',
      active: true,
      created_by: currentUserEmail,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'holiday_date' }
  );
  btn.disabled = false;
  if (error) {
    showToast('No se pudo guardar el festivo', {
      detail: error.message,
      kind: 'error',
      duration: 0,
    });
    return;
  }
  $('holidayName').value = '';
  await renderHolidays();
  showToast('Festivo guardado', {
    detail: `${formatDateShortEs(date)}, ${name}.`,
    kind: 'ok',
  });
});

readInitialAdminParams();
initDialogLightDismissFallback();
initAccessibleValidation();

if (supabase) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') checkSession();
  });
}

checkSession();

if (googleCallback?.error) {
  setStatus(
    describeGoogleCallbackError(googleCallback.error),
    googleCallback.error === 'access_denied' ? 'info' : 'error'
  );
} else if (googleCallback?.idToken) {
  setStatus('Completando el inicio de sesión con Google…', 'info');
  supabase.auth
    .signInWithIdToken({
      provider: 'google',
      token: googleCallback.idToken,
      nonce: googleCallback.nonce,
    })
    .then(({ error }) => {
      if (error) {
        setStatus(`No se pudo completar el inicio de sesión con Google (${error.message}). Reinténtalo.`, 'error');
      } else if ($('status').textContent.startsWith('Completando el inicio de sesión')) {
        setStatus('');
      }
    });
}
