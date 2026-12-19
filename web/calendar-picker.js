import {
  addDays,
  addWeekdays,
  formatDateShortEs,
  formatMadridToday,
  isWeekendIso,
  mondayOf,
  normalizeToWeekday,
} from './shared.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SVG_NS = 'http://www.w3.org/2000/svg';

export const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export const WEEKDAY_SHORT_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatIsoDateUtc(date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function parseIsoYearMonth(iso) {
  if (!ISO_DATE_RE.test(String(iso || ''))) return null;
  const [y, m] = iso.split('-').map(Number);
  return { year: y, month: m };
}

export function shiftYearMonth(year, month, deltaMonths) {
  const d = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function formatMonthTitleEs(year, month) {
  return `${MONTH_NAMES_ES[month - 1]} ${year}`;
}

/**
 * Construye una rejilla mensual laborable (lunes a viernes, 5 columnas) sin sábados ni domingos.
 * @param {number} year Año de 4 cifras (ej. 2026)
 * @param {number} month Mes 1..12 (1 = enero, 12 = diciembre)
 */
export function buildMonthGrid(year, month) {
  const firstOfMonth = `${year}-${pad2(month)}-01`;
  const lastDayNum = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastOfMonth = `${year}-${pad2(month)}-${pad2(lastDayNum)}`;

  const firstWeekday = normalizeToWeekday(firstOfMonth, 1);
  const lastWeekday = normalizeToWeekday(lastOfMonth, -1);
  const gridStartIso = mondayOf(firstWeekday);
  const gridEndIso = addDays(mondayOf(lastWeekday), 4);

  const cells = [];
  let cursor = gridStartIso;
  while (cursor <= gridEndIso && cells.length < 30) {
    if (!isWeekendIso(cursor)) {
      const [cy, cm, cd] = cursor.split('-').map(Number);
      cells.push({
        iso: cursor,
        day: cd,
        inMonth: cy === year && cm === month,
        isWeekend: false,
      });
    }
    cursor = addDays(cursor, 1);
  }
  return cells;
}

function createSvgIcon(paths, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const el = document.createElementNS(SVG_NS, spec.tag);
    for (const [k, v] of Object.entries(spec.attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

function createCalendarIcon() {
  return createSvgIcon(
    [
      { tag: 'rect', attrs: { x: '3', y: '4', width: '18', height: '18', rx: '2' } },
      { tag: 'line', attrs: { x1: '16', y1: '2', x2: '16', y2: '6' } },
      { tag: 'line', attrs: { x1: '8', y1: '2', x2: '8', y2: '6' } },
      { tag: 'line', attrs: { x1: '3', y1: '10', x2: '21', y2: '10' } },
    ],
    16
  );
}

function createChevronIcon(dir) {
  return createSvgIcon(
    [{ tag: 'path', attrs: { d: dir === 'prev' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6' } }],
    16
  );
}

function isOutOfRange(iso, min, max) {
  if (min && iso < min) return true;
  if (max && iso > max) return true;
  return false;
}

function clampToBounds(iso, min, max, direction = 1) {
  let candidate = normalizeToWeekday(iso, direction);
  const minW = min ? normalizeToWeekday(min, 1) : '';
  const maxW = max ? normalizeToWeekday(max, -1) : '';
  if (minW && candidate < minW) candidate = minW;
  if (maxW && candidate > maxW) candidate = maxW;
  return candidate;
}

function monthExceedsMin(year, month, min) {
  if (!min) return false;
  const lastDay = formatIsoDateUtc(new Date(Date.UTC(year, month, 0)));
  return lastDay < min;
}

function monthExceedsMax(year, month, max) {
  if (!max) return false;
  const firstDay = formatIsoDateUtc(new Date(Date.UTC(year, month - 1, 1)));
  return firstDay > max;
}

/**
 * Mejora un <input type="date"> con un calendario mensual coherente con Plano de Aulario.
 * Conserva el <input> original como fuente de verdad de valor, min, max y evento 'change'.
 */
export function enhanceDateInput(
  input,
  {
    markWeekends = true,
    fullWidth = false,
    footerNote = '',
    placeholder = 'Seleccionar fecha',
    allowClear = false,
    todayIso = formatMadridToday,
    getHolidays = () => ({}),
  } = {}
) {
  if (!input || input.dataset.calendarEnhanced === 'true') {
    return { sync() {} };
  }
  input.dataset.calendarEnhanced = 'true';

  const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
  const popoverId = `${input.id || 'date'}-calendar-popover`;

  const wrap = document.createElement('div');
  wrap.className = fullWidth ? 'cal-control is-full' : 'cal-control';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);

  input.classList.add('visually-hidden');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = fullWidth ? 'cal-trigger is-full' : 'cal-trigger';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', popoverId);
  if (supportsPopover) {
    trigger.setAttribute('popovertarget', popoverId);
  }

  const labelEl = input.id ? document.querySelector(`label[for="${input.id}"]`) : null;
  if (labelEl) {
    if (!labelEl.id) labelEl.id = `${input.id}-label`;
    trigger.setAttribute('aria-labelledby', `${labelEl.id} ${popoverId}-value`);
    labelEl.addEventListener('click', (e) => {
      e.preventDefault();
      trigger.focus();
      togglePopover(true);
    });
  }

  const valueSpan = document.createElement('span');
  valueSpan.id = `${popoverId}-value`;
  valueSpan.className = 'cal-trigger-value';
  const iconSpan = document.createElement('span');
  iconSpan.className = 'cal-trigger-icon';
  iconSpan.appendChild(createCalendarIcon());
  trigger.append(valueSpan, iconSpan);
  wrap.appendChild(trigger);

  const popover = document.createElement('div');
  popover.id = popoverId;
  popover.className = 'cal-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Elegir fecha');
  if (supportsPopover) {
    popover.setAttribute('popover', 'auto');
  }

  // Cabecera del mes
  const head = document.createElement('div');
  head.className = 'cal-head';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'cal-nav-btn';
  prevBtn.setAttribute('aria-label', 'Mes anterior');
  prevBtn.appendChild(createChevronIcon('prev'));

  const titleEl = document.createElement('div');
  titleEl.className = 'cal-title';
  titleEl.setAttribute('aria-live', 'polite');

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'cal-nav-btn';
  nextBtn.setAttribute('aria-label', 'Mes siguiente');
  nextBtn.appendChild(createChevronIcon('next'));

  head.append(prevBtn, titleEl, nextBtn);

  // Días de la semana
  const weekdaysEl = document.createElement('div');
  weekdaysEl.className = 'cal-weekdays';
  weekdaysEl.setAttribute('aria-hidden', 'true');
  WEEKDAY_SHORT_ES.forEach((wd) => {
    const span = document.createElement('span');
    span.className = 'cal-weekday';
    span.textContent = wd;
    weekdaysEl.appendChild(span);
  });

  // Rejilla de días
  const gridEl = document.createElement('div');
  gridEl.className = 'cal-grid';
  gridEl.setAttribute('role', 'grid');
  gridEl.setAttribute('aria-label', 'Días del mes');

  // Pie del calendario
  const footer = document.createElement('div');
  footer.className = 'cal-footer';
  const noteEl = document.createElement('span');
  noteEl.className = 'cal-footer-note';
  noteEl.textContent = footerNote;
  noteEl.hidden = !footerNote;
  const footerActions = document.createElement('div');
  footerActions.className = 'cal-footer-actions';
  let clearBtn = null;
  if (allowClear) {
    clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'cal-clear-btn';
    clearBtn.textContent = 'Limpiar';
    footerActions.appendChild(clearBtn);
  }
  const todayBtn = document.createElement('button');
  todayBtn.type = 'button';
  todayBtn.className = 'cal-today-btn';
  todayBtn.textContent = 'Hoy';
  footerActions.appendChild(todayBtn);
  footer.append(noteEl, footerActions);

  popover.append(head, weekdaysEl, gridEl, footer);
  wrap.appendChild(popover);

  let viewYear = 2026;
  let viewMonth = 1;
  let focusedIso = '';
  let isOpen = false;

  function syncTriggerLabel() {
    const val = input.value;
    if (ISO_DATE_RE.test(val)) {
      valueSpan.textContent = formatDateShortEs(val);
      valueSpan.classList.remove('is-placeholder');
      trigger.dataset.hasValue = 'true';
    } else {
      valueSpan.textContent = placeholder;
      valueSpan.classList.add('is-placeholder');
      delete trigger.dataset.hasValue;
    }
    if (clearBtn) {
      clearBtn.disabled = !ISO_DATE_RE.test(val);
    }
  }

  function renderMonth({ moveFocus = false } = {}) {
    const today = todayIso();
    const selected = ISO_DATE_RE.test(input.value) ? input.value : '';
    const min = input.min || '';
    const max = input.max || '';
    const holidays = getHolidays() || {};

    titleEl.textContent = formatMonthTitleEs(viewYear, viewMonth);

    const prevYM = shiftYearMonth(viewYear, viewMonth, -1);
    const nextYM = shiftYearMonth(viewYear, viewMonth, 1);
    prevBtn.disabled = monthExceedsMin(prevYM.year, prevYM.month, min);
    nextBtn.disabled = monthExceedsMax(nextYM.year, nextYM.month, max);
    const todayIsWeekend = isWeekendIso(today);
    todayBtn.hidden = todayIsWeekend;
    todayBtn.disabled = todayIsWeekend || isOutOfRange(today, min, max);
    footer.hidden = !footerNote && !clearBtn && todayIsWeekend;

    const cells = buildMonthGrid(viewYear, viewMonth);
    const activeTarget =
      focusedIso && cells.some((c) => c.iso === focusedIso && !isOutOfRange(c.iso, min, max))
        ? focusedIso
        : selected && cells.some((c) => c.iso === selected && !isOutOfRange(c.iso, min, max))
          ? selected
          : cells.find((c) => c.inMonth && !isOutOfRange(c.iso, min, max))?.iso ||
            cells[0].iso;
    focusedIso = activeTarget;

    gridEl.replaceChildren();
    let focusButton = null;

    for (const cell of cells) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day';
      btn.dataset.iso = cell.iso;
      btn.textContent = String(cell.day);

      const disabled = isOutOfRange(cell.iso, min, max);
      btn.disabled = disabled;

      const holidayName = holidays[cell.iso] || '';
      if (!cell.inMonth) btn.classList.add('is-outside');
      if (markWeekends && cell.isWeekend) btn.classList.add('is-weekend');
      if (holidayName) {
        btn.classList.add('is-holiday');
        btn.title = `Festivo: ${holidayName}`;
      }
      if (cell.iso === today) btn.classList.add('is-today');

      const isSelected = cell.iso === selected;
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (cell.iso === today) btn.setAttribute('aria-current', 'date');
      btn.setAttribute(
        'aria-label',
        `${formatDateShortEs(cell.iso)}${cell.iso === today ? ', hoy' : ''}${holidayName ? `, festivo: ${holidayName}` : ''}`
      );
      btn.tabIndex = cell.iso === activeTarget ? 0 : -1;

      if (cell.iso === activeTarget) focusButton = btn;

      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        commitDate(cell.iso);
      });

      gridEl.appendChild(btn);
    }

    if (moveFocus && focusButton) {
      focusButton.focus();
    }
  }

  function openCalendar() {
    const min = input.min || '';
    const max = input.max || '';
    const raw = ISO_DATE_RE.test(input.value) ? input.value : '';
    const baseIso =
      raw && !isWeekendIso(raw) && !isOutOfRange(raw, min, max)
        ? raw
        : clampToBounds(todayIso(), min, max, 1);
    const ym = parseIsoYearMonth(baseIso) || parseIsoYearMonth(normalizeToWeekday(todayIso(), 1));
    viewYear = ym.year;
    viewMonth = ym.month;
    focusedIso = baseIso;
    renderMonth({ moveFocus: true });
  }

  function closePopover({ returnFocus = false } = {}) {
    if (supportsPopover) {
      if (popover.matches(':popover-open')) popover.hidePopover();
    } else if (isOpen) {
      isOpen = false;
      popover.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
    }
    if (returnFocus) trigger.focus();
  }

  function togglePopover(forceOpen) {
    if (supportsPopover) {
      const open = popover.matches(':popover-open');
      if (forceOpen === true && !open) popover.showPopover();
      else if (forceOpen === false && open) popover.hidePopover();
      else if (forceOpen === undefined) popover.togglePopover();
      return;
    }
    const next = forceOpen === undefined ? !isOpen : forceOpen;
    if (next === isOpen) return;
    isOpen = next;
    popover.classList.toggle('is-open', isOpen);
    trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (isOpen) openCalendar();
  }

  function commitDate(iso) {
    const min = input.min || '';
    const max = input.max || '';
    const next = clampToBounds(iso, min, max);
    const changed = input.value !== next;
    input.value = next;
    syncTriggerLabel();
    closePopover({ returnFocus: true });
    if (changed) {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function moveDayFocus(deltaDays, { weekdayStep = false } = {}) {
    const min = input.min || '';
    const max = input.max || '';
    const base = normalizeToWeekday(focusedIso || input.value || todayIso(), 1);
    const stepped = weekdayStep ? addWeekdays(base, deltaDays) : addDays(base, deltaDays);
    const candidate = clampToBounds(stepped, min, max, deltaDays < 0 ? -1 : 1);
    const ym = parseIsoYearMonth(candidate);
    if (!ym) return;
    viewYear = ym.year;
    viewMonth = ym.month;
    focusedIso = candidate;
    renderMonth({ moveFocus: true });
  }

  if (supportsPopover) {
    popover.addEventListener('toggle', (e) => {
      isOpen = e.newState === 'open';
      trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (isOpen) {
        openCalendar();
      }
    });
  } else {
    trigger.addEventListener('click', () => togglePopover());
    document.addEventListener('click', (e) => {
      if (isOpen && !wrap.contains(e.target)) {
        closePopover();
      }
    });
  }

  prevBtn.addEventListener('click', () => {
    const next = shiftYearMonth(viewYear, viewMonth, -1);
    viewYear = next.year;
    viewMonth = next.month;
    focusedIso = '';
    renderMonth();
  });

  nextBtn.addEventListener('click', () => {
    const next = shiftYearMonth(viewYear, viewMonth, 1);
    viewYear = next.year;
    viewMonth = next.month;
    focusedIso = '';
    renderMonth();
  });

  todayBtn.addEventListener('click', () => {
    const today = todayIso();
    if (!isWeekendIso(today)) commitDate(today);
  });

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      const changed = input.value !== '';
      input.value = '';
      syncTriggerLabel();
      closePopover({ returnFocus: true });
      if (changed) {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  popover.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePopover({ returnFocus: true });
      return;
    }
    if (!gridEl.contains(document.activeElement)) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveDayFocus(-1, { weekdayStep: true });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveDayFocus(1, { weekdayStep: true });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveDayFocus(-7);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveDayFocus(7);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      const next = shiftYearMonth(viewYear, viewMonth, -1);
      if (!monthExceedsMin(next.year, next.month, input.min || '')) {
        viewYear = next.year;
        viewMonth = next.month;
        focusedIso = clampToBounds(
          `${viewYear}-${pad2(viewMonth)}-01`,
          input.min || '',
          input.max || ''
        );
        renderMonth({ moveFocus: true });
      }
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      const next = shiftYearMonth(viewYear, viewMonth, 1);
      if (!monthExceedsMax(next.year, next.month, input.max || '')) {
        viewYear = next.year;
        viewMonth = next.month;
        focusedIso = clampToBounds(
          `${viewYear}-${pad2(viewMonth)}-01`,
          input.min || '',
          input.max || ''
        );
        renderMonth({ moveFocus: true });
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      const d = new Date(`${focusedIso}T00:00:00Z`);
      const isoDay = d.getUTCDay() || 7;
      moveDayFocus(-(isoDay - 1));
    } else if (e.key === 'End') {
      e.preventDefault();
      const d = new Date(`${focusedIso}T00:00:00Z`);
      const isoDay = d.getUTCDay() || 7;
      moveDayFocus(5 - isoDay);
    }
  });

  input.addEventListener('change', syncTriggerLabel);
  syncTriggerLabel();

  return {
    sync() {
      syncTriggerLabel();
      if (isOpen) renderMonth();
    },
  };
}
