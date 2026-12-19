/* Проверки M2-02: 3 класса × 3 действия, ресурсы (Ярость/Мана), опыт/уровень,
   сохранение класса и прогресса (сейв v7), детерминизм.
   Запуск: node prj/tests/classes.test.js */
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
var Sim = Magic.Sim, Run = Magic.Run, Save = Magic.Save, C = Magic.Classes, Loot = Magic.Loot;
var CL = Sim.BALANCE;

var failures = 0, checks = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
var DT = 1 / 60;
function step(sim, sec) { var n = Math.round(sec / DT); for (var i = 0; i < n; i++) sim.step(DT); }
function place(sim, x, y) {
  sim.player.x = sim.player.fromX = x;
  sim.player.y = sim.player.fromY = y;
  sim.player.moveT = 1;
}
// нейтрализовать всех врагов и Ядро — арена для проверки способностей
function arena(seed, opts) {
  var sim = Sim.createRun(seed, opts || {});
  for (var i = 0; i < sim.enemies.length; i++) { sim.enemies[i].state = 'dead'; sim.enemies[i].hp = 0; }
  if (sim.core) sim.core.state = 'dead';
  return sim;
}
function findRow(sim, len) {
  var m = sim.map;
  for (var y = 0; y < m.h; y++) for (var x = 0; x + len <= m.w; x++) {
    var ok = true;
    for (var k = 0; k < len; k++) if (!Magic.ProcGen.isWalkable(m, x + k, y)) { ok = false; break; }
    if (ok) return { x: x, y: y };
  }
  return null;
}
// вернуть «мёртвого» врага в строй; state=recover с отрицательным stateT — заморожен (не двигается)
function reviveEnemy(e, x, y, hp) {
  e.x = e.fromX = x; e.y = e.fromY = y;
  e.moveT = 1; e.moveDur = 0; e.dir = [-1, 0];
  e.hp = (typeof hp === 'number') ? hp : 45;
  e.state = 'recover'; e.stateT = -1000; e.telegraph = null; e.path = null; e.repathT = 0;
  e.slowT = 0; e.slowFactor = 1; e.dyingT = 0; e.hurtFlash = 0;
  return e;
}
function rowArena(seed, opts, offset) {
  var sim = arena(seed, opts);
  var pos = findRow(sim, 10);
  pos = { x: pos.x + (offset || 0), y: pos.y };
  return { sim: sim, pos: pos };
}

// ============ 1. Определения классов, способностей, ресурсов ============
(function () {
  check('3 класса: warrior, mage, summoner', C.CLASS_IDS.length === 3 &&
    C.CLASS_IDS.join(',') === 'warrior,mage,summoner');
  var w = C.get('warrior'), m = C.get('mage'), s = C.get('summoner');
  check('имена классов по ТЗ', w.name === 'Воин' && m.name === 'Маг стихий' && s.name === 'Призыватель');
  var ids = { warrior: 'cleave,dash,whirlwind', mage: 'fireball,frost,lightning', summoner: 'summonWolf,summonSalamander,callPack' };
  ['warrior', 'mage', 'summoner'].forEach(function (id) {
    var c = C.get(id);
    check(id + ': ровно 3 действия с уникальными id', c.abilities.length === 3 &&
      c.abilities.map(function (a) { return a.id; }).join(',') === ids[id]);
    check(id + ': у каждого действия имя, стоимость ≥ 0 и КД > 0',
      c.abilities.every(function (a) { return typeof a.name === 'string' && a.name.length > 0 && a.cost >= 0 && a.cd > 0; }));
  });
  check('виды действий: Воин — дуга/рывок/вихрь', w.abilities[0].kind === 'melee' && w.abilities[1].kind === 'dash' && w.abilities[2].kind === 'whirlwind');
  check('виды действий: Маг — 2 снаряда + цепь', m.abilities[0].kind === 'projectile' && m.abilities[0].projectile === 'fireball' &&
    m.abilities[1].kind === 'projectile' && m.abilities[1].projectile === 'frost' && m.abilities[2].kind === 'chain');
  check('лёд замедляет, молния — цепь (jumps>1)', m.abilities[1].slow > 0 && m.abilities[1].slowDur > 0 && m.abilities[2].jumps === 3);
  check('виды действий: Призыватель — 3 призыва (волк, саламандра, стая)',
    s.abilities.every(function (a) { return a.kind === 'summon'; }) &&
    s.abilities[0].pets.join() === 'wolf' && s.abilities[1].pets.join() === 'salamander' && s.abilities[2].pets.join() === 'wolf,salamander');
  check('ресурсы: Воин — Ярость (0, без регена), Маг/Призыватель — Мана (реген)',
    w.resource.id === 'rage' && w.resource.start === 0 && w.resource.regen === 0 &&
    m.resource.id === 'mana' && m.resource.regen > 0 && m.resource.start === 100 &&
    s.resource.id === 'mana' && s.resource.regen > 0 && s.resource.start === 100);
  check('статы классов: Воин самый живучий (100), Маг 75, Призыватель 85',
    w.hp === 100 && m.hp === 75 && s.hp === 85 && w.hp > s.hp && s.hp > m.hp);
  check('базовый урон: Воин 25 (как M1), Маг 20, Призыватель 16', w.damage === 25 && m.damage === 20 && s.damage === 16);
  check('призываемые существа: волк и саламандра', !!C.PETS.wolf && !!C.PETS.salamander && C.MAX_PETS === 3 &&
    C.PETS.wolf.speed > C.PETS.salamander.speed);
  check('get(неизвестный класс) = null, isClass работает', C.get('paladin') === null && C.isClass('mage') && !C.isClass('paladin'));
})();

