/* Проверки M1-03: победа и счёт забега, рекорд лучшего забега (переживает reload/новый забег,
   обновляется при побитии), бесконечный режим (портал №6+, множитель сложности по формуле),
   цикл старт→победа→старт ×10 без накопления сущностей/событий, сохранение v3.
   Запуск: node prj/tests/victory.test.js */
'use strict';
require('../js/rng.js');
require('../js/procgen.js');
require('../js/classes.js');
require('../js/sim.js');
require('../js/loot.js');
require('../js/economy.js');
require('../js/run.js');
require('../js/save.js');
var Magic = globalThis.Magic;
var Sim = Magic.Sim, Run = Magic.Run, Save = Magic.Save;

var failures = 0, checks = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
function place(sim, x, y) {
  sim.player.x = sim.player.fromX = x;
  sim.player.y = sim.player.fromY = y;
  sim.player.moveT = 1;
}
var ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function clearAroundCore(sim) {
  for (var i = 0; i < sim.enemies.length; i++) {
    var e = sim.enemies[i];
    var d = Math.abs(e.x - sim.core.x) + Math.abs(e.y - sim.core.y);
    if (d <= 3) { e.hp = 0; e.state = 'dead'; }
  }
  for (var k = 0; k < ORTHO.length; k++) {
    var x = sim.core.x + ORTHO[k][0], y = sim.core.y + ORTHO[k][1];
    if (Magic.ProcGen.isWalkable(sim.map, x, y)) {
      var free = true;
      for (var j = 0; j < sim.enemies.length; j++) {
        var en = sim.enemies[j];
        if (en.state !== 'dead' && en.state !== 'dying' && en.x === x && en.y === y) free = false;
      }
      if (free) return { x: x, y: y, dir: [-ORTHO[k][0], -ORTHO[k][1]] };
    }
  }
  return null;
}
function killCoreViaCombat(sim) {
  var spot = clearAroundCore(sim);
  if (!spot) return false;
  place(sim, spot.x, spot.y);
  sim.player.hp = 1e9;
  var guard = 0;
  while (sim.state === 'playing' && guard++ < 3000) {
    sim.player.dir = spot.dir;
    sim.inputAttack();
    for (var i = 0; i < 33 && sim.state === 'playing'; i++) sim.step(1 / 60);
    if (sim.state === 'sealing') return true;
  }
  return sim.state === 'sealing' || sim.state === 'sealed';
}
function enterPortalViaWalk(run) {
  var hub = run.hub;
  place(hub, hub.map.goal.x, hub.map.goal.y);
  return run.enterPortal();
}
function sealCurrentPortal(run) {
  var lvl = run.level;
  if (!killCoreViaCombat(lvl)) return false;
  var guard = 0;
  while (run.state === 'level' && guard++ < 10000) run.tick(1 / 60);
  return run.state === 'hub' || run.state === 'victory';
}
// запечатать текущий уровень, подменив накопленное время забега перед завершением
function sealCurrentPortalAt(run, forcedTime) {
  var lvl = run.level;
  if (!killCoreViaCombat(lvl)) return false;
  if (typeof forcedTime === 'number') run.time = forcedTime;
  var guard = 0;
  while (run.state === 'level' && guard++ < 10000) run.tick(1 / 60);
  return run.state === 'hub' || run.state === 'victory';
}
function playToVictory(run) {
  for (var i = 0; i < 5 && run.state !== 'victory'; i++) {
    if (run.state !== 'hub') return false;
    if (!enterPortalViaWalk(run)) return false;
    if (!sealCurrentPortal(run)) return false;
  }
  return run.state === 'victory';
}
function memStorage() {
  var map = {};
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; }
  };
}
function count(run, type) {
  return run.events.filter(function (e) { return e.type === type; }).length;
}

