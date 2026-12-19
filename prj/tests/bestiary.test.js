/* Проверки M2-03: бестиарий (5 новых типов врагов + призываемые), поведение ИИ,
   яд/поджог/рывок/снаряды/уклонение, детерминированное распределение по порталам.
   Запуск: node prj/tests/bestiary.test.js */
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
var Sim = Magic.Sim, Run = Magic.Run, C = Magic.Classes, PG = Magic.ProcGen;
var BAL = Sim.BALANCE;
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
    for (var k = 0; k < len; k++) if (!PG.isWalkable(m, x + k, y)) { ok = false; break; }
    if (ok) return { x: x, y: y };
  }
  return null;
}
// Арена: все враги и Ядро мертвы; один враг получает kind и ставится на dx от героя
// (герой в pos.x+1). Возвращает {sim, e, pos}. Портал 1 → в карте только ратники.
function prepKind(kind, dx, seed) {
  var sim = Sim.createRun(seed || ('beast-' + kind), { classId: 'warrior' });
  for (var i = 0; i < sim.enemies.length; i++) { sim.enemies[i].state = 'dead'; sim.enemies[i].hp = 0; }
  if (sim.core) sim.core.state = 'dead';
  var pos = findRow(sim, 16) || findRow(sim, 12);
  var e = sim.enemies[0];
  var hp = BAL[kind].hp;
  e.kind = kind; e.hp = hp; e.maxHp = hp;
  e.x = e.fromX = pos.x + dx; e.y = e.fromY = pos.y;
  e.moveT = 1; e.moveDur = 0; e.dir = [-1, 0];
  e.state = 'idle'; e.stateT = 0; e.animT = 0; e.path = null; e.repathT = 0;
  e.telegraph = null; e.shotCd = 0; e.dashCd = 0; e.hurtFlash = 0; e.dyingT = 0;
  e.slowT = 0; e.slowFactor = 1;
  e.evade = kind === 'wraith' ? 1 : 0; e.evadeT = 0;
  var p = sim.player;
  p.x = p.fromX = pos.x + 1; p.y = p.fromY = pos.y; p.moveT = 1; p.dir = [1, 0];
  p.hp = p.maxHp;
  return { sim: sim, e: e, pos: pos };
}
function waitHit(sim, maxSec) {
  var guard = 0, n = Math.round((maxSec || 6) / DT);
  while (guard++ < n && !sim.events.some(function (ev) { return ev.type === 'playerHit'; })) sim.step(DT);
  return sim.events.find(function (ev) { return ev.type === 'playerHit'; }) || null;
}

// ============ 1. Бестиарий: определения и числа BALANCE ============
(function () {
  var kinds = ['imp', 'spider', 'salamander', 'wolf', 'wraith'];
  var allOk = true, detail = [];
  for (var i = 0; i < kinds.length; i++) {
    var k = kinds[i], b = BAL[k];
    var ok = !!b && b.hp > 0 && b.damage > 0 && b.speed > 0 && b.aggroRadius > 0 &&
      b.windup >= 0.4 && b.windup <= 0.9 && typeof b.range === 'number' && b.range >= 1 &&
      typeof C.XP[k] === 'number' && C.XP[k] > 0;
    if (!ok) allOk = false;
    detail.push(k + ':hp=' + (b && b.hp) + ' dmg=' + (b && b.damage) + ' spd=' + (b && b.speed) +
      ' aggro=' + (b && b.aggroRadius) + ' windup=' + (b && b.windup) + ' range=' + (b && b.range) + ' xp=' + C.XP[k]);
  }
  check('5 новых видов в BALANCE: hp/урон/скорость/радиус/телеграф/дальность + XP', allOk, detail.join(' | '));
  check('идентичность: Бес — дальний огонь (range>1), паук/саламандра — ближний бой (range 1)',
    BAL.imp.range > 1 && BAL.spider.range === 1 && BAL.salamander.range === 1);
  check('паук: яд DoT (poisonDps/poisonDur), саламандра: поджог (burnDps/burnDur)',
    BAL.spider.poisonDps > 0 && BAL.spider.poisonDur > 0 && BAL.salamander.burnDps > 0 && BAL.salamander.burnDur > 0);
  check('волк: быстрее ратника, есть рывок (dashRange/dashDist/dashWindup/dashCd)',
    BAL.wolf.speed > BAL.ratnik.speed && BAL.wolf.dashRange >= 2 && BAL.wolf.dashDist >= 2 &&
    BAL.wolf.dashWindup > 0 && BAL.wolf.dashCd > 0);
  check('призрак: магический снаряд (range>1, projectileSpeed) и период уклонения',
    BAL.wraith.range > 1 && BAL.wraith.projectileSpeed > 0 && BAL.wraith.evadePeriod > 0);
  check('старые типы на месте (ратник 45/15, страж 160/20)', BAL.ratnik.hp === 45 && BAL.ratnik.damage === 15 &&
    BAL.guardian.hp === 160 && BAL.guardian.damage === 20);
  check('призываемые виды совпадают с бестиарием: wolf, salamander', !!C.PETS.wolf && !!C.PETS.salamander);
})();