// ============ 2. Опыт и уровень: формулы ============
(function () {
  check('xpForLevel: 1→0, 2→60, 3→160, 4→300', C.xpForLevel(1) === 0 && C.xpForLevel(2) === 60 &&
    C.xpForLevel(3) === 160 && C.xpForLevel(4) === 300);
  check('levelFromXp: границы уровней', C.levelFromXp(0) === 1 && C.levelFromXp(59) === 1 &&
    C.levelFromXp(60) === 2 && C.levelFromXp(159) === 2 && C.levelFromXp(160) === 3 && C.levelFromXp(300) === 4);
  check('xpToNext: 1→60, 2→100, 3→140', C.xpToNext(1) === 60 && C.xpToNext(2) === 100 && C.xpToNext(3) === 140);
  var hero = { classId: 'warrior', level: 1, xp: 0 };
  var r1 = C.addXp(hero, 59);
  check('addXp(59): уровень ещё 1', r1.gained === 0 && hero.level === 1 && hero.xp === 59);
  var r2 = C.addXp(hero, 1);
  check('addXp(+1): ровно 60 — уровень 2', r2.gained === 1 && hero.level === 2 && hero.xp === 60);
  var r3 = C.addXp(hero, 500);
  check('addXp(+500): сразу несколько уровней', r3.gained > 1 && hero.level === C.levelFromXp(560), 'lvl=' + hero.level);
  check('рост от уровня: Воин hp 100→110→120, урон 25→27→29',
    C.maxHp('warrior', 1) === 100 && C.maxHp('warrior', 2) === 110 && C.maxHp('warrior', 3) === 120 &&
    C.damageAt('warrior', 1) === 25 && C.damageAt('warrior', 2) === 27 && C.damageAt('warrior', 3) === 29);
  check('рост от уровня: Маг hp 75→82→89, урон 20→22; Призыватель hp 85→93',
    C.maxHp('mage', 2) === 82 && C.maxHp('mage', 3) === 89 && C.damageAt('mage', 2) === 22 &&
    C.maxHp('summoner', 2) === 93 && C.damageAt('summoner', 2) === 18);
})();

// ============ 3. Sim по классам и уровню ============
(function () {
  var w = Sim.createRun('m202-sim-default');
  check('Sim по умолчанию — Воин 1 уровня (совместимость M1)',
    w.player.classId === 'warrior' && w.player.level === 1 && w.player.hp === 100 && w.player.maxHp === 100 &&
    w.player.damage === 25 && w.player.resourceId === 'rage' && w.player.resource === 0,
    JSON.stringify({ c: w.player.classId, hp: w.player.hp, d: w.player.damage, r: w.player.resource }));
  var m = Sim.createRun('m202-sim-mage', { classId: 'mage' });
  check('Маг: hp 75, урон 20, Мана 100', m.player.classId === 'mage' && m.player.hp === 75 && m.player.maxHp === 75 &&
    m.player.damage === 20 && m.player.resourceId === 'mana' && m.player.resource === 100 && m.player.resourceMax === 100);
  var s = Sim.createRun('m202-sim-summoner', { classId: 'summoner' });
  check('Призыватель: hp 85, урон 16, Мана 100', s.player.classId === 'summoner' && s.player.hp === 85 &&
    s.player.maxHp === 85 && s.player.damage === 16 && s.player.resourceId === 'mana' && s.player.resource === 100);
  var m3 = Sim.createRun('m202-sim-mage3', { classId: 'mage', level: 3 });
  check('Маг 3 ур.: maxHp 89, урон 24 (=20+2×2), hp=89', m3.player.maxHp === 89 && m3.player.hp === 89 && m3.player.damage === 24);
  var mEq = Sim.createRun('m202-sim-mage-eq', { classId: 'mage', mods: { damage: 5 } });
  check('бонус оружия (+5) прибавляется к урону класса: Маг 20+5=25', mEq.player.damage === 25);
  check('в хабе способности недоступны (useAbility=false)',
    Sim.createRun('m202-hub', { hub: true, noCore: true, map: Magic.ProcGen.generateHub('m202-hub') }).useAbility(0) === false);
})();

