/* Проверки M2-04: могила, зелья, пояс, алтарь, сейв v7 и миграция v5→v7.
   Запуск: node prj/tests/grave.test.js */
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
var Run = Magic.Run, Save = Magic.Save, Econ = Magic.Economy, Loot = Magic.Loot, Classes = Magic.Classes;

var failures = 0, checks = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
function memStorage() {
  var map = {};
  var api = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; }
  };
  return api;
}
function mkItem(slot, rarity, portal, name) {
  rarity = rarity || 'common'; portal = portal || 1;
  return { slot: slot, rarity: rarity, name: name || ('Тест-' + slot), portal: portal, value: Loot.valueFor(slot, rarity, portal) };
}
// Гибель: enterPortal → killPlayer → тикать до state=dead (как в run.tick).
function die(run) {
  if (run.state === 'hub') run.enterPortal();
  if (run.state !== 'level' || !run.level) return false;
  run.level.killPlayer();
  var guard = 0;
  while (run.state === 'level' && guard++ < 600) run.tick(1 / 60);
  return run.state === 'dead';
}
function allNull(eq) { return !eq.weapon && !eq.armor && !eq.amulet; }

// ============ 1. Числа экономики ============
(function () {
  check('экономика: пояс 3, цена 10 золота, лечение 35% maxHp (черновик)',
    Econ.CONFIG.BELT_MAX === 3 && Econ.CONFIG.POTION_PRICE === 10 && Econ.CONFIG.POTION_HEAL_FRAC === 0.35,
    JSON.stringify(Econ.CONFIG));
  check('potionHeal: 100→35, 75→26, 85→30, минимум 1',
    Econ.potionHeal(100) === 35 && Econ.potionHeal(75) === 26 && Econ.potionHeal(85) === 30 && Econ.potionHeal(1) === 1,
    [Econ.potionHeal(100), Econ.potionHeal(75), Econ.potionHeal(85), Econ.potionHeal(1)].join(','));
  var run = Run.create('m204-fresh');
  check('новый герой: potions=0, grave=null', run.hero.potions === 0 && run.grave === null,
    'potions=' + run.hero.potions + ' grave=' + JSON.stringify(run.grave));
})();

// ============ 2. Покупка зелья у алтаря, списание золота, лимит пояса, автосейв ============
(function () {
  var storage = memStorage();
  var run = Run.create('m204-buy');
  Save.attach(run, storage);
  run.hero.gold = 25;
  var r1 = run.buyPotion();
  check('покупка: 25→15 золота, пояс 0→1, событие potionBought',
    r1.ok === true && run.hero.gold === 15 && run.hero.potions === 1 &&
    run.events.some(function (e) { return e.type === 'potionBought' && e.price === 10; }),
    JSON.stringify(r1));
  var saved = Save.load(storage);
  check('автосейв покупки: в хранилище hero.potions=1, hero.gold=15',
    saved.status === 'ok' && saved.save.hero.potions === 1 && saved.save.hero.gold === 15,
    saved.status === 'ok' ? JSON.stringify({ p: saved.save.hero.potions, g: saved.save.hero.gold }) : saved.status);
  var r2 = run.buyPotion();
  check('вторая покупка: 15→5 золота, пояс 1→2', r2.ok === true && run.hero.gold === 5 && run.hero.potions === 2);
  var r3 = run.buyPotion();
  check('не хватает золота: отказ noGold, золото/пояс не меняются',
    r3.ok === false && r3.reason === 'noGold' && run.hero.gold === 5 && run.hero.potions === 2, JSON.stringify(r3));
  run.hero.gold = 100;
  run.buyPotion();
  check('пояс достигает лимита 3', run.hero.potions === 3 && run.hero.gold === 90,
    'p=' + run.hero.potions + ' g=' + run.hero.gold);
  var r4 = run.buyPotion();
  check('пояс полон: отказ beltFull, золото не списывается', r4.ok === false && r4.reason === 'beltFull' && run.hero.gold === 90 && run.hero.potions === 3,
    JSON.stringify(r4));
  run.enterPortal();
  var r5 = run.buyPotion();
  check('покупка вне хаба (в уровне) запрещена: notHub', r5.ok === false && r5.reason === 'notHub');
})();