// ============ 1. Победа: ровно один раз за забег, корректный счёт ============
(function () {
  var run = Run.create('victory-once');
  check('новый забег: №1, kills=0, infinite=false, записи пусты', run.number === 1 && run.kills === 0 && run.infinite === false &&
    run.recordBeaten === false && run.records.best === null && run.records.runs === 1,
    JSON.stringify({ n: run.number, rec: run.records }));

  var sealedCounts = [];
  for (var n = 1; n <= 5; n++) {
    check('портал №' + n + ': вход', enterPortalViaWalk(run) && run.state === 'level' && run.portal === n, 'portal=' + run.portal);
    var ok = sealCurrentPortal(run);
    sealedCounts.push(run.sealed);
    if (!ok) break;
    if (n < 5) {
      if (!(run.state === 'hub' && run.portal === n + 1 && run.sealed === n)) {
        check('после запечатывания №' + n + ': хаб, открыт №' + (n + 1), false, 'state=' + run.state + ' portal=' + run.portal);
      }
    }
  }
  check('запечатано 1→5, затем state=victory', sealedCounts.join(',') === '1,2,3,4,5' && run.state === 'victory' && run.sealed === 5,
    'state=' + run.state + ' sealed=' + run.sealed);
  check('событие victory ровно одно; portalSealed — 5', count(run, 'victory') === 1 && count(run, 'portalSealed') === 5,
    'victory=' + count(run, 'victory') + ' portalSealed=' + count(run, 'portalSealed'));
  check('победа терминальна: enterPortal=false, state=victory', run.enterPortal() === false && run.state === 'victory');

  var stats = Run.victoryStats(run);
  check('счёт победы корректен: порталы=5, время=run.time, убито=run.kills, забег №1',
    stats.portals === 5 && stats.timeSec === run.time && stats.kills === run.kills && stats.runNumber === 1,
    JSON.stringify(stats));
  check('рекорд при первой победе: best={portals:5, timeSec=round(time), kills}, recordBeaten=true',
    run.recordBeaten === true && run.records.best && run.records.best.portals === 5 &&
    run.records.best.timeSec === Math.round(run.time * 100) / 100 && run.records.best.kills === run.kills,
    JSON.stringify(run.records.best));
  check('сводка победы: recordBeaten=true, record=records.best', stats.recordBeaten === true && stats.record &&
    stats.record.portals === 5 && stats.record.timeSec === run.records.best.timeSec);

  // после победы tick не должен крутить счёт/повторять victory
  var tBefore = run.time, evBefore = run.events.length;
  for (var k = 0; k < 100; k++) run.tick(1 / 60);
  check('после победы 100 тиков: время/события не растут, victory по-прежнему одна',
    run.time === tBefore && run.events.length === evBefore && count(run, 'victory') === 1 && run.state === 'victory',
    'time=' + run.time + ' events=' + run.events.length);

  // фон экрана победы — живая сцена хаба (specs/screen-victory.md)
  check('после победы run.scene — хаб (фон экрана победы)', !!run.hub && run.scene === run.hub && run.hub.hub === true && run.hub.enemies.length === 0);
})();

// ============ 2. Счёт «убито врагов» копится за забег (уровень/обратный выход/смерть) ============
(function () {
  var run = Run.create('kills-acc');
  enterPortalViaWalk(run);
  var base0 = run.level.stats.kills;
  run.level.stats.kills = 7;                // детерминированно подставляем счётчик уровня
  run.exitReverse();                        // обратный выход: +7
  check('обратный выход: убийства уровня прибавлены к счёту забега (7)', run.kills === 7, 'kills=' + run.kills);

  enterPortalViaWalk(run);
  run.level.stats.kills = 4;
  run.level.killPlayer();
  var g = 0;
  while (run.state === 'level' && g++ < 600) run.tick(1 / 60);
  check('гибель: убийства фатального уровня прибавлены (7+4=11), state=dead', run.state === 'dead' && run.kills === 11, 'kills=' + run.kills);

  run.revive();
  check('revive: счёт убийств за забег сохранён (11), прогресс порталов сброшен', run.kills === 11 && run.portal === 1 && run.sealed === 0);

  // запечатывание: убийства уровня прибавляются ровно один раз
  enterPortalViaWalk(run);
  var ok = killCoreViaCombat(run.level);
  var inLevel = run.level.stats.kills;
  run.level.stats.kills = inLevel + 3;
  g = 0; while (run.state === 'level' && g++ < 10000) run.tick(1 / 60);
  check('запечатывание: убийства уровня (вкл. +3) прибавлены один раз (11+inLevel+3)',
    ok && run.state === 'hub' && run.kills === 11 + inLevel + 3, 'kills=' + run.kills + ' inLevel=' + inLevel);
  var afterSeal = run.kills;
  for (var i = 0; i < 120; i++) run.tick(1 / 60);
  check('после запечатывания счёт убийств в хабе не растёт', run.kills === afterSeal);
  void base0;
})();

