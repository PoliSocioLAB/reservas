// Editor flexible compartido de reservas para personal autorizado (panel de gestión y calendario).
// Solo se instancia tras verificar sesión de personal; conserjería jamás lo carga ni monta en el DOM.

import {
  ROOM_NAMES,
  isPooledRoom,
  isValidUgrEmail,
  getBookingRoomKey,
  getBookingSeatCount,
  findBookingOverlaps,
  translateAdminError,
  formatBookingResourceLabel,
  formatDateShortEs,
  formatMadridToday,
  addDays,
  parseUtcDate,
} from './shared.js';
import { enhanceDateInput } from './calendar-picker.js';

const ANY_EMAIL_REGEX = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export const EDITOR_ROOMS = [
  { key: 'RADIO', label: 'Laboratorio de radio', location: 'Planta 1, ala B' },
  { key: 'CUALITATIVO1', label: 'Laboratorio cualitativo 1', location: 'Planta 2, aula 27' },
  { key: 'CUALITATIVO2', label: 'Laboratorio cualitativo 2', location: 'Planta 2, aula 27' },
  { key: 'CUANTITATIVO', label: 'Laboratorio cuantitativo', location: 'Planta 2, aula 29' },
];

export const HALF_HOUR_STARTS = [];
export const HALF_HOUR_ENDS = [];
for (let mins = 8 * 60; mins <= 20 * 60 + 30; mins += 30) {
  HALF_HOUR_STARTS.push(formatMinutesToHm(mins));
}
for (let mins = 8 * 60 + 30; mins <= 21 * 60; mins += 30) {
  HALF_HOUR_ENDS.push(formatMinutesToHm(mins));
}

export function formatMinutesToHm(totalMins) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseHmToMinutes(hhmm) {
  const match = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function snapMinutes30(mins, minMins = 8 * 60, maxMins = 21 * 60) {
  const snapped = Math.round(mins / 30) * 30;
  return Math.max(minMins, Math.min(maxMins, snapped));
}

export function formatDurationSpanish(startHm, endHm) {
  const start = parseHmToMinutes(startHm);
  const end = parseHmToMinutes(endHm);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '';
  const diff = end - start;
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  if (h && m) return `${h} h ${m} min`;
  if (h) return `${h} h`;
  return `${m} min`;
}

export function isBookingNotEnded(booking, now = new Date()) {
  const dateIso = String(booking?.booking_date || booking?.date || '').trim();
  const endHm = String(booking?.end_time || booking?.endTime || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || !/^\d{2}:\d{2}$/.test(endHm)) return false;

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
  const todayIso = `${map.year}-${map.month}-${map.day}`;
  const rawHour = Number(map.hour);
  const nowHm = `${String(rawHour === 24 ? 0 : rawHour).padStart(2, '0')}:${map.minute}`;

  if (dateIso !== todayIso) return dateIso > todayIso;
  return endHm > nowHm;
}

export function isReopenableBookingStatus(status) {
  return ['RECHAZADA', 'CANCELADA', 'CADUCADA'].includes(String(status || '').toUpperCase());
}

export function buildSuggestedBookingNote({ original = null, next, isReopen = false }) {
  const roomMeta = EDITOR_ROOMS.find((r) => r.key === next.room);
  const roomName = roomMeta ? roomMeta.label : ROOM_NAMES[next.room] || next.room;
  const where = roomMeta ? `${roomName} (${roomMeta.location})` : roomName;
  const pooled = isPooledRoom(next.room);
  const seats = pooled ? Number(next.seatCount) || 1 : 1;
  const seatsSuffix = !pooled
    ? ''
    : seats === 10
      ? ', sala completa para docencia'
      : seats > 1
        ? `, ${seats} plazas`
        : ', 1 plaza';

  const dateLabel = next.date ? formatDateShortEs(next.date) : '';
  const timeLabel = `${next.startTime}–${next.endTime}`;

  if (!original) {
    return `Hemos registrado y confirmado tu reserva en el ${where}${seatsSuffix} para el ${dateLabel} (${timeLabel}).`;
  }

  const origRoom = getBookingRoomKey(original) || 'RADIO';
  const origDate = String(original.booking_date || '');
  const origStart = String(original.start_time || '').slice(0, 5);
  const origEnd = String(original.end_time || '').slice(0, 5);
  const changedRoom = origRoom !== next.room;
  const changedWhen = origDate !== next.date || origStart !== next.startTime || origEnd !== next.endTime;

  if (isReopen) {
    return `Hemos revisado y reabierto tu reserva en el ${where}${seatsSuffix} para el ${dateLabel} (${timeLabel}).`;
  }
  if (changedRoom && changedWhen) {
    return `Hemos actualizado tu reserva al ${where}${seatsSuffix} el ${dateLabel} (${timeLabel}).`;
  }
  if (changedWhen) {
    return `Hemos ajustado el horario de tu reserva al ${dateLabel} (${timeLabel}) en el ${where}${seatsSuffix}.`;
  }
  if (changedRoom) {
    return `Hemos reubicado tu reserva en el ${where}${seatsSuffix} para que dispongas del equipamiento adecuado.`;
  }
  return `Hemos actualizado y confirmado tu reserva en el ${where}${seatsSuffix} (${dateLabel}, ${timeLabel}).`;
}

export async function invokeNotifyBooking(supabase, bookingId, { syncOnly = false } = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (!accessToken) {
    throw new Error('La sesión ha caducado. Vuelve a iniciar sesión.');
  }
  const { data, error } = await supabase.functions.invoke('notify-booking', {
    headers: { Authorization: `Bearer ${accessToken}` },
    body: { bookingId, syncOnly },
  });
  if (error) {
    throw new Error(error.message || 'No se pudo completar el aviso o la sincronización.');
  }
  if (data && data.ok === false) {
    throw new Error(data.error || 'No se pudo completar el aviso o la sincronización.');
  }
  return data;
}

export function formatBookingMutationFeedback({
  actionLabel = 'Reserva guardada',
  resourceLabel = '',
  notifyEmail = true,
  notifyRes = null,
  notifyError = null,
}) {
  const where = resourceLabel ? ` en ${resourceLabel}` : '';
  if (notifyError) {
    return {
      message: `${actionLabel}${where}, pero falló ${notifyEmail ? 'el envío del correo' : 'la sincronización de la hoja'} (${notifyError.message}).`,
      kind: 'error',
    };
  }
  const sheet = notifyRes?.sheetSync;
  const sheetUpdated = sheet?.ok && ['inserted', 'updated', 'moved', 'deleted'].includes(sheet.action);
  const sheetFailed = sheet && !sheet.ok && !sheet.skipped;

  if (sheetFailed) {
    return {
      message: notifyEmail
        ? `${actionLabel}${where} y correo enviado, pero no se pudo actualizar la hoja de espacios (${sheet.error}).`
        : `${actionLabel}${where}, pero no se pudo actualizar la hoja de espacios (${sheet.error}).`,
      kind: 'error',
    };
  }
  if (notifyEmail) {
    return {
      message: sheetUpdated
        ? `${actionLabel}${where}, correo enviado y hoja de espacios actualizada.`
        : `${actionLabel}${where} y correo enviado al solicitante.`,
      kind: 'ok',
    };
  }
  return {
    message: sheetUpdated
      ? `${actionLabel}${where} (sin enviar correo) y hoja de espacios actualizada.`
      : `${actionLabel}${where} sin enviar correo al solicitante.`,
    kind: 'ok',
  };
}

function createSvgCloseIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  l1.setAttribute('x1', '6');
  l1.setAttribute('y1', '6');
  l1.setAttribute('x2', '18');
  l1.setAttribute('y2', '18');
  const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  l2.setAttribute('x1', '18');
  l2.setAttribute('y1', '6');
  l2.setAttribute('x2', '6');
  l2.setAttribute('y2', '18');
  svg.append(l1, l2);
  return svg;
}

