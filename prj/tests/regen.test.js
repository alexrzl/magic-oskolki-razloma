/* Проверки запроса владельца 2026-12-19: регенерация HP героя.
   +1 HP раз в 1 с (интервал изменён на 1 с по запросу владельца), только если 4 с не было урона;
   не выше maxHp; любой урон сбрасывает таймер.
   Запуск: node prj/tests/regen.test.js */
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
var Sim = Magic.Sim;
var BAL = Sim.BALANCE;
var DT = 1 / 60;

var failures = 0, checks = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
function step(sim, sec) { var n = Math.round(sec / DT); for (var i = 0; i < n; i++) sim.step(DT); }

// 1. Числа: интервал 1 с, задержка 4 с без урона
(function () {
  var rg = BAL.player.regen;
  check('BALANCE.player.regen: delay 4 с, interval 1 с, amount 1 HP (1 HP/с после 4 с без урона)',
    !!rg && rg.delay === 4 && rg.interval === 1 && rg.amount === 1, JSON.stringify(rg));
  check('скорость регенерации = 1 HP/с (amount/interval = 1)', rg.amount / rg.interval === 1);
})();

// 2. Без урона: +1 HP раз в 1 с, не мгновенно
(function () {
  var sim = Sim.createRun('regen-a');
  sim.player.hp = 50;
  step(sim, 0.9);
  check('без урона: через 0.9 с HP ещё 50 (реген не мгновенный)', sim.player.hp === 50, 'hp=' + sim.player.hp);
  step(sim, 0.2);
  check('без урона: к 1.1 с +1 HP (50→51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
  step(sim, 0.8);
  check('следующий тик не раньше чем через 1 с (0.8 с — ещё 51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
  step(sim, 0.2);
  check('к 2.1 с — второй тик (51→52)', sim.player.hp === 52, 'hp=' + sim.player.hp);
  check('регенерация пишется в лог (playerRegen)', sim.events.filter(function (e) { return e.type === 'playerRegen'; }).length === 2,
    'events=' + sim.events.filter(function (e) { return e.type === 'playerRegen'; }).length);
})();

// 3. После урона: 4 с тишины, затем 1 с накопления → первый тик через ~5 с
(function () {
  var sim = Sim.createRun('regen-b');
  sim.player.hp = 60;
  sim.killPlayer(10);                       // hp 50, lastHurtT = 0
  check('урон сбрасывает таймер регенерации (hp 60→50, regenAcc=0)',
    sim.player.hp === 50 && sim.player.regenAcc === 0 && sim.player.lastHurtT === sim.time,
    'hp=' + sim.player.hp + ' lastHurtT=' + sim.player.lastHurtT);
  step(sim, 3.9);
  check('3.9 с после урона: регенерации нет (hp 50)', sim.player.hp === 50, 'hp=' + sim.player.hp);
  step(sim, 0.9);                           // t≈4.8: 0.8 с накопления — ещё рано
  check('4.8 с после урона (0.8 с накопления): ещё 50 — тик не наступил', sim.player.hp === 50, 'hp=' + sim.player.hp);
  step(sim, 0.3);                           // t≈5.1: 1 с накопления → +1
  check('к 5.1 с после урона — первый тик (50→51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
})();

// 4. Новый урон прерывает накопление
(function () {
  var sim = Sim.createRun('regen-c');
  sim.player.hp = 50;
  sim.killPlayer(1);                        // hp 49, lastHurtT = 0
  step(sim, 4.5);                           // 0.5 с накопления из 1 с
  sim.killPlayer(1);                        // hp 48; таймер и накопитель сброшены
  check('урон во время накопления: HP 49→48, накопитель сброшен', sim.player.hp === 48 && sim.player.regenAcc === 0,
    'hp=' + sim.player.hp + ' acc=' + sim.player.regenAcc);
  step(sim, 4.5);
  check('после урона 4.5 с — тика нет (hp 48)', sim.player.hp === 48, 'hp=' + sim.player.hp);
  step(sim, 0.6);
  check('после урона 5.1 с — ровно +1 (48→49), «заряженный» тик не сработал', sim.player.hp === 49, 'hp=' + sim.player.hp);
})();

// 5. Не выше maxHp
(function () {
  var sim = Sim.createRun('regen-d');
  sim.player.hp = sim.player.maxHp - 1;
  step(sim, 1.1);
  check('лечение до maxHp: 99→100', sim.player.hp === sim.player.maxHp, 'hp=' + sim.player.hp);
  step(sim, 8.0);
  check('выше maxHp не лечит (hp остаётся 100)', sim.player.hp === sim.player.maxHp, 'hp=' + sim.player.hp);
})();

// 6. Мёртвый не регенерирует
(function () {
  var sim = Sim.createRun('regen-e');
  sim.killPlayer(999);
  step(sim, 10);
  check('после смерти регенерации нет (hp 0, playerRegen отсутствует)',
    sim.player.hp === 0 && !sim.events.some(function (e) { return e.type === 'playerRegen'; }),
    'hp=' + sim.player.hp + ' state=' + sim.state);
})();

// 7. Регенерация общая для всех классов (до своего maxHp)
(function () {
  ['warrior', 'mage', 'summoner'].forEach(function (cls) {
    var sim = Sim.createRun('regen-cls-' + cls, { classId: cls });
    sim.player.hp = 20;
    step(sim, 1.1);
    check('регенерация работает для класса ' + cls + ': 20→21 (не выше maxHp ' + sim.player.maxHp + ')',
      sim.player.hp === 21 && sim.player.maxHp > 21, 'hp=' + sim.player.hp + '/' + sim.player.maxHp);
  });
})();

// 8. Во время запечатывания регенерация не отключается
(function () {
  var sim = Sim.createRun('regen-sealing');
  sim.state = 'sealing';
  sim.player.hp = 50;
  step(sim, 1.1);
  check('во время запечатывания реген продолжается (50→51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
})();

console.log(failures === 0 ? '\nALL REGEN CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
