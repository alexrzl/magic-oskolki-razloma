/* Проверки M1-02: снимок/round-trip, восстановление, автосейвы (запечатывание, смерть),
   повреждённый/чужой сейв, недоступность хранилища, миграция v1→v2, идемпотентность.
   Запуск: node prj/tests/save.test.js */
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

function memStorage(initial) {
  var map = {};
  if (initial) for (var k in initial) map[k] = initial[k];
  var api = {
    writes: [],
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); api.writes.push(k); },
    removeItem: function (k) { delete map[k]; },
    dump: function () { return map; }
  };
  return api;
}

// ============ 1. Снимок: структура, JSON-сериализация, размер ============
(function () {
  var run = Run.create('save-diag');
  var snap = Save.snapshot(run, 1700000000000);
  var json = JSON.stringify(snap);
  check('снимок сериализуется в JSON без циклов', typeof json === 'string' && json.length > 0, json.length + ' B');
  check('размер снимка — единицы КБ (<4 КБ)', json.length < 4096, json.length + ' B');
  check('формат/схема/ключ: magic.save, schema 6', snap.format === Save.FORMAT && snap.schema === 6 && Save.KEY === 'magic.save');
  check('hero: warrior, level 1, xp 0, hp/maxHp = 100/100',
    snap.hero.classId === 'warrior' && snap.hero.level === 1 && snap.hero.xp === 0 && snap.hero.hp === 100 && snap.hero.maxHp === 100,
    JSON.stringify(snap.hero));
  check('run: seed/state/portal/sealed/visits/time',
    snap.run.seed === 'save-diag' && snap.run.state === 'hub' && snap.run.portal === 1 && snap.run.sealed === 0 &&
    JSON.stringify(snap.run.visits) === '{}' && snap.run.time === 0, JSON.stringify(snap.run));
  check('счёт забега по умолчанию: number=1, infinite=false, kills=0, recordBeaten=false',
    snap.run.number === 1 && snap.run.infinite === false && snap.run.kills === 0 && snap.run.recordBeaten === false,
    JSON.stringify({ number: snap.run.number, infinite: snap.run.infinite, kills: snap.run.kills }));
  check('records по умолчанию: { best: null, runs: 1 }', JSON.stringify(snap.records) === '{"best":null,"runs":1}');
  check('validate(snapshot) — без ошибок', Save.validate(snap).length === 0, Save.validate(snap).join(','));
})();

// ============ 2. Round-trip: запечатано 2 портала → save → load → restore с портала №1 ============
(function () {
  var storage = memStorage();
  var run = Run.create('rt-2');
  Save.attach(run, storage);
  enterPortalViaWalk(run); sealCurrentPortal(run);
  enterPortalViaWalk(run); sealCurrentPortal(run);
  check('после двух запечатываний: hub, portal=3, sealed=2', run.state === 'hub' && run.portal === 3 && run.sealed === 2,
    'state=' + run.state + ' portal=' + run.portal + ' sealed=' + run.sealed);

  var auto = Save.load(storage);
  check('автосейв запечатывания лёг в хранилище', auto.status === 'ok' && auto.save.run.state === 'hub' &&
    auto.save.run.sealed === 2 && auto.save.run.portal === 3, 'status=' + auto.status);
  check('автосейв запечатывания = снимок run', JSON.stringify(auto.save) === JSON.stringify(Save.snapshot(run, auto.save.savedAt)));

  // «сохранённое состояние героя/рекордов» — отличимое от дефолтного
  run.playerHp = 64;
  run.records = { best: { portals: 2, timeSec: 300, kills: 5 }, runs: 1 };
  run.time = 123.456789;
  var res = Save.write(storage, run, 5000);
  check('Save.write → ok/written', res.ok === true && res.status === 'written', JSON.stringify({ ok: res.ok, status: res.status }));
  var raw = storage.getItem(Save.KEY);
  check('сохранённый JSON < 4 КБ', raw.length < 4096, raw.length + ' B');

  var loaded = Save.load(storage);
  var expect = Save.snapshot(run, 5000);
  check('load → ok без миграции', loaded.status === 'ok' && !loaded.migratedFrom);
  check('round-trip save→load→эквивалентность снимку', JSON.stringify(loaded.save) === JSON.stringify(expect));

  var restored = Save.restore(loaded);
  check('restore: тот же сид забега и время', restored.seed === run.seed && restored.time === expect.run.time,
    'seed=' + restored.seed + ' time=' + restored.time);
  check('GDD: продолжение с портала №1 (hub, portal=1, sealed=0, visits={})',
    restored.state === 'hub' && restored.portal === 1 && restored.sealed === 0 && Object.keys(restored.visits).length === 0);
  check('restore: герой/HP сохранены (playerHp=64, hub.player.hp=64)',
    restored.playerHp === 64 && restored.hub.player.hp === 64, 'hp=' + restored.playerHp);
  check('restore: записи рекордов перенесены', JSON.stringify(restored.records) === JSON.stringify(run.records));
  check('restore: номер забега сохранён (забег №1)', restored.number === 1 && restored.records.runs === 1);
  check('после restore вход в портал №1 доступен', restored.enterPortal() === true && restored.state === 'level' && restored.portal === 1 &&
    restored.visits['1'] === 1);
})();

