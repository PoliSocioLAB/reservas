// Solo se activa después de verificar la sesión del personal.
export function createPendingCounter({ badge, label, getCount }) {
  let enabled = false;
  let previous = 0;
  let timer;
  let sequence = 0;

  function render(count) {
    const total = Number.isSafeInteger(count) && count > 0 ? count : 0;
    if (total === previous) return;
    badge.hidden = total === 0;
    badge.textContent = total ? String(total) : '';
    label.textContent = total === 0 ? '' :
      total === 1 ? '1 solicitud pendiente' : `${total} solicitudes pendientes`;
    if (total > previous && badge.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      badge.animate([
        { transform: 'scale(0.82)' },
        { transform: 'scale(1.16)', offset: 0.42 },
        { transform: 'scale(1)' },
      ], { duration: 360, easing: 'ease-out' });
    }
    previous = total;
  }

  async function refresh() {
    clearTimeout(timer);
    const request = ++sequence;
    if (!enabled || document.hidden) return;
    let count = null;
    try {
      count = await getCount();
    } catch {
      // Si falla la red, conservar el acceso al panel sin mostrar un total desactualizado.
    }
    if (request !== sequence || document.hidden) return;
    render(count);
    timer = setTimeout(refresh, 30000);
  }

  function setEnabled(value) {
    enabled = value;
    if (!enabled) render(0);
    return refresh();
  }

  return { setEnabled, refresh };
}