// ============ 4. Воин: дуговой удар, Ярость, рывок, вихрь ============
(function () {
  var a = rowArena('m202-war-cleave', {}, 2);
  var sim = a.sim, p = a.pos;
  place(sim, p.x, p.y); sim.player.dir = [1, 0];
  var e = reviveEnemy(sim.enemies[0], p.x + 1, p.y);
  check('Воин: старт с 0 Ярости, дуговой удар бесплатен', sim.player.resource === 0 && C.get('warrior').abilities[0].cost === 0);
  var cast = sim.useAbility(0);
  check('Дуговой удар: каст начат (state=attack, КД 0.5)', cast === true && sim.player.state === 'attack' && Math.abs(sim.player.abilityCd[0] - 0.5) < 1e-9);
  step(sim, 0.3);
  check('Дуговой удар: 25 урона врагу спереди и +8 Ярости за попадание',
    e.hp === 20 && Math.abs(sim.player.resource - 8) < 1e-9, 'hp=' + e.hp + ' rage=' + sim.player.resource);
  check('дуговой удар: КД блокирует повторный каст', sim.useAbility(0) === false);
  step(sim, 0.35);
  check('после КД (0.5 с) удар снова доступен', sim.useAbility(0) === true);

  // враг за спиной не получает урона
  var b = rowArena('m202-war-back', {}, 2);
  place(b.sim, b.pos.x, b.pos.y); b.sim.player.dir = [1, 0];
  var eb = reviveEnemy(b.sim.enemies[0], b.pos.x - 1, b.pos.y);
  b.sim.useAbility(0); step(b.sim, 0.3);
  check('дуговой удар не бьёт врага за спиной (arc 120°)', eb.hp === 45 && b.sim.player.resource === 0);

  // Ярость: урон по герою даёт +6, кап 100
  var c = rowArena('m202-war-dmg', {}, 2);
  place(c.sim, c.pos.x, c.pos.y); c.sim.player.dir = [1, 0];
  var ec = reviveEnemy(c.sim.enemies[0], c.pos.x + 1, c.pos.y);
  c.sim.player.resource = 50;
  c.sim.killPlayer(10);
  check('урон по Воину даёт +6 Ярости', c.sim.player.hp === 90 && Math.abs(c.sim.player.resource - 56) < 1e-9,
    'hp=' + c.sim.player.hp + ' rage=' + c.sim.player.resource);
  c.sim.player.resource = 96; c.sim.player.hp = 100;
  c.sim.useAbility(0); step(c.sim, 0.3);
  check('Ярость не превышает максимум 100', c.sim.player.resource === 100, 'rage=' + c.sim.player.resource);

  // угасание вне боя: спустя 3 с без боя −5/с
  var d = rowArena('m202-war-decay', {}, 2);
  place(d.sim, d.pos.x, d.pos.y);
  d.sim.player.resource = 50; d.sim.player.combatT = d.sim.time;
  step(d.sim, 2.0);
  var rBefore = d.sim.player.resource;
  step(d.sim, 3.0);
  var rAfter = d.sim.player.resource;
  check('Ярость не угасает в бою (2 с после удара — 50)', Math.abs(rBefore - 50) < 0.2, 'r=' + rBefore);
  check('Ярость угасает вне боя: −5/с после 3 с (50→~40 за 3 с)', Math.abs(rAfter - 40) < 0.6, 'r=' + rAfter);

  // Рывок
  var f = rowArena('m202-war-dash', {}, 2);
  place(f.sim, f.pos.x, f.pos.y); f.sim.player.dir = [1, 0]; f.sim.player.resource = 100;
  var e1 = reviveEnemy(f.sim.enemies[0], f.pos.x + 1, f.pos.y);
  var e2 = reviveEnemy(f.sim.enemies[1], f.pos.x + 2, f.pos.y);
  var e3 = reviveEnemy(f.sim.enemies[2], f.pos.x - 1, f.pos.y);
  var dashOk = f.sim.useAbility(1);
  check('Рывок: списано 25 Ярости (100→75), КД 3 с', dashOk === true && f.sim.player.resource === 75 &&
    Math.abs(f.sim.player.abilityCd[1] - 3) < 1e-9);
  step(f.sim, 0.3);
  check('Рывок: герой переместился на 2 клетки вперёд', f.sim.player.x === f.pos.x + 2 && f.sim.player.y === f.pos.y,
    'x=' + f.sim.player.x + ' (было ' + f.pos.x + ')');
  check('Рывок: 20 урона врагам на пути (2 цели), +8 Ярости за каждого', e1.hp === 25 && e2.hp === 25 && e3.hp === 45 &&
    Math.abs(f.sim.player.resource - 91) < 1e-9, 'hp=' + e1.hp + ',' + e2.hp + ',' + e3.hp + ' rage=' + f.sim.player.resource);

  var g = rowArena('m202-war-dash-block', {}, 2);
  // клетка, за которой сразу стена/непроходимость
  var m = g.sim.map, blockCell = null;
  for (var fi = 0; fi < m.floorCells.length && !blockCell; fi++) {
    var fc = m.floorCells[fi];
    if (!Magic.ProcGen.isWalkable(m, fc.x + 1, fc.y) && Magic.ProcGen.isWalkable(m, fc.x, fc.y)) blockCell = fc;
  }
  if (blockCell) {
    place(g.sim, blockCell.x, blockCell.y); g.sim.player.dir = [1, 0]; g.sim.player.resource = 100;
    g.sim.useAbility(1); step(g.sim, 0.3);
    check('Рывок в стену: герой стоит на месте, событие dashBlocked',
      g.sim.player.x === blockCell.x && g.sim.player.y === blockCell.y &&
      g.sim.events.some(function (ev) { return ev.type === 'dashBlocked'; }));
  } else {
    check('Рывок в стену: герой стоит на месте, событие dashBlocked', false, 'не нашли клетку у стены');
  }

  // Вихрь
  var h = rowArena('m202-war-whirl', {}, 2);
  place(h.sim, h.pos.x, h.pos.y); h.sim.player.resource = 100;
  var hw = reviveEnemy(h.sim.enemies[0], h.pos.x - 1, h.pos.y);
  var he = reviveEnemy(h.sim.enemies[1], h.pos.x + 1, h.pos.y);
  var hf = reviveEnemy(h.sim.enemies[2], h.pos.x + 2, h.pos.y);
  hf.hp = 100;
  var wh = h.sim.useAbility(2);
  check('Вихрь: списано 40 Ярости (100→60), КД 4 с', wh === true && h.sim.player.resource === 60 &&
    Math.abs(h.sim.player.abilityCd[2] - 4) < 1e-9);
  step(h.sim, 0.3);
  check('Вихрь: 360° — ранены оба соседа по 38 (25×1.5), дальний не задет',
    hw.hp === 7 && he.hp === 7 && hf.hp === 100, 'hp=' + hw.hp + ',' + he.hp + ',' + hf.hp);
  check('Вихрь: +6 Ярости за каждого задетого врага (60→72)', Math.abs(h.sim.player.resource - 72) < 1e-9,
    'rage=' + h.sim.player.resource);
  check('Вихрь: повторный каст на КД запрещён', h.sim.useAbility(2) === false);

  // недостаточно ресурса
  var k = rowArena('m202-war-poor', {}, 2);
  place(k.sim, k.pos.x, k.pos.y); k.sim.player.resource = 10;
  check('недостаточно Ярости: рывок и вихрь не кастуются, ресурс не списан',
    k.sim.useAbility(1) === false && k.sim.useAbility(2) === false && k.sim.player.resource === 10);
})();