// ============ 3. Автосейв при запечатывании (хук run.onSave) ============
(function () {
  var storage = memStorage();
  var run = Run.create('auto-seal');
  check('до attach: хранилище пустое', Save.load(storage).status === 'empty');
  Save.attach(run, storage);
  enterPortalViaWalk(run);
  sealCurrentPortal(run);
  var l = Save.load(storage);
  check('запечатывание №1 → автосейв: hub, portal=2, sealed=1',
    l.status === 'ok' && l.save.run.state === 'hub' && l.save.run.portal === 2 && l.save.run.sealed === 1,
    l.status === 'ok' ? JSON.stringify(l.save.run) : l.status);
  check('автосейв: hero.hp = вылеченный hp забега', l.save.hero.hp === run.playerHp, l.save.hero.hp + ' vs ' + run.playerHp);
  enterPortalViaWalk(run); sealCurrentPortal(run);
  var l2 = Save.load(storage);
  check('запечатывание №2 → автосейв перезаписан: portal=3, sealed=2',
    l2.status === 'ok' && l2.save.run.portal === 3 && l2.save.run.sealed === 2);
})();

// ============ 4. Автосейв смерти + восстановление факта гибели ============
(function () {
  var storage = memStorage();
  var run = Run.create('death-auto');
  Save.attach(run, storage);
  enterPortalViaWalk(run); sealCurrentPortal(run);
  enterPortalViaWalk(run); sealCurrentPortal(run);
  enterPortalViaWalk(run); // портал №3
  run.level.killPlayer();
  var guard = 0;
  while (run.state === 'level' && guard++ < 600) run.tick(1 / 60);
  check('гибель на портале №3 → state=dead (portal=3, sealed=2)', run.state === 'dead' && run.portal === 3 && run.sealed === 2,
    'state=' + run.state + ' portal=' + run.portal + ' sealed=' + run.sealed);

  var l = Save.load(storage);
  check('смерть автосохранена: run.state=dead', l.status === 'ok' && l.save.run.state === 'dead',
    l.status === 'ok' ? l.save.run.state : l.status);
  check('снимок смерти: hero.hp=0, portal=3, sealed=2',
    l.save.hero.hp === 0 && l.save.run.portal === 3 && l.save.run.sealed === 2,
    'hp=' + l.save.hero.hp + ' portal=' + l.save.run.portal + ' sealed=' + l.save.run.sealed);

  var restored = Save.restore(l.save);
  check('после перезагрузки факт гибели не откатан: state=dead', restored.state === 'dead', 'state=' + restored.state);
  check('restore dead: счёт забега до гибели сохранён (sealed=2, portal=3)', restored.sealed === 2 && restored.portal === 3);
  var revived = restored.revive();
  check('revive после restore: hub, портал №1, прогресс сброшен, hp=max',
    revived === true && restored.state === 'hub' && restored.portal === 1 && restored.sealed === 0 && restored.playerHp === Sim.BALANCE.player.hp,
    'portal=' + restored.portal + ' sealed=' + restored.sealed + ' hp=' + restored.playerHp);
})();

