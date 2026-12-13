/* MAGIC M0 — процедурная генерация пещеры по docs/03-procgen.md:
   клеточный автомат -> сглаживание -> крупнейшая связная область;
   вход и цель разносятся максимально далеко (BFS по проходимости).
   Все функции чистые от глобального состояния: результат зависит только от сида. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};
  var RNG = Magic.RNG;

  var WALL = 0, FLOOR = 1;
  var DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  var DEFAULTS = {
    w: 44, h: 32,
    fill: 0.45,        // доля стен при инициализации
    smooth: 5,         // итераций сглаживания
    minArea: 320,      // минимум крупнейшей области, иначе детерминированный retry
    torchChance: 0.10, // вероятность факела у стены
    torchSpacing: 4,
    boneChance: 0.035,
    mushChance: 0.025,
    enemyPacks: 3,
    packSize: 2,
    goalGuard: 2
  };

  function idx(w, x, y) { return y * w + x; }

  function initRandom(w, h, fill, rng) {
    var t = new Array(w * h);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var border = (x === 0 || y === 0 || x === w - 1 || y === h - 1);
        t[idx(w, x, y)] = border ? WALL : (rng.next() < fill ? WALL : FLOOR);
      }
    }
    return t;
  }

  function wallCount(t, w, h, x, y) {
    var c = 0;
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) c++;
        else if (t[idx(w, nx, ny)] === WALL) c++;
      }
    }
    return c;
  }

  function smooth(t, w, h, iters) {
    t = t.slice();
    for (var it = 0; it < iters; it++) {
      var out = t.slice();
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { out[idx(w, x, y)] = WALL; continue; }
          var n = wallCount(t, w, h, x, y);
          if (n >= 5) out[idx(w, x, y)] = WALL;
          else if (n <= 2) out[idx(w, x, y)] = FLOOR;
        }
      }
      t = out;
    }
    return t;
  }

  // BFS от клетки по проходимости; возвращает массив дистанций (-1 = недостижимо)
  function bfs(t, w, h, sx, sy) {
    var dist = new Array(w * h).fill(-1);
    if (t[idx(w, sx, sy)] !== FLOOR) return dist;
    var q = [idx(w, sx, sy)];
    dist[q[0]] = 0;
    for (var head = 0; head < q.length; head++) {
      var cur = q[head], cx = cur % w, cy = (cur / w) | 0;
      for (var d = 0; d < 4; d++) {
        var nx = cx + DIRS4[d][0], ny = cy + DIRS4[d][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        var ni = idx(w, nx, ny);
        if (t[ni] === FLOOR && dist[ni] === -1) { dist[ni] = dist[cur] + 1; q.push(ni); }
      }
    }
    return dist;
  }

  function largestComponent(t, w, h) {
    var seen = new Array(w * h).fill(false);
    var best = null;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = idx(w, x, y);
        if (t[i] !== FLOOR || seen[i]) continue;
        var comp = [];
        var q = [i];
        seen[i] = true;
        for (var head = 0; head < q.length; head++) {
          var cur = q[head];
          comp.push(cur);
          var cx = cur % w, cy = (cur / w) | 0;
          for (var d = 0; d < 4; d++) {
            var nx = cx + DIRS4[d][0], ny = cy + DIRS4[d][1];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            var ni = idx(w, nx, ny);
            if (t[ni] === FLOOR && !seen[ni]) { seen[ni] = true; q.push(ni); }
          }
        }
        if (!best || comp.length > best.length) best = comp;
      }
    }
    return best;
  }

  function farthestFrom(t, w, h, dist, cells) {
    var best = -1, bestD = -1;
    for (var i = 0; i < cells.length; i++) {
      var d = dist[cells[i]];
      if (d > bestD) { bestD = d; best = cells[i]; }
    }
    return { x: best % w, y: (best / w) | 0, dist: bestD };
  }

  function tooClose(list, x, y, minD) {
    for (var i = 0; i < list.length; i++) {
      var dx = list[i].x - x, dy = list[i].y - y;
      if (dx * dx + dy * dy < minD * minD) return true;
    }
    return false;
  }

  function generate(seed, opts) {
    var P = Object.assign({}, DEFAULTS, opts || {});
    var baseU32 = RNG.seedToU32(seed);
    var w = P.w, h = P.h;
    var t, comp, attempt = 0;

    // retry детерминирован: солим базовый сид номером попытки
    for (;;) {
      var rng = RNG.makeRng((baseU32 + attempt * 0x9e3779b9) >>> 0);
      t = smooth(initRandom(w, h, P.fill, rng), w, h, P.smooth);
      comp = largestComponent(t, w, h);
      if (comp && comp.length >= P.minArea) { t = carveComponent(t, comp, w, h); break; }
      attempt++;
      if (attempt > 24) throw new Error('procgen: no cave >= minArea for seed ' + seed);
    }

    // диаметр области: две BFS -> максимально удалённые вход и цель
    var dist0 = bfs(t, w, h, comp[0] % w, (comp[0] / w) | 0);
    var a = farthestFrom(t, w, h, dist0, comp);
    var distA = bfs(t, w, h, a.x, a.y);
    var b = farthestFrom(t, w, h, distA, comp);
    var entry = rng_pick_end(rng, a, b);
    var goal = (entry === a) ? b : a;
    var dist = bfs(t, w, h, entry.x, entry.y);
    var maxDist = b.dist;

    // изолируем всё, что не входит в крупнейшую область
    var floorCells = [];
    for (var i = 0; i < comp.length; i++) floorCells.push({ x: comp[i] % w, y: (comp[i] / w) | 0 });

    // факелы у стен (пол рядом со стеной сверху), с интервалом; обязательно у входа и цели
    var torches = [{ x: entry.x, y: entry.y }];
    for (var i = 0; i < floorCells.length; i++) {
      var c = floorCells[i];
      if (c.x === entry.x && c.y === entry.y) continue;
      var hasWallNorth = t[idx(w, c.x, c.y - 1)] === WALL;
      if (!hasWallNorth) continue;
      if (tooClose(torches, c.x, c.y, P.torchSpacing)) continue;
      var r = RNG.hash2(c.x, c.y, baseU32 ^ 0x51ed) / 4294967296;
      if (r < P.torchChance) torches.push({ x: c.x, y: c.y });
    }
    // цель тоже освещена
    torches.push({ x: goal.x, y: goal.y });

    // декор: кости и грибы (не блокируют проход)
    var decor = [];
    for (var i = 0; i < floorCells.length; i++) {
      var c = floorCells[i];
      var r = (RNG.hash2(c.x, c.y, baseU32 ^ 0x9e37) >>> 8) / 16777216;
      if (r < P.boneChance) decor.push({ x: c.x, y: c.y, type: 'bones' });
      else if (r < P.boneChance + P.mushChance) decor.push({ x: c.x, y: c.y, type: 'mushroom' });
    }

    // стаи ратников: в глубине (дистанция от входа > 45% диаметра) + свита у цели
    var enemies = [];
    var deep = floorCells.filter(function (c) {
      var d = dist[idx(w, c.x, c.y)];
      return d >= maxDist * 0.45 && d < maxDist - 2;
    });
    var packRng = RNG.makeRng((baseU32 ^ 0xc0ffee) >>> 0);
    for (var p = 0; p < P.enemyPacks && deep.length > 0; p++) {
      var anchor = deep[packRng.int(deep.length)];
      if (tooClose(enemies, anchor.x, anchor.y, 6)) continue;
      for (var k = 0; k < P.packSize; k++) {
        var ox = packRng.range(-1, 1), oy = packRng.range(-1, 1);
        var ex = anchor.x + ox, ey = anchor.y + oy;
        if (ex < 0 || ey < 0 || ex >= w || ey >= h) continue;
        if (t[idx(w, ex, ey)] !== FLOOR) continue;
        enemies.push({ x: ex, y: ey });
      }
    }
    for (var g = 0; g < P.goalGuard; g++) {
      var gx = goal.x + (g === 0 ? -1 : 1);
      if (gx >= 0 && gx < w && t[idx(w, gx, goal.y)] === FLOOR) enemies.push({ x: gx, y: goal.y });
      else if (t[idx(w, goal.x, goal.y - 1)] === FLOOR && g === 0) enemies.push({ x: goal.x, y: goal.y - 1 });
    }
    // не спавним врагов на входе
    enemies = enemies.filter(function (e) { return dist[idx(w, e.x, e.y)] >= 4; });

    // Каменный страж (docs/02-content.md): элита у Ядра, всегда присутствует.
    // Ищем свободную проходимую клетку в окрестности Ядра (8-соседи, затем радиус 2).
    var guardian = findGuardianCell(t, w, h, goal, enemies);

    return {
      seed: String(seed),
      seedU32: baseU32,
      w: w, h: h,
      tiles: t,
      entry: entry,
      goal: goal,
      core: { x: goal.x, y: goal.y },
      guardianSpawn: guardian,
      maxDist: maxDist,
      torches: torches,
      decor: decor,
      enemySpawns: enemies,
      params: { enemyPacks: P.enemyPacks, packSize: P.packSize, goalGuard: P.goalGuard },
      floorCells: floorCells
    };
  }

  var ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  var RING2 = [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [2, -2], [-2, 2], [-2, -2]];

  function findGuardianCell(t, w, h, goal, taken) {
    var rings = [ORTHO, DIAG, RING2];
    for (var r = 0; r < rings.length; r++) {
      for (var i = 0; i < rings[r].length; i++) {
        var cx = goal.x + rings[r][i][0], cy = goal.y + rings[r][i][1];
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
        if (t[idx(w, cx, cy)] !== FLOOR) continue;
        var clash = false;
        for (var k = 0; k < taken.length; k++) {
          if (taken[k].x === cx && taken[k].y === cy) { clash = true; break; }
        }
        if (!clash) return { x: cx, y: cy };
      }
    }
    return { x: goal.x, y: goal.y };
  }

  // Междумирье — минимальный хаб (docs/01-gdd.md, шаг 1 кор-петли).
  // Фиксированная детерминированная комната: портал (goal) в глубине, герой у входа.
  function generateHub(seed) {
    var w = 25, h = 17;
    var tiles = new Array(w * h).fill(FLOOR);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) tiles[idx(w, x, y)] = WALL;
      }
    }
    // колонны-пилоны
    var pillars = [[8, 5], [12, 5], [16, 5], [8, 11], [12, 11], [16, 11]];
    for (var i = 0; i < pillars.length; i++) tiles[idx(w, pillars[i][0], pillars[i][1])] = WALL;

    var floorCells = [];
    for (var y2 = 1; y2 < h - 1; y2++) {
      for (var x2 = 1; x2 < w - 1; x2++) {
        if (tiles[idx(w, x2, y2)] === FLOOR) floorCells.push({ x: x2, y: y2 });
      }
    }
    var entry = { x: 4, y: 8 };
    var goal = { x: 20, y: 8 };
    var torchCells = [[6, 5], [6, 11], [18, 5], [18, 11], [12, 8]];
    var torches = torchCells.map(function (c) { return { x: c[0], y: c[1] }; });

    return {
      seed: String(seed),
      seedU32: RNG.seedToU32(seed),
      w: w, h: h,
      tiles: tiles,
      entry: entry,
      goal: goal,
      core: null,
      guardianSpawn: null,
      maxDist: Math.abs(goal.x - entry.x) + Math.abs(goal.y - entry.y),
      torches: torches,
      decor: [],
      enemySpawns: [],
      floorCells: floorCells
    };
  }

  function rng_pick_end(rng, a, b) { return rng.next() < 0.5 ? a : b; }

  function carveComponent(t, comp, w, h) {
    var out = new Array(w * h).fill(WALL);
    for (var i = 0; i < comp.length; i++) out[comp[i]] = FLOOR;
    return out;
  }

  function isWalkable(map, x, y) {
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
    return map.tiles[y * map.w + x] === FLOOR;
  }

  // путь BFS между двумя проходимыми клетками (null если недостижим)
  function bfsPath(map, ax, ay, bx, by) {
    var w = map.w, h = map.h;
    if (!isWalkable(map, ax, ay) || !isWalkable(map, bx, by)) return null;
    var prev = new Array(w * h).fill(-2);
    var start = ay * w + ax, target = by * w + bx;
    var q = [start];
    prev[start] = -1;
    for (var head = 0; head < q.length; head++) {
      var cur = q[head];
      if (cur === target) break;
      var cx = cur % w, cy = (cur / w) | 0;
      for (var d = 0; d < 4; d++) {
        var nx = cx + DIRS4[d][0], ny = cy + DIRS4[d][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        var ni = ny * w + nx;
        if (map.tiles[ni] === FLOOR && prev[ni] === -2) { prev[ni] = cur; q.push(ni); }
      }
    }
    if (prev[target] === -2) return null;
    var path = [];
    for (var p = target; p !== -1; p = prev[p]) path.push({ x: p % w, y: (p / w) | 0 });
    path.reverse();
    return path; // включая обе крайние клетки
  }

  // компактная сигнатура планировки — для тестов воспроизводимости
  function layoutSignature(map) {
    var s = map.tiles.join('');
    s += '|' + map.entry.x + ',' + map.entry.y + '->' + map.goal.x + ',' + map.goal.y;
    s += '|' + map.torches.map(function (c) { return c.x + ':' + c.y; }).join(',');
    s += '|' + map.decor.map(function (c) { return c.x + ':' + c.y + ':' + c.type; }).join(',');
    s += '|' + map.enemySpawns.map(function (c) { return c.x + ':' + c.y; }).join(',');
    if (map.guardianSpawn) s += '|g' + map.guardianSpawn.x + ':' + map.guardianSpawn.y;
    return s;
  }

  Magic.ProcGen = {
    WALL: WALL, FLOOR: FLOOR, DIRS4: DIRS4,
    generate: generate,
    generateHub: generateHub,
    bfs: bfs,
    isWalkable: isWalkable,
    bfsPath: bfsPath,
    layoutSignature: layoutSignature,
    DEFAULTS: DEFAULTS
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
