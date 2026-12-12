/* MAGIC M0 — оболочка браузера: ввод, цикл rAF, экран смерти/паузы, рестарт без перезагрузки. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};
  var P = Magic.Palette;

  function boot() {
    var canvas = document.getElementById('game');
    var render = Magic.Render.create(canvas);
    var ui = { fps: 60, dt: 1 / 60, paused: false, overlay: null, deathShownAt: null };
    var seedPinned = null;
    try {
      var q = new URLSearchParams(global.location.search);
      if (q.get('seed')) seedPinned = q.get('seed');
    } catch (e) { /* file:// без search — не критично */ }

    function newSeed() {
      if (seedPinned) return seedPinned;
      return 'run-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
    }

    var sim = null;
    function startRun() {
      sim = Magic.Sim.createRun(newSeed());
      ui.paused = false;
      ui.deathShownAt = null;
      ui.overlay = null;
    }
    startRun();
    global.__magic = { get sim() { return sim; }, ui: ui, startRun: startRun, render: render };

    // ---- ввод ----
    var keys = {};
    var MOVE_KEYS = {
      KeyW: [0, -1], ArrowUp: [0, -1],
      KeyS: [0, 1], ArrowDown: [0, 1],
      KeyA: [-1, 0], ArrowLeft: [-1, 0],
      KeyD: [1, 0], ArrowRight: [1, 0]
    };
    function currentMove() {
      var dx = 0, dy = 0;
      for (var k in MOVE_KEYS) if (keys[k]) { dx += MOVE_KEYS[k][0]; dy += MOVE_KEYS[k][1]; }
      // доминирует последняя нажатая горизонталь/вертикаль
      if (dx !== 0 && dy !== 0) dy = 0;
      if (dx === 0 && dy === 0) return null;
      return [dx, dy];
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.code === 'Escape') {
        if (sim.state === 'playing') { ui.paused = !ui.paused; ui.overlay = ui.paused ? 'pause' : null; }
        return;
      }
      if (ev.code === 'Enter' && sim.state === 'dead') { startRun(); return; }
      if (sim.state === 'dead' || ui.paused) return;
      if (MOVE_KEYS[ev.code]) { keys[ev.code] = true; var d = currentMove(); if (d) sim.inputMove(d[0], d[1]); ev.preventDefault(); }
      if (ev.code === 'Space') { sim.inputAttack(); ev.preventDefault(); }
      if (ev.code === 'Equal' || ev.code === 'Minus') {
        var c = render.getCam();
        c.zoom = Math.max(1, Math.min(2, c.zoom + (ev.code === 'Equal' ? 1 : -1)));
      }
    });
    document.addEventListener('keyup', function (ev) {
      if (MOVE_KEYS[ev.code]) {
        keys[ev.code] = false;
        var d = currentMove();
        if (d) sim.inputMove(d[0], d[1]);
      }
    });
    var mouse = { x: 0, y: 0 };
    canvas.addEventListener('mousemove', function (ev) { mouse.x = ev.clientX; mouse.y = ev.clientY; });
    canvas.addEventListener('mousedown', function (ev) {
      if (ev.button !== 0) return;
      if (ui.overlay === 'death') {
        if (hitRestart(ev.clientX, ev.clientY)) startRun();
        return;
      }
      if (ui.overlay === 'pause') {
        if (hitResume(ev.clientX, ev.clientY)) { ui.paused = false; ui.overlay = null; }
        else if (hitMenu(ev.clientX, ev.clientY)) { startRun(); }
        return;
      }
      if (sim.state !== 'playing') return;
      // направление удара — к курсору (снап на 4 стороны)
      var w = render.screenToWorld(ev.clientX, ev.clientY);
      var pp = Magic.Sim.lerpPos(sim.player);
      var dx = w.x - pp.x, dy = w.y - pp.y;
      if (Math.abs(dx) >= Math.abs(dy)) sim.inputMove(dx >= 0 ? 1 : -1, 0);
      else sim.inputMove(0, dy >= 0 ? 1 : -1);
      sim.inputAttack();
    });
    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    // ---- кнопки/панели ----
    function panelRect(title) {
      var pw = 340, ph = 170;
      return { x: (W() - pw) / 2, y: (H() - ph) / 2, w: pw, h: ph };
    }
    function W() { return canvas.clientWidth; }
    function H() { return canvas.clientHeight; }
    function restartRect() {
      var r = panelRect();
      return { x: r.x + r.w / 2 - 90, y: r.y + r.h - 52, w: 180, h: 34 };
    }
    function resumeRect() { var r = panelRect('pause'); return { x: r.x + r.w / 2 - 90, y: r.y + 78, w: 180, h: 30 }; }
    function menuRect() { var r = panelRect('pause'); return { x: r.x + r.w / 2 - 90, y: r.y + 116, w: 180, h: 30 }; }
    function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
    function hitRestart(x, y) { return inRect(x, y, restartRect()); }
    function hitResume(x, y) { return inRect(x, y, resumeRect()); }
    function hitMenu(x, y) { return inRect(x, y, menuRect()); }

    function framePanel(ctx, r) {
      ctx.fillStyle = 'rgba(20,17,13,0.95)';
      ctx.strokeStyle = P.ui.frame; ctx.lineWidth = 1;
      roundRect(ctx, r.x, r.y, r.w, r.h, 6);
      ctx.fill(); ctx.stroke();
    }
    function roundRect(ctx, x, y, w, h, rr) {
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
    function button(ctx, r, label, hot) {
      ctx.fillStyle = hot ? P.umbra.wallEdge : P.umbra.wallTop;
      ctx.strokeStyle = P.ui.frame;
      roundRect(ctx, r.x, r.y, r.w, r.h, 4);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = P.ui.text;
      ctx.font = '14px "PT Serif","Times New Roman",serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + 5);
    }

    function drawDeathOverlay(ctx) {
      var t = global.performance.now() / 1000;
      if (ui.deathShownAt === null) ui.deathShownAt = t;
      var since = t - ui.deathShownAt;
      var a = Math.min(0.6, since / 0.5);           // затемнение кадра 0.5 с
      ctx.fillStyle = 'rgba(11,10,8,' + a + ')';
      ctx.fillRect(0, 0, W(), H());
      if (since < 0.5) return;
      framePanel(ctx, panelRect('death'));
      var r = panelRect('death');
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ui.text;
      ctx.font = '28px "PT Serif","Times New Roman",serif';
      ctx.fillText('Погиб', r.x + r.w / 2, r.y + 48);
      ctx.font = '14px "Inter",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      var mm = Math.floor(sim.stats.elapsed / 60), ss = Math.floor(sim.stats.elapsed % 60);
      ctx.fillText('Время: ' + mm + ':' + (ss < 10 ? '0' : '') + ss + '   Убито: ' + sim.stats.kills, r.x + r.w / 2, r.y + 78);
      ctx.fillText('Возврат к порталу №1', r.x + r.w / 2, r.y + 98);
      button(ctx, restartRect(), 'Начать сначала', inRect(mouse.x, mouse.y, restartRect()));
    }
    function drawPauseOverlay(ctx) {
      ctx.fillStyle = 'rgba(11,10,8,0.6)';
      ctx.fillRect(0, 0, W(), H());
      framePanel(ctx, panelRect('pause'));
      var r = panelRect('pause');
      ctx.fillStyle = P.ui.text;
      ctx.font = '24px "Inter",system-ui,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Пауза', r.x + r.w / 2, r.y + 44);
      button(ctx, resumeRect(), 'Продолжить', inRect(mouse.x, mouse.y, resumeRect()));
      button(ctx, menuRect(), 'Новый забег', inRect(mouse.x, mouse.y, menuRect()));
    }

    // ---- цикл ----
    var last = global.performance.now();
    function loop(now) {
      var dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      ui.dt = dt;
      ui.fps = ui.fps * 0.95 + (1 / Math.max(dt, 1e-4)) * 0.05;
      if (!ui.paused && sim.state !== 'dead') sim.step(dt);
      var d = currentMove();
      if (d && !ui.paused && sim.state === 'playing') sim.inputMove(d[0], d[1]);
      ui.overlay = sim.state === 'dead' ? 'death' : (ui.paused ? 'pause' : null);
      render.drawFrame(sim, ui);
      // панели поверх (после HUD; трансформ уже DPR-масштабирован из drawFrame)
      var ctx = canvas.getContext('2d');
      if (ui.overlay === 'death') drawDeathOverlay(ctx);
      else if (ui.overlay === 'pause') drawPauseOverlay(ctx);
      global.requestAnimationFrame(loop);
    }

    global.addEventListener('resize', function () { render.resize(); });
    render.resize();

    // справка по управлению на 6 секунд
    ui.controlsHintUntil = global.performance.now() / 1000 + 6;
    (function hintLoop() {
      var ctx = canvas.getContext('2d');
      var t = global.performance.now() / 1000;
      if (t < ui.controlsHintUntil && ui.overlay === null) {
        var dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = '12px "Inter",system-ui,sans-serif';
        ctx.textAlign = 'right';
        ctx.fillStyle = P.ui.textDim;
        ctx.fillText('WASD/стрелки — движение · ЛКМ/Space — атака · Esc — пауза', W() - 14, H() - 14);
      }
      global.requestAnimationFrame(hintLoop);
    })();

    global.requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