// ============ 5. Снимок из уровня: hp берётся у героя уровня, restore → хаб с портала №1 ============
(function () {
  var storage = memStorage();
  var run = Run.create('mid-level');
  Save.attach(run, storage);
  enterPortalViaWalk(run);
  run.level.player.hp = 42;
  var w = Save.write(storage, run, 999);
  var l = Save.load(storage);
  check('снимок уровня: state=level, hero.hp=42 (из scene.player)', w.ok && l.save.run.state === 'level' && l.save.hero.hp === 42,
    'state=' + l.save.run.state + ' hp=' + l.save.hero.hp);
  var r2 = Save.restore(l.save);
  check('restore из уровня → hub, portal=1, hp=42', r2.state === 'hub' && r2.portal === 1 && r2.sealed === 0 &&
    r2.playerHp === 42 && r2.hub.player.hp === 42, 'state=' + r2.state + ' hp=' + r2.playerHp);
})();

// ============ 6. Победа: снимок/restore состояния victory ============
(function () {
  var storage = memStorage();
  var run = Run.create('vic-snapshot');
  run.state = 'victory';
  run.sealed = 5;
  run.portal = 5;
  run.scene = null;
  run.level = null;
  run.playerHp = 88;
  run.time = 77.7;
  var w = Save.write(storage, run, 700);
  var l = Save.load(storage);
  check('снимок victory: state=victory, sealed=5, hero.hp=88', w.ok && l.status === 'ok' &&
    l.save.run.state === 'victory' && l.save.run.sealed === 5 && l.save.hero.hp === 88);
  var rr = Save.restore(l.save);
  check('restore victory: state=victory, sealed=5, hp=88, фон — хаб',
    rr.state === 'victory' && rr.sealed === 5 && rr.portal === 5 && rr.playerHp === 88 && rr.scene === rr.hub && !!rr.scene);
})();

// ============ 7. Повреждённый / чужой / подделанный / новый сейв ============
(function () {
  var fresh = Run.create('good-for-tamper');
  var good = Save.snapshot(fresh, 1234);

  var s = memStorage();
  s.setItem(Save.KEY, '{not json at all');
  var l = Save.load(s);
  check('битый JSON → status=corrupt, reason=json (без исключения)', l.status === 'corrupt' && l.reason === 'json', 'status=' + l.status + ' reason=' + l.reason);
  check('битый сырой сейв сохранён в magic.save.broken', s.getItem(Save.BROKEN_KEY) === '{not json at all' && l.backedUp === true);
  var w = Save.write(s, fresh, 1);
  check('после fallback новая запись валидна, старый битый остался в broken', w.ok && Save.load(s).status === 'ok' && s.getItem(Save.BROKEN_KEY) === '{not json at all');

  s = memStorage(); s.setItem(Save.KEY, '{"hello":"world"}');
  l = Save.load(s);
  check('чужой объект без формата → corrupt/foreign', l.status === 'corrupt' && l.reason === 'foreign', 'reason=' + l.reason);

  s = memStorage(); s.setItem(Save.KEY, '["array"]');
  l = Save.load(s);
  check('JSON-массив не объект → corrupt/shape', l.status === 'corrupt' && l.reason === 'shape', 'reason=' + l.reason);

  s = memStorage(); s.setItem(Save.KEY, '"just a string"');
  l = Save.load(s);
  check('JSON-строка → corrupt/shape', l.status === 'corrupt' && l.reason === 'shape', 'reason=' + l.reason);

  var bad = JSON.parse(JSON.stringify(good)); bad.hero.hp = 999;
  s = memStorage(); s.setItem(Save.KEY, JSON.stringify(bad));
  l = Save.load(s);
  check('hp>maxHp → corrupt/invalid (errors: hero.hp>max)', l.status === 'corrupt' && l.reason === 'invalid' &&
    l.errors.indexOf('hero.hp>max') >= 0, l.reason + ':' + (l.errors || []).join(','));

  bad = JSON.parse(JSON.stringify(good)); bad.run.state = 'flying';
  s = memStorage(); s.setItem(Save.KEY, JSON.stringify(bad));
  l = Save.load(s);
  check('недопустимое run.state → corrupt/invalid', l.status === 'corrupt' && l.reason === 'invalid' && l.errors.indexOf('run.state') >= 0);

  bad = JSON.parse(JSON.stringify(good)); delete bad.records;
  s = memStorage(); s.setItem(Save.KEY, JSON.stringify(bad));
  l = Save.load(s);
  check('нет records → corrupt/invalid', l.status === 'corrupt' && l.reason === 'invalid');

  bad = JSON.parse(JSON.stringify(good)); bad.run.visits = { x: 'oops' };
  s = memStorage(); s.setItem(Save.KEY, JSON.stringify(bad));
  l = Save.load(s);
  check('битые visits → corrupt/invalid', l.status === 'corrupt' && l.reason === 'invalid');

  var newer = JSON.parse(JSON.stringify(good)); newer.schema = 99;
  s = memStorage(); var newerRaw = JSON.stringify(newer); s.setItem(Save.KEY, newerRaw);
  l = Save.load(s);
  check('сейв будущей схемы → corrupt/newer, основной ключ не переписан', l.status === 'corrupt' && l.reason === 'newer' && s.getItem(Save.KEY) === newerRaw);

  // валидный сейв с рекордом (records.best) не считается битым
  var withRec = JSON.parse(JSON.stringify(good)); withRec.records = { best: { portals: 3, timeSec: 120.5, kills: 17 }, runs: 2 };
  check('validate: records.best валиден', Save.validate(withRec).length === 0, Save.validate(withRec).join(','));
  var badRec = JSON.parse(JSON.stringify(withRec)); badRec.records.best.portals = 0;
  check('validate: records.best.portals<1 отклоняется', Save.validate(badRec).indexOf('records.best.portals') >= 0);
})();