// ============ 2. Детерминированное распределение видов по порталам ============
(function () {
  var seeds = ['alpha-2026', 'magic-m0', '12345', 'ratnik', 'best-1', 'best-2', 'best-3', 'best-4', 'best-5', 'best-6'];
  function generateKinds(p, seed, packs) {
    return PG.generate(seed, { portal: p, enemyPacks: packs || (2 + p) }).enemySpawns.map(function (s) { return s.kind; });
  }
  function unique(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) if (out.indexOf(arr[i]) < 0) out.push(arr[i]);
    return out;
  }
  // портал 1: только ратники
  var p1ok = true;
  for (var i = 0; i < seeds.length; i++) {
    if (generateKinds(1, seeds[i]).some(function (k) { return k !== 'ratnik'; })) p1ok = false;
  }
  check('портал 1 (обучение): только ратники — все сиды', p1ok);
  // портал 2: ратник + паук, паук гарантированно есть (вторая стая)
  var p2ok = true;
  for (var j = 0; j < seeds.length; j++) {
    var k2 = generateKinds(2, seeds[j]);
    if (k2[0] !== 'ratnik' || k2.indexOf('spider') < 0) p2ok = false;
    for (var q = 0; q < k2.length; q++) if (k2[q] !== 'ratnik' && k2[q] !== 'spider') p2ok = false;
  }
  check('портал 2: только ratnik/spider, паук гарантирован, первый враг — ратник', p2ok);
  // портал 3: + бес; портал 4: + волк и призрак; портал 5: + саламандра
  var allowed = {
    3: ['ratnik', 'spider', 'imp'],
    4: ['ratnik', 'spider', 'imp', 'wolf', 'wraith'],
    5: ['ratnik', 'spider', 'imp', 'wolf', 'wraith', 'salamander']
  };
  var portalOK = true, unions = {};
  [3, 4, 5].forEach(function (p) {
    var u = [];
    for (var s = 0; s < seeds.length; s++) {
      var ks = generateKinds(p, seeds[s], 2 + p);
      for (var m = 0; m < ks.length; m++) {
        if (allowed[p].indexOf(ks[m]) < 0) portalOK = false;      // закрытые виды не появляются раньше
        if (u.indexOf(ks[m]) < 0) u.push(ks[m]);
      }
      if (ks[0] !== 'ratnik') portalOK = false;
    }
    unions[p] = u.sort().join(',');
  });
  check('порталы 3/4/5: только открытые виды, без ранних; первый враг — ратник', portalOK,
    JSON.stringify(unions));
  check('портал 3 добавляет беса (imp)', unions[3].indexOf('imp') >= 0);
  check('портал 4 добавляет волка и призрака', unions[4].indexOf('wolf') >= 0 && unions[4].indexOf('wraith') >= 0);
  check('портал 5 добавляет саламандру (все 6 видов)', unions[5].indexOf('salamander') >= 0 && unions[5].split(',').length === 6);
  check('разнообразие растёт с порталом: |union| 1 < 2 < 3 < 5 < 6',
    unions[3].split(',').length === 3 && unions[4].split(',').length === 5 && unions[5].split(',').length === 6);
  // веса: сумма растёт/доля ратника падает, у 1-го только ратник
  var w1 = PG.enemyKindWeights(1), w4 = PG.enemyKindWeights(4), w6 = PG.enemyKindWeights(6);
  check('веса: портал 1 — только ratnik; с ростом портала вес ратника падает, появляются новые виды',
    Object.keys(w1).join(',') === 'ratnik' && w4.ratnik < w1.ratnik && w4.wolf > 0 && w6.ratnik <= w4.ratnik);
  // детерминизм видов
  var a = generateKinds(4, 'best-det', 6).join(',');
  var b = generateKinds(4, 'best-det', 6).join(',');
  var c = generateKinds(5, 'best-det', 6).join(',');
  check('виды детерминированы сидом+порталом (два вызова → одинаково)', a === b, a);
  check('другой портал при том же сиде → распределение отличается', a !== c);
  // разные сиды → разные наборы (не константа)
  var diff = false;
  for (var s2 = 0; s2 < seeds.length; s2++) if (generateKinds(4, seeds[s2], 6).join(',') !== a) diff = true;
  check('виды зависят от сида (не одна и та же раскладка)', diff);
})();

