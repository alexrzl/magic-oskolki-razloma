/* Проверки M3: типы уровней (осколок) и три пресета сложности + кривая урона.
   Запуск: node prj/tests/m3.test.js */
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
var PG = Magic.ProcGen, Sim = Magic.Sim, Run = Magic.Run, Save = Magic.Save;

var failures = 0, checks = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + '  [' + detail + ']'); }
}
var DT = 1 / 60;
function step(sim, sec) { var n = Math.round(sec / DT); for (var i = 0; i < n; i++) sim.step(DT); }
function approx(a, b) { return Math.abs(a - b) < 1e-9; }
function place(sim, x, y) {
  sim.player.x = sim.player.fromX = x; sim.player.y = sim.player.fromY = y; sim.player.moveT = 1;
}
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
    for (var k = 0; k < len; k++) if (!PG.isWalkable(m, x + k, y)) { ok = false; break; }
    if (ok) return { x: x, y: y };
  }
  return null;
}
function reviveEnemy(e, x, y) {
  e.x = e.fromX = x; e.y = e.fromY = y; e.moveT = 1; e.moveDur = 0; e.dir = [-1, 0];
  e.hp = 45; e.state = 'pursue'; e.stateT = 0; e.telegraph = null; e.path = null; e.repathT = 0;
  e.slowT = 0; e.slowFactor = 1; e.dyingT = 0; e.hurtFlash = 0;
  return e;
}

// ============ 1. Осколок: генерация ============
(function () {
  var bad = [], n = 20, areas = [];
  for (var i = 0; i < n; i++) {
    var seed = 'm3-shard-' + i, portal = (i % 5) + 1;
    var m = PG.generate(seed, { type: 'shard', portal: portal, enemyPacks: 2 + portal });
    if (m.type !== 'shard') bad.push(seed + ' type');
    if (!m.islands || m.islands.length < 4) bad.push(seed + ' islands ' + (m.islands ? m.islands.length : 0));
    if (!m.bridges || m.bridges.length < 5) bad.push(seed + ' bridges');
    if (!m.crystals || m.crystals.length < 2) bad.push(seed + ' crystals');
    if (m.torches.length !== 0) bad.push(seed + ' torches');
    var d = PG.bfs(m.tiles, m.w, m.h, m.entry.x, m.entry.y);
    if (d[m.goal.y * m.w + m.goal.x] < 0) bad.push(seed + ' unreachable');
    if (m.floorCells.length < 160) bad.push(seed + ' area ' + m.floorCells.length);
    if (!m.guardianSpawn) bad.push(seed + ' no guardian');
    if (m.enemySpawns.length < 2) bad.push(seed + ' enemies ' + m.enemySpawns.length);
    for (var j = 0; j < m.enemySpawns.length; j++) {
      var es = m.enemySpawns[j];
      if (m.tiles[es.y * m.w + es.x] !== PG.FLOOR || m.blocked[es.y * m.w + es.x]) { bad.push(seed + ' enemy tile'); break; }
      if (d[es.y * m.w + es.x] < 4) { bad.push(seed + ' enemy near entry'); break; }
    }
    if (m.core.x !== m.goal.x || m.core.y !== m.goal.y) bad.push(seed + ' core');
    areas.push(m.floorCells.length);
  }
  check('Осколок: 20 сидов — type=shard, ≥4 острова, мосты, ≥2 кристалла, факелов нет', bad.length === 0,
    bad.slice(0, 6).join('; '));
  check('Осколок: entry→goal достижим, страж/стаи на месте, площадь ≥160 (20 сидов)', bad.length === 0,
    'area ' + Math.min.apply(null, areas) + '..' + Math.max.apply(null, areas));

  var a = PG.generate('m3-shard-det', { type: 'shard', portal: 3, enemyPacks: 5 });
  var b = PG.generate('m3-shard-det', { type: 'shard', portal: 3, enemyPacks: 5 });
  check('Осколок детерминирован (сид → одинаковая сигнатура: тайлы/вход/цель/кристаллы/враги)',
    PG.layoutSignature(a) === PG.layoutSignature(b) && a.crystals.length === b.crystals.length);
  var c = PG.generate('m3-shard-det-2', { type: 'shard', portal: 3, enemyPacks: 5 });
  check('Осколок: другой сид → другая планировка', PG.layoutSignature(a) !== PG.layoutSignature(c));
  check('generate() без type — пещера (type=cave); generateHub — type=hub',
    PG.generate('m3-plain').type === 'cave' && PG.generateHub('m3-hub').type === 'hub');
  check('Осколок: кристаллы — на проходимых клетках, не блокируют (blocked=0)',
    a.crystals.every(function (cr) { return a.tiles[cr.y * a.w + cr.x] === PG.FLOOR && !a.blocked[cr.y * a.w + cr.x]; }));
  check('Осколок: мосты — проходимые клетки, тайлы островов пол; стены-пустота (WALL) вокруг',
    a.bridges.every(function (b2) { return a.tiles[b2.y * a.w + b2.x] === PG.FLOOR; }) && a.tiles.some(function (t) { return t === PG.WALL; }));
})();