// ============ 3. Рекорд: переживает новый забег, побитый обновляется ============
(function () {
  var r1 = Run.create('records-a');
  check('победа №1 достигнута', playToVictory(r1), 'state=' + r1.state);
  var best1 = JSON.parse(JSON.stringify(r1.records.best));
  check('рекорд №1: 5 порталов, время, убийства', best1.portals === 5 && best1.timeSec > 0 && best1.kills === r1.kills, JSON.stringify(best1));

  // новый забег с тем же прогрессом рекордов (как startRun в game.js)
  var r2 = Run.create('records-b', { records: r1.records });
  check('новый забег №2: рекорд пережил старт нового забега', r2.number === 2 && r2.records.runs === 2 &&
    r2.records.best.portals === 5 && r2.records.best.timeSec === best1.timeSec && r2.records.best.kills === best1.kills,
    JSON.stringify({ n: r2.number, runs: r2.records.runs, best: r2.records.best }));
  check('клонирование: r1.records не мутирован новым забегом', r1.records.runs === 1 && r1.records.best.timeSec === best1.timeSec);

  // r2: до 5-го портала — рекорд не побит; на победе медленнее → рекорд остаётся прежним
  var r2ok = true;
  for (var n = 0; n < 4 && r2ok; n++) {
    enterPortalViaWalk(r2); sealCurrentPortal(r2);
    if (!(r2.records.best.portals === 5 && r2.records.best.timeSec === best1.timeSec)) r2ok = false;
  }
  check('r2: на порталах 1–4 рекорд (5 порт.) не перебит', r2ok && r2.recordBeaten === false && r2.state === 'hub' && r2.portal === 5);
  enterPortalViaWalk(r2);
  sealCurrentPortalAt(r2, best1.timeSec + 100);       // медленная победа
  check('r2 медленнее: победа достигнута, но рекорд не обновлён', r2.state === 'victory' && r2.recordBeaten === false &&
    r2.records.best.timeSec === best1.timeSec && r2.records.best.portals === 5,
    'r2.time=' + r2.time + ' best=' + JSON.stringify(r2.records.best));

  // r3: быстрее рекорда → рекорд обновляется, пометка «побит»
  var r3 = Run.create('records-c', { records: r2.records });
  check('забег №3: счётчик забегов = 3, рекорд пока прежний', r3.number === 3 && r3.records.runs === 3 && r3.records.best.timeSec === best1.timeSec);
  for (var m = 0; m < 4; m++) { enterPortalViaWalk(r3); sealCurrentPortal(r3); }
  check('r3: после 4 порталов рекорд прежний (5 порт.)', r3.state === 'hub' && r3.portal === 5 && r3.records.best.timeSec === best1.timeSec && r3.recordBeaten === false);
  enterPortalViaWalk(r3);
  sealCurrentPortalAt(r3, 0);                          // быстрая победа: время ≈2.2 с < best1 (≥ 5×2.2 с)
  check('r3 быстрее: рекорд обновлён (5 порт., время r3, убийства r3)', r3.state === 'victory' && r3.recordBeaten === true &&
    r3.records.best.portals === 5 && r3.records.best.timeSec === Math.round(r3.time * 100) / 100 &&
    r3.records.best.kills === r3.kills && r3.records.best.timeSec < best1.timeSec,
    'best=' + JSON.stringify(r3.records.best) + ' r3.time=' + r3.time + ' old=' + best1.timeSec);
  check('сводка победы r3: золотая пометка (recordBeaten=true), record = новый рекорд',
    Run.victoryStats(r3).recordBeaten === true && Run.victoryStats(r3).record.timeSec === r3.records.best.timeSec);
})();