// ============ 3. Sim/Run используют виды из карты ============
(function () {
  var m = PG.generate('best-sim-map', { portal: 4, enemyPacks: 6 });
  var sim = Sim.createRun('best-sim-map', { map: m, enemyHpMul: 1.3, classId: 'warrior' });
  var mapKinds = m.enemySpawns.map(function (s) { return s.kind; });
  var simKinds = sim.enemies.filter(function (e) { return e.kind !== 'guardian'; }).map(function (e) { return e.kind; });
  check('Sim.createRun берёт вид из map.enemySpawns (порядок совпадает)', mapKinds.join(',') === simKinds.join(','),
    mapKinds.join(','));
  check('карта портала 4 содержит новые виды (не только ратники)', simKinds.some(function (k) { return k !== 'ratnik'; }));
  var hpOk = true;
  for (var i = 0; i < sim.enemies.length; i++) {
    var e = sim.enemies[i], base = BAL[e.kind];
    var mult = (e.kind === 'guardian') ? BAL.guardian.hp : base.hp;
    if (e.hp !== Math.round(mult * 1.3)) hpOk = false;
  }
  check('HP врагов = round(BALANCE[kind].hp × множитель портала)', hpOk);
  check('Каменный страж по-прежнему в конце списка и имеет свой HP', (function () {
    var g = sim.enemies[sim.enemies.length - 1];
    return g.kind === 'guardian' && g.hp === Math.round(160 * 1.3);
  })());
  check('XP за убийство по видам задан (ратник 6, паук 8, бес 10, волк 8, призрак 12, саламандра 10)',
    C.XP.ratnik === 6 && C.XP.spider === 8 && C.XP.imp === 10 && C.XP.wolf === 8 && C.XP.wraith === 12 && C.XP.salamander === 10);

  // Run.enterPortal передаёт номер портала в procgenOpts
  var run = Run.create('best-run-portals');
  run.enterPortal();
  check('Run: портал 1 — только ратники (плюс страж)', run.level.enemies.every(function (e) { return e.kind === 'ratnik' || e.kind === 'guardian'; }));
  run.level.state = 'sealed'; run.tick(1 / 60);      // быстрое запечатывание
  run.enterPortal();                                  // портал 2
  var k2 = run.level.enemies.filter(function (e) { return e.kind !== 'guardian'; }).map(function (e) { return e.kind; });
  check('Run: портал 2 — вид из карты (ратники + пауки, есть паук)', k2.indexOf('spider') >= 0 &&
    k2.every(function (k) { return k === 'ratnik' || k === 'spider'; }), k2.join(','));
  run.level.state = 'sealed'; run.tick(1 / 60);
  run.enterPortal();                                  // портал 3
  var k3 = run.level.enemies.filter(function (e) { return e.kind !== 'guardian'; }).map(function (e) { return e.kind; });
  check('Run: портал 3 — открыты ратник/паук/бес (и только они)', k3.every(function (k) { return k === 'ratnik' || k === 'spider' || k === 'imp'; }) &&
    (k3.indexOf('imp') >= 0 || k3.indexOf('spider') >= 0), k3.join(','));
})();

