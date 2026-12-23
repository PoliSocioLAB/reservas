import { createClient } from './vendor/supabase-js.mjs';
import { CONFIG, isConfigured } from './config.js';
import {
  RESOURCE_LABELS,
  ROOM_NAMES,
  isPooledRoom,
  isValidUgrEmail,
  isValidGoUgrEmail,
  getUgrEmailPair,
  resolvePreferredUgrEmail,
  buildStaffBookingMailto,
  getGoogleIdentityDisplayName,
  getSafeGoogleAvatarUrl,
  sanitizeGoogleAvatarUrl,
  renderUserAvatar,
  parseUtcDate,
  addDays,
  normalizeToWeekday,
  formatDateShortEs,
  formatBookingResourceLabel,
  formatMadridToday,
  expandBlockRecurrence,
  MAX_RECURRING_BLOCK_DATES,
  detectSpaceMismatch,
  getBookingRoomKey,
  getBookingSeatCount,
  findBookingOverlaps,
  translateAdminError,
  classifyRelativeDate,
  buildBookingsCsv,
  formatReviewerAttribution,
  formatPendingExpiryTime,
  isBookingUpcoming,
  isBlockActive,
  matchesHistorySearch,
  matchesHistoryPeriod,
  sortHistoryBookings,
  sortPendingBookings,
  isRecentExpiredBooking,
  getRecentExpiredBookings,
  WITHDRAWN_BY_REQUESTER_NOTE,
  isBookingWithdrawnByRequester,
  getRecentWithdrawnBookings,
  summarizeRequesterBookings,
  initOfflineBanner,
  readStaffHintEmail,
  writeStaffHintEmail,
  clearStaffHintEmail,
  initDialogLightDismissFallback,
  initAccessibleValidation,
} from './shared.js';
import {
  takeGoogleCallback,
  startGoogleSignIn,
  describeGoogleCallbackError,
  consumeAbandonedGoogleSignIn,
  createGoogleSignInGuard,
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

const SECTION_TITLES = {
  pending: 'Solicitudes pendientes',
  history: 'Agenda e historial',
  blocks: 'Bloqueos y festivos',
  system: 'Estado del sistema',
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
const VALID_PERIODS = ['ALL', 'TODAY', 'NEXT_7', 'UPCOMING', 'PAST'];
const VALID_HISTORY_SORTS = ['AGENDA', 'RECENT_REVIEW', 'DATE_ASC', 'DATE_DESC', 'REQUESTER_ASC'];
const VALID_PENDING_SORTS = ['DATE_ASC', 'CONFLICT_FIRST', 'RECEIVED_DESC', 'RECEIVED_ASC'];
const PERIOD_LABELS = {
  ALL: 'Todas',
  TODAY: 'Hoy',
  NEXT_7: '7 días',
  UPCOMING: 'Desde hoy',
  PAST: 'Anteriores',
};
const HISTORY_FILTER_STATUS_LABELS = {
  APROBADA: 'Aprobadas',
  RECHAZADA: 'Rechazadas',
  CANCELADA: 'Canceladas',
  CADUCADA: 'Caducadas',
  MAIL_ERROR: 'Error de correo',
};
const SHORT_ROOM_LABELS = {
  ALL: 'Todos',
  RADIO: 'Radio',
  CUALITATIVO1: 'Cualitativo 1',
  CUALITATIVO2: 'Cualitativo 2',
  CUANTITATIVO: 'Cuantitativo',
};
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_BOOKING_ID_RE = /^[a-z0-9_-]{1,64}$/i;
const UUID_BOOKING_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_MODE_STORAGE_KEY = 'polisociolab_admin_email_mode';
const SEEN_EXPIRED_STORAGE_KEY = 'polisociolab_seen_expired_ids';
const SEEN_WITHDRAWN_STORAGE_KEY = 'polisociolab_seen_withdrawn_ids';
const DEEP_LINK_BOOKING_STORAGE_KEY = 'polisociolab_admin_deeplink_booking';
const DEEP_LINK_MAX_AGE_MS = 15 * 60 * 1000;
const VALID_EMAIL_MODES = ['institutional', 'google'];
const HISTORY_PAGE_SIZE = 100;
const APPROVAL_UNDO_MS = 4000;
const STALE_TAB_REFRESH_MS = 180_000;

function readStoredEmailMode() {
  try {
    const stored = window.localStorage?.getItem(EMAIL_MODE_STORAGE_KEY);
    return VALID_EMAIL_MODES.includes(stored) ? stored : 'institutional';
  } catch {
    return 'institutional';
  }
}

let activeTab = 'pending';
let blocksSubView = 'blocks';
let pendingRoomFilter = 'ALL';
let historyPeriodFilter = 'ALL';
let preferredEmailMode = readStoredEmailMode();
let pendingBookings = [];
let historyBookings = [];
let lastFilteredHistory = [];
let historyVisibleLimit = HISTORY_PAGE_SIZE;
let activeBlocksList = [];
let activeBlocksCount = 0;
let activeHolidaysMap = {};
let lastRefreshAt = 0;
let currentUserEmail = '';
let staffDirectory = {};
let requesterAvatars = {};
let bookingEditor = null;
let historyDatePicker = null;
let deepLinkBookingId = '';
let requesterProfileEmail = '';
let pendingRequesterProfileEmail = '';
let requesterProfileRequest = 0;

function savePendingDeepLinkBooking(bookingId) {
  if (!SAFE_BOOKING_ID_RE.test(String(bookingId || ''))) return;
  try {
    window.sessionStorage?.setItem(
      DEEP_LINK_BOOKING_STORAGE_KEY,
      JSON.stringify({ id: String(bookingId), savedAt: Date.now() })
    );
  } catch {
    // Almacenamiento restringido
  }
}

function readPendingDeepLinkBooking() {
  try {
    const raw = window.sessionStorage?.getItem(DEEP_LINK_BOOKING_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    const id = typeof parsed?.id === 'string' ? parsed.id.trim() : '';
    const savedAt = Number(parsed?.savedAt) || 0;
    if (!SAFE_BOOKING_ID_RE.test(id) || Date.now() - savedAt > DEEP_LINK_MAX_AGE_MS) {
      window.sessionStorage?.removeItem(DEEP_LINK_BOOKING_STORAGE_KEY);
      return '';
    }
    return id;
  } catch {
    return '';
  }
}

function clearPendingDeepLinkBooking() {
  try {
    window.sessionStorage?.removeItem(DEEP_LINK_BOOKING_STORAGE_KEY);
  } catch {
    // Almacenamiento restringido
  }
}

function setHistoryExactDate(dateIso = '') {
  const input = $('historyDateFilter');
  if (!input) return;
  input.value = ISO_DATE_RE.test(String(dateIso || '')) ? String(dateIso) : '';
  historyDatePicker?.sync();
}

function setHistoryPeriod(period, { clearExactDate = true } = {}) {
  historyPeriodFilter = VALID_PERIODS.includes(period) ? period : 'ALL';
  if (clearExactDate) setHistoryExactDate('');
  updateHistoryPeriodButtons();
}

function openHistoryMailErrors() {
  $('statusFilter').value = 'MAIL_ERROR';
  setHistoryPeriod('ALL');
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = '';
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  selectTab('history');
  renderHistory();
}

const systemStatus = createSystemStatus(supabase, {
  onOpenMailErrors: openHistoryMailErrors,
});

const toasts = createToastManager({
  container: $('toastStack'),
  liveRegion: $('toastAnnouncer'),
  maxVisible: 3,
});
const inFlightBookings = new Set();
const inFlightMailIds = new Set();
const pendingUndoCommits = new Map();
const notificationQueue = createSerialQueue();
let mailBatch = null;

function announceScreenReader(text) {
  if (!text) return;
  if (typeof document !== 'undefined' && typeof document.ariaNotify === 'function') {
    try {
      document.ariaNotify(text);
      return;
    } catch {
      // Fallback a región viva
    }
  }
  const el = $('toastAnnouncer');
  if (!el) return;
  el.textContent = '';
  window.setTimeout(() => {
    el.textContent = text;
  }, 30);
}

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

function moveFocusBeforeRowRemoval(row) {
  if (!row || !(document.activeElement instanceof Node) || !row.contains(document.activeElement)) {
    return;
  }
  const list = row.parentElement;
  if (!list) return;
  const siblingSelector = row.classList.contains('block-row')
    ? '.block-row:not([data-exiting="true"])'
    : '.admin-row:not([data-exiting="true"])';
  const siblings = Array.from(list.querySelectorAll(siblingSelector));
  const idx = siblings.indexOf(row);
  const nextRow = siblings[idx + 1] || siblings[idx - 1] || null;
  if (nextRow) {
    const focusable = nextRow.querySelector('button.primary:not(:disabled), button:not(:disabled), input:not(:disabled)');
    if (focusable instanceof HTMLElement) {
      focusable.focus();
      return;
    }
  }
  const heading = $('adminSectionTitle');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
}

async function animateRowExit(row, outcome = 'deleted') {
  if (!row || !row.isConnected) return;
  moveFocusBeforeRowRemoval(row);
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

function finishMailBatchJob(batch, { ok, singleTitle = '', singleDetail = '', errorToast = null } = {}) {
  if (!batch) return;
  batch.done += 1;
  if (!ok) batch.failed += 1;

  if (batch.done < batch.total) {
    batch.toast.update({
      title: `Procesando avisos (${batch.done} de ${batch.total})`,
      kind: 'pending',
      duration: 0,
      action: null,
      shouldAnnounce: false,
    });
    return;
  }

  if (mailBatch === batch) mailBatch = null;

  if (batch.total === 1) {
    if (ok) {
      batch.toast.update({
        title: singleTitle || batch.firstTitle,
        detail: singleDetail,
        kind: 'ok',
        duration: 4200,
        action: null,
      });
    } else if (errorToast) {
      batch.toast.update({
        title: errorToast.title || batch.firstTitle,
        detail: errorToast.detail,
        kind: 'error',
        duration: 0,
        action: errorToast.action || null,
      });
    }
    return;
  }

  if (batch.failed === 0) {
    batch.toast.update({
      title: `${batch.total} avisos completados`,
      detail: 'Correos enviados y hoja de espacios al día.',
      kind: 'ok',
      duration: 4200,
      action: null,
    });
  } else {
    const succeeded = batch.total - batch.failed;
    batch.toast.update({
      title: succeeded > 0 ? `${succeeded} de ${batch.total} avisos completados` : 'Avisos finalizados con errores',
      detail: `${batch.failed} ${batch.failed === 1 ? 'aviso requiere' : 'avisos requieren'} reintento.`,
      kind: 'info',
      duration: 4200,
      action: null,
    });
  }
}

function enqueueBookingNotification({
  booking,
  title,
  pendingDetail,
  runTask,
  onSuccess,
  onFailure,
  existingToast = null,
}) {
  const bookingId = booking?.id;
  if (!bookingId || inFlightMailIds.has(bookingId)) return;

  inFlightMailIds.add(bookingId);
  renderHistory();

  let batch = null;
  if (existingToast) {
    existingToast.update({
      title,
      detail: notificationQueue.size() > 0 ? 'En cola para reenvío…' : pendingDetail,
      kind: notificationQueue.size() > 0 ? 'queued' : 'pending',
      duration: 0,
      action: null,
      shouldAnnounce: false,
    });
  } else if (mailBatch && mailBatch.done < mailBatch.total) {
    batch = mailBatch;
    batch.total += 1;
    batch.toast.update({
      title: `Procesando avisos (${batch.done} de ${batch.total})`,
      detail: `En cola: ${booking.requester_name || formatBookingResourceLabel(booking)}…`,
      kind: 'pending',
      duration: 0,
      action: null,
      shouldAnnounce: false,
    });
  } else {
    const toast = showToast(title, {
      detail: pendingDetail,
      kind: 'pending',
      duration: 0,
    });
    batch = { total: 1, done: 0, failed: 0, firstTitle: title, toast };
    mailBatch = batch;
  }

  const { promise } = notificationQueue.enqueue(
    async () => await runTask(),
    {
      onStart: () => {
        if (existingToast) {
          existingToast.update({ detail: pendingDetail, kind: 'pending', duration: 0, shouldAnnounce: false });
        } else if (batch && batch.total > 1) {
          batch.toast.update({
            title: `Procesando avisos (${batch.done + 1} de ${batch.total})`,
            detail: `${title} — ${pendingDetail}`,
            kind: 'pending',
            duration: 0,
            shouldAnnounce: false,
          });
        }
      },
    }
  );

  promise
    .then((result) => {
      inFlightMailIds.delete(bookingId);
      const outcome = onSuccess(result);
      if (existingToast) {
        existingToast.update({
          detail: outcome.detail,
          kind: outcome.kind,
          duration: outcome.kind === 'ok' ? 4200 : 0,
          action: outcome.action || null,
        });
      } else if (outcome.kind === 'error') {
        if (batch && batch.total > 1) {
          showToast(title, {
            detail: outcome.detail,
            kind: 'error',
            duration: 0,
            action: outcome.action || null,
          });
        }
        finishMailBatchJob(batch, {
          ok: false,
          errorToast: { title, detail: outcome.detail, action: outcome.action || null },
        });
      } else {
        finishMailBatchJob(batch, {
          ok: true,
          singleTitle: title,
          singleDetail: outcome.detail,
        });
      }
    })
    .catch((err) => {
      inFlightMailIds.delete(bookingId);
      const errOutcome = onFailure(err);
      if (existingToast) {
        existingToast.update({
          detail: errOutcome.detail,
          kind: 'error',
          duration: 0,
          action: errOutcome.action || null,
        });
      } else {
        if (batch && batch.total > 1) {
          showToast(title, {
            detail: errOutcome.detail,
            kind: 'error',
            duration: 0,
            action: errOutcome.action || null,
          });
        }
        finishMailBatchJob(batch, {
          ok: false,
          errorToast: { title, detail: errOutcome.detail, action: errOutcome.action || null },
        });
      }
    });
}

function scheduleStandardMailNotification(booking, { decision, title, existingToast = null }) {
  const pendingDetail =
    decision === 'APROBADA'
      ? 'Enviando correo y actualizando hoja de espacios…'
      : decision === 'CANCELADA'
        ? 'Enviando aviso y actualizando hoja de espacios…'
        : 'Enviando aviso por correo…';

  enqueueBookingNotification({
    booking,
    title,
    pendingDetail,
    existingToast,
    runTask: () => sendNotification(booking.id),
    onSuccess: (notifyRes) => {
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
          detail = `Aviso enviado, pero no se pudo borrar de la hoja (${translateAdminError(notifyRes.sheetSync.error)}).`;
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
        detail = `Correo enviado, pero no se pudo actualizar la hoja (${translateAdminError(notifyRes.sheetSync.error)}).`;
        kind = 'error';
      }

      return { detail, kind, action: null };
    },
    onFailure: (mailErr) => {
      const errMsg = translateAdminError(mailErr, 'Error enviando el correo.');
      patchBookingMailState(booking.id, { mail_status: 'ERROR', mail_error: errMsg });
      return {
        detail: errMsg,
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
      };
    },
  });
}

async function flushPendingUndoCommits() {
  const jobs = [...pendingUndoCommits.values()];
  await Promise.allSettled(jobs.map((entry) => entry.commitNow()));
}

function queueApprovalWithUndo(booking, finalNote, row) {
  const bookingId = booking.id;
  if (pendingUndoCommits.has(bookingId) || inFlightBookings.has(bookingId)) return;

  const canMail = isValidUgrEmail(booking.requester_email);
  const optimisticBooking = {
    ...booking,
    status: 'APROBADA',
    review_note: finalNote,
    reviewed_by: currentUserEmail,
    reviewed_at: new Date().toISOString(),
    mail_status: canMail ? 'EN_COLA' : 'NO_APLICA',
    mail_error: '',
  };

  pendingBookings = pendingBookings.filter((item) => item.id !== bookingId);
  updateKpis({ animate: true });
  syncPendingEmptyAndSummary({ skipEmptyRender: true });
  refreshPendingOverlapsInPlace();

  animateRowExit(row, 'approved').then(() => {
    syncPendingEmptyAndSummary();
  });

  const title = formatBookingToastTitle('Aprobada', optimisticBooking);
  let settled = false;

  const commitNow = async () => {
    if (settled) return;
    settled = true;
    const entry = pendingUndoCommits.get(bookingId);
    if (entry?.timerId) window.clearTimeout(entry.timerId);
    pendingUndoCommits.delete(bookingId);
    entry?.toast?.dismiss({ immediate: true, reason: 'commit' });

    inFlightBookings.add(bookingId);
    try {
      const { error } = await supabase.rpc('resolve_booking', {
        p_booking_id: bookingId,
        p_decision: 'APROBADA',
        p_note: finalNote,
      });
      if (error) throw new Error(error.message);

      inFlightBookings.delete(bookingId);
      upsertHistoryBooking(optimisticBooking);
      updateKpis({ animate: true });
      renderHistory();
      scheduleStandardMailNotification(optimisticBooking, { decision: 'APROBADA', title });
    } catch (err) {
      inFlightBookings.delete(bookingId);
      if (!pendingBookings.some((item) => item.id === bookingId)) {
        pendingBookings.push(booking);
      }
      updateKpis({ animate: true });
      renderPending();
      flashRowHighlight($('pendingList'), `[data-booking-id="${bookingId}"]`);
      showToast('No se pudo aprobar la solicitud', {
        detail: translateAdminError(err, 'No se pudo resolver la solicitud.'),
        kind: 'error',
        duration: 0,
      });
    }
  };

  const cancelUndo = (activeToast) => {
    if (settled) return;
    settled = true;
    const entry = pendingUndoCommits.get(bookingId);
    if (entry?.timerId) window.clearTimeout(entry.timerId);
    pendingUndoCommits.delete(bookingId);
    if (!pendingBookings.some((item) => item.id === bookingId)) {
      pendingBookings.push(booking);
    }
    updateKpis({ animate: true });
    renderPending();
    if (finalNote) {
      const restoredRow = $('pendingList')?.querySelector(`[data-booking-id="${bookingId}"]`);
      const restoredInput = restoredRow?.querySelector('input[name="review_note"]');
      const drawer = restoredRow?.querySelector('.admin-note-drawer');
      const toggle = restoredRow?.querySelector('.admin-note-toggle');
      if (restoredInput) restoredInput.value = finalNote;
      if (drawer) drawer.hidden = false;
      if (toggle) {
        toggle.setAttribute('aria-expanded', 'true');
        toggle.dataset.hasNote = 'true';
      }
    }
    flashRowHighlight($('pendingList'), `[data-booking-id="${bookingId}"]`);
    activeToast?.update({
      title: 'Aprobación deshecha',
      detail: `${booking.requester_name || formatBookingResourceLabel(booking)} vuelve a estar pendiente.`,
      kind: 'info',
      duration: 2800,
      action: null,
    });
  };

  const toast = showToast(title, {
    detail: 'Confirmando en 4 s antes de enviar el correo…',
    kind: 'ok',
    duration: 0,
    action: {
      label: 'Deshacer',
      tone: 'undo',
      onClick: cancelUndo,
    },
  });

  const timerId = window.setTimeout(() => {
    commitNow();
  }, APPROVAL_UNDO_MS);

  pendingUndoCommits.set(bookingId, {
    booking,
    finalNote,
    timerId,
    toast,
    commitNow,
    cancelUndo,
  });
}

function ensureBookingEditor() {
  if (!bookingEditor && supabase) {
    bookingEditor = createStaffBookingEditor({
      supabase,
      deferNotification: true,
      getBookings: () => historyBookings,
      getBlocks: () => activeBlocksList,
      getHolidays: () => activeHolidaysMap,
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
            syncPendingEmptyAndSummary({ skipEmptyRender: Boolean(pendingRow) });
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

        enqueueBookingNotification({
          booking,
          title: toastTitle,
          pendingDetail,
          runTask: runNotification,
          onSuccess: ({ notifyRes, notifyError, feedback }) => {
            if (shouldNotifyEmail) {
              if (notifyError || notifyRes?.ok === false) {
                patchBookingMailState(booking.id, {
                  mail_status: 'ERROR',
                  mail_error: translateAdminError(notifyError || notifyRes?.error, 'Error enviando el correo.'),
                });
              } else {
                patchBookingMailState(booking.id, { mail_status: 'ENVIADO', mail_error: '' });
              }
            } else {
              renderHistory();
            }

            const isError = feedback.kind === 'error';
            return {
              detail: feedback.message,
              kind: isError ? 'error' : 'ok',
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
            };
          },
          onFailure: (err) => {
            const errMsg = translateAdminError(err, 'Error al notificar la reserva.');
            if (shouldNotifyEmail) {
              patchBookingMailState(booking.id, { mail_status: 'ERROR', mail_error: errMsg });
            } else {
              renderHistory();
            }
            return {
              detail: errMsg,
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
            };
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
  const date = params.get('date');
  const sort = params.get('sort');
  const psort = params.get('psort');
  const q = params.get('q');
  const usuario = (params.get('usuario') || '').trim().toLowerCase();
  if (usuario && isValidUgrEmail(usuario)) pendingRequesterProfileEmail = usuario;
  const booking = (params.get('booking') || '').trim();
  if (booking && SAFE_BOOKING_ID_RE.test(booking)) {
    deepLinkBookingId = booking;
    savePendingDeepLinkBooking(booking);
  } else {
    deepLinkBookingId = readPendingDeepLinkBooking();
  }
  if (tab && VALID_TABS.includes(tab)) activeTab = tab;
  if (status && VALID_FILTERS.includes(status)) $('statusFilter').value = status;
  if (room && VALID_ROOMS.includes(room)) $('historyRoomFilter').value = room;
  if (period && VALID_PERIODS.includes(period)) historyPeriodFilter = period;
  if (date && ISO_DATE_RE.test(date)) setHistoryExactDate(date);
  if (sort && VALID_HISTORY_SORTS.includes(sort) && $('historySortFilter')) {
    $('historySortFilter').value = sort;
  }
  if (psort && VALID_PENDING_SORTS.includes(psort) && $('pendingSortFilter')) {
    $('pendingSortFilter').value = psort;
  }
  if (typeof q === 'string' && q.trim()) $('historySearch').value = q.trim();
  updateHistoryPeriodButtons();
}

function syncAdminUrl() {
  const current = new URLSearchParams(window.location.search);
  if (current.has('code') || current.has('error')) return;
  const next = new URLSearchParams();
  if (activeTab === 'pending') {
    const psort = $('pendingSortFilter')?.value || 'DATE_ASC';
    if (psort !== 'DATE_ASC') {
      next.set('tab', 'pending');
      next.set('psort', psort);
    }
  } else {
    next.set('tab', activeTab);
  }
  if (activeTab === 'history') {
    if ($('statusFilter').value !== 'ALL') next.set('status', $('statusFilter').value);
    if ($('historyRoomFilter').value !== 'ALL') next.set('room', $('historyRoomFilter').value);
    const exactDate = $('historyDateFilter')?.value || '';
    if (ISO_DATE_RE.test(exactDate)) {
      next.set('date', exactDate);
    } else if (historyPeriodFilter !== 'ALL') {
      next.set('period', historyPeriodFilter);
    }
    const sort = $('historySortFilter')?.value || 'AGENDA';
    if (sort !== 'AGENDA') next.set('sort', sort);
    const q = $('historySearch').value.trim();
    if (q) next.set('q', q);
  }
  if (requesterProfileEmail) next.set('usuario', requesterProfileEmail);
  const query = next.toString();
  const target = query ? `${window.location.pathname}?${query}` : window.location.pathname;
  const currentFull = `${window.location.pathname}${window.location.search}`;
  if (target !== currentFull) {
    window.history.replaceState(null, '', target);
  }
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
      announceScreenReader(`${fallbackPrefix} copiado al portapapeles.`);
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
  const avatarBtn = document.createElement('button');
  avatarBtn.type = 'button';
  avatarBtn.className = 'admin-requester-avatar-btn';
  avatarBtn.title = 'Ver ficha del solicitante';
  avatarBtn.setAttribute(
    'aria-label',
    `Ver ficha de ${booking.requester_name || booking.requester_email || 'la persona solicitante'}`
  );
  avatarBtn.appendChild(createRequesterAvatar(booking.requester_name, booking.requester_email));
  avatarBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    openRequesterProfile(booking.requester_email, booking.requester_name);
  });
  chip.append(avatarBtn, createNameCopyButton(booking.requester_name));
  return chip;
}

/* ---------- Ficha del solicitante ---------- */

const REQUESTER_PAST_PAGE_SIZE = 20;

function formatHoursEs(minutes) {
  const hours = minutes / 60;
  return `${hours.toLocaleString('es-ES', { maximumFractionDigits: 1 })} h`;
}

function formatDateTimeShortEs(isoStamp) {
  const d = new Date(isoStamp);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

function getRequesterAvatarEmail(pair) {
  return pair.all.find((email) => requesterAvatars[email]) || pair.raw;
}

function createProfileMessage(text) {
  const p = document.createElement('p');
  p.className = 'requester-message';
  p.textContent = text;
  return p;
}

function renderRequesterHeader(pair, name) {
  const displayName = name || pair.raw;
  $('requesterTitle').textContent = displayName;

  const avatar = createRequesterAvatar(displayName, getRequesterAvatarEmail(pair));
  avatar.classList.add('is-large');
  const img = avatar.querySelector('img');
  if (img) {
    img.width = 56;
    img.height = 56;
  }
  $('requesterAvatarSlot').replaceChildren(avatar);

  const emails = $('requesterEmails');
  emails.replaceChildren();
  for (const email of pair.all) {
    emails.appendChild(
      createInlineCopyButton({
        value: email,
        textClass: 'admin-email-address',
        buttonClass: 'admin-email-copy',
        title: 'Haz clic para copiar el correo',
        ariaLabel: `Copiar correo ${email}`,
        fallbackPrefix: 'Correo',
      })
    );
  }
}

function createRequesterBookingRow(booking) {
  const li = document.createElement('li');
  li.className = 'requester-booking';

  const when = document.createElement('div');
  when.className = 'requester-booking-when';
  const date = document.createElement('span');
  date.className = 'requester-booking-date';
  date.textContent = formatDateShortEs(booking.booking_date);
  const time = document.createElement('span');
  time.className = 'requester-booking-time';
  time.textContent = `${shortTime(booking.start_time)}–${shortTime(booking.end_time)}`;
  when.append(date, time);

  const what = document.createElement('div');
  what.className = 'requester-booking-what';
  const room = document.createElement('span');
  room.className = 'requester-booking-room';
  room.textContent = formatBookingResourceLabel(booking);
  what.appendChild(room);
  const purpose = String(booking.purpose || '').trim();
  if (purpose) {
    const p = document.createElement('span');
    p.className = 'requester-booking-purpose';
    p.textContent = purpose;
    what.appendChild(p);
  }
  const withdrawn = isBookingWithdrawnByRequester(booking);
  const note = String(booking.review_note || '').trim();
  if (note && !withdrawn && note !== WITHDRAWN_BY_REQUESTER_NOTE) {
    const n = document.createElement('span');
    n.className = 'requester-booking-note';
    n.textContent = `Nota: ${note}`;
    what.appendChild(n);
  }
  const sent = formatCreatedShort(booking.created_at);
  if (sent) {
    const s = document.createElement('span');
    s.className = 'requester-booking-sent';
    s.textContent = `Enviada ${sent}`;
    what.appendChild(s);
  }

  const side = document.createElement('div');
  side.className = 'requester-booking-side';
  const tag = document.createElement('span');
  tag.className = 'status-tag';
  tag.dataset.state = withdrawn ? 'CANCELADA' : booking.status;
  tag.textContent = withdrawn ? 'Retirada' : STATUS_LABELS[booking.status] || booking.status;
  side.appendChild(tag);
  if (booking.status === 'PENDIENTE') {
    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'requester-booking-review';
    review.textContent = 'Revisar';
    review.addEventListener('click', () => {
      $('requesterDialog')?.close();
      deepLinkBookingId = booking.id;
      handleDeepLinkBooking();
    });
    side.appendChild(review);
  }

  li.append(when, what, side);
  return li;
}

function createRequesterSection(title, bookings, { pageSize = 0 } = {}) {
  const section = document.createElement('section');
  section.className = 'requester-section';
  const head = document.createElement('h3');
  const label = document.createElement('span');
  label.textContent = title;
  const count = document.createElement('span');
  count.className = 'requester-section-count';
  count.textContent = String(bookings.length);
  head.append(label, count);
  const list = document.createElement('ul');
  list.className = 'requester-booking-list';
  section.append(head, list);

  let shown = 0;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'requester-more';
  const showNext = () => {
    const limit = pageSize ? shown + pageSize : bookings.length;
    for (const booking of bookings.slice(shown, limit)) list.appendChild(createRequesterBookingRow(booking));
    shown = Math.min(limit, bookings.length);
    more.hidden = shown >= bookings.length;
    more.textContent = `Mostrar más (${bookings.length - shown})`;
  };
  more.addEventListener('click', showNext);
  showNext();
  section.appendChild(more);
  return section;
}

function appendRequesterFact(dl, term, value, { wide = false } = {}) {
  const item = document.createElement('div');
  item.className = wide ? 'requester-fact is-wide' : 'requester-fact';
  const dt = document.createElement('dt');
  dt.textContent = term;
  const dd = document.createElement('dd');
  dd.textContent = value;
  item.append(dt, dd);
  dl.appendChild(item);
}

function renderRequesterBody(bookings, pair) {
  const body = $('requesterBody');
  const summary = summarizeRequesterBookings(bookings, formatMadridToday());
  const nodes = [];

  const actions = document.createElement('div');
  actions.className = 'requester-actions';
  const mail = document.createElement('a');
  mail.className = 'btn';
  mail.href = `mailto:${pair.all.join(',')}?subject=${encodeURIComponent('PoliSocioLAB')}`;
  mail.textContent = 'Escribir';
  const agenda = document.createElement('button');
  agenda.type = 'button';
  agenda.textContent = 'Ver en Agenda';
  agenda.addEventListener('click', () => openRequesterInAgenda(pair));
  actions.append(mail, agenda);
  nodes.push(actions);

  if (!summary.total) {
    nodes.push(createProfileMessage('No hay solicitudes registradas con este correo.'));
    body.replaceChildren(...nodes);
    return;
  }

  const facts = document.createElement('dl');
  facts.className = 'requester-facts';
  const { counts } = summary;
  appendRequesterFact(facts, 'Solicitudes', String(summary.total));
  appendRequesterFact(facts, 'Aprobadas', String(counts.APROBADA));
  appendRequesterFact(facts, 'Horas aprobadas', formatHoursEs(summary.approvedMinutes));
  if (summary.topRoom) {
    appendRequesterFact(
      facts,
      'Laboratorio habitual',
      SHORT_ROOM_LABELS[summary.topRoom] || ROOM_NAMES[summary.topRoom] || summary.topRoom
    );
  }
  const otherStatuses = [
    ['RECHAZADA', 'rechazada', 'rechazadas'],
    ['CANCELADA', 'cancelada', 'canceladas'],
    ['CADUCADA', 'caducada', 'caducadas'],
    ['RETIRADA', 'retirada', 'retiradas'],
  ]
    .filter(([key]) => counts[key] > 0)
    .map(([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`);
  if (otherStatuses.length) appendRequesterFact(facts, 'Otras', otherStatuses.join(', '), { wide: true });
  const first = formatDateTimeShortEs(summary.firstRequestAt);
  if (first) appendRequesterFact(facts, 'Primera solicitud', first);
  nodes.push(facts);

  if (summary.pending.length) nodes.push(createRequesterSection('Pendientes', summary.pending));
  if (summary.upcoming.length) nodes.push(createRequesterSection('Próximas', summary.upcoming));
  if (summary.past.length) {
    nodes.push(createRequesterSection('Anteriores', summary.past, { pageSize: REQUESTER_PAST_PAGE_SIZE }));
  }
  body.replaceChildren(...nodes);
}

function openRequesterInAgenda(pair) {
  $('requesterDialog')?.close();
  $('statusFilter').value = 'ALL';
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = pair.google || pair.institutional || pair.raw;
  if ($('historySortFilter')) $('historySortFilter').value = 'AGENDA';
  setHistoryPeriod('ALL');
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  selectTab('history');
  renderHistory();
}

async function openRequesterProfile(email, nameHint = '') {
  const pair = getUgrEmailPair(email);
  const dialog = $('requesterDialog');
  if (!pair.all.length || !dialog || !supabase) return;

  const requestId = ++requesterProfileRequest;
  requesterProfileEmail = pair.google || pair.institutional || pair.raw;
  renderRequesterHeader(pair, nameHint);
  const body = $('requesterBody');
  body.setAttribute('aria-busy', 'true');
  body.replaceChildren(createProfileMessage('Cargando historial…'));
  if (!dialog.open) dialog.showModal();
  syncAdminUrl();

  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .in('requester_email', pair.all)
    .order('created_at', { ascending: false })
    .limit(500);
  if (requestId !== requesterProfileRequest || !dialog.open) return;
  body.removeAttribute('aria-busy');

  if (error) {
    body.replaceChildren(
      createProfileMessage(`No se pudo cargar el historial (${translateAdminError(error)}).`)
    );
    return;
  }
  const bookings = Array.isArray(data) ? data : [];
  const latestName = bookings.find((b) => String(b?.requester_name || '').trim())?.requester_name;
  renderRequesterHeader(pair, latestName || nameHint);
  renderRequesterBody(bookings, pair);
}

$('closeRequesterBtn')?.addEventListener('click', () => $('requesterDialog')?.close());
$('requesterDialog')?.addEventListener('close', () => {
  requesterProfileRequest += 1;
  requesterProfileEmail = '';
  syncAdminUrl();
});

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

function syncEmailModeButtons() {
  for (const btn of document.querySelectorAll('[data-email-mode]')) {
    btn.setAttribute('aria-pressed', btn.dataset.emailMode === preferredEmailMode ? 'true' : 'false');
  }
}

function setPreferredEmailMode(mode) {
  const next = VALID_EMAIL_MODES.includes(mode) ? mode : 'institutional';
  if (next === preferredEmailMode) return;
  preferredEmailMode = next;
  try {
    window.localStorage?.setItem(EMAIL_MODE_STORAGE_KEY, next);
  } catch {
    // Almacenamiento bloqueado en navegación privada estricta
  }
  syncEmailModeButtons();
  renderPending();
  renderHistory();
}

function createEmailCopyButton(email) {
  const pair = getUgrEmailPair(email);
  let activeMode =
    preferredEmailMode === 'google' && pair.google
      ? 'google'
      : pair.institutional
        ? 'institutional'
        : 'google';
  let currentEmail = resolvePreferredUgrEmail(email, activeMode);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'admin-email-copy';

  const label = document.createElement('span');
  label.className = 'admin-email-address';

  const iconSlot = document.createElement('span');
  iconSlot.className = 'admin-email-icon';
  iconSlot.appendChild(createCopyIcon(false));

  const feedback = document.createElement('span');
  feedback.className = 'admin-email-copied';
  feedback.textContent = 'Copiado';
  feedback.hidden = true;

  btn.append(label, iconSlot, feedback);

  const syncCopyBtn = () => {
    currentEmail = resolvePreferredUgrEmail(email, activeMode);
    label.textContent = currentEmail;
    const modeLabel = activeMode === 'google' ? 'de Google' : 'institucional';
    btn.title = `Haz clic para copiar el correo ${modeLabel}`;
    btn.setAttribute('aria-label', `Copiar correo ${modeLabel} ${currentEmail}`);
  };
  syncCopyBtn();

  let resetTimer;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(currentEmail);
      clearTimeout(resetTimer);
      btn.dataset.copied = 'true';
      iconSlot.replaceChildren(createCopyIcon(true));
      feedback.hidden = false;
      announceScreenReader('Correo del solicitante copiado al portapapeles.');
      resetTimer = setTimeout(() => {
        delete btn.dataset.copied;
        iconSlot.replaceChildren(createCopyIcon(false));
        feedback.hidden = true;
      }, 1600);
    } catch {
      showToast(`Correo del solicitante: ${currentEmail}`, { kind: 'info' });
    }
  });

  if (!pair.hasPair) return btn;

  const group = document.createElement('span');
  group.className = 'admin-email-group';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'admin-email-switch';

  const syncSwitchBtn = () => {
    const showingGoogle = activeMode === 'google';
    const nextEmail = showingGoogle ? pair.institutional : pair.google;
    const instShort = pair.institutional.endsWith('@correo.ugr.es') ? '@correo' : '@ugr';
    switchBtn.textContent = showingGoogle ? instShort : '@go';
    switchBtn.title = showingGoogle
      ? `Cambiar a institucional: ${nextEmail}`
      : `Cambiar a Google: ${nextEmail}`;
    switchBtn.setAttribute(
      'aria-label',
      showingGoogle
        ? `Cambiar a correo institucional ${nextEmail}`
        : `Cambiar a correo de Google ${nextEmail}`
    );
  };
  syncSwitchBtn();

  switchBtn.addEventListener('click', () => {
    activeMode = activeMode === 'google' ? 'institutional' : 'google';
    clearTimeout(resetTimer);
    delete btn.dataset.copied;
    iconSlot.replaceChildren(createCopyIcon(false));
    feedback.hidden = true;
    syncCopyBtn();
    syncSwitchBtn();
  });

  group.append(btn, switchBtn);
  return group;
}

function createBookingMailtoLink(booking) {
  const href = buildStaffBookingMailto(booking);
  if (!href) return null;
  const pair = getUgrEmailPair(booking?.requester_email);
  const link = document.createElement('a');
  link.className = 'btn admin-mailto-btn';
  link.href = href;
  link.title = pair.hasPair
    ? `Escribir a ambos correos: ${pair.institutional} y ${pair.google}`
    : `Escribir a ${pair.all[0]}`;
  link.setAttribute(
    'aria-label',
    pair.hasPair
      ? `Escribir a ${booking.requester_name || 'solicitante'} en ambos correos (${pair.institutional} y ${pair.google})`
      : `Escribir a ${booking.requester_name || 'solicitante'} (${pair.all[0]})`
  );
  link.append(createMailSentIcon(), document.createTextNode('Escribir'));
  return link;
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
  const alertEl = $('mailErrorsAlert');
  if (!alertEl) return;
  const mailErrors = historyBookings.filter((b) => b.mail_status === 'ERROR').length;
  const viewingMailErrors = activeTab === 'history' && $('statusFilter').value === 'MAIL_ERROR';
  const showAlert =
    mailErrors > 0 &&
    !viewingMailErrors &&
    (activeTab === 'pending' || activeTab === 'history');
  alertEl.hidden = !showAlert;
  if (showAlert && $('mailErrorsAlertText')) {
    $('mailErrorsAlertText').textContent =
      mailErrors === 1
        ? '1 correo de confirmación no se pudo enviar.'
        : `${mailErrors} correos de confirmación no se pudieron enviar.`;
  }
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
    if (selected) {
      if (typeof tabEl.scrollIntoView === 'function') {
        tabEl.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      }
      if (focusTab) tabEl.focus();
    }
  }
  $('adminSectionTitle').textContent = SECTION_TITLES[active];
  const newBookingBtn = $('adminNewBookingBtn');
  if (newBookingBtn) {
    const onBookingTab = active === 'pending' || active === 'history';
    newBookingBtn.classList.toggle('primary', onBookingTab);
    newBookingBtn.hidden = active === 'system';
  }
  syncKpiActiveState();
  syncAdminUrl();
  if (active === 'system') systemStatus.refresh();
}

function readSeenExpiredIds() {
  try {
    const raw = window.localStorage?.getItem(SEEN_EXPIRED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === 'string' && id)) : new Set();
  } catch {
    return new Set();
  }
}

function markRecentExpiredSeen(recentList) {
  const activeIds = new Set((recentList || []).map((b) => b?.id).filter(Boolean));
  const next = new Set();
  for (const id of readSeenExpiredIds()) {
    if (activeIds.has(id)) next.add(id);
  }
  for (const id of activeIds) next.add(id);
  try {
    window.localStorage?.setItem(SEEN_EXPIRED_STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // Almacenamiento bloqueado en navegación privada estricta
  }
}

function renderRecentExpiredNotice() {
  const notice = $('pendingExpiredNotice');
  if (!notice) return;
  const today = formatMadridToday();
  const recent = getRecentExpiredBookings(historyBookings, today);
  const seen = readSeenExpiredIds();
  const unseen = recent.filter((b) => b?.id && !seen.has(b.id));
  if (!unseen.length) {
    notice.hidden = true;
    return;
  }
  const count = unseen.length;
  $('pendingExpiredTitle').textContent =
    count === 1
      ? '1 solicitud caducada recientemente'
      : `${count} solicitudes caducadas recientemente`;
  $('pendingExpiredDetail').textContent =
    count === 1
      ? 'Expiró automáticamente antes del inicio de la reserva. Puedes revisarla o reabrirla si conviene ofrecer otro horario.'
      : 'Expiraron automáticamente antes del inicio de la reserva. Puedes revisarlas o reabrirlas si conviene ofrecer otro horario.';
  notice.hidden = false;
}

function openRecentExpiredInHistory() {
  const recent = getRecentExpiredBookings(historyBookings, formatMadridToday());
  markRecentExpiredSeen(recent);
  renderRecentExpiredNotice();
  $('statusFilter').value = 'CADUCADA';
  setHistoryPeriod('ALL');
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = '';
  if ($('historySortFilter')) $('historySortFilter').value = 'RECENT_REVIEW';
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  selectTab('history');
  renderHistory();
}

function readSeenWithdrawnIds() {
  try {
    const raw = window.localStorage?.getItem(SEEN_WITHDRAWN_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === 'string' && id)) : new Set();
  } catch {
    return new Set();
  }
}

function markRecentWithdrawnSeen(bookingsToMark, activeRecent = null) {
  const recentPool = Array.isArray(activeRecent)
    ? activeRecent
    : getRecentWithdrawnBookings(historyBookings);
  const activeIds = new Set(recentPool.map((b) => b?.id).filter(Boolean));
  const next = new Set();
  for (const id of readSeenWithdrawnIds()) {
    if (activeIds.has(id)) next.add(id);
  }
  for (const b of bookingsToMark || []) {
    if (b?.id) next.add(b.id);
  }
  try {
    window.localStorage?.setItem(SEEN_WITHDRAWN_STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // Almacenamiento bloqueado en navegación privada estricta
  }
}

function renderRecentWithdrawnNotice() {
  const notice = $('pendingWithdrawnNotice');
  if (!notice) return;
  const recent = getRecentWithdrawnBookings(historyBookings);
  const seen = readSeenWithdrawnIds();
  const unseen = recent.filter((b) => b?.id && !seen.has(b.id));
  if (!unseen.length) {
    notice.hidden = true;
    return;
  }
  const count = unseen.length;
  if (count === 1) {
    const w = unseen[0];
    const when = formatCreatedShort(w.reviewed_at);
    const requester = w.requester_name || 'La persona solicitante';
    $('pendingWithdrawnTitle').textContent = `${requester} retiró su solicitud pendiente`;
    $('pendingWithdrawnDetail').textContent =
      `${formatBookingResourceLabel(w)}, ${formatDateShortEs(w.booking_date)} ` +
      `(${shortTime(w.start_time)}–${shortTime(w.end_time)})` +
      `${when ? `, retirada el ${when}` : ''}. No requiere ninguna acción.`;
  } else {
    const names = unseen
      .slice(0, 2)
      .map((b) => b.requester_name)
      .filter(Boolean);
    const namesText =
      count === 2 && names.length === 2
        ? `${names[0]} y ${names[1]}`
        : names.length
          ? `${names.join(', ')}${count > names.length ? ` y ${count - names.length} más` : ''}`
          : '';
    $('pendingWithdrawnTitle').textContent =
      `${count} solicitudes pendientes retiradas por sus solicitantes`;
    $('pendingWithdrawnDetail').textContent =
      `${namesText ? `${namesText} las retiraron` : 'Fueron retiradas'} en las últimas 48 h. No requieren ninguna acción.`;
  }
  notice.hidden = false;
}

function openRecentWithdrawnInHistory() {
  const recent = getRecentWithdrawnBookings(historyBookings);
  const seen = readSeenWithdrawnIds();
  const unseen = recent.filter((b) => b?.id && !seen.has(b.id));
  const highlightTarget = unseen[0] || recent[0] || null;
  markRecentWithdrawnSeen(recent, recent);
  renderRecentWithdrawnNotice();
  $('statusFilter').value = 'CANCELADA';
  setHistoryPeriod('ALL');
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = '';
  if ($('historySortFilter')) $('historySortFilter').value = 'RECENT_REVIEW';
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  selectTab('history');
  renderHistory();
  if (highlightTarget?.id && SAFE_BOOKING_ID_RE.test(highlightTarget.id)) {
    const selector = `[data-booking-id="${highlightTarget.id}"]`;
    const row = $('historyList')?.querySelector(selector);
    scrollRowIntoViewIfNeeded(row);
    flashRowHighlight($('historyList'), selector);
  }
}

function updateKpis({ animate = false } = {}) {
  setCounterText($('pendingCount'), pendingBookings.length, { animate });
  setCounterText($('blocksCount'), activeBlocksCount, { animate });

  syncKpiActiveState();
  renderRecentExpiredNotice();
  renderRecentWithdrawnNotice();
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
  const displayEmail = resolvePreferredUgrEmail(booking.requester_email, preferredEmailMode);
  meta.replaceChildren(
    createSummaryList([
      ['Espacio', formatBookingResourceLabel(booking)],
      ['Fecha y horario', `${formatDateShortEs(booking.booking_date)}, ${shortTime(booking.start_time)}–${shortTime(booking.end_time)}`],
      ['Solicitante', displayEmail ? `${booking.requester_name} (${displayEmail})` : booking.requester_name],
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
  if ($('holidayName')?.value.trim().length > 0) return true;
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
  if (pendingUndoCommits.size > 0) {
    flushPendingUndoCommits();
  }
  if (
    inFlightBookings.size > 0 ||
    notificationQueue.size() > 0 ||
    pendingUndoCommits.size > 0 ||
    hasUnsavedAdminInput()
  ) {
    e.preventDefault();
  }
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
  const withdrawnByRequester = isBookingWithdrawnByRequester(booking);
  if (!reviewerEmail && !withdrawnByRequester) return '';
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
  if (withdrawnByRequester) {
    return when ? `retirada por el solicitante, ${when}` : 'retirada por el solicitante';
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

  const dateText = formatCompactScheduleDate(booking.booking_date, today);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(booking.booking_date || ''))) {
    const dateLink = document.createElement('a');
    dateLink.className = 'admin-when-date admin-when-link';
    dateLink.href = `calendario.html?view=day&date=${encodeURIComponent(booking.booking_date)}`;
    dateLink.title = `${formatDateShortEs(booking.booking_date)} — Ver este día en el calendario`;
    const dateEl = document.createElement('time');
    dateEl.dateTime = booking.booking_date;
    dateEl.textContent = dateText;
    dateLink.appendChild(dateEl);
    when.appendChild(dateLink);
  } else {
    const dateEl = document.createElement('time');
    dateEl.className = 'admin-when-date';
    dateEl.dateTime = booking.booking_date || '';
    dateEl.title = formatDateShortEs(booking.booking_date);
    dateEl.textContent = dateText;
    when.appendChild(dateEl);
  }

  const timeEl = document.createElement('span');
  timeEl.className = 'admin-when-time';
  timeEl.textContent = `${shortTime(booking.start_time)}–${shortTime(booking.end_time)}`;

  when.appendChild(timeEl);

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

function buildBookingRowStatus(booking, { showMailException = false, isRecentExpired = false } = {}) {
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
  if (isRecentExpired) {
    stateTag.dataset.recent = 'true';
    stateTag.textContent = 'Caducada reciente';
  } else if (isBookingWithdrawnByRequester(booking)) {
    stateTag.textContent = 'Retirada';
  } else {
    stateTag.textContent = STATUS_LABELS[booking.status] || booking.status;
  }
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
  for (const btn of document.querySelectorAll('[data-pending-room]')) {
    const key = btn.dataset.pendingRoom;
    const labelSpan = document.createElement('span');
    labelSpan.textContent = SHORT_ROOM_LABELS[key] || key;
    const countSpan = document.createElement('span');
    countSpan.className = 'filter-pill-count';
    countSpan.textContent = String(counts[key] ?? 0);
    btn.replaceChildren(labelSpan, countSpan);
    btn.setAttribute('aria-pressed', key === pendingRoomFilter ? 'true' : 'false');
  }
}

function openConflictInAgenda(roomKey, dateIso) {
  $('statusFilter').value = 'APROBADA';
  $('historyRoomFilter').value = VALID_ROOMS.includes(roomKey) ? roomKey : 'ALL';
  $('historySearch').value = '';
  if ($('historySortFilter')) $('historySortFilter').value = 'AGENDA';
  if (ISO_DATE_RE.test(String(dateIso || ''))) {
    historyPeriodFilter = 'ALL';
    setHistoryExactDate(dateIso);
    updateHistoryPeriodButtons();
  } else {
    setHistoryPeriod('UPCOMING');
  }
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  selectTab('history');
  renderHistory();
}

const PENDING_EXPIRY_HINT =
  'Si no se confirma 30 minutos antes del inicio, caduca automáticamente con aviso al solicitante.';

function buildPendingFlagsElement(b, today) {
  const roomKey = getBookingRoomKey(b);
  const overlaps = findBookingOverlaps(b, { approved: historyBookings, pending: pendingBookings });
  const mismatch = detectSpaceMismatch(roomKey, b.purpose || '');
  const relInfo = classifyRelativeDate(b.booking_date, today);
  const expiryTime = relInfo.kind === 'today' ? formatPendingExpiryTime(b.start_time) : '';
  // La caducidad se muestra en la etiqueta de estado de la esquina; solo se repite
  // en línea cuando esa etiqueta está ocupada por «Conflicto».
  const showInlineExpiry = Boolean(expiryTime) && overlaps.hasApprovedConflict;
  const hasInlineFlags =
    overlaps.hasApprovedConflict ||
    overlaps.hasPendingConflict ||
    Boolean(mismatch);

  if (!hasInlineFlags) return { flagsEl: null, mismatch, overlaps, expiryTime };

  const flags = document.createElement('div');
  flags.className = 'admin-row-flags';

  if (showInlineExpiry) {
    flags.appendChild(createCompactFlag(`Caduca a las ${expiryTime}`, 'warn', PENDING_EXPIRY_HINT));
  }

  if (overlaps.hasApprovedConflict) {
    const first = overlaps.approvedConflicts[0];
    const who = first
      ? `${first.requester_name || 'reserva aprobada'}, ${first.start_time}–${first.end_time}`
      : '';
    const extra = overlaps.approvedCount > 1 ? ` (+${overlaps.approvedCount - 1})` : '';
    const conflictText = isPooledRoom(roomKey)
      ? `Aforo completo (${overlaps.approvedSeatsUsed}/10 aprobadas${who ? `, p. ej. ${who}` : ''})`
      : who
        ? `Solapa con aprobada: ${who}${extra}`
        : 'Solapa con reserva aprobada';
    flags.appendChild(createCompactFlag(conflictText, 'error'));
    const inspectBtn = document.createElement('button');
    inspectBtn.type = 'button';
    inspectBtn.className = 'admin-flag-link';
    inspectBtn.textContent = 'Ver en Agenda';
    inspectBtn.addEventListener('click', () => openConflictInAgenda(roomKey, b.booking_date));
    flags.appendChild(inspectBtn);
  } else if (overlaps.hasPendingConflict) {
    const first = overlaps.pendingConflicts[0];
    const who = first
      ? `${first.requester_name || 'otra pendiente'}, ${first.start_time}–${first.end_time}`
      : '';
    flags.appendChild(
      createCompactFlag(
        overlaps.pendingCount === 1 && who
          ? `Compite con pendiente: ${who}`
          : overlaps.pendingCount === 1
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

  return { flagsEl: flags, mismatch, overlaps, expiryTime };
}

function buildPendingStatusBadge(b, { overlaps, expiryTime }) {
  const badges = document.createElement('div');
  badges.className = 'admin-row-status admin-badges';
  if (overlaps?.hasApprovedConflict) {
    const tag = document.createElement('span');
    tag.className = 'status-tag';
    tag.dataset.state = 'ERROR';
    tag.textContent = 'Conflicto';
    badges.appendChild(tag);
    return badges;
  }
  if (expiryTime) {
    const tag = document.createElement('span');
    tag.className = 'status-tag';
    tag.dataset.state = 'PENDIENTE';
    tag.textContent = `Caduca ${expiryTime}`;
    tag.title = PENDING_EXPIRY_HINT;
    badges.appendChild(tag);
    return badges;
  }
  const seatCount = getBookingSeatCount(b);
  if (seatCount > 1) {
    const tag = document.createElement('span');
    tag.className = 'status-tag';
    tag.dataset.state = 'PENDIENTE';
    tag.textContent = `${seatCount} plazas`;
    badges.appendChild(tag);
  }
  return badges;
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
    const { flagsEl, overlaps, expiryTime } = buildPendingFlagsElement(b, today);
    slot.replaceChildren();
    if (flagsEl) {
      slot.appendChild(flagsEl);
      slot.hidden = false;
    } else {
      slot.hidden = true;
    }
    const statusSlot = row.querySelector('.admin-row-status');
    if (statusSlot) {
      statusSlot.replaceWith(buildPendingStatusBadge(b, { overlaps, expiryTime }));
    }
    const approveBtn = row.querySelector('[data-action="approve"]');
    const editBtn = row.querySelector('[data-action="edit"]');
    if (approveBtn && editBtn) {
      approveBtn.classList.toggle('primary', !overlaps.hasApprovedConflict);
      editBtn.classList.toggle('primary', overlaps.hasApprovedConflict);
      row.dataset.hasConflict = overlaps.hasApprovedConflict ? 'true' : 'false';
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

  const sortKey = $('pendingSortFilter')?.value || 'DATE_ASC';
  const sorted = sortPendingBookings(pendingBookings, sortKey, {
    approved: historyBookings,
    todayIso: today,
  });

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
    const { flagsEl, mismatch, overlaps, expiryTime } = buildPendingFlagsElement(b, today);
    const status = buildPendingStatusBadge(b, { overlaps, expiryTime });
    row.dataset.hasConflict = overlaps.hasApprovedConflict ? 'true' : 'false';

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

    const decisionMain = document.createElement('div');
    decisionMain.className = 'admin-decision-main';

    const noteToggleBtn = document.createElement('button');
    noteToggleBtn.type = 'button';
    noteToggleBtn.className = 'admin-note-toggle';
    noteToggleBtn.setAttribute('aria-expanded', 'false');
    noteToggleBtn.textContent = '+ Nota';

    const noteDrawer = document.createElement('div');
    noteDrawer.className = 'admin-note-drawer';
    noteDrawer.hidden = true;

    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.name = 'review_note';
    noteInput.maxLength = 500;
    noteInput.autocomplete = 'off';
    noteInput.placeholder = 'Comentario opcional para el correo (Ctrl+Enter para aprobar)…';
    noteInput.setAttribute('aria-label', `Comentario opcional para ${b.requester_name}`);
    noteInput.addEventListener('input', () => {
      const hasVal = noteInput.value.trim().length > 0;
      noteToggleBtn.dataset.hasNote = hasVal ? 'true' : 'false';
      noteToggleBtn.textContent = hasVal ? 'Nota añadida' : noteDrawer.hidden ? '+ Nota' : 'Ocultar nota';
    });

    noteDrawer.append(noteInput);

    noteToggleBtn.addEventListener('click', () => {
      const opening = noteDrawer.hidden;
      noteDrawer.hidden = !opening;
      noteToggleBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
      if (opening) {
        noteToggleBtn.textContent = noteInput.value.trim() ? 'Nota añadida' : 'Ocultar nota';
        noteInput.focus();
      } else {
        noteToggleBtn.textContent = noteInput.value.trim() ? 'Nota añadida' : '+ Nota';
      }
    });

    const actions = document.createElement('div');
    actions.className = 'admin-actions';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.dataset.action = 'approve';
    if (!overlaps.hasApprovedConflict) approveBtn.className = 'primary';
    approveBtn.textContent = 'Aprobar';
    if (overlaps.hasApprovedConflict) {
      approveBtn.title = 'Existe un solape con una reserva aprobada';
    }

    const reassignBtn = document.createElement('button');
    reassignBtn.type = 'button';
    reassignBtn.dataset.action = 'edit';
    if (overlaps.hasApprovedConflict) reassignBtn.className = 'primary';
    reassignBtn.textContent = 'Editar';
    reassignBtn.addEventListener('click', () => {
      openManageBookingDialog(b, { suggestedRoom: mismatch?.suggestedRoom || '' });
    });

    const rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.dataset.action = 'reject';
    rejectBtn.className = 'danger';
    rejectBtn.textContent = 'Rechazar';

    const handleDecision = async (decision, noteOverride = null) => {
      if (inFlightBookings.has(b.id)) return;
      const finalNote = noteOverride !== null ? noteOverride : noteInput.value.trim();

      if (decision === 'APROBADA' && row.dataset.hasConflict !== 'true') {
        queueApprovalWithUndo(b, finalNote, row);
        return;
      }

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
            detail: translateAdminError(err, 'No se pudo resolver la solicitud.'),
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

    noteInput.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        handleDecision('APROBADA');
      }
    });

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
    const decisionTools = document.createElement('div');
    decisionTools.className = 'admin-decision-tools';
    decisionTools.appendChild(noteToggleBtn);
    const pendingMailto = createBookingMailtoLink(b);
    if (pendingMailto) decisionTools.appendChild(pendingMailto);

    actions.append(approveBtn, reassignBtn, rejectBtn);
    decisionMain.append(decisionTools, actions);
    decisionBar.append(decisionMain, noteDrawer);

    row.append(when, body, status, decisionBar);
    box.appendChild(row);
  }
}

function updateHistoryPeriodButtons(counts = null) {
  const exactDate = $('historyDateFilter')?.value || '';
  const hasExactDate = ISO_DATE_RE.test(exactDate);
  for (const btn of document.querySelectorAll('[data-history-period]')) {
    const key = btn.dataset.historyPeriod;
    const active = !hasExactDate && key === historyPeriodFilter;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    const labelText = PERIOD_LABELS[key] || key;
    if (counts && key in counts) {
      const labelSpan = document.createElement('span');
      labelSpan.textContent = labelText;
      const countSpan = document.createElement('span');
      countSpan.className = 'filter-pill-count';
      countSpan.textContent = String(counts[key]);
      btn.replaceChildren(labelSpan, countSpan);
    } else {
      btn.textContent = labelText;
    }
  }
}

function createActiveFilterChip(label, value, onRemove) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'admin-filter-chip';
  btn.setAttribute('aria-label', `Quitar filtro ${label}: ${value}`);

  const text = document.createElement('span');
  text.textContent = `${label}: ${value}`;

  const closeIcon = document.createElement('span');
  closeIcon.className = 'admin-filter-chip-x';
  closeIcon.setAttribute('aria-hidden', 'true');
  closeIcon.textContent = '×';

  btn.append(text, closeIcon);
  btn.addEventListener('click', onRemove);
  return btn;
}

function renderActiveHistoryChips({ filter, roomFilter, exactDate, query }) {
  const wrap = $('historyActiveFilters');
  if (!wrap) return;
  wrap.replaceChildren();

  const chips = [];
  if (ISO_DATE_RE.test(exactDate)) {
    chips.push(
      createActiveFilterChip('Día', formatDateShortEs(exactDate), () => {
        setHistoryExactDate('');
        historyVisibleLimit = HISTORY_PAGE_SIZE;
        syncKpiActiveState();
        syncAdminUrl();
        renderHistory();
      })
    );
  } else if (historyPeriodFilter !== 'ALL') {
    chips.push(
      createActiveFilterChip('Periodo', PERIOD_LABELS[historyPeriodFilter] || historyPeriodFilter, () => {
        setHistoryPeriod('ALL');
        historyVisibleLimit = HISTORY_PAGE_SIZE;
        syncKpiActiveState();
        syncAdminUrl();
        renderHistory();
      })
    );
  }

  if (roomFilter !== 'ALL') {
    chips.push(
      createActiveFilterChip('Laboratorio', SHORT_ROOM_LABELS[roomFilter] || ROOM_NAMES[roomFilter] || roomFilter, () => {
        $('historyRoomFilter').value = 'ALL';
        historyVisibleLimit = HISTORY_PAGE_SIZE;
        syncAdminUrl();
        renderHistory();
      })
    );
  }

  if (filter !== 'ALL') {
    chips.push(
      createActiveFilterChip('Estado', HISTORY_FILTER_STATUS_LABELS[filter] || filter, () => {
        $('statusFilter').value = 'ALL';
        historyVisibleLimit = HISTORY_PAGE_SIZE;
        syncKpiActiveState();
        syncAdminUrl();
        renderHistory();
      })
    );
  }

  if (query) {
    const trimmed = query.length > 28 ? `${query.slice(0, 27)}…` : query;
    chips.push(
      createActiveFilterChip('Búsqueda', `«${trimmed}»`, () => {
        $('historySearch').value = '';
        historyVisibleLimit = HISTORY_PAGE_SIZE;
        syncAdminUrl();
        renderHistory();
      })
    );
  }

  wrap.hidden = chips.length === 0;
  if (chips.length) {
    wrap.append(...chips);
  }
}

function createHistoryGroupDivider(label, count) {
  const divider = document.createElement('div');
  divider.className = 'admin-group-divider';
  divider.setAttribute('role', 'presentation');
  const title = document.createElement('span');
  title.className = 'admin-group-divider-label';
  title.textContent = label;
  const badge = document.createElement('span');
  badge.className = 'admin-group-divider-count';
  badge.textContent = String(count);
  divider.append(title, badge);
  return divider;
}

function clearHistoryFilters() {
  $('statusFilter').value = 'ALL';
  $('historyRoomFilter').value = 'ALL';
  $('historySearch').value = '';
  setHistoryPeriod('ALL');
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  syncKpiActiveState();
  syncAdminUrl();
  renderHistory();
}

// Retirar las acciones al empezar la primera reserva visible y refrescar pestañas fijadas inactivas.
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
document.addEventListener('visibilitychange', () => {
  checkHistoryTime();
  if (
    !document.hidden &&
    currentUserEmail &&
    lastRefreshAt > 0 &&
    Date.now() - lastRefreshAt > STALE_TAB_REFRESH_MS &&
    inFlightBookings.size === 0 &&
    pendingUndoCommits.size === 0 &&
    !hasUnsavedAdminInput() &&
    !document.querySelector('dialog[open]')
  ) {
    refreshData();
  }
});

function cancellationExpired(booking) {
  if (isBookingUpcoming(booking)) return false;
  renderHistory();
  showToast('Reserva ya iniciada', {
    detail: 'La reserva ya ha comenzado y no se puede cancelar.',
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
  const rawQuery = $('historySearch').value.trim();
  const exactDate = ISO_DATE_RE.test($('historyDateFilter')?.value || '')
    ? $('historyDateFilter').value
    : '';
  const sortKey = $('historySortFilter')?.value || 'AGENDA';
  const today = formatMadridToday();

  const hasFilters =
    filter !== 'ALL' ||
    roomFilter !== 'ALL' ||
    historyPeriodFilter !== 'ALL' ||
    Boolean(exactDate) ||
    rawQuery.length > 0;
  $('clearHistoryFiltersBtn').hidden = !hasFilters;

  const baseMatches = historyBookings.filter((b) => {
    if (filter === 'MAIL_ERROR') {
      if (b.mail_status !== 'ERROR') return false;
    } else if (filter !== 'ALL' && b.status !== filter) {
      return false;
    }
    if (roomFilter !== 'ALL' && getBookingRoomKey(b) !== roomFilter) {
      return false;
    }
    return matchesHistorySearch(b, rawQuery, {
      staffDirectory,
      statusLabels: STATUS_LABELS,
    });
  });

  const periodCounts = { ALL: baseMatches.length, TODAY: 0, NEXT_7: 0, UPCOMING: 0, PAST: 0 };
  const next7End = addDays(today, 6);
  for (const b of baseMatches) {
    const d = String(b.booking_date || '');
    if (d === today) periodCounts.TODAY++;
    if (d >= today && d <= next7End) periodCounts.NEXT_7++;
    if (d >= today) periodCounts.UPCOMING++;
    else periodCounts.PAST++;
  }
  updateHistoryPeriodButtons(periodCounts);
  renderActiveHistoryChips({
    filter,
    roomFilter,
    exactDate,
    query: rawQuery,
  });

  const periodFiltered = baseMatches.filter((b) =>
    matchesHistoryPeriod(b.booking_date, {
      period: historyPeriodFilter,
      todayIso: today,
      exactDate,
    })
  );

  const filtered = sortHistoryBookings(periodFiltered, sortKey, today);

  lastFilteredHistory = filtered;
  const list = filtered.slice(0, historyVisibleLimit);
  $('exportHistoryBtn').disabled = filtered.length === 0;
  const recentExpiredList = getRecentExpiredBookings(historyBookings, today);
  const recentExpiredBtn = $('historyRecentExpiredBtn');
  if (recentExpiredBtn) {
    recentExpiredBtn.hidden = recentExpiredList.length === 0 && filter !== 'CADUCADA';
    recentExpiredBtn.setAttribute('aria-pressed', filter === 'CADUCADA' ? 'true' : 'false');
    const lbl = document.createElement('span');
    lbl.textContent = 'Caducadas recientes';
    if (recentExpiredList.length > 0) {
      const cnt = document.createElement('span');
      cnt.className = 'filter-pill-count';
      cnt.textContent = String(recentExpiredList.length);
      recentExpiredBtn.replaceChildren(lbl, cnt);
    } else {
      recentExpiredBtn.replaceChildren(lbl);
    }
  }
  const mailErrorCount = historyBookings.filter((b) => b.mail_status === 'ERROR').length;
  const mailOnlyBtn = $('historyMailErrorOnlyBtn');
  if (mailOnlyBtn) {
    mailOnlyBtn.hidden = mailErrorCount === 0 && filter !== 'MAIL_ERROR';
    mailOnlyBtn.setAttribute('aria-pressed', filter === 'MAIL_ERROR' ? 'true' : 'false');
    mailOnlyBtn.textContent = mailErrorCount > 0 ? `Errores de correo (${mailErrorCount})` : 'Errores de correo';
  }

  const resendableFailed = filtered.filter(
    (b) => b.mail_status === 'ERROR' && !inFlightMailIds.has(b.id) && isValidUgrEmail(b.requester_email)
  );
  const resendAllBtn = $('resendAllFailedBtn');
  if (resendAllBtn) {
    resendAllBtn.hidden = resendableFailed.length < 2;
    resendAllBtn.textContent = `Reenviar todos (${resendableFailed.length})`;
  }

  const moreWrap = $('historyMoreWrap');
  const moreBtn = $('historyLoadMoreBtn');
  const hasMore = filtered.length > list.length;
  if (moreWrap && moreBtn) {
    moreWrap.hidden = !hasMore;
    const remaining = filtered.length - list.length;
    moreBtn.textContent = `Mostrar ${Math.min(HISTORY_PAGE_SIZE, remaining)} más (quedan ${remaining})`;
  }

  $('historySummary').textContent = hasMore
    ? `Mostrando ${list.length} de ${filtered.length} registros`
    : filtered.length === historyBookings.length
      ? `${filtered.length} ${filtered.length === 1 ? 'registro' : 'registros'}`
      : `${filtered.length} de ${historyBookings.length} registros`;

  if (!list.length) {
    if (moreWrap) moreWrap.hidden = true;
    renderEmpty(
      box,
      'No hay registros que coincidan',
      'Prueba a cambiar los filtros de periodo, día, laboratorio o estado.',
      hasFilters ? 'Limpiar filtros' : '',
      hasFilters ? clearHistoryFilters : null
    );
    return;
  }

  const showAgendaSections =
    sortKey === 'AGENDA' &&
    historyPeriodFilter === 'ALL' &&
    !exactDate &&
    list.some((b) => String(b.booking_date || '') >= today) &&
    list.some((b) => String(b.booking_date || '') < today);
  const upcomingFilteredCount = showAgendaSections
    ? filtered.filter((b) => String(b.booking_date || '') >= today).length
    : 0;
  const pastFilteredCount = showAgendaSections ? filtered.length - upcomingFilteredCount : 0;
  let currentSection = '';

  for (const b of list) {
    if (showAgendaSections) {
      const nextSection = String(b.booking_date || '') >= today ? 'upcoming' : 'past';
      if (nextSection !== currentSection) {
        currentSection = nextSection;
        box.appendChild(
          createHistoryGroupDivider(
            nextSection === 'upcoming' ? 'Próximas y hoy' : 'Anteriores',
            nextSection === 'upcoming' ? upcomingFilteredCount : pastFilteredCount
          )
        );
      }
    }

    const row = document.createElement('article');
    row.className = 'admin-row admin-row-history';
    row.dataset.bookingId = b.id;
    const recentExpired = isRecentExpiredBooking(b, today);
    if (recentExpired) row.dataset.recentExpired = 'true';

    const when = buildBookingRowWhen(b, today);
    const status = buildBookingRowStatus(b, {
      showMailException: true,
      isRecentExpired: recentExpired,
    });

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

    const showHistoryNote =
      Boolean(b.review_note) &&
      !(
        isBookingWithdrawnByRequester(b) &&
        String(b.review_note).trim() === WITHDRAWN_BY_REQUESTER_NOTE
      );
    if (showHistoryNote) {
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

    const historyMailto = createBookingMailtoLink(b);
    if (historyMailto) actions.appendChild(historyMailto);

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
            detail: translateAdminError(err, 'No se pudo cancelar la reserva.'),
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

function updateBlockOverlapWarning() {
  const box = $('blockOverlapWarning');
  if (!box) return;
  const target = $('blockTarget')?.value || '';
  const start = $('blockStart')?.value || '';
  const end = $('blockEnd')?.value || '';
  const frequency = $('blockRepeat')?.value || 'none';
  if (!target || !start || !end || end <= start) {
    box.hidden = true;
    return;
  }
  const dates =
    frequency === 'none'
      ? [$('blockDate')?.value || ''].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      : computeCurrentBlockRecurrence().dates;
  if (!dates.length) {
    box.hidden = true;
    return;
  }
  const dateSet = new Set(dates);
  const overlapping = historyBookings.filter((b) => {
    if (b.status !== 'APROBADA') return false;
    if (!dateSet.has(b.booking_date)) return false;
    if (getBookingRoomKey(b) !== target) return false;
    const bStart = shortTime(b.start_time);
    const bEnd = shortTime(b.end_time);
    return start < bEnd && bStart < end;
  });
  if (!overlapping.length) {
    box.hidden = true;
    return;
  }
  const sample = overlapping
    .slice(0, 2)
    .map((b) => `${b.requester_name || 'reserva'} (${formatDateShortEs(b.booking_date)}, ${shortTime(b.start_time)}–${shortTime(b.end_time)})`)
    .join('; ');
  const extra = overlapping.length > 2 ? ` y ${overlapping.length - 2} más` : '';
  box.textContent = `Atención: coincide con ${overlapping.length} ${overlapping.length === 1 ? 'reserva aprobada' : 'reservas aprobadas'} (${sample}${extra}). Las reservas aprobadas no se cancelan automáticamente.`;
  box.hidden = false;
}

function setBlocksSubView(view) {
  blocksSubView = view === 'holidays' ? 'holidays' : 'blocks';
  $('blocksSubBlocksBtn')?.setAttribute('aria-pressed', blocksSubView === 'blocks' ? 'true' : 'false');
  $('blocksSubHolidaysBtn')?.setAttribute('aria-pressed', blocksSubView === 'holidays' ? 'true' : 'false');
  if ($('blocksSubpanelBlocks')) $('blocksSubpanelBlocks').hidden = blocksSubView !== 'blocks';
  if ($('blocksSubpanelHolidays')) $('blocksSubpanelHolidays').hidden = blocksSubView !== 'holidays';
  if ($('toggleNewBlockBtn')) $('toggleNewBlockBtn').hidden = blocksSubView !== 'blocks';
}

function toggleNewBlockSheet(open) {
  const sheet = $('newBlockSheet');
  const toggleBtn = $('toggleNewBlockBtn');
  if (!sheet) return;
  const shouldOpen = open !== undefined ? Boolean(open) : sheet.hidden;
  sheet.hidden = !shouldOpen;
  if (toggleBtn) {
    toggleBtn.textContent = shouldOpen ? 'Ocultar formulario' : '+ Nuevo bloqueo';
    toggleBtn.classList.toggle('primary', !shouldOpen);
  }
  if (shouldOpen) {
    updateBlockOverlapWarning();
    $('blockTarget')?.focus();
  }
}

function buildSingleBlockRow(bl, activeBlocks, seriesTotal, box) {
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
        detail: translateAdminError(delErr, 'No se pudo eliminar el bloqueo.'),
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
      activeBlocksList = activeBlocksList.filter((item) => item.id !== bl.id);
      activeBlocksCount = activeBlocksList.length;
      updateKpis({ animate: true });
      $('blocksListSummary').textContent =
        activeBlocksCount === 0
          ? ''
          : `${activeBlocksCount} ${activeBlocksCount === 1 ? 'bloqueo activo' : 'bloqueos activos'}`;
      if ($('blocksSubBlocksBtn')) {
        $('blocksSubBlocksBtn').textContent = `Bloqueos activos (${activeBlocksCount})`;
      }
      if (activeBlocksCount === 0) {
        renderEmpty(
          box,
          'No hay bloqueos programados',
          'Pulsa «+ Nuevo bloqueo» para retirar una sala o varias plazas de la disponibilidad.',
          '+ Nuevo bloqueo',
          () => toggleNewBlockSheet(true)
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
  return row;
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
      `${translateAdminError(error)} Pulsa «Actualizar» para reintentarlo.`
    );
    return;
  }

  const activeBlocks = (data || []).filter((bl) => isBlockActive(bl));
  activeBlocksList = activeBlocks;
  activeBlocksCount = activeBlocks.length;
  updateKpis();
  $('blocksListSummary').textContent =
    activeBlocksCount === 0
      ? ''
      : `${activeBlocksCount} ${activeBlocksCount === 1 ? 'bloqueo activo' : 'bloqueos activos'}`;
  if ($('blocksSubBlocksBtn')) {
    $('blocksSubBlocksBtn').textContent = `Bloqueos activos (${activeBlocksCount})`;
  }

  if (!activeBlocks.length) {
    renderEmpty(
      box,
      'No hay bloqueos programados',
      'Pulsa «+ Nuevo bloqueo» para retirar una sala o varias plazas de la disponibilidad.',
      '+ Nuevo bloqueo',
      () => toggleNewBlockSheet(true)
    );
    return;
  }

  const seriesGroups = new Map();
  for (const bl of activeBlocks) {
    if (bl.series_id) {
      const list = seriesGroups.get(bl.series_id) || [];
      list.push(bl);
      seriesGroups.set(bl.series_id, list);
    }
  }

  const renderedSeries = new Set();
  for (const bl of activeBlocks) {
    const group = bl.series_id ? seriesGroups.get(bl.series_id) : null;
    if (group && group.length > 1) {
      if (renderedSeries.has(bl.series_id)) continue;
      renderedSeries.add(bl.series_id);

      const first = group[0];
      const last = group[group.length - 1];
      const details = document.createElement('details');
      details.className = 'block-series-group';
      details.dataset.blockId = first.id;
      details.dataset.blockDate = first.block_date;

      const summary = document.createElement('summary');
      summary.className = 'block-series-summary';

      const copy = document.createElement('div');
      copy.className = 'block-row-copy';
      const head = document.createElement('div');
      head.className = 'block-row-head';
      const title = document.createElement('strong');
      title.textContent = getBlockTargetText(first);
      const range = document.createElement('span');
      range.className = 'admin-row-schedule';
      range.textContent = `${formatDateShortEs(first.block_date)} al ${formatDateShortEs(last.block_date)}, ${shortTime(first.start_time)}–${shortTime(first.end_time)}`;
      const tag = document.createElement('span');
      tag.className = 'block-series-tag';
      tag.textContent = `Serie (${group.length} fechas)`;
      head.append(title, range, tag);

      const sub = document.createElement('span');
      sub.className = 'muted';
      sub.textContent = first.reason || 'Sin motivo especificado';
      copy.append(head, sub);

      const groupActions = document.createElement('div');
      groupActions.className = 'block-row-actions';
      const editSeriesBtn = document.createElement('button');
      editSeriesBtn.type = 'button';
      editSeriesBtn.textContent = 'Editar serie';
      editSeriesBtn.addEventListener('click', (event) => {
        event.preventDefault();
        openEditBlockDialog(first, {
          seriesTotal: group.length,
          remainingInSeries: group.length,
          seriesLastDate: last.block_date,
        });
      });
      const delSeriesBtn = document.createElement('button');
      delSeriesBtn.type = 'button';
      delSeriesBtn.className = 'danger';
      delSeriesBtn.textContent = 'Eliminar serie';
      delSeriesBtn.addEventListener('click', async (event) => {
        event.preventDefault();
        const choice = await openConfirmDeleteDialog({
          title: 'Eliminar serie completa',
          entries: [
            ['Espacio', getBlockTargetText(first)],
            ['Fechas', `${formatDateShortEs(first.block_date)} al ${formatDateShortEs(last.block_date)} (${group.length} fechas)`],
            ['Horario', `${shortTime(first.start_time)}–${shortTime(first.end_time)}`],
            ['Motivo', first.reason || 'Sin motivo especificado'],
          ],
          body: 'Todas las fechas activas de esta serie volverán a quedar disponibles para reservas.',
          keepLabel: 'Mantener serie',
          confirmLabel: `Eliminar las ${group.length} fechas`,
        });
        if (!choice) return;
        delSeriesBtn.disabled = true;
        delSeriesBtn.setAttribute('aria-busy', 'true');
        const { error: delErr } = await supabase
          .from('blocks')
          .delete()
          .eq('series_id', first.series_id)
          .gte('block_date', first.block_date);
        if (delErr) {
          delSeriesBtn.disabled = false;
          delSeriesBtn.removeAttribute('aria-busy');
          showToast('No se pudo eliminar la serie', {
            detail: translateAdminError(delErr),
            kind: 'error',
            duration: 0,
          });
          return;
        }
        await renderBlocks();
        showToast(`Eliminados ${group.length} bloqueos de la serie`, { kind: 'ok' });
      });
      groupActions.append(editSeriesBtn, delSeriesBtn);
      summary.append(copy, groupActions);

      const children = document.createElement('div');
      children.className = 'block-series-children';
      for (const item of group) {
        children.appendChild(buildSingleBlockRow(item, activeBlocks, group.length, box));
      }

      details.append(summary, children);
      box.appendChild(details);
    } else {
      box.appendChild(buildSingleBlockRow(bl, activeBlocks, 0, box));
    }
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
    .limit(150);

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
    count === 0 ? '' : `${count} ${count === 1 ? 'festivo próximo' : 'festivos próximos'}`;
  if ($('blocksSubHolidaysBtn')) {
    $('blocksSubHolidaysBtn').textContent = count > 0 ? `Festivos (${count})` : 'Festivos';
  }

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
  if (pendingUndoCommits.size > 0) {
    await flushPendingUndoCommits();
  }
  const today = formatMadridToday();
  const [pendingRes, upcomingRes, pastRes, staffRes, avatarsRes] = await Promise.all([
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
      .gte('booking_date', today)
      .order('booking_date', { ascending: true })
      .order('start_time', { ascending: true }),
    supabase
      .from('bookings')
      .select('*')
      .neq('status', 'PENDIENTE')
      .lt('booking_date', today)
      .order('booking_date', { ascending: false })
      .order('start_time', { ascending: false })
      .limit(250),
    supabase.from('staff_users').select('email, display_name'),
    supabase.rpc('get_requester_avatars'),
  ]);

  if (pendingRes.error || upcomingRes.error || pastRes.error) {
    const err = pendingRes.error || upcomingRes.error || pastRes.error;
    setStatus(
      `No se pudieron cargar las solicitudes (${translateAdminError(err)}). Pulsa «Actualizar».`,
      'error'
    );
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

  const mergedHistory = new Map();
  for (const item of [...(upcomingRes.data || []), ...(pastRes.data || [])]) {
    if (item?.id) mergedHistory.set(item.id, item);
  }

  pendingBookings = pendingRes.data || [];
  historyBookings = Array.from(mergedHistory.values());
  lastRefreshAt = Date.now();
  updateKpis();
  renderPending();
  renderHistory();
  await Promise.all([renderBlocks(), renderHolidays()]);

  const refreshBtn = $('refreshAll');
  if (refreshBtn) {
    const updatedText = `Actualizado a las ${madridClock.format(new Date())}`;
    refreshBtn.title = updatedText;
    refreshBtn.setAttribute('aria-label', `Actualizar (${updatedText.toLowerCase()})`);
  }
  if (statusMessage) setStatus(statusMessage, statusKind);
  if (deepLinkBookingId) {
    await handleDeepLinkBooking();
  }
  if (pendingRequesterProfileEmail) {
    const email = pendingRequesterProfileEmail;
    pendingRequesterProfileEmail = '';
    openRequesterProfile(email);
  }
}

function scrollRowIntoViewIfNeeded(row) {
  if (!row || typeof row.getBoundingClientRect !== 'function') return;
  const rect = row.getBoundingClientRect();
  if (rect.top < 80 || rect.bottom > window.innerHeight) {
    row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

async function handleDeepLinkBooking() {
  const targetId = deepLinkBookingId;
  deepLinkBookingId = '';
  clearPendingDeepLinkBooking();
  if (!targetId || !SAFE_BOOKING_ID_RE.test(targetId)) return;

  let pendingMatch = pendingBookings.find((b) => b?.id === targetId) || null;
  let historyMatch = pendingMatch ? null : historyBookings.find((b) => b?.id === targetId) || null;

  if (!pendingMatch && !historyMatch && supabase && UUID_BOOKING_ID_RE.test(targetId)) {
    const { data, error } = await supabase
      .from('bookings')
      .select('*')
      .eq('id', targetId)
      .maybeSingle();
    if (!error && data?.id) {
      if (data.status === 'PENDIENTE') {
        pendingBookings = [data, ...pendingBookings];
        pendingMatch = data;
      } else {
        historyBookings = [data, ...historyBookings];
        historyMatch = data;
      }
      updateKpis();
    }
  }

  if (pendingMatch) {
    pendingRoomFilter = 'ALL';
    selectTab('pending');
    renderPending();
    const selector = `[data-booking-id="${pendingMatch.id}"]`;
    const row = $('pendingList')?.querySelector(selector);
    scrollRowIntoViewIfNeeded(row);
    flashRowHighlight($('pendingList'), selector);
    return;
  }

  if (historyMatch) {
    const label = formatBookingResourceLabel(historyMatch);
    const dateLabel = formatDateShortEs(historyMatch.booking_date);
    const slotLabel = `${shortTime(historyMatch.start_time)}–${shortTime(historyMatch.end_time)}`;
    const requester = historyMatch.requester_name || 'la persona solicitante';
    if (isBookingWithdrawnByRequester(historyMatch)) {
      const when = formatCreatedShort(historyMatch.reviewed_at);
      markRecentWithdrawnSeen([historyMatch]);
      renderRecentWithdrawnNotice();
      setStatus(
        `La solicitud de ${requester} (${label}, ${dateLabel}, ${slotLabel}) fue retirada por el solicitante${when ? ` el ${when}` : ''}. No requiere ninguna acción.`,
        'info'
      );
    } else {
      const detail =
        formatReviewerAttribution(historyMatch, staffDirectory) ||
        STATUS_LABELS[historyMatch.status] ||
        historyMatch.status;
      setStatus(
        `La solicitud de ${requester} (${label}, ${dateLabel}, ${slotLabel}) ya está resuelta (${detail}).`,
        'info'
      );
    }
    $('statusFilter').value = 'ALL';
    $('historyRoomFilter').value = getBookingRoomKey(historyMatch);
    historyPeriodFilter = 'ALL';
    setHistoryExactDate(historyMatch.booking_date);
    updateHistoryPeriodButtons();
    $('historySearch').value = '';
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    selectTab('history');
    renderHistory();
    const selector = `[data-booking-id="${historyMatch.id}"]`;
    const row = $('historyList')?.querySelector(selector);
    scrollRowIntoViewIfNeeded(row);
    flashRowHighlight($('historyList'), selector);
    return;
  }

  setStatus('No se ha encontrado la solicitud indicada en el enlace.', 'info');
}

let checkSessionSeq = 0;
let activeCheckEmail = '';
let verifiedStaffEmail = '';

function updateStaffIdentityUi(displayName, email, user) {
  $('staffName').textContent = displayName;
  $('staffAccount').textContent = email;
  if ($('staffMenuName')) $('staffMenuName').textContent = displayName;
  if ($('staffMenuAccount')) $('staffMenuAccount').textContent = email;
  renderUserAvatar($('staffAvatarSlot'), $('staffAvatarFallback'), {
    avatarUrl: getSafeGoogleAvatarUrl(user),
    name: displayName,
    email,
  });
}

// La preferencia se lee aparte del control de acceso: si falla, solo se oculta la casilla.
async function loadClosureAlertsPref(email) {
  const box = $('closureAlertsPref');
  const toggle = $('closureAlertsToggle');
  if (!box || !toggle) return;
  box.hidden = true;
  const { data, error } = await supabase
    .from('staff_users')
    .select('notify_during_closures')
    .eq('email', email)
    .maybeSingle();
  if (error || !data || email !== currentUserEmail) return;
  toggle.checked = data.notify_during_closures === true;
  box.hidden = false;
}

$('closureAlertsToggle')?.addEventListener('change', async (event) => {
  const toggle = event.currentTarget;
  const enabled = toggle.checked;
  toggle.disabled = true;
  const { data, error } = await supabase.rpc('set_my_closure_alerts', { p_enabled: enabled });
  toggle.disabled = false;
  if (error || data !== enabled) {
    toggle.checked = !enabled;
    showToast('No se pudo guardar la preferencia', {
      detail: error ? translateAdminError(error) : 'Vuelve a intentarlo.',
      kind: 'error',
    });
    return;
  }
  showToast(enabled ? 'Avisos activados durante los cierres' : 'Avisos desactivados durante los cierres', {
    kind: 'ok',
  });
});

function revealAdminWorkspace(displayName, email, user) {
  $('loginSection').hidden = true;
  $('adminPanel').hidden = false;
  $('topbarStaffActions').hidden = false;
  updateStaffIdentityUi(displayName, email, user);
  loadClosureAlertsPref(email);
  const defaultWeekday = normalizeToWeekday(formatMadridToday(), 1);
  $('blockDate').value = defaultWeekday;
  blockDatePicker.sync();
  syncRepeatWeekdayWithStartDate({ force: true });
  updateBlockRepeatUi();
  if ($('holidayDate')) {
    $('holidayDate').value = defaultWeekday;
    holidayDatePicker.sync();
  }
  selectTab(activeTab);
}

async function checkSession({ force = false } = {}) {
  const seq = ++checkSessionSeq;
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
  if (seq !== checkSessionSeq) return;
  if (!session?.user?.email) {
    systemStatus.reset();
    requesterAvatars = {};
    currentUserEmail = '';
    activeCheckEmail = '';
    verifiedStaffEmail = '';
    clearStaffHintEmail();
    googleStaffLoginGuard.clear();
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = false;
    $('adminPanel').hidden = true;
    if (abandonedGoogleSignIn) {
      abandonedGoogleSignIn = false;
      setStatus(
        'No se completó el inicio de sesión con Google. Vuelve a pulsar «Entrar con Google» para intentarlo de nuevo.',
        'info'
      );
    }
    return;
  }
  abandonedGoogleSignIn = false;

  const sessionEmail = session.user.email.trim().toLowerCase();
  if (!force && verifiedStaffEmail === sessionEmail && !$('adminPanel').hidden) {
    return;
  }
  if (currentUserEmail !== sessionEmail) systemStatus.reset();
  currentUserEmail = sessionEmail;
  if (!isValidGoUgrEmail(currentUserEmail)) {
    await supabase.auth.signOut();
    if (seq !== checkSessionSeq) return;
    currentUserEmail = '';
    activeCheckEmail = '';
    verifiedStaffEmail = '';
    clearStaffHintEmail();
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = false;
    $('adminPanel').hidden = true;
    setStatus(
      'El acceso está restringido a cuentas institucionales de Google (@go.ugr.es) autorizadas como personal. Selecciona tu cuenta @go.ugr.es.',
      'error'
    );
    return;
  }

  activeCheckEmail = currentUserEmail;
  const optimisticStaff = readStaffHintEmail() === currentUserEmail;
  const initialDisplayName = getGoogleIdentityDisplayName(session.user) || currentUserEmail;
  const staffQuery = supabase
    .from('staff_users')
    .select('email, display_name')
    .eq('email', currentUserEmail)
    .maybeSingle();

  if (optimisticStaff) {
    revealAdminWorkspace(initialDisplayName, currentUserEmail, session.user);
    const [{ data: staffRow, error }] = await Promise.all([staffQuery, refreshData()]);
    if (seq !== checkSessionSeq) return;
    if (error || !staffRow) {
      systemStatus.reset();
      activeCheckEmail = '';
      verifiedStaffEmail = '';
      clearStaffHintEmail();
      $('topbarStaffActions').hidden = true;
      $('loginSection').hidden = false;
      $('adminPanel').hidden = true;
      setStatus(
        `La cuenta ${currentUserEmail} no está autorizada como personal de revisión. Si quieres reservar un laboratorio, vuelve al portal de reservas, o inicia sesión con una cuenta de personal.`,
        'error'
      );
      return;
    }
    verifiedStaffEmail = currentUserEmail;
    writeStaffHintEmail(currentUserEmail);
    const resolvedName = staffRow.display_name || initialDisplayName;
    if (resolvedName !== initialDisplayName) {
      updateStaffIdentityUi(resolvedName, currentUserEmail, session.user);
    }
    return;
  }

  const { data: staffRow, error } = await staffQuery;
  if (seq !== checkSessionSeq) return;

  if (error || !staffRow) {
    systemStatus.reset();
    activeCheckEmail = '';
    verifiedStaffEmail = '';
    clearStaffHintEmail();
    $('topbarStaffActions').hidden = true;
    $('loginSection').hidden = false;
    $('adminPanel').hidden = true;
    setStatus(
      `La cuenta ${currentUserEmail} no está autorizada como personal de revisión. Si quieres reservar un laboratorio, vuelve al portal de reservas, o inicia sesión con una cuenta de personal.`,
      'error'
    );
    return;
  }

  verifiedStaffEmail = currentUserEmail;
  writeStaffHintEmail(currentUserEmail);
  const displayName = staffRow.display_name || initialDisplayName;
  revealAdminWorkspace(displayName, currentUserEmail, session.user);
  await refreshData();
}

let abandonedGoogleSignIn = useDirectGoogle && !googleCallback && consumeAbandonedGoogleSignIn();

const googleStaffLoginGuard = createGoogleSignInGuard({
  button: $('googleStaffLoginBtn'),
  onReset: ({ message, kind }) => setStatus(message, kind),
});

$('googleStaffLoginBtn').addEventListener('click', async () => {
  if (!configured) return;
  googleStaffLoginGuard.begin();
  setStatus('Redirigiendo a Google (@go.ugr.es)…', 'info');
  if (useDirectGoogle) {
    try {
      await startGoogleSignIn({
        clientId: CONFIG.GOOGLE_CLIENT_ID,
        hostedDomain: CONFIG.GOOGLE_HOSTED_DOMAIN || 'go.ugr.es',
      });
    } catch (err) {
      googleStaffLoginGuard.clear();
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
    googleStaffLoginGuard.clear();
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
    updateBlockOverlapWarning();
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
    updateBlockOverlapWarning();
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
  toggleNewBlockSheet(false);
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
  await flushPendingUndoCommits();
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
  if (isMultiSeries) {
    $('editBlockScopeSingle')?.focus();
  } else {
    $('editBlockStart')?.focus();
  }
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
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    if (activeTab === 'system') {
      const ok = await systemStatus.refresh();
      if (ok) showToast('Estado del sistema actualizado', { kind: 'info', duration: 2600 });
      return;
    }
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

for (const btn of document.querySelectorAll('[data-email-mode]')) {
  btn.addEventListener('click', () => {
    setPreferredEmailMode(btn.dataset.emailMode);
  });
}
syncEmailModeButtons();

$('pendingSortFilter')?.addEventListener('change', () => {
  syncAdminUrl();
  renderPending();
});

for (const btn of document.querySelectorAll('[data-history-period]')) {
  btn.addEventListener('click', () => {
    setHistoryPeriod(btn.dataset.historyPeriod);
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    syncKpiActiveState();
    syncAdminUrl();
    renderHistory();
  });
}

for (const id of ['statusFilter', 'historyRoomFilter', 'historyDateFilter', 'historySortFilter']) {
  $(id)?.addEventListener('change', () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    syncKpiActiveState();
    syncAdminUrl();
    renderHistory();
  });
}

let historySearchTimer = null;
$('historySearch').addEventListener('input', () => {
  clearTimeout(historySearchTimer);
  historySearchTimer = window.setTimeout(() => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    syncAdminUrl();
    renderHistory();
  }, 150);
});

$('pendingExpiredOpenBtn')?.addEventListener('click', () => {
  openRecentExpiredInHistory();
});

$('pendingExpiredDismissBtn')?.addEventListener('click', () => {
  const recent = getRecentExpiredBookings(historyBookings, formatMadridToday());
  markRecentExpiredSeen(recent);
  renderRecentExpiredNotice();
});

$('pendingWithdrawnOpenBtn')?.addEventListener('click', () => {
  openRecentWithdrawnInHistory();
});

$('pendingWithdrawnDismissBtn')?.addEventListener('click', () => {
  const recent = getRecentWithdrawnBookings(historyBookings);
  markRecentWithdrawnSeen(recent, recent);
  renderRecentWithdrawnNotice();
});

$('historyRecentExpiredBtn')?.addEventListener('click', () => {
  const active = $('statusFilter').value === 'CADUCADA';
  $('statusFilter').value = active ? 'ALL' : 'CADUCADA';
  if (!active) {
    const recent = getRecentExpiredBookings(historyBookings, formatMadridToday());
    markRecentExpiredSeen(recent);
    renderRecentExpiredNotice();
    setHistoryPeriod('ALL');
    if ($('historySortFilter')) $('historySortFilter').value = 'RECENT_REVIEW';
  }
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  syncKpiActiveState();
  syncAdminUrl();
  renderHistory();
});

$('historyMailErrorOnlyBtn')?.addEventListener('click', () => {
  const active = $('statusFilter').value === 'MAIL_ERROR';
  $('statusFilter').value = active ? 'ALL' : 'MAIL_ERROR';
  historyVisibleLimit = HISTORY_PAGE_SIZE;
  syncKpiActiveState();
  syncAdminUrl();
  renderHistory();
});

$('resendAllFailedBtn')?.addEventListener('click', () => {
  const targets = lastFilteredHistory.filter(
    (b) => b.mail_status === 'ERROR' && !inFlightMailIds.has(b.id) && isValidUgrEmail(b.requester_email)
  );
  if (!targets.length) return;
  for (const b of targets) {
    scheduleStandardMailNotification(b, {
      decision: b.status,
      title: formatBookingToastTitle('Reenvío de correo', b),
    });
  }
});

$('historyLoadMoreBtn')?.addEventListener('click', () => {
  historyVisibleLimit += HISTORY_PAGE_SIZE;
  renderHistory();
});

$('blocksSubBlocksBtn')?.addEventListener('click', () => setBlocksSubView('blocks'));
$('blocksSubHolidaysBtn')?.addEventListener('click', () => setBlocksSubView('holidays'));
$('toggleNewBlockBtn')?.addEventListener('click', () => toggleNewBlockSheet());
$('cancelNewBlockBtn')?.addEventListener('click', () => toggleNewBlockSheet(false));

for (const id of ['blockTarget', 'blockDate', 'blockStart', 'blockEnd', 'blockRepeat', 'blockRepeatUntil']) {
  $(id)?.addEventListener('change', () => updateBlockOverlapWarning());
}

const openHelpDialog = () => $('adminHelpDialog')?.showModal();
$('railHelpBtn')?.addEventListener('click', openHelpDialog);
$('mobileHelpBtn')?.addEventListener('click', openHelpDialog);
$('closeAdminHelpBtn')?.addEventListener('click', () => $('adminHelpDialog')?.close());

let kbActiveRowId = '';
function getActiveTabRows() {
  const containerId = activeTab === 'pending' ? 'pendingList' : activeTab === 'history' ? 'historyList' : '';
  if (!containerId) return [];
  return Array.from($(containerId)?.querySelectorAll('.admin-row:not([data-exiting="true"])') || []);
}

function setKbActiveRow(row) {
  for (const el of document.querySelectorAll('.admin-row[data-kb-active="true"]')) {
    delete el.dataset.kbActive;
  }
  if (!row) {
    kbActiveRowId = '';
    return;
  }
  row.dataset.kbActive = 'true';
  kbActiveRowId = row.dataset.bookingId || '';
  if (typeof row.scrollIntoView === 'function') {
    row.scrollIntoView({ block: 'nearest' });
  }
}

document.addEventListener('keydown', (event) => {
  if ($('adminPanel')?.hidden) return;
  if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'n') {
    if (toasts.focusFirst()) event.preventDefault();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (document.querySelector('dialog[open]')) return;
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target?.isContentEditable
  ) {
    return;
  }

  const key = event.key;
  if (key === '?') {
    event.preventDefault();
    openHelpDialog();
    return;
  }
  if (key === '1' || key === '2' || key === '3' || key === '4') {
    event.preventDefault();
    selectTab(VALID_TABS[Number(key) - 1]);
    return;
  }
  if (key === 'n') {
    event.preventDefault();
    const editor = ensureBookingEditor();
    if (editor) editor.openCreate({ date: formatMadridToday() });
    return;
  }
  if (key === '/') {
    event.preventDefault();
    if (activeTab !== 'history') selectTab('history');
    $('historySearch')?.focus();
    return;
  }
  if (key === 'j' || key === 'k') {
    const rows = getActiveTabRows();
    if (!rows.length) return;
    event.preventDefault();
    const curIdx = rows.findIndex((r) => r.dataset.bookingId === kbActiveRowId);
    const nextIdx =
      key === 'j'
        ? curIdx < 0
          ? 0
          : Math.min(rows.length - 1, curIdx + 1)
        : curIdx <= 0
          ? 0
          : curIdx - 1;
    setKbActiveRow(rows[nextIdx]);
    return;
  }
  if (key === 'a' || key === 'e' || key === 'r') {
    const rows = getActiveTabRows();
    if (!rows.length) return;
    const row = rows.find((r) => r.dataset.bookingId === kbActiveRowId) || rows[0];
    if (!row) return;
    setKbActiveRow(row);
    if (key === 'a' && activeTab === 'pending') {
      const btn = row.querySelector('[data-action="approve"]:not(:disabled)');
      if (btn instanceof HTMLElement) {
        event.preventDefault();
        btn.click();
      }
    } else if (key === 'e') {
      const btn =
        row.querySelector('[data-action="edit"]:not(:disabled)') ||
        Array.from(row.querySelectorAll('button:not(:disabled)')).find((b) =>
          b.textContent === 'Editar' || b.textContent === 'Reabrir y editar'
        );
      if (btn instanceof HTMLElement) {
        event.preventDefault();
        btn.click();
      }
    } else if (key === 'r') {
      const btn =
        row.querySelector('[data-action="reject"]:not(:disabled)') ||
        Array.from(row.querySelectorAll('button.danger:not(:disabled)')).find((b) =>
          b.textContent === 'Cancelar reserva'
        );
      if (btn instanceof HTMLElement) {
        event.preventDefault();
        btn.click();
      }
    }
  }
});

$('clearHistoryFiltersBtn')?.addEventListener('click', clearHistoryFilters);

$('exportHistoryBtn')?.addEventListener('click', () => {
  if (!lastFilteredHistory.length) return;
  const csv = buildBookingsCsv(lastFilteredHistory, staffDirectory, {
    emailMode: preferredEmailMode,
  });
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

$('mailErrorsAlertBtn')?.addEventListener('click', () => {
  openHistoryMailErrors();
});

historyDatePicker = enhanceDateInput($('historyDateFilter'), {
  markWeekends: true,
  fullWidth: true,
  placeholder: 'Cualquier día',
  allowClear: true,
  getHolidays: () => activeHolidaysMap,
});

const blockDatePicker = enhanceDateInput($('blockDate'), {
  markWeekends: true,
  fullWidth: true,
  getHolidays: () => activeHolidaysMap,
});

const blockRepeatUntilPicker = enhanceDateInput($('blockRepeatUntil'), {
  markWeekends: true,
  fullWidth: true,
  getHolidays: () => activeHolidaysMap,
});

const editBlockDatePicker = enhanceDateInput($('editBlockDate'), {
  markWeekends: true,
  fullWidth: true,
  getHolidays: () => activeHolidaysMap,
});

const editBlockRepeatUntilPicker = enhanceDateInput($('editBlockRepeatUntil'), {
  markWeekends: true,
  fullWidth: true,
  getHolidays: () => activeHolidaysMap,
});

const holidayDatePicker = enhanceDateInput($('holidayDate'), {
  markWeekends: true,
  fullWidth: true,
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
  const form = event.currentTarget;
  const dateInput = $('holidayDate');
  const nameInput = $('holidayName');
  const date = dateInput?.value || '';
  const name = (nameInput?.value || '').trim();
  if (!date || name.length < 2) {
    nameInput?.setCustomValidity('Indica un nombre de al menos 2 caracteres.');
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector(':invalid');
      if (firstInvalid) {
        firstInvalid.dispatchEvent(new Event('invalid', { cancelable: true }));
        firstInvalid.focus();
      }
    }
    return;
  }
  nameInput?.setCustomValidity('');

  const existingHoliday = activeHolidaysMap[date];
  if (existingHoliday) {
    const confirmed = await openConfirmDeleteDialog({
      title: 'Sustituir festivo existente',
      entries: [
        ['Fecha', formatDateShortEs(date)],
        ['Festivo actual', existingHoliday],
        ['Nuevo nombre', name],
      ],
      body: 'Ya existe un festivo registrado en esa fecha. ¿Quieres sobrescribirlo con este festivo de la facultad?',
      keepLabel: 'Mantener actual',
      confirmLabel: 'Sobrescribir festivo',
    });
    if (!confirmed) return;
  }

  const btn = $('addHolidayBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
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
  btn.removeAttribute('aria-busy');
  if (error) {
    showToast('No se pudo guardar el festivo', {
      detail: translateAdminError(error, 'No se pudo guardar el festivo.'),
      kind: 'error',
      duration: 0,
    });
    return;
  }
  nameInput.value = '';
  await renderHolidays();
  showToast('Festivo guardado', {
    detail: `${formatDateShortEs(date)}, ${name}.`,
    kind: 'ok',
  });
});

$('holidayName')?.addEventListener('input', (event) => {
  event.currentTarget.setCustomValidity('');
});

readInitialAdminParams();
initDialogLightDismissFallback();
initAccessibleValidation();
initOfflineBanner({
  onOffline: () =>
    setStatus('Sin conexión a internet. Espera a recuperar la red antes de aprobar o editar reservas.', 'error'),
  onOnline: () => {
    setStatus('Conexión recuperada.', 'info');
    if (
      currentUserEmail &&
      inFlightBookings.size === 0 &&
      pendingUndoCommits.size === 0 &&
      !hasUnsavedAdminInput() &&
      !document.querySelector('dialog[open]')
    ) {
      refreshData();
    }
  },
});

if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      checkSession({ force: true });
    } else if (event === 'SIGNED_IN') {
      const nextEmail = (session?.user?.email || '').trim().toLowerCase();
      if (nextEmail && nextEmail !== verifiedStaffEmail && nextEmail !== activeCheckEmail) {
        checkSession();
      }
    }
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