function buildEditorDialogDom() {
  const existing = document.getElementById('staffBookingEditorDialog');
  if (existing) existing.remove();

  const dialog = document.createElement('dialog');
  dialog.id = 'staffBookingEditorDialog';
  dialog.className = 'request-dialog staff-editor-dialog';
  dialog.setAttribute('closedby', 'closerequest');
  dialog.setAttribute('aria-labelledby', 'staffEditorTitle');

  const head = document.createElement('div');
  head.className = 'dialog-head request-dialog-head';
  const title = document.createElement('h2');
  title.id = 'staffEditorTitle';
  title.textContent = 'Editar reserva';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'closeStaffEditorBtn';
  closeBtn.className = 'dialog-close';
  closeBtn.setAttribute('aria-label', 'Cerrar ventana');
  closeBtn.appendChild(createSvgCloseIcon());
  head.append(title, closeBtn);

  const summary = document.createElement('div');
  summary.id = 'staffEditorSummary';
  summary.className = 'dialog-space admin-dialog-summary';
  summary.hidden = true;

  const form = document.createElement('form');
  form.id = 'staffEditorForm';
  form.className = 'request-dialog-form staff-editor-form';
  form.noValidate = true;

  // Fila 1: Solicitante (Nombre + Correo UGR)
  const rowRequester = document.createElement('div');
  rowRequester.className = 'form-grid-2';

  const nameField = document.createElement('div');
  nameField.className = 'field';
  const nameLabel = document.createElement('label');
  nameLabel.htmlFor = 'editorRequesterName';
  nameLabel.textContent = 'Solicitante';
  const nameInput = document.createElement('input');
  nameInput.id = 'editorRequesterName';
  nameInput.name = 'requester_name';
  nameInput.type = 'text';
  nameInput.required = true;
  nameInput.minLength = 2;
  nameInput.maxLength = 120;
  nameInput.autocomplete = 'off';
  nameInput.placeholder = 'Persona o grupo que usará el laboratorio';
  nameField.append(nameLabel, nameInput);

  const emailField = document.createElement('div');
  emailField.className = 'field';
  const emailLabel = document.createElement('label');
  emailLabel.htmlFor = 'editorRequesterEmail';
  emailLabel.textContent = 'Correo (opcional)';
  const emailInput = document.createElement('input');
  emailInput.id = 'editorRequesterEmail';
  emailInput.name = 'requester_email';
  emailInput.type = 'email';
  emailInput.required = false;
  emailInput.autocomplete = 'off';
  emailInput.setAttribute('autocorrect', 'off');
  emailInput.setAttribute('autocapitalize', 'none');
  emailInput.spellcheck = false;
  emailInput.placeholder = 'usuario@go.ugr.es (o vacío)';
  emailField.append(emailLabel, emailInput);

  rowRequester.append(nameField, emailField);

  // Fila 2: Laboratorio + Plazas
  const rowRoom = document.createElement('div');
  rowRoom.className = 'form-grid-2';

  const roomField = document.createElement('div');
  roomField.className = 'field';
  const roomLabel = document.createElement('label');
  roomLabel.htmlFor = 'editorRoom';
  roomLabel.textContent = 'Laboratorio';
  const roomSelect = document.createElement('select');
  roomSelect.id = 'editorRoom';
  roomSelect.name = 'target_room';
  roomSelect.required = true;
  for (const room of EDITOR_ROOMS) {
    const opt = document.createElement('option');
    opt.value = room.key;
    opt.textContent = room.label;
    roomSelect.appendChild(opt);
  }
  roomField.append(roomLabel, roomSelect);

  const seatField = document.createElement('div');
  seatField.id = 'editorSeatCountField';
  seatField.className = 'field';
  seatField.hidden = true;
  const seatLabel = document.createElement('label');
  seatLabel.htmlFor = 'editorSeatCount';
  seatLabel.textContent = 'Plazas';
  const seatSelect = document.createElement('select');
  seatSelect.id = 'editorSeatCount';
  seatSelect.name = 'seat_count';
  for (let i = 1; i <= 10; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = i === 10 ? '10 plazas (sala completa)' : i === 1 ? '1 plaza' : `${i} plazas`;
    seatSelect.appendChild(opt);
  }
  seatField.append(seatLabel, seatSelect);

  rowRoom.append(roomField, seatField);

  // Fila 3: Fecha + Inicio + Fin (con etiqueta de duración en vivo)
  const rowSchedule = document.createElement('div');
  rowSchedule.className = 'staff-editor-schedule-grid';

  const dateField = document.createElement('div');
  dateField.className = 'field';
  const dateLabel = document.createElement('label');
  dateLabel.htmlFor = 'editorDate';
  dateLabel.textContent = 'Fecha';
  const dateInput = document.createElement('input');
  dateInput.id = 'editorDate';
  dateInput.name = 'booking_date';
  dateInput.type = 'date';
  dateInput.required = true;
  dateField.append(dateLabel, dateInput);

  const startField = document.createElement('div');
  startField.className = 'field';
  const startLabel = document.createElement('label');
  startLabel.htmlFor = 'editorStartTime';
  startLabel.textContent = 'Inicio';
  const startSelect = document.createElement('select');
  startSelect.id = 'editorStartTime';
  startSelect.name = 'start_time';
  startSelect.required = true;
  for (const hm of HALF_HOUR_STARTS) {
    const opt = document.createElement('option');
    opt.value = hm;
    opt.textContent = hm;
    startSelect.appendChild(opt);
  }
  startField.append(startLabel, startSelect);

  const endField = document.createElement('div');
  endField.className = 'field';
  const endHead = document.createElement('div');
  endHead.className = 'admin-field-head';
  const endLabel = document.createElement('label');
  endLabel.htmlFor = 'editorEndTime';
  endLabel.textContent = 'Fin';
  const durationBadge = document.createElement('span');
  durationBadge.id = 'editorDurationLabel';
  durationBadge.className = 'staff-editor-duration';
  endHead.append(endLabel, durationBadge);
  const endSelect = document.createElement('select');
  endSelect.id = 'editorEndTime';
  endSelect.name = 'end_time';
  endSelect.required = true;
  for (const hm of HALF_HOUR_ENDS) {
    const opt = document.createElement('option');
    opt.value = hm;
    opt.textContent = hm;
    endSelect.appendChild(opt);
  }
  endField.append(endHead, endSelect);

  rowSchedule.append(dateField, startField, endField);

  // Aviso de sala preseleccionada por sugerencia
  const suggestedBanner = document.createElement('div');
  suggestedBanner.id = 'editorSuggestedBanner';
  suggestedBanner.className = 'staff-editor-suggested';
  suggestedBanner.hidden = true;
  const suggestedText = document.createElement('span');
  const suggestedResetBtn = document.createElement('button');
  suggestedResetBtn.type = 'button';
  suggestedResetBtn.className = 'admin-suggest-link';
  suggestedResetBtn.textContent = 'Mantener sala original';
  suggestedBanner.append(suggestedText, suggestedResetBtn);

  // Disponibilidad en vivo para el tramo elegido
  const availabilityHint = document.createElement('p');
  availabilityHint.id = 'editorAvailabilityHint';
  availabilityHint.className = 'staff-editor-availability';
  availabilityHint.setAttribute('role', 'status');
  availabilityHint.hidden = true;

  // Fila 4: Actividad / motivo
  const purposeField = document.createElement('div');
  purposeField.className = 'field';
  const purposeLabel = document.createElement('label');
  purposeLabel.htmlFor = 'editorPurpose';
  purposeLabel.textContent = 'Actividad o asignatura';
  const purposeInput = document.createElement('textarea');
  purposeInput.id = 'editorPurpose';
  purposeInput.name = 'purpose';
  purposeInput.rows = 2;
  purposeInput.maxLength = 400;
  purposeInput.placeholder = 'Motivo de uso, software (SPSS, NVivo, podcast...) o asignatura.';
  purposeField.append(purposeLabel, purposeInput);

  // Opciones de aprobación y correo
  const optionsBox = document.createElement('div');
  optionsBox.className = 'staff-editor-options';

  const approveCheckWrap = document.createElement('label');
  approveCheckWrap.id = 'editorApproveWrap';
  approveCheckWrap.className = 'staff-editor-check';
  approveCheckWrap.hidden = true;
  const approveCheck = document.createElement('input');
  approveCheck.id = 'editorApproveNow';
  approveCheck.name = 'approve_now';
  approveCheck.type = 'checkbox';
  approveCheck.checked = true;
  const approveText = document.createElement('span');
  approveText.textContent = 'Aprobar reserva al guardar';
  approveCheckWrap.append(approveCheck, approveText);

  const notifyCheckWrap = document.createElement('label');
  notifyCheckWrap.id = 'editorNotifyWrap';
  notifyCheckWrap.className = 'staff-editor-check';
  const notifyCheck = document.createElement('input');
  notifyCheck.id = 'editorNotifyUser';
  notifyCheck.name = 'notify_user';
  notifyCheck.type = 'checkbox';
  notifyCheck.checked = true;
  const notifyText = document.createElement('span');
  notifyText.id = 'editorNotifyLabel';
  notifyText.textContent = 'Enviar correo actualizado al solicitante';
  notifyCheckWrap.append(notifyCheck, notifyText);

  const sheetHint = document.createElement('p');
  sheetHint.className = 'staff-editor-hint';
  sheetHint.hidden = true;

  optionsBox.append(approveCheckWrap, notifyCheckWrap, sheetHint);

  // Mensaje para el correo
  const noteField = document.createElement('div');
  noteField.id = 'editorNoteField';
  noteField.className = 'field';
  const noteHead = document.createElement('div');
  noteHead.className = 'admin-field-head';
  const noteLabel = document.createElement('label');
  noteLabel.id = 'editorNoteLabel';
  noteLabel.htmlFor = 'editorNote';
  noteLabel.textContent = 'Mensaje para el solicitante (opcional)';
  const suggestBtn = document.createElement('button');
  suggestBtn.id = 'editorSuggestNoteBtn';
  suggestBtn.type = 'button';
  suggestBtn.className = 'admin-suggest-link';
  suggestBtn.textContent = 'Usar mensaje sugerido';
  noteHead.append(noteLabel, suggestBtn);
  const noteInput = document.createElement('textarea');
  noteInput.id = 'editorNote';
  noteInput.name = 'note';
  noteInput.rows = 2;
  noteInput.maxLength = 500;
  noteInput.placeholder = 'Nota breve que aparecerá en el correo de confirmación.';
  noteField.append(noteHead, noteInput);

  // Error inline
  const errBox = document.createElement('p');
  errBox.id = 'staffEditorError';
  errBox.className = 'notice';
  errBox.setAttribute('role', 'alert');
  errBox.dataset.kind = 'error';
  errBox.hidden = true;

  // Acciones
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.id = 'cancelStaffEditorBtn';
  cancelBtn.type = 'button';
  cancelBtn.textContent = 'Cancelar';
  const submitBtn = document.createElement('button');
  submitBtn.id = 'submitStaffEditorBtn';
  submitBtn.type = 'submit';
  submitBtn.className = 'primary';
  submitBtn.textContent = 'Guardar cambios';
  actions.append(cancelBtn, submitBtn);

  form.append(
    suggestedBanner,
    rowRequester,
    rowRoom,
    rowSchedule,
    availabilityHint,
    purposeField,
    optionsBox,
    noteField,
    errBox,
    actions
  );
  dialog.append(head, summary, form);
  document.body.appendChild(dialog);

  return {
    dialog,
    title,
    closeBtn,
    summary,
    form,
    suggestedBanner,
    suggestedText,
    suggestedResetBtn,
    availabilityHint,
    nameInput,
    emailInput,
    roomSelect,
    seatField,
    seatSelect,
    dateInput,
    startSelect,
    endSelect,
    durationBadge,
    purposeInput,
    approveCheckWrap,
    approveCheck,
    notifyCheckWrap,
    notifyCheck,
    notifyText,
    sheetHint,
    noteField,
    noteLabel,
    noteInput,
    suggestBtn,
    errBox,
    cancelBtn,
    submitBtn,
  };
}