// ============ 4. Бес-пиромант: огненный снаряд ============
(function () {
  var a = prepKind('imp', 6);
  var s = a.sim, e = a.e;
  var sawProj = false, guard = 0;
  while (guard++ < 900 && !s.events.some(function (ev) { return ev.type === 'playerHit'; })) {
    s.step(DT);
    if (s.projectiles.some(function (pr) { return pr.owner === 'enemy' && pr.kind === 'impFire'; })) sawProj = true;
  }
  var hit = s.events.find(function (ev) { return ev.type === 'playerHit'; });
  var ts = s.events.find(function (ev) { return ev.type === 'telegraphStart'; });
  var cast = s.events.find(function (ev) { return ev.type === 'enemyCast' && ev.kind === 'imp'; });
  check('Бес-пиромант: телеграф → вражеский огненный снаряд (impFire) в полёте', sawProj && !!cast && !!ts,
    'cast=' + (cast && cast.t.toFixed(2)));
  check('Бес-пиромант: телеграф ≥ 0.6 с до выстрела', ts && cast && (cast.t - ts.t) >= 0.6,
    ts && cast ? 'gap=' + (cast.t - ts.t).toFixed(2) : 'нет');
  check('Бес-пиромант: снаряд попадает в героя — 10 урона (hp 100→90), source=impFire',
    hit && hit.dmg === 10 && hit.source === 'impFire' && s.player.hp === 90, JSON.stringify(hit || null));
  check('Бес-пиромант: держит дистанцию (не подошёл вплотную)', Math.abs(e.x - s.player.x) + Math.abs(e.y - s.player.y) > 1,
    'dist=' + (Math.abs(e.x - s.player.x) + Math.abs(e.y - s.player.y)));
})();

// ============ 5. Кислотный паук: укус + яд (DoT) ============
(function () {
  var a = prepKind('spider', 2);
  var s = a.sim, e = a.e;
  var hit = waitHit(s, 3);
  check('Кислотный паук: укус 6 урона (hp 100→94) и отравление', !!hit && hit.dmg === 6 && s.player.hp === 94 &&
    s.player.poisonT > 0 && s.events.some(function (ev) { return ev.type === 'playerPoisoned'; }),
    'hp=' + s.player.hp + ' poisonT=' + s.player.poisonT);
  e.state = 'dead'; e.hp = 0;   // убираем повторные укусы — наблюдаем только яд
  var before = s.player.hp;
  step(s, 4.1);
  var poisonHits = s.events.filter(function (ev) { return ev.type === 'playerHit' && ev.source === 'poison'; });
  check('яд: DoT 4 урона/с × 4 с = 16 урона (94→78), 16 тиков source=poison',
    before - s.player.hp === 16 && poisonHits.length === 16, 'lost=' + (before - s.player.hp) + ' ticks=' + poisonHits.length);
  var after = s.player.hp;
  step(s, 1.5);
  check('яд заканчивается по таймеру (после 4 с урона нет)', s.player.hp === after && s.player.poisonT === 0);
})();

// ============ 6. Саламандра: огненный укус + поджог (DoT) ============
(function () {
  var a = prepKind('salamander', 2);
  var s = a.sim, e = a.e;
  var hit = waitHit(s, 3);
  check('Саламандра: ближний удар 10 урона (hp 100→90) и поджог',
    !!hit && hit.dmg === 10 && s.player.hp === 90 && s.player.burnT > 0 &&
    s.events.some(function (ev) { return ev.type === 'playerBurned'; }), 'hp=' + s.player.hp + ' burnT=' + s.player.burnT);
  e.state = 'dead'; e.hp = 0;
  var before = s.player.hp;
  step(s, 3.1);
  var burnHits = s.events.filter(function (ev) { return ev.type === 'playerHit' && ev.source === 'burn'; });
  check('поджог: DoT 3 урона/с × 3 с = 9 урона (90→81), тики source=burn',
    before - s.player.hp === 9 && burnHits.length === 9, 'lost=' + (before - s.player.hp) + ' ticks=' + burnHits.length);
  check('саламандра-враг не травит (яд паука — отдельно)', s.player.poisonT === 0);
})();

