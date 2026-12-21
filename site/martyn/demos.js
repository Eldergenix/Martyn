(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

  // Draw on demand when still, and only animate canvases visible in the viewport.
  function animate(canvas, paint) {
    const ctx = canvas.getContext("2d");
    let frame, width, height, visible = false, elapsed = 0, previous = 0;
    function draw() {
      if (width && height) paint(ctx, width, height, elapsed);
    }
    function step(now) {
      if (now - previous >= 32) {
        elapsed += Math.min(80, now - previous);
        previous = now;
        draw();
      }
      frame = requestAnimationFrame(step);
    }
    function start() {
      cancelAnimationFrame(frame);
      if (!visible || document.hidden) return;
      draw();
      previous = performance.now();
      if (!reduced.matches) frame = requestAnimationFrame(step);
    }
    new ResizeObserver(([entry]) => {
      ({ width, height } = entry.contentRect);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      start();
    }).observe(canvas);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    }).observe(canvas);
    document.addEventListener("visibilitychange", start);
    reduced.addEventListener("change", start);
    return draw;
  }

  function tooltip(el, x, y, text) {
    el.hidden = !text;
    if (!text) return;
    if (text !== el.textContent) el.textContent = text;
    const box = el.parentElement;
    el.style.left = clamp(x + 12, 8, box.clientWidth - el.offsetWidth - 8) + "px";
    el.style.top = clamp(y - 12, 8, box.clientHeight - el.offsetHeight - 8) + "px";
  }

  // The period menu moves DOM focus. The searchable region picker keeps focus
  // on the text field while exposing the highlighted option to assistive tech.
  function picker(root, initial, onPick) {
    const button = root.querySelector(".demo-trigger");
    const menu = root.querySelector(".demo-menu");
    const input = menu.querySelector("input");
    const options = Array.from(menu.querySelectorAll('[role="option"], [role="menuitemradio"]'));
    const groups = root.querySelectorAll(".demo-choices");
    let active = initial;
    const state = { index: initial, options, button, pick };
    function pick(index) {
      state.index = index;
      const label = options[index].textContent;
      button.querySelector("span").textContent = label;
      button.setAttribute("aria-label", (input ? "Choose region: " : "Period: ") + label);
      if (!input) options.forEach((item,i) => item.setAttribute("aria-checked", String(index === i)));
      close(!menu.hidden);
      onPick(index);
    }
    function highlight(index) {
      active = index;
      if (!input) return options[index].focus({preventScroll:true});
      options.forEach((item,i) => item.setAttribute("aria-selected", String(index === i)));
      if (index === -1) input.removeAttribute("aria-activedescendant");
      else {
        input.setAttribute("aria-activedescendant", options[index].id);
        options[index].scrollIntoView({block:"nearest",behavior:"instant"});
      }
    }
    function filter() {
      const query = input.value.trim().toLowerCase();
      options.forEach((item,i) => {
        const text = item.textContent + (i ? groups[i].textContent : "");
        item.hidden = !text.toLowerCase().includes(query);
      });
      const first = options.findIndex(item => !item.hidden);
      root.querySelector(".demo-empty").hidden = first >= 0;
      highlight(first);
    }
    function close(restore = false) {
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      if (restore) button.focus({preventScroll:true});
    }
    function open() {
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      if (input) {
        input.value = "";
        input.focus({preventScroll:true});
        filter();
      } else highlight(state.index);
    }
    button.addEventListener("click", () => menu.hidden ? open() : close());
    input?.addEventListener("input", filter);
    options.forEach((item,i) => {
      item.addEventListener("click", () => pick(i));
      if (input) {
        item.addEventListener("pointerdown", e => e.preventDefault());
        item.addEventListener("pointerenter", () => highlight(i));
      }
    });
    const box = button.parentElement;
    box.addEventListener("focusout", e => {
      if (!box.contains(e.relatedTarget)) close();
    });
    document.addEventListener("pointerdown", e => {
      if (!menu.hidden && !box.contains(e.target)) close();
    });
    box.addEventListener("keydown", e => {
      const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
      if (menu.hidden && !arrow) return;
      if (!arrow && !["Home","End","Enter","Escape"].includes(e.key)) return;
      if (input && ["Home","End"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (menu.hidden) return open();
      if (e.key === "Escape") return close(true);
      if (e.key === "Enter") return active >= 0 && pick(active);
      const visible = options.filter(item => !item.hidden);
      if (!visible.length) return;
      const position = visible.indexOf(options[active]);
      const next = e.key === "Home" ? 0 : e.key === "End" ? -1 : position + (e.key === "ArrowDown" ? 1 : -1);
      highlight(options.indexOf(visible[(next + visible.length) % visible.length]));
    });
    return state;
  }

  const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
  function activity(root) {
    const canvas = root.querySelector("canvas");
    const tip = root.querySelector(".demo-tip");
    const chips = [...root.querySelectorAll(".demo-legend button")];
    const colors = chips.map(chip => chip.style.getPropertyValue("--dot"));
    const names = chips.map(chip => chip.firstChild.textContent);
    const bars = root.querySelector(".demo-bars");
    const period = picker(root, 2, histogram);
    const axis = root.querySelector(".demo-axis");
    const axisLabels = axis.innerHTML;
    const tabs = [...root.querySelectorAll(".demo-tabs button")];
    const ranks = root.querySelector(".demo-ranks");
    const feed = root.querySelector(".demo-feed ul");
    const counts = chips.map(chip => Number(chip.lastChild.textContent));
    const events = [
      [0, "Linked the Oak Square field notes"], [1, "Added the park canopy survey"],
      [2, "Compared shade readings at noon"], [3, "Imported hourly temperatures"],
      [4, "Saved a revision of the site brief"], [0, "Linked notes from the first site visit"],
      [2, "Asked about gaps in the survey"], [1, "Added the planting plan"],
      [3, "Opened the street tree inventory"], [4, "Exported the field report as Markdown"],
    ];
    const groupNames = [
      ["Urban heat study", "Neighborhood interviews", "Street tree inventory"],
      ["Shade coverage", "Surface temperatures", "Site selection"],
      ["Compare readings", "Review sources", "Draft findings"],
      ["Markdown", "PDF", "CSV"],
    ];
    let selected = -1, pinned = -1, cursor, last = -1, timer, previous = 0;
    const alpha = colors.map(() => 1);
    const start = Date.now();
    function distribute() {
      root.querySelectorAll("[data-series]").forEach(part => {
        part.style.opacity = selected < 0 || selected === Number(part.dataset.series) ? 1 : .25;
      });
    }
    function histogram() {
      const factor = period.index + 1;
      bars.setAttribute("aria-label", "Sample activity by hour over " + period.options[period.index].textContent);
      const hour = new Date().getHours();
      const profile = Array.from({ length: 24 }, (_, i) =>
        83 - 32 * Math.cos((i - 2) * Math.PI / 12) + Math.sin(i * factor * 1.7) * 6);
      const peak = Math.max(...profile);
      bars.innerHTML = profile.map((amount, i) => {
        const parts = colors.map((_, j) => 1.4 + Math.sin(i * .37 + j * 2.4 + factor) * .7);
        const total = parts.reduce((a, b) => a + b);
        const segments = colors.map((color, j) => `<span data-series="${j}" style="--dot:${color};--level:${.055 + j * .02};height:${128 * amount * parts[j] / total / peak}px"></span>`).join("");
        const label = `${i % 12 || 12} ${i < 12 ? "AM" : "PM"} · ${Math.round(amount * [1,7,30,90][factor-1]).toLocaleString("en-US")}`;
        return `<div class="${hour === i ? "demo-now" : ""}" data-label="${label}" data-lead="${parts.indexOf(Math.max(...parts))}" style="animation-delay:${i*12}ms">${segments}</div>`;
      }).join("");
      distribute();
    }
    function rankings(group) {
      tabs.forEach((tab,i) => {
        tab.setAttribute("aria-selected", String(i === group));
        tab.tabIndex = i === group ? 0 : -1;
      });
      ranks.setAttribute("aria-label", groupNames[group].join(", "));
      const totals = [[52,40,40], [64,47,29], [45,37,27], [74,51,33]][group];
      ranks.innerHTML = groupNames[group].map((name, i) => {
        const parts = colors.map((color, j) =>
          `<span data-series="${j}" style="flex:${group === 3 ? Number(j === [0,1,3][i]) : (j * 7 + i * 5 + group * 9 + 8) % 13 + 3};background:${color}"></span>`).join("");
        return `<div>${name}<span>${totals[i]}</span><span class="demo-track"><span style="width:${totals[i] * 100 / totals[0]}%">${parts}</span></span></div>`;
      }).join("");
      distribute();
    }
    bars.addEventListener("pointerover", e => {
      const bar = e.target.closest("[data-lead]");
      if (!bar) return;
      const i = Number(bar.dataset.lead);
      axis.innerHTML = `<span>${bar.dataset.label}</span><span style="--dot:${colors[i]}">Mostly ${names[i].toLowerCase()}</span>`;
      axis.classList.add("demo-breakdown");
    });
    bars.addEventListener("pointerleave", () => {
      axis.innerHTML = axisLabels;
      axis.classList.remove("demo-breakdown");
    });
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => rankings(i));
      tab.addEventListener("keydown", e => {
        const next = {ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:-1}[e.key];
        if (next === undefined) return;
        e.preventDefault();
        const target = tabs[(next + tabs.length) % tabs.length];
        target.focus();
        target.click();
      });
    });
    histogram();
    rankings(0);

    // Sample activity is generated locally. No workspace or model activity is collected.
    function updateFeed(index) {
      const [series] = events[index % events.length];
      if (last >= 0) {
        const old = Number(root.querySelector(".demo-count").textContent);
        root.querySelector(".demo-count").textContent = old + 1;
        chips[series].lastChild.textContent = ++counts[series];
        if (!reduced.matches) {
          chips[series].lastChild.animate([{color:"#ff72c9"}, {color:"#ff72c9", offset:.35}, {}], {duration:1200,easing:"ease"});
          root.querySelector(".demo-count").animate([{opacity:.3,transform:"translateY(3px)"},{}], {duration:180,easing:"ease-out"});
        }
      }
      feed.innerHTML = Array.from({length: 5}, (_, i) => {
        const [type, message] = events[(index + events.length - i) % events.length];
        return `<li><div>${message}</div><div class="demo-meta" style="--dot:${colors[type]}">${names[type]}<span>·</span><time>${clock.format(start + (index - i) * 1700)}</time></div></li>`;
      }).join("");
      if (last >= 0 && !reduced.matches) {
        feed.animate([{ transform: "translateY(-57px)" }, { transform: "translateY(0)" }], {duration:460,easing:"cubic-bezier(.2,.8,.2,1)"});
        feed.firstChild.animate([{opacity:0,transform:"translateY(4px)"},{}], {duration:420,easing:"ease"});
      }
      last = index;
    }
    updateFeed(0);
    const draw = animate(canvas, (ctx, w, h, ms) => {
      const tick = Math.floor(ms / 1700);
      if (tick !== last) updateFeed(tick);
      ctx.clearRect(0, 0, w, h);
      const base = h - 48;
      const rate = .051;
      const step = reduced.matches ? 1 : Math.min(1, (ms - previous) / 150);
      previous = ms;
      const shift = ms * rate;
      const value = (i, x) => {
        const t = (x + shift) / 25;
        return [42, 75, 100, 125, 149][i] + Math.sin(t * .18 + i * 1.9) * 16
          + Math.cos(t * .35 + i) * 6 + Math.sin(t * 2.1 + i * 2) * Math.cos(t * .4) * 5
          - Math.pow(Math.max(0, Math.sin(t * .79 - i)), 30) * (i < 4 ? 14 : 2);
      };
      let nearest = -1, distance = 22;
      if (cursor) {
        names.forEach((_,i) => {
          const diff = Math.abs(cursor.y - value(i,cursor.x) * base / 170);
          if (diff <= distance) { nearest = i; distance = diff }
        });
        highlight(nearest);
      }
      colors.forEach((color, i) => {
        const fade = ctx.createLinearGradient(0, [15,42,70,98,124][i] * base / 170, 0, base);
        fade.addColorStop(0, color + "10");
        fade.addColorStop(.6, color + "03");
        fade.addColorStop(1, color + "00");
        const target = selected < 0 || i === selected ? 1 : .12;
        alpha[i] += clamp(target - alpha[i], -step, step);
        ctx.globalAlpha = alpha[i];
        ctx.beginPath();
        for (let x = 0; x <= w + 3; x += 3) ctx.lineTo(x, value(i,x) * base / 170);
        ctx.strokeStyle = i === selected ? color : color + "bf";
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.lineTo(w + 3, base);
        ctx.lineTo(0, base);
        ctx.fillStyle = fade;
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#7e8186";
      ctx.font = "12px " + getComputedStyle(root).fontFamily;
      ctx.fillText(clock.format(start + ms), 24, h - 24);
      if (nearest < 0) return void (tip.hidden = true);
      const {x} = cursor;
      const y = value(nearest,x) * base / 170;
      ctx.fillStyle = colors[nearest];
      ctx.beginPath();
      ctx.arc(x,y,3,0,Math.PI*2);
      ctx.fill();
      tip.style.setProperty("--dot", colors[nearest]);
      const label = clock.format(start + ms - (w - x) / rate);
      tooltip(tip, x, y, `${names[nearest]}\n${label} · ${Math.round(100 - value(nearest,x) * .55)} items`);
    });
    function highlight(index) {
      const next = index < 0 ? pinned : index;
      if (selected === next) return;
      selected = next;
      distribute();
    }
    chips.forEach((chip, i) => {
      chip.addEventListener("click", () => {
        pinned = pinned === i ? -1 : i;
        chips.forEach((item, j) => item.setAttribute("aria-pressed", String(j === pinned)));
        highlight(pinned);
        draw();
      });
      for (const type of ["pointerenter", "focus", "pointerleave", "blur"]) {
        chip.addEventListener(type, () => {
          highlight(type === "pointerenter" || type === "focus" ? i : -1);
          draw();
        });
      }
    });
    function clear() {
      cursor = null;
      clearTimeout(timer);
      highlight(-1);
      draw();
    }
    function inspect(e) {
      cursor = {x: e.offsetX, y: e.offsetY};
      clearTimeout(timer);
      if (e.pointerType !== "mouse") timer = setTimeout(clear, 2500);
      draw();
    }
    canvas.addEventListener("pointermove", inspect);
    canvas.addEventListener("pointerup", inspect);
    canvas.addEventListener("pointercancel", clear);
    canvas.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") clear() });
  }

  const degree = Math.PI / 180;
  function sphere(lon,lat) {
    const r = Math.cos(lat * degree);
    return [r * Math.sin(lon * degree), Math.sin(lat * degree), r * Math.cos(lon * degree)];
  }

  // Decode the static country boundaries once. An equirectangular mask lets us
  // place a repeatable set of illustrative lights on land, never over the sea.
  function geography() {
    const mask = document.createElement("canvas");
    mask.width = 720;
    mask.height = 360;
    const layer = mask.getContext("2d");
    const rings = [];
    for (const [region, data] of boundaries.entries()) {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      const view = new DataView(bytes.buffer);
      let offset = 0;
      while (offset < bytes.length) {
        const size = view.getUint16(offset);
        offset += 2;
        const ring = [];
        layer.beginPath();
        for (let i = 0; i < size; i++) {
          const lon = view.getInt16(offset) / 128;
          const lat = view.getInt16(offset + 2) / 128;
          offset += 4;
          ring.push(sphere(lon, lat));
          layer.lineTo(360 + 2 * lon, 180 - 2 * lat);
        }
        layer.fillStyle = `rgb(${region},0,0)`;
        layer.fill();
        rings.push(ring);
      }
    }
    const pixels = layer.getImageData(0,0,720,360).data;
    let seed = 127;
    function random() {
      seed = seed * 16807 % 2147483647;
      return seed / 2147483647;
    }
    const dots = [];
    for (let i = 0; i < 34000; i++) {
      const lon = 360 * random() - 180;
      const lat = Math.asin(random() * 2 - 1) / degree;
      const n = 4 * (Math.floor(180 - 2 * lat) * 720 + Math.floor(360 + lon * 2));
      const region = pixels[n];
      if (!region || pixels[n + 3] < 180) continue;
      const density = lat > 63 || (region === 4 && lat > 16 && lat < 30) ? .08
        : region === 3 && lon < 40 || region === 6 ? 1 : .43;
      if (random() > density) continue;
      dots.push({point: sphere(lon,lat), region, phase: random() * 30, hue: random()});
    }
    return {rings, dots};
  }

  function light(color) {
    const sprite = document.createElement("canvas");
    sprite.width = sprite.height = 48;
    const g = sprite.getContext("2d");
    const glow = g.createRadialGradient(24,24,0,24,24,24);
    glow.addColorStop(0, "#fff");
    glow.addColorStop(.2, color);
    glow.addColorStop(.3, color + "6b");
    glow.addColorStop(1, color + "00");
    g.fillStyle = glow;
    g.fillRect(0,0,48,48);
    return sprite;
  }

  function globe(root) {
    const canvas = root.querySelector("canvas");
    const tip = root.querySelector(".demo-tip");
    const select = picker(root, 0, choose);
    const groups = root.querySelectorAll(".demo-choices");
    const stats = root.querySelectorAll(".demo-stats div > span:first-child");
    const totals = Array.from(stats, span => span.textContent);
    const [plus, minus] = root.querySelectorAll(".demo-zoom button");
    const sprites = ["#ff57d4", "#ffa372", "#f6f7ff"].map(light);
    let land, drag, pointer, previous = 0, hover = 0, target, direction = 1;
    let lon = -17.3, lat = 6.88, zoom = 1, goal = 1;
    const draw = animate(canvas, (ctx,w,h,ms) => {
      land ??= geography();
      const selected = select.index;
      const dt = ms - previous;
      const ease = reduced.matches ? 1 : 1 - Math.exp(-dt / 145);
      zoom += (goal - zoom) * ease;
      if (target) {
        const turn = ((target.lon - lon) % 360 + 540) % 360 - 180;
        lat += (target.lat - lat) * ease;
        lon += turn * ease;
        if (Math.abs(turn) + Math.abs(target.lat - lat) < .05 || reduced.matches) target = null;
      } else if (!drag && !pointer) {
        if (!selected) lon -= dt * .0031 / zoom;
        else {
          const offset = ((lon - Number(select.options[selected].dataset.lon)) % 360 + 540) % 360 - 180;
          if (Math.abs(offset) > 6 / zoom) direction = -Math.sign(offset);
          lon += direction * dt * .00155 / zoom;
        }
      }
      previous = ms;
      const lead = Math.sin(lon * degree), side = Math.cos(lon * degree);
      const up = Math.sin(lat * degree), north = Math.cos(lat * degree);
      const focal = .5 * Math.min(w,h) * zoom / Math.tan(16 * degree);
      const camera = 3.95;
      let px, py;
      function project(point) {
        const depth = point[0] * lead + point[2] * side;
        const z = point[1] * up + depth * north;
        if (z < 1 / camera) return false;
        const scale = focal / (camera - z);
        px = w/2 + (point[0] * side - point[2] * lead) * scale;
        py = h/2 - (point[1] * north - depth * up) * scale;
        return true;
      }
      ctx.clearRect(0,0,w,h);
      ctx.beginPath();
      for (const ring of land.rings) {
        let pen = false;
        for (const point of ring) {
          if (!project(point)) { pen = false; continue }
          if (pen) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
          pen = true;
        }
      }
      ctx.strokeStyle = "#ffffff5c";
      ctx.lineWidth = .5;
      ctx.stroke();
      let nearest = 0, distance = 400;
      ctx.globalCompositeOperation = "lighter";
      for (const dot of land.dots) {
        if (!project(dot.point)) continue;
        if (pointer) {
          const d = (px - pointer.x)**2 + (py - pointer.y)**2;
          if (d < distance) { nearest = dot.region; distance = d }
        }
        const phase = (dot.phase + ms / 1000) % 30;
        const pulse = Math.max(0, 1 - Math.abs(phase - .35) * 3);
        const sprite = dot.hue < .11 || hover === dot.region ? 2 : dot.hue < .14 ? 1 : 0;
        const size = (6 + 2 * Math.sin(dot.phase * 12) + pulse * 23) * Math.sqrt(zoom);
        ctx.globalAlpha = (selected && dot.region !== selected ? .18 : .86);
        ctx.drawImage(sprites[sprite], px - size/2, py - size/2, size, size);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      if (pointer) {
        hover = nearest;
        tooltip(tip, pointer.x, pointer.y, nearest ? select.options[nearest].textContent : "");
      }
    });

    function scale(value) {
      goal = clamp(value, 1, 3);
      plus.disabled = goal === 3;
      minus.disabled = goal === 1;
      draw();
    }
    function choose(index) {
      const option = select.options[index];
      groups.forEach((group, i) => group.hidden = i !== index);
      root.classList.toggle("demo-picked", index > 0);
      const total = groups[index].children.length;
      const rtl = groups[index].querySelectorAll('[dir="rtl"]').length;
      stats.forEach((stat,i) => stat.textContent = index ? [total, total-rtl, rtl][i] : totals[i]);
      target = {lon:Number(option.dataset.lon), lat:Number(option.dataset.lat)};
      pointer = null;
      hover = 0;
      tip.hidden = true;
      scale(index ? 1.65 : 1);
    }
    groups[0].querySelectorAll("button").forEach((button, i) => {
      button.addEventListener("click", () => {
        select.pick(i + 1);
        select.button.focus({preventScroll: true});
      });
      button.addEventListener("pointerenter", () => { hover = i + 1; draw() });
      button.addEventListener("pointerleave", () => { hover = 0; draw() });
    });
    plus.addEventListener("click", () => scale(goal + .5));
    minus.addEventListener("click", () => scale(goal - .5));
    canvas.addEventListener("pointerdown", e => {
      if (!e.isPrimary || e.button !== 0) return;
      target = null;
      canvas.setPointerCapture(e.pointerId);
      drag = {x:e.clientX, y:e.clientY, lon, lat, moved:false};
    });
    canvas.addEventListener("pointermove", e => {
      if (!e.isPrimary) return;
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        const degrees = 100 / (zoom * Math.min(canvas.clientWidth, canvas.clientHeight));
        drag.moved ||= Math.abs(dx) + Math.abs(dy) > 4;
        lon = drag.lon - dx * degrees;
        lat = clamp(drag.lat + dy * degrees, -80, 80);
        pointer = null;
        tip.hidden = true;
      } else pointer = {x:e.offsetX, y:e.offsetY};
      draw();
    });
    canvas.addEventListener("pointerup", e => {
      if (!drag || !e.isPrimary) return;
      if (!drag.moved) {
        pointer = {x:e.offsetX, y:e.offsetY};
        draw();
        select.pick(hover === select.index ? 0 : hover);
      }
      drag = null;
    });
    canvas.addEventListener("pointercancel", () => { drag = null });
    canvas.addEventListener("pointerleave", () => { pointer = null; hover = 0; tip.hidden = true; draw() });
  }

  // Natural Earth, public domain, ne_110m_admin_0_countries.geojson
  // https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
  // Outer rings by region, each packed as a big-endian uint16 vertex count and
  // signed int16 longitude/latitude pairs at 1/128 degree resolution.
  const boundaries = [
    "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DOrJWw05yRkNV8jODZXIrg3uyGkN+MgfDjzH4w56x90OoseYDwPHaw9lx20PlscQD8nG5g/Dxp0P5saID7LGnQ91xqoPFcbWDuDHNQ6Ix0oOasddDmHHbg41x4UONsefDeTHxQ3Dx+ENlsgxDVXIXAzeyIIMpsilDGrIrAwmyOoMIskdC+jJTAuvyUkLmMkTC2nI/AtpyNoLt8iGDADIKgw+x+kMX8ftDLzH2g0Cx50NKcdFDWLHNA1SxxMNc8bEDZLGeQ3dxoIN5sa3Dd/G5g4PxusOSMaJDqTGPg7Hxg4PF8XfD2vFpA/RxXAQRQA02VMEVtlDBEPZYQP42UkD0tkgA9vZDwOd2OQDwtjJBAfY6QQp2MgEMtiwBFzYcQR/2DkEd9gfBEvX6wQr188EJtfCBAzYAAPG190DttfKA6PXjwOc13gD6ddoA9PXPgPa1yQEDtbvBBbWzgQl1pcEJdaTBAnWhAQd1osENtaWBFDWkQRn1qQEdtaJBIrWiQS91roEyNboBJvW5QR/1xkEetclBITXSARl14cEbte9BI7YCwSo2DcEzth9BMfYeQS62MAEttj5BKDZIwR52VMEVgAk1roEyNaJBL3WiQSK1qQEdtaRBGfWlgRQ1osENtaEBB3WPwQ51iUEVNY0BGrWLwSH1gwEpdXZBL7VrQTP1aUE9NWDBQvViwTm1XIEx9VVBOvVKwT31RoFEdUbBTjVLAVh1QcFc9UlBYvVOAWc1YwFetWqBYvV0gWA1egFZtYNBV3WLAV41k0FM9Z+BP/WugTIADTWLAV41g0FXdXoBWbV0gWA1aoFi9WMBXrVOAWc1SUFi9T5BbTUvQXn1KEGEtRrBjvUKgZ01DkGiNROBnXUVwZ+1H8Gg9SPBqHUogai1J8G4dS9BuTU2Abj1PQHBdUZBuvVJwb71T4HCtVrBy3VbQdI1XkHR9WKB2XVlwdp1a0HVdXGB1DV4wdg1gMHYNYwB3HWQQeC1m0Hf9ZiB3PWXAdX1mkHKNZLBvzWPQbJ1jkGkNZABm/WQwY21jAGKdYkBfLWLQXR1hIFsNYYBY3WLAV4ADnWbQd/1kEHgtYwB3HWAwdg1eMHYNXGB1DVrQdV1ZcHadWKB2XVeQdH1W0HSNVrBy3VPgcK1ScG+9UZBuvU9AcF1NgG49S9BuTUnwbh1KIGotSPBqHUfwaD1FcGftRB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",
  ];
  document.querySelectorAll(".demo-activity").forEach(activity);
  document.querySelectorAll(".demo-globe").forEach(globe);
})();
