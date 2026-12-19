/* MAGIC M1-01 — оболочка браузера: забег (хаб ↔ уровень ↔ запечатывание ↔ смерть ↔ победа),
   ввод, цикл rAF, оверлеи. Поток состояний — Magic.Run; бой/симуляция — Magic.Sim. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};
  var P = Magic.Palette;

  function boot() {
    var canvas = document.getElementById('game');
    var render = Magic.Render.create(canvas);
    var ui = { fps: 60, dt: 1 / 60, paused: false, overlay: null, deathShownAt: null,
               victoryShownAt: null,
               portal: 1, sealed: 0, totalPortals: Magic.Run.CONFIG.totalPortals, hint: null,
               mode: 'game', notice: null, titleInfo: null, selectedClass: 'warrior',
               selectedDifficulty: 'normal' };
    var seedPinned = null;
    try {
      var q = new URLSearchParams(global.location.search);
      if (q.get('seed')) seedPinned = q.get('seed');
    } catch (e) { /* file:// без search — не критично */ }

    function newSeed() {
      if (seedPinned) return seedPinned;
      return 'run-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
    }

    var storage = null;
    try { storage = (typeof global.localStorage !== 'undefined') ? global.localStorage : null; } catch (e) { storage = null; }

    function note(text, secs) {
      ui.notice = { text: text, until: global.performance.now() / 1000 + (secs || 5) };
    }

    var run = null;
    var hasProfile = false;   // M2-02: есть ли профиль героя (сейв) для переноса в новый забег
    var lastScene = null;
    function startRun(classId) {
      var carry = hasProfile && run;
      var rec = carry ? run.records : Magic.Save.emptyRecords();
      var heroPrev = carry ? run.hero : null;   // M2-01: золото/экипировка переносятся
      var cls = (typeof classId === 'string' && Magic.Classes.isClass(classId)) ? classId
        : (heroPrev && heroPrev.classId) || ui.selectedClass || 'warrior';
      // Запоминание способности (запрос владельца 2026-12-19): тот же класс — тот же слот; новый класс — слот 1.
      var prevSlot = (carry && run && run.hero && run.hero.classId === cls) ? (run.selectedAbility || 0) : 0;
      var prevGrave = (carry && run) ? (run.grave || null) : null;   // M2-04: могила переживает новый забег
      run = Magic.Run.create(newSeed(), { records: rec, hero: heroPrev, classId: cls, grave: prevGrave,
        difficulty: ui.selectedDifficulty });
      run.selectedAbility = prevSlot;
      hasProfile = true;
      ui.selectedClass = cls;
      ui.selectedDifficulty = run.difficulty;
      Magic.Save.attach(run, storage);       // автосейв в контрольных точках run.js
      lastScene = run.scene;
      ui.paused = false;
      ui.deathShownAt = null;
      ui.victoryShownAt = null;
      ui.overlay = null;
      ui.mode = 'game';
      ui.lastLootShown = null;
      mousePath = null;
      Magic.Save.write(storage, run);        // новый забег сразу фиксируется (best-effort)
    }

    function infoFromRun(r) {
      return { sealed: r.sealed, portal: r.portal, time: r.time, state: r.state, infinite: !!r.infinite, records: r.records,
               classId: r.hero.classId, level: r.hero.level, xp: r.hero.xp };
    }
    function infoFromSave(save) {
      return { sealed: save.run.sealed, portal: save.run.portal, time: save.run.time, state: save.run.state,
               infinite: !!save.run.infinite, records: save.records,
               classId: save.hero.classId, level: save.hero.level, xp: save.hero.xp };
    }
    function continueSaved() {
      if (ui.mode !== 'title') return;
      ui.mode = 'game';
      ui.paused = false;
      ui.deathShownAt = null;
      ui.victoryShownAt = null;
      mousePath = null;
    }
    // M2-02: выбор класса для нового забега (кнопки на стартовом экране / клавиши 1–3)
    function selectClass(id) {
      if (!Magic.Classes.isClass(id)) return false;
      ui.selectedClass = id;
      return true;
    }
    // M2-02: из паузы «Новый забег» открывает стартовый экран с выбором класса.
    function openTitleFromPause() {
      if (!run) return false;
      ui.paused = false;
      ui.mode = 'title';
      ui.titleInfo = infoFromRun(run);
      ui.selectedClass = run.hero.classId;
      ui.selectedDifficulty = run.difficulty || 'normal';
      mousePath = null;
      return true;
    }
    // «Бесконечный режим» с экрана победы: тот же забег продолжается с портала №6.
    function startInfinite() {
      if (!run || run.state !== 'victory') return false;
      if (!run.startInfinite()) return false;
      ui.victoryShownAt = null;
      mousePath = null;
      lastScene = run.scene || lastScene;
      return true;
    }
    function saveAndExit() {
      if (!run || run.state !== 'hub') return false;
      var res = Magic.Save.write(storage, run);
      if (res.ok) {
        ui.titleInfo = infoFromRun(run);
        ui.mode = 'title';
        ui.paused = false;
        ui.selectedClass = run.hero.classId;
        mousePath = null;
        note('Сохранено', 3);
        return true;
      }
      note('Не удалось сохранить: хранилище недоступно', 5);
      return false;
    }

    // ---- старт: валидный сейв → экран продолжения; нет/битый/недоступно → новая игра + сообщение ----
    var loaded = Magic.Save.load(storage);
    if (loaded.status === 'ok') {
      hasProfile = true;
      run = Magic.Save.restore(loaded.save);
      Magic.Save.attach(run, storage);
      lastScene = run.scene || run.hub || null;
      ui.mode = 'title';
      ui.titleInfo = infoFromSave(loaded.save);
      ui.selectedClass = run.hero.classId;
      ui.selectedDifficulty = run.difficulty || 'normal';
      if (loaded.migratedFrom) note('Сохранение прошлой версии перенесено', 5);
    } else {
      // M2-02: без сейва — стартовый экран выбора класса. run здесь только фон (не сохраняется,
      // профиль не переносится: hasProfile=false → startRun начнёт с чистого профиля).
      run = Magic.Run.create(newSeed(), { records: Magic.Save.emptyRecords() });
      lastScene = run.scene || run.hub || null;
      ui.mode = 'title';
      ui.titleInfo = null;
      ui.selectedClass = 'warrior';
      ui.selectedDifficulty = 'normal';
      if (loaded.status === 'corrupt') note('Сохранение повреждено — начата новая игра', 8);
      else if (loaded.status === 'unavailable') note('Хранилище недоступно — игра пойдёт без сохранения', 8);
    }
    global.__magic = {
      get run() { return run; }, ui: ui, startRun: startRun, render: render,
      selectClass: selectClass,
      continueSaved: continueSaved, saveAndExit: saveAndExit, startInfinite: startInfinite,
      save: {
        load: function () { return Magic.Save.load(storage); },
        write: function () { return Magic.Save.write(storage, run); },
        snapshot: function () { return Magic.Save.snapshot(run); }
      }
    };

    // ---- ввод ----
    var MOVE_KEYS = {
      KeyW: [0, -1], ArrowUp: [0, -1],
      KeyS: [0, 1], ArrowDown: [0, 1],
      KeyA: [-1, 0], ArrowLeft: [-1, 0],
      KeyD: [1, 0], ArrowRight: [1, 0]
    };
    // M2-04: действия экономики (алтарь зелий, могила, пояс).
    function usePotionAction() {
      var res = run.usePotion();
      if (res.ok) note('Зелье выпито: +' + res.healed + ' HP · осталось ' + res.potions, 3);
      else if (res.reason === 'empty') note('Зелий нет — купи у алтаря в Междумирье', 3);
      else if (res.reason === 'full') note('Здоровье уже полное', 2);
    }
    function altarAction() {
      var res = run.buyPotion();
      if (res.ok) note('Зелье куплено: −' + res.price + ' золота · пояс ' + res.potions + '/' + Magic.Economy.beltMax(), 3);
      else if (res.reason === 'beltFull') note('Пояс полон: ' + Magic.Economy.beltMax() + ' зелья — лимит', 3);
      else if (res.reason === 'noGold') note('Не хватает золота: зелье стоит ' + res.price + ' (есть ' + res.gold + ')', 3);
    }
    function graveAction() {
      var res = run.reclaimGrave();
      if (res.ok) note('Вещи с могилы возвращены: ' + res.returned + (res.gold ? ' · лишнее продано: +' + res.gold + ' зол.' : ''), 4);
      else if (res.reason === 'locked') note('Вещи с могилы вернутся, когда откроется портал №' + res.portal, 4);
      else if (res.reason === 'noGrave') note('Могилы нет', 2);
    }
    function interact() {
      if (run.state === 'hub') {
        if (run.grave && run.atGrave()) { graveAction(); return; }
        if (run.atAltar()) { altarAction(); return; }
        if (run.atHubPortal()) run.enterPortal();
      } else if (run.state === 'level' && run.atLevelEntry()) run.exitReverse();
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
      if (scene.state !== 'playing' && scene.state !== 'sealing') return;   // движение доступно и при запечатывании
      var p = scene.player;
      if (p.moveT < 1 || p.queuedDir || p.state === 'attack') return; // дождаться конца текущего шага
      if (!mousePath.length) { mousePath = null; return; } // дошли
      var nxt = mousePath[0];
      var dx = nxt.x - p.x, dy = nxt.y - p.y;
      // Запрос владельца: клетка с призывным зверем проходима — герой меняется с ним местами
      if (Math.abs(dx) + Math.abs(dy) !== 1 || !scene.canHeroEnter(nxt.x, nxt.y)) { mousePath = null; return; }
      scene.inputMove(dx, dy);
      mousePath.shift();
    }
    // Запрос владельца 2026-12-19 (расширено на Воина): ПКМ или Z / Я применяют ЗАПОМНЕННУЮ
    // способность (run.selectedAbility, по умолчанию слот 1) — для ВСЕХ классов. Раскладка
    // и регистр не важны (code KeyZ — физическая Z; key.toLowerCase() — 'z'/'я'); 1–3 и клик
    // по слоту HUD только выбирают/запоминают способность, без немедленного каста.
    function keyIsPower(ev) {
      if (ev.code === 'KeyZ') return true;
      var k = typeof ev.key === 'string' ? ev.key.toLowerCase() : '';
      return k === 'z' || k === 'я';
    }
    document.addEventListener('keydown', function (ev) {
      if (ui.mode === 'title') {
        if (ev.code === 'Enter') {
          ev.preventDefault();
          if (ui.titleInfo) continueSaved(); else startRun(ui.selectedClass);
        } else if (ev.code === 'Digit1' || ev.code === 'Digit2' || ev.code === 'Digit3') {
          selectClass(Magic.Classes.CLASS_IDS[Number(ev.code.slice(-1)) - 1]);
          ev.preventDefault();
        } else if (ev.code === 'Escape') {
          if (ui.titleInfo) continueSaved();
        }
        return;
      }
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
      if (ev.code === 'KeyQ') { if (!ev.repeat) usePotionAction(); ev.preventDefault(); return; }   // M2-04: выпить зелье
      var scene = run.scene;
      if (!scene || (scene.state !== 'playing' && scene.state !== 'sealing')) return;
      // одно нажатие = один шаг на клетку; автоповтор клавиши игнорируется
      if (MOVE_KEYS[ev.code]) { if (!ev.repeat) scene.inputMove(MOVE_KEYS[ev.code][0], MOVE_KEYS[ev.code][1]); ev.preventDefault(); }
      if (ev.code === 'Space') { if (!scene.hub) scene.inputAttack(); ev.preventDefault(); }
      if (ev.code === 'Digit1' || ev.code === 'Digit2' || ev.code === 'Digit3') {
        var slotPick = Number(ev.code.slice(-1)) - 1;
        run.selectedAbility = slotPick;              // запомнить выбранную способность для ПКМ/Z
        // Переключение только запоминает способность (без каста) — для всех классов.
        // Каст — ПКМ / Z / Я; Space — слот 1 (inputAttack).
        ev.preventDefault();
      }
      if (keyIsPower(ev)) {
        if (!ev.repeat && !scene.hub) scene.useAbility(run.selectedAbility || 0);
        ev.preventDefault();
      }
      if (ev.code === 'Equal' || ev.code === 'Minus') {
        var c = render.getCam();
        c.zoom = Math.max(1, Math.min(2, c.zoom + (ev.code === 'Equal' ? 1 : -1)));
      }
    });
    var mouse = { x: 0, y: 0 };
    canvas.addEventListener('mousemove', function (ev) { mouse.x = ev.clientX; mouse.y = ev.clientY; });
    canvas.addEventListener('mousedown', function (ev) {
      // ПКМ: любой класс применяет ЗАПОМНЕННУЮ способность (по умолчанию слот 1), разворачиваясь к курсору.
      if (ev.button === 2) {
        if (ui.mode !== 'game' || ui.paused) return;
        if (!run || run.state !== 'level' || !run.level) return;
        var rscene = run.level;
        if (rscene.state !== 'playing') return;
        var rt = render.pickTile(ev.clientX, ev.clientY);
        var rp = rscene.player;
        if (rt.x !== rp.x || rt.y !== rp.y) {
          var rdx = rt.x - rp.x, rdy = rt.y - rp.y;
          rp.dir = Math.abs(rdx) >= Math.abs(rdy) ? [rdx > 0 ? 1 : -1, 0] : [0, rdy > 0 ? 1 : -1];
        }
        rscene.useAbility(run.selectedAbility || 0);
        return;
      }
      if (ev.button !== 0) return;
      if (ui.mode === 'title') {
        for (var tci = 0; tci < Magic.Classes.CLASS_IDS.length; tci++) {
          if (inRect(ev.clientX, ev.clientY, titleClassRect(tci))) { selectClass(Magic.Classes.CLASS_IDS[tci]); return; }
        }
        for (var tdi = 0; tdi < Magic.Run.DIFFICULTY_IDS.length; tdi++) {
          if (inRect(ev.clientX, ev.clientY, titleDifficultyRect(tdi))) {
            ui.selectedDifficulty = Magic.Run.DIFFICULTY_IDS[tdi];
            return;
          }
        }
        if (ui.titleInfo) {
          if (hitTitleContinue(ev.clientX, ev.clientY)) continueSaved();
          else if (hitTitleNew(ev.clientX, ev.clientY)) startRun(ui.selectedClass);
        } else if (inRect(ev.clientX, ev.clientY, titleStartRect())) startRun(ui.selectedClass);
        return;
      }
      if (ui.overlay === 'death') {
        if (hitRestart(ev.clientX, ev.clientY)) { run.revive(); ui.deathShownAt = null; }
        return;
      }
      if (ui.overlay === 'victory') {
        if (hitVictoryNew(ev.clientX, ev.clientY)) startRun();
        else if (hitVictoryInfinite(ev.clientX, ev.clientY)) startInfinite();
        return;
      }
      if (ui.overlay === 'pause') {
        if (hitResume(ev.clientX, ev.clientY)) ui.paused = false;
        else if (hitMenu(ev.clientX, ev.clientY)) openTitleFromPause();
        else if (run.state === 'hub' && hitSaveExit(ev.clientX, ev.clientY)) saveAndExit();
        return;
      }
      var scene = run.scene;
      // M2-02 + запоминание способности: клик по слоту HUD только выбирает его (каст — ПКМ/Z/Я)
      if (scene) {
        for (var ai = 0; ai < 3; ai++) {
          if (inRect(ev.clientX, ev.clientY, render.abilityRect(ai))) {
            run.selectedAbility = ai;
            return;
          }
        }
      }
      // M2-04: клик по поясу зелий в HUD = выпить зелье
      if (inRect(ev.clientX, ev.clientY, render.potionRect())) { usePotionAction(); return; }
      if (!scene || (scene.state !== 'playing' && scene.state !== 'sealing')) return;
      var t = render.pickTile(ev.clientX, ev.clientY);
      var tx = t.x, ty = t.y;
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
      if (title === 'pause') ph = (run && run.state === 'hub') ? 204 : 170;
      return { x: (W() - pw) / 2, y: (H() - ph) / 2, w: pw, h: ph };
    }
    function W() { return canvas.clientWidth; }
    function H() { return canvas.clientHeight; }
    function restartRect() {
      var r = panelRect();
      return { x: r.x + r.w / 2 - 90, y: r.y + r.h - 52, w: 180, h: 34 };
    }
    function resumeRect() { var r = panelRect('pause'); return { x: r.x + r.w / 2 - 90, y: r.y + 64, w: 180, h: 30 }; }
    function menuRect() { var r = panelRect('pause'); return { x: r.x + r.w / 2 - 90, y: r.y + 102, w: 180, h: 30 }; }
    function saveExitRect() { var r = panelRect('pause'); return { x: r.x + r.w / 2 - 90, y: r.y + 140, w: 180, h: 30 }; }
    function titleRect() { var pw = 520, ph = 310; return { x: (W() - pw) / 2, y: (H() - ph) / 2, w: pw, h: ph }; }
    function titleContinueRect() { var r = titleRect(); return { x: r.x + r.w / 2 - 200, y: r.y + r.h - 56, w: 190, h: 36 }; }
    function titleNewRect() { var r = titleRect(); return { x: r.x + r.w / 2 + 10, y: r.y + r.h - 56, w: 190, h: 36 }; }
    // M2-02: ряд выбора класса на стартовом экране и кнопка «Начать забег» (когда сейва нет)
    function titleClassRect(i) {
      var r = titleRect(), bw = 150, gap = 8, total = bw * 3 + gap * 2;
      return { x: r.x + (r.w - total) / 2 + i * (bw + gap), y: r.y + 190, w: bw, h: 30 };
    }
    // M3-02: ряд выбора сложности (3 пресета) на стартовом экране, между классами и кнопками
    function titleDifficultyRect(i) {
      var r = titleRect(), bw = 82, gap = 6, total = bw * 3 + gap * 2;
      return { x: r.x + (r.w - total) / 2 + 62 + i * (bw + gap), y: r.y + 225, w: bw, h: 22 };
    }
    function titleStartRect() { var r = titleRect(); return { x: r.x + r.w / 2 - 105, y: r.y + r.h - 56, w: 210, h: 36 }; }
    // Экран победы — specs/screen-victory.md: панель 480×320, кнопки в ряд внизу
    function victoryRect() { var pw = 480, ph = 320; return { x: (W() - pw) / 2, y: (H() - ph) / 2, w: pw, h: ph }; }
    function victoryNewRect() { var r = victoryRect(); return { x: r.x + 24, y: r.y + r.h - 60, w: 206, h: 36 }; }
    function victoryInfiniteRect() { var r = victoryRect(); return { x: r.x + 250, y: r.y + r.h - 60, w: 206, h: 36 }; }
    function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
    function hitRestart(x, y) { return inRect(x, y, restartRect()); }
    function hitResume(x, y) { return inRect(x, y, resumeRect()); }
    function hitMenu(x, y) { return inRect(x, y, menuRect()); }
    function hitSaveExit(x, y) { return inRect(x, y, saveExitRect()); }
    function hitTitleContinue(x, y) { return inRect(x, y, titleContinueRect()); }
    function hitTitleNew(x, y) { return inRect(x, y, titleNewRect()); }
    function hitVictoryNew(x, y) { return inRect(x, y, victoryNewRect()); }
    function hitVictoryInfinite(x, y) { return inRect(x, y, victoryInfiniteRect()); }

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
      var sub2 = (run.grave && run.grave.portal)
        ? ('Снаряжение осталось на могиле у портала №' + run.grave.portal)
        : 'Возврат к порталу №1';
      if (!panel(ctx, 'Погиб', [runStatsLine(), sub2], 'Продолжить забег')) return;
    }

    // Экран победы по specs/screen-victory.md: панель 480×320, счёт (время/убито),
    // рекорд с янтарной подсветкой при побитии (правило 4 палитры), кнопки «Новый забег» / «Бесконечный режим».
    function victoryButton(ctx, r, label, hot) {
      ctx.fillStyle = P.umbra.wallSide;            // #171310
      ctx.strokeStyle = hot ? P.amber.flame : P.ui.frame;  // hover — #FFB347
      ctx.lineWidth = 1;
      roundRect(ctx, r.x, r.y, r.w, r.h, 4);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = P.ui.text;
      ctx.font = '14px "PT Serif","Times New Roman",serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + 5);
    }
    function drawVictoryOverlay(ctx) {
      var t = global.performance.now() / 1000;
      if (ui.victoryShownAt === null || ui.victoryShownAt === undefined) ui.victoryShownAt = t;
      var since = t - ui.victoryShownAt;
      // 0.5 с — затемнение 60% живой сцены хаба, затем панель всплывает (scale 0.96→1, 150 мс)
      var a = Math.min(0.6, since / 0.5 * 0.6);
      ctx.fillStyle = 'rgba(11,10,8,' + a + ')';
      ctx.fillRect(0, 0, W(), H());
      if (since < 0.5) return;
      var pop = Math.min(1, (since - 0.5) / 0.15);
      var scale = 0.96 + 0.04 * pop;
      var r = victoryRect();
      var cx = r.x + r.w / 2;
      var vs = Magic.Run.victoryStats(run);
      ctx.save();
      ctx.translate(cx, r.y + r.h / 2);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -(r.y + r.h / 2));
      framePanel(ctx, r);
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ui.text;
      ctx.font = '32px "PT Serif","Times New Roman",serif';
      ctx.fillText('Разлом запечатан', cx, r.y + 60);
      // акцент заголовка — разлом запечатан (#D24BE0)
      ctx.strokeStyle = P.portal.bright;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx - 44, r.y + 75); ctx.lineTo(cx + 44, r.y + 75); ctx.stroke();
      ctx.font = '15px "PT Serif","Times New Roman",serif';
      ctx.fillStyle = P.ui.textDim;
      ctx.fillText('Порталов: ' + vs.portals + ' · забег №' + vs.runNumber, cx, r.y + 100);

      // блок счёта в две колонки: Время / Убито врагов
      var lx = r.x + 52, rx = r.x + r.w - 52;
      ctx.font = '11px "Inter","IBM Plex Sans",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      ctx.textAlign = 'left'; ctx.fillText('ВРЕМЯ', lx, r.y + 142);
      ctx.textAlign = 'right'; ctx.fillText('УБИТО ВРАГОВ', rx, r.y + 142);
      ctx.font = '30px "Inter","IBM Plex Sans",system-ui,sans-serif';
      ctx.fillStyle = P.ui.text;
      ctx.textAlign = 'left'; ctx.fillText(fmtTime(vs.timeSec), lx, r.y + 180);
      ctx.textAlign = 'right'; ctx.fillText(String(vs.kills), rx, r.y + 180);

      // разделитель и строка рекорда
      ctx.strokeStyle = P.ui.frame;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(r.x + 24, r.y + 198); ctx.lineTo(r.x + r.w - 24, r.y + 198); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '13px "Inter","IBM Plex Sans",system-ui,sans-serif';
      if (vs.recordBeaten && vs.record) {
        ctx.fillStyle = P.amber.core;    // #FFE3B3 — число побитого рекорда (M1-04; правило 4: золото — только деньги/лут)
        ctx.fillText('★ Рекорд побит: ' + vs.record.portals + ' порт. · ' + fmtTime(vs.record.timeSec), cx, r.y + 224);
      } else if (vs.record) {
        ctx.fillStyle = P.ui.textDim;
        ctx.fillText('Рекорд: ' + vs.record.portals + ' порт. · ' + fmtTime(vs.record.timeSec), cx, r.y + 224);
      } else {
        ctx.fillStyle = P.ui.textDim;
        ctx.fillText('Рекорд: —', cx, r.y + 224);
      }
      victoryButton(ctx, victoryNewRect(), 'Новый забег', inRect(mouse.x, mouse.y, victoryNewRect()));
      victoryButton(ctx, victoryInfiniteRect(), 'Бесконечный режим', inRect(mouse.x, mouse.y, victoryInfiniteRect()));
      ctx.restore();
    }
    function drawPauseOverlay(ctx) {
      ctx.fillStyle = 'rgba(11,10,8,0.6)';
      ctx.fillRect(0, 0, W(), H());
      framePanel(ctx, panelRect('pause'));
      var r = panelRect('pause');
      ctx.fillStyle = P.ui.text;
      ctx.font = '24px "Inter",system-ui,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Пауза', r.x + r.w / 2, r.y + 42);
      button(ctx, resumeRect(), 'Продолжить', inRect(mouse.x, mouse.y, resumeRect()));
      button(ctx, menuRect(), 'Новый забег', inRect(mouse.x, mouse.y, menuRect()));
      if (run.state === 'hub') button(ctx, saveExitRect(), 'Сохранить и выйти', inRect(mouse.x, mouse.y, saveExitRect()));
    }

    function fmtTime(sec) {
      var s = Math.max(0, Math.floor(sec || 0));
      var mm = Math.floor(s / 60), ss = s % 60;
      return mm + ':' + (ss < 10 ? '0' : '') + ss;
    }

    // Стартовый экран (M2-02): выбор класса и «Начать забег» без сейва; с сейвом — сводка,
    // «Продолжить забег» / «Новая игра» + выбор класса для нового забега.
    function drawTitle(ctx) {
      ctx.fillStyle = 'rgba(11,10,8,0.78)';
      ctx.fillRect(0, 0, W(), H());
      var r = titleRect();
      framePanel(ctx, r);
      var cx = r.x + r.w / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ui.text;
      ctx.font = '30px "PT Serif","Times New Roman",serif';
      ctx.fillText('MAGIC — Осколки Разлома', cx, r.y + 50);

      var info = ui.titleInfo || null;
      var infoClass = info ? Magic.Classes.get(info.classId) : null;
      ctx.font = '12px "Inter","IBM Plex Sans",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      if (info) {
        ctx.fillText('СОХРАНЁННЫЙ ЗАБЕГ' + (infoClass ? ' · ' + infoClass.name + ' · ур. ' + info.level : ''), cx, r.y + 76);
        ctx.font = '15px "Inter","IBM Plex Sans",system-ui,sans-serif';
        ctx.fillStyle = P.ui.text;
        var progTxt = info.infinite ? ('Бесконечный режим · запечатано ' + (info.sealed || 0))
          : ('запечатано ' + (info.sealed || 0) + '/' + ui.totalPortals);
        ctx.fillText('Время: ' + fmtTime(info.time) + ' · ' + progTxt, cx, r.y + 108);
        var stateText;
        if (info.state === 'dead') stateText = 'Герой погиб на портале №' + info.portal + ' · продолжить с портала №1';
        else if (info.state === 'victory') stateText = 'Разлом запечатан · забег завершён';
        else stateText = 'Продолжение начнётся с портала №1';
        ctx.fillStyle = P.ui.text;
        ctx.font = '14px "Inter","IBM Plex Sans",system-ui,sans-serif';
        ctx.fillText(stateText, cx, r.y + 132);
        var best = info.records && info.records.best;
        ctx.fillStyle = P.ui.textDim;
        ctx.font = '13px "Inter","IBM Plex Sans",system-ui,sans-serif';
        ctx.fillText(best ? ('Лучший забег: ' + best.portals + ' порт. за ' + fmtTime(best.timeSec)) : 'Лучший забег: пока нет', cx, r.y + 156);
      } else {
        ctx.fillText('ВЫБОР КЛАССА', cx, r.y + 78);
        var sc = Magic.Classes.get(ui.selectedClass) || Magic.Classes.get('warrior');
        ctx.font = '14px "PT Serif","Times New Roman",serif';
        ctx.fillStyle = P.ui.text;
        ctx.fillText(sc.name + ' · ' + sc.role, cx, r.y + 112);
        ctx.font = '12px "Inter","IBM Plex Sans",system-ui,sans-serif';
        ctx.fillStyle = P.ui.textDim;
        ctx.fillText(sc.desc[0], cx, r.y + 136);
        ctx.fillText(sc.desc[1], cx, r.y + 154);
      }

      // M2-02: ряд выбора класса. Выбранная карточка — рамка/фон цветом класса из палитры.
      var names = { warrior: 'Воин', mage: 'Маг стихий', summoner: 'Призыватель' };
      for (var ci = 0; ci < Magic.Classes.CLASS_IDS.length; ci++) {
        var cid = Magic.Classes.CLASS_IDS[ci];
        var cr = titleClassRect(ci);
        var selected = (ui.selectedClass === cid);
        var accent = P[Magic.Classes.get(cid).accent] || P.amber;
        ctx.fillStyle = selected ? (accent.deep || accent.base || P.umbra.wallTop) : P.umbra.wallTop;
        ctx.fillRect(cr.x, cr.y, cr.w, cr.h);
        ctx.strokeStyle = selected ? (accent.light || accent.base || accent.flame || P.ui.text) : P.ui.frame;
        ctx.lineWidth = selected ? 2 : 1;
        ctx.strokeRect(cr.x, cr.y, cr.w, cr.h);
        ctx.fillStyle = P.ui.text;
        ctx.font = '13px "PT Serif","Times New Roman",serif';
        ctx.fillText(names[cid], cr.x + cr.w / 2, cr.y + cr.h / 2 + 5);
      }
      ctx.lineWidth = 1;

      // M3-02: выбор сложности — три пресета; выбранный подсвечен янтарной рамкой
      var diffIds = Magic.Run.DIFFICULTY_IDS;
      var dRow = titleDifficultyRect(0);
      ctx.textAlign = 'right';
      ctx.font = '11px "Inter","IBM Plex Sans",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      ctx.fillText('Сложность:', dRow.x - 10, dRow.y + 15);
      for (var di = 0; di < diffIds.length; di++) {
        var did = diffIds[di], dr = titleDifficultyRect(di);
        var dsel = ((ui.selectedDifficulty || 'normal') === did);
        ctx.fillStyle = dsel ? P.umbra.wallEdge : P.umbra.wallTop;
        ctx.fillRect(dr.x, dr.y, dr.w, dr.h);
        ctx.strokeStyle = dsel ? P.amber.flame : P.ui.frame;
        ctx.lineWidth = dsel ? 2 : 1;
        ctx.strokeRect(dr.x, dr.y, dr.w, dr.h);
        ctx.textAlign = 'center';
        ctx.font = '11px "Inter","IBM Plex Sans",system-ui,sans-serif';
        ctx.fillStyle = dsel ? P.ui.text : P.ui.textDim;
        ctx.fillText(Magic.Run.DIFFICULTIES[did].name, dr.x + dr.w / 2, dr.y + dr.h / 2 + 4);
      }
      ctx.lineWidth = 1;

      if (info) {
        button(ctx, titleContinueRect(), 'Продолжить забег', inRect(mouse.x, mouse.y, titleContinueRect()));
        button(ctx, titleNewRect(), 'Новая игра', inRect(mouse.x, mouse.y, titleNewRect()));
      } else {
        button(ctx, titleStartRect(), 'Начать забег', inRect(mouse.x, mouse.y, titleStartRect()));
      }
    }

    function drawNotice(ctx) {
      if (!ui.notice) return;
      var t = global.performance.now() / 1000;
      if (t >= ui.notice.until) { ui.notice = null; return; }
      ctx.font = '14px "Inter","IBM Plex Sans",system-ui,sans-serif';
      ctx.textAlign = 'center';
      var w = ctx.measureText(ui.notice.text).width + 32;
      var x = (W() - w) / 2, y = 18;
      ctx.fillStyle = 'rgba(20,17,13,0.92)';
      ctx.strokeStyle = P.ui.frame;
      ctx.lineWidth = 1;
      roundRect(ctx, x, y, w, 32, 4);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = P.ui.text;
      ctx.fillText(ui.notice.text, W() / 2, y + 21);
    }

    // ---- цикл ----
    var last = global.performance.now();
    function loop(now) {
      global.requestAnimationFrame(loop); // первым: разовое исключение не должно убивать цикл
      var dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      ui.dt = dt;
      ui.fps = ui.fps * 0.95 + (1 / Math.max(dt, 1e-4)) * 0.05;
      var inGame = ui.mode === 'game';
      if (inGame && !ui.paused && run.state !== 'dead' && run.state !== 'victory') run.tick(dt);
      else if (inGame && run.state === 'victory' && run.scene) run.scene.step(dt);   // живой фон хаба за экраном победы
      ui.portal = run.portal;
      ui.sealed = run.sealed;
      ui.gold = run.hero ? run.hero.gold : 0;                // M2-01: HUD золота/экипировки
      ui.equipment = run.hero ? run.hero.equipment : null;
      ui.classId = run.hero ? run.hero.classId : 'warrior';  // M2-02: класс/уровень/опыт (HUD)
      ui.level = run.hero ? run.hero.level : 1;
      ui.xp = run.hero ? run.hero.xp : 0;
      ui.selectedAbility = run.selectedAbility || 0;         // запомненная способность (ПКМ/Z) для HUD
      ui.difficulty = run.difficulty || 'normal';            // M3-02: выбранная сложность (HUD)
      ui.potions = run.hero ? (run.hero.potions || 0) : 0;   // M2-04: пояс зелий (HUD + клик = выпить)
      ui.beltMax = Magic.Economy.beltMax();
      if (run.lastLoot && run.lastLoot !== ui.lastLootShown) {
        ui.lastLootShown = run.lastLoot;
        var lt = run.lastLoot;
        note('Добыча: надето ' + lt.equipped.length + ' · продано ' + lt.salvaged.length + ' · +' + lt.gold + ' золота', 5);
      }
      ui.hint = null;
      if (inGame && !ui.paused && run.state === 'hub') {
        if (run.grave && run.atGrave()) {
          ui.hint = run.portal >= run.grave.portal
            ? 'E — забрать вещи с могилы (портал №' + run.grave.portal + ')'
            : 'Могила: вещи вернутся на портале №' + run.grave.portal;
        } else if (run.atAltar()) {
          ui.hint = 'E — купить зелье за ' + Magic.Economy.potionPrice() + ' зол. · пояс ' + (run.hero.potions || 0) + '/' + Magic.Economy.beltMax();
        } else if (run.atHubPortal()) ui.hint = 'E — войти в портал №' + run.portal;
      }
      if (inGame && !ui.paused && run.state === 'level' && run.level && run.level.state === 'playing' && run.atLevelEntry()) ui.hint = 'E — вернуться через обратный портал';
      followMousePath();
      if (run.scene) lastScene = run.scene;
      if (!lastScene) lastScene = run.hub || null;
      ui.overlay = ui.mode === 'title' ? 'title'
        : (run.state === 'dead' ? 'death' : (run.state === 'victory' ? 'victory' : (ui.paused ? 'pause' : null)));
      if (lastScene) render.drawFrame(lastScene, ui);
      // панели поверх (после HUD; трансформ уже DPR-масштабирован из drawFrame)
      var ctx = canvas.getContext('2d');
      if (ui.overlay === 'title') drawTitle(ctx);
      else if (ui.overlay === 'death') drawDeathOverlay(ctx);
      else if (ui.overlay === 'victory') drawVictoryOverlay(ctx);
      else if (ui.overlay === 'pause') drawPauseOverlay(ctx);
      drawNotice(ctx);
    }

    // Автосохранение при выходе из игры (закрытие/перезагрузка вкладки).
    // В режиме экрана продолжения не пишем: там в хранилище уже лежит актуальный сейв.
    global.addEventListener('pagehide', function () {
      if (ui.mode === 'game' && run) {
        try { Magic.Save.write(storage, run); } catch (e) { /* не мешаем выгрузке страницы */ }
      }
    });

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
        ctx.textAlign = 'center';
        ctx.fillStyle = P.ui.textDim;
        ctx.fillText('WASD — шаг · ЛКМ — идти/удар · E — портал · Space — атака · 1–3 — выбрать · ПКМ/Z — применить · Esc — пауза', W() / 2, 20);
      }
      global.requestAnimationFrame(hintLoop);
    })();

    global.requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