// ============ 5. Маг стихий: Мана, огонь (снаряд), лёд (замедление), молния (цепь) ============
(function () {
  // Огненный шар
  var a = rowArena('m202-mage-fire', { classId: 'mage' }, 1);
  var sim = a.sim, p = a.pos;
  place(sim, p.x, p.y); sim.player.dir = [1, 0];
  var e = reviveEnemy(sim.enemies[0], p.x + 6, p.y);
  var cast = sim.useAbility(0);
  check('Огненный шар: списано 12 Маны (100→88), КД 0.8', cast === true && sim.player.resource === 88 &&
    Math.abs(sim.player.abilityCd[0] - 0.8) < 1e-9);
  step(sim, 0.26);
  check('Огненный шар: снаряд создан (летит вперёд)', sim.projectiles.length === 1 && sim.projectiles[0].kind === 'fireball' &&
    sim.projectiles[0].x > p.x, JSON.stringify(sim.projectiles[0] && { x: sim.projectiles[0].x, k: sim.projectiles[0].kind }));
  var guard = 0;
  while (sim.projectiles.length && guard++ < 240) sim.step(DT);
  check('Огненный шар: попадание 24 урона (20×1.2) — hp 45→21', e.hp === 21, 'hp=' + e.hp);
  check('Огненный шар: попадание в цель-врага в логе (source=fireball)',
    sim.events.some(function (ev) { return ev.type === 'enemyHit' && ev.source === 'fireball' && ev.amount === 24; }));

  // Ледяное копьё: урон + замедление
  var b = rowArena('m202-mage-frost', { classId: 'mage' }, 1);
  place(b.sim, b.pos.x, b.pos.y); b.sim.player.dir = [1, 0];
  var eb = reviveEnemy(b.sim.enemies[0], b.pos.x + 6, b.pos.y);
  var fcast = b.sim.useAbility(1);
  check('Ледяное копьё: списано 18 Маны (100→82), КД 1.6', fcast === true && b.sim.player.resource === 82 &&
    Math.abs(b.sim.player.abilityCd[1] - 1.6) < 1e-9);
  step(b.sim, 0.26);
  check('Ледяное копьё: снаряд frost создан', b.sim.projectiles.length === 1 && b.sim.projectiles[0].kind === 'frost');
  guard = 0;
  while (b.sim.projectiles.length && guard++ < 240) b.sim.step(DT);
  check('лёд: 16 урона (20×0.8) — hp 45→29 и замедление 50% на 3 с',
    eb.hp === 29 && eb.slowT > 2.5 && eb.slowFactor === 0.5, 'hp=' + eb.hp + ' slowT=' + eb.slowT + ' factor=' + eb.slowFactor);
  // реальная скорость врага под замедлением: moveDur = 1/(speed×0.5)
  eb.state = 'pursue'; eb.stateT = 0; eb.repathT = 0; eb.path = null;
  var observed = false;
  for (var i = 0; i < 90; i++) {
    b.sim.step(DT);
    if (eb.moveT < 1 && eb.moveDur > 0) {
      observed = Math.abs(eb.moveDur - 1 / (Sim.BALANCE.ratnik.speed * 0.5)) < 1e-6;
      break;
    }
  }
  check('лёд: замедленный враг идёт со скоростью ×0.5 (moveDur ≈ 1/(1.7×0.5))', observed, 'moveDur=' + eb.moveDur);
  eb.slowT = 0.1;
  for (var j = 0; j < 12; j++) b.sim.step(DT);
  check('лёд: замедление истекает (slowT=0)', eb.slowT === 0, 'slowT=' + eb.slowT);

  // Молния: цепь до 3 целей
  var c = rowArena('m202-mage-chain', { classId: 'mage' }, 1);
  place(c.sim, c.pos.x, c.pos.y);
  var t1 = reviveEnemy(c.sim.enemies[0], c.pos.x + 2, c.pos.y);
  var t2 = reviveEnemy(c.sim.enemies[1], c.pos.x + 4, c.pos.y);
  var t3 = reviveEnemy(c.sim.enemies[2], c.pos.x + 5, c.pos.y);
  var t4 = c.sim.enemies[3] ? reviveEnemy(c.sim.enemies[3], c.pos.x + 6, c.pos.y) : null;
  if (t4) t4.hp = 45; else c.sim.enemies.push(t4 = { id: 303, kind: 'ratnik', x: c.pos.x + 6, y: c.pos.y, fromX: c.pos.x + 6, fromY: c.pos.y, moveT: 1, moveDur: 0, dir: [-1, 0], hp: 45, state: 'recover', stateT: -1000, telegraph: null, path: null, repathT: 0, hurtFlash: 0, dyingT: 0, slowT: 0, slowFactor: 1 });
  var lcast = c.sim.useAbility(2);
  check('Цепь молний: списано 30 Маны (100→70), КД 3', lcast === true && c.sim.player.resource === 70 &&
    Math.abs(c.sim.player.abilityCd[2] - 3) < 1e-9);
  step(c.sim, 0.3);
  check('Цепь молний: 3 цели — 20 / 15 / 11 урона (falloff 0.75), 4-я не задетa',
    t1.hp === 25 && t2.hp === 30 && t3.hp === 34 && t4.hp === 45,
    'hp=' + [t1.hp, t2.hp, t3.hp, t4.hp].join(','));
  check('Цепь молний: событие chainLightning (hits=3) и визуальный эффект',
    c.sim.events.some(function (ev) { return ev.type === 'chainLightning' && ev.hits === 3; }) &&
    c.sim.fx.some(function (f) { return f.kind === 'lightning'; }));

  // нет целей — каст не тратит ману
  var n = rowArena('m202-mage-empty', { classId: 'mage' }, 1);
  place(n.sim, n.pos.x, n.pos.y);
  check('Цепь молний без цели: каст запрещён, Мана не списана', n.sim.useAbility(2) === false && n.sim.player.resource === 100);

  // Регрессия (репорт игрока): цепь молний должна бить Ядро, когда свита мертва
  (function () {
    var sCore = Sim.createRun('m202-mage-chain-core', { classId: 'mage' });
    for (var ce = 0; ce < sCore.enemies.length; ce++) { sCore.enemies[ce].state = 'dead'; sCore.enemies[ce].hp = 0; }
    var ccore = sCore.core, cspot = null;
    var cdirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var ck = 0; ck < 4 && !cspot; ck++) {
      var ccx = ccore.x + cdirs[ck][0], ccy = ccore.y + cdirs[ck][1];
      if (Magic.ProcGen.isWalkable(sCore.map, ccx, ccy)) cspot = { x: ccx, y: ccy };
    }
    place(sCore, cspot.x, cspot.y); sCore.player.hp = 1e9;
    var ccast = sCore.useAbility(2);
    step(sCore, 0.3);
    check('Цепь молний бьёт Ядро (регрессия: раньше искала только врагов): каст, 20 урона (200→180)',
      ccast === true && ccore.hp === 180 && sCore.events.some(function (ev) { return ev.type === 'chainLightning'; }),
      'hp=' + ccore.hp);
  })();

  // Мана: реген и кап
  var r = rowArena('m202-mage-regen', { classId: 'mage' }, 1);
  place(r.sim, r.pos.x, r.pos.y);
  r.sim.player.resource = 50;
  step(r.sim, 1.0);
  check('Мана регенерирует: +6/с (50→56)', Math.abs(r.sim.player.resource - 56) < 0.15, 'mana=' + r.sim.player.resource);
  step(r.sim, 20);
  check('Мана не превышает максимум 100', r.sim.player.resource === 100, 'mana=' + r.sim.player.resource);
  var poor = rowArena('m202-mage-poor', { classId: 'mage' }, 1);
  place(poor.sim, poor.pos.x, poor.pos.y);
  poor.sim.player.resource = 5;
  check('Мало Маны: огненный шар не кастуется, ресурс не списан', poor.sim.useAbility(0) === false && poor.sim.player.resource === 5);
  check('после каста огненного шара КД блокирует повтор', (function () {
    var s = rowArena('m202-mage-cd', { classId: 'mage' }, 1); place(s.sim, s.pos.x, s.pos.y);
    return s.sim.useAbility(0) === true && s.sim.useAbility(0) === false;
  })());
})();