// ============ 8. Недоступность хранилища ============
(function () {
  var l = Save.load(null);
  check('load(null) → unavailable, без исключения', l.status === 'unavailable');

  var readThrows = { getItem: function () { throw new Error('SecurityError'); }, setItem: function () {} };
  l = Save.load(readThrows);
  check('load при исключении getItem → unavailable', l.status === 'unavailable');

  var writeThrows = {
    getItem: function () { return null; },
    setItem: function () { throw new Error('QuotaExceededError'); },
    removeItem: function () {}
  };
  var run = Run.create('no-storage');
  var res = Save.write(writeThrows, run, 10);
  check('write при исключении setItem → ok:false/unavailable (без падения)', res.ok === false && res.status === 'unavailable');
  check('write(null, run) → ok:false', Save.write(null, run) === undefined || Save.write(null, run).ok === false);
  Save.attach(run, writeThrows); // сейв ругается, но забег обязан работать
  enterPortalViaWalk(run);
  var sealedOk = sealCurrentPortal(run);
  check('забег с недоступным хранилищем продолжает работать (запечатывание №1)', sealedOk && run.state === 'hub' && run.sealed === 1 && run.portal === 2);
})();

// ============ 9. Миграция v1 → v2 (плоский снимок run M1-01) ============
(function () {
  var v1 = { version: 1, seed: 'legacy-seed-7', state: 'hub', portal: 3, sealed: 2,
             visits: { '1': 1, '2': 1 }, playerHp: 70, time: 321.5 };
  var rawV1 = JSON.stringify(v1);
  var s = memStorage(); s.setItem(Save.KEY, rawV1);
  var l = Save.load(s);
  check('v1→v6: status ok, migratedFrom=1, schema=6', l.status === 'ok' && l.migratedFrom === 1 && l.save.schema === 6,
    'status=' + l.status + ' from=' + l.migratedFrom);
  check('v1→v6: seed/portal/sealed/visits/time/hero.hp перенесены', l.save.run.seed === 'legacy-seed-7' &&
    l.save.run.portal === 3 && l.save.run.sealed === 2 && l.save.run.visits['2'] === 1 &&
    l.save.run.time === 321.5 && l.save.hero.hp === 70, JSON.stringify(l.save.run));
  check('v1→v6: hero/счёт/records получили значения по умолчанию',
    l.save.hero.classId === 'warrior' && l.save.hero.maxHp === 100 && l.save.hero.level === 1 &&
    JSON.stringify(l.save.records) === '{"best":null,"runs":1}' && l.save.run.number === 1 &&
    l.save.run.infinite === false && l.save.run.kills === 0 && l.save.run.recordBeaten === false);
  check('v1→v6: сырой старый сейв сохранён в magic.save.backup (не потерян)', s.getItem(Save.BACKUP_KEY) === rawV1);
  check('v1→v6: основной ключ переписан в v6', JSON.parse(s.getItem(Save.KEY)).schema === 6 && l.rewritten === true && l.backupOk === true);
  var again = Save.load(s);
  check('повторная загрузка после миграции: ok без migratedFrom', again.status === 'ok' && !again.migratedFrom && again.save.run.seed === 'legacy-seed-7');

  var restored = Save.restore(l.save);
  check('restore мигрированного: hub, портал №1, hp=70, сид сохранён',
    restored.state === 'hub' && restored.portal === 1 && restored.sealed === 0 && restored.playerHp === 70 && restored.seed === 'legacy-seed-7');

  // hp из v1 больше максимума — клампится, данные не теряются
  var v1big = JSON.parse(rawV1); v1big.playerHp = 500; v1big.state = 'dead';
  var s2 = memStorage(); s2.setItem(Save.KEY, JSON.stringify(v1big));
  var l2 = Save.load(s2);
  check('v1→v6: hp>max клампится к 100; состояния dead сохраняется', l2.status === 'ok' && l2.save.hero.hp === 100 && l2.save.run.state === 'dead');
  var r2 = Save.restore(l2.save);
  check('restore мигрированного dead: state=dead', r2.state === 'dead' && r2.sealed === 2 && r2.portal === 3);

  // невалидный v1 → corrupt, не молчаливая «успешная» миграция
  var s3 = memStorage(); s3.setItem(Save.KEY, JSON.stringify({ version: 1, seed: '', portal: 0 }));
  var l3 = Save.load(s3);
  check('v1 с невалидными полями → corrupt/invalid', l3.status === 'corrupt' && l3.reason === 'invalid');
})();

