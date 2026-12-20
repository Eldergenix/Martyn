// All motion is decorative. Stop work when scrolled out of view or in a hidden tab.
(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const mobile = matchMedia("(max-width: 767px)");
  function animate(canvas, setup) {
    let visible = false,
      frame,
      paint,
      elapsed = 0,
      last = 0;
    const render = (now) => {
      if (now - last > 30) {
        elapsed += Math.min(60, now - last);
        last = now;
        paint(elapsed / 1000);
      }
      frame = requestAnimationFrame(render);
    };
    function start() {
      cancelAnimationFrame(frame);
      if (!visible || document.hidden || !paint) return;
      last = performance.now();
      paint(elapsed / 1000);
      if (!reduced.matches) frame = requestAnimationFrame(render);
    }
    function resize() {
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      if (!w || !h) return;
      const d = Math.min(devicePixelRatio, 2);
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
      paint = setup(w, h, d);
      start();
    }
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    }).observe(canvas);
    document.addEventListener("visibilitychange", start);
    reduced.addEventListener("change", start);
  }

  function dots(ctx, w, h, d, mode) {
    ctx.setTransform(d, 0, 0, d, 0, 0);
    const horizon = mode === "horizon",
      clouds = mode === "clouds",
      phone = mode === "phone";
    const gap = phone ? 13 : clouds ? 17 : horizon ? 15 : 10;
    const stars = [];
    const cx = w / 2,
      cy = h / 2;
    const r = mobile.matches ? 414 : 720,
      top = mobile.matches ? 52 : 292;
    for (let y = gap / 2; y < h; y += gap) {
      for (let x = gap / 2; x < w; x += gap) {
        const dx = (x - cx) / cx,
          dy = (y - cy) / cy;
        let alpha = Math.min(1, Math.max(0, dx * dx + dy * dy - 0.2)) * 0.48;
        if (phone) alpha = 0.85;
        if (clouds)
          alpha =
            Math.max(
              0,
              1 - Math.min(Math.hypot(dx + 0.63, dy + 0.15), Math.hypot(dx - 0.53, dy - 0.18)) * 2,
            ) * 0.65;
        if (horizon)
          alpha =
            Math.max(0, 1 - Math.abs(Math.hypot(x - cx, y - top - r) - r) / (mobile.matches ? 375 : 215)) *
            (mobile.matches ? 0.33 : 0.96);
        if (alpha > 0.001) stars.push([x, y, alpha * (0.18 + 0.82 * Math.random()), Math.random() * 6.28]);
      }
    }
    return (t) => {
      ctx.clearRect(0, 0, w, h);
      if (horizon) {
        const gradient = ctx.createRadialGradient(cx, top + r, 0, cx, top + r, r + 150);
        gradient.addColorStop(0, "#010101");
        if (mobile.matches) {
          gradient.addColorStop(0.45, "#121212");
          gradient.addColorStop(0.62, "#434343");
        }
        gradient.addColorStop((r - 1) / (r + 150), mobile.matches ? "#353535" : "#dedede");
        gradient.addColorStop(r / (r + 150), mobile.matches ? "#161616" : "#525252");
        gradient.addColorStop(1, "#1110");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.fillStyle = "#fff";
      for (const [x, y, a, phase] of stars) {
        const wave = phone ? 0.52 + 0.48 * Math.cos(0.018 * y + 0.012 * x + t * 0.7) : 1;
        ctx.globalAlpha = a * wave * (0.7 + 0.3 * Math.sin(t * 1.5 + phase));
        ctx.beginPath();
        ctx.arc(x, y, phone ? 1.55 : 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
  }
  document.querySelectorAll("canvas[data-motion]").forEach((c) => {
    const ctx = c.getContext("2d");
    if (ctx) animate(c, (...size) => dots(ctx, ...size, c.dataset.motion));
  });

  const canvas = document.querySelector("#arc");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const band = canvas.parentElement,
    orb = band.querySelector(".orb"),
    cards = band.querySelectorAll(".features a");
  const pointer = { x: -1000, y: -1000, pressed: false };
  band.addEventListener("pointermove", (event) => {
    if (mobile.matches) return;
    const box = band.getBoundingClientRect();
    pointer.x = event.clientX - box.left;
    pointer.y = event.clientY - box.top;
    orb.style.transform = `translate(${pointer.x}px,${pointer.y}px)`;
    const idx = Math.floor((4 * pointer.x) / box.width);
    cards.forEach((a, i) => a.classList.toggle("active", i === idx));
  });
  band.addEventListener("pointerleave", () => {
    pointer.x = pointer.y = -1000;
    pointer.pressed = false;
    cards.forEach((a) => a.classList.remove("active"));
  });
  canvas.addEventListener("pointerdown", () => (pointer.pressed = true));
  window.addEventListener("pointerup", () => (pointer.pressed = false));

  // Project four independent particle distributions along the same circular path.
  // Cache the particle sizes so pointer repulsion and rotation only change positions.
  function arc(w, h, d) {
    if (mobile.matches) return dots(ctx, w, h, d, "phone");
    const tablet = innerWidth < 1024;
    const center = w * (tablet ? 0.75 : 0.666),
      radius = w * (tablet ? 0.56 : 0.58);
    const scale = Math.max(1.1, w / 1280);
    const clouds = [
      [0, 62500, 0.0187, 1, 0.36],
      [0, 490, 0.0192, 3.35, 0.98],
      [1, 24500, 0.008, 1, 0.84],
      [1, 87500, 0.0145, 1, 0.54],
      [2, 15000, 0.0165, 2.38, 0.82],
      [3, 40000, 0.002, 1, 0.7],
    ];
    const sprites = new Map();
    function sprite(size, pink) {
      const key = Math.round(size * 6) + (pink ? 100 : 0);
      if (sprites.has(key)) return sprites.get(key);
      const tile = document.createElement("canvas");
      const r = Math.ceil(Math.max(1.5, size) * d);
      tile.width = tile.height = r * 2;
      const c = tile.getContext("2d");
      const fill = c.createRadialGradient(r, r, 0, r, r, Math.max(0.65, size * d * 0.64));
      const color = pink ? "255,114,206" : "255,255,255";
      fill.addColorStop(0, `rgba(${color},1)`);
      fill.addColorStop(0.45, `rgba(${color},.8)`);
      fill.addColorStop(1, `rgba(${color},0)`);
      c.fillStyle = fill;
      c.fillRect(0, 0, r * 2, r * 2);
      sprites.set(key, tile);
      return tile;
    }
    const layers = clouds.map(([zone, n, sigma, size, gain], idx) => {
      const start = Math.asin(((zone / 4 - 0.5) * w) / radius) - 0.14;
      const span = Math.asin((((zone + 1) / 4 - 0.5) * w) / radius) + 0.14 - start;
      const count = Math.floor((n * scale * span) / (2 * Math.PI));
      const points = Array.from({ length: count }, () => {
        const normal = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(Math.random() * Math.PI * 2);
        const tile = sprite(size === 1 ? 1.1 : (0.55 + Math.random() * 0.95) * size * scale, idx === 1);
        return {
          angle: Math.random() * span,
          dist: radius + normal * sigma * w,
          alpha: gain * (0.32 + 0.68 * Math.random()),
          tile,
        };
      });
      return { zone, start, span, points, glints: idx === 1, fine: size === 1 };
    });
    let x = pointer.x,
      y = pointer.y,
      zoom = 1;
    return (t) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "lighter";
      x += (pointer.x - x) * 0.58;
      y += (pointer.y - y) * 0.58;
      zoom += ((pointer.pressed ? 3 : 1) - zoom) * 0.2;
      const range = 200 * zoom,
        rotation = 0.022 * (t < 7 ? (t * t) / 14 : t - 3.5);
      for (const { zone, start, span, points, glints, fine } of layers) {
        const left = (zone * w) / 4,
          right = left + w / 4;
        ctx.save();
        ctx.fillStyle = "white";
        ctx.beginPath();
        ctx.rect(left * d, 0, (w * d) / 4, h * d);
        ctx.clip();
        for (const p of points) {
          const theta = start + ((p.angle + rotation) % span);
          let px = w * 0.5 + Math.sin(theta) * p.dist,
            py = center - Math.cos(theta) * p.dist;
          const vx = px - x,
            vy = py - y,
            dist2 = vx * vx + vy * vy;
          if (dist2 < range * range && dist2 > 0.01) {
            const r = Math.sqrt(dist2),
              u = r / range;
            const push = (28 * Math.sqrt(zoom) * (1 - u * u * (3 - 2 * u)) ** 2) / r;
            px += push * vx;
            py += push * vy;
          }
          if (px < left - 4 || px > right + 4 || py > h) continue;
          ctx.globalAlpha = p.alpha * (glints ? 0.75 + 0.25 * Math.sin(t * 3 + p.dist) : 1);
          const half = p.tile.width / 2;
          if (fine && d === 1) {
            ctx.fillRect(Math.floor(px), Math.floor(py), 1, 1);
          } else ctx.drawImage(p.tile, Math.round(px * d) - half, Math.round(py * d) - half);
        }
        ctx.restore();
      }
      ctx.globalCompositeOperation = "source-over";
    };
  }
  animate(canvas, arc);
})();
