/* Проверки M1-01: state-machine забега (полный путь 1→5), смерть на портале №3,
   обратный портал + перегенерация с детерминизмом, Ядро/волна/страж на сидах.
   Запуск: node prj/tests/run.test.js */
'use strict';
require('../js/rng.js');
require('../js/procgen.js');
require('../js/classes.js');
require('../js/sim.js');
require('../js/loot.js');
require('../js/economy.js');
require('../js/run.js');
var Magic = globalThis.Magic;
var Sim = Magic.Sim, Run = Magic.Run;

var failures = 0;
function check(name, cond, detail) {
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
function stepRun(run, seconds) {
  var dt = 1 / 60;
  for (var i = 0; i < Math.round(seconds / dt) && run.state === 'level' && run.scene && run.scene.state === 'playing'; i++) run.tick(dt);
}
function place(sim, x, y) {
  sim.player.x = sim.player.fromX = x;
  sim.player.y = sim.player.fromY = y;
  sim.player.moveT = 1;
}
var ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// «читерское» зачистение уровня (тестовый хелпер): убрать врагов у Ядра и встать рядом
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
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (e.state !== 'dead' && e.state !== 'dying' && e.x === x && e.y === y) free = false;
      }
      if (free) return { x: x, y: y, dir: [-ORTHO[k][0], -ORTHO[k][1]] };
    }
  }
  return null;
}
// убить Ядро дуговыми атаками (боевой путь, не прямой setting hp)
function killCoreViaCombat(sim) {
  var spot = clearAroundCore(sim);
  if (!spot) return false;
  place(sim, spot.x, spot.y);
  sim.player.hp = 1e9; // чтобы смерть от свиты не мешала приёму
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
  // телепорт хаба-сцены на клетку портала — вход по правилам (E эмулируется вызовом enterPortal)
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

// ---------- 1. Полный путь: 5 порталов → состояние победы ----------
(function () {
  var run = Run.create('full-path-1');
  var ok = true, notes = [];
  for (var n = 1; n <= 5 && ok; n++) {
    if (run.state !== 'hub' || run.portal !== n) { ok = false; notes.push('before enter: state=' + run.state + ' portal=' + run.portal); break; }
    if (!enterPortalViaWalk(run)) { ok = false; notes.push('enter ' + n + ' failed'); break; }
    if (run.state !== 'level' || run.portal !== n) { ok = false; notes.push('after enter: state=' + run.state); break; }
    if (!sealCurrentPortal(run)) { ok = false; notes.push('seal ' + n + ' failed (state=' + run.state + ')'); break; }
    notes.push('p' + n + ':ok');
  }
  var victory = run.state === 'victory';
  var sealedCount = run.events.filter(function (e) { return e.type === 'portalSealed'; }).length;
  var victoryEvt = run.events.some(function (e) { return e.type === 'victory'; });
  check('забег 1→5 порталов: хаб→портал→Ядро→запечатывание→хаб', ok, notes.join(' '));
  check('флаг победы на 5-м запечатанном (состояние victory)', victory, 'state=' + run.state);
  check('событие victory в логе забега', victoryEvt && sealedCount === 5, 'sealed=' + sealedCount);
})();

// ---------- 2. Смерть на портале №3 → возврат к порталу №1 ----------
(function () {
  var run = Run.create('death-3');
  enterPortalViaWalk(run); sealCurrentPortal(run);
  enterPortalViaWalk(run); sealCurrentPortal(run);
  var portalBefore = run.portal, sealedBefore = run.sealed;
  enterPortalViaWalk(run);
  run.level.killPlayer();
  var guard = 0;
  while (run.state === 'level' && guard++ < 600) run.tick(1 / 60);
  check('гибель на портале №3 → состояние забега dead', run.state === 'dead' && portalBefore === 3 && sealedBefore === 2,
    'state=' + run.state + ' portal=' + portalBefore + ' sealed=' + sealedBefore);
  var ok = run.revive();
  var notVictory = run.state !== 'victory';
  check('воскрешение: забег живой, не «победа»', ok && notVictory, 'state=' + run.state);
  check('смерть: счётчик запечатанных сброшен, портал №1', run.portal === 1 && run.sealed === 0 && run.playerHp === Sim.BALANCE.player.hp,
    'portal=' + run.portal + ' sealed=' + run.sealed + ' hp=' + run.playerHp);
  // забег продолжается: вход в №1 возможен
  check('после смерти доступен вход в портал №1 (тот же забег)', enterPortalViaWalk(run) && run.portal === 1 && run.state === 'level');
})();

// ---------- 3. Обратный портал: номер сохранён, повторный вход → перегенерация ----------
(function () {
  function sequence() {
    var run = Run.create('reverse-77');
    enterPortalViaWalk(run);
    var sigA = Magic.ProcGen.layoutSignature(run.level.map);
    // выйти через обратный портал: герой на клетку входа + exitReverse
    place(run.level, run.level.map.entry.x, run.level.map.entry.y);
    var okExit = run.exitReverse();
    var stateAfterExit = run.state;
    var sigB = null;
    if (run.state === 'hub') { enterPortalViaWalk(run); sigB = Magic.ProcGen.layoutSignature(run.level.map); }
    return { run: run, sigA: sigA, sigB: sigB, okExit: okExit, stateAfterExit: stateAfterExit };
  }
  var a = sequence();
  check('выход через обратный портал без запечатывания', a.okExit && a.stateAfterExit === 'hub');
  check('номер портала сохранён после обратного выхода', a.run.portal === 1 && a.run.sealed === 0,
    'portal=' + a.run.portal + ' sealed=' + a.run.sealed);
  var sigA12 = a.sigA.split('').reduce(function (h, c) { return (h * 31 + c.charCodeAt(0)) | 0; }, 7);
  var different = a.sigA !== a.sigB;
  check('повторный вход → другая планировка (перегенерация)', different);
  var b = sequence();
  check('перегенерация детерминирована для последовательности входов (забег, номер)',
    b.sigA === a.sigA && b.sigB === a.sigB, 'sig1=' + sigA12);
  // детерминизм пары (забег, номер): один и тот же забег/номер/попытка → один сид
  check('сид уровня = f(забег, номер, попытка)',
    Run.levelSeed('X', 2, 0) === Run.levelSeed('X', 2, 0) && Run.levelSeed('X', 2, 0) !== Run.levelSeed('X', 2, 1));
})();

// ---------- 4. Ядро с волной + страж + свита у Ядра (≥3 сидов) ----------
(function () {
  var seeds = ['alpha-2026', 'magic-m0', '12345', 'ratnik', 'full-path-1:p1:v0'];
  var allOk = true, waveOk = true;
  for (var s = 0; s < seeds.length; s++) {
    var sim = Sim.createRun(seeds[s]);
    var g = sim.map.goal;
    var coreAtGoal = sim.core && sim.core.x === g.x && sim.core.y === g.y;
    var guard = null, escort = 0;
    for (var i = 0; i < sim.enemies.length; i++) {
      var e = sim.enemies[i];
      if (e.kind === 'guardian') guard = e;
      if (Math.abs(e.x - g.x) + Math.abs(e.y - g.y) <= 3) escort++;
    }
    var nearGoal = guard && Math.abs(guard.x - g.x) + Math.abs(guard.y - g.y) <= 3;
    if (!(coreAtGoal && guard && nearGoal && escort >= 2)) allOk = false;

    // телеграфируемая волна: герой рядом с Ядром → coreWindup ДО coreWave, пауза ≥0.5 с
    place(sim, sim.core.x + 2, sim.core.y);
    sim.player.hp = 1e9;
    var guardN = 0;
    while (guardN++ < 600 && !sim.events.some(function (ev) { return ev.type === 'coreWave'; })) sim.step(1 / 60);
    var wu = sim.events.find(function (ev) { return ev.type === 'coreWindup'; });
    var wv = sim.events.find(function (ev) { return ev.type === 'coreWave'; });
    if (!(wu && wv && wv.t - wu.t >= 0.5)) waveOk = false;
    // волна наносит урон стоящему в радиусе
    var hurt = sim.player.hp < 1e9;
    if (!hurt) waveOk = false;
  }
  check('Ядро на цели + Каменный страж + свита у Ядра на всех сидах (5)', allOk);
  check('Ядро бьёт телеграфируемой волной (пауза ≥0.5 с, урон в радиусе)', waveOk);
  check('М0-совместимость: enemies[0] — обычный ратник (индекс не сдвинут)',
    Sim.createRun('alpha-2026').enemies[0].kind === 'ratnik');
})();

// ---------- 5. Междумирье: хаб существует, лечение при возврате ----------
(function () {
  var run = Run.create('hub-check');
  var hub = run.hub;
  check('хаб: сцена Междумирья с порталом (goal), без врагов и Ядра',
    hub.hub === true && hub.map.goal && hub.enemies.length === 0 && hub.core === null);
  enterPortalViaWalk(run);
  run.level.player.hp = 40;
  run.exitReverse();
  var healed = run.playerHp === Math.min(Sim.BALANCE.player.hp, 40 + Math.round(Sim.BALANCE.player.hp * Run.CONFIG.healFraction));
  check('частичное лечение при возврате (0.35 max — черновик)', healed, 'hp=' + run.playerHp);
})();

// ---------- 6. Запечатывание: портал закрыт, возврат, открывается №N+1 ----------
(function () {
  var run = Run.create('sealing-2');
  enterPortalViaWalk(run);
  var lvl = run.level;
  var before = run.portal;
  killCoreViaCombat(lvl);
  var guard = 0;
  while (lvl.state !== 'sealed' && run.state === 'level' && guard++ < 10000) run.tick(1 / 60);
  var sawDestroyed = lvl.events.some(function (e) { return e.type === 'coreDestroyed'; });
  check('уничтожение Ядра → состояние «запечатывание» с визуальным событием', sawDestroyed && lvl.state === 'sealed');
  check('запечатывание → хаб, доступен портал №N+1', run.state === 'hub' && run.portal === before + 1 && run.sealed === 1,
    'portal=' + run.portal + ' sealed=' + run.sealed);
})();

// ---------- 7. Рост стаи с номером портала (docs/03-procgen.md: плотность и сила) ----------
(function () {
  var run = Run.create('scale-9');
  enterPortalViaWalk(run);
  var p1 = { packs: run.level.map.params.enemyPacks, mul: run.level.enemyHpMul, hp: run.level.enemies[0].hp };
  sealCurrentPortal(run);
  enterPortalViaWalk(run);
  var p2 = { packs: run.level.map.params.enemyPacks, mul: run.level.enemyHpMul };
  sealCurrentPortal(run);
  enterPortalViaWalk(run);
  var p3 = { packs: run.level.map.params.enemyPacks, mul: run.level.enemyHpMul, hp: run.level.enemies[0].hp };
  check('плотность: число паков = 2 + номер портала', p1.packs === 3 && p2.packs === 4 && p3.packs === 5,
    'p1=' + p1.packs + ' p2=' + p2.packs + ' p3=' + p3.packs);
  check('сила: множитель HP ×(1+0.15·(N−1)), ратник №3 = round(45·1.3)',
    Math.abs(p1.mul - 1) < 1e-9 && Math.abs(p2.mul - 1.15) < 1e-9 && Math.abs(p3.mul - 1.3) < 1e-9 &&
    p1.hp === 45 && p3.hp === Math.round(45 * (1 + 0.15 * 2)),
    'mul=' + p3.mul + ' hp=' + p3.hp);
  // детерминированность: тот же сид+параметры → те же паки и HP
  var a = Sim.createRun(Run.levelSeed('scale-9', 3, 2), { procgenOpts: { enemyPacks: 5 }, enemyHpMul: 1 + 0.15 * 2 });
  var b = Sim.createRun(Run.levelSeed('scale-9', 3, 2), { procgenOpts: { enemyPacks: 5 }, enemyHpMul: 1 + 0.15 * 2 });
  check('скейл детерминирован (сид+номер → одинаковые спавны и HP)',
    a.map.params.enemyPacks === b.map.params.enemyPacks && a.enemies.length === b.enemies.length &&
    a.enemies[0].hp === b.enemies[0].hp && a.enemies[0].hp === p3.hp);
})();

// ---------- 8. Факелы — внешние объекты (blocked) ----------
(function () {
  var PG = Magic.ProcGen;
  var okBlock = true, okConn = true, okDet = true, okHub = true;
  var seeds = ['alpha-2026', 'magic-m0', '12345', 'ratnik', 'torch-guard'];
  for (var s = 0; s < seeds.length; s++) {
    var m = PG.generate(seeds[s]);
    var blockedCount = 0, torchCount = 0;
    for (var i = 0; i < m.torches.length; i++) {
      var tc = m.torches[i];
      var isEntry = tc.x === m.entry.x && tc.y === m.entry.y;
      var isGoal = tc.x === m.goal.x && tc.y === m.goal.y;
      var bl = !!m.blocked[tc.y * m.w + tc.x];
      if (bl) blockedCount++;
      if (!isEntry && !isGoal && !bl) torchCount++; // факел не на входе/цели обязан блокировать
    }
    if (torchCount !== 0) okBlock = false;
    if (m.blocked[m.entry.y * m.w + m.entry.x] || m.blocked[m.goal.y * m.w + m.goal.x]) okBlock = false;
    // маршрут вход->цель существует и не проходит по blocked
    var path = PG.bfsPath(m, m.entry.x, m.entry.y, m.goal.x, m.goal.y);
    if (!path) okConn = false;
    else for (var pi = 0; pi < path.length; pi++)
      if (m.blocked[path[pi].y * m.w + path[pi].x]) okConn = false;
    // спавны врагов и страж не на блокированных клетках
    for (var ei = 0; ei < m.enemySpawns.length; ei++)
      if (m.blocked[m.enemySpawns[ei].y * m.w + m.enemySpawns[ei].x]) okConn = false;
    if (m.guardianSpawn && m.blocked[m.guardianSpawn.y * m.w + m.guardianSpawn.x]) okConn = false;
    // детерминированность
    var m2 = PG.generate(seeds[s]);
    if (m.blocked.join('') !== m2.blocked.join('')) okDet = false;
  }
  var hm = PG.generateHub('hub-torch-1');
  for (var hi = 0; hi < hm.torches.length; hi++)
    if (!hm.blocked[hm.torches[hi].y * hm.w + hm.torches[hi].x]) okHub = false;
  if (hm.blocked[hm.entry.y * hm.w + hm.entry.x] || hm.blocked[hm.goal.y * hm.w + hm.goal.x]) okHub = false;
  check('факелы блокируют клетку, кроме входа и цели', okBlock);
  check('маршрут вход→цель обходит блокировки; спавны вне них', okConn);
  check('hub: все факелы — препятствия, вход/портал свободны', okHub);
  check('blocked детерминирован по сидy', okDet);
})();

// ---------- 9. Вход в портал: подсказка/E с соседней клетки, автовход на клетке портала ----------
(function () {
  var run = Run.create('portal-ux-1');
  var hub = run.hub, g = hub.map.goal;
  // соседняя клетка (манхэттен 1) — atHubPortal true, вход по E возможен
  place(hub, g.x - 1, g.y);
  var nearOk = run.atHubPortal();
  var enterFromNear = run.enterPortal();
  check('портал: соседняя клетка даёт подсказку/E и вход', nearOk && enterFromNear && run.state === 'level');
  // две клетки — не у портала
  var run2 = Run.create('portal-ux-2');
  place(run2.hub, run2.hub.map.goal.x - 2, run2.hub.map.goal.y);
  check('портал: на 2 клетки подсказки нет', !run2.atHubPortal());
  // встал на клетку портала — автовход при tick
  var run3 = Run.create('portal-ux-3');
  place(run3.hub, run3.hub.map.goal.x, run3.hub.map.goal.y);
  run3.hub.player.moveT = 1;
  run3.tick(1 / 60);
  check('портал: встал на клетку — автовход', run3.state === 'level');
})();

console.log(failures === 0 ? '\nALL RUN CHECKS PASSED' : '\nFAILURES: ' + failures);
process.exit(failures === 0 ? 0 : 1);