// ============ 6. Призыватель: волк, саламандра, зов стаи, стая атакует ============
(function () {
  var a = rowArena('m202-sum-wolf', { classId: 'summoner' }, 1);
  var sim = a.sim, p = a.pos;
  place(sim, p.x, p.y); sim.player.dir = [1, 0];
  var e = reviveEnemy(sim.enemies[0], p.x + 3, p.y);
  var cast = sim.useAbility(0);
  check('Призыв волка: 25 Маны (100→75), КД 3', cast === true && sim.player.resource === 75 &&
    Math.abs(sim.player.abilityCd[0] - 3) < 1e-9);
  step(sim, 0.3);
  check('Волк призван: 1 питомец, kind=wolf, урон 6 (=16×0.4)',
    sim.pets.length === 1 && sim.pets[0].kind === 'wolf' && sim.pets[0].damage === Math.round(16 * 0.4) &&
    sim.events.some(function (ev) { return ev.type === 'petSummoned' && ev.kind === 'wolf'; }),
    JSON.stringify(sim.pets[0] && { k: sim.pets[0].kind, d: sim.pets[0].damage }));
  check('Волк появился на свободной клетке рядом с героем',
    Math.abs(sim.pets[0].x - sim.player.x) + Math.abs(sim.pets[0].y - sim.player.y) === 1 ||
    Math.abs(sim.pets[0].fromX - sim.player.x) + Math.abs(sim.pets[0].fromY - sim.player.y) === 1);
  var hitsBefore = sim.events.filter(function (ev) { return ev.type === 'petHit'; }).length;
  step(sim, 1.5);
  var hitsAfter = sim.events.filter(function (ev) { return ev.type === 'petHit'; }).length;
  check('Волк сам атакует врага в радиусе (урон 6, КД 0.6): hp<45, есть petHit',
    e.hp < 45 && hitsAfter > hitsBefore, 'hp=' + e.hp + ' hits=' + hitsAfter);
  check('Волк бьёт по тайлам: враг потерял ровно 6×N hp', (45 - e.hp) % 6 === 0, 'dmg=' + (45 - e.hp));
  sim.pets[0].ttl = 0.05;
  step(sim, 0.1);
  check('Призванный волк исчезает по истечении времени жизни', sim.pets.length === 0 &&
    sim.events.some(function (ev) { return ev.type === 'petExpired' && ev.kind === 'wolf'; }));

  // Саламандра
  var b = rowArena('m202-sum-sala', { classId: 'summoner' }, 1);
  place(b.sim, b.pos.x, b.pos.y); b.sim.player.dir = [1, 0];
  var eb = reviveEnemy(b.sim.enemies[0], b.pos.x + 3, b.pos.y);
  var cast2 = b.sim.useAbility(1);
  check('Призыв саламандры: 30 Маны (100→70), КД 4', cast2 === true && b.sim.player.resource === 70 &&
    Math.abs(b.sim.player.abilityCd[1] - 4) < 1e-9);
  step(b.sim, 0.3);
  check('Саламандра призвана: kind=salamander, урон 10 (=16×0.65)',
    b.sim.pets.length === 1 && b.sim.pets[0].kind === 'salamander' && b.sim.pets[0].damage === Math.round(16 * 0.65),
    JSON.stringify(b.sim.pets[0] && { k: b.sim.pets[0].kind, d: b.sim.pets[0].damage }));
  step(b.sim, 1.5);
  check('Саламандра атакует врага (10 урона за удар)', eb.hp < 45 && (45 - eb.hp) % 10 === 0, 'hp=' + eb.hp);

  // Зов стаи
  var c = rowArena('m202-sum-pack', { classId: 'summoner' }, 1);
  place(c.sim, c.pos.x, c.pos.y); c.sim.player.dir = [1, 0];
  var pack = c.sim.useAbility(2);
  check('Зов стаи: 50 Маны (100→50), КД 12', pack === true && c.sim.player.resource === 50 &&
    Math.abs(c.sim.player.abilityCd[2] - 12) < 1e-9);
  step(c.sim, 0.3);
  var kinds = c.sim.pets.map(function (x) { return x.kind; }).sort().join(',');
  check('Зов стаи призывает и волка, и саламандру (2 питомца)', c.sim.pets.length === 2 && kinds === 'salamander,wolf', kinds);

  // лимит стаи 3
  c.sim.player.state = 'idle'; c.sim.player.abilityCd = [0, 0, 0]; c.sim.player.resource = 100;
  var addWolf = c.sim.useAbility(0);
  step(c.sim, 0.3);
  check('стая до 3 питомцев: третий волк призван', addWolf === true && c.sim.pets.length === 3, 'pets=' + c.sim.pets.length);
  c.sim.player.state = 'idle'; c.sim.player.abilityCd = [0, 0, 0]; c.sim.player.resource = 100;
  var over = c.sim.useAbility(0);
  check('лимит стаи: 4-й питомец не призывается, Мана не списана', over === false && c.sim.pets.length === 3 && c.sim.player.resource === 100);

  // урон питомцев растёт с уроном героя (экипировка)
  var d = rowArena('m202-sum-eq', { classId: 'summoner', mods: { damage: 5 } }, 1);
  place(d.sim, d.pos.x, d.pos.y);
  d.sim.useAbility(0); step(d.sim, 0.3);
  check('урон волка растёт от урона героя: (16+5)×0.4=8.4→8', d.sim.pets.length === 1 && d.sim.pets[0].damage === 8);

  // питомцы бьют Ядро (Призыватель может завершить портал стаей)
  var simC = Sim.createRun('m202-sum-core', { classId: 'summoner' });
  for (var i = 0; i < simC.enemies.length; i++) { simC.enemies[i].state = 'dead'; simC.enemies[i].hp = 0; }
  var core = simC.core, spot = null;
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (var k = 0; k < 4 && !spot; k++) {
    var cx = core.x + dirs[k][0], cy = core.y + dirs[k][1];
    if (Magic.ProcGen.isWalkable(simC.map, cx, cy)) spot = { x: cx, y: cy };
  }
  place(simC, spot.x, spot.y); simC.player.hp = 1e9;
  simC.useAbility(0); step(simC, 0.3);
  step(simC, 2.0);
  check('питомцы атакуют Ядро (hp Ядра < 200, событие petHit по Ядру)',
    core.hp < 200 && simC.events.some(function (ev) { return ev.type === 'petHit' && ev.targetId === core.id; }),
    'coreHp=' + core.hp + ' pets=' + simC.pets.length);

  // Регрессия (репорт игрока): враги далеко (дальше 9 тайлов) — волк всё равно идёт в бой,
  // а не стоит рядом с героем. Реальный уровень: игрок на входе, враги на другом конце карты.
  var hunt = Sim.createRun('m202-pet-hunt', { classId: 'summoner' });
  var huntDist = Math.min.apply(null, hunt.enemies.map(function (en) { return Math.abs(en.x - hunt.player.x) + Math.abs(en.y - hunt.player.y); }));
  hunt.useAbility(0);
  for (var h0 = 0; h0 < 20; h0++) hunt.step(DT);
  var huntWolf = hunt.pets[0];
  var huntStart = { x: huntWolf.x, y: huntWolf.y };
  var huntMoved = false, huntGuard = 0;
  while (huntGuard++ < 1500 && hunt.pets.length && !hunt.events.some(function (ev) { return ev.type === 'petHit'; })) {
    hunt.step(DT);
    if (huntWolf.x !== huntStart.x || huntWolf.y !== huntStart.y) huntMoved = true;
  }
  var huntHit = hunt.events.filter(function (ev) { return ev.type === 'petHit'; })[0];
  check('регрессия: враги дальше 9 тайлов (реальный уровень, dist=' + huntDist + ') — волк сам идёт к врагу и бьёт (petHit)',
    huntDist > 9 && huntMoved && !!huntHit && huntHit.kind === 'wolf',
    'dist=' + huntDist + ' moved=' + huntMoved + ' hit=' + (huntHit ? '@' + huntHit.t.toFixed(1) : 'нет') + ' t=' + hunt.time.toFixed(1));
})();

