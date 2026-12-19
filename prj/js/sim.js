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
      range: 1.6,          // тайлов от центра
      // Запрос владельца 2026-12-19: медленная регенерация HP (на баланс влияет мало):
      // +1 HP раз в interval с, только если delay с не было урона (см. stepPlayer).
      // 2026-12-19: по запросу владельца интервал 3.6 → 1 с (rate ≈1 HP/с); задержка 4 с без урона.
      regen: { delay: 4, interval: 1, amount: 1 }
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
    // M2-03: бестиарий (черновые числа, decision-log 2026-12-19)
    imp: {
      hp: 30, speed: 1.6, aggroRadius: 10,
      windup: 0.7, strike: 0.15, recover: 1.0, damage: 10,
      range: 6, projectileSpeed: 5.5, cooldown: 1.6
    },
    spider: {
      hp: 35, speed: 1.9, aggroRadius: 7,
      windup: 0.5, strike: 0.15, recover: 0.8, damage: 6, range: 1,
      poisonDps: 4, poisonDur: 4
    },
    salamander: {
      hp: 55, speed: 1.7, aggroRadius: 8,
      windup: 0.55, strike: 0.15, recover: 0.9, damage: 10, range: 1,
      burnDps: 3, burnDur: 3
    },
    wolf: {
      hp: 30, speed: 2.6, aggroRadius: 9,
      windup: 0.45, strike: 0.12, recover: 0.7, damage: 8, range: 1,
      dashRange: 4, dashDist: 3, dashWindup: 0.5, dashCd: 4.0
    },
    wraith: {
      hp: 40, speed: 1.5, aggroRadius: 9,
      windup: 0.8, strike: 0.15, recover: 1.1, damage: 9,
      range: 7, projectileSpeed: 4.5, cooldown: 2.2,
      evadePeriod: 3.5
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
    var CL = Magic.Classes;
    if (!CL) throw new Error('Sim.createRun: Magic.Classes не загружен (нужен js/classes.js до sim.js)');
    var classId = (opts.classId && CL.isClass(opts.classId)) ? opts.classId : 'warrior';
    var cls = CL.get(classId);
    var heroLevel = (typeof opts.level === 'number' && opts.level >= 1) ? Math.floor(opts.level) : 1;
    var classHp = cls.hp + (heroLevel - 1) * cls.hpPerLevel;
    var map = opts.map || Magic.ProcGen.generate(seed, opts.procgenOpts);
    var withCore = !opts.noCore && !!map.core;
    var hpMul = (typeof opts.enemyHpMul === 'number') ? opts.enemyHpMul : 1;
    var damageMul = (typeof opts.enemyDamageMul === 'number') ? opts.enemyDamageMul : 1;
    var sim = {
      seed: String(opts.map ? (opts.seedLabel || map.seed) : map.seed),
      map: map,
      hub: !!opts.hub,
      balance: BALANCE,
      time: 0,
      state: 'playing',       // playing | dying | dead | sealing | sealed
      sealingT: 0,
      events: [],
      stats: { kills: 0, elapsed: 0, xp: 0 },
      player: null,
      enemies: [],
      pets: [],              // M2-02: призванные существа (стая Призывателя)
      projectiles: [],       // M2-02: снаряды (огонь/лёд)
      fx: [],                // M2-02: короткоживущие визуальные эффекты способностей
      core: null,
      enemyHpMul: hpMul,
      enemyDamageMul: damageMul,   // M3-02: множитель урона врагов (кривая портала × пресет сложности)
      nextId: 1
    };

    sim.player = {
      id: 0,
      x: map.entry.x, y: map.entry.y,
      fromX: map.entry.x, fromY: map.entry.y,
      moveT: 1, moveDur: 0,
      dir: [0, 1],            // юг по умолчанию
      hp: (typeof opts.hp === 'number') ? opts.hp : classHp,
      maxHp: classHp,
      classId: classId,
      level: heroLevel,
      xp: (typeof opts.xp === 'number' && opts.xp >= 0) ? opts.xp : 0,
      state: 'idle',          // idle|walk|attack|hurt|dead
      animT: 0,
      attackCd: 0,
      queuedDir: null,
      attackHitDone: false,
      hurtFlash: 0,
      dyingT: 0
    };
    // M2-02: ресурс класса (Ярость/Мана), кулдауны слотов 0..2, текущая способность
    sim.player.resourceId = cls.resource.id;
    sim.player.resourceMax = cls.resource.max;
    sim.player.resource = cls.resource.start;
    sim.player.abilityCd = [0, 0, 0];
    sim.player.attackSlot = 0;
    sim.player.attackAbility = null;
    sim.player.combatT = -100;
    // Запрос владельца: таймер последнего урона и накопитель медленной регенерации HP
    sim.player.lastHurtT = -1000;
    sim.player.regenAcc = 0;
    // M2-03: яд/поджог (DoT по герою)
    sim.player.poisonT = 0; sim.player.poisonDps = 0; sim.player.poisonAcc = 0;
    sim.player.burnT = 0; sim.player.burnDps = 0; sim.player.burnAcc = 0;
    // M2-01: бонусы экипировки (оружие → урон, доспех → броня, амулет → крит %)
    // M2-02: базовый урон и рост от уровня — из класса
    var mods = opts.mods || {};
    sim.player.damage = cls.damage + (heroLevel - 1) * cls.damagePerLevel + (typeof mods.damage === 'number' ? mods.damage : 0);
    sim.player.armor = typeof mods.armor === 'number' ? mods.armor : 0;
    sim.player.crit = typeof mods.crit === 'number' ? mods.crit : 0;

    for (var i = 0; i < map.enemySpawns.length; i++) {
      var sp = map.enemySpawns[i];
      var ekind = (sp.kind && BALANCE[sp.kind]) ? sp.kind : 'ratnik';
      var EB = BALANCE[ekind] || BALANCE.ratnik;
      sim.enemies.push({
        id: sim.nextId++,
        kind: ekind,
        x: sp.x, y: sp.y,
        fromX: sp.x, fromY: sp.y,
        moveT: 1, moveDur: 0,
        dir: [0, -1],
        hp: Math.round(EB.hp * hpMul),
        state: 'idle',        // idle|pursue|windup|strike|recover|dying|dead
        animT: 0, stateT: 0,
        path: null, repathT: 0,
        telegraph: null,      // {x,y,dir,t,dur}
        hurtFlash: 0,
        dyingT: 0,
        slowT: 0, slowFactor: 1,
        shotCd: 0, dashCd: 0,
        evade: ekind === 'wraith' ? 1 : 0, evadeT: 0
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
        dyingT: 0,
        slowT: 0, slowFactor: 1,
        shotCd: 0, dashCd: 0, evade: 0, evadeT: 0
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
      sim.useAbility(0);
    };

    // M2-02: способность слота 0..2 (клавиши 1–3 / клик по слоту HUD).
    // Стоимость списывается в начале каста, эффект — в момент attackHitAt (0.24 с).
    sim.useAbility = function (slot) {
      if (sim.state !== 'playing' || sim.hub) return false;
      var p = sim.player;
      if (p.state === 'dead' || p.state === 'dying' || p.state === 'attack') return false;
      var c = CL.get(p.classId);
      if (!c) return false;
      var ab = c.abilities[slot];
      if (!ab) return false;
      if (p.abilityCd[slot] > 0) return false;
      if (p.resource < ab.cost) return false;
      if (ab.kind === 'summon' && sim.pets.length + ab.pets.length > CL.MAX_PETS) return false;
      if (ab.kind === 'chain' && chainTargets(sim, ab).length === 0) return false;
      p.resource -= ab.cost;
      p.state = 'attack'; p.animT = 0; p.attackHitDone = false;
      p.attackSlot = slot; p.attackAbility = ab.id;
      p.abilityCd[slot] = ab.cd;
      if (slot === 0) p.attackCd = ab.cd;
      p.combatT = sim.time;   // Ярость не угасает, пока идёт каст/бой
      sim.log('abilityUsed', { id: ab.id, slot: slot, cost: ab.cost });
      return true;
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
      for (var pi = 0; pi < sim.pets.length; pi++) {
        var pet = sim.pets[pi];
        if (pet === exceptEnt) continue;
        if (pet.state !== 'dead' && pet.x === x && pet.y === y) return false;
      }
      return true;
    };

    // Запрос владельца 2026-12-19: призывной зверь всегда пропускает героя.
    // petAt — питомец на клетке; canHeroEnter — герой может шагнуть (стена/враги/Ядро — нет,
    // питомец — да: в stepPlayer происходит обмен местами, эффект «герой прошёл сквозь зверя»).
    sim.petAt = function (x, y) {
      for (var i = 0; i < sim.pets.length; i++) {
        var pet = sim.pets[i];
        if (pet.state !== 'dead' && pet.x === x && pet.y === y) return pet;
      }
      return null;
    };
    sim.canHeroEnter = function (x, y) {
      if (!Magic.ProcGen.isWalkable(map, x, y)) return false;
      if (sim.core && sim.core.state !== 'dead' && sim.core.x === x && sim.core.y === y) return false;
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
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
        ageFx(sim, dt);
        return;
      }
      stepPlayer(sim, dt);
      for (var i = 0; i < sim.enemies.length; i++) stepEnemy(sim, sim.enemies[i], dt);
      stepPets(sim, dt);
      if (sim.core) stepCore(sim, dt);
      stepProjectiles(sim, dt);
      ageFx(sim, dt);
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
    tickDots(sim, dt);
    if (sim.state === 'dying' || sim.state === 'dead') return;   // DoT добил героя; sealing — не повод стоять
    // Медленная регенерация HP: +amount раз в interval с, если delay с не было урона;
    // не выше maxHp. Любой урон сбрасывает таймер и накопитель (applyDamageToPlayer).
    var rg = B.regen;
    if (rg && p.hp > 0 && p.hp < p.maxHp && (sim.state === 'playing' || sim.state === 'sealing' || sim.state === 'sealed') &&
        sim.time - p.lastHurtT >= rg.delay) {
      p.regenAcc = (p.regenAcc || 0) + dt;
      if (p.regenAcc >= rg.interval) {
        p.regenAcc -= rg.interval;
        p.hp = Math.min(p.maxHp, p.hp + rg.amount);
        sim.log('playerRegen', { hp: p.hp });
      }
    }
    for (var ci = 0; ci < p.abilityCd.length; ci++) p.abilityCd[ci] = Math.max(0, p.abilityCd[ci] - dt);
    // M2-02: Мана регенерирует; Ярость угасает вне боя (спустя decayDelay без урона/ударов)
    var cls = Magic.Classes.get(p.classId);
    if (cls) {
      var res = cls.resource;
      if (res.regen > 0) p.resource = Math.min(p.resourceMax, p.resource + res.regen * dt);
      if (res.decay > 0 && sim.time - p.combatT > res.decayDelay) p.resource = Math.max(0, p.resource - res.decay * dt);
    }

    if (p.state === 'attack') {
      p.animT += dt;
      if (!p.attackHitDone && p.animT >= B.attackHitAt) {
        p.attackHitDone = true;
        resolvePlayerAbility(sim);
      }
      if (p.animT >= B.attackDur) { p.state = 'idle'; p.attackAbility = null; }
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
          var passPet = sim.petAt(nx, ny);
          if (passPet) {
            // Запрос владельца: зверь пропускает героя — обмен местами. Оба визуально
            // скользят навстречу: герой на клетку зверя, зверь на прежнюю клетку героя.
            passPet.fromX = nx; passPet.fromY = ny;
            passPet.x = p.x; passPet.y = p.y;
            passPet.moveT = 0; passPet.moveDur = 1 / B.speed;
            passPet.dir = [-d[0], -d[1]];
            passPet.path = null; passPet.repathT = 0;
            sim.log('petSwap', { id: passPet.id, kind: passPet.kind });
          }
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

  function gainRage(sim, amount) {
    if (!amount) return;
    var p = sim.player;
    if (p.resourceId !== 'rage') return;
    p.resource = Math.min(p.resourceMax, p.resource + amount);
  }

  // M2-02: эффект способности в момент удара (animT >= attackHitAt).
  // melee — прежняя дуговая атака Воина (совместимость M0/M1); у остальных классов свой kind.
  function resolvePlayerAbility(sim) {
    var p = sim.player, CL = Magic.Classes;
    var cls = CL.get(p.classId);
    if (!cls) return;
    var ab = cls.abilities[p.attackSlot] || cls.abilities[0];
    var gain = cls.resource.gain || {};

    if (ab.kind === 'melee') {
      var hits = 0;
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (e.state === 'dead' || e.state === 'dying') continue;
        var dx = e.x - p.x, dy = e.y - p.y;
        var d = Math.sqrt(dist2(e.x, e.y, p.x, p.y));
        if (d > ab.range) continue;
        if (d === 0) { hitEnemy(sim, e); hits++; continue; }
        var dot = (dx * p.dir[0] + dy * p.dir[1]) / d;
        if (dot >= ab.arcCos) { hitEnemy(sim, e); hits++; }
      }
      var c = sim.core;
      if (c && (c.state === 'idle' || c.state === 'windup' || c.state === 'wave' || c.state === 'cooldown')) {
        var cdx = c.x - p.x, cdy = c.y - p.y;
        var cd = Math.sqrt(dist2(c.x, c.y, p.x, p.y));
        if (cd <= ab.range) {
          var cdot = cd === 0 ? 1 : (cdx * p.dir[0] + cdy * p.dir[1]) / cd;
          if (cdot >= ab.arcCos) { hitCore(sim, rollPlayerDamage(sim)); hits++; }
        }
      }
      if (hits > 0) { p.combatT = sim.time; gainRage(sim, (gain.cleave || 0) * hits); }
      return;
    }

    if (ab.kind === 'whirlwind') {
      var hitsW = 0;
      var dmgW = Math.max(1, Math.round(p.damage * ab.damageMul));
      for (var wi = 0; wi < sim.enemies.length; wi++) {
        var we = sim.enemies[wi];
        if (we.state === 'dead' || we.state === 'dying') continue;
        if (Math.sqrt(dist2(we.x, we.y, p.x, p.y)) > ab.radius) continue;
        damageEnemy(sim, we, dmgW, 'whirlwind'); hitsW++;
      }
      var wc = sim.core;
      if (wc && wc.state !== 'dead' && wc.state !== 'dying' && Math.sqrt(dist2(wc.x, wc.y, p.x, p.y)) <= ab.radius) {
        hitCore(sim, dmgW); hitsW++;
      }
      sim.fx.push({ kind: 'whirlwind', x: p.x, y: p.y, radius: ab.radius, born: sim.time, ttl: 0.28 });
      if (hitsW > 0) { p.combatT = sim.time; gainRage(sim, (gain.whirlwind || 0) * hitsW); }
      return;
    }

    if (ab.kind === 'dash') {
      var tiles = [];
      for (var di = 1; di <= ab.dist; di++) {
        var nx = p.x + p.dir[0] * di, ny = p.y + p.dir[1] * di;
        if (!Magic.ProcGen.isWalkable(sim.map, nx, ny)) break;
        if (sim.core && sim.core.state !== 'dead' && sim.core.x === nx && sim.core.y === ny) break;
        tiles.push({ x: nx, y: ny });
      }
      if (!tiles.length) { sim.log('dashBlocked'); return; }
      var dmgD = Math.max(1, Math.round(p.damage * ab.damageMul));
      var hitsD = 0;
      for (var ei = 0; ei < sim.enemies.length; ei++) {
        var de = sim.enemies[ei];
        if (de.state === 'dead' || de.state === 'dying') continue;
        for (var ti = 0; ti < tiles.length; ti++) {
          if (de.x === tiles[ti].x && de.y === tiles[ti].y) { damageEnemy(sim, de, dmgD, 'dash'); hitsD++; break; }
        }
      }
      sim.fx.push({ kind: 'dash', fromX: p.x, fromY: p.y, toX: tiles[tiles.length - 1].x, toY: tiles[tiles.length - 1].y, born: sim.time, ttl: 0.25 });
      p.fromX = p.x; p.fromY = p.y;
      p.x = tiles[tiles.length - 1].x; p.y = tiles[tiles.length - 1].y;
      p.moveT = 1;
      if (hitsD > 0) gainRage(sim, (gain.dash || 0) * hitsD);
      p.combatT = sim.time;
      return;
    }

    if (ab.kind === 'projectile') {
      sim.projectiles.push({
        id: sim.nextId++, kind: ab.projectile,
        x: p.x, y: p.y, dx: p.dir[0], dy: p.dir[1],
        speed: ab.speed, life: ab.range / ab.speed,
        damage: Math.max(1, Math.round(p.damage * ab.damageMul)),
        slow: ab.slow || 0, slowDur: ab.slowDur || 0,
        born: sim.time
      });
      sim.log('projectileSpawn', { kind: ab.projectile, x: p.x, y: p.y, dir: p.dir.slice() });
      p.combatT = sim.time;
      return;
    }

    if (ab.kind === 'chain') {
      var targets = chainTargets(sim, ab);
      if (!targets.length) return;
      var pts = [{ x: p.x, y: p.y }];
      var dmgC = p.damage * ab.damageMul;
      for (var k = 0; k < targets.length; k++) {
        var te = targets[k];
        var dmgL = Math.max(1, Math.round(dmgC));
        if (te === sim.core) hitCore(sim, dmgL);                 // цепь бьёт и Ядро
        else damageEnemy(sim, te, dmgL, 'lightning');
        pts.push({ x: te.x, y: te.y });
        dmgC *= ab.falloff;
      }
      sim.fx.push({ kind: 'lightning', points: pts, born: sim.time, ttl: 0.25 });
      sim.log('chainLightning', { hits: targets.length });
      p.combatT = sim.time;
      return;
    }

    if (ab.kind === 'summon') {
      for (var si = 0; si < ab.pets.length; si++) spawnPet(sim, ab.pets[si]);
      p.combatT = sim.time;
      return;
    }
  }

  // Цепь молний: ближайшая живая цель в firstRange, затем до jumps целей в jumpRange.
  // Цели — враги И Ядро (раньше цепь искала только врагов и не работала, когда оставалось одно Ядро).
  function chainTargets(sim, ab) {
    var p = sim.player;
    var out = [], used = [];
    function pick(fromX, fromY, range) {
      var best = null, bd = Infinity;
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (e.state === 'dead' || e.state === 'dying') continue;
        if (used.indexOf(e.id) >= 0) continue;
        var d2v = dist2(e.x, e.y, fromX, fromY);
        if (d2v > range * range) continue;
        if (d2v < bd || (d2v === bd && best && e.id < best.id)) { bd = d2v; best = e; }
      }
      var c = sim.core;
      if (c && c.state !== 'dead' && c.state !== 'dying' && used.indexOf(c.id) < 0) {
        var cd2 = dist2(c.x, c.y, fromX, fromY);
        if (cd2 <= range * range && cd2 < bd) { bd = cd2; best = c; }
      }
      return best;
    }
    var cur = pick(p.x, p.y, ab.firstRange);
    while (cur && out.length < ab.jumps) {
      out.push(cur); used.push(cur.id);
      cur = pick(cur.x, cur.y, ab.jumpRange);
    }
    return out;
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
        if (heroAlive && d <= B.waveRadius) applyDamageToPlayer(sim, scaledEnemyDamage(sim, B.damage));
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
    damageEnemy(sim, e, rollPlayerDamage(sim), 'attack');
  }

  // M2-02: единая точка урона по врагу (атаки героя, способности, снаряды, питомцы).
  // Начисляет опыт за убийство в sim.stats.xp (run переносит его герою в конце визита).
  function damageEnemy(sim, e, amount, source) {
    if (!e || e.state === 'dead' || e.state === 'dying') return;
    // M2-03: Призрак осколка уклоняется от удара, если готов заряд (evade)
    if (e.kind === 'wraith' && (e.evade || 0) > 0) {
      e.evade = 0;
      e.evadeT = BALANCE.wraith.evadePeriod;
      e.hurtFlash = 0.05;
      sim.log('enemyEvaded', { id: e.id });
      return;
    }
    e.hp -= amount;
    e.hurtFlash = 0.15;
    sim.log('enemyHit', { id: e.id, hp: e.hp, amount: amount, source: source || 'attack' });
    sim.player.combatT = sim.time;
    if (e.hp <= 0) {
      e.state = 'dying'; e.dyingT = 0; e.telegraph = null;
      sim.stats.kills++;
      sim.stats.xp = (sim.stats.xp || 0) + (Magic.Classes.XP[e.kind] || 0);
      sim.log('enemyKilled', { id: e.id });
    }
  }

  function applySlow(sim, e, factor, dur) {
    if (!e || e.state === 'dead' || e.state === 'dying') return;
    e.slowT = Math.max(e.slowT || 0, dur);
    e.slowFactor = factor;
    sim.log('enemySlowed', { id: e.id, factor: factor, dur: dur });
  }

  function applyDamageToPlayer(sim, amount, source) {
    var p = sim.player;
    if (sim.state !== 'playing') return;
    if (p.state === 'dying' || p.state === 'dead') return;
    var armor = (typeof p.armor === 'number') ? p.armor : 0;
    var actual = Math.max(1, amount - armor);
    p.hp -= actual;
    p.hurtFlash = 0.2;
    p.combatT = sim.time;
    p.lastHurtT = sim.time;       // регенерация HP: таймер «вне урона» начинается заново
    p.regenAcc = 0;
    var cls = Magic.Classes.get(p.classId);
    if (cls && cls.resource && cls.resource.gainDamaged) gainRage(sim, cls.resource.gainDamaged);
    sim.log('playerHit', { dmg: actual, raw: amount, hp: Math.max(0, p.hp), source: source || '' });
    if (p.hp <= 0) {
      p.hp = 0;
      p.state = 'dying'; p.dyingT = 0;
      sim.state = 'dying';
      sim.log('playerDied');
    }
  }

  // M3-02: урон врага с учётом enemyDamageMul (кривая портала × пресет сложности).
  // При normal и без роста (mul=1) результат совпадает с прежним целым уроном.
  function scaledEnemyDamage(sim, base) {
    var mul = (typeof sim.enemyDamageMul === 'number') ? sim.enemyDamageMul : 1;
    return Math.max(1, Math.round(base * mul));
  }

  // M2-03: яд (паук) и поджог (саламандра) — DoT по герою; тик целыми единицами урона.
  function applyPoison(sim, dps, dur) {
    var p = sim.player;
    p.poisonT = Math.max(p.poisonT || 0, dur);
    p.poisonDps = Math.max(p.poisonDps || 0, dps);
    sim.log('playerPoisoned', { dps: dps, dur: dur });
  }
  function applyBurn(sim, dps, dur) {
    var p = sim.player;
    p.burnT = Math.max(p.burnT || 0, dur);
    p.burnDps = Math.max(p.burnDps || 0, dps);
    sim.log('playerBurned', { dps: dps, dur: dur });
  }
  function tickDots(sim, dt) {
    var p = sim.player;
    if (sim.state !== 'playing') return;
    if ((p.poisonT || 0) > 0) {
      p.poisonT = Math.max(0, p.poisonT - dt);
      p.poisonAcc = (p.poisonAcc || 0) + (p.poisonDps || 0) * dt;
      var pd = Math.floor(p.poisonAcc);
      if (pd >= 1) {
        p.poisonAcc -= pd;
        applyDamageToPlayer(sim, pd, 'poison');
        if (sim.state !== 'playing') return;
      }
      if (p.poisonT <= 0) { p.poisonDps = 0; p.poisonAcc = 0; }
    }
    if ((p.burnT || 0) > 0) {
      p.burnT = Math.max(0, p.burnT - dt);
      p.burnAcc = (p.burnAcc || 0) + (p.burnDps || 0) * dt;
      var bd = Math.floor(p.burnAcc);
      if (bd >= 1) {
        p.burnAcc -= bd;
        applyDamageToPlayer(sim, bd, 'burn');
        if (sim.state !== 'playing') return;
      }
      if (p.burnT <= 0) { p.burnDps = 0; p.burnAcc = 0; }
    }
  }

  function stepEnemy(sim, e, dt) {
    var B = BALANCE[e.kind] || BALANCE.ratnik, p = sim.player;
    e.hurtFlash = Math.max(0, e.hurtFlash - dt);
    // M2-02: замедление (лёд) — скорость перемещения ×slowFactor, пока slowT > 0
    var slowed = (e.slowT || 0) > 0;
    if (slowed) e.slowT = Math.max(0, e.slowT - dt);
    var moveSpeed = B.speed * (slowed ? (e.slowFactor || 0.5) : 1);
    // M2-03: таймеры способностей врага (дальний выстрел / рывок волка)
    if (e.shotCd > 0) e.shotCd = Math.max(0, e.shotCd - dt);
    if (e.dashCd > 0) e.dashCd = Math.max(0, e.dashCd - dt);

    if (e.state === 'dead') return;
    if (e.state === 'dying') {
      e.dyingT += dt;
      if (e.dyingT >= 0.6) { e.state = 'dead'; e.telegraph = null; }
      return;
    }

    // M2-03: Призрак осколка периодически готовит уклонение (следующий удар — мимо)
    if (e.kind === 'wraith' && (e.evade || 0) <= 0) {
      e.evadeT = (e.evadeT || 0) - dt;
      if (e.evadeT <= 0) { e.evade = 1; sim.log('enemyEvadeReady', { id: e.id }); }
    }

    e.repathT -= dt;
    var d2 = dist2(e.x, e.y, p.x, p.y);
    var heroAlive = p.state !== 'dead' && p.state !== 'dying';
    var ranged = (e.kind === 'imp' || e.kind === 'wraith');

    if (e.state === 'idle') {
      if (heroAlive && Math.sqrt(d2) <= B.aggroRadius) {
        e.state = 'pursue'; e.repathT = 0;
        sim.log('enemyAggro', { id: e.id });
      }
      return;
    }

    if (e.state === 'pursue') {
      if (!heroAlive) { e.state = 'idle'; return; }

      if (ranged) {
        // M2-03: дальний бой — кастует в радиусе range, иначе приближается
        if (Math.sqrt(d2) <= B.range) {
          if ((e.shotCd || 0) <= 0 && e.moveT >= 1) {
            var dirR = Math.abs(p.x - e.x) >= Math.abs(p.y - e.y)
              ? [p.x > e.x ? 1 : -1, 0] : [0, p.y > e.y ? 1 : -1];
            e.dir = dirR;
            e.state = 'windup'; e.stateT = 0;
            e.telegraph = { x: p.x, y: p.y, dir: dirR, t: 0, dur: B.windup };
            sim.log('telegraphStart', { id: e.id, x: p.x, y: p.y });
          }
          return;
        }
        if (e.moveT < 1) { e.moveT = Math.min(1, e.moveT + dt / e.moveDur); return; }
        if (e.repathT <= 0) {
          e.path = Magic.ProcGen.bfsPath(sim.map, e.x, e.y, p.x, p.y);
          e.repathT = BALANCE.repath;
        }
        if (e.path && e.path.length > 1) {
          var nr = e.path[1];
          if (nr.x === e.x && nr.y === e.y) { e.path = e.path.slice(1); nr = e.path.length > 1 ? e.path[1] : null; }
          if (nr && (Math.abs(nr.x - e.x) + Math.abs(nr.y - e.y)) === 1 && sim.tileFree(nr.x, nr.y, e)) {
            beginStep(e, nr.x, nr.y, moveSpeed);
            e.path.shift();
          } else if (e.repathT > 0.05) e.repathT = 0;
        }
        return;
      }

      var man = Math.abs(p.x - e.x) + Math.abs(p.y - e.y);

      // M2-03: Призрачный волк — рывок по прямой с 2–4 тайлов (телеграф — клетка цели)
      if (e.kind === 'wolf' && man >= 2 && man <= B.dashRange && (e.dashCd || 0) <= 0 && e.moveT >= 1) {
        var dirW = Math.abs(p.x - e.x) >= Math.abs(p.y - e.y)
          ? [p.x > e.x ? 1 : -1, 0] : [0, p.y > e.y ? 1 : -1];
        var lineOk = true;
        for (var ls = 1; ls <= man - 1; ls++) {
          if (!Magic.ProcGen.isWalkable(sim.map, e.x + dirW[0] * ls, e.y + dirW[1] * ls)) { lineOk = false; break; }
        }
        if (lineOk) {
          e.dir = dirW;
          e.state = 'windup'; e.stateT = 0;
          e.telegraph = { x: p.x, y: p.y, dir: dirW, t: 0, dur: B.dashWindup, dash: true };
          sim.log('telegraphStart', { id: e.id, x: p.x, y: p.y, dash: true });
          return;
        }
      }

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
          beginStep(e, nxt.x, nxt.y, moveSpeed);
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
      var isDash = !!(e.telegraph && e.telegraph.dash);
      var windupDur = isDash ? B.dashWindup : B.windup;
      if (e.stateT >= windupDur) {
        if (ranged) {
          // M2-03: вражеский снаряд (Бес — огонь, Призрак — осколок)
          var tgtX = e.telegraph.x, tgtY = e.telegraph.y;
          var pdx = tgtX - e.x, pdy = tgtY - e.y;
          var plen = Math.sqrt(pdx * pdx + pdy * pdy) || 1;
          sim.projectiles.push({
            id: sim.nextId++, owner: 'enemy', kind: e.kind === 'imp' ? 'impFire' : 'shard',
            x: e.x, y: e.y, dx: pdx / plen, dy: pdy / plen,
            speed: B.projectileSpeed, life: (B.range + 1.5) / B.projectileSpeed,
            damage: scaledEnemyDamage(sim, B.damage), born: sim.time
          });
          e.state = 'recover'; e.stateT = 0;
          e.shotCd = B.cooldown;
          e.telegraph = null;
          sim.log('enemyCast', { id: e.id, kind: e.kind });
          return;
        }
        if (isDash) {
          // рывок волка: до dashDist клеток по прямой, остановиться вплотную к игроку
          var ox0 = e.x, oy0 = e.y, stepsLeft = B.dashDist, movedSteps = 0;
          while (stepsLeft-- > 0) {
            var wx = e.x + e.dir[0], wy = e.y + e.dir[1];
            if (!Magic.ProcGen.isWalkable(sim.map, wx, wy)) break;
            if (p.x === wx && p.y === wy) break;
            if (sim.core && sim.core.state !== 'dead' && sim.core.x === wx && sim.core.y === wy) break;
            if (!sim.tileFree(wx, wy, e)) break;
            e.x = wx; e.y = wy; movedSteps++;
          }
          e.fromX = ox0; e.fromY = oy0; e.moveT = 0; e.moveDur = 0.12;
          if (movedSteps > 0) sim.log('wolfDash', { id: e.id, x: e.x, y: e.y, steps: movedSteps });
          var manAfter = Math.abs(p.x - e.x) + Math.abs(p.y - e.y);
          if (manAfter <= 1 && heroAlive) applyDamageToPlayer(sim, scaledEnemyDamage(sim, B.damage), 'wolf');
          e.dashCd = B.dashCd;
          e.state = 'strike'; e.stateT = 0; e.telegraph = null;
          return;
        }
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
          applyDamageToPlayer(sim, scaledEnemyDamage(sim, B.damage), e.kind);
          // M2-03: яд паука и поджог саламандры
          var dmgScale = (typeof sim.enemyDamageMul === 'number') ? sim.enemyDamageMul : 1;
          if (B.poisonDps) applyPoison(sim, B.poisonDps * dmgScale, B.poisonDur);
          if (B.burnDps) applyBurn(sim, B.burnDps * dmgScale, B.burnDur);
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

  // ---- M2-02: питомцы (стая Призывателя), снаряды, эффекты ----

  function freeAdjacentCell(sim, x, y) {
    var dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (var i = 0; i < dirs.length; i++) {
      var tx = x + dirs[i][0], ty = y + dirs[i][1];
      if (sim.tileFree(tx, ty, null)) return { x: tx, y: ty };
    }
    return null;
  }

  function spawnPet(sim, kind) {
    var CL = Magic.Classes;
    var def = CL.PETS[kind];
    if (!def) return null;
    if (sim.pets.length >= CL.MAX_PETS) return null;
    var p = sim.player;
    var cell = freeAdjacentCell(sim, p.x, p.y);
    if (!cell) return null;
    var pet = {
      id: sim.nextId++, kind: kind,
      x: cell.x, y: cell.y, fromX: cell.x, fromY: cell.y,
      moveT: 1, moveDur: 0, dir: [0, 1],
      hp: def.hp, maxHp: def.hp, state: 'follow',
      animT: 0, stateT: 0, path: null, repathT: 0,
      atkCd: 0, ttl: def.ttl, hurtFlash: 0,
      damage: Math.max(1, Math.round(p.damage * def.damageMul))
    };
    sim.pets.push(pet);
    sim.log('petSummoned', { id: pet.id, kind: kind, x: pet.x, y: pet.y });
    sim.fx.push({ kind: 'summon', x: cell.x, y: cell.y, born: sim.time, ttl: 0.35 });
    return pet;
  }

  // Ближайшая враждебная цель (враг или Ядро) в радиусе; ничьи решаются по id.
  function nearestHostile(sim, x, y, radius) {
    var best = null, bd = Infinity;
    for (var i = 0; i < sim.enemies.length; i++) {
      var e = sim.enemies[i];
      if (e.state === 'dead' || e.state === 'dying') continue;
      var d = dist2(e.x, e.y, x, y);
      if (d > radius * radius) continue;
      if (d < bd || (d === bd && best && e.id < best.id)) { bd = d; best = { obj: e, x: e.x, y: e.y, id: e.id, isCore: false }; }
    }
    var c = sim.core;
    if (c && c.state !== 'dead' && c.state !== 'dying') {
      var cd = dist2(c.x, c.y, x, y);
      if (cd <= radius * radius && cd < bd) { bd = cd; best = { obj: c, x: c.x, y: c.y, id: c.id, isCore: true }; }
    }
    return best;
  }

  function petMoveToward(sim, pet, tx, ty, speed, dt) {
    pet.repathT -= dt;
    if (pet.moveT < 1) { pet.moveT = Math.min(1, pet.moveT + dt / pet.moveDur); return; }
    if (pet.repathT <= 0) {
      pet.path = Magic.ProcGen.bfsPath(sim.map, pet.x, pet.y, tx, ty);
      pet.repathT = BALANCE.repath;
    }
    if (pet.path && pet.path.length > 1) {
      var nxt = pet.path[1];
      if (nxt.x === pet.x && nxt.y === pet.y) { pet.path = pet.path.slice(1); nxt = pet.path.length > 1 ? pet.path[1] : null; }
      if (nxt && (Math.abs(nxt.x - pet.x) + Math.abs(nxt.y - pet.y)) === 1 && sim.tileFree(nxt.x, nxt.y, pet)) {
        beginStep(pet, nxt.x, nxt.y, speed);
        pet.path.shift();
      } else if (pet.repathT > 0.05) {
        pet.repathT = 0;
      }
    }
  }

  function stepPets(sim, dt) {
    if (!sim.pets.length) return;
    for (var i = sim.pets.length - 1; i >= 0; i--) {
      var pet = sim.pets[i];
      pet.hurtFlash = Math.max(0, pet.hurtFlash - dt);
      pet.atkCd = Math.max(0, pet.atkCd - dt);
      if (pet.animT > 0) pet.animT = Math.max(0, pet.animT - dt);
      pet.ttl -= dt;
      if (pet.ttl <= 0) { sim.log('petExpired', { id: pet.id, kind: pet.kind }); sim.pets.splice(i, 1); continue; }
      var def = Magic.Classes.PETS[pet.kind];
      if (!def) { sim.pets.splice(i, 1); continue; }
      var target = nearestHostile(sim, pet.x, pet.y, def.aggroRadius);
      if (target) {
        var man = Math.abs(target.x - pet.x) + Math.abs(target.y - pet.y);
        if (man <= 1 && pet.moveT >= 1) {
          pet.dir = Math.abs(target.x - pet.x) >= Math.abs(target.y - pet.y)
            ? [target.x > pet.x ? 1 : (target.x < pet.x ? -1 : 0), 0]
            : [0, target.y > pet.y ? 1 : (target.y < pet.y ? -1 : 0)];
          if (pet.atkCd <= 0) {
            pet.atkCd = def.attackCd; pet.animT = 0.2;
            if (target.isCore) hitCore(sim, pet.damage);
            else damageEnemy(sim, target.obj, pet.damage, 'pet:' + pet.kind);
            sim.log('petHit', { id: pet.id, kind: pet.kind, targetId: target.id, dmg: pet.damage });
          }
        } else {
          petMoveToward(sim, pet, target.x, target.y, def.speed, dt);
        }
      } else {
        var pl = sim.player;
        if (Math.abs(pl.x - pet.x) + Math.abs(pl.y - pet.y) > 1) petMoveToward(sim, pet, pl.x, pl.y, def.speed, dt);
        else if (pet.moveT < 1) pet.moveT = Math.min(1, pet.moveT + dt / pet.moveDur);
      }
    }
  }

  function stepProjectiles(sim, dt) {
    for (var i = sim.projectiles.length - 1; i >= 0; i--) {
      var pr = sim.projectiles[i];
      pr.life -= dt;
      if (pr.life <= 0) { sim.projectiles.splice(i, 1); continue; }
      var nx = pr.x + pr.dx * pr.speed * dt, ny = pr.y + pr.dy * pr.speed * dt;
      if (!Magic.ProcGen.isWalkable(sim.map, Math.round(nx), Math.round(ny))) {
        sim.fx.push({ kind: 'impact', x: nx, y: ny, element: pr.kind, born: sim.time, ttl: 0.18 });
        sim.projectiles.splice(i, 1);
        continue;
      }
      pr.x = nx; pr.y = ny;
      // M2-03: снаряд врага — попадает в героя (с учётом интерполяции его шага)
      if (pr.owner === 'enemy') {
        var pp = lerpPos(sim.player);
        if (sim.player.state !== 'dying' && sim.player.state !== 'dead' && dist2(pr.x, pr.y, pp.x, pp.y) <= 0.5 * 0.5) {
          applyDamageToPlayer(sim, pr.damage, pr.kind);
          sim.fx.push({ kind: 'impact', x: pr.x, y: pr.y, element: pr.kind, born: sim.time, ttl: 0.18 });
          sim.projectiles.splice(i, 1);
        }
        continue;
      }
      var hit = null;
      for (var j = 0; j < sim.enemies.length; j++) {
        var e = sim.enemies[j];
        if (e.state === 'dead' || e.state === 'dying') continue;
        if (dist2(pr.x, pr.y, e.x, e.y) <= 0.55 * 0.55) { hit = e; break; }
      }
      if (hit) {
        damageEnemy(sim, hit, pr.damage, pr.kind);
        if (pr.slow) applySlow(sim, hit, pr.slow, pr.slowDur);
        sim.fx.push({ kind: 'impact', x: pr.x, y: pr.y, element: pr.kind, born: sim.time, ttl: 0.18 });
        sim.projectiles.splice(i, 1);
        continue;
      }
      var c = sim.core;
      if (c && c.state !== 'dead' && c.state !== 'dying' && dist2(pr.x, pr.y, c.x, c.y) <= 0.6 * 0.6) {
        hitCore(sim, pr.damage);
        sim.fx.push({ kind: 'impact', x: pr.x, y: pr.y, element: pr.kind, born: sim.time, ttl: 0.18 });
        sim.projectiles.splice(i, 1);
        continue;
      }
    }
  }

  function ageFx(sim, dt) {
    for (var i = sim.fx.length - 1; i >= 0; i--) {
      var f = sim.fx[i];
      f.age = (f.age || 0) + dt;
      if (f.age >= f.ttl) sim.fx.splice(i, 1);
    }
  }

  Magic.Sim = { createRun: createRun, BALANCE: BALANCE, lerpPos: lerpPos, dist2: dist2 };
})(typeof globalThis !== 'undefined' ? globalThis : this);
