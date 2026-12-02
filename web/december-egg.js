// Detalle estacional discreto (solo diciembre, hora de Madrid).
// Sin dependencias externas, sin innerHTML ni estilos inline (compatible con CSP estricta).

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'polisociolab-december-snow';

export function isDecemberInMadrid(now = new Date()) {
  const month = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    month: '2-digit',
  }).format(now);
  return month === '12';
}

function createWinterStarIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');

  // Estrella geométrica de 6 puntas (trazo arquitectónico fino, sin emoji ni clip-art)
  const lines = [
    ['12', '3', '12', '21'],
    ['4.2', '7.5', '19.8', '16.5'],
    ['19.8', '7.5', '4.2', '16.5'],
  ];
  for (const [x1, y1, x2, y2] of lines) {
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    svg.appendChild(line);
  }
  return svg;
}

export function initDecemberEasterEgg({ now = new Date() } = {}) {
  if (!isDecemberInMadrid(now)) return;

  const topbar = document.querySelector('.topbar');
  const footerNav = document.querySelector('.footer-nav');
  if (!topbar || !footerNav) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'winter-colophon-btn';
  btn.setAttribute('aria-pressed', 'false');
  btn.setAttribute('title', 'Diciembre en Granada');

  const labelSpan = document.createElement('span');
  labelSpan.textContent = 'Diciembre';
  btn.append(createWinterStarIcon(), labelSpan);
  footerNav.prepend(btn);

  let canvas = null;
  let rafId = 0;
  let flakes = [];
  let active = false;

  const reducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function resizeCanvas() {
    if (!canvas) return;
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
      x: ((idx * 97.3) % Math.max(1, rect.width)),
      y: ((idx * 31.7) % Math.max(1, rect.height)),
      size: idx % 4 === 0 ? 3 : 2,
      vy: 0.22 + (idx % 5) * 0.08,
      vx: -0.14 + (idx % 3) * 0.14,
      alpha: 0.22 + (idx % 4) * 0.12,
    }));
  }

  function drawFrame(animate) {
    if (!canvas || !active) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = topbar.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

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
      ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha.toFixed(2)})`;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), f.size, f.size);
    }

    if (animate && !document.hidden) {
      rafId = window.requestAnimationFrame(() => drawFrame(true));
    }
  }

  function startSnow() {
    if (active) return;
    active = true;
    topbar.classList.add('is-winter-active');
    btn.setAttribute('aria-pressed', 'true');
    labelSpan.textContent = 'Felices fiestas';

    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'topbar-winter-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      topbar.prepend(canvas);
    }
    resizeCanvas();
    seedFlakes();
    drawFrame(!reducedMotion());
    try {
      sessionStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // Ignorar si sessionStorage está restringido
    }
  }

  function stopSnow() {
    if (!active) return;
    active = false;
    window.cancelAnimationFrame(rafId);
    rafId = 0;
    topbar.classList.remove('is-winter-active');
    btn.setAttribute('aria-pressed', 'false');
    labelSpan.textContent = 'Diciembre';
    if (canvas) {
      canvas.remove();
      canvas = null;
    }
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignorar si sessionStorage está restringido
    }
  }

  btn.addEventListener('click', () => {
    if (active) stopSnow();
    else startSnow();
  });

  window.addEventListener('resize', () => {
    if (!active) return;
    resizeCanvas();
    seedFlakes();
    if (reducedMotion()) drawFrame(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (!active || reducedMotion()) return;
    if (document.hidden) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!rafId) {
      rafId = window.requestAnimationFrame(() => drawFrame(true));
    }
  });

  try {
    if (sessionStorage.getItem(STORAGE_KEY) === '1') {
      startSnow();
    }
  } catch {
    // Ignorar si sessionStorage está restringido
  }
}