// ============ 4. Бесконечный режим: портал №6+, сложность по формуле, победы больше нет ============
(function () {
  var run = Run.create('endless');
  playToVictory(run);
  check('до включения бесконечного режима — обычная победа', run.state === 'victory' && run.sealed === 5 && run.portal === 5 && count(run, 'victory') === 1);
  check('startInfinite в не-победном состоянии запрещён', (function () { var h = Run.create('no-inf'); return h.startInfinite() === false && h.infinite === false; })());

  var started = run.startInfinite();
  check('«Бесконечный режим» с экрана победы → hub, портал №6, тот же забег (sealed=5)',
    started === true && run.state === 'hub' && run.infinite === true && run.portal === 6 && run.sealed === 5,
    JSON.stringify({ state: run.state, portal: run.portal, sealed: run.sealed, infinite: run.infinite }));
  check('событие infiniteStarted одно; victory осталась одна', count(run, 'infiniteStarted') === 1 && count(run, 'victory') === 1);

  check('формула сложности N=6: паков 2+6=8, HP-множитель 1+0.15·5=1.75',
    Run.difficulty(6).enemyPacks === 8 && Math.abs(Run.difficulty(6).enemyHpMul - 1.75) < 1e-12,
    JSON.stringify(Run.difficulty(6)));

  check('вход в портал №6 после победы', enterPortalViaWalk(run) && run.state === 'level' && run.portal === 6);
  check('портал №6: 8 паков, enemyHpMul=1.75, HP ратника round(45·1.75)=79',
    run.level.map.params.enemyPacks === 8 && Math.abs(run.level.enemyHpMul - 1.75) < 1e-12 && run.level.enemies[0].hp === 79,
    'packs=' + run.level.map.params.enemyPacks + ' mul=' + run.level.enemyHpMul + ' hp=' + run.level.enemies[0].hp);
  check('портал №6: страж масштабирован round(160·1.75)=280',
    (function () { var g = run.level.enemies.filter(function (e) { return e.kind === 'guardian'; })[0]; return !!g && g.hp === 280; })());
  check('сид уровня №6 — по формуле забег:p6:v0', run.visits[6] === 1 && Run.levelSeed(run.seed, 6, 0) === run.seed + ':p6:v0');

  sealCurrentPortal(run);
  check('после запечатывания №6: снова hub, портал №7, state≠victory (победа не повторяется)',
    run.state === 'hub' && run.portal === 7 && run.sealed === 6 && count(run, 'victory') === 1 && run.infinite === true,
    'state=' + run.state + ' portal=' + run.portal + ' sealed=' + run.sealed);
  check('рекорд обновлён бесконечным забегом: 6 порталов (больше 5)', run.records.best.portals === 6 && run.records.best.timeSec === Math.round(run.time * 100) / 100);

  check('формула сложности N=7: паков 9, HP-множитель 1.9', Run.difficulty(7).enemyPacks === 9 && Math.abs(Run.difficulty(7).enemyHpMul - 1.9) < 1e-12);
  check('вход в портал №7', enterPortalViaWalk(run) && run.portal === 7);
  check('портал №7: 9 паков, mul=1.9, HP ратника round(45·1.9)=86',
    run.level.map.params.enemyPacks === 9 && Math.abs(run.level.enemyHpMul - 1.9) < 1e-12 && run.level.enemies[0].hp === 86,
    'packs=' + run.level.map.params.enemyPacks + ' mul=' + run.level.enemyHpMul + ' hp=' + run.level.enemies[0].hp);
  sealCurrentPortal(run);
  check('после №7: hub, портал №8, sealed=7, victory-событий всё ещё 1',
    run.state === 'hub' && run.portal === 8 && run.sealed === 7 && count(run, 'victory') === 1);

  // далее до портала №11 — победы не наступает, номера растут
  var ok = true;
  for (var p = 8; p <= 10; p++) {
    if (!(enterPortalViaWalk(run) && run.portal === p)) { ok = false; break; }
    if (!sealCurrentPortal(run)) { ok = false; break; }
    if (!(run.state === 'hub' && run.portal === p + 1 && run.sealed === p && count(run, 'victory') === 1)) { ok = false; break; }
  }
  check('бесконечный режим: порталы 8→11, sealed=10, состояние hub, победа не повторяется', ok && run.portal === 11 && run.sealed === 10 && run.state === 'hub' && count(run, 'victory') === 1,
    'portal=' + run.portal + ' sealed=' + run.sealed + ' state=' + run.state);
  check('рекорд после бесконечного забега: 10 порталов', run.records.best.portals === 10);
})();

