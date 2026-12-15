// Puente privado de correo y sincronización de hoja de reservas para PoliSocioLAB.
// Solo acepta peticiones POST autenticadas desde las Edge Functions de Supabase
// y limita destinatarios (*ugr.es), prefijos de asunto institucionales y tasa por minuto.

const ALLOWED_SUBJECT_PREFIXES_ = [
  'Reserva aprobada: ',
  'Solicitud rechazada: ',
  'Reserva cancelada: ',
  'Nueva solicitud de reserva: ',
  '¿Qué tal tu experiencia en PoliSocioLAB? ',
  'Recordatorio de reserva: ',
];

const FIXED_SENDER_NAME_ = 'PoliSocioLAB - Facultad de Ciencias Políticas y Sociología';
const MAX_EMAILS_PER_MINUTE_ = 20;
const BOOKING_META_KEY_ = 'polisociolab_booking_id';

const WEEKDAYS_ES_CAP_ = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];

function getRelaySecret_() {
  return PropertiesService.getScriptProperties().getProperty('MAIL_RELAY_SECRET') || '';
}

function getBookingsSheetId_() {
  return (PropertiesService.getScriptProperties().getProperty('BOOKINGS_SHEET_ID') || '').trim();
}

// Ejecutar una vez desde el editor de Apps Script para conceder el permiso de Google Sheets.
function autorizarHojaReservas() {
  const sheetId = getBookingsSheetId_();
  if (!sheetId) {
    throw new Error('Falta la propiedad de script BOOKINGS_SHEET_ID.');
  }
  const ss = SpreadsheetApp.openById(sheetId);
  const tz = ss.getSpreadsheetTimeZone() || 'Europe/Madrid';
  Logger.log(
    'Hoja conectada correctamente: ' + ss.getName() + ' (' + ss.getSheets().length + ' pestañas, tz=' + tz + ')'
  );
  return ss.getName();
}

