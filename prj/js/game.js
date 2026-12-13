/* MAGIC M1-01 — оболочка браузера: забег (хаб ↔ уровень ↔ запечатывание ↔ смерть ↔ победа),
   ввод, цикл rAF, оверлеи. Поток состояний — Magic.Run; бой/симуляция — Magic.Sim. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};
  var P = Magic.Palette;

  function boot() {
    var canvas = document.getElementById('game');
    var render = Magic.Render.create(canvas);
    var ui = { fps: 60, dt: 1 / 60, paused: false, overlay: null, deathShownAt: null,
               portal: 1, sealed: 0, totalPortals: Magic.Run.CONFIG.totalPortals, hint: null };
    var seedPinned = null;
    try {
      var q = new URLSearchParams(global.location.search);
      if (q.get('seed')) seedPinned = q.get('seed');
    } catch (e) { /* file:// без search — не критично */ }

    function newSeed() {
      if (seedPinned) return seedPinned;
      return 'run-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
    }

    var run = null;
    var lastScene = null;
    function startRun() {
      run = Magic.Run.create(newSeed());
      lastScene = run.scene;
      ui.paused = false;
      ui.deathShownAt = null;
      ui.overlay = null;
    }
    startRun();
    global.__magic = { get run() { return run; }, ui: ui, startRun: startRun, render: render };

    // ---- ввод ----
    var MOVE_KEYS = {
      KeyW: [0, -1], ArrowUp: [0, -1],
      KeyS: [0, 1], ArrowDown: [0, 1],
      KeyA: [-1, 0], ArrowLeft: [-1, 0],
      KeyD: [1, 0], ArrowRight: [1, 0]
    };
    function interact() {
      if (run.state === 'hub' && run.atHubPortal()) run.enterPortal();
      else if (run.state === 'level' && run.atLevelEntry()) run.exitReverse();
    }
    // ЛКМ: клик по клетке — идти туда по BFS-маршруту; по смежному врагу/Ядру — удар.
    // Путь сбрасывается при помехе (клетка занята/непроходима) или смене сцены.
    var mousePath = null, mousePathScene = null;
    function entityAt(scene, x, y) {
      for (var i = 0; i < scene.enemies.length; i++) {
        var e = scene.enemies[i];
        if (e.state !== 'dead' && e.state !== 'dying' && e.x === x && e.y === y) return e;
      }
      if (scene.core && scene.core.state !== 'dead' && scene.core.x === x && scene.core.y === y) return scene.core;
      return null;
    }
    function followMousePath() {
      if (!mousePath) return;
      var scene = run.scene;
      if (scene !== mousePathScene || ui.paused) { mousePath = null; return; }
      if (scene.state !== 'playing') return;
      var p = scene.player;
      if (p.moveT < 1 || p.queuedDir || p.state === 'attack') return; // дождаться конца текущего шага
      if (!mousePath.length) { mousePath = null; return; } // дошли
      var nxt = mousePath[0];
      var dx = nxt.x - p.x, dy = nxt.y - p.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1 || !scene.tileFree(nxt.x, nxt.y)) { mousePath = null; return; }
      scene.inputMove(dx, dy);
      mousePath.shift();
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.code === 'Escape') {
        if (run.state === 'hub' || run.state === 'level') { ui.paused = !ui.paused; }
        return;
      }
      if (ev.code === 'Enter') {
        if (run.state === 'dead') { run.revive(); ui.deathShownAt = null; }
        else if (run.state === 'victory') { startRun(); }
        return;
      }
      if (run.state === 'dead' || run.state === 'victory' || ui.paused) return;
      if (ev.code === 'KeyE') { interact(); return; }
      var scene = run.scene;
      if (!scene || scene.state !== 'playing') return;
      // одно нажатие = один шаг на клетку; автоповтор клавиши игнорируется
      if (MOVE_KEYS[ev.code]) { if (!ev.repeat) scene.inputMove(MOVE_KEYS[ev.code][0], MOVE_KEYS[ev.code][1]); ev.preventDefault(); }
      if (ev.code === 'Space') { if (!scene.hub) scene.inputAttack(); ev.preventDefault(); }
      if (ev.code === 'Equal' || ev.code === 'Minus') {
        var c = render.getCam();
        c.zoom = Math.max(1, Math.min(2, c.zoom + (ev.code === 'Equal' ? 1 : -1)));
      }
    });
    var mouse = { x: 0, y: 0 };
    canvas.addEventListener('mousemove', function (ev) { mouse.x = ev.clientX; mouse.y = ev.clientY; });
    canvas.addEventListener('mousedown', function (ev) {
      if (ev.button !== 0) return;
      if (ui.overlay === 'death') {
        if (hitRestart(ev.clientX, ev.clientY)) { run.revive(); ui.deathShownAt = null; }
        return;
      }
      if (ui.overlay === 'victory') {
        if (hitRestart(ev.clientX, ev.clientY)) startRun();
        return;
      }
      if (ui.overlay === 'pause') {
        if (hitResume(ev.clientX, ev.clientY)) ui.paused = false;
        else if (hitMenu(ev.clientX, ev.clientY)) startRun();
        return;
      }
      var scene = run.scene;
      if (!scene || scene.state !== 'playing') return;
      var w = render.screenToWorld(ev.clientX, ev.clientY);
      var tx = Math.round(w.x), ty = Math.round(w.y);
      var pl = scene.player;
      if (tx === pl.x && ty === pl.y) return; // клик по себе — без действия
      if (!scene.hub && Math.abs(tx - pl.x) + Math.abs(ty - pl.y) === 1) {
        var occ = entityAt(scene, tx, ty);
        if (occ) { pl.dir = [tx - pl.x, ty - pl.y]; mousePath = null; scene.inputAttack(); return; }
      }
      // иначе — идти к клетке; если цель занята врагом/Ядром, путь остановится вплотную
      var path = Magic.ProcGen.bfsPath(scene.map, pl.x, pl.y, tx, ty);
      if (path && path.length > 1) { mousePath = path.slice(1); mousePathScene = scene; }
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

    function panel(ctx, title, subtitle, btnLabel) {
      var t = global.performance.now() / 1000;
      if (ui.deathShownAt === null) ui.deathShownAt = t;
      var since = t - ui.deathShownAt;
      var a = Math.min(0.6, since / 0.5);
      ctx.fillStyle = 'rgba(11,10,8,' + a + ')';
      ctx.fillRect(0, 0, W(), H());
      if (since < 0.25) return false;
      framePanel(ctx, panelRect(title));
      var r = panelRect(title);
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ui.text;
      ctx.font = '28px "PT Serif","Times New Roman",serif';
      ctx.fillText(title, r.x + r.w / 2, r.y + 48);
      ctx.font = '14px "Inter",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      ctx.fillText(subtitle[0], r.x + r.w / 2, r.y + 78);
      if (subtitle[1]) ctx.fillText(subtitle[1], r.x + r.w / 2, r.y + 98);
      button(ctx, restartRect(), btnLabel, inRect(mouse.x, mouse.y, restartRect()));
      return true;
    }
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

    function runStatsLine() {
      var mm = Math.floor(run.time / 60), ss = Math.floor(run.time % 60);
      return 'Время: ' + mm + ':' + (ss < 10 ? '0' : '') + ss + '   Запечатано: ' + run.sealed + '/' + run.config.totalPortals;
    }
    function drawDeathOverlay(ctx) {
      if (!panel(ctx, 'Погиб', [runStatsLine(), 'Возврат к порталу №1'], 'Продолжить забег')) return;
    }
    function drawVictoryOverlay(ctx) {
      // экран победы — polish в M1-03; здесь минимум: состояние и событие
      if (!panel(ctx, 'Разлом запечатан', [runStatsLine(), 'Порталов: 5 — забег засчитан'], 'Новый забег')) return;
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
      global.requestAnimationFrame(loop); // первым: разовое исключение не должно убивать цикл
      var dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      ui.dt = dt;
      ui.fps = ui.fps * 0.95 + (1 / Math.max(dt, 1e-4)) * 0.05;
      if (!ui.paused && run.state !== 'dead' && run.state !== 'victory') run.tick(dt);
      ui.portal = run.portal;
      ui.sealed = run.sealed;
      ui.hint = null;
      if (!ui.paused && run.state === 'hub' && run.atHubPortal()) ui.hint = 'E — войти в портал №' + run.portal;
      if (!ui.paused && run.state === 'level' && run.atLevelEntry()) ui.hint = 'E — вернуться через обратный портал';
      followMousePath();
      if (run.scene) lastScene = run.scene;
      ui.overlay = run.state === 'dead' ? 'death'
        : (run.state === 'victory' ? 'victory' : (ui.paused ? 'pause' : null));
      render.drawFrame(lastScene, ui);
      // панели поверх (после HUD; трансформ уже DPR-масштабирован из drawFrame)
      var ctx = canvas.getContext('2d');
      if (ui.overlay === 'death') drawDeathOverlay(ctx);
      else if (ui.overlay === 'victory') drawVictoryOverlay(ctx);
      else if (ui.overlay === 'pause') drawPauseOverlay(ctx);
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
        ctx.fillText('WASD/стрелки — шаг на клетку · ЛКМ — идти к клетке / удар по смежному · E — портал · Space — атака · Esc — пауза', W() - 14, H() - 14);
      }
      global.requestAnimationFrame(hintLoop);
    })();

    global.requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