export function createStaffBookingEditor({
  supabase,
  onSaved,
  deferNotification = false,
  getBookings = null,
  getBlocks = null,
  getHolidays = null,
}) {
  const ui = buildEditorDialogDom();
  let mode = 'edit'; // 'edit' | 'create'
  let activeBooking = null;
  let originalRoomForSuggestion = '';
  let lastDurationMins = 60;
  let dirty = false;
  let confirmingDiscard = false;
  let notifyPrefChecked = true;

  const datePicker =
    typeof getHolidays === 'function'
      ? enhanceDateInput(ui.dateInput, {
          markWeekends: true,
          fullWidth: true,
          footerNote: 'Fecha de la reserva',
          getHolidays,
        })
      : null;

  const resetDiscardGuard = () => {
    confirmingDiscard = false;
    ui.cancelBtn.textContent = 'Cancelar';
    ui.cancelBtn.classList.remove('danger');
  };

  const requestCloseDialog = () => {
    if (dirty && !confirmingDiscard) {
      confirmingDiscard = true;
      ui.errBox.textContent = 'Hay cambios sin guardar. Pulsa «Descartar» para cerrar sin guardar.';
      ui.errBox.hidden = false;
      ui.cancelBtn.textContent = 'Descartar';
      ui.cancelBtn.classList.add('danger');
      ui.cancelBtn.focus();
      return;
    }
    resetDiscardGuard();
    ui.dialog.close();
  };

  const updateLiveAvailability = () => {
    if (typeof getBookings !== 'function' && typeof getBlocks !== 'function' && typeof getHolidays !== 'function') {
      ui.availabilityHint.hidden = true;
      return;
    }
    const room = ui.roomSelect.value;
    const dateIso = ui.dateInput.value;
    const startHm = ui.startSelect.value;
    const endHm = ui.endSelect.value;
    const seatCount = isPooledRoom(room) ? Number(ui.seatSelect.value) || 1 : 1;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || parseHmToMinutes(endHm) <= parseHmToMinutes(startHm)) {
      ui.availabilityHint.hidden = true;
      return;
    }

    const todayIso = formatMadridToday();
    if (dateIso < todayIso) {
      ui.availabilityHint.dataset.tone = 'error';
      ui.availabilityHint.textContent = 'Esa fecha ya ha pasado. Elige un día nuevo para reubicar la reserva.';
      ui.availabilityHint.hidden = false;
      return;
    }
    if (!isBookingNotEnded({ booking_date: dateIso, end_time: `${endHm}:00` })) {
      ui.availabilityHint.dataset.tone = 'error';
      ui.availabilityHint.textContent = 'Esa franja de hoy ya ha finalizado. Elige otro horario o un día posterior.';
      ui.availabilityHint.hidden = false;
      return;
    }

    const dow = parseUtcDate(dateIso).getUTCDay();
    if (dow === 0 || dow === 6) {
      ui.availabilityHint.dataset.tone = 'error';
      ui.availabilityHint.textContent = 'Fin de semana: los laboratorios abren de lunes a viernes.';
      ui.availabilityHint.hidden = false;
      return;
    }

    const holidayName = typeof getHolidays === 'function' ? getHolidays()?.[dateIso] : '';
    if (holidayName) {
      ui.availabilityHint.dataset.tone = 'error';
      ui.availabilityHint.textContent = `Festivo en el calendario (${holidayName}). Elige otro día laborable.`;
      ui.availabilityHint.hidden = false;
      return;
    }

    const blocks = typeof getBlocks === 'function' ? getBlocks() || [] : [];
    const matchingBlocks = blocks.filter((bl) => {
      if (!bl || bl.block_date !== dateIso) return false;
      const blRoom = getBookingRoomKey({ resource_id: bl.target, seat_ids: bl.seat_ids });
      if (blRoom !== room) return false;
      const bStart = String(bl.start_time || '').slice(0, 5);
      const bEnd = String(bl.end_time || '').slice(0, 5);
      return startHm < bEnd && bStart < endHm;
    });
    if (matchingBlocks.length) {
      const bl = matchingBlocks[0];
      const bRange = `${String(bl.start_time || '').slice(0, 5)}–${String(bl.end_time || '').slice(0, 5)}`;
      const reason = bl.reason ? ` (${bl.reason})` : '';
      ui.availabilityHint.dataset.tone = 'error';
      ui.availabilityHint.textContent = `Coincide con un bloqueo activo: ${bRange}${reason}.`;
      ui.availabilityHint.hidden = false;
      return;
    }

    const bookings = typeof getBookings === 'function' ? getBookings() || [] : [];
    const probe = {
      id: activeBooking?.id || '__draft__',
      resource_id: room,
      seat_count: seatCount,
      booking_date: dateIso,
      start_time: `${startHm}:00`,
      end_time: `${endHm}:00`,
    };
    const overlaps = findBookingOverlaps(probe, { approved: bookings });
    if (overlaps.hasApprovedConflict) {
      const first = overlaps.approvedConflicts[0];
      const who = first
        ? `${first.requester_name || 'otra reserva'}, ${first.start_time}–${first.end_time}`
        : '';
      ui.availabilityHint.dataset.tone = 'error';
      ui.availabilityHint.textContent = isPooledRoom(room)
        ? `Sin aforo suficiente (${overlaps.approvedSeatsUsed}/10 plazas ocupadas en esta franja).`
        : `Solapa con una reserva aprobada${who ? ` (${who})` : ''}.`;
      ui.availabilityHint.hidden = false;
      return;
    }

    ui.availabilityHint.dataset.tone = 'ok';
    if (isPooledRoom(room)) {
      const free = Math.max(0, 10 - overlaps.approvedSeatsUsed);
      ui.availabilityHint.textContent = `Disponible: ${free} de 10 plazas libres en esta franja.`;
    } else {
      ui.availabilityHint.textContent = 'Franja disponible en el horario cargado.';
    }
    ui.availabilityHint.hidden = false;
  };

  const setFieldError = (input, message) => {
    input.setCustomValidity(message);
    if (message) {
      input.setAttribute('aria-invalid', 'true');
    } else {
      input.removeAttribute('aria-invalid');
    }
  };

  const clearErrors = () => {
    ui.errBox.hidden = true;
    ui.errBox.textContent = '';
    for (const el of [ui.nameInput, ui.emailInput, ui.dateInput, ui.startSelect, ui.endSelect, ui.noteInput]) {
      setFieldError(el, '');
    }
  };

  const updateDurationUi = () => {
    const startMins = parseHmToMinutes(ui.startSelect.value);
    const endMins = parseHmToMinutes(ui.endSelect.value);
    if (Number.isFinite(startMins) && Number.isFinite(endMins) && endMins > startMins) {
      lastDurationMins = endMins - startMins;
      ui.durationBadge.textContent = formatDurationSpanish(ui.startSelect.value, ui.endSelect.value);
    } else {
      ui.durationBadge.textContent = '';
    }
  };

  const syncControls = () => {
    const room = ui.roomSelect.value;
    const pooled = isPooledRoom(room);
    ui.seatField.hidden = !pooled;
    ui.seatSelect.disabled = !pooled;

    const isPendingEdit = mode === 'edit' && activeBooking?.status === 'PENDIENTE';
    const isReopen = mode === 'edit' && isReopenableBookingStatus(activeBooking?.status);
    const willBeApproved = mode === 'create' || isReopen || !isPendingEdit || ui.approveCheck.checked;
    const emailVal = ui.emailInput.value.trim().toLowerCase();
    const canMailUgr = isValidUgrEmail(emailVal);

    ui.approveCheckWrap.hidden = !isPendingEdit;
    ui.notifyCheckWrap.hidden = !willBeApproved;
    ui.notifyCheck.disabled = !willBeApproved || !canMailUgr;
    if (!willBeApproved || !canMailUgr) {
      ui.notifyCheck.checked = false;
    } else {
      ui.notifyCheck.checked = notifyPrefChecked;
    }

    if (!willBeApproved) {
      ui.sheetHint.textContent = 'Se guardarán los cambios manteniendo la solicitud pendiente.';
      ui.sheetHint.hidden = false;
    } else if (!emailVal) {
      ui.sheetHint.textContent =
        'Sin correo: aparecerá a nombre de esta persona en el calendario de conserjería y en la hoja de espacios, sin enviar aviso automático.';
      ui.sheetHint.hidden = false;
    } else if (!canMailUgr) {
      ui.sheetHint.textContent =
        'Correo externo a la UGR: se guardará en el calendario y en la hoja de espacios sin enviar aviso automático.';
      ui.sheetHint.hidden = false;
    } else {
      ui.sheetHint.textContent = '';
      ui.sheetHint.hidden = true;
    }

    const willNotify = willBeApproved && canMailUgr && ui.notifyCheck.checked;
    ui.noteField.hidden = !willBeApproved || !canMailUgr;
    const noteRequired = isReopen && willNotify;
    ui.noteInput.required = noteRequired;
    ui.noteInput.minLength = noteRequired ? 5 : 0;
    ui.noteLabel.textContent = noteRequired
      ? 'Mensaje para el solicitante (obligatorio)'
      : 'Mensaje para el solicitante (opcional)';
    ui.notifyText.textContent =
      mode === 'create'
        ? 'Enviar correo de confirmación al solicitante'
        : isReopen || (isPendingEdit && ui.approveCheck.checked)
          ? 'Enviar correo de aprobación al solicitante'
          : 'Enviar correo actualizado al solicitante';

    if (mode === 'create') {
      ui.submitBtn.textContent = willNotify ? 'Crear y avisar' : 'Crear reserva';
    } else if (isReopen) {
      ui.submitBtn.textContent = 'Reabrir y aprobar';
    } else if (isPendingEdit && ui.approveCheck.checked) {
      ui.submitBtn.textContent = 'Guardar y aprobar';
    } else {
      ui.submitBtn.textContent = 'Guardar cambios';
    }

    updateDurationUi();
    updateLiveAvailability();
  };

  const ensureValidTimeOption = (selectEl, hm) => {
    if (!/^\d{2}:\d{2}$/.test(hm)) return;
    if (!Array.from(selectEl.options).some((opt) => opt.value === hm)) {
      const opt = document.createElement('option');
      opt.value = hm;
      opt.textContent = hm;
      selectEl.appendChild(opt);
    }
    selectEl.value = hm;
  };

  ui.closeBtn.addEventListener('click', requestCloseDialog);
  ui.cancelBtn.addEventListener('click', requestCloseDialog);
  ui.dialog.addEventListener('cancel', (event) => {
    if (dirty && !confirmingDiscard) {
      event.preventDefault();
      requestCloseDialog();
    }
  });
  ui.dialog.addEventListener('close', () => {
    activeBooking = null;
    originalRoomForSuggestion = '';
    dirty = false;
    resetDiscardGuard();
    ui.suggestedBanner.hidden = true;
    ui.availabilityHint.hidden = true;
    clearErrors();
  });

  ui.suggestedResetBtn.addEventListener('click', () => {
    if (!originalRoomForSuggestion) return;
    ui.roomSelect.value = originalRoomForSuggestion;
    ui.suggestedBanner.hidden = true;
    syncControls();
  });

  ui.form.addEventListener('input', (event) => {
    dirty = true;
    resetDiscardGuard();
    ui.errBox.hidden = true;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      setFieldError(target, '');
    }
  });

  ui.roomSelect.addEventListener('change', () => {
    dirty = true;
    resetDiscardGuard();
    if (ui.roomSelect.value === originalRoomForSuggestion) {
      ui.suggestedBanner.hidden = true;
    }
    syncControls();
  });

  ui.seatSelect.addEventListener('change', () => {
    dirty = true;
    resetDiscardGuard();
    updateLiveAvailability();
  });

  ui.dateInput.addEventListener('change', () => {
    dirty = true;
    resetDiscardGuard();
    ui.errBox.hidden = true;
    setFieldError(ui.dateInput, '');
    updateLiveAvailability();
  });

  ui.approveCheck.addEventListener('change', () => {
    dirty = true;
    if (ui.approveCheck.checked) notifyPrefChecked = true;
    syncControls();
  });

  ui.notifyCheck.addEventListener('change', () => {
    dirty = true;
    notifyPrefChecked = ui.notifyCheck.checked;
    syncControls();
  });

  ui.emailInput.addEventListener('input', () => {
    syncControls();
  });

  ui.startSelect.addEventListener('change', () => {
    dirty = true;
    const startMins = parseHmToMinutes(ui.startSelect.value);
    const desiredEnd = Math.min(21 * 60, startMins + Math.max(30, lastDurationMins));
    const endHm = formatMinutesToHm(desiredEnd);
    ensureValidTimeOption(ui.endSelect, endHm);
    setFieldError(ui.endSelect, '');
    updateDurationUi();
    updateLiveAvailability();
  });

  ui.endSelect.addEventListener('change', () => {
    dirty = true;
    resetDiscardGuard();
    setFieldError(ui.endSelect, '');
    updateDurationUi();
    updateLiveAvailability();
  });

  ui.emailInput.addEventListener('blur', () => {
    const val = ui.emailInput.value.trim();
    if (val && !ANY_EMAIL_REGEX.test(val)) {
      setFieldError(ui.emailInput, 'Introduce un correo válido o déjalo vacío si no se dispone de él.');
    } else {
      setFieldError(ui.emailInput, '');
    }
    syncControls();
  });

  ui.suggestBtn.addEventListener('click', () => {
    const next = {
      room: ui.roomSelect.value,
      seatCount: isPooledRoom(ui.roomSelect.value) ? Number(ui.seatSelect.value) || 1 : 1,
      date: ui.dateInput.value,
      startTime: ui.startSelect.value,
      endTime: ui.endSelect.value,
    };
    const isReopen = mode === 'edit' && isReopenableBookingStatus(activeBooking?.status);
    ui.noteInput.value = buildSuggestedBookingNote({ original: activeBooking, next, isReopen });
    setFieldError(ui.noteInput, '');
    dirty = true;
    ui.noteInput.focus();
  });

  ui.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();

    const requesterName = ui.nameInput.value.trim();
    const requesterEmail = ui.emailInput.value.trim().toLowerCase();
    const targetRoom = ui.roomSelect.value;
    const seatCount = isPooledRoom(targetRoom) ? Number(ui.seatSelect.value) || 1 : 1;
    const bookingDate = ui.dateInput.value;
    const startTime = ui.startSelect.value;
    const endTime = ui.endSelect.value;
    const purpose = ui.purposeInput.value.trim();
    const note = ui.noteInput.value.trim();

    if (requesterName.length < 2) {
      setFieldError(ui.nameInput, 'Indica el nombre completo de la persona solicitante.');
    }
    if (requesterEmail && !ANY_EMAIL_REGEX.test(requesterEmail)) {
      setFieldError(ui.emailInput, 'Introduce un correo válido o déjalo vacío si no se dispone de él.');
    }
    const todayIso = formatMadridToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
      setFieldError(ui.dateInput, 'Selecciona una fecha válida.');
    } else if (bookingDate < todayIso) {
      setFieldError(ui.dateInput, 'La fecha seleccionada ya ha pasado. Elige un día nuevo.');
    } else if (parseHmToMinutes(endTime) > parseHmToMinutes(startTime)) {
      const dow = parseUtcDate(bookingDate).getUTCDay();
      if (dow === 0 || dow === 6) {
        setFieldError(ui.dateInput, 'Los laboratorios abren de lunes a viernes.');
      } else if (!isBookingNotEnded({ booking_date: bookingDate, end_time: `${endTime}:00` })) {
        setFieldError(ui.endSelect, 'La fecha y hora de fin deben ser posteriores al momento actual.');
      }
    }
    if (parseHmToMinutes(endTime) <= parseHmToMinutes(startTime)) {
      setFieldError(ui.endSelect, 'La hora de fin debe ser posterior a la hora de inicio.');
    }

    const isPendingEdit = mode === 'edit' && activeBooking?.status === 'PENDIENTE';
    const isReopen = mode === 'edit' && isReopenableBookingStatus(activeBooking?.status);
    const targetStatus =
      mode === 'create'
        ? 'APROBADA'
        : isReopen
          ? 'APROBADA'
          : isPendingEdit
            ? ui.approveCheck.checked
              ? 'APROBADA'
              : 'PENDIENTE'
            : 'APROBADA';
    const shouldNotifyEmail =
      targetStatus === 'APROBADA' && isValidUgrEmail(requesterEmail) && ui.notifyCheck.checked;

    if (isReopen && shouldNotifyEmail && note.length < 5) {
      setFieldError(ui.noteInput, 'Escribe un mensaje para el solicitante (mínimo 5 caracteres).');
    }

    if (!ui.form.checkValidity()) {
      const firstInvalid = ui.form.querySelector(':invalid');
      if (firstInvalid) {
        ui.errBox.textContent = firstInvalid.validationMessage || 'Revisa los campos marcados.';
        ui.errBox.hidden = false;
        if (firstInvalid === ui.dateInput && ui.dateInput.classList.contains('visually-hidden')) {
          ui.dateInput.parentElement?.querySelector('.cal-trigger')?.focus();
        } else {
          firstInvalid.focus();
        }
      }
      return;
    }

    const prevText = ui.submitBtn.textContent;
    ui.submitBtn.disabled = true;
    ui.cancelBtn.disabled = true;
    ui.submitBtn.setAttribute('aria-busy', 'true');
    ui.submitBtn.textContent =
      shouldNotifyEmail && !deferNotification ? 'Guardando y avisando…' : 'Guardando…';

    try {
      let resultData = null;
      let bookingId = '';

      if (mode === 'create') {
        const { data, error } = await supabase.rpc('staff_create_booking', {
          p_target_room: targetRoom,
          p_booking_date: bookingDate,
          p_start_time: `${startTime}:00`,
          p_end_time: `${endTime}:00`,
          p_requester_name: requesterName,
          p_requester_email: requesterEmail,
          p_seat_count: seatCount,
          p_purpose: purpose,
          p_note: note,
          p_mark_mail_queued: shouldNotifyEmail,
        });
        if (error) throw new Error(error.message);
        resultData = data;
        bookingId = data?.id || '';
      } else {
        const { data, error } = await supabase.rpc('staff_update_booking', {
          p_booking_id: activeBooking.id,
          p_target_room: targetRoom,
          p_seat_count: seatCount,
          p_booking_date: bookingDate,
          p_start_time: `${startTime}:00`,
          p_end_time: `${endTime}:00`,
          p_requester_name: requesterName,
          p_requester_email: requesterEmail,
          p_purpose: purpose,
          p_note: note,
          p_target_status: targetStatus,
          p_allow_reopen: isReopen,
          p_mark_mail_queued: shouldNotifyEmail,
        });
        if (error) throw new Error(error.message);
        resultData = data;
        bookingId = activeBooking.id;
      }

      const previousBooking = activeBooking;
      ui.dialog.close();

      const actionLabel =
        mode === 'create'
          ? 'Reserva creada y aprobada'
          : isReopen
            ? 'Reserva reabierta y aprobada'
            : isPendingEdit && targetStatus === 'APROBADA'
              ? 'Reserva actualizada y aprobada'
              : 'Reserva actualizada';
      const resourceLabel = resultData?.resource_label || ROOM_NAMES[targetRoom] || '';
      const needsNotification = Boolean(bookingId && (targetStatus === 'APROBADA' || shouldNotifyEmail));

      const mergedBooking = {
        ...(previousBooking || {}),
        ...(resultData || {}),
        id: bookingId,
        review_note: note,
        mail_error: shouldNotifyEmail ? '' : previousBooking?.mail_error || '',
        created_at: previousBooking?.created_at || new Date().toISOString(),
      };

      const runNotification = async () => {
        let notifyRes = null;
        let notifyError = null;
        if (needsNotification) {
          try {
            notifyRes = await invokeNotifyBooking(supabase, bookingId, {
              syncOnly: !shouldNotifyEmail,
            });
          } catch (err) {
            notifyError = err instanceof Error ? err : new Error(String(err));
          }
        }
        const feedback = formatBookingMutationFeedback({
          actionLabel,
          resourceLabel,
          notifyEmail: shouldNotifyEmail,
          notifyRes,
          notifyError,
        });
        return { notifyRes, notifyError, feedback };
      };

      if (deferNotification) {
        if (typeof onSaved === 'function') {
          await onSaved({
            mode,
            previousStatus: previousBooking?.status || '',
            booking: mergedBooking,
            bookingId,
            actionLabel,
            resourceLabel,
            targetStatus,
            shouldNotifyEmail,
            needsNotification,
            runNotification,
          });
        }
      } else {
        const { feedback } = await runNotification();
        if (typeof onSaved === 'function') {
          await onSaved({
            mode,
            booking: mergedBooking,
            message: feedback.message,
            kind: feedback.kind,
          });
        }
      }
    } catch (err) {
      ui.errBox.textContent = translateAdminError(err, 'No se pudo guardar la reserva.');
      ui.errBox.hidden = false;
    } finally {
      ui.submitBtn.disabled = false;
      ui.cancelBtn.disabled = false;
      ui.submitBtn.removeAttribute('aria-busy');
      ui.submitBtn.textContent = prevText;
    }
  });

  function openEdit(booking, { suggestedRoom = '', reviewerText = '' } = {}) {
    mode = 'edit';
    activeBooking = booking;
    dirty = false;
    clearErrors();

    const currentRoom = getBookingRoomKey(booking) || 'RADIO';
    const hasSuggestedSwitch = Boolean(suggestedRoom && ROOM_NAMES[suggestedRoom] && suggestedRoom !== currentRoom);
    const initialRoom = hasSuggestedSwitch ? suggestedRoom : currentRoom;
    originalRoomForSuggestion = hasSuggestedSwitch ? currentRoom : '';
    resetDiscardGuard();
    if (hasSuggestedSwitch) {
      ui.suggestedText.textContent = `Sala preseleccionada por sugerencia: ${ROOM_NAMES[initialRoom]} (solicitada: ${ROOM_NAMES[currentRoom] || currentRoom}).`;
      ui.suggestedBanner.hidden = false;
    } else {
      ui.suggestedBanner.hidden = true;
    }
    const currentSeats = getBookingSeatCount(booking);
    const isReopen = isReopenableBookingStatus(booking.status);
    const isPending = booking.status === 'PENDIENTE';

    ui.title.textContent = isReopen
      ? 'Reabrir y editar reserva'
      : isPending
        ? 'Editar y aprobar solicitud'
        : 'Editar reserva';

    const wrap = document.createElement('div');
    wrap.className = 'admin-dialog-compact';
    const meta = document.createElement('p');
    meta.className = 'admin-dialog-compact-meta';
    const baseMeta = `Actual: ${formatBookingResourceLabel(booking)}, ${formatDateShortEs(booking.booking_date)} (${String(booking.start_time || '').slice(0, 5)}–${String(booking.end_time || '').slice(0, 5)})`;
    meta.textContent = reviewerText ? `${baseMeta} (${reviewerText})` : baseMeta;
    wrap.appendChild(meta);
    ui.summary.replaceChildren(wrap);
    ui.summary.hidden = false;

    const todayIso = formatMadridToday();
    ui.nameInput.value = booking.requester_name || '';
    ui.emailInput.value = booking.requester_email || '';
    ui.roomSelect.value = initialRoom;
    ui.seatSelect.value = String(Math.min(10, Math.max(1, currentSeats)));
    ui.dateInput.min = todayIso;
    ui.dateInput.value = booking.booking_date || todayIso;
    datePicker?.sync();

    const startHm = String(booking.start_time || '09:00').slice(0, 5);
    const endHm = String(booking.end_time || '10:00').slice(0, 5);
    ensureValidTimeOption(ui.startSelect, startHm);
    ensureValidTimeOption(ui.endSelect, endHm);
    lastDurationMins = Math.max(30, parseHmToMinutes(endHm) - parseHmToMinutes(startHm));

    ui.purposeInput.value = booking.purpose || '';
    ui.noteInput.value = isReopen ? '' : booking.review_note || '';
    ui.approveCheck.checked = true;
    notifyPrefChecked = isValidUgrEmail(booking.requester_email || '');
    ui.notifyCheck.checked = notifyPrefChecked;

    syncControls();
    ui.dialog.showModal();
    const needsNewDate = !isBookingNotEnded({
      booking_date: ui.dateInput.value,
      end_time: `${ui.endSelect.value}:00`,
    });
    if (needsNewDate) {
      const dateTrigger = ui.dateInput.parentElement?.querySelector('.cal-trigger');
      (dateTrigger || ui.dateInput).focus();
    } else {
      (isReopen ? ui.noteInput : ui.nameInput).focus();
    }
  }

  function pickNextValidCreateSlot(baseDate) {
    const todayIso = formatMadridToday();
    let dateIso = /^\d{4}-\d{2}-\d{2}$/.test(baseDate) ? baseDate : todayIso;
    const nextWorkday = (iso) => {
      let cursor = iso;
      for (let i = 0; i < 7; i++) {
        const dow = parseUtcDate(cursor).getUTCDay();
        if (dow !== 0 && dow !== 6) return cursor;
        cursor = addDays(cursor, 1);
      }
      return cursor;
    };

    if (dateIso < todayIso) dateIso = todayIso;
    const dow = parseUtcDate(dateIso).getUTCDay();
    if (dow === 0 || dow === 6) {
      return { dateIso: nextWorkday(dateIso), startTime: '09:00', endTime: '10:00' };
    }
    if (dateIso > todayIso) {
      return { dateIso, startTime: '09:00', endTime: '10:00' };
    }

    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const nowMins = Number(map.hour === '24' ? '0' : map.hour) * 60 + Number(map.minute);
    const nextHalfHour = Math.max(8 * 60, Math.ceil((nowMins + 1) / 30) * 30);
    if (nextHalfHour <= 20 * 60) {
      return {
        dateIso,
        startTime: formatMinutesToHm(nextHalfHour),
        endTime: formatMinutesToHm(Math.min(21 * 60, nextHalfHour + 60)),
      };
    }
    return { dateIso: nextWorkday(addDays(todayIso, 1)), startTime: '09:00', endTime: '10:00' };
  }

  function openCreate({
    room = 'RADIO',
    date = '',
    startTime = '',
    endTime = '',
    seatCount = 1,
  } = {}) {
    mode = 'create';
    activeBooking = null;
    originalRoomForSuggestion = '';
    dirty = false;
    resetDiscardGuard();
    ui.suggestedBanner.hidden = true;
    clearErrors();

    ui.title.textContent = 'Nueva reserva manual';
    ui.summary.replaceChildren();
    ui.summary.hidden = true;

    const todayIso = formatMadridToday();
    const hasExplicitSlot = /^\d{2}:\d{2}$/.test(startTime) && /^\d{2}:\d{2}$/.test(endTime);
    const fallbackSlot = hasExplicitSlot
      ? {
          dateIso: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIso,
          startTime,
          endTime,
        }
      : pickNextValidCreateSlot(date);

    ui.nameInput.value = '';
    ui.emailInput.value = '';
    ui.roomSelect.value = ROOM_NAMES[room] ? room : 'RADIO';
    ui.seatSelect.value = String(Math.min(10, Math.max(1, Number(seatCount) || 1)));
    ui.dateInput.min = todayIso;
    ui.dateInput.value = fallbackSlot.dateIso;
    datePicker?.sync();

    const safeStart = fallbackSlot.startTime;
    const safeEnd = fallbackSlot.endTime;
    ensureValidTimeOption(ui.startSelect, safeStart);
    ensureValidTimeOption(ui.endSelect, safeEnd);
    lastDurationMins = Math.max(30, parseHmToMinutes(safeEnd) - parseHmToMinutes(safeStart));

    ui.purposeInput.value = '';
    ui.noteInput.value = '';
    ui.approveCheck.checked = true;
    notifyPrefChecked = true;
    ui.notifyCheck.checked = false;

    syncControls();
    ui.dialog.showModal();
    ui.nameInput.focus();
  }

  return {
    dialog: ui.dialog,
    openEdit,
    openCreate,
    close: () => ui.dialog.close(),
    hasUnsavedChanges: () => ui.dialog.open && dirty,
  };
}