// Prueba integral autolimpiable (inserta, actualiza, reubica cronológicamente y borra sin dejar rastro).
function probarSincronizacionHoja() {
  const testId = '00000000-0000-4000-8000-000000000099';
  const ss = SpreadsheetApp.openById(getBookingsSheetId_());

  // Eliminar pestaña vacía sin barra si quedó creada antes de soportar el formato "26/27"
  const legacyEmpty = ss.getSheetByName('Res.espacios 2627');
  if (legacyEmpty && legacyEmpty.getLastRow() <= 1 && ss.getSheetByName('Res.espacios 26/27')) {
    ss.deleteSheet(legacyEmpty);
    SpreadsheetApp.flush();
  }

  // Limpiar cualquier resto previo de una ejecución anterior
  syncBookingToSheet_({
    id: testId,
    status: 'CANCELADA',
    date: '2026-12-23',
    start: '16:00',
    end: '18:00',
  });

  const targetBefore = findAcademicYearSheet_(ss, '2627', false);
  if (!targetBefore) {
    throw new Error('No se encontró la pestaña existente del curso 26/27.');
  }
  const initialRows = targetBefore.getLastRow();
  const initialTabs = ss.getSheets().length;

  const base = {
    id: testId,
    status: 'APROBADA',
    date: '2026-12-23',
    start: '16:00',
    end: '18:00',
    resource_id: 'Q04',
    seat_ids: ['Q04'],
    requester_name: 'Prueba PoliSocioLAB',
    requester_email: 'prueba@go.ugr.es',
    contact_email: 'prueba@correo.ugr.es',
    purpose: 'Análisis con SPSS para trabajo fin de grado',
  };

  let inserted;
  let moved;
  try {
    inserted = syncBookingToSheet_(base);
    if (!inserted.ok || inserted.action !== 'inserted' || inserted.sheet !== targetBefore.getName() || inserted.row <= initialRows) {
      throw new Error('Fallo al insertar al final cronológico: ' + JSON.stringify(inserted));
    }
    const sheet = ss.getSheetByName(inserted.sheet);
    const rowVals = sheet.getRange(inserted.row, 1, 1, 9).getValues()[0];
    if (
      rowVals[1] !== '16:00 - 18:00' ||
      rowVals[2] !== 'T' ||
      rowVals[3] !== 'Miércoles' ||
      rowVals[5] !== 'Lab. Cuantitativo, puesto 4' ||
      rowVals[6] !== 'prueba@correo.ugr.es' ||
      rowVals[7] !== 'SPSS' ||
      rowVals[8] !== 'Análisis con SPSS para trabajo fin de grado'
    ) {
      throw new Error('Valores insertados inesperados: ' + JSON.stringify(rowVals));
    }

    const updated = syncBookingToSheet_({
      id: testId,
      status: 'APROBADA',
      date: '2026-12-23',
      start: '16:00',
      end: '18:00',
      resource_id: 'C01',
      seat_ids: ['C01', 'C02'],
      requester_name: 'Prueba PoliSocioLAB',
      requester_email: 'prueba@go.ugr.es',
      contact_email: 'prueba@correo.ugr.es',
      purpose: 'NVivo',
    });
    if (!updated.ok || updated.action !== 'updated' || updated.row !== inserted.row) {
      throw new Error('Fallo al actualizar: ' + JSON.stringify(updated));
    }
    const updatedVals = sheet.getRange(updated.row, 1, 1, 9).getValues()[0];
    if (updatedVals[5] !== 'Lab. Cualitativo 2, puesto 1 y 2' || updatedVals[7] !== 'NVivo' || updatedVals[8] !== '') {
      throw new Error('Valores actualizados inesperados: ' + JSON.stringify(updatedVals));
    }

    moved = syncBookingToSheet_({
      id: testId,
      status: 'APROBADA',
      date: '2026-12-14',
      start: '08:00',
      end: '10:00',
      resource_id: 'RADIO',
      seat_ids: [],
      requester_name: 'Prueba PoliSocioLAB',
      requester_email: 'prueba@go.ugr.es',
      contact_email: 'prueba@correo.ugr.es',
      purpose: 'Grabación de podcast para asignatura',
    });
    if (!moved.ok || moved.action !== 'moved' || moved.sheet !== targetBefore.getName() || moved.row >= inserted.row) {
      throw new Error('Fallo al mover cronológicamente: ' + JSON.stringify(moved));
    }
    const movedVals = sheet.getRange(moved.row, 1, 1, 9).getValues()[0];
    if (
      movedVals[1] !== '08:00 - 10:00' ||
      movedVals[2] !== 'M' ||
      movedVals[3] !== 'Lunes' ||
      movedVals[5] !== 'Lab.Radio' ||
      movedVals[7] !== 'Grabación de podcast'
    ) {
      throw new Error('Valores movidos inesperados: ' + JSON.stringify(movedVals));
    }
  } finally {
    const deleted = syncBookingToSheet_({
      id: testId,
      status: 'CANCELADA',
      date: '2026-12-14',
      start: '08:00',
      end: '10:00',
    });
    if (inserted && (!deleted.ok || deleted.action !== 'deleted')) {
      throw new Error('Fallo al limpiar la fila de prueba: ' + JSON.stringify(deleted));
    }
  }
  const finalRows = targetBefore.getLastRow();
  const finalTabs = ss.getSheets().length;
  if (finalRows !== initialRows || finalTabs !== initialTabs) {
    throw new Error('Estado final distinto: rows ' + initialRows + '->' + finalRows + ', tabs ' + initialTabs + '->' + finalTabs);
  }
  const summary =
    'OK round-trip: inserted@' +
    inserted.sheet +
    '!R' +
    inserted.row +
    ' -> updated -> moved@R' +
    moved.row +
    ' -> deleted (rows=' +
    finalRows +
    ', tabs=' +
    finalTabs +
    ')';
  Logger.log(summary);
  return summary;
}

