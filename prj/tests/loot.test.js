/* Проверки M2-01: лут (3 слота, 4 редкости), детерминизм, рост силы от портала,
   автоэкипировка лучшего/продажа в золото, бонусы в бою (урон/броня/крит),
   интеграция в забег (запечатывание), сейв v4 (золото/экипировка).
   Запуск: node prj/tests/loot.test.js */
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
var Loot = Magic.Loot, Run = Magic.Run, Save = Magic.Save, Sim = Magic.Sim;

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
    if (Math.abs(e.x - sim.core.x) + Math.abs(e.y - sim.core.y) <= 3) { e.hp = 0; e.state = 'dead'; }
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
function memStorage() {
  var map = {};
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; }
  };
}
function bestOf(items, slot) {
  var best = null;
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (it.slot !== slot) continue;
    if (!best || Loot.isBetter(it, best)) best = it;
  }
  return best;
}

// ============ 1. Формулы: редкости, сила, веса, размер дропа ============
(function () {
  check('3 слота и 4 редкости по ТЗ', JSON.stringify(Loot.SLOTS) === '["weapon","armor","amulet"]' &&
    JSON.stringify(Loot.RARITIES) === '["common","magic","rare","legendary"]');
  var monotonic = true, pos = true;
  Loot.SLOTS.forEach(function (slot) {
    Loot.RARITIES.forEach(function (rar) {
      for (var n = 1; n <= 7; n++) {
        var v = Loot.valueFor(slot, rar, n);
        if (!(v > 0)) pos = false;
        if (n < 7 && !(Loot.valueFor(slot, rar, n + 1) >= v)) monotonic = false;
      }
      if (!(Loot.valueFor(slot, rar, 5) > Loot.valueFor(slot, rar, 1))) monotonic = false;
    });
  });
  check('valueFor: все бонусы >0; растут с номером портала (1→7)', pos && monotonic);
  var orderOk = true;
  Loot.SLOTS.forEach(function (slot) {
    for (var n = 1; n <= 5; n++) {
      var vc = Loot.valueFor(slot, 'common', n), vm = Loot.valueFor(slot, 'magic', n),
          vr = Loot.valueFor(slot, 'rare', n), vl = Loot.valueFor(slot, 'legendary', n);
      if (!(vc < vm && vm < vr && vr < vl)) orderOk = false;
    }
  });
  check('valueFor: редкость сильнее (common<magic<rare<legendary) на порталах 1–5', orderOk,
    'w5: ' + [0, 1, 2, 3].map(function (i) { return Loot.valueFor('weapon', Loot.RARITIES[i], 5); }).join('/'));
  check('бонусы слотов: weapon→damage, armor→armor, amulet→crit',
    Loot.SLOT_STAT.weapon === 'damage' && Loot.SLOT_STAT.armor === 'armor' && Loot.SLOT_STAT.amulet === 'crit');

  var weightsOk = true, desc = true, asc = true;
  for (var p = 1; p <= 12; p++) {
    var w = Loot.rarityWeights(p);
    var sum = w.common + w.magic + w.rare + w.legendary;
    if (sum !== 100 || w.common < 0 || w.legendary < 0) weightsOk = false;
    if (p === 1) { desc = w.common; asc = w.legendary; }
  }
  var w1 = Loot.rarityWeights(1), w5 = Loot.rarityWeights(5), w10 = Loot.rarityWeights(10);
  check('веса редкостей: сумма 100 для порталов 1..12', weightsOk);
  check('веса редкостей: common уменьшается, legendary растёт (п.1→5→10)', w1.common > w5.common && w5.common > w10.common &&
    w1.legendary < w5.legendary && w5.legendary < w10.legendary,
    JSON.stringify({ p1: w1, p5: w5, p10: w10 }));

  check('bundleCount: 2,2,3,3,4,4,5 для порталов 1..7',
    [1, 2, 3, 4, 5, 6, 7].map(Loot.bundleCount).join(',') === '2,2,3,3,4,4,5',
    [1, 2, 3, 4, 5, 6, 7].map(Loot.bundleCount).join(','));
})();