// ============ 9b. Миграция v2 (M1-02) → v3 (M1-03: счёт/рекорды/бесконечный режим) ============
(function () {
  var v2 = {
    format: Save.FORMAT, schema: 2, savedAt: 1700000000000,
    hero: { classId: 'warrior', level: 1, hp: 70, maxHp: 100 },
    run: { seed: 'v2-seed', state: 'hub', portal: 3, sealed: 2, visits: { '1': 1, '2': 1 }, time: 42.5 },
    records: { best: { portals: 2, timeSec: 300, kills: 5 } }
  };
  var rawV2 = JSON.stringify(v2);
  var s = memStorage(); s.setItem(Save.KEY, rawV2);
  var l = Save.load(s);
  check('v2→v6: status ok, migratedFrom=2, schema=6', l.status === 'ok' && l.migratedFrom === 2 && l.save.schema === 6,
    'status=' + l.status + ' from=' + l.migratedFrom);
  check('v2→v6: данные M1-02 перенесены (seed/hero/run/records.best)',
    l.save.run.seed === 'v2-seed' && l.save.hero.hp === 70 && l.save.run.portal === 3 && l.save.run.sealed === 2 &&
    l.save.run.time === 42.5 && l.save.records.best.portals === 2 && l.save.records.best.kills === 5);
  check('v2→v6: новые поля по умолчанию (number=1, infinite=false, kills=0, recordBeaten=false, runs=1)',
    l.save.run.number === 1 && l.save.run.infinite === false && l.save.run.kills === 0 &&
    l.save.run.recordBeaten === false && l.save.records.runs === 1,
    JSON.stringify({ n: l.save.run.number, inf: l.save.run.infinite, runs: l.save.records.runs }));
  check('v2→v6: сырой v2 в magic.save.backup, основной ключ переписан в v6',
    s.getItem(Save.BACKUP_KEY) === rawV2 && JSON.parse(s.getItem(Save.KEY)).schema === 6);

  var bestNoKills = JSON.parse(rawV2); bestNoKills.records.best = { portals: 2, timeSec: 300 };
  var s2 = memStorage(); s2.setItem(Save.KEY, JSON.stringify(bestNoKills));
  var l2 = Save.load(s2);
  check('v2→v6: records.best без kills получает kills=0 и проходит валидацию v6',
    l2.status === 'ok' && l2.save.records.best.kills === 0, l2.status + ' ' + (l2.errors || l2.reason || ''));
  var rr = Save.restore(l2.save);
  check('v2→v6 restore: портал №1, hp=70, рекорд перенесён',
    rr.state === 'hub' && rr.portal === 1 && rr.sealed === 0 && rr.playerHp === 70 && rr.records.best.timeSec === 300 && rr.number === 1);
})();

