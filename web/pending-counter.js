// Solo se activa después de verificar la sesión del personal.
export function createPendingCounter({ badge, label, getPending, onArrival }) {
  let enabled = false;
  let previous = 0;
  let newest = null;
  let timer;
  let sequence = 0;

  function render(count, arrived = false) {
    const total = Number.isSafeInteger(count) && count > 0 ? count : 0;
    if (total === previous && !arrived) return;
    badge.hidden = total === 0;
    badge.textContent = total ? String(total) : '';
    label.textContent = total === 0 ? '' :
      total === 1 ? '1 solicitud pendiente' : `${total} solicitudes pendientes`;
    if ((arrived || total > previous) && badge.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
    let result = null;
    try {
      result = await getPending();
    } catch {
      // Si falla la red, conservar el acceso al panel sin mostrar un total desactualizado.
    }
    if (request !== sequence || document.hidden) return;
    timer = setTimeout(refresh, 5 * 60 * 1000);
    if (!result || !Number.isSafeInteger(result.count)) {
      render(0);
      return;
    }
    // El total puede permanecer igual si se resuelve otra solicitud mientras tanto.
    const latest = Date.parse(result.latest) || 0;
    const arrived = newest !== null && latest > newest;
    newest = Math.max(newest ?? 0, latest);
    render(result.count, arrived);
    if (arrived) onArrival();
  }

  function setEnabled(value) {
    enabled = value;
    if (!enabled) {
      newest = null;
      render(0);
    }
    return refresh();
  }

  return { setEnabled, refresh };
}

// El navegador puede exigir una interacción antes de permitir el audio.
export function createPendingSound(button) {
  const key = 'polisociolab-pending-sound';
  let context;
  let muted = false;
  try { muted = localStorage.getItem(key) === 'off'; } catch { /* Almacenamiento opcional. */ }

  function unlock({ preview = false } = {}) {
    if (muted || button.hidden) return;
    try {
      context ??= new AudioContext();
      if (context.state === 'running') {
        if (preview) play();
        return;
      }
      if (context.state === 'suspended') {
        context.resume().then(() => {
          if (preview) play();
        }).catch(() => {});
      }
    } catch { /* El contador funciona también sin audio. */ }
  }

  function play() {
    if (muted || button.hidden || context?.state !== 'running') return;
    for (const [frequency, delay] of [[659.25, 0], [880, 0.12]]) {
      const start = context.currentTime + delay;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.055, start + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(start + 0.37);
    }
  }

  function setStaff(active) {
    button.hidden = !active || !window.AudioContext;
    button.setAttribute('aria-pressed', String(!muted));
    if (button.hidden && context) {
      context.close().catch(() => {});
      context = null;
    }
  }

  button.addEventListener('click', () => {
    muted = !muted;
    button.setAttribute('aria-pressed', String(!muted));
    try { localStorage.setItem(key, muted ? 'off' : 'on'); } catch { /* Solo esta pestaña. */ }
    if (!muted) unlock({ preview: true });
  });
  const unlockPassive = () => unlock();
  document.addEventListener('click', unlockPassive, true);
  document.addEventListener('keydown', unlockPassive, true);
  return { setStaff, play };
}
