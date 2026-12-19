/* Проверки запроса владельца 2026-12-19: медленная регенерация HP героя.
   +1 HP раз в 3.6 с (интервал ускорен на 10%: 4→3.6), только если 4 с не было урона;
   не выше maxHp; любой урон сбрасывает таймер.
   Запуск: node prj/tests/regen.test.js */
'use strict';
require('../js/rng.js');
require('../js/procgen.js');
require('../js/classes.js');
require('../js/sim.js');
require('../js/loot.js');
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

// 1. Числа: медленно и с задержкой (не влияет сильно на баланс)
(function () {
  var rg = BAL.player.regen;
  check('BALANCE.player.regen: delay 4 с, interval 3.6 с (−10%), amount 1 HP (≈0.278 HP/с)',
    !!rg && rg.delay === 4 && rg.interval === 3.6 && rg.amount === 1, JSON.stringify(rg));
  check('регенерация ускорена на 10% (0.25→0.278 HP/с) и остаётся медленной (≤ 0.3% HP в секунду)',
    Math.abs(rg.amount / rg.interval - 1 / 3.6) < 1e-9 && rg.amount / rg.interval <= 0.003 * BAL.player.hp);
})();

// 2. Без урона: +1 HP раз в 3.6 с, не мгновенно
(function () {
  var sim = Sim.createRun('regen-a');
  sim.player.hp = 50;
  step(sim, 3.5);
  check('без урона: через 3.5 с HP ещё 50 (реген не мгновенный)', sim.player.hp === 50, 'hp=' + sim.player.hp);
  step(sim, 0.2);
  check('без урона: к 3.7 с +1 HP (50→51) — быстрее прежних 4 с', sim.player.hp === 51, 'hp=' + sim.player.hp);
  step(sim, 3.4);
  check('следующий тик не раньше чем через 3.6 с (3.4 с — ещё 51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
  step(sim, 0.2);
  check('к 7.3 с — второй тик (51→52)', sim.player.hp === 52, 'hp=' + sim.player.hp);
  check('регенерация пишется в лог (playerRegen)', sim.events.filter(function (e) { return e.type === 'playerRegen'; }).length === 2,
    'events=' + sim.events.filter(function (e) { return e.type === 'playerRegen'; }).length);
})();

// 3. После урона: 4 с тишины, затем накопление 3.6 с → первый тик через ~7.6 с
(function () {
  var sim = Sim.createRun('regen-b');
  sim.player.hp = 60;
  sim.killPlayer(10);                       // hp 50, lastHurtT = 0
  check('урон сбрасывает таймер регенерации (hp 60→50, regenAcc=0)',
    sim.player.hp === 50 && sim.player.regenAcc === 0 && sim.player.lastHurtT === sim.time,
    'hp=' + sim.player.hp + ' lastHurtT=' + sim.player.lastHurtT);
  step(sim, 3.9);
  check('3.9 с после урона: регенерации нет (hp 50)', sim.player.hp === 50, 'hp=' + sim.player.hp);
  step(sim, 3.4);                           // t≈7.3: 3.3 с накопления — ещё рано
  check('7.3 с после урона (3.3 с накопления): ещё 50 — тик не наступил', sim.player.hp === 50, 'hp=' + sim.player.hp);
  step(sim, 0.4);                           // t≈7.7: 3.6 с накопления → +1
  check('к 7.7 с после урона — первый тик (50→51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
})();

// 4. Новый урон прерывает накопление
(function () {
  var sim = Sim.createRun('regen-c');
  sim.player.hp = 50;
  step(sim, 3.0);                           // накоплено 3 с из 3.6
  sim.killPlayer(1);                        // hp 49; таймер и накопитель сброшены
  check('урон во время накопления: HP 50→49, накопитель сброшен', sim.player.hp === 49 && sim.player.regenAcc === 0,
    'hp=' + sim.player.hp + ' acc=' + sim.player.regenAcc);
  step(sim, 3.9);
  check('после урона 3.9 с — тика нет (hp 49)', sim.player.hp === 49, 'hp=' + sim.player.hp);
  step(sim, 4.3);
  check('после урона 8.2 с — ровно +1 (49→50), «заряженный» тик не сработал', sim.player.hp === 50, 'hp=' + sim.player.hp);
})();

// 5. Не выше maxHp
(function () {
  var sim = Sim.createRun('regen-d');
  sim.player.hp = sim.player.maxHp - 1;
  step(sim, 4.1);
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
    step(sim, 4.1);
    check('регенерация работает для класса ' + cls + ': 20→21 (не выше maxHp ' + sim.player.maxHp + ')',
      sim.player.hp === 21 && sim.player.maxHp > 21, 'hp=' + sim.player.hp + '/' + sim.player.maxHp);
  });
})();

// 8. Во время запечатывания регенерация не отключается
(function () {
  var sim = Sim.createRun('regen-sealing');
  sim.state = 'sealing';
  sim.player.hp = 50;
  step(sim, 4.1);
  check('во время запечатывания медленный реген продолжается (50→51)', sim.player.hp === 51, 'hp=' + sim.player.hp);
})();

console.log(failures === 0 ? '\nALL REGEN CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