// ============ 7. Опыт в Sim и Run: убийства, запечатывание, смерть, уровень ============
(function () {
  var a = rowArena('m202-xp-kill', {}, 2);
  place(a.sim, a.pos.x, a.pos.y); a.sim.player.dir = [1, 0];
  var e = reviveEnemy(a.sim.enemies[0], a.pos.x + 1, a.pos.y, 5);
  a.sim.useAbility(0); step(a.sim, 0.3);
  check('убийство ратника: +6 опыта и +1 к счётчику убийств',
    a.sim.stats.xp === 6 && a.sim.stats.kills === 1 && (e.state === 'dying' || e.state === 'dead'),
    'xp=' + a.sim.stats.xp + ' kills=' + a.sim.stats.kills);

  var g = arena('m202-xp-guardian', {});
  var pos = findRow(g, 10);
  place(g, pos.x + 2, pos.y); g.player.dir = [1, 0];
  var guardE = g.enemies.filter(function (en) { return en.kind === 'guardian'; })[0];
  reviveEnemy(guardE, pos.x + 3, pos.y, 5);
  g.useAbility(0); step(g, 0.3);
  check('убийство Каменного стража: +20 опыта', g.stats.xp === 20, 'xp=' + g.stats.xp);

  var run = Run.create('m202-xp-seal');
  check('новый забег: герой 1 ур., xp=0, Воин', run.hero.level === 1 && run.hero.xp === 0 && run.hero.classId === 'warrior');
  run.enterPortal();
  run.level.stats.xp = 60;
  run.level.state = 'sealed';
  run.tick(1 / 60);
  check('запечатывание: опыт уровня (60) + бонус за портал (15) → xp 75, уровень 2',
    run.state === 'hub' && run.hero.xp === 75 && run.hero.level === 2, 'xp=' + run.hero.xp + ' lvl=' + run.hero.level);
  check('событие levelUp в логе забега', run.events.some(function (ev) { return ev.type === 'levelUp' && ev.level === 2; }));
  check('после уровня: хаб и следующий уровень видят новые статы (maxHp 110, урон 27)',
    run.hub.player.maxHp === 110 && run.hub.player.level === 2 &&
    run.hub.player.damage === C.damageAt('warrior', 2) + Loot.equipmentStats(run.hero.equipment).damage);
  var xpAfter = run.hero.xp;
  run.tick(0.5);
  check('опыт не начисляется повторно (xp неизменен)', run.hero.xp === xpAfter);
  run.enterPortal();
  check('следующий портал: герой 2 ур. в бою (maxHp 110, урон 27)',
    run.level.player.level === 2 && run.level.player.maxHp === 110 &&
    run.level.player.damage === C.damageAt('warrior', 2) + Loot.equipmentStats(run.hero.equipment).damage);
  check('герой в уровне — тот же класс, hp не выше нового максимума', run.level.player.classId === 'warrior' &&
    run.level.player.hp <= 110);

  // обратный выход переносит опыт
  var r2 = Run.create('m202-xp-exit');
  r2.enterPortal(); r2.level.stats.xp = 10;
  r2.exitReverse();
  check('обратный портал: опыт уровня (10) перенесён герою', r2.hero.xp === 10 && r2.hero.level === 1);

  // смерть переносит опыт; revive — полное hp нового уровня
  var r3 = Run.create('m202-xp-death');
  r3.enterPortal(); r3.level.stats.xp = 70;
  r3.level.killPlayer();
  var guard = 0;
  while (r3.state === 'level' && guard++ < 600) r3.tick(1 / 60);
  check('смерть: опыт 70 → уровень 2 сохранён за героем', r3.state === 'dead' && r3.hero.xp === 70 && r3.hero.level === 2);
  r3.revive();
  check('revive после уровня: hp = новый максимум 110, хаб 2 ур.', r3.state === 'hub' && r3.playerHp === 110 &&
    r3.hub.player.maxHp === 110 && r3.hub.player.level === 2 && r3.hero.level === 2);

  // профиль героя переносится в новый забег
  var r4 = Run.create('m202-xp-next', { hero: r3.hero });
  check('новый забег с hero: уровень/xp/класс переносятся', r4.hero.level === 2 && r4.hero.xp === 70 && r4.hero.classId === 'warrior' &&
    r4.hub.player.maxHp === 110);

  // выбор другого класса при новой игре: класс меняется, прогресс профиля остаётся
  var r5 = Run.create('m202-xp-next-mage', { hero: r3.hero, classId: 'mage' });
  check('Run.create({hero, classId}) — выбран новый класс, уровень/xp сохранены',
    r5.hero.classId === 'mage' && r5.hero.level === 2 && r5.hero.xp === 70 && r5.hub.player.classId === 'mage' &&
    r5.hub.player.maxHp === 82, 'hp=' + r5.hub.player.maxHp);
})();