// ============ 5. Цикл старт→победа→старт ×10: нет накопления сущностей/событий ============
(function () {
  var records = null, numbers = [], victoryCounts = [], eventsLens = [], enemyCounts = [];
  var allOk = true, firstRecordsRef = null;
  for (var i = 0; i < 10; i++) {
    var run = Run.create('cycle-seed', { records: records });
    numbers.push(run.number);
    if (!(run.state === 'hub' && run.portal === 1 && run.sealed === 0 && run.events.length === 0 && run.kills === 0 &&
          run.hub.enemies.length === 0 && run.hub === run.scene)) { allOk = false; }
    if (!playToVictory(run) || run.state !== 'victory') { allOk = false; break; }
    enemyCounts.push(run.hub.enemies.length + ':' + run.events.length);
    victoryCounts.push(count(run, 'victory'));
    eventsLens.push(run.events.length);
    if (count(run, 'portalSealed') !== 5) allOk = false;
    if (run.records.runs !== i + 1) allOk = false;
    if (i === 0) firstRecordsRef = run.records;
    // «возврат из победы»: чётные циклы — через бесконечный режим в хаб, нечётные — сразу новый забег
    if (i % 2 === 0) {
      if (!run.startInfinite() || run.state !== 'hub' || run.portal !== 6 || run.hub.enemies.length !== 0) allOk = false;
    }
    records = run.records;
  }
  check('×10: все 10 забегов дошли до победы, номера 1..10, счётчик runs=10',
    allOk && numbers.join(',') === '1,2,3,4,5,6,7,8,9,10' && records.runs === 10, numbers.join(','));
  check('×10: victory-событие ровно одно в каждом забеге', victoryCounts.length === 10 && victoryCounts.every(function (c) { return c === 1; }), victoryCounts.join(','));
  check('×10: длина журнала событий забега одинакова (нет накопления между забегами)',
    eventsLens.length === 10 && eventsLens.every(function (v) { return v === eventsLens[0]; }), eventsLens.join(','));
  check('×10: сущности хаба не накапливаются (врагов хаба 0, событий одинаково)', enemyCounts.every(function (v) { return v === enemyCounts[0]; }), enemyCounts.join(' '));
  check('×10: первый run.records не мутирован последующими забегами (runs=1), рекорд один объект',
    firstRecordsRef.runs === 1 && records.best && !Array.isArray(records.best) && records.best.portals >= 5,
    JSON.stringify({ first: firstRecordsRef.runs, runs: records.runs, best: records.best }));
})();