function timingSafeEqual_(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function isValidUgrEmail_(value) {
  return /^[a-z0-9][a-z0-9._+-]{0,63}@([a-z0-9-]+\.)*ugr\.es$/i.test(String(value || '').trim());
}

function sanitizeUgrReplyTo_(raw) {
  const parts = String(raw || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item && isValidUgrEmail_(item));
  const unique = [];
  for (let i = 0; i < parts.length && unique.length < 2; i++) {
    if (unique.indexOf(parts[i]) === -1) unique.push(parts[i]);
  }
  return unique.join(', ');
}

function isAllowedSubject_(subject) {
  return ALLOWED_SUBJECT_PREFIXES_.some((prefix) => subject.indexOf(prefix) === 0);
}

function checkRateLimit_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const cache = CacheService.getScriptCache();
    const minuteBucket = Math.floor(Date.now() / 60000);
    const key = 'relay_rl_' + minuteBucket;
    const count = Number(cache.get(key) || '0');
    if (count >= MAX_EMAILS_PER_MINUTE_) {
      return false;
    }
    cache.put(key, String(count + 1), 120);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function sanitizeSheetText_(value) {
  const clean = String(value || '')
    .replace(/[\r\n\x00-\x1F\x7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return /^[=+\-@]/.test(clean) ? "'" + clean : clean;
}

function normalizeMatchText_(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function getAcademicYearCode_(isoDate) {
  const parts = String(isoDate || '').split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const startYear = month >= 9 ? year : year - 1;
  const endYear = startYear + 1;
  return String(startYear % 100).padStart(2, '0') + String(endYear % 100).padStart(2, '0');
}

function formatSeatNumbersEs_(nums) {
  const sorted = nums.slice().sort((a, b) => a - b);
  if (sorted.length === 1) return 'puesto ' + sorted[0];
  if (sorted.length === 2) return 'puesto ' + sorted[0] + ' y ' + sorted[1];
  let contiguous = true;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] !== sorted[i - 1] + 1) {
      contiguous = false;
      break;
    }
  }
  if (contiguous) return 'puesto ' + sorted[0] + '-' + sorted[sorted.length - 1];
  return 'puestos ' + sorted.slice(0, -1).join(', ') + ' y ' + sorted[sorted.length - 1];
}

function formatSpaceForSheet_(resourceId, seatIds) {
  const id = String(resourceId || '').trim().toUpperCase();
  const seats = Array.isArray(seatIds) ? seatIds : [];

  if (id === 'RADIO') {
    return { label: 'Lab.Radio', fontColor: '#38761D' };
  }
  if (id === 'CUALITATIVO1') {
    return { label: 'Lab. Cualitativo, 1', fontColor: '#0000FF' };
  }
  if (id === 'CUALITATIVO2_DOCENCIA') {
    return { label: 'Lab. Cualitativo 2 (sala completa)', fontColor: '#0000FF' };
  }
  if (id === 'CUALITATIVO2' || /^C(0[1-9]|10)$/.test(id)) {
    const nums = (seats.length ? seats : [id])
      .map((s) => Number(String(s).replace(/^C0?/, '')))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= 10);
    const suffix = nums.length ? ', ' + formatSeatNumbersEs_(nums) : '';
    return { label: 'Lab. Cualitativo 2' + suffix, fontColor: '#0000FF' };
  }
  if (id === 'CUANTITATIVO_DOCENCIA') {
    return { label: 'Lab. Cuantitativo (sala completa)', fontColor: '#CC0000' };
  }
  if (id === 'CUANTITATIVO' || /^Q(0[1-9]|10)$/.test(id)) {
    const nums = (seats.length ? seats : [id])
      .map((s) => Number(String(s).replace(/^Q0?/, '')))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= 10);
    const suffix = nums.length ? ', ' + formatSeatNumbersEs_(nums) : '';
    return { label: 'Lab. Cuantitativo' + suffix, fontColor: '#CC0000' };
  }
  return { label: sanitizeSheetText_(id), fontColor: '#000000' };
}

