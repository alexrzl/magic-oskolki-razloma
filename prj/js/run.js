/* MAGIC M1 — поток состояний забега: хаб ↔ уровень ↔ запечатывание ↔ смерть ↔ победа
   (docs/05-architecture.md). Состояние забега несётся в объекте run — глобального
   mutable-состояния нет; сид уровня детерминирован парой (забег, номер портала, номер входа).
   M1-03: счёт забега (время/убито/порталы), рекорд лучшего забега, бесконечный режим (флаг). */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var RUN = {
    version: 1,            // версия структуры состояния забега
    totalPortals: 5,       // docs/01-gdd.md: победа — 5 запечатанных за забег
    healFraction: 0.35     // частичное лечение при возврате в хаб — черновик (decision-log)
  };

  // M2-04: зоны хаба (specs/hub-mezhumirye.md): алтарь — центральный костёр (клетка blocked),
  // могила — прямоугольник 1×2 у дальнего края (рядом с порталом).
  var HUB = { altar: { x: 12, y: 8 }, graveZone: [{ x: 18, y: 7 }, { x: 18, y: 8 }] };

  function levelSeed(runSeed, portal, visit) {
    return String(runSeed) + ':p' + portal + ':v' + visit;
  }

  // M3-02: три пресета сложности (черновые числа — decision-log 2026-12-19).
  var DIFFICULTIES = {
    easy:   { id: 'easy',   name: 'Лёгкая',  hpMul: 0.8,  damageMul: 0.7,  packDelta: -1 },
    normal: { id: 'normal', name: 'Обычная', hpMul: 1,    damageMul: 1,    packDelta: 0 },
    hard:   { id: 'hard',   name: 'Сложная', hpMul: 1.3,  damageMul: 1.25, packDelta: 1 }
  };
  var DIFFICULTY_IDS = ['easy', 'normal', 'hard'];
  function normalizeDifficulty(v) { return DIFFICULTY_IDS.indexOf(v) >= 0 ? v : 'normal'; }

  // Черновые числа сложности по номеру портала (docs/03-procgen.md, decision-log 2026-12-13, M3-02):
  // паков = 2 + N (+пресет); HP врагов ×(1 + 0.15·(N−1)); урон врагов ×(1 + 0.08·(N−1));
  // пресет — множители поверх. Растёт и дальше 5-го портала (бесконечный режим).
  function difficulty(n, tier) {
    var d = DIFFICULTIES[normalizeDifficulty(tier)];
    var nn = Math.max(1, Math.floor(n || 1));
    return {
      enemyPacks: Math.max(1, 2 + nn + d.packDelta),
      enemyHpMul: (1 + 0.15 * (nn - 1)) * d.hpMul,
      enemyDamageMul: (1 + 0.08 * (nn - 1)) * d.damageMul
    };
  }

  // M3-01: тип уровня. Портал 1 — всегда пещера (обучение), портал 2 — осколок, далее жребий
  // по сиду уровня (детерминирован). Возвращает 'cave' | 'shard'.
  function levelType(seed, portal) {
    var n = (typeof portal === 'number' && portal >= 1) ? Math.floor(portal) : 1;
    if (n === 1) return 'cave';
    if (n === 2) return 'shard';
    var u = Magic.RNG.seedToU32(String(seed)) >>> 0;
    return (u % 2 === 0) ? 'cave' : 'shard';
  }

  function freshRecords() { return { best: null, runs: 0 }; }

  function freshHero() {
    return { classId: 'warrior', level: 1, xp: 0, gold: 0, potions: 0, equipment: { weapon: null, armor: null, amulet: null } };
  }

  function beltMaxOf() {
    return (Magic.Economy && Magic.Economy.CONFIG) ? Magic.Economy.CONFIG.BELT_MAX : 3;
  }

  function normalizeHero(h) {
    var out = (h && typeof h === 'object') ? JSON.parse(JSON.stringify(h)) : freshHero();
    if (!Magic.Classes.isClass(out.classId)) out.classId = 'warrior';
    // M2-02: опыт — источник уровня. Старый профиль без xp получает опыт своего уровня.
    if (!isInt(out.xp) || out.xp < 0) {
      out.xp = (isInt(out.level) && out.level > 1) ? Magic.Classes.xpForLevel(out.level) : 0;
    }
    out.level = Magic.Classes.levelFromXp(out.xp);
    if (!isInt(out.gold) || out.gold < 0) out.gold = 0;
    // M2-04: пояс зелий (0..BELT_MAX); старый профиль без поля получает пустой пояс
    out.potions = (isInt(out.potions) && out.potions >= 0) ? Math.min(beltMaxOf(), out.potions) : 0;
    if (!out.equipment || typeof out.equipment !== 'object') out.equipment = { weapon: null, armor: null, amulet: null };
    var slots = ['weapon', 'armor', 'amulet'];
    for (var i = 0; i < slots.length; i++) if (!(slots[i] in out.equipment)) out.equipment[slots[i]] = null;
    return out;
  }

  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }

  // M2-04: могила — { portal, equipment:{weapon,armor,amulet} } | null.
  function normalizeGrave(g) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
    if (!isInt(g.portal) || g.portal < 1) return null;
    if (!g.equipment || typeof g.equipment !== 'object') return null;
    var slots = ['weapon', 'armor', 'amulet'], eq = { weapon: null, armor: null, amulet: null }, any = false;
    for (var i = 0; i < slots.length; i++) {
      var it = g.equipment[slots[i]];
      if (it && typeof it === 'object') { eq[slots[i]] = JSON.parse(JSON.stringify(it)); any = true; }
    }
    return any ? { portal: g.portal, equipment: eq } : null;
  }

  function create(runSeed, opts) {
    opts = opts || {};

    // --- прогресс рекордов: переносится между забегами; счётчик забегов даёт «забег №K» ---
    var records = opts.records ? JSON.parse(JSON.stringify(opts.records)) : freshRecords();
    if (!records || typeof records !== 'object') records = freshRecords();
    if (records.best === undefined) records.best = null;
    if (!isInt(records.runs) || records.runs < 0) records.runs = 0;
    var number = (isInt(opts.number) && opts.number >= 1) ? opts.number : records.runs + 1;
    if (records.runs < number) records.runs = number;

    // --- профиль героя (M2-01): золото и экипировка переносятся между забегами ---
    // --- M2-02: classId, level, xp; выбор класса при новой игре переопределяет classId ---
    var hero = normalizeHero(opts.hero);
    if (typeof opts.classId === 'string' && Magic.Classes.isClass(opts.classId)) hero.classId = opts.classId;
    var grave = normalizeGrave(opts.grave);
    var difficultyId = normalizeDifficulty(opts.difficulty);
    function heroMaxHp() { return Magic.Classes.maxHp(hero.classId, hero.level); }
    var maxHp = heroMaxHp();
    var startHp = (typeof opts.hp === 'number') ? opts.hp : maxHp;

    var run = {
      version: RUN.version,
      seed: String(runSeed),
      number: number,      // сквозной номер забега (для экрана победы «забег №K»)
      state: 'hub',        // hub | level | dead | victory
      portal: 1,           // номер текущего портала (забег начинается с №1)
      sealed: 0,           // счётчик запечатанных порталов
      visits: {},          // число входов в портал N — соль сида уровня
      playerHp: startHp,
      kills: 0,            // убито врагов за забег (сумма по посещённым уровням)
      infinite: false,     // флаг бесконечного режима (порталы №6+ без победы)
      recordBeaten: false, // текущий забег побил рекорд (золотая пометка на экране победы)
      difficulty: difficultyId, // M3-02: easy | normal | hard — выбор на стартовом экране
      records: records,    // прогресс рекордов: { best: {portals,timeSec,kills}|null, runs }
      hero: hero,          // M2-01/M2-02: { classId, level, xp, gold, equipment }
      grave: grave,        // M2-04: { portal, equipment } | null — вещи, оставленные на могиле при гибели
      lastLoot: null,      // M2-01: результат последнего запечатывания (для UI/тестов)
      events: [],
      time: 0,
      scene: null,         // активная сцена (хаб или уровень) — объект совместимый с sim
      hub: null,
      level: null,
      config: RUN,
      onSave: null         // хук автосохранения (Magic.Save.attach); без него забег живёт в памяти
    };

    run.log = function (type, data) {
      var e = { t: run.time, type: type };
      if (data) for (var k in data) e[k] = data[k];
      run.events.push(e);
      return e;
    };

    // Автосохранение в контрольных точках (M1-02). Ошибка хука не должна ломать забег.
    function notifySave() {
      if (typeof run.onSave === 'function') {
        try { run.onSave(run); } catch (ex) { /* сохранение — best effort; игра продолжает работать */ }
      }
    }

    function buildHub() {
      var map = Magic.ProcGen.generateHub(run.seed + ':hub');
      var hub = Magic.Sim.createRun(map.seed, { map: map, noCore: true, hub: true, hp: run.playerHp, mods: heroMods(),
        classId: hero.classId, level: hero.level, xp: hero.xp });
      hub.altar = HUB.altar;             // M2-04: костёр-алтарь (клетка blocked, взаимодействие с соседней)
      hub.graveZone = HUB.graveZone;     // M2-04: зона могилы 1×2 у портала
      hub.grave = run.grave || null;     // M2-04: маркер/вещи могилы для рендера
      return hub;
    }

    // Бонусы надетой экипировки (урон/броня/крит) → в sim.
    function heroMods() {
      if (Magic.Loot && Magic.Loot.equipmentStats) return Magic.Loot.equipmentStats(run.hero.equipment);
      return { damage: 0, armor: 0, crit: 0 };
    }

    run.hub = buildHub();
    run.scene = run.hub;

    run.atHubPortal = function () {
      var p = run.hub.player, g = run.hub.map.goal;
      return Math.abs(p.x - g.x) + Math.abs(p.y - g.y) <= 1;
    };
    run.atLevelEntry = function () {
      if (!run.level) return false;
      var p = run.level.player, e = run.level.map.entry;
      return p.x === e.x && p.y === e.y;
    };
    // M2-04: герой рядом с костром-алтарём (клетка алтаря — препятствие) / стоит в зоне могилы.
    run.atAltar = function () {
      if (run.state !== 'hub' || !run.hub) return false;
      var p = run.hub.player;
      return Math.abs(p.x - HUB.altar.x) + Math.abs(p.y - HUB.altar.y) <= 1;
    };
    run.atGrave = function () {
      if (run.state !== 'hub' || !run.hub) return false;
      var p = run.hub.player;
      for (var i = 0; i < HUB.graveZone.length; i++) {
        if (p.x === HUB.graveZone[i].x && p.y === HUB.graveZone[i].y) return true;
      }
      return false;
    };

    run.enterPortal = function () {
      if (run.state !== 'hub') return false;
      var v = run.visits[run.portal] || 0;
      run.visits[run.portal] = v + 1;
      var seed = levelSeed(run.seed, run.portal, v);
      // docs/03-procgen.md: плотность и сила стай растут с номером портала (черновые числа — decision-log)
      var d = difficulty(run.portal, run.difficulty);
      var lt = levelType(seed, run.portal);
      run.level = Magic.Sim.createRun(seed, {
        hp: run.playerHp,
        mods: heroMods(),
        classId: hero.classId,
        level: hero.level,
        xp: hero.xp,
        procgenOpts: { enemyPacks: d.enemyPacks, portal: run.portal, type: lt },
        enemyHpMul: d.enemyHpMul,
        enemyDamageMul: d.enemyDamageMul
      });
      run.state = 'level';
      run.scene = run.level;
      run.log('portalEntered', { portal: run.portal, visit: v, seed: seed, type: lt, difficulty: run.difficulty });
      return true;
    };

    function heal() {
      var before = run.playerHp;
      var mh = heroMaxHp();
      run.playerHp = Math.min(mh, run.playerHp + Math.round(mh * RUN.healFraction));
      run.log('hubHeal', { from: before, to: run.playerHp });
    }

    function addLevelKills() {
      if (run.level && run.level.stats && typeof run.level.stats.kills === 'number') {
        run.kills += run.level.stats.kills;
      }
    }

    // M2-02: опыт из уровня → профилю героя; уровень растёт, maxHp/урон — со следующего создания сцены.
    // Прибавка к maxHp сразу добавляется к текущему HP (частичное лечение не откатывает уровень).
    function grantXp(amount) {
      if (!amount || amount <= 0) return 0;
      var beforeMax = heroMaxHp();
      var res = Magic.Classes.addXp(hero, amount);
      var afterMax = heroMaxHp();
      if (afterMax > beforeMax) run.playerHp = Math.min(afterMax, run.playerHp + (afterMax - beforeMax));
      if (res.gained > 0) run.log('levelUp', { level: res.level, from: res.level - res.gained });
      return res.gained;
    }
    function addLevelXp() {
      if (!run.level || !run.level.stats) return;
      var xp = run.level.stats.xp || 0;
      run.level.stats.xp = 0;
      if (xp > 0) grantXp(xp);
    }

    // M2-04: смерть оставляет НАДЕТОЕ снаряжение на могиле у портала гибели.
    // Смерть без вещей существующую могилу не трогает. true — могила поставлена/заменена.
    function dropEquipmentToGrave() {
      if (!run.hero.equipment) run.hero.equipment = { weapon: null, armor: null, amulet: null };
      var eq = run.hero.equipment;
      var slots = ['weapon', 'armor', 'amulet'], dropped = { weapon: null, armor: null, amulet: null }, n = 0;
      for (var i = 0; i < slots.length; i++) {
        var it = eq[slots[i]];
        if (it) { dropped[slots[i]] = it; eq[slots[i]] = null; n++; }
      }
      if (!n) return false;
      run.grave = { portal: run.portal, equipment: dropped };
      run.log('graveCreated', { portal: run.portal, items: n });
      return true;
    }

    // Рекорд лучшего забега: больше запечатанных порталов; при равенстве — меньше время;
    // при равенстве и времени — больше убитых. Кандидат фиксируется после каждого запечатывания.
    function considerRecord() {
      var cand = { portals: run.sealed, timeSec: Math.round(run.time * 100) / 100, kills: run.kills };
      var best = run.records.best;
      var better = !best ||
        cand.portals > best.portals ||
        (cand.portals === best.portals && cand.timeSec < best.timeSec) ||
        (cand.portals === best.portals && cand.timeSec === best.timeSec && cand.kills > best.kills);
      if (better) {
        run.records.best = cand;
        run.recordBeaten = true;
      }
      return better;
    }

    run.exitReverse = function () {
      if (run.state !== 'level' || !run.level) return false;
      // во время запечатывания обратный портал закрыт (M1-01: «портал закрывается»)
      if (run.level.state === 'sealing' || run.level.state === 'sealed') return false;
      run.playerHp = Math.max(0, run.level.player.hp);
      addLevelKills();
      addLevelXp();
      run.log('reverseExit', { portal: run.portal });
      heal();
      run.level = null;
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      return true;
    };

    function finishSeal() {
      run.playerHp = Math.max(0, run.level.player.hp);
      addLevelKills();
      addLevelXp();
      if (Magic.Classes && Magic.Classes.XP) grantXp(Magic.Classes.XP.seal);
      run.sealed++;
      run.log('portalSealed', { portal: run.portal, sealed: run.sealed });
      heal();
      run.level = null;
      // M2-01: добыча при запечатывании — лучший предмет в слот надевается, лишнее → золото
      if (Magic.Loot && Magic.Loot.applySealLoot) {
        var visitIdx = Math.max(0, (run.visits[run.portal] || 1) - 1);
        var lootSeed = levelSeed(run.seed, run.portal, visitIdx) + ':loot';
        var loot = Magic.Loot.applySealLoot(run.hero, lootSeed, run.portal);
        run.lastLoot = loot;
        run.log('loot', { portal: run.portal, gold: loot.gold, equipped: loot.equipped.length, salvaged: loot.salvaged.length });
      }
      considerRecord();
      if (!run.infinite && run.sealed >= RUN.totalPortals) {
        run.state = 'victory';
        run.hub = buildHub();
        run.scene = run.hub;   // фон экрана победы — живая сцена хаба (specs/screen-victory.md)
        run.log('victory', { sealed: run.sealed });   // ровно один раз за забег: state → victory, tick её не крутит
        notifySave();          // автосохранение: портал запечатан (победа)
        return;
      }
      run.portal++;            // открывается портал №N+1 (в бесконечном режиме — и после №5)
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      notifySave();            // автосохранение: портал запечатан
    }

    // M2-04: покупка зелья у алтаря (в хабе). Автосохранение после покупки.
    run.buyPotion = function () {
      if (run.state !== 'hub') return { ok: false, reason: 'notHub' };
      var res = Magic.Economy.buyPotion(run.hero);
      if (res.ok) {
        run.log('potionBought', { price: res.price, gold: run.hero.gold, potions: run.hero.potions });
        notifySave();
      }
      return res;
    };

    // M2-04: выпить зелье (хаб или уровень; живому; при полном HP зелье не тратится).
    run.usePotion = function () {
      if (run.state !== 'hub' && run.state !== 'level') return { ok: false, reason: 'state' };
      var scene = run.scene;
      if (!scene || !scene.player) return { ok: false, reason: 'noScene' };
      var p = scene.player;
      if (p.state === 'dead' || p.state === 'dying') return { ok: false, reason: 'dead' };
      var res = Magic.Economy.usePotion(run.hero, p.hp, p.maxHp);
      if (!res.ok) return res;
      p.hp = Math.min(p.maxHp, res.hp);
      run.playerHp = p.hp;
      run.log('potionUsed', { healed: res.healed, hp: p.hp, left: run.hero.potions });
      notifySave();
      return res;
    };

    // M2-04: забрать вещи с могилы — только в хабе и после повторного дохода до портала гибели.
    // Возврат по правилу автоэкипировки: лучший предмет в слоте надевается, лишнее → золото.
    run.reclaimGrave = function () {
      if (run.state !== 'hub') return { ok: false, reason: 'notHub' };
      if (!run.grave) return { ok: false, reason: 'noGrave' };
      if (run.portal < run.grave.portal) return { ok: false, reason: 'locked', portal: run.grave.portal };
      var g = run.grave, L = Magic.Loot;
      if (!run.hero.equipment) run.hero.equipment = { weapon: null, armor: null, amulet: null };
      var out = { ok: true, returned: 0, salvaged: 0, gold: 0 };
      var slots = ['weapon', 'armor', 'amulet'];
      for (var i = 0; i < slots.length; i++) {
        var slot = slots[i], item = g.equipment[slot];
        if (!item) continue;
        var cur = run.hero.equipment[slot] || null;
        if (!cur || (L && L.isBetter && L.isBetter(item, cur))) {
          if (cur) {
            var sv = L.salvageValue(cur);
            run.hero.gold = (isInt(run.hero.gold) ? run.hero.gold : 0) + sv;
            out.gold += sv; out.salvaged++;
          }
          run.hero.equipment[slot] = item; out.returned++;
        } else {
          var sv2 = L.salvageValue(item);
          run.hero.gold = (isInt(run.hero.gold) ? run.hero.gold : 0) + sv2;
          out.gold += sv2; out.salvaged++;
        }
      }
      run.grave = null;
      if (run.hub) run.hub.grave = null;
      run.log('graveLooted', { portal: g.portal, returned: out.returned, salvaged: out.salvaged, gold: out.gold });
      notifySave();
      return out;
    };

    run.tick = function (dt) {
      if (run.state === 'victory') return;   // победа терминальна: счёт/события заморожены
      run.time += dt;
      if (!run.scene) return;
      run.scene.step(dt);
      if (run.state === 'hub') {
        // встал на клетку портала — вход автоматически (спека fx-portal-active)
        var hp = run.hub.player, hg = run.hub.map.goal;
        if (hp.x === hg.x && hp.y === hg.y && hp.moveT >= 1) { run.enterPortal(); return; }
      }
      if (run.state === 'level' && run.level) {
        if (run.level.state === 'sealed') finishSeal();
        else if (run.level.state === 'dead') {
          // правила смерти GDD: возврат к порталу №1, прогресс порталов сброшен
          addLevelKills();
          addLevelXp();
          dropEquipmentToGrave();   // M2-04: надетое снаряжение остаётся на могиле у портала гибели
          run.state = 'dead';
          run.log('runDied', { portal: run.portal, grave: !!run.grave });
          notifySave();     // автосохранение: гибель (факт смерти не откатывается после перезагрузки)
        }
      }
    };

    run.revive = function () {
      if (run.state !== 'dead') return false;
      run.portal = 1;
      run.sealed = 0;
      run.visits = {};
      run.playerHp = heroMaxHp();
      run.level = null;
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      run.log('runRevived', { portal: 1 });
      notifySave();     // M2-04: revive фиксируем (уровень/золото/зелья/могила в актуальном снимке)
      return true;
    };

    // Бесконечный режим (M1-03): доступен с экрана победы; флаг run.infinite сохраняется
    // за забегом (в т.ч. после revive). Номера порталов продолжаются: 6, 7, 8, …
    run.startInfinite = function () {
      if (run.state !== 'victory') return false;
      run.infinite = true;
      run.recordBeaten = false;
      run.portal = run.sealed + 1;   // после победы sealed=5 → портал №6
      run.level = null;
      run.hub = buildHub();
      run.scene = run.hub;
      run.state = 'hub';
      run.log('infiniteStarted', { portal: run.portal });
      notifySave();
      return true;
    };

    return run;
  }

  // Сводка экрана победы: единый источник чисел для рендера и тестов.
  function victoryStats(run) {
    var best = run && run.records && run.records.best ? run.records.best : null;
    return {
      timeSec: run.time,
      kills: run.kills,
      portals: run.sealed,
      runNumber: run.number,
      recordBeaten: !!run.recordBeaten,
      record: best ? { portals: best.portals, timeSec: best.timeSec, kills: best.kills } : null
    };
  }

  Magic.Run = { create: create, levelSeed: levelSeed, CONFIG: RUN, HUB: HUB, difficulty: difficulty, levelType: levelType,
    DIFFICULTIES: DIFFICULTIES, DIFFICULTY_IDS: DIFFICULTY_IDS, normalizeDifficulty: normalizeDifficulty, victoryStats: victoryStats };
})(typeof globalThis !== 'undefined' ? globalThis : this);