// ============ 3. Использование зелья: лечит 35% maxHp, не выше maxHp, не тратит впустую ============
(function () {
  var storage = memStorage();
  var run = Run.create('m204-use');
  Save.attach(run, storage);
  run.hero.potions = 2;
  run.enterPortal();
  run.level.player.hp = 40;                       // maxHp воина 100
  var u1 = run.usePotion();
  check('зелье: 40+35=75 HP, пояс 2→1, событие potionUsed',
    u1.ok === true && u1.healed === 35 && run.level.player.hp === 75 && run.hero.potions === 1 &&
    run.events.some(function (e) { return e.type === 'potionUsed' && e.healed === 35; }),
    JSON.stringify(u1));
  var sa = Save.load(storage);
  check('автосейв после зелья: hero.hp=75, hero.potions=1',
    sa.status === 'ok' && sa.save.hero.hp === 75 && sa.save.hero.potions === 1);
  var u2 = run.usePotion();                       // 75 + 35 → кламп 100
  check('зелье не лечит выше maxHp: 75→100 (healed=25), пояс 1→0',
    u2.ok === true && run.level.player.hp === 100 && u2.healed === 25 && run.hero.potions === 0,
    JSON.stringify(u2));
  var u3 = run.usePotion();
  check('пустой пояс: отказ empty, HP не меняется', u3.ok === false && u3.reason === 'empty' && run.level.player.hp === 100);
  run.hero.potions = 1;
  var u4 = run.usePotion();
  check('полное HP: зелье не тратится (full)', u4.ok === false && u4.reason === 'full' && run.hero.potions === 1 && run.level.player.hp === 100,
    JSON.stringify(u4));
  run.level.player.hp = run.level.player.maxHp - 5;
  var u5 = run.usePotion();
  check('зелье у maxHp лечит только недостающее (5) и тратит 1',
    u5.ok === true && u5.healed === 5 && run.level.player.hp === run.level.player.maxHp && run.hero.potions === 0);
  // хаб: зелье тоже работает и обновляет run.playerHp
  var hubRun = Run.create('m204-use-hub');
  hubRun.hero.potions = 1;
  hubRun.playerHp = 40; hubRun.hub.player.hp = 40;
  var uh = hubRun.usePotion();
  check('зелье в хабе: 40→75, run.playerHp=75, hub.player.hp=75',
    uh.ok === true && hubRun.hub.player.hp === 75 && hubRun.playerHp === 75 && hubRun.hero.potions === 0,
    JSON.stringify({ hp: hubRun.hub.player.hp, playerHp: hubRun.playerHp }));
})();

// ============ 4. Смерть: снаряжение на могиле у портала гибели; вещи не пропадают ============
(function () {
  var storage = memStorage();
  var run = Run.create('m204-death');
  Save.attach(run, storage);
  run.hero.gold = 50; run.hero.potions = 2;
  Classes.addXp(run.hero, 60);                    // 2-й уровень (xp 60), maxHp 110
  var weapon = mkItem('weapon', 'rare', 2, 'Меч-свидетеля');
  var armor = mkItem('armor', 'common', 1, 'Кольчуга-свидетеля');
  run.hero.equipment.weapon = weapon; run.hero.equipment.armor = armor; run.hero.equipment.amulet = null;
  run.portal = 3; run.sealed = 2;
  var okDie = die(run);
  check('гибель на портале №3: state=dead, portal=3', okDie && run.state === 'dead' && run.portal === 3);
  check('могила создана: portal=3, на ней weapon+armor (2 предмета), amulet=null',
    !!run.grave && run.grave.portal === 3 && run.grave.equipment.weapon === weapon &&
    run.grave.equipment.armor === armor && run.grave.equipment.amulet === null,
    JSON.stringify(run.grave));
  check('надетое снаряжение снято с героя (equipment пуст)', allNull(run.hero.equipment));
  check('уровень/опыт/золото/зелья сохранены: level=2, xp=60, gold=50, potions=2',
    run.hero.level === 2 && run.hero.xp === 60 && run.hero.gold === 50 && run.hero.potions === 2,
    JSON.stringify({ l: run.hero.level, xp: run.hero.xp, g: run.hero.gold, p: run.hero.potions }));
  check('событие graveCreated (portal 3, items 2)',
    run.events.some(function (e) { return e.type === 'graveCreated' && e.portal === 3 && e.items === 2; }));

  var sd = Save.load(storage);
  check('автосейв смерти: grave в снимке (portal 3, 2 предмета), hero.equipment пуст, gold/potions/xp на месте',
    sd.status === 'ok' && sd.save.run.state === 'dead' && sd.save.run.grave && sd.save.run.grave.portal === 3 &&
    !!sd.save.run.grave.equipment.weapon && !!sd.save.run.grave.equipment.armor && allNull(sd.save.hero.equipment) &&
    sd.save.hero.gold === 50 && sd.save.hero.potions === 2 && sd.save.hero.xp === 60 && sd.save.hero.level === 2,
    sd.status === 'ok' ? JSON.stringify({ grave: sd.save.run.grave && sd.save.run.grave.portal, g: sd.save.hero.gold, p: sd.save.hero.potions }) : sd.status);

  check('revive: портал №1, прогресс сброшен, могила сохраняется',
    run.revive() === true && run.state === 'hub' && run.portal === 1 && run.sealed === 0 &&
    !!run.grave && run.grave.portal === 3 && run.hub.grave === run.grave);
  var locked = run.reclaimGrave();
  check('до повторного дохода до портала №3 вещи не вернуть (locked, portal=3)',
    locked.ok === false && locked.reason === 'locked' && locked.portal === 3 && allNull(run.hero.equipment),
    JSON.stringify(locked));
  run.portal = 3;                                  // снова дошли до портала гибели
  var rec = run.reclaimGrave();
  check('после возврата к порталу №3: вещи возвращаются (weapon, armor), могила пустеет, золото не меняется',
    rec.ok === true && rec.returned === 2 && rec.gold === 0 && run.hero.equipment.weapon === weapon &&
    run.hero.equipment.armor === armor && run.grave === null && run.hub.grave === null && run.hero.gold === 50,
    JSON.stringify(rec));
  check('событие graveLooted (portal 3, returned 2)', run.events.some(function (e) {
    return e.type === 'graveLooted' && e.portal === 3 && e.returned === 2;
  }));
  var again = run.reclaimGrave();
  check('повторно забрать нечего (noGrave)', again.ok === false && again.reason === 'noGrave');
  var sv2 = Save.load(storage);
  check('после возврата вещей автосейв: grave=null, hero.equipment восстановлен',
    sv2.status === 'ok' && sv2.save.run.grave === null && !!sv2.save.hero.equipment.weapon && !!sv2.save.hero.equipment.armor);
})();