// ============ 2. Тип уровня: 1 — пещера, 2 — осколок, далее жребий ============
(function () {
  var ok = true;
  for (var i = 0; i < 20; i++) {
    if (Run.levelType('m3-lt-' + i, 1) !== 'cave') ok = false;
    if (Run.levelType('m3-lt-' + i, 2) !== 'shard') ok = false;
  }
  check('levelType: портал 1 — cave, портал 2 — shard (20 сидов)', ok);
  var counts = { cave: 0, shard: 0 };
  for (var j = 0; j < 40; j++) counts[Run.levelType('m3-lt-rand-' + j, 3)]++;
  check('levelType: портал 3+ — жребий по сиду, встречаются оба типа', counts.cave > 0 && counts.shard > 0,
    JSON.stringify(counts));
  check('levelType детерминирован (один сид+портал → один тип)', Run.levelType('same-seed', 4) === Run.levelType('same-seed', 4));

  var run = Run.create('m3-run-type');
  run.enterPortal();
  var p1type = run.level.map.type;
  run.state = 'hub'; run.level = null; run.scene = run.hub; run.portal = 2;
  run.enterPortal();
  var p2type = run.level.map.type;
  check('Run.enterPortal: портал №1 — пещера, №2 — осколок (map.type)', p1type === 'cave' && p2type === 'shard',
    p1type + '/' + p2type);
  check('Run.enterPortal на №2: у осколка есть кристаллы, нет факелов', run.level.map.crystals.length >= 2 && run.level.map.torches.length === 0);
})();

// ============ 3. Сложность: пресеты и формулы ============
(function () {
  check('3 пресета сложности: easy, normal, hard', Run.DIFFICULTY_IDS.join(',') === 'easy,normal,hard' &&
    Run.DIFFICULTIES.easy.name === 'Лёгкая' && Run.DIFFICULTIES.normal.name === 'Обычная' && Run.DIFFICULTIES.hard.name === 'Сложная');
  var n1 = Run.difficulty(1), n3 = Run.difficulty(3);
  check('normal = прежняя формула: packs 2+N, hp ×(1+0.15·(N−1)), урон ×(1+0.08·(N−1))',
    n1.enemyPacks === 3 && approx(n1.enemyHpMul, 1) && approx(n1.enemyDamageMul, 1) &&
    n3.enemyPacks === 5 && approx(n3.enemyHpMul, 1.3) && approx(n3.enemyDamageMul, 1.16),
    JSON.stringify(n3));
  var e1 = Run.difficulty(1, 'easy'), e5 = Run.difficulty(5, 'easy');
  check('easy: packs−1, HP×0.8, урон×0.7 поверх кривой',
    e1.enemyPacks === 2 && approx(e1.enemyHpMul, 0.8) && approx(e1.enemyDamageMul, 0.7) &&
    e5.enemyPacks === 6 && approx(e5.enemyHpMul, 1.6 * 0.8) && approx(e5.enemyDamageMul, 1.32 * 0.7), JSON.stringify(e5));
  var h1 = Run.difficulty(1, 'hard'), h5 = Run.difficulty(5, 'hard');
  check('hard: packs+1, HP×1.3, урон×1.25 поверх кривой',
    h1.enemyPacks === 4 && approx(h1.enemyHpMul, 1.3) && approx(h1.enemyDamageMul, 1.25) &&
    h5.enemyPacks === 8 && approx(h5.enemyHpMul, 1.6 * 1.3) && approx(h5.enemyDamageMul, 1.32 * 1.25), JSON.stringify(h5));
  check('Run.create: difficulty по умолчанию normal; easy/hard сохраняются; неизвестная → normal',
    Run.create('m3-d0').difficulty === 'normal' && Run.create('m3-d1', { difficulty: 'easy' }).difficulty === 'easy' &&
    Run.create('m3-d2', { difficulty: 'hard' }).difficulty === 'hard' && Run.create('m3-d3', { difficulty: 'nope' }).difficulty === 'normal');
})();

