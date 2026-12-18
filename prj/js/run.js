/* MAGIC M1-01 — поток состояний забега: хаб ↔ уровень ↔ запечатывание ↔ смерть ↔ победа
   (docs/05-architecture.md). Состояние забега несётся в объекте run — глобального
   mutable-состояния нет; сид уровня детерминирован парой (забег, номер портала, номер входа). */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var RUN = {
    version: 1,            // версия структуры состояния забега (для сохранений M1-02)
    totalPortals: 5,       // docs/01-gdd.md: победа — 5 запечатанных за забег
    healFraction: 0.35     // частичное лечение при возврате в хаб — черновик (decision-log)
  };

  function levelSeed(runSeed, portal, visit) {
    return String(runSeed) + ':p' + portal + ':v' + visit;
  }

  function create(runSeed, opts) {
    opts = opts || {};
    var maxHp = Magic.Sim.BALANCE.player.hp;
    var startHp = (typeof opts.hp === 'number') ? opts.hp : maxHp;
    var records = opts.records ? JSON.parse(JSON.stringify(opts.records)) : { best: null };
    var run = {
      version: RUN.version,
      seed: String(runSeed),
      state: 'hub',        // hub | level | dead | victory
      portal: 1,           // номер текущего портала (забег начинается с №1)
      sealed: 0,           // счётчик запечатанных порталов
      visits: {},          // число входов в портал N — соль сида уровня
      playerHp: startHp,
      records: records,    // прогресс рекордов (переносится между забегами, M1-02/03)
      events: [],
      time: 0,
      scene: null,         // активная сцена (хаб или уровень) — объект совместимый с sim
      hub: null,
      level: null,
      config: RUN,
      onSave: null         // хук автосохранения (Magic.Save.attach); без него забег живёт в памяти
    };

    run.log = function (type, data) {
      var e = { t: run.time, type: type };
      if (data) for (var k in data) e[k] = data[k];
      run.events.push(e);
      return e;
    };

    // Автосохранение в контрольных точках (M1-02). Ошибка хука не должна ломать забег.
    function notifySave() {
      if (typeof run.onSave === 'function') {
        try { run.onSave(run); } catch (ex) { /* сохранение — best effort; игра продолжает работать */ }
      }
    }

    function buildHub() {
      var map = Magic.ProcGen.generateHub(run.seed + ':hub');
      return Magic.Sim.createRun(map.seed, { map: map, noCore: true, hub: true, hp: run.playerHp });
    }

    run.hub = buildHub();
    run.scene = run.hub;

    run.atHubPortal = function () {
      var p = run.hub.player, g = run.hub.map.goal;
      return p.x === g.x && p.y === g.y;
    };
    run.atLevelEntry = function () {
      if (!run.level) return false;
      var p = run.level.player, e = run.level.map.entry;
      return p.x === e.x && p.y === e.y;
    };

    run.enterPortal = function () {
      if (run.state !== 'hub') return false;
      var v = run.visits[run.portal] || 0;
      run.visits[run.portal] = v + 1;
      var seed = levelSeed(run.seed, run.portal, v);
      // docs/03-procgen.md: плотность и сила стай растут с номером портала (черновые числа — decision-log)
      var n = run.portal;
      run.level = Magic.Sim.createRun(seed, {
        hp: run.playerHp,
        procgenOpts: { enemyPacks: 2 + n },
        enemyHpMul: 1 + 0.15 * (n - 1)
      });
      run.state = 'level';
      run.scene = run.level;
      run.log('portalEntered', { portal: run.portal, visit: v, seed: seed });
      return true;
    };

    function heal() {
      var before = run.playerHp;
      run.playerHp = Math.min(maxHp, run.playerHp + Math.round(maxHp * RUN.healFraction));
      run.log('hubHeal', { from: before, to: run.playerHp });
    }

    run.exitReverse = function () {
      if (run.state !== 'level' || !run.level) return false;
      run.playerHp = Math.max(0, run.level.player.hp);
      run.log('reverseExit', { portal: run.portal });
      heal();
      run.level = null;
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      return true;
    };

    function finishSeal() {
      run.playerHp = Math.max(0, run.level.player.hp);
      run.sealed++;
      run.log('portalSealed', { portal: run.portal, sealed: run.sealed });
      heal();
      run.level = null;
      if (run.sealed >= RUN.totalPortals) {
        run.state = 'victory';
        run.scene = null;
        run.log('victory', { sealed: run.sealed });
        notifySave();       // автосохранение: портал запечатан (победа)
        return;
      }
      run.portal++;        // открывается портал №N+1
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      notifySave();         // автосохранение: портал запечатан
    }

    run.tick = function (dt) {
      run.time += dt;
      if (!run.scene) return;
      run.scene.step(dt);
      if (run.state === 'level' && run.level) {
        if (run.level.state === 'sealed') finishSeal();
        else if (run.level.state === 'dead') {
          // правила смерти GDD: возврат к порталу №1, прогресс порталов сброшен
          run.state = 'dead';
          run.log('runDied', { portal: run.portal });
          notifySave();     // автосохранение: гибель (факт смерти не откатывается после перезагрузки)
        }
      }
    };

    run.revive = function () {
      if (run.state !== 'dead') return false;
      run.portal = 1;
      run.sealed = 0;
      run.visits = {};
      run.playerHp = maxHp;
      run.level = null;
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      run.log('runRevived', { portal: 1 });
      return true;
    };

    return run;
  }

  Magic.Run = { create: create, levelSeed: levelSeed, CONFIG: RUN };
})(typeof globalThis !== 'undefined' ? globalThis : this);