function extractUsageSummary_(purpose) {
  const full = sanitizeSheetText_(purpose);
  if (!full) return { category: '', detail: '' };

  const norm = normalizeMatchText_(full);
  let category = '';
  const hasNvivo = /\bnvivo\b/.test(norm);
  const hasAtlas = /\batlas(?:\.|\s|-)?ti\b/.test(norm);

  if (hasNvivo && hasAtlas) category = 'Atlas.ti - NVivo';
  else if (hasNvivo) category = 'NVivo';
  else if (hasAtlas) category = 'Atlas.ti';
  else if (/\bspss\b/.test(norm)) category = 'SPSS';
  else if (/\bstata\b/.test(norm)) category = 'Stata';
  else if (/\brstudio\b|\br\s+studio\b|\br\s+y\s+rstudio\b/.test(norm)) category = 'R y RStudio';
  else if (/\bgephi\b/.test(norm)) category = 'Gephi';
  else if (/\borange\b/.test(norm)) category = 'Orange';
  else if (/\bgraphext\b/.test(norm)) category = 'Graphext';
  else if (/\bdavinci\b/.test(norm)) category = 'DaVinci Resolve';
  else if (/\bcati\b|encuestas?\s+telefonicas?/.test(norm)) category = 'CATI';
  else if (/\bpodcasts?\b/.test(norm)) category = 'Grabación de podcast';
  else if (/\bcroma\b|\bchroma\b/.test(norm)) category = 'Grabación con croma';
  else if (/grupos?\s+de\s+discusion|focus\s+groups?|grupo\s+focal/.test(norm)) category = 'Grupo de discusión';
  else if (/\bentrevistas?\b/.test(norm)) category = 'Entrevista';

  if (category) {
    const sameText = normalizeMatchText_(category) === norm;
    return { category, detail: sameText ? '' : full };
  }
  if (full.length <= 48) {
    return { category: full, detail: '' };
  }
  return { category: full.slice(0, 47).trimEnd() + '…', detail: full };
}

function findAcademicYearSheet_(ss, code, createIfMissing) {
  const yy1 = code.slice(0, 2);
  const yy2 = code.slice(2, 4);
  const re = new RegExp('^Res\\.\\s*espacios\\s*' + yy1 + '\\s*[\\/\\-]?\\s*' + yy2 + '$', 'i');
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (re.test(sheets[i].getName().trim())) return sheets[i];
  }
  if (!createIfMissing) return null;

  const targetName = 'Res.espacios ' + yy1 + '/' + yy2;
  const created = ss.insertSheet(targetName, 0);
  // Copiar cabecera de la pestaña de curso más reciente existente
  const template = sheets.find((s) => /^Res\.\s*espacios\s*\d{2}\s*[\/\-]?\s*\d{2}$/i.test(s.getName().trim()));
  if (template) {
    const headerRange = template.getRange(1, 1, 1, 9);
    created.getRange(1, 1, 1, 9).setValues(headerRange.getValues());
    created.getRange(1, 1, 1, 9).setBackgrounds(headerRange.getBackgrounds());
    created.getRange(1, 1, 1, 9).setFontFamilies(headerRange.getFontFamilies());
    created.getRange(1, 1, 1, 9).setFontSizes(headerRange.getFontSizes());
    created.getRange(1, 1, 1, 9).setFontWeights(headerRange.getFontWeights());
    created.getRange(1, 1, 1, 9).setFontColors(headerRange.getFontColors());
    for (let c = 1; c <= 9; c++) {
      created.setColumnWidth(c, template.getColumnWidth(c));
    }
  } else {
    created
      .getRange(1, 1, 1, 8)
      .setValues([['FECHA', 'HORA', '', 'DÍA DE LA SEMANA', 'Nombre SOLICITANTE', 'Espacio Solicitado', 'Departamento', 'Descripción USO']])
      .setBackground('#89BEBA')
      .setFontFamily('Calibri')
      .setFontSize(14)
      .setFontWeight('bold');
  }
  return created;
}

