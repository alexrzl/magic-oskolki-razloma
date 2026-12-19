/* MAGIC M1-02 — сохранение и загрузка (docs/01-gdd.md «Сохранение и выход»,
   docs/05-architecture.md). Снимок — компактный JSON без сцен и журнала событий:
   чтение → валидация → миграция → fallback на новую игру (решает вызывающий).
   Модуль не трогает DOM: в браузере ему передают localStorage, в Node — фейк. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var SAVE = {
    FORMAT: 'magic-oskolki-razloma/save',
    SCHEMA: 7,                        // v1 — плоский run, v2 — конверт, v3 — счёт/рекорды, v4 — золото/экипировка, v5 — класс/опыт (M2-02), v6 — зелья/могила (M2-04), v7 — сложность (M3-02)
    KEY: 'magic.save',                // основной ключ localStorage
    BACKUP_KEY: 'magic.save.backup',  // сырой старый сейв, перенесённый миграцией
    BROKEN_KEY: 'magic.save.broken',  // сырой повреждённый/чужой сейв
    MAX_RAW: 64 * 1024,               // предохранитель от посторонних мегабайт в нашем ключе
    STATES: ['hub', 'level', 'dead', 'victory'],
    TOTAL_PORTALS: 5
  };

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function round3(n) { return Math.round(n * 1000) / 1000; }
  function maxHp() { return (Magic.Sim && Magic.Sim.BALANCE && Magic.Sim.BALANCE.player.hp) || 100; }

  function emptyRecords() { return { best: null, runs: 0 }; }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b) return false;
    if (a === null || b === null || typeof a !== 'object') return false;
    var ak = Object.keys(a), bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (var i = 0; i < ak.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(b, ak[i])) return false;
      if (!deepEqual(a[ak[i]], b[ak[i]])) return false;
    }
    return true;
  }

  // ---- валидация текущей схемы ----
  function validate(save) {
    var e = [];
    if (!isObj(save)) return ['save'];
    if (save.format !== SAVE.FORMAT) e.push('format');
    if (save.schema !== SAVE.SCHEMA) e.push('schema');
    if (!isNum(save.savedAt) || save.savedAt < 0) e.push('savedAt');

    var h = save.hero;
    if (!isObj(h)) e.push('hero');
    else {
      if (typeof h.classId !== 'string' || !h.classId) e.push('hero.classId');
      else if (Magic.Classes && !Magic.Classes.isClass(h.classId)) e.push('hero.classId');
      if (!isInt(h.level) || h.level < 1) e.push('hero.level');
      if (!isInt(h.xp) || h.xp < 0) e.push('hero.xp');
      else if (Magic.Classes && isInt(h.level) && h.level !== Magic.Classes.levelFromXp(h.xp)) e.push('hero.level');
      if (!isNum(h.hp) || h.hp < 0) e.push('hero.hp');
      if (!isNum(h.maxHp) || h.maxHp <= 0) e.push('hero.maxHp');
      else if (isNum(h.hp) && h.hp > h.maxHp) e.push('hero.hp>max');
      if (!isInt(h.gold) || h.gold < 0) e.push('hero.gold');
      var beltMax = (Magic.Economy && Magic.Economy.CONFIG) ? Magic.Economy.CONFIG.BELT_MAX : 3;
      if (!isInt(h.potions) || h.potions < 0 || h.potions > beltMax) e.push('hero.potions');
      if (!isObj(h.equipment)) e.push('hero.equipment');
      else {
        var slots = ['weapon', 'armor', 'amulet'];
        var rarities = (Magic.Loot && Magic.Loot.RARITIES) || ['common', 'magic', 'rare', 'legendary'];
        for (var si = 0; si < slots.length; si++) {
          var slot = slots[si];
          var item = h.equipment[slot];
          if (item === null) continue;
          if (!isObj(item)) { e.push('hero.equipment.' + slot); continue; }
          if (item.slot !== slot) e.push('hero.equipment.' + slot + '.slot');
          if (rarities.indexOf(item.rarity) < 0) e.push('hero.equipment.' + slot + '.rarity');
          if (typeof item.name !== 'string' || !item.name) e.push('hero.equipment.' + slot + '.name');
          if (!isInt(item.portal) || item.portal < 1) e.push('hero.equipment.' + slot + '.portal');
          if (!isNum(item.value) || item.value <= 0) e.push('hero.equipment.' + slot + '.value');
        }
      }
    }

    var r = save.run;
    if (!isObj(r)) e.push('run');
    else {
      if (typeof r.seed !== 'string' || !r.seed) e.push('run.seed');
      if (SAVE.STATES.indexOf(r.state) < 0) e.push('run.state');
      if (!isInt(r.portal) || r.portal < 1) e.push('run.portal');
      if (!isInt(r.sealed) || r.sealed < 0) e.push('run.sealed');
      if (!isNum(r.time) || r.time < 0) e.push('run.time');
      if (!isInt(r.number) || r.number < 1) e.push('run.number');
      if (typeof r.infinite !== 'boolean') e.push('run.infinite');
      var diffIds = (Magic.Run && Magic.Run.DIFFICULTY_IDS) || ['easy', 'normal', 'hard'];
      if (diffIds.indexOf(r.difficulty) < 0) e.push('run.difficulty');
      if (!isInt(r.kills) || r.kills < 0) e.push('run.kills');
      if (typeof r.recordBeaten !== 'boolean') e.push('run.recordBeaten');
      if (!isObj(r.visits)) e.push('run.visits');
      else {
        for (var k in r.visits) {
          if (!Object.prototype.hasOwnProperty.call(r.visits, k)) continue;
          if (!/^\d+$/.test(k) || !isInt(r.visits[k]) || r.visits[k] < 1) { e.push('run.visits.' + k); break; }
        }
      }
      // M2-04: могила — null или { portal, equipment:{weapon,armor,amulet} } с хотя бы одним предметом
      if (r.grave !== null) {
        if (!isObj(r.grave)) e.push('run.grave');
        else {
          if (!isInt(r.grave.portal) || r.grave.portal < 1) e.push('run.grave.portal');
          if (!isObj(r.grave.equipment)) e.push('run.grave.equipment');
          else {
            var gslots = ['weapon', 'armor', 'amulet'], gany = false;
            var grar = (Magic.Loot && Magic.Loot.RARITIES) || ['common', 'magic', 'rare', 'legendary'];
            for (var gsi = 0; gsi < gslots.length; gsi++) {
              var gslot = gslots[gsi], gitem = r.grave.equipment[gslot];
              if (gitem === null) continue;
              if (!isObj(gitem)) { e.push('run.grave.equipment.' + gslot); continue; }
              gany = true;
              if (gitem.slot !== gslot) e.push('run.grave.equipment.' + gslot + '.slot');
              if (grar.indexOf(gitem.rarity) < 0) e.push('run.grave.equipment.' + gslot + '.rarity');
              if (typeof gitem.name !== 'string' || !gitem.name) e.push('run.grave.equipment.' + gslot + '.name');
              if (!isInt(gitem.portal) || gitem.portal < 1) e.push('run.grave.equipment.' + gslot + '.portal');
              if (!isNum(gitem.value) || gitem.value <= 0) e.push('run.grave.equipment.' + gslot + '.value');
            }
            if (!gany) e.push('run.grave.empty');
          }
        }
      }
    }

    var rec = save.records;
    if (!isObj(rec)) e.push('records');
    else {
      if (!isInt(rec.runs) || rec.runs < 0) e.push('records.runs');
      if (rec.best !== null) {
        if (!isObj(rec.best)) e.push('records.best');
        else {
          if (!isInt(rec.best.portals) || rec.best.portals < 1) e.push('records.best.portals');
          if (!isNum(rec.best.timeSec) || rec.best.timeSec < 0) e.push('records.best.timeSec');
          if (!isInt(rec.best.kills) || rec.best.kills < 0) e.push('records.best.kills');
        }
      }
    }
    return e;
  }

  // ---- миграции: v1 (плоский снимок состояния забега M1-01, run.version=1) → v2 ----
  function migrateV1toV2(old) {
    var mx = maxHp();
    var hp = isNum(old.playerHp) ? Math.max(0, Math.min(mx, old.playerHp)) : mx;
    var state = SAVE.STATES.indexOf(old.state) >= 0 ? old.state : 'hub';
    return {
      format: SAVE.FORMAT,
      schema: 2,
      savedAt: 0,
      hero: { classId: 'warrior', level: 1, hp: hp, maxHp: mx },
      run: {
        seed: typeof old.seed === 'string' ? old.seed : String(old.seed),
        state: state,
        portal: isInt(old.portal) ? old.portal : 1,
        sealed: isInt(old.sealed) ? old.sealed : 0,
        visits: isObj(old.visits) ? clone(old.visits) : {},
        time: isNum(old.time) ? old.time : 0
      },
      records: { best: null }      // v2-форма records: счётчик runs добавит миграция v2→v3
    };
  }

  // v2 (M1-02) → v3 (M1-03): счёт забега, номер забега, рекорды, флаг бесконечного режима
  function migrateV2toV3(old) {
    var oldRec = isObj(old.records) ? old.records : {};
    var runs = (isInt(oldRec.runs) && oldRec.runs >= 1) ? oldRec.runs : 1;
    var best = oldRec.best;
    if (isObj(best)) {
      best = {
        portals: best.portals,
        timeSec: best.timeSec,
        kills: (isInt(best.kills) && best.kills >= 0) ? best.kills : 0
      };
    } else best = null;
    var r = old.run || {};
    return {
      format: SAVE.FORMAT,
      schema: 3,
      savedAt: isNum(old.savedAt) ? old.savedAt : 0,
      hero: clone(old.hero),
      run: {
        seed: r.seed, state: r.state, portal: r.portal, sealed: r.sealed,
        visits: clone(r.visits || {}), time: r.time,
        number: runs, infinite: false, kills: 0, recordBeaten: false
      },
      records: { best: best, runs: runs }
    };
  }
  // v3 (M1-03) → v4 (M2-01): золото и экипировка героя
  function migrateV3toV4(old) {
    var h = clone(old.hero);
    h.gold = 0;
    h.equipment = { weapon: null, armor: null, amulet: null };
    return {
      format: SAVE.FORMAT,
      schema: 4,
      savedAt: isNum(old.savedAt) ? old.savedAt : 0,
      hero: h,
      run: clone(old.run),
      records: clone(old.records)
    };
  }
  // v4 (M2-01) → v5 (M2-02): опыт героя из уровня, класс по умолчанию — воин, maxHp по классу/уровню
  function migrateV4toV5(old) {
    var h = clone(old.hero);
    if (typeof h.classId !== 'string' || !Magic.Classes.isClass(h.classId)) h.classId = 'warrior';
    var lvl = (isInt(h.level) && h.level >= 1) ? h.level : 1;
    h.xp = Magic.Classes.xpForLevel(lvl);
    h.level = Magic.Classes.levelFromXp(h.xp);
    h.maxHp = Magic.Classes.maxHp(h.classId, h.level);
    if (isNum(h.hp) && h.hp > h.maxHp) h.hp = h.maxHp;
    return {
      format: SAVE.FORMAT,
      schema: 5,
      savedAt: isNum(old.savedAt) ? old.savedAt : 0,
      hero: h,
      run: clone(old.run),
      records: clone(old.records)
    };
  }
  // v5 (M2-02) → v6 (M2-04): пояс зелий (пустой) и могила (нет)
  function migrateV5toV6(old) {
    var h = clone(old.hero);
    h.potions = 0;
    var r = clone(old.run);
    r.grave = null;
    return {
      format: SAVE.FORMAT,
      schema: 6,
      savedAt: isNum(old.savedAt) ? old.savedAt : 0,
      hero: h,
      run: r,
      records: clone(old.records)
    };
  }
  // v6 (M2-04) → v7 (M3-02): сложность (по умолчанию обычная)
  function migrateV6toV7(old) {
    var r = clone(old.run);
    r.difficulty = 'normal';
    return {
      format: SAVE.FORMAT,
      schema: 7,
      savedAt: isNum(old.savedAt) ? old.savedAt : 0,
      hero: clone(old.hero),
      run: r,
      records: clone(old.records)
    };
  }
  var MIGRATIONS = { 1: migrateV1toV2, 2: migrateV2toV3, 3: migrateV3toV4, 4: migrateV4toV5, 5: migrateV5toV6, 6: migrateV6toV7 };

  function schemaOf(obj) {
    if (!isObj(obj)) return null;
    if (obj.format === SAVE.FORMAT) return isInt(obj.schema) ? obj.schema : null;
    // v1: без format/schema, с version=1 (RUN.version) и сидом забега
    if (obj.format === undefined && obj.schema === undefined && obj.version === 1 && typeof obj.seed === 'string') return 1;
    return null;
  }

  // Сырой текст → { ok, save, migratedFrom } | { ok:false, reason, errors? }
  function parse(raw) {
    if (typeof raw !== 'string') return { ok: false, reason: 'not-string' };
    if (raw.length > SAVE.MAX_RAW) return { ok: false, reason: 'too-big' };
    var obj;
    try { obj = JSON.parse(raw); } catch (ex) { return { ok: false, reason: 'json' }; }
    if (!isObj(obj)) return { ok: false, reason: 'shape' };

    var schema = schemaOf(obj);
    if (schema === null) return { ok: false, reason: 'foreign' };
    if (schema > SAVE.SCHEMA) return { ok: false, reason: 'newer' };
    if (schema < 1) return { ok: false, reason: 'invalid' };

    var cur = obj, from = null, original = null;
    while (schema < SAVE.SCHEMA) {
      var step = MIGRATIONS[schema];
      if (!step) return { ok: false, reason: 'no-migration' };
      if (original === null) original = schema;
      cur = step(clone(cur));
      from = schema;
      if (!isInt(cur.schema) || cur.schema <= from) return { ok: false, reason: 'migration' };
      schema = cur.schema;
    }

    var errs = validate(cur);
    if (errs.length) return { ok: false, reason: 'invalid', errors: errs };
    return { ok: true, save: cur, migratedFrom: original };
  }

  // Чтение хранилища с миграцией/бэкапом. storage: localStorage-подобный объект или null.
  function load(storage) {
    if (!storage || typeof storage.getItem !== 'function') return { status: 'unavailable', reason: 'no-storage' };
    var raw;
    try { raw = storage.getItem(SAVE.KEY); } catch (ex) { return { status: 'unavailable', reason: 'read' }; }
    if (raw === null || raw === undefined || raw === '') return { status: 'empty' };

    var res = parse(raw);
    if (!res.ok) {
      var backedUp = false;
      try { if (typeof storage.setItem === 'function') { storage.setItem(SAVE.BROKEN_KEY, raw); backedUp = true; } } catch (ex) { /* нечем сохранить — не падаем */ }
      return { status: 'corrupt', reason: res.reason, errors: res.errors || [], backedUp: backedUp };
    }

    if (res.migratedFrom !== null) {
      var backupOk = false, rewritten = false;
      try {
        storage.setItem(SAVE.BACKUP_KEY, raw);                 // старый сырой сейв не теряем
        backupOk = true;
        storage.setItem(SAVE.KEY, JSON.stringify(res.save));   // и фиксируем мигрированный
        rewritten = true;
      } catch (ex) { /* только чтение/переполнено — работаем с мигрированным в памяти */ }
      return { status: 'ok', save: res.save, migratedFrom: res.migratedFrom, backupOk: backupOk, rewritten: rewritten };
    }
    return { status: 'ok', save: res.save };
  }

  // ---- снимок ----
  function heroHpOf(run, hpMax) {
    var hp;
    if ((run.state === 'level' || run.state === 'dead') && run.level && run.level.player && isNum(run.level.player.hp)) hp = run.level.player.hp;
    else hp = run.playerHp;
    if (!isNum(hp)) hp = 0;
    var cap = (isNum(hpMax) && hpMax > 0) ? hpMax : maxHp();
    return Math.max(0, Math.min(cap, Math.round(hp)));
  }

  function snapshot(run, now) {
    if (!run || typeof run !== 'object') throw new Error('snapshot: run required');
    var state = SAVE.STATES.indexOf(run.state) >= 0 ? run.state : 'hub';
    var records = isObj(run.records) ? clone(run.records) : emptyRecords();
    if (records.best === undefined) records.best = null;
    if (!isInt(records.runs) || records.runs < 0) records.runs = 0;
    var number = (isInt(run.number) && run.number >= 1) ? run.number : Math.max(1, records.runs);
    if (records.runs < number) records.runs = number;
    var h = (run.hero && typeof run.hero === 'object') ? run.hero : {};
    var eq = (h.equipment && typeof h.equipment === 'object') ? h.equipment : {};
    var classId = (typeof h.classId === 'string' && Magic.Classes.isClass(h.classId)) ? h.classId : 'warrior';
    var heroXp = (isInt(h.xp) && h.xp >= 0) ? h.xp
      : ((isInt(h.level) && h.level >= 1) ? Magic.Classes.xpForLevel(h.level)
        : ((isInt(run.heroLevel) && run.heroLevel >= 1) ? Magic.Classes.xpForLevel(run.heroLevel) : 0));
    var heroLevel = Magic.Classes.levelFromXp(heroXp);
    var heroMaxHp = Magic.Classes.maxHp(classId, heroLevel);
    var beltMax = (Magic.Economy && Magic.Economy.CONFIG) ? Magic.Economy.CONFIG.BELT_MAX : 3;
    var heroPotions = (isInt(h.potions) && h.potions >= 0) ? Math.min(beltMax, h.potions) : 0;
    // M2-04: могила в снимке (null, если её нет или в ней нет предметов)
    var graveSnap = null;
    if (run.grave && isObj(run.grave) && isInt(run.grave.portal) && run.grave.portal >= 1 && isObj(run.grave.equipment)) {
      var ge = run.grave.equipment;
      var gq = { weapon: ge.weapon || null, armor: ge.armor || null, amulet: ge.amulet || null };
      if (gq.weapon || gq.armor || gq.amulet) graveSnap = { portal: run.grave.portal, equipment: gq };
    }
    return {
      format: SAVE.FORMAT,
      schema: SAVE.SCHEMA,
      savedAt: typeof now === 'number' ? now : Date.now(),
      hero: {
        classId: classId,
        level: heroLevel,
        xp: heroXp,
        hp: heroHpOf(run, heroMaxHp),
        maxHp: heroMaxHp,
        gold: (isInt(h.gold) && h.gold >= 0) ? h.gold : 0,
        potions: heroPotions,
        equipment: { weapon: eq.weapon || null, armor: eq.armor || null, amulet: eq.amulet || null }
      },
      run: {
        seed: String(run.seed),
        state: state,
        portal: run.portal,
        sealed: run.sealed,
        visits: clone(run.visits || {}),
        time: round3(run.time || 0),
        number: number,
        infinite: !!run.infinite,
        kills: (isInt(run.kills) && run.kills >= 0) ? run.kills : 0,
        recordBeaten: !!run.recordBeaten,
        difficulty: (Magic.Run && Magic.Run.DIFFICULTY_IDS.indexOf(run.difficulty) >= 0) ? run.difficulty : 'normal',
        grave: graveSnap
      },
      records: records
    };
  }

  function samePayload(a, b) {
    return deepEqual(a.hero, b.hero) && deepEqual(a.run, b.run) && deepEqual(a.records, b.records);
  }

  // Запись снимка. Идемпотентность: если полезная нагрузка не изменилась
  // (savedAt — метаданные), хранилище не трогаем и возвращаем status:'unchanged'.
  function write(storage, run, now) {
    if (!storage || typeof storage.setItem !== 'function') return { ok: false, status: 'unavailable' };
    var snap, json;
    try { snap = snapshot(run, now); json = JSON.stringify(snap); }
    catch (ex) { return { ok: false, status: 'error', error: String(ex && ex.message || ex) }; }
    try {
      var prevRaw = typeof storage.getItem === 'function' ? storage.getItem(SAVE.KEY) : null;
      if (prevRaw === json) return { ok: true, status: 'unchanged', save: snap };
      if (typeof prevRaw === 'string' && prevRaw !== '') {
        var prev = parse(prevRaw);
        if (prev.ok && samePayload(prev.save, snap)) return { ok: true, status: 'unchanged', save: prev.save };
      }
      storage.setItem(SAVE.KEY, json);
      return { ok: true, status: 'written', save: snap };
    } catch (ex) {
      return { ok: false, status: 'unavailable', error: String(ex && ex.message || ex) };
    }
  }

  // Автосохранение: run.onSave вызывается из run.js в точках save (запечатывание, смерть).
  function attach(run, storage) {
    run.onSave = function () { return write(storage, run); };
    return run;
  }

  // Сейв → новый объект забега. GDD: продолжение всегда начинается с портала №1.
  // Для сохранённых терминальных состояний (dead/victory) сохраняем состояние/счётчики,
  // чтобы после перезагрузки экран гибели/победы не «откатился».
  function restore(save) {
    if (save && save.status === 'ok' && save.save) save = save.save;
    var errs = validate(save);
    if (errs.length) throw new Error('restore: invalid save (' + errs.join(', ') + ')');
    var r = save.run;
    var restoreMaxHp = Magic.Classes.maxHp(save.hero.classId, save.hero.level);
    var hp = Math.max(0, Math.min(restoreMaxHp, save.hero.hp));
    var run = Magic.Run.create(r.seed, {
      hp: r.state === 'dead' ? 0 : hp,
      records: clone(save.records),
      number: r.number,
      hero: {
        classId: save.hero.classId,
        level: save.hero.level,
        xp: save.hero.xp,
        gold: save.hero.gold,
        potions: save.hero.potions,
        equipment: clone(save.hero.equipment)
      },
      grave: save.run.grave ? clone(save.run.grave) : null,
      difficulty: r.difficulty
    });
    run.time = isNum(r.time) ? r.time : 0;
    run.kills = r.kills;
    run.infinite = !!r.infinite;
    run.recordBeaten = !!r.recordBeaten;
    run.level = null;
    if (r.state === 'dead') {
      run.state = 'dead';
      run.portal = r.portal;
      run.sealed = r.sealed;
      run.visits = clone(r.visits);
      run.scene = run.hub;                  // фон под оверлеем «Погиб»; revive() сбросит на портал №1
    } else if (r.state === 'victory') {
      run.state = 'victory';
      run.portal = r.portal;
      run.sealed = r.sealed;
      run.visits = clone(r.visits);
      run.scene = run.hub;                  // фон экрана победы — хаб
    } else {
      // hub / level → продолжение с портала №1 (визиты/прогресс порталов забега не переносим)
      run.state = 'hub';
      run.portal = 1;
      run.sealed = 0;
      run.visits = {};
      run.scene = run.hub;
    }
    return run;
  }

  function clear(storage) {
    try { if (storage && typeof storage.removeItem === 'function') storage.removeItem(SAVE.KEY); } catch (ex) { /* ignore */ }
  }

  function localStorage() {
    try { return (typeof global.localStorage !== 'undefined' && global.localStorage) ? global.localStorage : null; }
    catch (ex) { return null; }
  }

  Magic.Save = {
    FORMAT: SAVE.FORMAT,
    SCHEMA: SAVE.SCHEMA,
    KEY: SAVE.KEY,
    BACKUP_KEY: SAVE.BACKUP_KEY,
    BROKEN_KEY: SAVE.BROKEN_KEY,
    MAX_RAW: SAVE.MAX_RAW,
    STATES: SAVE.STATES,
    emptyRecords: emptyRecords,
    validate: validate,
    snapshot: snapshot,
    parse: parse,
    load: load,
    write: write,
    attach: attach,
    restore: restore,
    clear: clear,
    localStorage: localStorage
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