// ============ 2. Генерация: детерминизм, валидность, распределение ============
(function () {
  var a = Loot.generateBundle('loot-seed', 1);
  var b = Loot.generateBundle('loot-seed', 1);
  var c = Loot.generateBundle('other-seed', 1);
  var d = Loot.generateBundle('loot-seed', 2);
  check('generateBundle детерминирован (один сид+портал → одинаковые предметы)', JSON.stringify(a) === JSON.stringify(b));
  check('другой сид → другой набор', JSON.stringify(a) !== JSON.stringify(c));
  check('другой портал → другой набор/portal', JSON.stringify(a) !== JSON.stringify(d) && d.every(function (it) { return it.portal === 2; }));
  var valid = a.length === Loot.bundleCount(1);
  a.forEach(function (it) {
    if (Loot.SLOTS.indexOf(it.slot) < 0) valid = false;
    if (Loot.RARITIES.indexOf(it.rarity) < 0) valid = false;
    if (typeof it.name !== 'string' || !it.name) valid = false;
    if (it.portal !== 1) valid = false;
    if (it.value !== Loot.valueFor(it.slot, it.rarity, 1)) valid = false;
  });
  check('все предметы валидны (slot/rarity/name/portal/value), длина = bundleCount', valid, JSON.stringify(a));

  // распределение редкостей: на портале 5 доля rare+legendary выше, чем на 1
  var hi1 = 0, hi5 = 0, tot1 = 0, tot5 = 0, val1 = 0, val5 = 0;
  for (var s = 0; s < 400; s++) {
    var x1 = Loot.generateBundle('dist-' + s, 1), x5 = Loot.generateBundle('dist-' + s, 5);
    x1.forEach(function (it) { tot1++; if (it.rarity === 'rare' || it.rarity === 'legendary') hi1++; val1 += it.value; });
    x5.forEach(function (it) { tot5++; if (it.rarity === 'rare' || it.rarity === 'legendary') hi5++; val5 += it.value; });
  }
  check('распределение: доля rare+legendary на портале 5 выше, чем на 1', hi5 / tot5 > hi1 / tot1,
    (hi1 / tot1).toFixed(3) + ' → ' + (hi5 / tot5).toFixed(3));
  check('средняя суммарная сила предметов портала 5 выше портала 1', val5 / 400 > val1 / 400,
    (val1 / 400).toFixed(1) + ' → ' + (val5 / 400).toFixed(1));

  var equalRng = Magic.RNG.makeRng('same');
  var equalRng2 = Magic.RNG.makeRng('same');
  check('rollRarity детерминирован по RNG', Loot.rollRarity(equalRng, 3) === Loot.rollRarity(equalRng2, 3));
})();

// ============ 3. Сравнение предметов и цена продажи ============
(function () {
  var weak = { slot: 'weapon', rarity: 'common', name: 'x', portal: 1, value: 3 };
  var strong = { slot: 'weapon', rarity: 'magic', name: 'y', portal: 1, value: 5 };
  var tieCommon = { slot: 'weapon', rarity: 'common', name: 'z', portal: 1, value: 5 };
  var tieRare = { slot: 'weapon', rarity: 'rare', name: 'w', portal: 1, value: 5 };
  check('isBetter: больше value → лучше', Loot.isBetter(strong, weak) === true && Loot.isBetter(weak, strong) === false);
  check('isBetter: при равенстве value выше редкость', Loot.isBetter(tieRare, tieCommon) === true && Loot.isBetter(tieCommon, tieRare) === false);
  check('isBetter: null заменяется любым предметом', Loot.isBetter(weak, null) === true && Loot.isBetter(null, weak) === false);
  check('salvageValue: база по редкости (common 2, magic 5, rare 11, legendary 25 на п.1)',
    Loot.salvageValue(weak) === 2 && Loot.salvageValue(strong) === 5 &&
    Loot.salvageValue({ rarity: 'rare', portal: 1 }) === 11 && Loot.salvageValue({ rarity: 'legendary', portal: 1 }) === 25);
  check('salvageValue растёт с порталом (common: п.1=2, п.3=3, п.5=4)',
    Loot.salvageValue({ rarity: 'common', portal: 1 }) === 2 && Loot.salvageValue({ rarity: 'common', portal: 3 }) === 3 &&
    Loot.salvageValue({ rarity: 'common', portal: 5 }) === 4);
})();