// ============ 8. Сейв v7: класс и опыт; миграция v4→v7 ============
(function () {
  var run = Run.create('m202-save-mage', { classId: 'mage' });
  run.hero.xp = 60; run.hero.level = C.levelFromXp(60);
  run.hero.gold = 9;
  run.hero.equipment.weapon = { slot: 'weapon', rarity: 'magic', name: 'Тесак', portal: 1, value: 3 };
  var snap = Save.snapshot(run, 1234);
  check('снимок v7: schema 7, hero.classId=mage, xp=60, level=2, maxHp=82',
    snap.schema === 7 && Save.SCHEMA === 7 && snap.hero.classId === 'mage' && snap.hero.xp === 60 &&
    snap.hero.level === 2 && snap.hero.maxHp === 82, JSON.stringify(snap.hero));
  check('validate(snapshot) v7 без ошибок', Save.validate(snap).length === 0, Save.validate(snap).join(','));
  var mem = (function () { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); }, dump: function () { return m; } }; })();
  var w = Save.write(mem, run, 1234);
  var l = Save.load(mem);
  check('save v7 round-trip: ok, класс/опыт/золото/экипировка на месте', w.ok && l.status === 'ok' &&
    l.save.hero.classId === 'mage' && l.save.hero.xp === 60 && l.save.hero.level === 2 && l.save.hero.gold === 9 &&
    l.save.hero.equipment.weapon && l.save.hero.equipment.weapon.name === 'Тесак');
  var rr = Save.restore(l.save);
  check('restore v7: герой Маг 2 ур., xp 60', rr.hero.classId === 'mage' && rr.hero.level === 2 && rr.hero.xp === 60 &&
    rr.hub.player.classId === 'mage' && rr.hub.player.maxHp === 82);
  rr.enterPortal();
  check('после restore: вход в портал с классом Маг (Мана 100, maxHp 82, урон 22)',
    rr.level.player.classId === 'mage' && rr.level.player.resourceId === 'mana' && rr.level.player.resource === 100 &&
    rr.level.player.maxHp === 82 && rr.level.player.damage === 22 + Loot.equipmentStats(rr.hero.equipment).damage);
  check('после restore: заклинания Мага работают (fireball кастуется, Мана тратится)',
    rr.level.useAbility(0) === true && rr.level.player.resource === 88);

  // Валидация: неизвестный класс, отрицательный xp, несогласованный level
  var bad = JSON.parse(JSON.stringify(snap)); bad.hero.classId = 'paladin';
  check('validate отклоняет неизвестный класс', Save.validate(bad).indexOf('hero.classId') >= 0);
  bad = JSON.parse(JSON.stringify(snap)); bad.hero.xp = -1;
  check('validate отклоняет отрицательный опыт', Save.validate(bad).indexOf('hero.xp') >= 0);
  bad = JSON.parse(JSON.stringify(snap)); bad.hero.level = 5;
  check('validate отклоняет level, не соответствующий xp', Save.validate(bad).indexOf('hero.level') >= 0);

  // Миграция v4 → v7
  var v4 = {
    format: Save.FORMAT, schema: 4, savedAt: 1700000000000,
    hero: { classId: 'warrior', level: 2, hp: 55, maxHp: 100, gold: 12,
            equipment: { weapon: { slot: 'weapon', rarity: 'magic', name: 'Тесак', portal: 1, value: 3 }, armor: null, amulet: null } },
    run: { seed: 'v4-seed', state: 'hub', portal: 2, sealed: 1, visits: { '1': 1 }, time: 12.5,
           number: 1, infinite: false, kills: 4, recordBeaten: false },
    records: { best: { portals: 1, timeSec: 12.5, kills: 4 }, runs: 1 }
  };
  var rawV4 = JSON.stringify(v4);
  var st = (function () { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); }, dump: function () { return m; } }; })();
  st.setItem(Save.KEY, rawV4);
  var lv4 = Save.load(st);
  check('v4→v7: status ok, migratedFrom=4, schema=7', lv4.status === 'ok' && lv4.migratedFrom === 4 && lv4.save.schema === 7,
    'status=' + lv4.status + ' from=' + lv4.migratedFrom + ' err=' + (lv4.errors || []).join(','));
  check('v4→v7: уровень 2 → xp=60, maxHp=110; золото/экипировка/класс перенесены',
    lv4.save.hero.level === 2 && lv4.save.hero.xp === 60 && lv4.save.hero.maxHp === 110 &&
    lv4.save.hero.gold === 12 && lv4.save.hero.equipment.weapon.name === 'Тесак' && lv4.save.hero.classId === 'warrior');
  check('v4→v7: сырой v4 в magic.save.backup, основной ключ переписан в v7',
    st.getItem(Save.BACKUP_KEY) === rawV4 && JSON.parse(st.getItem(Save.KEY)).schema === 7);
  var rest4 = Save.restore(lv4.save);
  check('v4→v7 restore: герой 2 ур., xp 60, hp 55, хаб с maxHp 110',
    rest4.hero.level === 2 && rest4.hero.xp === 60 && rest4.playerHp === 55 && rest4.hub.player.maxHp === 110);
  var again = Save.load(st);
  check('v4→v7: повторная загрузка — ok без миграции', again.status === 'ok' && !again.migratedFrom && again.save.schema === 7);

  // v4 с неизвестным классом → по умолчанию Воин
  var badClass = JSON.parse(rawV4); badClass.hero.classId = 'paladin';
  var st2 = (function () { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); } }; })();
  st2.setItem(Save.KEY, JSON.stringify(badClass));
  var lv5 = Save.load(st2);
  check('v4→v7: неизвестный класс → Воин по умолчанию', lv5.status === 'ok' && lv5.save.hero.classId === 'warrior');

  // v4 с классом Маг (теоретический старый сейв) — класс сохраняется, maxHp пересчитан
  var mageV4 = JSON.parse(rawV4); mageV4.hero.classId = 'mage'; mageV4.hero.level = 1; mageV4.hero.hp = 60; mageV4.hero.maxHp = 100;
  var st3 = (function () { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); } }; })();
  st3.setItem(Save.KEY, JSON.stringify(mageV4));
  var lvm = Save.load(st3);
  check('v4→v7: класс mage сохраняется, xp 0, maxHp 75 (по классу)', lvm.status === 'ok' &&
    lvm.save.hero.classId === 'mage' && lvm.save.hero.xp === 0 && lvm.save.hero.maxHp === 75 && lvm.save.hero.hp === 60);
})();

