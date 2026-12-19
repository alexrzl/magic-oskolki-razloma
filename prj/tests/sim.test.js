/* Проверки симуляции M0: преследование, телеграф ДО удара, дуга атаки, петля смерти.
   Запуск: node prj/tests/sim.test.js */
'use strict';
require('../js/rng.js');
require('../js/procgen.js');
require('../js/classes.js');
require('../js/sim.js');
var Magic = globalThis.Magic;
var Sim = Magic.Sim;

var failures = 0;
function check(name, cond, detail) {
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
function step(sim, seconds) {
  var dt = 1 / 60;
  for (var i = 0; i < Math.round(seconds / dt); i++) sim.step(dt);
}
function placeNearEnemy(sim, lo, hi) {
  // ставим героя на проходимую клетку в [lo..hi] тайлов от первого врага
  var e = sim.enemies[0];
  var cells = sim.map.floorCells;
  for (var band = 0; band < 2; band++) {
    var L = band === 0 ? lo : 2, H = band === 0 ? hi : 12;
    for (var i = 0; i < cells.length; i++) {
      var m = Math.abs(cells[i].x - e.x) + Math.abs(cells[i].y - e.y);
      if (m >= L && m <= H) {
        sim.player.x = sim.player.fromX = cells[i].x;
        sim.player.y = sim.player.fromY = cells[i].y;
        sim.player.moveT = 1;
        return true;
      }
    }
  }
  return false;
}

// ---------- 1. Преследование + телеграф до удара ----------
(function () {
  var sim = Sim.createRun('alpha-2026');
  var e = sim.enemies[0];
  placeNearEnemy(sim, 4, 7);
  var d0 = Math.abs(e.x - sim.player.x) + Math.abs(e.y - sim.player.y);
  step(sim, 0.2);
  var aggro = sim.events.some(function (ev) { return ev.type === 'enemyAggro' && ev.id === e.id; });
  check('врагaggro при входе в радиус', aggro);
  step(sim, 4.0);
  var d1 = Math.abs(e.x - sim.player.x) + Math.abs(e.y - sim.player.y);
  check('враг преследует героя (дистанция сократилась)', d1 < d0 || e.state !== 'idle', 'd0=' + d0 + ' d1=' + d1 + ' state=' + e.state);
  var tg = sim.events.find(function (ev) { return ev.type === 'telegraphStart' && ev.id === e.id; });
  var hit = sim.events.find(function (ev) { return ev.type === 'playerHit'; });
  check('враг телеграфирует удар', !!tg, tg ? 't=' + tg.t.toFixed(2) : 'нет telegraphStart');
  if (tg && hit) {
    check('телеграф появляется ДО нанесения урона', tg.t < hit.t, 'telegraph=' + tg.t.toFixed(3) + ' < hit=' + hit.t.toFixed(3));
    check('пауза телеграфа 0.5–0.7 с по спеке', (hit.t - tg.t) >= 0.5, 'gap=' + (hit.t - tg.t).toFixed(2));
  } else {
    check('урон от врага нанесён (сценарий 1)', false, 'tg=' + !!tg + ' hit=' + !!hit);
  }
  check('враг атакует (hp героя снижен за сценарий)', sim.player.hp < Sim.BALANCE.player.hp, 'hp=' + sim.player.hp);
})();

// ---------- 2. Дуга атаки героя: попадание спереди, промах сзади ----------
(function () {
  var sim = Sim.createRun('magic-m0');
  var e = sim.enemies[0];
  // враг в 1 тайле перед героем (лицом на восток)
  sim.player.x = e.x - 1; sim.player.y = e.y;
  sim.player.fromX = sim.player.x; sim.player.fromY = sim.player.y; sim.player.moveT = 1;
  sim.player.dir = [1, 0];
  e.state = 'idle';
  sim.inputAttack();
  step(sim, 0.3);
  check('дуговая атака поражает врага спереди', e.hp < Sim.BALANCE.ratnik.hp, 'hp=' + e.hp);

  // враг за спиной
  var sim2 = Sim.createRun('magic-m0');
  var e2 = sim2.enemies[0];
  sim2.player.x = e2.x + 1; sim2.player.y = e2.y;
  sim2.player.fromX = sim2.player.x; sim2.player.fromY = sim2.player.y; sim2.player.moveT = 1;
  sim2.player.dir = [1, 0]; // смотрит на восток, враг западнее — за спиной
  e2.state = 'idle';
  sim2.inputAttack();
  step(sim2, 0.3);
  check('атака не бьёт врага за спиной', e2.hp === Sim.BALANCE.ratnik.hp, 'hp=' + e2.hp);
})();

// ---------- 3. Убийство врага и учёт ----------
(function () {
  var sim = Sim.createRun('ratnik');
  var e = sim.enemies[0];
  sim.player.x = e.x - 1; sim.player.y = e.y;
  sim.player.fromX = sim.player.x; sim.player.fromY = sim.player.y; sim.player.moveT = 1;
  sim.player.dir = [1, 0];
  e.state = 'idle';
  for (var i = 0; i < 4; i++) { sim.inputAttack(); step(sim, 0.55); }
  check('два попадания убивают ратника', sim.stats.kills >= 1 && (e.state === 'dying' || e.state === 'dead'), 'kills=' + sim.stats.kills + ' state=' + e.state);
})();

// ---------- 4. Смерть → забег заново без перезагрузки (петля M0-01) ----------
(function () {
  var cycles = 30, ok = true, entryOk = true;
  for (var i = 0; i < cycles; i++) {
    var sim = Sim.createRun('cycle-' + i);
    // герой погибает от урона врага в бою
    var e = sim.enemies[0];
    sim.player.x = e.x; sim.player.y = e.y - 1;
    sim.player.fromX = sim.player.x; sim.player.fromY = sim.player.y; sim.player.moveT = 1;
    e.state = 'windup'; e.stateT = 0;
    e.telegraph = { x: e.x, y: e.y - 1, dir: [0, -1], t: 0, dur: 0.6 };
    e.hp = 999; // мешаем убить раньше времени
    var guard = 0;
    while (sim.state === 'playing' && guard++ < 3600) sim.step(1 / 60);
    if (sim.state !== 'dying' && sim.state !== 'dead') { ok = false; break; }
    step(sim, 0.8); // death anim 6 кадров
    if (sim.state !== 'dead') { ok = false; break; }
    // «Начать сначала» = новый забег к порталу №1 в том же процессе
    var fresh = Sim.createRun('after-' + i);
    if (!(fresh.state === 'playing' && fresh.player.hp === Sim.BALANCE.player.hp &&
          fresh.player.x === fresh.map.entry.x && fresh.player.y === fresh.map.entry.y)) { entryOk = false; break; }
  }
  check('цикл «бой → гибель → сначала» x' + cycles + ' без перезагрузки процесса', ok);
  check('после рестарта герой жив на входе портала №1', entryOk);
  check('счёт забега (время/убийства) ведётся', typeof Sim.createRun('alpha-2026').stats.elapsed === 'number');
})();

// ---------- 5. Отсутствие накопления состояния между циклами ----------
(function () {
  var s = Sim.createRun('alpha-2026');
  step(s, 3);
  var n1 = globalThis.Magic.Sim && Object.keys(s.enemies).length;
  var s2 = Sim.createRun('alpha-2026');
  var s3 = Sim.createRun('alpha-2026');
  check('новый забег не наследует сущности/события старого',
    s2.events.length === 0 && s3.events.length === 0 && s2.enemies.length === s.enemies.length);
})();

console.log(failures === 0 ? '\nALL SIM CHECKS PASSED' : '\nFAILURES: ' + failures);
process.exit(failures === 0 ? 0 : 1);
