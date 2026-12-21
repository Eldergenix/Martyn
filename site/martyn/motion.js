// All motion is decorative. Stop work when scrolled out of view or in a hidden tab.
(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const mobile = matchMedia("(max-width: 767px)");
  const tau = 2 * Math.PI;
  const clamp = value => Math.max(0, Math.min(1, value));
  const smooth = x => x * x * (3 - 2 * x);
  const mouse = { x: -1000, y: -1000 };
  window.addEventListener("pointermove", e => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  }, { passive: true });
  window.addEventListener("blur", () => { mouse.x = mouse.y = -1000; });

  function animate(canvas, setup) {
    let visible = false,
      frame,
      paint,
      elapsed = 0,
      last = 0;
    const render = (now) => {
      if (now - last >= (canvas.id === "arc" && !mobile.matches ? 15 : 32)) {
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
      if (!w || !h) {
        cancelAnimationFrame(frame);
        paint = null;
        return;
      }
      const d = Math.min(devicePixelRatio, 2);
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
      paint = setup(w, h, d);
      elapsed = 0;
      start();
    }
    new ResizeObserver(resize).observe(canvas);
    // Resolution can change without a CSS resize when moving between displays.
    function watchResolution() {
      matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => {
        resize();
        watchResolution();
      }, { once: true });
    }
    watchResolution();
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    }).observe(canvas);
    document.addEventListener("visibilitychange", start);
    reduced.addEventListener("change", start);
  }

  // Keep the dot pattern stable across layout changes. Only its light moves.
  function randomSequence() {
    let seed = 7613;
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function dots(ctx, w, h, d, mode) {
    ctx.setTransform(d, 0, 0, d, 0, 0);
    if (mode === "horizon") return horizon(ctx, w, h, d);
    const banner = mode === "dots", phone = mode === "phone";
    const gap = banner ? (w < 640 ? 8 : 9) : (w < 640 ? 13 : 16);
    const random = randomSequence();
    const cells = [];
    // The banner has a clear central ellipse behind the title, with three
    // rippling rings of tiny punctuation and dots towards the outside.
    for (let y = gap / 2; y < h; y += gap) {
      for (let x = gap / 2; x < w; x += gap) {
        if (random() < (banner ? 0.12 : 0.3)) continue;
        const u = x / w - 0.5, v = y / h - 0.5;
        const radius = Math.hypot(u * 1.05, v * 0.9);
        const intensity = 0.22 + 0.78 * random() ** 2;
        const symbol = banner && random() < 0.18 ? "*+:{}01"[Math.floor(random() * 7)] : "";
        const phase = random() * tau;
        const speed = (1.2 + 1.6 * random()) * (phone ? 1.7 : 1);
        const shade = banner ? 0.08 + 0.92 * clamp((Math.hypot(u, v) - 0.127) / 0.424) : 1;
        cells.push({ x, y, u, v, radius, intensity, symbol, phase, speed, shade });
      }
    }
    const islands = Array.from({ length: 6 }, (_, i) => ({
      phase: i * 2.4, speed: 0.1 + random() * 0.08, x: 0, y: 0, light: 0,
    }));
    let px = -1000, py = -1000, focus = 0;
    ctx.font = "7px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    return t => {
      const box = ctx.canvas.getBoundingClientRect();
      const mx = mouse.x - box.left, my = mouse.y - box.top;
      const near = !reduced.matches && mx > -140 && mx < w + 140 && my > -140 && my < h + 140;
      if (near) {
        px += (mx - px) * (focus < 0.01 ? 1 : 0.14);
        py += (my - py) * (focus < 0.01 ? 1 : 0.14);
      }
      focus += (Number(near) - focus) * 0.1;
      ctx.clearRect(0, 0, w, h);
      if (banner) {
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(w, h);
        const wash = ctx.createRadialGradient(0, 0, 0.127, 0, 0, 0.551);
        wash.addColorStop(0, "#010101");
        wash.addColorStop(1, "#0a0a0a");
        ctx.fillStyle = wash;
        ctx.fillRect(-0.5, -0.5, 1, 1);
        ctx.restore();
      } else {
        const time = t * (w < 640 ? 0.5 : 1) * (phone ? 2.4 : 1);
        for (const island of islands) {
          const a = island.speed * time + island.phase;
          island.x = 0.4 * Math.cos(a) + 0.08 * Math.sin(2 * a);
          island.y = -0.05 + 0.32 * Math.sin(a * 0.85 + island.phase);
          island.light = 0.55 + 0.45 * Math.cos(1.6 * a);
        }
      }
      ctx.fillStyle = "#fff";
      for (const cell of cells) {
        const { x, y, u, v, radius, intensity, symbol, phase, speed, shade } = cell;
        let light = 0, wave = 0;
        if (banner) {
          const r = radius + 0.026 * Math.sin(34 * u + t * 0.2) * Math.cos(29 * v - t * 0.15);
          const ripple = Math.max(0, Math.sin(42 * r - 1.2 * t)) ** 3;
          light = 0.25 + 0.4 * ripple + 0.48 * Math.cos((r - 0.34) * 22) ** 4;
        } else {
          const scale = w < 640 ? 1.6 : 1;
          for (const island of islands) {
            const dx = (u - island.x) / (0.15 * scale), dy = (v - island.y) / (0.21 * scale);
            light += island.light * Math.exp(-dx * dx - dy * dy);
          }
          light = smooth(clamp((light - 0.35) / 0.3));
          if (phone) {
            const offset = (t % 6.5) / 2.4 - y / h;
            wave = Math.exp(-offset * offset / 0.0032);
            if (offset > 0) wave += 0.55 * Math.exp(-5.5 * offset) * Math.max(0, Math.sin(46 * offset)) ** 2;
          }
        }
        const glow = focus > 0.01 ? focus * Math.exp(-((x-px)**2 + (y-py)**2) / 19600) : 0;
        const pulse = (phone ? 0.62 : 0.75) + (phone ? 0.38 : 0.25) * Math.sin(phase + t * speed);
        const alpha = shade * (intensity * (pulse * clamp(light + wave + glow) + 0.4 * wave) + 0.25 * glow);
        if (alpha < 0.02) continue;
        ctx.globalAlpha = Math.min(0.95, alpha);
        if (symbol) ctx.fillText(symbol, x, y);
        else {
          ctx.beginPath();
          ctx.arc(x, y, banner ? 1 : 1.5, 0, tau);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };
  }

  // Bake the planetary gradient and paper grain once. Repaint only the light
  // from changing punctuation and occasional pinpoints above that texture.
  function horizon(ctx, w, h, d) {
    const phone = mobile.matches;
    const radius = phone ? 420 : 813, top = phone ? 52 : 292, cx = w / 2;
    const random = randomSequence();
    const base = document.createElement("canvas");
    base.width = ctx.canvas.width;
    base.height = ctx.canvas.height;
    const bg = base.getContext("2d");
    bg.setTransform(d, 0, 0, d, 0, 0);
    const outer = phone ? 210 : 280;
    const gradient = bg.createRadialGradient(cx, top + radius, 0, cx, top + radius, radius + outer);
    const rim = radius / (radius + outer);
    for (const [at, color] of [[0,"#111"],[0.385,"#1d1d1d"],[0.55,"#333"],[0.65,"#4d4d4d"],
      [0.74,"#6e6e6e"],[0.84,"#929292"],[0.93,"#b4b4b4"],[1,"#d0d0d0"]]) {
      gradient.addColorStop(rim * at, color);
    }
    gradient.addColorStop(rim, "#313131");
    gradient.addColorStop(rim + 0.22 * (1-rim), "#161616");
    gradient.addColorStop(rim + 0.52 * (1-rim), "#070707");
    gradient.addColorStop(1, "#000");
    bg.fillStyle = gradient;
    bg.fillRect(0, 0, w, h);
    const gap = phone ? 9 : 14;
    const stars = [];
    for (let y = (phone ? -180 : 60) + gap / 2; y < h; y += gap) {
      if (y < 0) continue;
      for (let x = cx - 695.5 + gap / 2; x < cx + 695.5; x += gap) {
        if (x < 0 || x > w || random() < 0.15) continue;
        const a = x + (random() - 0.5) * 0.29 * gap, b = y + (random() - 0.5) * 0.29 * gap;
        const depth = (radius - Math.hypot(a - cx, b - top - radius)) * 813 / radius;
        const outside = depth < 6;
        if (outside && (depth < -494 || random() < 0.25)) continue;
        const shade = clamp(1 - (Math.hypot(a - cx, b - top) - (phone ? 80 : 480)) / (phone ? 380 : 560));
        const tone = outside ? 0.1 * Math.max(0.25, 1 + depth / 500) : Math.max(0.06, 0.82 - depth / 540) * shade;
        const brightness = clamp(tone * (0.9 + random() * 0.44) + 0.08 * (random() - 0.5));
        if (random() > (outside ? 0.015 : 0.07)) {
          bg.fillStyle = outside ? `rgba(255,255,255,${brightness})` : `hsl(0 0% ${brightness*100}%)`;
          bg.beginPath();
          bg.arc(a, b, (1.6 + random() * 0.9) * (phone ? 0.65 : 1) * (outside ? 0.8 : 1), 0, tau);
          bg.fill();
          if (random() > 0.035) continue;
          stars.push({ x:a, y:b, alpha:outside ? 0.32 : 0.9, speed:random()*3 + 2, phase:random()*tau });
        } else {
          stars.push({ x:a, y:b, alpha:brightness + 0.18, speed:random()*3 + 1.5, phase:random()*tau, glyph:true });
        }
      }
    }
    const shade = bg.createRadialGradient(cx, top, 0, cx, top, phone ? 460 : 1000);
    shade.addColorStop(phone ? 0.17 : 0.48, "transparent");
    shade.addColorStop(phone ? 0.54 : 0.8, phone ? "#0009" : "#000b");
    shade.addColorStop(1, "#000e");
    bg.fillStyle = shade;
    bg.fillRect(0, 0, w, h);
    if (phone) {
      const fade = ctx.createLinearGradient(0, 0, 0, 356);
      fade.addColorStop(0, "#000");
      fade.addColorStop(0.4, "#0005");
      fade.addColorStop(1, "transparent");
      ctx.fillStyle = fade;
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = (phone ? "8px" : "11px") + " ui-monospace, Menlo, monospace";
    return t => {
      ctx.drawImage(base, 0, 0, w, h);
      ctx.save();
      ctx.fillStyle = "#fff";
      for (const s of stars) {
        const pulse = 0.5 + 0.5 * Math.sin(t * s.speed + s.phase);
        ctx.globalAlpha = clamp(s.alpha) * (s.glyph ? pulse : pulse ** 5);
        if (s.glyph) {
          ctx.fillText("{}+<>/&"[Math.floor(t * 1.8 + s.phase) % 7], s.x, s.y);
        } else {
          ctx.beginPath();
          ctx.arc(s.x, s.y, phone ? 1.5 : 2.4, 0, tau);
          ctx.fill();
        }
      }
      ctx.restore();
      if (phone) ctx.fillRect(0, 0, w, h);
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
  const pointer = { x: -1000, y: -1000, pressed: false, active: false, zone: -1 };
  function move(event) {
    if (mobile.matches) return;
    const box = band.getBoundingClientRect();
    pointer.x = document.dir === "rtl" ? box.right - event.clientX : event.clientX - box.left;
    pointer.y = event.clientY - box.top;
    pointer.active = true;
    const idx = Math.floor((4 * pointer.x) / box.width);
    if (idx === pointer.zone) return;
    pointer.zone = idx;
    cards.forEach((a, i) => a.classList.toggle("active", i === idx));
  }
  function reset() {
    pointer.active = pointer.pressed = false;
    pointer.zone = -1;
    cards.forEach((a) => a.classList.remove("active"));
  }
  band.addEventListener("pointermove", move);
  band.addEventListener("pointerenter", move);
  band.addEventListener("pointerleave", reset);
  band.addEventListener("pointercancel", reset);
  window.addEventListener("blur", reset);
  mobile.addEventListener("change", reset);
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0 || mobile.matches) return;
    move(event);
    pointer.pressed = true;
  });
  window.addEventListener("pointerup", event => {
    pointer.pressed = false;
    if (event.pointerType === "touch") reset();
  });

  // Project four independent particle distributions along the same circular path.
  // Cache the particle sizes so pointer repulsion and rotation only change positions.
  function arc(w, h, d) {
    if (mobile.matches) return dots(ctx, w, h, d, "phone");
    const tablet = innerWidth < 1024;
    const random = randomSequence();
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
        const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(random() * Math.PI * 2);
        const diameter = size === 1 ? 1.1 : (0.55 + random() * 0.95) * size * scale;
        const tile = sprite(diameter, idx === 1);
        return {
          angle: random() * span,
          dist: radius + normal * sigma * w,
          alpha: gain * (0.32 + 0.68 * random()),
          tile, diameter,
        };
      });
      return { zone, start, span, points, glints: idx === 1, fine: size === 1 };
    });
    let x = pointer.x,
      y = pointer.y,
      zoom = 1, force = 0, previous = 0;
    return (t) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "lighter";
      // Time-based damping keeps the interaction consistent at any refresh rate.
      const frames = Math.max(0, t - previous) * 60;
      previous = t;
      const follow = 1 - 0.6 ** frames;
      x += (pointer.x - x) * follow;
      y += (pointer.y - y) * follow;
      zoom += ((pointer.pressed ? 3 : 1) - zoom) * (1 - 0.88 ** frames);
      force += (Number(pointer.active) - force) * (1 - 0.95 ** frames);
      if (pointer.active) {
        const screenX = document.dir === "rtl" ? w - x : x;
        orb.style.transform = `translate3d(${screenX}px,${y}px,0) scale(${1 + 0.65 * (zoom - 1)})`;
      }
      // Integral of a seven-second quadratic velocity ramp, then steady spin.
      const u = t / 7;
      const ramp = u < 0.5 ? 2 * u ** 3 / 3 : u - 0.5 + 2 * Math.max(0, 1-u) ** 3 / 3;
      const rotation = 0.022 * 7 * ramp;
      const range = 200 * zoom;
      for (const [index, { zone, start, span, points, glints, fine }] of layers.entries()) {
        const strength = [33, 30, 27, 20, 25, 20][index] * Math.sqrt(zoom) * force / d;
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
          if (force > 0.001 && dist2 < range * range && dist2 > 0.01) {
            const r = Math.sqrt(dist2),
              u = r / range;
            const push = strength * (1 - smooth(u)) ** 2 / r;
            px += push * vx;
            py += push * vy;
          }
          if (px < left - 4 || px > right + 4 || py > h) continue;
          ctx.globalAlpha = p.alpha;
          if (fine) {
            const size = Math.max(1, Math.round(d));
            ctx.fillRect(Math.floor(px*d), Math.floor(py*d), size, size);
          } else {
            const tile = glints ? sprite(p.diameter * (1 + 0.3 * Math.sin(t * 3 + p.dist)), true) : p.tile;
            const half = tile.width / 2;
            ctx.drawImage(tile, Math.round(px * d) - half, Math.round(py * d) - half);
          }
        }
        ctx.restore();
      }
      ctx.globalCompositeOperation = "source-over";
    };
  }
  animate(canvas, arc);
})();
