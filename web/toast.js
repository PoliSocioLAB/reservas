// Sistema de avisos flotantes apilables (toasts) y cola serializada en segundo plano.
// Cumple CSP estricto (sin inline styles, sin innerHTML) y WCAG 2.1 AA.

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgIcon(kind) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  if (kind === 'ok') {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M20 6 9 17l-5-5');
    svg.appendChild(path);
    return svg;
  }

  if (kind === 'error') {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '9');
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', 'M12 8v5');
    const dot = document.createElementNS(SVG_NS, 'path');
    dot.setAttribute('d', 'M12 16.5h.01');
    svg.append(circle, line, dot);
    return svg;
  }

  if (kind === 'close') {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M18 6 6 18M6 6l12 12');
    svg.appendChild(path);
    return svg;
  }

  if (kind === 'queued') {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '9');
    const hand = document.createElementNS(SVG_NS, 'path');
    hand.setAttribute('d', 'M12 7.5v4.5l3 1.5');
    svg.append(circle, hand);
    return svg;
  }

  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '9');
  const stem = document.createElementNS(SVG_NS, 'path');
  stem.setAttribute('d', 'M12 11v5');
  const dot = document.createElementNS(SVG_NS, 'path');
  dot.setAttribute('d', 'M12 8h.01');
  svg.append(circle, stem, dot);
  return svg;
}

function buildStatusIndicator(kind) {
  const wrap = document.createElement('span');
  wrap.className = 'toast-icon';
  wrap.setAttribute('aria-hidden', 'true');
  if (kind === 'pending') {
    const spinner = document.createElement('span');
    spinner.className = 'toast-spinner';
    wrap.appendChild(spinner);
  } else {
    wrap.appendChild(createSvgIcon(kind));
  }
  return wrap;
}

/**
 * Cola FIFO de concurrencia 1 para trabajos en segundo plano (p. ej., puente Apps Script).
 * Evita contención en LockService y permite encadenar acciones rápidas desde la interfaz.
 */
export function createSerialQueue({ onCountChange } = {}) {
  const queue = [];
  let running = false;
  let pendingCount = 0;

  const notifyCount = () => {
    if (typeof onCountChange === 'function') {
      onCountChange(pendingCount);
    }
  };

  const pump = async () => {
    if (running) return;
    running = true;
    while (queue.length > 0) {
      const item = queue.shift();
      try {
        if (typeof item.onStart === 'function') item.onStart();
        const result = await item.task();
        item.resolve(result);
      } catch (err) {
        item.reject(err);
      } finally {
        pendingCount = Math.max(0, pendingCount - 1);
        notifyCount();
      }
    }
    running = false;
  };

  return {
    enqueue(task, { onStart } = {}) {
      pendingCount += 1;
      const queuedBehind = running || queue.length > 0;
      notifyCount();
      const promise = new Promise((resolve, reject) => {
        queue.push({ task, onStart, resolve, reject });
      });
      pump();
      return { promise, queuedBehind };
    },
    size() {
      return pendingCount;
    },
  };
}

/**
 * Espera a que terminen las animaciones/transiciones CSS activas en un elemento,
 * con tope de seguridad para entornos sin animaciones o reduced motion.
 */