function findBookingMetadataLocation_(ss, bookingId) {
  const matches = ss
    .createDeveloperMetadataFinder()
    .withKey(BOOKING_META_KEY_)
    .withValue(bookingId)
    .withLocationType(SpreadsheetApp.DeveloperMetadataLocationType.ROW)
    .find();
  if (!matches || !matches.length) return null;
  const loc = matches[0].getLocation();
  const rowRange = loc && loc.getRow ? loc.getRow() : null;
  const sheet = (rowRange && rowRange.getSheet && rowRange.getSheet()) || (loc && loc.getSheet && loc.getSheet());
  if (!rowRange || !sheet) return null;
  return {
    sheet,
    row: rowRange.getRow(),
  };
}

function cellDateToIso_(val, tz) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  const s = String(val || '').trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return dmy[3] + '-' + dmy[2].padStart(2, '0') + '-' + dmy[1].padStart(2, '0');
  return '';
}

function cellStartTimeHm_(val) {
  const m = String(val || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '99:99';
  return m[1].padStart(2, '0') + ':' + m[2];
}

function computeChronologicalRow_(sheet, isoDate, startHm, tz) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { row: 2, insertBefore: false };

  const values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  let lastDataRow = 1;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i][0] !== '' && values[i][0] !== null) {
      lastDataRow = i + 2;
      break;
    }
    if (values[i][4] !== '' && values[i][4] !== null) {
      lastDataRow = i + 2;
      break;
    }
  }
  if (lastDataRow < 2) return { row: 2, insertBefore: false };

  for (let r = 2; r <= lastDataRow; r++) {
    const rowDate = cellDateToIso_(values[r - 2][0], tz);
    if (!rowDate) continue;
    if (rowDate > isoDate) {
      return { row: r, insertBefore: true };
    }
    if (rowDate === isoDate) {
      const rowStart = cellStartTimeHm_(values[r - 2][1]);
      if (rowStart > startHm) {
        return { row: r, insertBefore: true };
      }
    }
  }
  return { row: lastDataRow + 1, insertBefore: false };
}

function writeBookingRow_(sheet, rowIndex, booking, tz) {
  const parts = booking.date.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const sheetTz = tz || 'Europe/Madrid';
  const dateObj =
    typeof Utilities !== 'undefined' && Utilities.parseDate
      ? Utilities.parseDate(booking.date + ' 12:00:00', sheetTz, 'yyyy-MM-dd HH:mm:ss')
      : new Date(year, month - 1, day, 12, 0, 0);
  const weekday = WEEKDAYS_ES_CAP_[new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay()];

  const startHm = String(booking.start || '').slice(0, 5);
  const endHm = String(booking.end || '').slice(0, 5);
  const startHour = Number(startHm.slice(0, 2));
  const shift = startHour < 15 ? 'M' : 'T';

  const space = formatSpaceForSheet_(booking.resource_id, booking.seat_ids);
  const usage = extractUsageSummary_(booking.purpose);
  const requesterName = sanitizeSheetText_(booking.requester_name);
  const contactEmail = sanitizeSheetText_(booking.contact_email || booking.requester_email);

  // Conservar el formato de fecha exacto de la columna A existente si hay filas previas
  let dateFormat = 'd-mmm-yyyy';
  const sampleRow = rowIndex > 2 ? 2 : sheet.getLastRow() >= 3 ? 3 : 0;
  if (sampleRow) {
    const existingFmt = String(sheet.getRange(sampleRow, 1).getNumberFormat() || '').trim();
    if (existingFmt && existingFmt !== '@' && existingFmt.toLowerCase() !== 'general') {
      dateFormat = existingFmt;
    }
  }

  // Asegurar formato texto en B..I antes de escribir valores para evitar conversiones automáticas
  sheet.getRange(rowIndex, 2, 1, 8).setNumberFormat('@');
  sheet.getRange(rowIndex, 1, 1, 9).setValues([[
    dateObj,
    startHm + ' - ' + endHm,
    shift,
    weekday,
    requesterName,
    space.label,
    contactEmail,
    usage.category,
    usage.detail,
  ]]);

  const fullRow = sheet.getRange(rowIndex, 1, 1, 9);
  fullRow.setNumberFormats([[
    dateFormat,
    '@',
    '@',
    '@',
    '@',
    '@',
    '@',
    '@',
    '@',
  ]]);
  fullRow.setBackgrounds([[
    '#FEF2CB',
    '#DDEEEC',
    '#DDEEEC',
    '#DDEEEC',
    '#DDEEEC',
    '#DDEEEC',
    '#DDEEEC',
    '#F3F4F7',
    null,
  ]]);
  fullRow.setFontFamilies([[
    'Calibri',
    'Calibri',
    'Calibri',
    'Calibri',
    'Calibri',
    'Calibri',
    'Calibri',
    'Calibri',
    'Verdana',
  ]]);
  fullRow.setFontSizes([[12, 12, 12, 12, 12, 12, 12, 12, 8]]);
  fullRow.setFontWeights([[
    'bold',
    'normal',
    'normal',
    'normal',
    'normal',
    'normal',
    'normal',
    'normal',
    'normal',
  ]]);
  fullRow.setFontColors([[
    '#FF0000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    space.fontColor,
    '#000000',
    '#000000',
    '#404040',
  ]]);
  fullRow.setHorizontalAlignments([[
    'center',
    'center',
    'center',
    'center',
    'left',
    'center',
    'center',
    'left',
    'left',
  ]]);
  fullRow.setVerticalAlignments([[
    'middle',
    'middle',
    'middle',
    'middle',
    'middle',
    'middle',
    'middle',
    'middle',
    'middle',
  ]]);
  fullRow.setWraps([[true, true, true, true, true, true, true, false, true]]);
  sheet
    .getRange(rowIndex, 1, 1, 8)
    .setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);
  sheet
    .getRange(rowIndex, 9, 1, 1)
    .setBorder(false, false, false, false, false, false);
}