// ============ 7. Призрачный волк: быстрый рывок по прямой ============
(function () {
  var a = prepKind('wolf', 5);   // дистанция 4 = dashRange
  var s = a.sim, e = a.e;
  var startX = e.x;
  var hit = waitHit(s, 3);
  var dash = s.events.find(function (ev) { return ev.type === 'wolfDash'; });
  check('Волк: телеграф-рывок с дистанции 4 → рывок (wolfDash) и удар 8 урона',
    !!hit && hit.dmg === 8 && hit.source === 'wolf' && !!dash && dash.steps >= 1 && e.x < startX,
    'hit=' + JSON.stringify(hit || null) + ' dash=' + JSON.stringify(dash || null));
  check('Волк: после рывка стоит вплотную к герою и на КД рывка (4 с)',
    Math.abs(e.x - s.player.x) + Math.abs(e.y - s.player.y) <= 1 && e.dashCd > 0 && e.dashCd <= 4 && e.dashCd > 3.5,
    'man=' + (Math.abs(e.x - s.player.x) + Math.abs(e.y - s.player.y)) + ' dashCd=' + (e.dashCd || 0).toFixed(2));
  var hp1 = s.player.hp;
  var guard = 0;
  while (guard++ < 400 && s.player.hp === hp1) s.step(DT);
  var dashes = s.events.filter(function (ev) { return ev.type === 'wolfDash'; }).length;
  check('Волк: пока рывок на КД, следующая атака — обычный ближний удар (без второго рывка)',
    s.player.hp === hp1 - 8 && dashes === 1, 'hp=' + s.player.hp + ' dashes=' + dashes);
})();

// ============ 8. Призрак осколка: магический снаряд + уклонение ============
(function () {
  var a = prepKind('wraith', 7);   // дистанция 6 ≤ range 7
  var s = a.sim, e = a.e;
  var sawProj = false, guard = 0;
  while (guard++ < 900 && !s.events.some(function (ev) { return ev.type === 'playerHit'; })) {
    s.step(DT);
    if (s.projectiles.some(function (pr) { return pr.owner === 'enemy' && pr.kind === 'shard'; })) sawProj = true;
  }
  var hit = s.events.find(function (ev) { return ev.type === 'playerHit'; });
  var cast = s.events.find(function (ev) { return ev.type === 'enemyCast' && ev.kind === 'wraith'; });
  check('Призрак осколка: магический снаряд shard (владелец enemy) → 9 урона герою',
    sawProj && !!cast && !!hit && hit.dmg === 9 && hit.source === 'shard' && s.player.hp === 91, JSON.stringify(hit || null));

  // уклонение: заряд evade есть → первый удар мимо (0 урона), следующий — попадает
  e.state = 'idle'; e.shotCd = 999; e.hp = 40; e.evade = 1; e.evadeT = 0;
  s.player.hp = 100; s.player.state = 'idle'; s.player.abilityCd = [0, 0, 0];
  s.player.x = s.player.fromX = e.x - 1; s.player.y = s.player.fromY = e.y; s.player.moveT = 1; s.player.dir = [1, 0];
  s.events.length = 0;
  s.useAbility(0); step(s, 0.3);
  check('Призрак: уклонение — первый удар не наносит урона (enemyEvaded), hp 40',
    e.hp === 40 && e.evade === 0 && s.events.some(function (ev) { return ev.type === 'enemyEvaded'; }),
    'hp=' + e.hp + ' evade=' + e.evade);
  s.player.state = 'idle'; s.player.abilityCd = [0, 0, 0];
  s.useAbility(0); step(s, 0.3);
  check('Призрак: второй удар после уклонения попадает (hp 40→15)', e.hp === 15 && e.evade === 0, 'hp=' + e.hp);

  // заряд уклонения восстанавливается через evadePeriod
  e.state = 'recover'; e.stateT = -1000;      // заморозить врага: считаем только таймер уклонения
  e.evade = 0; e.evadeT = BAL.wraith.evadePeriod;
  step(s, 3.7);
  check('Призрак: заряд уклонения восстанавливается через evadePeriod (3.5 с)',
    e.evade === 1 && s.events.some(function (ev) { return ev.type === 'enemyEvadeReady'; }), 'evade=' + e.evade);
})();