// ============ 5. Новая смерть с вещами заменяет старую могилу; смерть без вещей — не трогает ============
(function () {
  var run = Run.create('m204-replace');
  var oldWeapon = mkItem('weapon', 'magic', 1);
  run.hero.equipment.weapon = oldWeapon;
  run.portal = 2; run.sealed = 1;
  die(run);
  check('первая могила: portal=2 с oldWeapon', !!run.grave && run.grave.portal === 2 && run.grave.equipment.weapon === oldWeapon);
  run.revive();

  var newArmor = mkItem('armor', 'legendary', 2);
  run.hero.equipment.armor = newArmor;            // старый grave ещё существует
  die(run);                                       // после revive portal=1 → смерть на портале №1
  check('новая смерть с вещами заменяет могилу: portal=1, только новая броня (старый меч потерян)',
    !!run.grave && run.grave.portal === 1 && run.grave.equipment.armor === newArmor &&
    run.grave.equipment.weapon === null && !!run.grave.equipment.armor,
    JSON.stringify({ portal: run.grave && run.grave.portal, hasW: run.grave && !!run.grave.equipment.weapon }));
  var graveBefore = JSON.stringify(run.grave);
  run.revive();
  check('смерть без вещей: могила не тронута', die(run) === true && JSON.stringify(run.grave) === graveBefore,
    'graveBefore=' + graveBefore + ' now=' + JSON.stringify(run.grave));
  var clean = Run.create('m204-nothing');
  die(clean);
  check('смерть без вещей и без могилы: grave остаётся null', clean.state === 'dead' && clean.grave === null);
})();

// ============ 6. Возврат с могилы: лучший предмет надевается, худший → золото ============
(function () {
  var run = Run.create('m204-merge');
  var better = mkItem('weapon', 'legendary', 3);
  var worse = mkItem('weapon', 'common', 1);
  run.hero.equipment.weapon = worse;
  run.portal = 2; run.sealed = 1;
  die(run);
  run.revive(); run.portal = 2;
  // за время повторного пути надет другой (лучший) предмет с тем же слотом
  run.hero.equipment.weapon = better;
  run.hero.gold = 0;
  var res = run.reclaimGrave();
  check('могила: если в слоте уже лучше — предмет с могилы продаётся (worse→gold), лучший остаётся надет',
    res.ok === true && run.hero.equipment.weapon === better && res.salvaged === 1 && res.gold === Loot.salvageValue(worse) &&
    run.hero.gold === Loot.salvageValue(worse), JSON.stringify(res));
})();