function syncBookingToSheet_(booking) {
  const sheetId = getBookingsSheetId_();
  if (!sheetId) {
    return { ok: false, skipped: true, error: 'BOOKINGS_SHEET_ID no configurado.' };
  }

  const bookingId = String(booking && booking.id || '').trim();
  const status = String(booking && booking.status || '').trim().toUpperCase();
  const isoDate = String(booking && booking.date || '').trim();
  const startHm = String(booking && booking.start || '').slice(0, 5);
  const endHm = String(booking && booking.end || '').slice(0, 5);

  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) {
    return { ok: false, error: 'booking.id no válido.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || !/^\d{2}:\d{2}$/.test(startHm) || !/^\d{2}:\d{2}$/.test(endHm)) {
    return { ok: false, error: 'Fecha u horario no válidos.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(sheetId);
    const tz = ss.getSpreadsheetTimeZone() || 'Europe/Madrid';
    const existing = findBookingMetadataLocation_(ss, bookingId);

    if (status !== 'APROBADA') {
      if (existing) {
        let deletedSheet = existing.sheet.getName();
        let deletedRow = existing.row;
        let current = existing;
        while (current) {
          deletedSheet = current.sheet.getName();
          deletedRow = current.row;
          current.sheet.deleteRow(deletedRow);
          current = findBookingMetadataLocation_(ss, bookingId);
        }
        SpreadsheetApp.flush();
        return { ok: true, action: 'deleted', sheet: deletedSheet, row: deletedRow };
      }
      return { ok: true, action: 'noop' };
    }

    const code = getAcademicYearCode_(isoDate);
    const targetSheet = findAcademicYearSheet_(ss, code, true);

    if (existing) {
      const sameSheet = existing.sheet.getSheetId() === targetSheet.getSheetId();
      const existingDate = cellDateToIso_(existing.sheet.getRange(existing.row, 1).getValue(), tz);
      const existingStart = cellStartTimeHm_(existing.sheet.getRange(existing.row, 2).getValue());
      if (sameSheet && existingDate === isoDate && existingStart === startHm) {
        writeBookingRow_(targetSheet, existing.row, booking, tz);
        SpreadsheetApp.flush();
        return { ok: true, action: 'updated', sheet: targetSheet.getName(), row: existing.row };
      }
      existing.sheet.deleteRow(existing.row);
    }

    const placement = computeChronologicalRow_(targetSheet, isoDate, startHm, tz);
    let targetRow = placement.row;
    if (placement.insertBefore) {
      targetSheet.insertRowBefore(targetRow);
    } else if (targetRow > targetSheet.getMaxRows()) {
      targetSheet.insertRowAfter(targetSheet.getMaxRows());
    }

    writeBookingRow_(targetSheet, targetRow, booking, tz);
    targetSheet
      .getRange(targetRow + ':' + targetRow)
      .addDeveloperMetadata(
        BOOKING_META_KEY_,
        bookingId,
        SpreadsheetApp.DeveloperMetadataVisibility.DOCUMENT
      );
    SpreadsheetApp.flush();

    return {
      ok: true,
      action: existing ? 'moved' : 'inserted',
      sheet: targetSheet.getName(),
      row: targetRow,
    };
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return jsonOut_({ ok: false });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const expected = getRelaySecret_();
    if (!expected || typeof body.secret !== 'string' || !timingSafeEqual_(body.secret, expected)) {
      return jsonOut_({ ok: false, error: 'No autorizado.' });
    }

    if (body.action === 'status') {
      return jsonOut_({
        ok: true,
        action: 'status',
        remaining: MailApp.getRemainingDailyQuota(),
        perMinute: MAX_EMAILS_PER_MINUTE_,
        sheetConfigured: Boolean(getBookingsSheetId_()),
      });
    }

    if (body.action === 'sync_sheet') {
      return jsonOut_(syncBookingToSheet_(body.booking));
    }

    if (!checkRateLimit_()) {
      return jsonOut_({ ok: false, error: 'Límite temporal de envíos superado.' });
    }

    const to = String(body.to || '').trim().toLowerCase();
    if (!isValidUgrEmail_(to)) {
      return jsonOut_({ ok: false, error: 'Destinatario fuera del dominio ugr.es.' });
    }

    const cc = String(body.cc || '').trim().toLowerCase();
    if (cc && !isValidUgrEmail_(cc)) {
      return jsonOut_({ ok: false, error: 'Destinatario en copia fuera del dominio ugr.es.' });
    }

    const subject = String(body.subject || '').replace(/[\r\n\x00-\x1F\x7F]+/g, ' ').trim();
    const text = String(body.text || '').trim();
    const html = String(body.html || '').trim();
    const replyTo = String(body.replyTo || '').trim().toLowerCase();

    if (!subject || subject.length > 200 || !isAllowedSubject_(subject)) {
      return jsonOut_({ ok: false, error: 'Asunto no permitido.' });
    }
    if (!text || text.length > 10000 || html.length > 30000) {
      return jsonOut_({ ok: false, error: 'Cuerpo del correo inválido o demasiado grande.' });
    }

    const neededQuota = cc && cc !== to ? 2 : 1;
    if (MailApp.getRemainingDailyQuota() < neededQuota) {
      return jsonOut_({ ok: false, error: 'Cuota diaria agotada.' });
    }

    const options = {
      to,
      subject,
      body: text,
      name: FIXED_SENDER_NAME_,
    };
    if (cc && cc !== to) options.cc = cc;
    if (html) options.htmlBody = html;
    const cleanReplyTo = sanitizeUgrReplyTo_(replyTo);
    if (cleanReplyTo) options.replyTo = cleanReplyTo;

    if (typeof body.ics === 'string' && body.ics.trim()) {
      const ics = body.ics.trim();
      if (ics.length > 10000 || !ics.startsWith('BEGIN:VCALENDAR') || !ics.endsWith('END:VCALENDAR')) {
        return jsonOut_({ ok: false, error: 'Adjunto de calendario no válido.' });
      }
      options.attachments = [
        Utilities.newBlob(ics, 'text/calendar; charset=utf-8; method=PUBLISH', 'reserva-polisociolab.ics'),
      ];
    }

    MailApp.sendEmail(options);
    return jsonOut_({ ok: true });
  } catch (err) {
    console.error('Error en Mail Relay:', err && err.message ? err.message : String(err));
    return jsonOut_({ ok: false, error: 'Error al procesar la petición.' });
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function limpiarTriggersAntiguos() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}
