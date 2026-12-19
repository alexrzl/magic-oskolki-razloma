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
    goalGuard: 2,
    portal: 1          // M2-03: номер портала → виды врагов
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

  // ---- M2-03: бестиарий — виды врагов по номеру портала (детерминированно сидом) ----
  var ENEMY_KIND_ORDER = ['ratnik', 'spider', 'imp', 'wolf', 'wraith', 'salamander'];

  // Веса видов: на 1-м портале только ратники (обучение), далее виды открываются
  // (2 — паук, 3 — бес, 4 — волк и призрак, 5 — саламандра); доля ратников падает.
  function enemyKindWeights(portal) {
    var n = Math.max(1, Math.floor(portal || 1));
    var w = { ratnik: Math.max(30, 100 - 10 * (n - 1)) };
    if (n >= 2) w.spider = 35 + 5 * Math.min(n - 2, 4);
    if (n >= 3) w.imp = 30 + 4 * Math.min(n - 3, 4);
    if (n >= 4) {
      w.wolf = 30 + 4 * Math.min(n - 4, 4);
      w.wraith = 25 + 4 * Math.min(n - 4, 4);
    }
    if (n >= 5) w.salamander = 25 + 4 * Math.min(n - 5, 4);
    return w;
  }

  function pickEnemyKind(rng, weights, allowRatnik) {
    var total = 0, i, k;
    for (i = 0; i < ENEMY_KIND_ORDER.length; i++) {
      k = ENEMY_KIND_ORDER[i];
      if (!weights[k] || (!allowRatnik && k === 'ratnik')) continue;
      total += weights[k];
    }
    if (total <= 0) return 'ratnik';
    var r = rng.next() * total, acc = 0;
    for (i = 0; i < ENEMY_KIND_ORDER.length; i++) {
      k = ENEMY_KIND_ORDER[i];
      if (!weights[k] || (!allowRatnik && k === 'ratnik')) continue;
      acc += weights[k];
      if (r < acc) return k;
    }
    return 'ratnik';
  }

  // Раздаёт виды по стаям: стая 0 — ратники (M0/M1-совместимость, enemies[0]), стая 1 —
  // гарантированно новый вид (с портала 2), остальные — по весам портала (своя сид-соль).
  function assignEnemyKinds(enemies, portal, baseU32) {
    if (!enemies.length) return;
    var n = Math.max(1, Math.floor(portal || 1));
    if (n <= 1) { for (var i0 = 0; i0 < enemies.length; i0++) enemies[i0].kind = 'ratnik'; return; }
    var weights = enemyKindWeights(n);
    var rng = RNG.makeRng((baseU32 ^ 0x4b1d5a) >>> 0);
    var groups = [], index = {};
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i];
      var key = (e.pack === undefined || e.pack === null) ? ('i' + i) : String(e.pack);
      if (index[key] === undefined) { index[key] = groups.length; groups.push({ members: [] }); }
      groups[index[key]].members.push(e);
    }
    for (var gi = 0; gi < groups.length; gi++) {
      var kind;
      if (gi === 0) kind = 'ratnik';
      else if (gi === 1 && n >= 2) kind = pickEnemyKind(rng, weights, false);
      else kind = pickEnemyKind(rng, weights, true);
      for (var m = 0; m < groups[gi].members.length; m++) groups[gi].members[m].kind = kind;
    }
  }

  function generate(seed, opts) {
    if (opts && (opts.type === 'shard' || opts.mapType === 'shard')) return generateShard(seed, opts);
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
        enemies.push({ x: ex, y: ey, pack: p });
      }
    }
    for (var g = 0; g < P.goalGuard; g++) {
      var gx = goal.x + (g === 0 ? -1 : 1);
      if (gx >= 0 && gx < w && t[idx(w, gx, goal.y)] === FLOOR) enemies.push({ x: gx, y: goal.y, pack: 'goal' });
      else if (t[idx(w, goal.x, goal.y - 1)] === FLOOR && g === 0) enemies.push({ x: goal.x, y: goal.y - 1, pack: 'goal' });
    }
    // не спавним врагов на входе
    enemies = enemies.filter(function (e) { return dist[idx(w, e.x, e.y)] >= 4; });

    // Факелы — внешние объекты движка (decision-log 2026-12-13)
    var blocked = buildBlocked(w, h, t, torches, entry, goal);
    enemies = enemies.filter(function (e) { return !blocked[idx(w, e.x, e.y)]; });
    // досыпаем свиту у цели, если фильтр убрал goalGuard-спавны (детерминированно)
    var nearGoalCount = 0;
    for (var gi0 = 0; gi0 < enemies.length; gi0++)
      if (Math.abs(enemies[gi0].x - goal.x) + Math.abs(enemies[gi0].y - goal.y) <= 3) nearGoalCount++;
    var gdirs = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [1, -1], [-1, 1]];
    for (var gd = 0; gd < gdirs.length && nearGoalCount < P.goalGuard; gd++) {
      var gx2 = goal.x + gdirs[gd][0], gy2 = goal.y + gdirs[gd][1];
      if (gx2 < 1 || gy2 < 1 || gx2 >= w - 1 || gy2 >= h - 1) continue;
      if (t[idx(w, gx2, gy2)] !== FLOOR || blocked[idx(w, gx2, gy2)]) continue;
      var dup = false;
      for (var ei = 0; ei < enemies.length; ei++)
        if (enemies[ei].x === gx2 && enemies[ei].y === gy2) { dup = true; break; }
      if (dup) continue;
      enemies.push({ x: gx2, y: gy2, pack: 'top' + gd });
      nearGoalCount++;
    }

    // M2-03: виды врагов по стаям (детерминированно; portal=1 → все ратники)
    assignEnemyKinds(enemies, P.portal, baseU32);
    for (var ki = 0; ki < enemies.length; ki++) delete enemies[ki].pack;

    // Каменный страж (docs/02-content.md): элита у Ядра, всегда присутствует.
    // Ищем свободную проходимую клетку в окрестности Ядра (8-соседи, затем радиус 2).
    var guardian = findGuardianCell(t, w, h, goal, enemies, blocked);

    return {
      seed: String(seed),
      seedU32: baseU32,
      type: 'cave',
      w: w, h: h,
      tiles: t,
      blocked: blocked,
      entry: entry,
      goal: goal,
      core: { x: goal.x, y: goal.y },
      guardianSpawn: guardian,
      maxDist: maxDist,
      torches: torches,
      decor: decor,
      enemySpawns: enemies,
      params: { enemyPacks: P.enemyPacks, packSize: P.packSize, goalGuard: P.goalGuard, portal: P.portal },
      floorCells: floorCells
    };
  }

  // ---- M3-01: Осколок — парящие острова в пустоте, соединённые мостами; свет — кристаллы ----
  // Интерфейс карты тот же, что у пещеры (generate), чтобы sim/run/render работали без ветвлений.
  function generateShard(seed, opts) {
    var P = Object.assign({}, DEFAULTS, opts || {});
    var baseU32 = RNG.seedToU32(seed);
    var w = P.w, h = P.h;
    var t, comp, islands, bridges, attempt = 0, rng;
    for (;;) {
      rng = RNG.makeRng((baseU32 + attempt * 0x9e3779b9) >>> 0);
      t = new Array(w * h).fill(WALL);
      islands = [];
      var tries = 0;
      while (islands.length < 5 && tries < 400) {
        tries++;
        var cx = 6 + rng.int(w - 12), cy = 4 + rng.int(h - 8);
        var ok = true;
        for (var qi = 0; qi < islands.length; qi++) {
          var qdx = islands[qi].x - cx, qdy = islands[qi].y - cy;
          if (qdx * qdx + qdy * qdy < 64) { ok = false; break; }
        }
        if (ok) islands.push({ x: cx, y: cy });
      }
      if (islands.length >= 4) {
        for (var ri = 0; ri < islands.length; ri++) {
          islands[ri].rx = 3 + rng.int(3);   // 3..5
          islands[ri].ry = 2 + rng.int(3);   // 2..4
        }
        for (var si = 0; si < islands.length; si++) {
          var is = islands[si];
          for (var dy = -is.ry; dy <= is.ry; dy++) for (var dx = -is.rx; dx <= is.rx; dx++) {
            var fx = is.x + dx, fy = is.y + dy;
            if (fx < 0 || fy < 0 || fx >= w || fy >= h) continue;
            if ((dx * dx) / (is.rx * is.rx) + (dy * dy) / (is.ry * is.ry) <= 1) t[idx(w, fx, fy)] = FLOOR;
          }
        }
        // мосты: каждый следующий остров соединяется с ближайшим из уже подключённых (дерево).
        bridges = [];
        var bridgeSeen = {};
        for (var bi = 1; bi < islands.length; bi++) {
          var best = null, bestD = Infinity;
          for (var bj = 0; bj < bi; bj++) {
            var bdx = islands[bj].x - islands[bi].x, bdy = islands[bj].y - islands[bi].y;
            if (bdx * bdx + bdy * bdy < bestD) { bestD = bdx * bdx + bdy * bdy; best = islands[bj]; }
          }
          var px = islands[bi].x, py = islands[bi].y;
          var horizFirst = (rng.int(2) === 0);
          var carveBridgeCell = function (bx, by) {
            if (bx < 0 || by < 0 || bx >= w || by >= h) return;
            if (!bridgeSeen[bx + ',' + by]) { bridgeSeen[bx + ',' + by] = 1; bridges.push({ x: bx, y: by }); }
            if (t[idx(w, bx, by)] !== FLOOR) t[idx(w, bx, by)] = FLOOR;
          };
          if (horizFirst) {
            while (px !== best.x) { px += (best.x > px) ? 1 : -1; carveBridgeCell(px, py); }
            while (py !== best.y) { py += (best.y > py) ? 1 : -1; carveBridgeCell(px, py); }
          } else {
            while (py !== best.y) { py += (best.y > py) ? 1 : -1; carveBridgeCell(px, py); }
            while (px !== best.x) { px += (best.x > px) ? 1 : -1; carveBridgeCell(px, py); }
          }
        }
        comp = largestComponent(t, w, h);
        if (comp && comp.length >= 160) break;
      }
      attempt++;
      if (attempt > 32) throw new Error('procgen: no shard >= minArea for seed ' + seed);
    }

    var dist0 = bfs(t, w, h, comp[0] % w, (comp[0] / w) | 0);
    var a = farthestFrom(t, w, h, dist0, comp);
    var distA = bfs(t, w, h, a.x, a.y);
    var b = farthestFrom(t, w, h, distA, comp);
    var entry = rng_pick_end(rng, a, b);
    var goal = (entry === a) ? b : a;
    var dist = bfs(t, w, h, entry.x, entry.y);
    var maxDist = b.dist;

    var floorCells = [];
    for (var fi = 0; fi < comp.length; fi++) floorCells.push({ x: comp[fi] % w, y: (comp[fi] / w) | 0 });

    // свет — кристаллы: у входа, у Ядра и россыпью по островам (не блокируют клетку)
    var crystals = [{ x: entry.x, y: entry.y }, { x: goal.x, y: goal.y }];
    for (var cj = 0; cj < floorCells.length && crystals.length < 14; cj++) {
      var cc = floorCells[cj];
      if ((cc.x === entry.x && cc.y === entry.y) || (cc.x === goal.x && cc.y === goal.y)) continue;
      var cr = (RNG.hash2(cc.x, cc.y, baseU32 ^ 0xc2a5) >>> 8) / 16777216;
      if (cr < 0.08 && !tooClose(crystals, cc.x, cc.y, 4)) crystals.push({ x: cc.x, y: cc.y });
    }
    var blocked = new Uint8Array(w * h);

    // стаи: в глубине (как в пещере) + свита у Ядра
    var enemies = [];
    var deep = floorCells.filter(function (c) {
      var d = dist[idx(w, c.x, c.y)];
      return d >= maxDist * 0.45 && d < maxDist - 2;
    });
    if (deep.length < 3) deep = floorCells.filter(function (c) { return dist[idx(w, c.x, c.y)] >= 4; });
    var packRng = RNG.makeRng((baseU32 ^ 0xc0ffee) >>> 0);
    for (var p = 0; p < P.enemyPacks && deep.length > 0; p++) {
      var anchor = deep[packRng.int(deep.length)];
      if (tooClose(enemies, anchor.x, anchor.y, 6)) continue;
      for (var k = 0; k < P.packSize; k++) {
        var ox = packRng.range(-1, 1), oy = packRng.range(-1, 1);
        var ex = anchor.x + ox, ey = anchor.y + oy;
        if (ex < 0 || ey < 0 || ex >= w || ey >= h) continue;
        if (t[idx(w, ex, ey)] !== FLOOR) continue;
        enemies.push({ x: ex, y: ey, pack: p });
      }
    }
    for (var g = 0; g < P.goalGuard; g++) {
      var gx = goal.x + (g === 0 ? -1 : 1);
      if (gx >= 0 && gx < w && t[idx(w, gx, goal.y)] === FLOOR) enemies.push({ x: gx, y: goal.y, pack: 'goal' });
      else if (t[idx(w, goal.x, goal.y - 1)] === FLOOR && g === 0) enemies.push({ x: goal.x, y: goal.y - 1, pack: 'goal' });
    }
    enemies = enemies.filter(function (e) { return dist[idx(w, e.x, e.y)] >= 4; });
    var nearGoalCount = 0;
    for (var gi0 = 0; gi0 < enemies.length; gi0++)
      if (Math.abs(enemies[gi0].x - goal.x) + Math.abs(enemies[gi0].y - goal.y) <= 3) nearGoalCount++;
    var gdirs = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [1, -1], [-1, 1]];
    for (var gd = 0; gd < gdirs.length && nearGoalCount < P.goalGuard; gd++) {
      var gx2 = goal.x + gdirs[gd][0], gy2 = goal.y + gdirs[gd][1];
      if (gx2 < 1 || gy2 < 1 || gx2 >= w - 1 || gy2 >= h - 1) continue;
      if (t[idx(w, gx2, gy2)] !== FLOOR) continue;
      var dup = false;
      for (var ei = 0; ei < enemies.length; ei++)
        if (enemies[ei].x === gx2 && enemies[ei].y === gy2) { dup = true; break; }
      if (dup) continue;
      enemies.push({ x: gx2, y: gy2, pack: 'top' + gd });
      nearGoalCount++;
    }
    assignEnemyKinds(enemies, P.portal, baseU32);
    for (var ki = 0; ki < enemies.length; ki++) delete enemies[ki].pack;
    var guardian = findGuardianCell(t, w, h, goal, enemies, blocked);

    return {
      seed: String(seed), seedU32: baseU32, type: 'shard',
      w: w, h: h, tiles: t, blocked: blocked,
      entry: entry, goal: goal, core: { x: goal.x, y: goal.y },
      guardianSpawn: guardian, maxDist: maxDist,
      torches: [], crystals: crystals, decor: [],
      islands: islands, bridges: bridges,
      enemySpawns: enemies,
      params: { enemyPacks: P.enemyPacks, packSize: P.packSize, goalGuard: P.goalGuard, portal: P.portal },
      floorCells: floorCells
    };
  }

  var ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  var RING2 = [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [2, -2], [-2, 2], [-2, -2]];

  function findGuardianCell(t, w, h, goal, taken, blocked) {
    var rings = [ORTHO, DIAG, RING2];
    for (var r = 0; r < rings.length; r++) {
      for (var i = 0; i < rings[r].length; i++) {
        var cx = goal.x + rings[r][i][0], cy = goal.y + rings[r][i][1];
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
        if (t[idx(w, cx, cy)] !== FLOOR) continue;
        if (blocked && blocked[idx(w, cx, cy)]) continue;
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
    var blocked = buildBlocked(w, h, tiles, torches, entry, goal);

    return {
      seed: String(seed),
      seedU32: RNG.seedToU32(seed),
      type: 'hub',
      w: w, h: h,
      tiles: tiles,
      blocked: blocked,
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
    var i = y * map.w + x;
    if (map.tiles[i] !== FLOOR) return false;
    return !(map.blocked && map.blocked[i]);
  }

  // достижимость a->b с учётом блокировок (для guard-проверки связности)
  function reachableWithBlocked(t, blocked, w, h, a, b) {
    var seen = new Uint8Array(w * h);
    var target = idx(w, b.x, b.y);
    var q = [idx(w, a.x, a.y)];
    seen[q[0]] = 1;
    for (var head = 0; head < q.length; head++) {
      var cur = q[head];
      if (cur === target) return true;
      var cx = cur % w, cy = (cur / w) | 0;
      for (var d = 0; d < 4; d++) {
        var nx = cx + DIRS4[d][0], ny = cy + DIRS4[d][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        var ni = ny * w + nx;
        if (t[ni] !== FLOOR || blocked[ni] || seen[ni]) continue;
        seen[ni] = 1; q.push(ni);
      }
    }
    return false;
  }

  // Факелы — внешние объекты: их клетки блокируют проход, кроме входа
  // (обратный портал) и цели (Ядро/портал). Если блокировка разрывает маршрут
  // вход->цель, снимаем блокировки с факелов (детерминированно, с конца списка).
  function buildBlocked(w, h, t, torches, entry, goal) {
    var blocked = new Uint8Array(w * h);
    for (var i = 0; i < torches.length; i++) {
      var tc = torches[i];
      if (tc.x === entry.x && tc.y === entry.y) continue;
      if (tc.x === goal.x && tc.y === goal.y) continue;
      blocked[idx(w, tc.x, tc.y)] = 1;
    }
    var guard = 0;
    while (!reachableWithBlocked(t, blocked, w, h, entry, goal) && guard < torches.length) {
      for (var j = torches.length - 1; j >= 0; j--) {
        var k = idx(w, torches[j].x, torches[j].y);
        if (blocked[k]) { blocked[k] = 0; break; }
      }
      guard++;
    }
    return blocked;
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
        if (isWalkable(map, nx, ny) && prev[ni] === -2) { prev[ni] = cur; q.push(ni); }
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
    var s = (map.type || 'cave') + ':' + map.tiles.join('');
    s += '|' + map.entry.x + ',' + map.entry.y + '->' + map.goal.x + ',' + map.goal.y;
    s += '|' + map.torches.map(function (c) { return c.x + ':' + c.y; }).join(',');
    if (map.crystals) s += '|c' + map.crystals.map(function (c) { return c.x + ':' + c.y; }).join(',');
    s += '|' + map.decor.map(function (c) { return c.x + ':' + c.y + ':' + c.type; }).join(',');
    s += '|' + map.enemySpawns.map(function (c) { return c.x + ':' + c.y; }).join(',');
    if (map.guardianSpawn) s += '|g' + map.guardianSpawn.x + ':' + map.guardianSpawn.y;
    return s;
  }

  Magic.ProcGen = {
    WALL: WALL, FLOOR: FLOOR, DIRS4: DIRS4,
    generate: generate,
    generateShard: generateShard,
    generateHub: generateHub,
    bfs: bfs,
    isWalkable: isWalkable,
    bfsPath: bfsPath,
    layoutSignature: layoutSignature,
    DEFAULTS: DEFAULTS,
    enemyKindWeights: enemyKindWeights
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
