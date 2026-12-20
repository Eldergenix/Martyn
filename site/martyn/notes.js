(() => {
  const game = document.querySelector('.notes-game');
  if (!game) return;
  const stage = game.querySelector('.notes-stage');
  const canvas = game.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const markData = document.getElementById('nw-mark')?.getAttribute('d');
  if (!ctx || !markData) return;
  const mark = new Path2D(markData);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const scoreLabel = game.querySelector('.notes-score');
  const lives = game.querySelectorAll('.notes-lives i');
  const prompt = game.querySelector('.notes-prompt');
  const status = game.querySelector('.notes-status');
  const storeKey = 'martyn.noteScores';
  const lanes = [100, 210, 320];
  let records = [];
  let width = 0, frame, lastTime;
  let state = 'ready', score = 0, misses = 0, lane = 2, target = 1, progress = 0;

  function drawRecords() {
    const list = game.querySelector('.notes-records');
    list.replaceChildren();
    for (let i = 0; i < 4; i++) {
      const row = document.createElement('li');
      const value = document.createElement('b');
      const run = records[i];
      row.append('#' + (i + 1), document.createElement('span'), value);
      row.firstElementChild.textContent = run ? new Date(run.date).toLocaleDateString() : 'No run yet';
      value.textContent = run ? String(run.score).padStart(5, '0') : '—';
      list.append(row);
    }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey));
    if (Array.isArray(saved)) records = saved.filter(r =>
      Number.isSafeInteger(r?.score) && r.score >= 0 && Number.isFinite(r.date)
    ).slice(0, 4);
  } catch { /* Storage can be disabled. Keep scores in memory. */ }
  drawRecords();

  function paper(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.setLineDash([0.1, 3.5]);
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(-10, -14);
    ctx.lineTo(3, -14);
    ctx.lineTo(10, -7);
    ctx.lineTo(10, 14);
    ctx.lineTo(-10, 14);
    ctx.closePath();
    ctx.moveTo(3, -14);
    ctx.lineTo(3, -7);
    ctx.lineTo(10, -7);
    for (const line of [-2, 3, 8]) {
      ctx.moveTo(-5, line);
      ctx.lineTo(line === 8 ? 0 : 5, line);
    }
    ctx.stroke();
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, width, 420);
    const x = width * .35;
    if (state === 'ready' || state === 'over') {
      for (let i = 1; i <= 8; i++) {
        paper(width * i * .12, 110, i % 2 ? .5 : .72);
      }
      paper(x, 277, .9);
    } else {
      ctx.fillStyle = '#29292e';
      for (const y of lanes) {
        for (let col = 9; col < width; col += 9) ctx.fillRect(col, y, 2, 1);
      }
      // Reduced motion uses a stationary note with a six-dot countdown.
      const noteX = reduced.matches ? width * .55 : x + width * .58 * (1 - progress);
      paper(noteX, lanes[target], 1.2);
      if (reduced.matches) {
        ctx.fillStyle = '#fff';
        for (let i = 0; i < 6 * (1 - progress); i++) {
          ctx.fillRect(noteX - 16 + i * 6, lanes[target] + 24, 3, 3);
        }
      }
    }
    ctx.save();
    ctx.translate(x, lanes[state === 'over' ? 2 : lane]);
    ctx.scale(.44, .44);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#fff5';
    ctx.shadowBlur = 12;
    ctx.fill(mark);
    ctx.restore();
  }

  function resize() {
    width = stage.clientWidth;
    if (!width) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = 420 * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function updateHud() {
    scoreLabel.textContent = String(score).padStart(5, '0');
    lives.forEach((life, i) => life.classList.toggle('notes-lost', i >= 3 - misses));
    status.textContent = 'Score ' + score + '. ' + (3 - misses) + ' lives. ' +
      (misses === 3 ? 'Game over.' : 'Next note in ' + ['top', 'middle', 'bottom'][target] + ' lane.');
  }

  function stop(nextState) {
    if (state !== 'playing') return;
    state = nextState;
    cancelAnimationFrame(frame);
    stage.removeAttribute('data-playing');
    if (state === 'over') {
      records.push({ score, date: Date.now() });
      records.sort((a, b) => b.score - a.score || b.date - a.date);
      records.length = Math.min(records.length, 4);
      try { localStorage.setItem(storeKey, JSON.stringify(records)); } catch { /* Session only. */ }
      drawRecords();
      prompt.textContent = 'Score ' + score + ' · Play again';
    } else {
      prompt.textContent = 'Resume game';
    }
    stage.setAttribute('aria-label', prompt.textContent);
    draw();
  }

  function tick(now) {
    const duration = Math.max(850, 1850 - score * 45);
    progress += Math.min(60, now - lastTime) / duration;
    lastTime = now;
    if (progress >= 1) {
      if (lane === target) score++;
      else misses++;
      progress = 0;
      target = (target + 1 + Math.floor(Math.random() * 2)) % 3;
      updateHud();
      if (misses === 3) return stop('over');
    }
    draw();
    frame = requestAnimationFrame(tick);
  }

  function start() {
    stage.focus({ preventScroll: true });
    if (state !== 'paused') {
      score = misses = progress = 0;
      lane = 1;
      target = Math.random() < .5 ? 0 : 2;
    }
    state = 'playing';
    stage.setAttribute('data-playing', '');
    stage.setAttribute('aria-label', 'Collect the notes. Press Space to pause.');
    prompt.textContent = 'Click a lane or use ↑ ↓ · Space to pause';
    updateHud();
    lastTime = performance.now();
    frame = requestAnimationFrame(tick);
  }

  // Native button activation handles Space and Enter only while focused.
  stage.addEventListener('click', event => {
    if (state !== 'playing') return start();
    const y = event.clientY - stage.getBoundingClientRect().top;
    if (!event.detail || y < 45) return stop('paused');
    lane = y < 155 ? 0 : y < 265 ? 1 : 2;
  });
  stage.addEventListener('keydown', event => {
    if (state !== 'playing') return;
    if (event.key === 'Escape') return stop('paused');
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    lane = Math.max(0, Math.min(2, lane + (event.key === 'ArrowUp' ? -1 : 1)));
  });
  const pause = () => stop('paused');
  stage.addEventListener('blur', pause);
  window.addEventListener('blur', pause);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  reduced.addEventListener('change', pause);
  new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio < .5) pause();
  }, { threshold: .5 }).observe(stage);
  game.hidden = false;
  new ResizeObserver(resize).observe(stage);
})();