// ============ 9c. Миграция v3 (M1-03) → v4 → v6 (M2-01 золото/экипировка → M2-02 класс/опыт) ============
(function () {
  var v3 = {
    format: Save.FORMAT, schema: 3, savedAt: 123,
    hero: { classId: 'warrior', level: 2, hp: 55, maxHp: 100 },
    run: { seed: 'v3-seed', state: 'hub', portal: 4, sealed: 3, visits: { '1': 1, '2': 1, '3': 1 }, time: 77.5,
           number: 2, infinite: false, kills: 9, recordBeaten: false },
    records: { best: { portals: 3, timeSec: 77.5, kills: 9 }, runs: 2 }
  };
  var rawV3 = JSON.stringify(v3);
  var s = memStorage(); s.setItem(Save.KEY, rawV3);
  var l = Save.load(s);
  check('v3→v6: status ok, migratedFrom=3, schema=6', l.status === 'ok' && l.migratedFrom === 3 && l.save.schema === 6,
    'status=' + l.status + ' from=' + l.migratedFrom);
  check('v3→v6: данные M1-03 перенесены (hero.hp/level, run, records)',
    l.save.hero.hp === 55 && l.save.hero.level === 2 && l.save.run.seed === 'v3-seed' && l.save.run.number === 2 &&
    l.save.run.kills === 9 && l.save.records.best.portals === 3 && l.save.records.runs === 2);
  check('v3→v6: v4→v6 даёт xp=60 (уровень 2) и maxHp=110 (Воин 2 ур.)',
    l.save.hero.xp === 60 && l.save.hero.maxHp === 110, JSON.stringify({ xp: l.save.hero.xp, maxHp: l.save.hero.maxHp }));
  check('v3→v6: золото=0, слоты пустые (equipment null×3)', l.save.hero.gold === 0 &&
    JSON.stringify(l.save.hero.equipment) === '{"weapon":null,"armor":null,"amulet":null}',
    JSON.stringify(l.save.hero));
  check('v3→v6: сырой v3 в magic.save.backup, основной ключ переписан в v6',
    s.getItem(Save.BACKUP_KEY) === rawV3 && JSON.parse(s.getItem(Save.KEY)).schema === 6);
  var rr = Save.restore(l.save);
  check('v3→v6 restore: портал №1, hp=55, gold=0, экипировка пуста, номер 2',
    rr.state === 'hub' && rr.portal === 1 && rr.sealed === 0 && rr.playerHp === 55 && rr.hero.gold === 0 &&
    rr.hero.equipment.weapon === null && rr.hero.level === 2 && rr.number === 2);
  var again = Save.load(s);
  check('v3→v6: повторная загрузка — ok без миграции', again.status === 'ok' && !again.migratedFrom && again.save.schema === 6);
})();