// ============ 9. Каждый класс может пройти бой и запечатать портал ============
(function () {
  var O = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  ['warrior', 'mage', 'summoner'].forEach(function (cls) {
    var run = Run.create('m202-full-' + cls, { classId: cls });
    run.enterPortal();
    var sim = run.level;
    for (var i = 0; i < sim.enemies.length; i++) {
      var e = sim.enemies[i];
      if (Math.abs(e.x - sim.core.x) + Math.abs(e.y - sim.core.y) <= 3) { e.hp = 0; e.state = 'dead'; }
    }
    var spot = null;
    for (var k = 0; k < 4 && !spot; k++) {
      var x = sim.core.x + O[k][0], y = sim.core.y + O[k][1];
      if (!Magic.ProcGen.isWalkable(sim.map, x, y)) continue;
      var free = true;
      for (var j = 0; j < sim.enemies.length; j++) {
        var en = sim.enemies[j];
        if (en.state !== 'dead' && en.state !== 'dying' && en.x === x && en.y === y) free = false;
      }
      if (free) spot = { x: x, y: y, dir: [-O[k][0], -O[k][1]] };
    }
    if (!spot) { check(cls + ': бой до запечатывания (есть клетка у Ядра)', false, 'no spot'); return; }
    place(sim, spot.x, spot.y);
    sim.player.hp = 1000;
    var guard = 0, casts = 0;
    while (sim.state === 'playing' && guard++ < 6000) {
      sim.player.dir = spot.dir;
      var used = false;
      for (var s = 0; s < 3; s++) { if (sim.useAbility(s)) { used = true; casts++; break; } }
      if (!used) sim.inputAttack();
      for (var q = 0; q < 10 && sim.state === 'playing'; q++) sim.step(DT);
    }
    var g = 0;
    while (run.state === 'level' && g++ < 10000) run.tick(DT);
    check(cls + ': бой до запечатывания портала (класс проходит портал, xp/уровень начислены)',
      run.state === 'hub' && run.sealed === 1 && run.portal === 2 && run.hero.xp >= 15 && casts > 0,
      'sim=' + sim.state + ' run=' + run.state + ' casts=' + casts + ' xp=' + run.hero.xp);
  });
})();

// ============ 10. Детерминизм и отсутствие Math.random ============
(function () {
  function scenario() {
    var a = rowArena('m202-det', { classId: 'mage' }, 1);
    place(a.sim, a.pos.x, a.pos.y); a.sim.player.dir = [1, 0];
    var e = reviveEnemy(a.sim.enemies[0], a.pos.x + 4, a.pos.y);
    a.sim.useAbility(0);
    for (var i = 0; i < 40; i++) a.sim.step(DT);
    return { hp: e.hp, xp: a.sim.stats.xp, proj: a.sim.projectiles.length, px: a.sim.player.x };
  }
  var x = scenario(), y = scenario();
  check('детерминизм: одинаковый сид+класс+действия → одинаковый результат', JSON.stringify(x) === JSON.stringify(y), JSON.stringify(x));
  check('детерминизм: другой сид → другая карта', Sim.createRun('m202-det-other', { classId: 'mage' }).map.seed !==
    Sim.createRun('m202-det', { classId: 'mage' }).map.seed);
  var fs = require('fs');
  var classesSrc = fs.readFileSync(__dirname + '/../js/classes.js', 'utf8');
  var simSrc = fs.readFileSync(__dirname + '/../js/sim.js', 'utf8');
  check('в classes.js нет Math.random', classesSrc.indexOf('Math.random') < 0);
  check('в sim.js нет Math.random', simSrc.indexOf('Math.random') < 0);
})();

console.log(failures === 0 ? '\nALL CLASS CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
