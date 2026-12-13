// Detalle estacional discreto (solo diciembre, hora de Madrid).
// Activa automáticamente una nevada geométrica sutil confinada a la cabecera.
// Sin dependencias externas, sin innerHTML ni estilos inline (compatible con CSP estricta).

export function isDecemberInMadrid(now = new Date()) {
  const month = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    month: '2-digit',
  }).format(now);
  return month === '12';
}

export function initDecemberEasterEgg({ now = new Date() } = {}) {
  if (!isDecemberInMadrid(now)) return;

  const topbar = document.querySelector('.topbar');
  if (!topbar) return;

  const canvas = document.createElement('canvas');
  canvas.className = 'topbar-winter-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  topbar.prepend(canvas);

  let rafId = 0;
  let flakes = [];

  const reducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const isDarkTheme = () => {
    if (window.poliSocioTheme?.getResolved) {
      return window.poliSocioTheme.getResolved() === 'dark';
    }
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  };

  function resizeCanvas() {
    const rect = topbar.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function seedFlakes() {
    const rect = topbar.getBoundingClientRect();
    const count = Math.max(18, Math.min(46, Math.round(rect.width / 34)));
    flakes = Array.from({ length: count }, (_, idx) => ({
      x: (idx * 97.3) % Math.max(1, rect.width),
      y: (idx * 31.7) % Math.max(1, rect.height),
      size: idx % 4 === 0 ? 3 : 2,
      vy: 0.22 + (idx % 5) * 0.08,
      vx: -0.14 + (idx % 3) * 0.14,
      alpha: 0.22 + (idx % 4) * 0.12,
    }));
  }

  function drawFrame(animate) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = topbar.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    const dark = isDarkTheme();
    for (const f of flakes) {
      if (animate) {
        f.y += f.vy;
        f.x += f.vx;
        if (f.y > rect.height + 4) {
          f.y = -4;
          f.x = (f.x + rect.width * 0.37) % Math.max(1, rect.width);
        }
        if (f.x < -4) f.x = rect.width + 4;
        if (f.x > rect.width + 4) f.x = -4;
      }
      ctx.fillStyle = dark
        ? `rgba(226, 236, 250, ${(f.alpha * 0.65).toFixed(2)})`
        : `rgba(125, 168, 214, ${(f.alpha * 0.62).toFixed(2)})`;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), f.size, f.size);
    }

    if (animate && !document.hidden) {
      rafId = window.requestAnimationFrame(() => drawFrame(true));
    }
  }

  resizeCanvas();
  seedFlakes();
  drawFrame(!reducedMotion());

  window.addEventListener('resize', () => {
    resizeCanvas();
    seedFlakes();
    if (reducedMotion()) drawFrame(false);
  });

  window.addEventListener('polisociolab:themechange', () => {
    if (reducedMotion()) drawFrame(false);
  });

  const colorSchemeMedia = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  if (colorSchemeMedia && colorSchemeMedia.addEventListener) {
    colorSchemeMedia.addEventListener('change', () => {
      if (reducedMotion()) drawFrame(false);
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (reducedMotion()) return;
    if (document.hidden) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!rafId) {
      rafId = window.requestAnimationFrame(() => drawFrame(true));
    }
  });
}