// ============ 9d. Миграция v4 (M2-01) → v6 (M2-02: класс, опыт, уровень) ============
(function () {
  var v4 = {
    format: Save.FORMAT, schema: 4, savedAt: 1700000000000,
    hero: { classId: 'warrior', level: 2, hp: 55, maxHp: 100, gold: 12,
            equipment: { weapon: { slot: 'weapon', rarity: 'magic', name: 'Тесак', portal: 1, value: 3 }, armor: null, amulet: null } },
    run: { seed: 'v4-seed', state: 'hub', portal: 2, sealed: 1, visits: { '1': 1 }, time: 12.5,
           number: 1, infinite: false, kills: 4, recordBeaten: false },
    records: { best: { portals: 1, timeSec: 12.5, kills: 4 }, runs: 1 }
  };
  var rawV4 = JSON.stringify(v4);
  var s = memStorage(); s.setItem(Save.KEY, rawV4);
  var l = Save.load(s);
  check('v4→v6: status ok, migratedFrom=4, schema=6', l.status === 'ok' && l.migratedFrom === 4 && l.save.schema === 6,
    'status=' + l.status + ' from=' + l.migratedFrom + ' errors=' + (l.errors || []).join(','));
  check('v4→v6: уровень 2 → xp=60, maxHp=110; класс/золото/экипировка перенесены',
    l.save.hero.level === 2 && l.save.hero.xp === 60 && l.save.hero.maxHp === 110 && l.save.hero.gold === 12 &&
    l.save.hero.equipment.weapon.name === 'Тесак' && l.save.hero.classId === 'warrior',
    JSON.stringify(l.save.hero));
  check('v4→v6: сырой v4 в magic.save.backup, основной ключ переписан в v6',
    s.getItem(Save.BACKUP_KEY) === rawV4 && JSON.parse(s.getItem(Save.KEY)).schema === 6);
  var rr = Save.restore(l.save);
  check('v4→v6 restore: герой 2 ур., xp=60, hp=55, хаб с maxHp 110',
    rr.hero.level === 2 && rr.hero.xp === 60 && rr.playerHp === 55 && rr.hub.player.maxHp === 110);
  var again = Save.load(s);
  check('v4→v6: повторная загрузка — ok без миграции', again.status === 'ok' && !again.migratedFrom && again.save.schema === 6);

  var badClass = JSON.parse(rawV4); badClass.hero.classId = 'paladin';
  var s2 = memStorage(); s2.setItem(Save.KEY, JSON.stringify(badClass));
  var l2 = Save.load(s2);
  check('v4→v6: неизвестный класс → Воин по умолчанию', l2.status === 'ok' && l2.save.hero.classId === 'warrior');
})();

// ============ 10. Идемпотентность: двойная запись подряд ============
(function () {
  var storage = memStorage();
  var run = Run.create('idem');
  Save.attach(run, storage);

  var w1 = Save.write(storage, run, 1000);
  var raw1 = storage.getItem(Save.KEY);
  var writesAfter1 = storage.writes.filter(function (k) { return k === Save.KEY; }).length;
  var w2 = Save.write(storage, run, 2000);
  var w3 = Save.write(storage, run, 3000);
  var raw2 = storage.getItem(Save.KEY);
  var writesAfter3 = storage.writes.filter(function (k) { return k === Save.KEY; }).length;

  check('первая запись → written', w1.ok === true && w1.status === 'written');
  check('повторные записи того же состояния → unchanged', w2.status === 'unchanged' && w3.status === 'unchanged',
    w2.status + ',' + w3.status);
  check('двойная запись: байты идентичны, savedAt первой записи сохранён', raw1 === raw2 && JSON.parse(raw2).savedAt === 1000);
  check('двойная запись: setItem по ключу сейва вызван ровно 1 раз (дублей нет)', writesAfter1 === 1 && writesAfter3 === 1,
    'writes=' + writesAfter3);
  check('после двойной записи load возвращает валидный сейв того же забега', Save.load(storage).status === 'ok' && JSON.parse(raw2).run.seed === 'idem');

  // изменение состояния пишется снова, но по-прежнему в один ключ
  enterPortalViaWalk(run);
  var pre = storage.writes.length;
  var w4 = Save.write(storage, run, 4000);
  check('после изменения состояния запись снова written (один ключ)', w4.ok && w4.status === 'written' &&
    storage.writes.length === pre + 1 && storage.writes[storage.writes.length - 1] === Save.KEY);
  check('в хранилище один слот сейва (ключей-дублей нет)', storage.dump()[Save.KEY] !== undefined &&
    Object.keys(storage.dump()).filter(function (k) { return k.indexOf(Save.KEY) === 0; }).length === 1,
    Object.keys(storage.dump()).join(','));
})();

console.log(failures === 0 ? '\nALL SAVE CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