// ============ 4. Пресеты применяются к уровню: packs / enemyHpMul / enemyDamageMul / HP врага ============
(function () {
  var eRun = Run.create('m3-diff-easy', { difficulty: 'easy' });
  eRun.enterPortal();
  check('easy на портале 1: packs=2, enemyHpMul=0.8, enemyDamageMul=0.7',
    eRun.level.map.params.enemyPacks === 2 && approx(eRun.level.enemyHpMul, 0.8) && approx(eRun.level.enemyDamageMul, 0.7),
    JSON.stringify({ p: eRun.level.map.params.enemyPacks, h: eRun.level.enemyHpMul, d: eRun.level.enemyDamageMul }));
  check('easy: HP первого ратника = round(45·0.8)=36', eRun.level.enemies[0].hp === Math.round(45 * 0.8), 'hp=' + eRun.level.enemies[0].hp);

  var hRun = Run.create('m3-diff-hard', { difficulty: 'hard' });
  hRun.enterPortal();
  check('hard на портале 1: packs=4, enemyHpMul=1.3, enemyDamageMul=1.25',
    hRun.level.map.params.enemyPacks === 4 && approx(hRun.level.enemyHpMul, 1.3) && approx(hRun.level.enemyDamageMul, 1.25));
  check('hard: HP первого ратника = round(45·1.3)=59', hRun.level.enemies[0].hp === Math.round(45 * 1.3), 'hp=' + hRun.level.enemies[0].hp);

  var nRun = Run.create('m3-diff-normal');
  nRun.enterPortal();
  check('normal на портале 1: packs=3, hpMul=1, dmgMul=1, HP ратника 45',
    nRun.level.map.params.enemyPacks === 3 && nRun.level.enemyHpMul === 1 && nRun.level.enemyDamageMul === 1 &&
    nRun.level.enemies[0].hp === 45);

  var hard5 = Run.create('m3-diff-hard5', { difficulty: 'hard' });
  hard5.portal = 5; hard5.sealed = 4; hard5.enterPortal();
  check('hard на портале 5: packs=8, HP×2.08, урон×1.65 (кривая × пресет)',
    hard5.level.map.params.enemyPacks === 8 && approx(hard5.level.enemyHpMul, 1.6 * 1.3) &&
    approx(hard5.level.enemyDamageMul, 1.32 * 1.25));
})();

// ============ 5. enemyDamageMul применяется к урону врага (ближний удар) ============
(function () {
  function hitOnce(seed, mul) {
    var sim = arena(seed, { enemyDamageMul: mul });
    var row = findRow(sim, 6);
    place(sim, row.x, row.y);
    var e = reviveEnemy(sim.enemies[0], row.x + 1, row.y);
    sim.player.hp = 100;
    sim.events.length = 0;
    for (var i = 0; i < 300 && !sim.events.some(function (ev) { return ev.type === 'playerHit'; }); i++) sim.step(DT);
    return sim.events.find(function (ev) { return ev.type === 'playerHit'; });
  }
  var norm = hitOnce('m3-dmg-n', 1), dbl = hitOnce('m3-dmg-x2', 2);
  check('урон врага без множителя: ратник бьёт 15 (как раньше)', !!norm && norm.dmg === 15 && norm.raw === 15,
    norm ? JSON.stringify(norm) : 'нет попадания');
  check('enemyDamageMul=2: тот же удар — 30 урона (raw=30, dmg=30)', !!dbl && dbl.dmg === 30 && dbl.raw === 30,
    dbl ? JSON.stringify(dbl) : 'нет попадания');
})();

// ============ 6. Сейв v7: difficulty, round-trip, миграция v6→v7, валидация ============
(function () {
  var run = Run.create('m3-save', { difficulty: 'hard' });
  var snap = Save.snapshot(run, 1700000000000);
  check('снимок v7: schema 7, run.difficulty=hard', snap.schema === 7 && snap.run.difficulty === 'hard');
  check('validate(snapshot v7) — без ошибок', Save.validate(snap).length === 0, Save.validate(snap).join(','));
  var parsed = Save.parse(JSON.stringify(snap));
  check('parse round-trip: schema 7, difficulty hard', parsed.ok && parsed.save.schema === 7 && parsed.save.run.difficulty === 'hard');
  var restored = Save.restore(parsed.save);
  check('restore сохраняет difficulty=hard', restored.difficulty === 'hard');

  var v6 = JSON.parse(JSON.stringify(snap));
  v6.schema = 6; delete v6.run.difficulty;
  var mig = Save.parse(JSON.stringify(v6));
  check('миграция v6→v7: ok, migratedFrom=6, schema=7, difficulty=normal (по умолчанию)',
    mig.ok && mig.migratedFrom === 6 && mig.save.schema === 7 && mig.save.run.difficulty === 'normal',
    mig.ok ? JSON.stringify({ from: mig.migratedFrom, schema: mig.save.schema, d: mig.save.run.difficulty }) : JSON.stringify(mig));
  var migRest = Save.restore(mig.save);
  check('restore после миграции v6→v7: difficulty normal', migRest.difficulty === 'normal');

  var bad = JSON.parse(JSON.stringify(snap)); bad.run.difficulty = 'nightmare';
  check('валидация: неизвестная difficulty → ошибка run.difficulty', Save.validate(bad).indexOf('run.difficulty') >= 0);
  var bad2 = JSON.parse(JSON.stringify(snap)); delete bad2.run.difficulty;
  check('валидация: отсутствует difficulty → ошибка run.difficulty', Save.validate(bad2).indexOf('run.difficulty') >= 0);
})();

console.log(failures === 0 ? '\nALL M3 CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
