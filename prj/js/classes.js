/* MAGIC M2-02 — классы героя, способности, ресурсы и прогресс уровня.
   Чистые данные + чистые функции (без DOM и без глобального изменяемого состояния).
   Черновые числа баланса (OQ-3) — зафиксированы в docs/decision-log.md (записи 2026-12-19).
   Модуль грузится до sim.js; sim берёт отсюда статы классов и описания способностей. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var CLASS_IDS = ['warrior', 'mage', 'summoner'];

  // Каждый класс: 3 действия (abilities[0..2], слоты 1–3), ресурс и рост от уровня.
  var CLASSES = {
    warrior: {
      id: 'warrior', name: 'Воин', role: 'Ближний бой', accent: 'amber',
      hp: 100, damage: 25, hpPerLevel: 10, damagePerLevel: 2,
      resource: {
        id: 'rage', name: 'Ярость', max: 100, start: 0, regen: 0,
        decay: 5, decayDelay: 3,      // угасает вне боя: −5/с спустя 3 с без боя
        gain: { cleave: 8, dash: 8, whirlwind: 6 }, gainDamaged: 6
      },
      desc: ['Ближний бой · Ярость копится от ударов и урона,', 'угасает вне боя'],
      abilities: [
        { id: 'cleave', name: 'Дуговой удар', kind: 'melee', cost: 0, cd: 0.5,
          range: 1.6, arcCos: 0.5, damageMul: 1.0 },
        { id: 'dash', name: 'Рывок', kind: 'dash', cost: 25, cd: 3.0,
          dist: 2, damageMul: 0.8 },
        { id: 'whirlwind', name: 'Вихрь', kind: 'whirlwind', cost: 40, cd: 4.0,
          radius: 1.7, damageMul: 1.5 }
      ]
    },
    mage: {
      id: 'mage', name: 'Маг стихий', role: 'Дальний бой', accent: 'ice', powerKey: true,
      hp: 75, damage: 20, hpPerLevel: 7, damagePerLevel: 2,
      resource: { id: 'mana', name: 'Мана', max: 100, start: 100, regen: 6 },
      desc: ['Дальний бой · Мана восстанавливается со временем', 'Огонь (снаряд) · лёд (замедление) · молния (цепь)'],
      abilities: [
        { id: 'fireball', name: 'Огненный шар', kind: 'projectile', projectile: 'fireball',
          cost: 12, cd: 0.8, damageMul: 1.2, speed: 9, range: 9 },
        { id: 'frost', name: 'Ледяное копьё', kind: 'projectile', projectile: 'frost',
          cost: 18, cd: 1.6, damageMul: 0.8, speed: 8, range: 8.8, slow: 0.5, slowDur: 3 },
        { id: 'lightning', name: 'Цепь молний', kind: 'chain', cost: 30, cd: 3.0,
          damageMul: 1.0, jumps: 3, firstRange: 6, jumpRange: 2.5, falloff: 0.75 }
      ]
    },
    summoner: {
      id: 'summoner', name: 'Призыватель', role: 'Стая', accent: 'acid', powerKey: true,
      hp: 85, damage: 16, hpPerLevel: 8, damagePerLevel: 2,
      resource: { id: 'mana', name: 'Мана', max: 100, start: 100, regen: 5 },
      desc: ['Стая · Мана восстанавливается со временем', 'Призыв: призрачный волк и саламандра из бестиария'],
      abilities: [
        { id: 'summonWolf', name: 'Призвать волка', kind: 'summon', pets: ['wolf'],
          cost: 25, cd: 3.0 },
        { id: 'summonSalamander', name: 'Призвать саламандру', kind: 'summon', pets: ['salamander'],
          cost: 30, cd: 4.0 },
        { id: 'callPack', name: 'Зов стаи', kind: 'summon', pets: ['wolf', 'salamander'],
          cost: 50, cd: 12.0 }
      ]
    }
  };

  // Призываемые существа (бестиарий, docs/02-content.md). Урон = damageMul × урон героя.
  var PETS = {
    // aggroRadius — весь уровень (9999): стая сама ищет врагов, а не ждёт их в 9 тайлах
    // (фикс 2026-12-19: призванные волки стояли у входа, т.к. враги были дальше 9 тайлов).
    wolf: { kind: 'wolf', name: 'Призрачный волк', hp: 40, speed: 2.4,
            damageMul: 0.4, attackCd: 0.6, ttl: 25, aggroRadius: 9999 },
    salamander: { kind: 'salamander', name: 'Саламандра', hp: 45, speed: 1.8,
                  damageMul: 0.65, attackCd: 1.0, ttl: 25, aggroRadius: 9999 }
  };
  var MAX_PETS = 3;

  // Опыт: всего 20·(уровень²−1) → до 2-го уровня 60, до 3-го 160, до 4-го 300.
  // За убийство и за печать портала; уровень и опыт — часть профиля героя (переживают смерть/новый забег).
  var XP = { ratnik: 6, guardian: 20, spider: 8, imp: 10, wolf: 8, wraith: 12, salamander: 10, seal: 15 };

  function isClass(id) { return CLASS_IDS.indexOf(id) >= 0; }
  function get(id) { return isClass(id) ? CLASSES[id] : null; }
  function list() {
    var out = [];
    for (var i = 0; i < CLASS_IDS.length; i++) out.push(CLASSES[CLASS_IDS[i]]);
    return out;
  }
  function ability(classId, slot) {
    var c = get(classId);
    return (c && c.abilities[slot]) ? c.abilities[slot] : null;
  }

  function maxHp(classId, level) {
    var c = get(classId) || CLASSES.warrior;
    var l = (typeof level === 'number' && level >= 1) ? Math.floor(level) : 1;
    return c.hp + (l - 1) * c.hpPerLevel;
  }
  function damageAt(classId, level) {
    var c = get(classId) || CLASSES.warrior;
    var l = (typeof level === 'number' && level >= 1) ? Math.floor(level) : 1;
    return c.damage + (l - 1) * c.damagePerLevel;
  }

  function xpForLevel(level) {
    var l = (typeof level === 'number' && level >= 1) ? Math.floor(level) : 1;
    return 20 * (l * l - 1);
  }
  function levelFromXp(xp) {
    var x = (typeof xp === 'number' && xp > 0) ? xp : 0;
    var l = Math.floor(Math.sqrt(x / 20 + 1) + 1e-9);
    return Math.max(1, l);
  }
  function xpToNext(level) {
    return xpForLevel(level + 1) - xpForLevel(level);
  }
  // Начисление опыта герою. Мутирует hero.xp/hero.level; возвращает, сколько уровней получено.
  function addXp(hero, amount) {
    if (!hero || typeof hero !== 'object') return { gained: 0, level: 1, xp: 0 };
    var add = (typeof amount === 'number' && amount > 0) ? amount : 0;
    var had = (typeof hero.xp === 'number' && hero.xp > 0) ? hero.xp : 0;
    var before = levelFromXp(had);
    hero.xp = had + add;
    var after = levelFromXp(hero.xp);
    hero.level = after;
    return { gained: Math.max(0, after - before), level: after, xp: hero.xp };
  }

  Magic.Classes = {
    CLASS_IDS: CLASS_IDS, CLASSES: CLASSES, PETS: PETS, MAX_PETS: MAX_PETS, XP: XP,
    isClass: isClass, get: get, list: list, ability: ability,
    maxHp: maxHp, damageAt: damageAt,
    xpForLevel: xpForLevel, levelFromXp: levelFromXp, xpToNext: xpToNext, addXp: addXp
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
