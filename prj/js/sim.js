/* MAGIC M0 — головless-симуляция кор-лупа: герой, ратники, бой, смерть, рестарт.
   Без DOM: один и тот же код гоняется в браузере и в Node-тестах.
   Числа баланса — черновые (OQ-3), зафиксированы записью в docs/decision-log.md. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var BALANCE = {
    player: {
      hp: 100,
      speed: 2.0,          // тайлов/с — ориентир из specs/hero-warrior.md
      attackCd: 0.5,       // с
      attackDur: 0.4,      // 5 кадров по 0.08 с
      attackHitAt: 0.24,   // кадр 3 — момент нанесения (спека героя)
      damage: 25,
      arcCos: 0.5,         // дуга 120°
      range: 1.6           // тайлов от центра
    },
    ratnik: {
      hp: 45,              // 2 попадания воина
      speed: 1.7,
      aggroRadius: 8,      // тайлов (евклидова)
      windup: 0.6,         // с — телеграф до удара (specs/fx-attack-telegraph.md: 0.5–0.7)
      strike: 0.15,        // выпад на 1 тайл
      recover: 0.9,
      damage: 15
    },
    // Каменный страж — элита у Ядра (docs/02-content.md). Черновые числа (OQ-3).
    guardian: {
      hp: 160,
      speed: 1.2,
      aggroRadius: 8,
      windup: 0.7,
      strike: 0.15,
      recover: 1.0,
      damage: 20
    },
    // Ядро разлома: телеграфируемая волна вблизи (docs/03-procgen.md). Черновые числа.
    core: {
      hp: 200,
      aggroRadius: 3.5,    // тайлов — «вблизи»
      windup: 0.9,         // телеграф волны
      wave: 0.25,          // длительность раскрытия волны
      waveRadius: 3.0,     // радиус поражения волны (евклидов, от центра Ядра)
      damage: 25,
      cooldown: 1.8,
      death: 1.2           // анимация гибели/разрушения
    },
    sealing: { duration: 2.2 },
    death: { anim: 0.6, fade: 0.5 },
    repath: 0.4
  };

  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }

  function createRun(seed, opts) {
    opts = opts || {};
    var map = opts.map || Magic.ProcGen.generate(seed, opts.procgenOpts);
    var withCore = !opts.noCore && !!map.core;
    var hpMul = (typeof opts.enemyHpMul === 'number') ? opts.enemyHpMul : 1;
    var sim = {
      seed: String(opts.map ? (opts.seedLabel || map.seed) : map.seed),
      map: map,
      hub: !!opts.hub,
      balance: BALANCE,
      time: 0,
      state: 'playing',       // playing | dying | dead | sealing | sealed
      sealingT: 0,
      events: [],
      stats: { kills: 0, elapsed: 0 },
      player: null,
      enemies: [],
      core: null,
      enemyHpMul: hpMul,
      nextId: 1
    };

    sim.player = {
      id: 0,
      x: map.entry.x, y: map.entry.y,
      fromX: map.entry.x, fromY: map.entry.y,
      moveT: 1, moveDur: 0,
      dir: [0, 1],            // юг по умолчанию
      hp: (typeof opts.hp === 'number') ? opts.hp : BALANCE.player.hp,
      state: 'idle',          // idle|walk|attack|hurt|dead
      animT: 0,
      attackCd: 0,
      queuedDir: null,
      attackHitDone: false,
      hurtFlash: 0,
      dyingT: 0
    };
    // M2-01: бонусы экипировки (оружие → урон, доспех → броня, амулет → крит %)
    var mods = opts.mods || {};
    sim.player.damage = BALANCE.player.damage + (typeof mods.damage === 'number' ? mods.damage : 0);
    sim.player.armor = typeof mods.armor === 'number' ? mods.armor : 0;
    sim.player.crit = typeof mods.crit === 'number' ? mods.crit : 0;

    for (var i = 0; i < map.enemySpawns.length; i++) {
      var sp = map.enemySpawns[i];
      sim.enemies.push({
        id: sim.nextId++,
        kind: 'ratnik',
        x: sp.x, y: sp.y,
        fromX: sp.x, fromY: sp.y,
        moveT: 1, moveDur: 0,
        dir: [0, -1],
        hp: Math.round(BALANCE.ratnik.hp * hpMul),
        state: 'idle',        // idle|pursue|windup|strike|recover|dying|dead
        animT: 0, stateT: 0,
        path: null, repathT: 0,
        telegraph: null,      // {x,y,dir,t,dur}
        hurtFlash: 0,
        dyingT: 0
      });
    }

    // Каменный страж — всегда у Ядра (после ратников, чтобы не сдвигать индексы M0-тестов)
    if (withCore && map.guardianSpawn) {
      var gs = map.guardianSpawn;
      sim.enemies.push({
        id: sim.nextId++,
        kind: 'guardian',
        x: gs.x, y: gs.y,
        fromX: gs.x, fromY: gs.y,
        moveT: 1, moveDur: 0,
        dir: [0, -1],
        hp: Math.round(BALANCE.guardian.hp * hpMul),
        state: 'idle',
        animT: 0, stateT: 0,
        path: null, repathT: 0,
        telegraph: null,
        hurtFlash: 0,
        dyingT: 0
      });
    }

    // Ядро разлома — уничтожаемый объект с телеграфируемой волной
    if (withCore) {
      sim.core = {
        id: sim.nextId++,
        x: map.core.x, y: map.core.y,
        hp: BALANCE.core.hp,
        state: 'idle',        // idle|windup|wave|cooldown|dying|dead
        stateT: 0,
        telegraph: null,      // {t, dur, radius} — кольцо волны
        hurtFlash: 0
      };
    }

    sim.log = function (type, data) {
      var e = { t: sim.time, tick: Math.round(sim.time * 1000), type: type };
      if (data) for (var k in data) e[k] = data[k];
      sim.events.push(e);
      return e;
    };

    sim.inputMove = function (dx, dy) {
      // движение разрешено и во время запечатывания (specs/fx-seal-burst.md: эффект не
      // блокирует управление героем); атаки в sealing запрещены — см. inputAttack
      if (sim.state !== 'playing' && sim.state !== 'sealing') return;
      sim.player.queuedDir = [dx, dy];
    };
    sim.inputAttack = function () {
      if (sim.state !== 'playing') return;
      var p = sim.player;
      if (p.attackCd > 0 || p.state === 'attack') return;
      p.state = 'attack'; p.animT = 0; p.attackHitDone = false;
      p.attackCd = BALANCE.player.attackCd;
    };

    sim.tileFree = function (x, y, exceptEnt) {
      if (!Magic.ProcGen.isWalkable(map, x, y)) return false;
      if (sim.core && sim.core.state !== 'dead' && sim.core.x === x && sim.core.y === y) return false;
      var p = sim.player;
      if (!(p.state === 'dead') && p.x === x && p.y === y) return false;
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (e === exceptEnt) continue;
        if (e.state !== 'dead' && e.state !== 'dying' && e.x === x && e.y === y) return false;
      }
      return true;
    };

    sim.step = function (dt) {
      if (dt > 0.1) dt = 0.1;
      sim.time += dt;
      if (sim.state !== 'dead') sim.stats.elapsed = sim.time;
      if (sim.state === 'sealing' || sim.state === 'sealed') {
        // запечатывание: враги/Ядро не действуют и новые атаки запрещены (inputAttack),
        // но герой может двигаться (specs/fx-seal-burst.md); обратный портал закрыт (run.exitReverse)
        sim.sealingT += dt;
        if (sim.core && sim.core.state === 'dying') {
          sim.core.stateT += dt;
          if (sim.core.stateT >= BALANCE.core.death) sim.core.state = 'dead';
        }
        if (sim.state === 'sealing' && sim.sealingT >= BALANCE.sealing.duration) sim.state = 'sealed';
        stepPlayer(sim, dt);
        return;
      }
      stepPlayer(sim, dt);
      for (var i = 0; i < sim.enemies.length; i++) stepEnemy(sim, sim.enemies[i], dt);
      if (sim.core) stepCore(sim, dt);
      if (sim.state === 'dying') {
        sim.player.dyingT += dt;
        if (sim.player.dyingT >= BALANCE.death.anim) sim.state = 'dead';
      }
    };

    // мгновенное убийство героя — для тестов петли смерти
    sim.killPlayer = function (amount) {
      applyDamageToPlayer(sim, amount || 999);
    };

    return sim;
  }

  // ---- интерполяция дискретного шага по тайлам ----
  function beginStep(ent, nx, ny, speed) {
    ent.fromX = ent.x; ent.fromY = ent.y;
    ent.x = nx; ent.y = ny;
    ent.moveT = 0;
    ent.moveDur = 1 / speed;
    ent.dir = [nx - ent.fromX, ny - ent.fromY];
  }
  function advanceMove(ent, dt) {
    if (ent.moveT < 1) {
      ent.moveT = Math.min(1, ent.moveT + dt / ent.moveDur);
      return false;
    }
    return true;
  }
  function lerpPos(ent) {
    return {
      x: ent.fromX + (ent.x - ent.fromX) * ent.moveT,
      y: ent.fromY + (ent.y - ent.fromY) * ent.moveT
    };
  }

  function stepPlayer(sim, dt) {
    var p = sim.player, B = BALANCE.player;
    if (p.state === 'dead' || p.state === 'dying') { return; }
    p.attackCd = Math.max(0, p.attackCd - dt);
    p.hurtFlash = Math.max(0, p.hurtFlash - dt);

    if (p.state === 'attack') {
      p.animT += dt;
      if (!p.attackHitDone && p.animT >= B.attackHitAt) {
        p.attackHitDone = true;
        resolvePlayerAttack(sim);
      }
      if (p.animT >= B.attackDur) { p.state = 'idle'; }
      return; // во время атаки герой стоит
    }

    // движение: дискретные шаги с интерполяцией
    if (p.moveT < 1) { p.moveT = Math.min(1, p.moveT + dt / p.moveDur); }
    if (p.moveT >= 1 && p.queuedDir) {
      var d = p.queuedDir;
      p.queuedDir = null;
      if (d[0] !== 0 || d[1] !== 0) {
        p.dir = d;
        var nx = p.x + d[0], ny = p.y + d[1];
        if (Magic.ProcGen.isWalkable(sim.map, nx, ny)) {
          beginStep(p, nx, ny, B.speed);
          p.state = 'walk';
        } else {
          p.state = 'idle';
        }
      }
    } else if (p.moveT >= 1) {
      p.state = p.queuedDir ? p.state : 'idle';
    }
  }

  function resolvePlayerAttack(sim) {
    var p = sim.player, B = BALANCE.player;
    for (var i = 0; i < sim.enemies.length; i++) {
      var e = sim.enemies[i];
      if (e.state === 'dead' || e.state === 'dying') continue;
      var dx = e.x - p.x, dy = e.y - p.y;
      var d = Math.sqrt(dist2(e.x, e.y, p.x, p.y));
      if (d > B.range) continue;
      if (d === 0) { hitEnemy(sim, e); continue; }
      var dot = (dx * p.dir[0] + dy * p.dir[1]) / d;
      if (dot >= B.arcCos) hitEnemy(sim, e);
    }
    var c = sim.core;
    if (c && (c.state === 'idle' || c.state === 'windup' || c.state === 'wave' || c.state === 'cooldown')) {
      var cdx = c.x - p.x, cdy = c.y - p.y;
      var cd = Math.sqrt(dist2(c.x, c.y, p.x, p.y));
      if (cd <= B.range) {
        var cdot = cd === 0 ? 1 : (cdx * p.dir[0] + cdy * p.dir[1]) / cd;
        if (cdot >= B.arcCos) hitCore(sim, rollPlayerDamage(sim));
      }
    }
  }

  function hitCore(sim, amount) {
    var c = sim.core;
    c.hp -= amount;
    c.hurtFlash = 0.15;
    sim.log('coreHit', { id: c.id, hp: c.hp });
    if (c.hp <= 0 && c.state !== 'dying' && c.state !== 'dead') {
      c.hp = 0;
      c.state = 'dying'; c.stateT = 0; c.telegraph = null;
      sim.state = 'sealing';
      sim.sealingT = 0;
      sim.log('coreDestroyed', { id: c.id });
    }
  }

  function stepCore(sim, dt) {
    var c = sim.core, B = BALANCE.core, p = sim.player;
    c.hurtFlash = Math.max(0, c.hurtFlash - dt);
    if (c.state === 'dead') return;
    if (c.state === 'dying') return; // переход в sealing обрабатывает sim.step
    var heroAlive = p.state !== 'dead' && p.state !== 'dying';
    var d = Math.sqrt(dist2(c.x, c.y, p.x, p.y));

    if (c.state === 'idle') {
      c.stateT += dt;
      if (heroAlive && d <= B.aggroRadius) {
        c.state = 'windup'; c.stateT = 0;
        c.telegraph = { t: 0, dur: B.windup, radius: B.waveRadius };
        sim.log('coreWindup', { id: c.id, dist: d });
      }
      return;
    }
    if (c.state === 'windup') {
      c.stateT += dt;
      if (c.telegraph) c.telegraph.t = c.stateT;
      if (c.stateT >= B.windup) {
        c.state = 'wave'; c.stateT = 0;
        sim.log('coreWave', { id: c.id, radius: B.waveRadius });
        if (heroAlive && d <= B.waveRadius) applyDamageToPlayer(sim, B.damage);
      }
      return;
    }
    if (c.state === 'wave') {
      c.stateT += dt;
      if (c.stateT >= B.wave) { c.state = 'cooldown'; c.stateT = 0; c.telegraph = null; }
      return;
    }
    if (c.state === 'cooldown') {
      c.stateT += dt;
      if (c.stateT >= B.cooldown) { c.state = 'idle'; c.stateT = 0; }
      return;
    }
  }

  // Урон удара героя: базовый урон + бонус оружия; шанс крита (sim.player.crit, %) → ×2.
  function rollPlayerDamage(sim) {
    var p = sim.player;
    var dmg = (typeof p.damage === 'number') ? p.damage : BALANCE.player.damage;
    var crit = (typeof p.crit === 'number') ? p.crit : 0;
    if (crit > 0) {
      if (!sim.critRng) sim.critRng = Magic.RNG.makeRng(String(sim.seed) + ':crit');
      if (sim.critRng.next() * 100 < crit) { dmg *= 2; sim.log('crit', { dmg: dmg }); }
    }
    return dmg;
  }

  function hitEnemy(sim, e) {
    e.hp -= rollPlayerDamage(sim);
    e.hurtFlash = 0.15;
    sim.log('enemyHit', { id: e.id, hp: e.hp });
    if (e.hp <= 0) {
      e.state = 'dying'; e.dyingT = 0; e.telegraph = null;
      sim.stats.kills++;
      sim.log('enemyKilled', { id: e.id });
    }
  }

  function applyDamageToPlayer(sim, amount) {
    var p = sim.player;
    if (sim.state !== 'playing') return;
    if (p.state === 'dying' || p.state === 'dead') return;
    var armor = (typeof p.armor === 'number') ? p.armor : 0;
    var actual = Math.max(1, amount - armor);
    p.hp -= actual;
    p.hurtFlash = 0.2;
    sim.log('playerHit', { dmg: actual, raw: amount, hp: Math.max(0, p.hp) });
    if (p.hp <= 0) {
      p.hp = 0;
      p.state = 'dying'; p.dyingT = 0;
      sim.state = 'dying';
      sim.log('playerDied');
    }
  }

  function stepEnemy(sim, e, dt) {
    var B = (e.kind === 'guardian') ? BALANCE.guardian : BALANCE.ratnik, p = sim.player;
    e.hurtFlash = Math.max(0, e.hurtFlash - dt);

    if (e.state === 'dead') return;
    if (e.state === 'dying') {
      e.dyingT += dt;
      if (e.dyingT >= 0.6) { e.state = 'dead'; e.telegraph = null; }
      return;
    }

    e.repathT -= dt;
    var playerPos = lerpPos(p);
    var d2 = dist2(e.x, e.y, p.x, p.y);
    var heroAlive = p.state !== 'dead' && p.state !== 'dying';

    if (e.state === 'idle') {
      if (heroAlive && Math.sqrt(d2) <= B.aggroRadius) {
        e.state = 'pursue'; e.repathT = 0;
        sim.log('enemyAggro', { id: e.id });
      }
      return;
    }

    if (e.state === 'pursue') {
      if (!heroAlive) { e.state = 'idle'; return; }
      var man = Math.abs(p.x - e.x) + Math.abs(p.y - e.y);
      if (man === 1 && e.moveT >= 1) {
        // выбор цели выпад
        var dir = Math.abs(p.x - e.x) >= Math.abs(p.y - e.y)
          ? [p.x > e.x ? 1 : -1, 0] : [0, p.y > e.y ? 1 : -1];
        e.dir = dir;
        e.state = 'windup'; e.stateT = 0;
        e.telegraph = { x: e.x + dir[0], y: e.y + dir[1], dir: dir, t: 0, dur: B.windup };
        sim.log('telegraphStart', { id: e.id, x: e.telegraph.x, y: e.telegraph.y });
        return;
      }
      if (e.repathT <= 0) {
        e.path = Magic.ProcGen.bfsPath(sim.map, e.x, e.y, p.x, p.y);
        e.repathT = BALANCE.repath;
      }
      if (e.moveT < 1) { e.moveT = Math.min(1, e.moveT + dt / e.moveDur); return; }
      if (e.path && e.path.length > 1) {
        var nxt = e.path[1];
        // путь пересчитываем от текущей клетки: ищем следующий шаг
        if (nxt.x === e.x && nxt.y === e.y) { e.path = e.path.slice(1); if (e.path.length > 1) nxt = e.path[1]; else nxt = null; }
        if (nxt && (Math.abs(nxt.x - e.x) + Math.abs(nxt.y - e.y)) === 1 && sim.tileFree(nxt.x, nxt.y, e)) {
          beginStep(e, nxt.x, nxt.y, B.speed);
          e.path.shift();
        } else if (e.repathT > 0.05) {
          e.repathT = 0; // блок — пересчитать
        }
      }
      return;
    }

    if (e.state === 'windup') {
      e.stateT += dt;
      if (e.telegraph) e.telegraph.t = e.stateT;
      if (e.stateT >= B.windup) {
        e.state = 'strike'; e.stateT = 0;
        sim.log('telegraphHit', { id: e.id, x: e.telegraph.x, y: e.telegraph.y });
        // выпад на 1 тайл; если герой стоит на клетке удара — не затаптываем его, бьём с места
        var tx = e.telegraph.x, ty = e.telegraph.y;
        var heroHere = (p.x === tx && p.y === ty && p.state !== 'dying' && p.state !== 'dead');
        if (!heroHere && Magic.ProcGen.isWalkable(sim.map, tx, ty) && sim.tileFree(tx, ty, e)) {
          beginStep(e, tx, ty, 6);
        }
        e.telegraph.strikeAt = { x: tx, y: ty };
        if (heroHere && p.moveT >= 0.5) {
          applyDamageToPlayer(sim, B.damage);
        }
      }
      return;
    }

    if (e.state === 'strike') {
      e.stateT += dt;
      if (e.stateT >= B.strike) { e.state = 'recover'; e.stateT = 0; e.telegraph = null; }
      return;
    }

    if (e.state === 'recover') {
      e.stateT += dt;
      if (e.moveT < 1) e.moveT = Math.min(1, e.moveT + dt / e.moveDur);
      if (e.stateT >= B.recover) { e.state = 'pursue'; e.repathT = 0; }
      return;
    }
  }

  Magic.Sim = { createRun: createRun, BALANCE: BALANCE, lerpPos: lerpPos, dist2: dist2 };
})(typeof globalThis !== 'undefined' ? globalThis : this);