// ============ 9. Интеграция: урон/убийство/опыт/призывы ============
(function () {
  var kinds = ['imp', 'spider', 'salamander', 'wolf', 'wraith'];
  var okAll = true, det = [];
  for (var i = 0; i < kinds.length; i++) {
    var a = prepKind(kinds[i], 2, 'beast-kill-' + kinds[i]);
    var s = a.sim, e = a.e;
    e.evade = 0; e.evadeT = 999;         // призрак без заряда уклонения (таймер не успеет сработать)
    e.hp = 5; e.state = 'idle';
    s.player.dir = [1, 0]; s.player.abilityCd = [0, 0, 0]; s.player.state = 'idle';
    s.useAbility(0); step(s, 0.3);
    var dead = (e.state === 'dying' || e.state === 'dead');
    if (!(dead && s.stats.kills === 1 && s.stats.xp === C.XP[kinds[i]])) { okAll = false; det.push(kinds[i] + ':dead=' + dead + ' xp=' + s.stats.xp); }
  }
  check('все 5 новых видов получают урон, умирают и дают XP по виду', okAll, det.join(' | '));

  // призывные Призывателя бьют новых врагов (связь M2-02 → M2-03)
  var b = prepKind('spider', 2, 'beast-pet-vs-spider');
  var sim = b.sim;
  // пересоздаём как summoner-арену: копируем расстановку в новый sim с классом summoner
  var sim2 = Sim.createRun('beast-pet-vs-spider', { classId: 'summoner' });
  for (var k = 0; k < sim2.enemies.length; k++) { sim2.enemies[k].state = 'dead'; sim2.enemies[k].hp = 0; }
  if (sim2.core) sim2.core.state = 'dead';
  var pos = findRow(sim2, 16) || findRow(sim2, 12);
  var sp = sim2.enemies[0];
  sp.kind = 'spider'; sp.hp = 35; sp.maxHp = 35; sp.state = 'recover'; sp.stateT = -1000;
  sp.x = sp.fromX = pos.x + 3; sp.y = sp.fromY = pos.y; sp.moveT = 1; sp.dir = [-1, 0];
  sp.telegraph = null; sp.path = null; sp.repathT = 0;
  sim2.player.x = sim2.player.fromX = pos.x + 1; sim2.player.y = sim2.player.fromY = pos.y; sim2.player.moveT = 1; sim2.player.dir = [1, 0];
  sim2.useAbility(0);                                // призвать волка
  var hitBefore = 0, g2 = 0;
  while (g2++ < 600 && !sim2.events.some(function (ev) { return ev.type === 'petHit'; })) sim2.step(DT);
  check('призывной волк атакует Кислотного паука (событие petHit, hp паука < 35)',
    sim2.events.some(function (ev) { return ev.type === 'petHit' && ev.kind === 'wolf'; }) && sp.hp < 35,
    'hp=' + sp.hp);

  // снаряд врага может убить героя (смерть от урона, не от теста)
  var c = prepKind('imp', 6, 'beast-imp-kill');
  c.sim.player.hp = 5;
  var g3 = 0;
  while (g3++ < 900 && c.sim.state === 'playing') c.sim.step(DT);
  check('снаряд Беса может убить героя (hp 5 → playerDied, state=dying)',
    c.sim.player.hp === 0 && (c.sim.state === 'dying' || c.sim.state === 'dead') &&
    c.sim.events.some(function (ev) { return ev.type === 'playerDied'; }));
})();

console.log(failures === 0 ? '\nALL BESTIARY CHECKS PASSED (' + checks + ')' : '\nFAILURES: ' + failures + ' of ' + checks);
process.exit(failures === 0 ? 0 : 1);