// ============ 4. applySealLoot: лучшее надевается, лишнее → золото ============
(function () {
  var seed = 'apply-seed';
  var hero = { classId: 'warrior', level: 1, gold: 7, equipment: Loot.emptyEquipment() };
  var res = Loot.applySealLoot(hero, seed, 3);   // портал 3 → 3 предмета
  check('applySealLoot: вернул items/equipped/salvaged/gold', Array.isArray(res.items) && res.items.length === Loot.bundleCount(3) &&
    Array.isArray(res.equipped) && Array.isArray(res.salvaged));
  var okEq = true;
  Loot.SLOTS.forEach(function (slot) {
    var best = bestOf(res.items, slot);
    if (best) { if (!hero.equipment[slot] || hero.equipment[slot].value !== best.value || hero.equipment[slot].rarity !== best.rarity) okEq = false; }
    else if (hero.equipment[slot] !== null) okEq = false;
  });
  check('автоэкипировка: в каждом слоте надет лучший предмет из добычи', okEq, JSON.stringify(hero.equipment));
  var expectGold = 7;
  res.salvaged.forEach(function (it) { expectGold += Loot.salvageValue(it); });
  check('лишние предметы проданы: hero.gold = 7 + сумма salvage', hero.gold === expectGold && hero.gold === 7 + res.gold,
    'gold=' + hero.gold + ' expect=' + expectGold);
  check('все предметы либо надеты, либо проданы (учёт без потерь)',
    res.equipped.length + res.salvaged.length === res.items.length &&
    res.equipped.every(function (it) { return hero.equipment[it.slot] === it; }));

  // повторное применение того же набора: не улучшает экипировку, всё уходит в золото
  var goldBefore = hero.gold;
  var eqBefore = JSON.stringify(hero.equipment);
  var res2 = Loot.applySealLoot(hero, seed, 3);
  check('повтор того же дропа: экипировка не меняется (равное не лучше), всё продано в золото',
    JSON.stringify(hero.equipment) === eqBefore && res2.equipped.length === 0 &&
    hero.gold === goldBefore + res2.gold && res2.salvaged.length === res2.items.length);

  // слабый предмет в слоте заменяется более сильным, старый — в продажу
  var probe = Loot.generateBundle(seed, 3)[0];
  var weak = { slot: probe.slot, rarity: 'common', name: 'Старьё', portal: 1, value: 0.1 };
  var hero2 = { classId: 'warrior', level: 1, gold: 0, equipment: Loot.emptyEquipment() };
  hero2.equipment[probe.slot] = weak;
  var r2 = Loot.applySealLoot(hero2, seed, 3);
  check('замена: лучший предмет в слоте надет, слабый старый ушёл в salvaged(+золото)',
    hero2.equipment[probe.slot] && hero2.equipment[probe.slot] !== weak &&
    r2.salvaged.some(function (it) { return it === weak; }) &&
    r2.gold >= Loot.salvageValue(weak) && hero2.gold === r2.gold);
})();