// ============ 6. Сохранение v3: счёт/рекорды/флаг бесконечного режима переживают reload ============
(function () {
  var storage = memStorage();
  var run = Run.create('save-v3');
  Save.attach(run, storage);
  playToVictory(run);
  var loaded = Save.load(storage);
  check('после победы автосейв v4: state=victory, recordBeaten, number, kills, records.best',
    loaded.status === 'ok' && loaded.save.schema === 7 && loaded.save.run.state === 'victory' &&
    loaded.save.run.recordBeaten === true && loaded.save.run.number === 1 && loaded.save.run.kills === run.kills &&
    loaded.save.records.best.portals === 5 && loaded.save.records.best.timeSec === run.records.best.timeSec &&
    loaded.save.records.runs === 1,
    'schema=' + loaded.save.schema + ' best=' + JSON.stringify(loaded.save.records.best));
  var restored = Save.restore(loaded.save);
  Save.attach(restored, storage);   // как game.js после restore: снова подключаем автосохранение
  check('restore victory v3: state=victory, recordBeaten, records.best, номер забега; фон — хаб',
    restored.state === 'victory' && restored.recordBeaten === true && restored.number === 1 &&
    restored.records.best.portals === 5 && restored.records.best.timeSec === run.records.best.timeSec &&
    restored.scene === restored.hub && !Array.isArray(restored.records.best));
  var next = Run.create('after-reload', { records: restored.records });
  check('после reload новый забег №2 видит рекорд (5 порт.)', next.number === 2 && next.records.runs === 2 && next.records.best.portals === 5);

  // победа → «Бесконечный режим» → запечатан №6 → автосейв → reload: флаг/счёт/рекорд сохраняются
  restored.startInfinite();
  enterPortalViaWalk(restored);
  sealCurrentPortal(restored);
  var l2 = Save.load(storage);
  check('автосейв после №6 в бесконечном режиме: infinite=true, portal=7, sealed=6, best.portals=6',
    l2.status === 'ok' && l2.save.run.infinite === true && l2.save.run.portal === 7 && l2.save.run.sealed === 6 &&
    l2.save.records.best.portals === 6, JSON.stringify(l2.save && l2.save.run));
  var r2 = Save.restore(l2.save);
  check('restore бесконечного: GDD-продолжение с портала №1 (portal=1, sealed=0), infinite сохраняется, рекорд 6 порт.',
    r2.state === 'hub' && r2.portal === 1 && r2.sealed === 0 && r2.visits && Object.keys(r2.visits).length === 0 &&
    r2.infinite === true && r2.records.best.portals === 6 && r2.number === 1,
    JSON.stringify({ state: r2.state, portal: r2.portal, sealed: r2.sealed, infinite: r2.infinite }));
})();

// ============ 7. Запечатывание: движение разрешено, новые атаки и обратный портал — нет ============
(function () {
  var run = Run.create('sealing-move');
  enterPortalViaWalk(run);
  var lvl = run.level;
  var ok = killCoreViaCombat(lvl);
  check('Ядро уничтожено боевым путём → state=sealing', ok && lvl.state === 'sealing', 'state=' + lvl.state);
  var guard = 0;
  while (lvl.state === 'sealing' && lvl.player.state === 'attack' && guard++ < 200) run.tick(1 / 60);
  lvl.inputAttack();
  check('в sealing новая атака запрещена (inputAttack — no-op)', lvl.player.state !== 'attack' && lvl.state === 'sealing',
    'player.state=' + lvl.player.state + ' lvl.state=' + lvl.state);

  var p = lvl.player, spot = null;
  for (var k = 0; k < ORTHO.length; k++) {
    var x = p.x + ORTHO[k][0], y = p.y + ORTHO[k][1];
    if (Magic.ProcGen.isWalkable(lvl.map, x, y) && lvl.tileFree(x, y)) { spot = { x: x, y: y, dx: ORTHO[k][0], dy: ORTHO[k][1] }; break; }
  }
  check('в sealing обратный портал закрыт (exitReverse=false), state остаётся level', run.exitReverse() === false && run.state === 'level');
  if (spot) {
    var from = { x: p.x, y: p.y };
    lvl.inputMove(spot.dx, spot.dy);
    for (var i = 0; i < 34 && lvl.state === 'sealing'; i++) run.tick(1 / 60);
    check('в sealing герой делает шаг: движение не блокируется эффектом', p.x === spot.x && p.y === spot.y && lvl.state === 'sealing',
      'from=' + from.x + ',' + from.y + ' to=' + p.x + ',' + p.y + ' lvl.state=' + lvl.state);
  } else {
    check('в sealing герой делает шаг: движение не блокируется эффектом', false, 'нет свободной соседней клетки');
  }
  guard = 0;
  while (run.state === 'level' && guard++ < 10000) run.tick(1 / 60);
  check('после запечатывания: hub, открыт портал №2 (sealed=1)', run.state === 'hub' && run.portal === 2 && run.sealed === 1,
    'state=' + run.state + ' portal=' + run.portal + ' sealed=' + run.sealed);
})();

console.log(failures === 0 ? '\nALL VICTORY CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