// ============ 7. Сейв v7: round-trip могилы/зелий, миграция v5→v7, валидация ============
(function () {
  var run = Run.create('m204-save');
  run.hero.potions = 2;
  run.hero.equipment.weapon = mkItem('weapon', 'rare', 2);
  run.portal = 3; run.sealed = 2;
  die(run);
  var snap = Save.snapshot(run, 1700000000000);
  check('снимок v7: schema 7, hero.potions=2, run.grave с portal 3 и предметом',
    snap.schema === 7 && snap.hero.potions === 2 && snap.run.grave && snap.run.grave.portal === 3 &&
    !!snap.run.grave.equipment.weapon, 'schema=' + snap.schema);
  check('validate(snapshot v7) — без ошибок', Save.validate(snap).length === 0, Save.validate(snap).join(','));
  var raw = JSON.stringify(snap);
  var parsed = Save.parse(raw);
  check('parse round-trip: ok, schema 7, grave и potions на месте',
    parsed.ok && parsed.save.schema === 7 && parsed.save.hero.potions === 2 && parsed.save.run.grave.portal === 3);
  var restored = Save.restore(parsed.save);
  check('restore из state=dead: grave/портал/опыт/зелья перенесены; revive → могила жива',
    restored.state === 'dead' && restored.grave && restored.grave.portal === 3 && restored.hero.potions === 2 &&
    restored.revive() === true && restored.grave && restored.grave.portal === 3);
  restored.portal = 3;
  var rr = restored.reclaimGrave();
  check('после restore и возврата к порталу №3 вещи с могилы забираются', rr.ok === true && restored.grave === null &&
    !!restored.hero.equipment.weapon);

  // миграция v5→v7: сейв без potions/grave
  var v5run = Run.create('m204-v5');
  var v5 = JSON.parse(JSON.stringify(Save.snapshot(v5run, 1700000000000)));
  delete v5.hero.potions; delete v5.run.grave; v5.schema = 5;
  var mig = Save.parse(JSON.stringify(v5));
  check('миграция v5→v7: ok, migratedFrom=5, schema=7, potions=0, grave=null',
    mig.ok && mig.migratedFrom === 5 && mig.save.schema === 7 && mig.save.hero.potions === 0 && mig.save.run.grave === null,
    JSON.stringify(mig.ok ? { from: mig.migratedFrom, schema: mig.save.schema, p: mig.save.hero.potions, g: mig.save.run.grave } : mig));
  var migRest = Save.restore(mig.save);
  check('после миграции v5→v7 restore работает: пустой пояс, без могилы',
    migRest.hero.potions === 0 && migRest.grave === null);

  // валидация новых полей
  var bad1 = JSON.parse(raw); bad1.hero.potions = 99;
  check('валидация: potions>BELT_MAX — ошибка hero.potions', Save.validate(bad1).indexOf('hero.potions') >= 0);
  var bad2 = JSON.parse(raw); bad2.hero.potions = -1;
  check('валидация: отрицательные potions — ошибка hero.potions', Save.validate(bad2).indexOf('hero.potions') >= 0);
  var bad3 = JSON.parse(raw); bad3.run.grave = { portal: 0, equipment: { weapon: null, armor: null, amulet: null } };
  check('валидация: плохая могила (portal 0, пусто) — ошибки run.grave.portal и run.grave.empty',
    Save.validate(bad3).indexOf('run.grave.portal') >= 0 && Save.validate(bad3).indexOf('run.grave.empty') >= 0,
    Save.validate(bad3).join(','));
  var bad4 = JSON.parse(raw); bad4.run.grave.equipment.weapon.slot = 'armor';
  check('валидация: слот предмета могилы не совпадает — ошибка', Save.validate(bad4).indexOf('run.grave.equipment.weapon.slot') >= 0);
})();

// ============ 8. Зоны хаба и «действие у могилы» ============
(function () {
  var run = Run.create('m204-zones');
  var hub = run.hub;
  check('хаб: altar {12,8}, graveZone 1×2 (18,7)-(18,8), оба поля проброшены в сцену',
    hub.altar && hub.altar.x === 12 && hub.altar.y === 8 && hub.graveZone && hub.graveZone.length === 2 &&
    hub.graveZone[0].x === 18 && hub.graveZone[0].y === 7 && hub.graveZone[1].x === 18 && hub.graveZone[1].y === 8);
  function put(x, y) { hub.player.x = hub.player.fromX = x; hub.player.y = hub.player.fromY = y; hub.player.moveT = 1; }
  put(11, 8);
  check('atAltar: клетка рядом с костром (11,8) = true', run.atAltar() === true);
  put(4, 8);
  check('atAltar: далеко (4,8) = false', run.atAltar() === false);
  put(18, 8);
  check('atGrave: клетка зоны (18,8) = true; atAltar = false', run.atGrave() === true && run.atAltar() === false);
  put(18, 6);
  check('atGrave: вне зоны (18,6) = false', run.atGrave() === false);
})();

console.log(failures === 0 ? '\nALL GRAVE/ECONOMY CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