// ============ 5. Бонусы экипировки в sim: урон, броня, крит ============
(function () {
  var heroEq = {
    weapon: { slot: 'weapon', rarity: 'common', name: 'Меч', portal: 1, value: 5 },
    armor: { slot: 'armor', rarity: 'common', name: 'Броня', portal: 1, value: 3 },
    amulet: { slot: 'amulet', rarity: 'common', name: 'Амулет', portal: 1, value: 4.5 }
  };
  var stats = Loot.equipmentStats(heroEq);
  check('equipmentStats суммирует бонусы слотов: damage 5, armor 3, crit 4.5',
    stats.damage === 5 && stats.armor === 3 && stats.crit === 4.5, JSON.stringify(stats));
  var zero = Loot.equipmentStats(Loot.emptyEquipment());
  check('пустая экипировка → damage/armor/crit = 0', zero.damage === 0 && zero.armor === 0 && zero.crit === 0);

  // броня: плоское снижение получаемого урона (мин. 1)
  var armored = Sim.createRun('armor-check', { mods: { armor: 3 } });
  armored.killPlayer(15);
  check('броня 3: урон 15 снижен до 12 (hp 100→88)', armored.player.hp === 88, 'hp=' + armored.player.hp);
  var noArmor = Sim.createRun('armor-check2', {});
  noArmor.killPlayer(15);
  check('без брони: урон 15 без изменений (hp 85) — старые тесты совместимы', noArmor.player.hp === 85);
  var heavy = Sim.createRun('armor-check3', { mods: { armor: 999 } });
  heavy.killPlayer(15);
  check('броня не может сделать урон меньше 1 (hp 99)', heavy.player.hp === 99);

  // урон: +5 к урону, крит 100% → двойной удар (60 по Ядру вместо 25)
  function firstHitDamage(mods) {
    var s = Sim.createRun('dmg-check', { mods: mods });
    var spot = clearAroundCore(s);
    if (!spot) return null;
    place(s, spot.x, spot.y);
    s.player.hp = 1e9;
    s.player.dir = spot.dir;
    s.inputAttack();
    var g = 0;
    while (g++ < 120 && s.core.hp === 200 && s.state === 'playing') s.step(1 / 60);
    return 200 - s.core.hp;
  }
  check('урон: базовый удар 25 (без экипировки)', firstHitDamage({}) === 25);
  check('оружие +5: удар 30 без крита', firstHitDamage({ damage: 5 }) === 30);
  check('крит 100% + оружие +5: удар 60 (×2 от 30)', firstHitDamage({ damage: 5, crit: 100 }) === 60);

  // через Run: экипировка героя попадает в уровень
  var run = Run.create('run-mods');
  run.hero.equipment.weapon = heroEq.weapon;
  run.hero.equipment.armor = heroEq.armor;
  run.hero.equipment.amulet = heroEq.amulet;
  var ok = enterPortalViaWalk(run);
  check('Run.enterPortal пробрасывает бонусы экипировки в sim (damage 30, armor 3, crit 4.5)',
    ok && run.level.player.damage === 30 && run.level.player.armor === 3 && run.level.player.crit === 4.5,
    JSON.stringify({ d: run.level.player.damage, a: run.level.player.armor, c: run.level.player.crit }));
})();

