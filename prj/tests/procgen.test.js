/* Проверки генерации: воспроизводимость по сиду (>=3 сида), связность входа и цели (BFS),
   связность всей области, наличие врагов. Запуск: node prj/tests/procgen.test.js */
'use strict';
require('../js/rng.js');
require('../js/procgen.js');
var Magic = globalThis.Magic;

var failures = 0;
function check(name, cond, detail) {
  if (cond) { console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failures++; console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')); }
}

var seeds = ['alpha-2026', 'magic-m0', 12345, 'ratnik'];
var crypto = require('crypto');

for (var s = 0; s < seeds.length; s++) {
  var seed = seeds[s];
  var a = Magic.ProcGen.generate(seed);
  var b = Magic.ProcGen.generate(seed);
  var sigA = Magic.ProcGen.layoutSignature(a);
  var sigB = Magic.ProcGen.layoutSignature(b);
  var hA = crypto.createHash('sha256').update(sigA).digest('hex').slice(0, 12);
  check('seed "' + seed + '": два вызова -> идентичная планировка', sigA === sigB, 'sha256/12=' + hA);

  var path = Magic.ProcGen.bfsPath(a, a.entry.x, a.entry.y, a.goal.x, a.goal.y);
  check('seed "' + seed + '": вход->цель существует BFS-маршрут', !!path, path ? 'len=' + (path.length - 1) : 'null');

  // вся площадь пола достижима из входа (крупнейшая связная область)
  var dist = Magic.ProcGen.bfs(a.tiles, a.w, a.h, a.entry.x, a.entry.y);
  var unreachable = 0;
  for (var i = 0; i < a.floorCells.length; i++) {
    var c = a.floorCells[i];
    if (dist[c.y * a.w + c.x] < 0) unreachable++;
  }
  check('seed "' + seed + '": все клетки пола связаны со входом', unreachable === 0,
    'floor=' + a.floorCells.length + ', unreachable=' + unreachable);

  check('seed "' + seed + '": стаи ратников заспавнены', a.enemySpawns.length >= 3,
    'enemies=' + a.enemySpawns.length + ', torches=' + a.torches.length + ', maxDist=' + a.maxDist);
}

// разные сиды -> разные планировки (осмысленность генерации)
var sig1 = Magic.ProcGen.layoutSignature(Magic.ProcGen.generate('alpha-2026'));
var sig2 = Magic.ProcGen.layoutSignature(Magic.ProcGen.generate('magic-m0'));
check('разные сиды дают разные планировки', sig1 !== sig2);

console.log(failures === 0 ? '\nALL PROCGEN CHECKS PASSED' : '\nFAILURES: ' + failures);
process.exit(failures === 0 ? 0 : 1);
