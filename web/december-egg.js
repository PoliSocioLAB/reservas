// Detalle estacional discreto (solo diciembre, hora de Madrid).
// Activa automáticamente una nevada geométrica confinada a la cabecera.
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
  let tick = 0;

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
    const count = Math.max(22, Math.min(52, Math.round(rect.width / 28)));
    flakes = Array.from({ length: count }, (_, idx) => {
      const crystal = idx % 3 === 0;
      return {
        x: (idx * 97.3 + 17) % Math.max(1, rect.width),
        y: (idx * 31.7 + 9) % Math.max(1, rect.height),
        crystal,
        radius: crystal ? 3.5 + (idx % 3) * 0.9 : 1.5 + (idx % 3) * 0.55,
        vy: crystal ? 0.24 + (idx % 4) * 0.06 : 0.16 + (idx % 4) * 0.05,
        vx: -0.1 + (idx % 3) * 0.1,
        angle: (idx * 0.7) % Math.PI,
        vAngle: (idx % 2 === 0 ? 1 : -1) * (0.004 + (idx % 3) * 0.002),
        phase: idx * 0.9,
        alpha: crystal ? 0.42 + (idx % 3) * 0.11 : 0.34 + (idx % 4) * 0.09,
      };
    });
  }

  function drawCrystal(ctx, x, y, r, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      const dx = Math.cos(a) * r;
      const dy = Math.sin(a) * r;
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawFrame(animate) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = topbar.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (animate) tick += 0.018;

    const dark = isDarkTheme();
    ctx.lineWidth = 1.15;
    ctx.lineCap = 'round';

    for (const f of flakes) {
      if (animate) {
        f.y += f.vy;
        f.x += f.vx + Math.sin(tick + f.phase) * 0.14;
        f.angle += f.vAngle;
        if (f.y > rect.height + 6) {
          f.y = -6;
          f.x = (f.x + rect.width * 0.37) % Math.max(1, rect.width);
        }
        if (f.x < -6) f.x = rect.width + 6;
        if (f.x > rect.width + 6) f.x = -6;
      }

      const color = dark
        ? `rgba(219, 234, 254, ${f.alpha.toFixed(2)})`
        : `rgba(56, 126, 194, ${f.alpha.toFixed(2)})`;

      if (f.crystal) {
        ctx.strokeStyle = color;
        drawCrystal(ctx, f.x, f.y, f.radius, f.angle);
      } else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
        ctx.fill();
      }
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