// ============ 6. Интеграция в забег: запечатывание выдаёт лут, пишет в run.hero, лог ============
(function () {
  var run = Run.create('loot-run');
  check('новый забег: hero { gold:0, equipment null×3, classId warrior, level 1 }',
    run.hero.classId === 'warrior' && run.hero.level === 1 && run.hero.gold === 0 &&
    JSON.stringify(run.hero.equipment) === '{"weapon":null,"armor":null,"amulet":null}');
  enterPortalViaWalk(run);
  sealCurrentPortal(run);
  check('после запечатывания №1: state=hub, portal=2; есть lastLoot из 2 предметов',
    run.state === 'hub' && run.portal === 2 && run.lastLoot && run.lastLoot.items.length === Loot.bundleCount(1) &&
    run.lastLoot.items.every(function (it) { return it.portal === 1; }));
  check('золото/экипировка героя обновлены запечатыванием (gold = gold результата)',
    run.hero.gold === run.lastLoot.gold && run.hero.gold >= 0 && run.events.some(function (e) { return e.type === 'loot' && e.portal === 1; }));
  check('лучший предмет каждого слота надет после запечатывания', (function () {
    for (var i = 0; i < Loot.SLOTS.length; i++) {
      var slot = Loot.SLOTS[i], best = bestOf(run.lastLoot.items, slot);
      if (best && (!run.hero.equipment[slot] || run.hero.equipment[slot].value !== best.value)) return false;
    }
    return true;
  })());

  // герой переносится в новый забег (золото/экипировка)
  var goldAfter = run.hero.gold;
  var eqAfter = JSON.stringify(run.hero.equipment);
  var run2 = Run.create('loot-run-next', { hero: run.hero });
  check('новый забег с {hero} сохраняет золото и экипировку (клон, без общей ссылки)',
    run2.hero.gold === goldAfter && JSON.stringify(run2.hero.equipment) === eqAfter && run2.hero !== run.hero);
  check('клонирование hero: мутация run2.hero не меняет run.hero', (function () {
    run2.hero.gold += 100;
    return run.hero.gold === goldAfter;
  })());
})();

// ============ 7. Сейв v4: золото и экипировка переживают save→load→restore ============
(function () {
  var storage = memStorage();
  var run = Run.create('loot-save');
  Save.attach(run, storage);
  enterPortalViaWalk(run);
  sealCurrentPortal(run);
  var l = Save.load(storage);
  check('автосейв после запечатывания: schema 6, hero.gold/equipment записаны',
    l.status === 'ok' && l.save.schema === 6 && l.save.hero.gold === run.hero.gold &&
    JSON.stringify(l.save.hero.equipment) === JSON.stringify(run.hero.equipment),
    JSON.stringify(l.save.hero));
  var restored = Save.restore(l.save);
  check('restore: золото и экипировка восстановлены; бонусы применяются при входе в портал',
    restored.hero.gold === run.hero.gold && JSON.stringify(restored.hero.equipment) === JSON.stringify(run.hero.equipment) &&
    restored.portal === 1 && restored.sealed === 0);
  enterPortalViaWalk(restored);
  var stats = Loot.equipmentStats(restored.hero.equipment);
  check('restore → enterPortal: player.damage/armor/crit = база + бонусы восстановленной экипировки',
    restored.level.player.damage === Sim.BALANCE.player.damage + stats.damage &&
    restored.level.player.armor === stats.armor && restored.level.player.crit === stats.crit,
    JSON.stringify(stats));

  // ручная экипировка: validate/snapshot round-trip
  var h2 = Run.create('loot-save-2');
  h2.hero.gold = 123;
  h2.hero.equipment.weapon = { slot: 'weapon', rarity: 'legendary', name: 'Палаш', portal: 4, value: 22 };
  h2.hero.equipment.amulet = { slot: 'amulet', rarity: 'rare', name: 'Осколок амулета', portal: 3, value: 7.3 };
  var snap = Save.snapshot(h2, 777);
  check('снимок с экипировкой валиден', Save.validate(snap).length === 0, Save.validate(snap).join(','));
  var s2 = memStorage(); Save.write(s2, h2, 777); var l2 = Save.load(s2);
  check('round-trip: saved/loaded hero.gold/equipment идентичны', l2.status === 'ok' &&
    JSON.stringify(l2.save.hero) === JSON.stringify(snap.hero), JSON.stringify(l2.save && l2.save.hero));
  var bad = JSON.parse(JSON.stringify(snap)); bad.hero.equipment.weapon.slot = 'armor';
  check('validate отклоняет предмет не в своём слоте', Save.validate(bad).indexOf('hero.equipment.weapon.slot') >= 0);
  var badGold = JSON.parse(JSON.stringify(snap)); badGold.hero.gold = -1;
  check('validate отклоняет отрицательное золото', Save.validate(badGold).indexOf('hero.gold') >= 0);
})();

console.log(failures === 0 ? '\nALL LOOT CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
