/* Проверки запроса владельца 2026-12-19: призывной зверь всегда пропускает героя —
   если герой шагает на клетку с питомцем, они меняются местами (wolf и salamander).
   Запуск: node prj/tests/pet-pass.test.js */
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
var Sim = Magic.Sim, C = Magic.Classes;
var DT = 1 / 60;

var failures = 0, checks = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
function step(sim, sec) { var n = Math.round(sec / DT); for (var i = 0; i < n; i++) sim.step(DT); }
function findRow(sim, len) {
  var m = sim.map;
  for (var y = 0; y < m.h; y++) for (var x = 0; x + len <= m.w; x++) {
    var ok = true;
    for (var k = 0; k < len; k++) if (!Magic.ProcGen.isWalkable(m, x + k, y)) { ok = false; break; }
    if (ok) return { x: x, y: y };
  }
  return null;
}
// Арена без врагов/Ядра в открытом ряду; герой в pos.x+1; призыв через слот (0 — wolf, 1 — salamander)
function summonerArena(slot, seed) {
  var sim = Sim.createRun(seed || ('pet-pass-' + slot), { classId: 'summoner' });
  for (var i = 0; i < sim.enemies.length; i++) { sim.enemies[i].state = 'dead'; sim.enemies[i].hp = 0; }
  if (sim.core) sim.core.state = 'dead';
  var pos = findRow(sim, 6) || findRow(sim, 5);
  var p = sim.player;
  p.x = p.fromX = pos.x + 1; p.y = p.fromY = pos.y; p.moveT = 1; p.dir = [1, 0];
  p.state = 'idle'; p.hp = p.maxHp; p.resource = p.resourceMax; p.abilityCd = [0, 0, 0];
  sim.events.length = 0;
  var cast = sim.useAbility(slot);
  step(sim, 0.5);                         // каст 0.4 с + призыв на 0.24 с
  return { sim: sim, pos: pos, cast: cast, pet: sim.pets[0] };
}

// 1. Пет на клетке: tileFree=false (для врагов), но canHeroEnter=true; petAt находит питомца
(function () {
  var a = summonerArena(0, 'pet-pass-api');
  var sim = a.sim, p = sim.player, pet = a.pet;
  check('призыв волка: питомец появился на свободной клетке впереди (pos.x+2)',
    a.cast === true && !!pet && pet.kind === 'wolf' && pet.x === a.pos.x + 2 && pet.y === a.pos.y,
    pet ? JSON.stringify({ x: pet.x, y: pet.y }) : 'нет пета');
  check('petAt(pet.x,pet.y) находит питомца; tileFree для этой клетки false',
    sim.petAt(pet.x, pet.y) === pet && sim.tileFree(pet.x, pet.y) === false);
  check('canHeroEnter(клетка с питомцем) = true — герой может шагнуть (обмен местами)',
    sim.canHeroEnter(pet.x, pet.y) === true);
  // живой враг / стена — герой шагнуть не может
  var other = Sim.createRun('pet-pass-enemy', { classId: 'summoner' });
  var en = other.enemies[0];
  check('canHeroEnter(клетка с живым врагом) = false', other.canHeroEnter(en.x, en.y) === false);
  var wall = null;
  for (var y = 0; y < other.map.h && !wall; y++) for (var x = 0; x < other.map.w; x++) {
    if (!Magic.ProcGen.isWalkable(other.map, x, y)) { wall = { x: x, y: y }; break; }
  }
  check('canHeroEnter(стена) = false', !!wall && other.canHeroEnter(wall.x, wall.y) === false);
})();

// 2. Шаг героя на клетку питомца: обмен местами (эффект «зверь пропустил героя»)
(function () {
  var a = summonerArena(0, 'pet-pass-wolf-step');
  var sim = a.sim, p = sim.player, pet = a.pet;
  var oldPet = { x: pet.x, y: pet.y }, oldHero = { x: p.x, y: p.y };
  sim.inputMove(1, 0);
  step(sim, 0.6);
  check('волк пропускает: герой встал на клетку зверя, зверь — на прежнюю клетку героя',
    p.x === oldPet.x && p.y === oldPet.y && pet.x === oldHero.x && pet.y === oldHero.y,
    'hero=' + p.x + ',' + p.y + ' pet=' + pet.x + ',' + pet.y);
  check('событие petSwap записано (kind=wolf)', sim.events.some(function (e) {
    return e.type === 'petSwap' && e.kind === 'wolf' && e.id === pet.id;
  }));
  check('герой и зверь не стоят на одной клетке; герой может идти дальше',
    !(p.x === pet.x && p.y === pet.y) && sim.petAt(p.x, p.y) === null);
  sim.inputMove(1, 0);
  step(sim, 0.6);
  check('после обмена герой продолжает путь вперёд (pos.x+3)', p.x === a.pos.x + 3 && p.y === a.pos.y,
    'hero=' + p.x + ',' + p.y);
  check('зверь не застрял на месте: сдвинулся вслед/назад (petSwap не блокирует)', pet.x <= a.pos.x + 2);
})();

// 3. Повторный шаг назад — снова обмен местами (двусторонний проход)
(function () {
  var a = summonerArena(0, 'pet-pass-wolf-back');
  var sim = a.sim, p = sim.player, pet = a.pet;
  sim.inputMove(1, 0); step(sim, 0.6);       // swap вперёд: hero pos.x+2, pet pos.x+1
  sim.inputMove(-1, 0); step(sim, 0.6);       // шаг назад на клетку зверя
  var swaps = sim.events.filter(function (e) { return e.type === 'petSwap'; }).length;
  check('обратный шаг: герой снова меняется местами с волком (hero pos.x+1, pet pos.x+2)',
    p.x === a.pos.x + 1 && pet.x === a.pos.x + 2 && swaps === 2, 'hero=' + p.x + ' pet=' + pet.x + ' swaps=' + swaps);
})();

// 4. Саламандра тоже пропускает героя
(function () {
  var a = summonerArena(1, 'pet-pass-salamander');
  var sim = a.sim, p = sim.player, pet = a.pet;
  var okSpawn = a.cast === true && !!pet && pet.kind === 'salamander' && pet.x === a.pos.x + 2;
  var oldHero = { x: p.x, y: p.y };
  sim.inputMove(1, 0);
  step(sim, 0.6);
  check('саламандра: призыв на pos.x+2 и обмен местами при шаге героя',
    okSpawn && p.x === a.pos.x + 2 && pet.x === oldHero.x && pet.y === oldHero.y &&
    sim.events.some(function (e) { return e.type === 'petSwap' && e.kind === 'salamander'; }),
    'hero=' + p.x + ' pet=' + pet.x + ' / ' + (pet && pet.kind));
})();

// 5. В обычном движении (без пета на пути) ничего не меняется
(function () {
  var sim = Sim.createRun('pet-pass-nopet', { classId: 'summoner' });
  for (var i = 0; i < sim.enemies.length; i++) { sim.enemies[i].state = 'dead'; sim.enemies[i].hp = 0; }
  if (sim.core) sim.core.state = 'dead';
  var pos = findRow(sim, 6) || findRow(sim, 5), p = sim.player;
  p.x = p.fromX = pos.x + 1; p.y = p.fromY = pos.y; p.moveT = 1;
  sim.inputMove(1, 0);
  step(sim, 0.6);
  check('без питомцев на пути герой просто идёт (pos.x+2), событий petSwap нет',
    p.x === pos.x + 2 && !sim.events.some(function (e) { return e.type === 'petSwap'; }));
})();

console.log(failures === 0 ? '\nALL PET-PASS CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