export async function waitElementAnimations(el, timeoutMs = 450) {
  if (!el || typeof el.getAnimations !== 'function') return;
  const animations = el.getAnimations().filter((anim) => anim.playState === 'running');
  if (!animations.length) return;
  await Promise.race([
    Promise.allSettled(animations.map((anim) => anim.finished)),
    new Promise((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

function hasOpenModalDialog() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('dialog[open]'));
}

export function createToastManager({
  container,
  liveRegion = null,
  maxVisible = 4,
} = {}) {
  const activeEntries = [];
  let lastFocusBeforeStack = null;
  let deferredOpenListener = false;

  const supportsPopover =
    typeof HTMLElement !== 'undefined' &&
    Object.hasOwn(HTMLElement.prototype, 'popover') &&
    Boolean(container && typeof container.showPopover === 'function');

  const isStackOpen = () => {
    if (!container) return false;
    if (supportsPopover) {
      try {
        return container.matches(':popover-open');
      } catch {
        return container.dataset.open === 'true';
      }
    }
    return container.dataset.open === 'true';
  };

  const openStack = () => {
    if (!container || !activeEntries.length) return;
    if (hasOpenModalDialog()) {
      if (!deferredOpenListener && typeof document !== 'undefined') {
        deferredOpenListener = true;
        const onDialogClose = () => {
          if (!hasOpenModalDialog()) {
            document.removeEventListener('close', onDialogClose, true);
            deferredOpenListener = false;
            if (activeEntries.length) openStack();
          }
        };
        document.addEventListener('close', onDialogClose, true);
      }
      return;
    }
    if (isStackOpen()) return;
    if (supportsPopover) {
      try {
        container.showPopover();
        return;
      } catch {
        // Fallback manual si el navegador rechaza showPopover en este estado
      }
    }
    container.dataset.open = 'true';
  };

  const closeStackIfEmpty = () => {
    if (!container || activeEntries.length > 0) return;
    if (supportsPopover) {
      try {
        if (container.matches(':popover-open')) container.hidePopover();
      } catch {
        // Ignorar si ya estaba cerrado
      }
    }
    delete container.dataset.open;
  };

  const announce = (title, detail, { kind = 'info', hasAction = false } = {}) => {
    const parts = [String(title || '').trim(), String(detail || '').trim()].filter(Boolean);
    if (!parts.length) return;
    if (hasAction) parts.push('Acciones disponibles.');
    const text = parts.join('. ');

    if (typeof document !== 'undefined' && typeof document.ariaNotify === 'function') {
      try {
        document.ariaNotify(text, { priority: kind === 'error' ? 'high' : 'normal' });
        return;
      } catch {
        // Fallback a live region
      }
    }
    if (liveRegion) {
      liveRegion.textContent = '';
      window.setTimeout(() => {
        liveRegion.textContent = text;
      }, 30);
    }
  };

  if (container) {
    container.addEventListener('focusin', (event) => {
      if (!container.contains(event.relatedTarget) && event.relatedTarget instanceof HTMLElement) {
        lastFocusBeforeStack = event.relatedTarget;
      }
    });
  }

  const trimOverflow = () => {
    while (activeEntries.length > maxVisible) {
      const oldestSettled = activeEntries.find(
        (entry) => !entry.closing && (entry.kind === 'ok' || entry.kind === 'info')
      );
      if (!oldestSettled) break;
      oldestSettled.dismiss({ immediate: false, reason: 'overflow' });
    }
  };

  const show = ({
    title = '',
    detail = '',
    kind = 'info',
    duration = 4000,
    action = null,
    shouldAnnounce = true,
  } = {}) => {
    if (!container) {
      return {
        update() {},
        dismiss() {},
      };
    }

    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.kind = kind;

    let iconWrap = buildStatusIndicator(kind);

    const body = document.createElement('div');
    body.className = 'toast-body';

    const titleEl = document.createElement('p');
    titleEl.className = 'toast-title';
    titleEl.textContent = title;
    titleEl.hidden = !title;

    const detailEl = document.createElement('p');
    detailEl.className = 'toast-detail';
    detailEl.textContent = detail;
    detailEl.hidden = !detail;

    const actionWrap = document.createElement('div');
    actionWrap.className = 'toast-actions';
    actionWrap.hidden = true;

    body.append(titleEl, detailEl, actionWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Cerrar aviso');
    closeBtn.title = 'Cerrar aviso';
    closeBtn.appendChild(createSvgIcon('close'));

    el.append(iconWrap, body, closeBtn);

    const entry = {
      el,
      kind,
      closing: false,
      timerId: null,
      remainingMs: 0,
      startedAt: 0,
      hovered: false,
      focused: false,
      dismiss: null,
    };

    const clearTimer = () => {
      if (entry.timerId !== null) {
        window.clearTimeout(entry.timerId);
        entry.timerId = null;
      }
    };

    const scheduleAutoDismiss = (ms) => {
      clearTimer();
      entry.remainingMs = ms > 0 ? ms : 0;
      if (entry.remainingMs <= 0 || entry.hovered || entry.focused || entry.closing) return;
      entry.startedAt = Date.now();
      entry.timerId = window.setTimeout(() => {
        entry.timerId = null;
        entry.remainingMs = 0;
        entry.dismiss({ reason: 'timeout' });
      }, entry.remainingMs);
    };

    const pauseTimer = () => {
      if (entry.timerId === null) return;
      const elapsed = Date.now() - entry.startedAt;
      entry.remainingMs = Math.max(1500, entry.remainingMs - elapsed);
      clearTimer();
    };

    const resumeTimer = () => {
      if (entry.hovered || entry.focused || entry.closing || entry.remainingMs <= 0) return;
      scheduleAutoDismiss(entry.remainingMs);
    };

    const renderAction = (nextAction) => {
      const hadFocus =
        typeof document !== 'undefined' &&
        document.activeElement instanceof Node &&
        actionWrap.contains(document.activeElement);
      actionWrap.replaceChildren();
      if (nextAction && typeof nextAction.onClick === 'function' && nextAction.label) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toast-action-btn';
        if (nextAction.tone) btn.dataset.tone = nextAction.tone;
        btn.textContent = nextAction.label;
        btn.addEventListener('click', () => nextAction.onClick(handle));
        actionWrap.appendChild(btn);
        actionWrap.hidden = false;
        if (hadFocus) btn.focus();
      } else {
        actionWrap.hidden = true;
        if (hadFocus && closeBtn.isConnected) closeBtn.focus();
      }
    };

    const restoreFocusAfterDismiss = (wasFocused) => {
      if (!wasFocused) return;
      const nextEntry = activeEntries.find((item) => !item.closing && item !== entry);
      if (nextEntry) {
        const target = nextEntry.el.querySelector('.toast-action-btn, .toast-close');
        if (target instanceof HTMLElement) {
          target.focus();
          return;
        }
      }
      if (lastFocusBeforeStack && lastFocusBeforeStack.isConnected) {
        lastFocusBeforeStack.focus();
      }
    };

    entry.dismiss = async ({ immediate = false, reason = 'manual' } = {}) => {
      if (entry.closing) return;
      entry.closing = true;
      clearTimer();

      const wasFocused =
        reason === 'manual' &&
        typeof document !== 'undefined' &&
        document.activeElement instanceof Node &&
        el.contains(document.activeElement);

      const idx = activeEntries.indexOf(entry);
      if (idx !== -1) activeEntries.splice(idx, 1);

      restoreFocusAfterDismiss(wasFocused);

      if (!immediate) {
        el.dataset.closing = 'true';
        await waitElementAnimations(el, 320);
      }
      el.remove();
      closeStackIfEmpty();
    };

    el.addEventListener('pointerenter', () => {
      entry.hovered = true;
      pauseTimer();
    });
    el.addEventListener('pointerleave', () => {
      entry.hovered = false;
      resumeTimer();
    });
    el.addEventListener('focusin', () => {
      entry.focused = true;
      pauseTimer();
    });
    el.addEventListener('focusout', (event) => {
      if (!el.contains(event.relatedTarget)) {
        entry.focused = false;
        resumeTimer();
      }
    });
    closeBtn.addEventListener('click', () => {
      entry.dismiss({ reason: 'manual' });
    });

    const handle = {
      update({
        title: nextTitle,
        detail: nextDetail,
        kind: nextKind,
        duration: nextDuration,
        action: nextAction,
        shouldAnnounce: announceUpdate = true,
      } = {}) {
        if (entry.closing) return;
        if (typeof nextKind === 'string' && nextKind !== entry.kind) {
          entry.kind = nextKind;
          el.dataset.kind = nextKind;
          const replacement = buildStatusIndicator(nextKind);
          iconWrap.replaceWith(replacement);
          iconWrap = replacement;
        }
        if (nextTitle !== undefined) {
          titleEl.textContent = nextTitle;
          titleEl.hidden = !nextTitle;
        }
        if (nextDetail !== undefined) {
          detailEl.textContent = nextDetail;
          detailEl.hidden = !nextDetail;
        }
        if (nextAction !== undefined) {
          renderAction(nextAction);
        }
        if (nextDuration !== undefined) {
          scheduleAutoDismiss(nextDuration);
        }
        if (announceUpdate && (entry.kind === 'ok' || entry.kind === 'error')) {
          announce(titleEl.textContent, detailEl.textContent, {
            kind: entry.kind,
            hasAction: !actionWrap.hidden,
          });
        }
      },
      dismiss(opts) {
        return entry.dismiss(opts);
      },
    };

    renderAction(action);
    activeEntries.push(entry);
    container.appendChild(el);
    openStack();
    trimOverflow();
    scheduleAutoDismiss(duration);

    if (shouldAnnounce && kind !== 'queued') {
      announce(title, detail, { kind, hasAction: !actionWrap.hidden });
    }

    return handle;
  };

  return {
    show,
    focusFirst() {
      const target = container?.querySelector('.toast:not([data-closing="true"]) .toast-action-btn, .toast:not([data-closing="true"]) .toast-close');
      if (target instanceof HTMLElement) {
        target.focus();
        return true;
      }
      return false;
    },
    clearAll() {
      for (const entry of [...activeEntries]) {
        entry.dismiss({ immediate: true, reason: 'clear' });
      }
    },
    count() {
      return activeEntries.length;
    },
  };
}
