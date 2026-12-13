(() => {
  "use strict";

  const msgPrefix = document.getElementById("msgPrefix");
  const missingPathEl = document.getElementById("missingPath");
  const msgSuffix = document.getElementById("msgSuffix");

  function sanitizePath(raw) {
    const cleaned = String(raw || "/").replace(/[\u0000-\u001f\u007f]/g, "");
    return cleaned.length > 64 ? `${cleaned.slice(0, 61)}…` : cleaned;
  }

  // Adapta el mensaje al contexto real: portal /reservas/, errores comunes o raíz de PoliSocioLAB
  function hydrateContextMessage() {
    if (!msgPrefix || !missingPathEl || !msgSuffix) return;

    const rawPath = window.location.pathname || "/";
    const lower = rawPath.toLowerCase();

    if (lower === "/404.html" || lower === "/reservas/404.html") {
      missingPathEl.hidden = true;
      msgPrefix.textContent =
        "Esta dirección no existe o se ha movido dentro de PoliSocioLAB.";
      msgSuffix.textContent = "";
      return;
    }

    const displayPath = sanitizePath(rawPath);
    missingPathEl.hidden = false;
    missingPathEl.textContent = displayPath;

    if (lower.startsWith("/reservas/")) {
      msgPrefix.textContent = "La ruta ";
      msgSuffix.textContent = " no existe en el portal de reservas.";
    } else if (
      /^\/(reserva|reservar|laboratorio|laboratorios|horario|horarios|salas|citas)\b/.test(
        lower
      )
    ) {
      msgPrefix.textContent = "La ruta ";
      msgSuffix.textContent =
        " no existe. El portal de reservas está disponible en /reservas/.";
    } else {
      msgPrefix.textContent = "La ruta ";
      msgSuffix.textContent =
        " no corresponde a ninguna página publicada en PoliSocioLAB.";
    }
  }

  hydrateContextMessage();

  // Matriz modular arquitectónica "404" reactiva al cursor (estática en reposo)
  const canvas = document.getElementById("notFoundCanvas");
  const spacer = document.querySelector(".nf-spacer");
  if (!canvas || !spacer) return;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  const reducedMotionQuery = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  );
  let prefersReduced = reducedMotionQuery.matches;

  const LIGHT_COLORS = {
    paper: "#F6F6F4",
    plate: "#FFFFFF",
    ink: "#181B20",
    inkSoft: "rgba(24, 27, 32, 0.34)",
    brand: "#B84408",
    brandWash: "rgba(184, 68, 8, 0.09)",
    brandDash: "rgba(184, 68, 8, 0.62)",
    guide: "rgba(20, 22, 25, 0.08)",
  };

  const DARK_COLORS = {
    paper: "#0F1216",
    plate: "#181D24",
    ink: "#EEF1F6",
    inkSoft: "rgba(238, 241, 246, 0.28)",
    brand: "#F38023",
    brandWash: "rgba(243, 128, 35, 0.14)",
    brandDash: "rgba(243, 128, 35, 0.75)",
    guide: "rgba(238, 241, 246, 0.08)",
  };

  const colorSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function getPalette() {
    const dark = window.poliSocioTheme?.getResolved
      ? window.poliSocioTheme.getResolved() === "dark"
      : colorSchemeQuery.matches;
    return dark ? DARK_COLORS : LIGHT_COLORS;
  }

  let COLORS = getPalette();

  // Matriz geométrica 15x7 para "4 0 4" (el 0 central es el espacio vacío en naranja discontinuo)
  const GLYPH_MAP = [
    "1..1..2222..1..1",
    "1..1..2..2..1..1",
    "1..1..2..2..1..1",
    "1111..2..2..1111",
    "...1..2..2.....1",
    "...1..2..2.....1",
    "...1..2222.....1",
  ];

  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let tiles = [];
  let rafId = 0;
  let lastTime = performance.now();

  const pointer = {
    x: -9999,
    y: -9999,
    vx: 0,
    vy: 0,
    active: false,
    overUi: false,
  };

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function buildTiles() {
    const rect = spacer.getBoundingClientRect();
    const cols = GLYPH_MAP[0].length;
    const rows = GLYPH_MAP.length;

    const maxW = Math.min(width - 48, 660);
    const maxH = Math.max(110, rect.height - 16);
    const step = clamp(Math.min(maxW / cols, maxH / rows), 15, 36);
    const size = step * 0.78;

    const totalW = (cols - 1) * step + size;
    const totalH = (rows - 1) * step + size;
    const startX = (width - totalW) * 0.5 + size * 0.5;
    const startY = rect.top + (rect.height - totalH) * 0.5 + size * 0.5;

    const next = [];
    for (let r = 0; r < rows; r += 1) {
      const line = GLYPH_MAP[r];
      for (let c = 0; c < cols; c += 1) {
        const ch = line[c];
        if (ch === ".") continue;
        next.push({
          bx: startX + c * step,
          by: startY + r * step,
          size,
          kind: ch === "2" ? "missing" : "solid",
          ox: 0,
          oy: 0,
          vx: 0,
          vy: 0,
          rot: 0,
          vrot: 0,
        });
      }
    }
    tiles = next;
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    buildTiles();
    render();
  }

  function stepPhysics(dt) {
    const scale = clamp(dt * 60, 0.35, 2.0);
    const pActive = pointer.active && !pointer.overUi && !prefersReduced;
    const fieldR = 135;
    let moving = false;

    for (let i = 0; i < tiles.length; i += 1) {
      const t = tiles[i];

      if (pActive) {
        const sx = t.bx + t.ox;
        const sy = t.by + t.oy;
        const dx = sx - pointer.x;
        const dy = sy - pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < fieldR && d > 0.5) {
          const fall = 1 - d / fieldR;
          const force = fall * fall * 2.3;
          t.vx += ((dx / d) * force + pointer.vx * 0.045 * fall) * scale;
          t.vy += ((dy / d) * force + pointer.vy * 0.045 * fall) * scale;
          t.vrot += ((dx * pointer.vy - dy * pointer.vx) * 0.00018 * fall) * scale;
        }
      }

      t.vx += -t.ox * 0.14 * scale;
      t.vy += -t.oy * 0.14 * scale;
      const damp = Math.pow(0.78, scale);
      t.vx *= damp;
      t.vy *= damp;
      t.ox += t.vx * scale;
      t.oy += t.vy * scale;

      t.vrot += -t.rot * 0.14 * scale;
      t.vrot *= damp;
      t.rot += t.vrot * scale;

      if (
        Math.abs(t.ox) > 0.06 ||
        Math.abs(t.oy) > 0.06 ||
        Math.abs(t.vx) > 0.06 ||
        Math.abs(t.vy) > 0.06 ||
        Math.abs(t.rot) > 0.002
      ) {
        moving = true;
      } else {
        t.ox = 0;
        t.oy = 0;
        t.vx = 0;
        t.vy = 0;
        t.rot = 0;
        t.vrot = 0;
      }
    }

    pointer.vx *= Math.pow(0.8, scale);
    pointer.vy *= Math.pow(0.8, scale);
    return moving || pActive;
  }

  function render() {
    ctx.fillStyle = COLORS.paper;
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < tiles.length; i += 1) {
      const t = tiles[i];
      const half = t.size * 0.5;

      ctx.save();
      ctx.translate(t.bx + t.ox, t.by + t.oy);
      if (t.rot !== 0) ctx.rotate(t.rot);

      if (t.kind === "missing") {
        ctx.fillStyle = COLORS.brandWash;
        ctx.fillRect(-half, -half, t.size, t.size);
        ctx.strokeStyle = COLORS.brandDash;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(-half + 0.5, -half + 0.5, t.size - 1, t.size - 1);
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = COLORS.plate;
        ctx.fillRect(-half, -half, t.size, t.size);
        ctx.strokeStyle = COLORS.inkSoft;
        ctx.lineWidth = 1;
        ctx.strokeRect(-half + 0.5, -half + 0.5, t.size - 1, t.size - 1);

        // Micro-marca interior coherente con los módulos del cartograma
        const dot = Math.max(2.5, t.size * 0.18);
        ctx.fillStyle = COLORS.ink;
        ctx.fillRect(half - dot - 3, half - dot - 3, dot, dot);
      }

      ctx.restore();
    }
  }

  function loop(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    const keepGoing = stepPhysics(dt);
    render();

    if (keepGoing) {
      rafId = window.requestAnimationFrame(loop);
    } else {
      rafId = 0;
    }
  }

  function wakeLoop() {
    if (prefersReduced || rafId) return;
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(loop);
  }

  function impulseAt(cx, cy) {
    if (prefersReduced) return;
    for (let i = 0; i < tiles.length; i += 1) {
      const t = tiles[i];
      const dx = t.bx - cx;
      const dy = t.by - cy;
      const d = Math.hypot(dx, dy);
      if (d < 260 && d > 1) {
        const k = (1 - d / 260) * 8.5;
        t.vx += (dx / d) * k;
        t.vy += (dy / d) * k;
        t.vrot += ((Math.random() - 0.5) * 0.22) * (1 - d / 260);
      }
    }
    wakeLoop();
  }

  function isUiTarget(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest("a, button"));
  }

  window.addEventListener("pointermove", (e) => {
    pointer.overUi = isUiTarget(e.target);
    if (pointer.active) {
      pointer.vx = e.clientX - pointer.x;
      pointer.vy = e.clientY - pointer.y;
    }
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    if (!pointer.overUi) wakeLoop();
  });

  window.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (isUiTarget(e.target)) return;
    impulseAt(e.clientX, e.clientY);
  });

  document.addEventListener("pointerleave", () => {
    pointer.active = false;
  });

  reducedMotionQuery.addEventListener("change", (e) => {
    prefersReduced = e.matches;
    if (prefersReduced && rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      buildTiles();
      render();
    }
  });

  window.addEventListener("polisociolab:themechange", () => {
    COLORS = getPalette();
    render();
  });

  if (colorSchemeQuery.addEventListener) {
    colorSchemeQuery.addEventListener("change", () => {
      COLORS = getPalette();
      render();
    });
  }

  window.addEventListener("resize", resize);
  resize();

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      buildTiles();
      render();
    });
  }
})();
