/* MAGIC M2-01 — лут: предметы, редкости, автоэкипировка, продажа в золото.
   Чистые функции: генерация детерминирована Magic.RNG (сид забега+портал+визит),
   глобального состояния нет. Черновые числа — docs/decision-log.md (OQ-3). */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var SLOTS = ['weapon', 'armor', 'amulet'];
  var RARITIES = ['common', 'magic', 'rare', 'legendary'];

  // Какой бонус даёт слот (один основной стат на слот).
  var SLOT_STAT = { weapon: 'damage', armor: 'armor', amulet: 'crit' };
  var STAT_LABEL = { damage: 'урон', armor: 'броня', crit: 'крит' };

  // Редкости: множитель силы, цена продажи (база на портале 1), ключ цвета палитры.
  var RARITY = {
    common:    { key: 'common',    label: 'обычный',     mult: 1.0, salvage: 2,  color: 'common' },
    magic:     { key: 'magic',     label: 'магический',  mult: 1.5, salvage: 5,  color: 'magic' },
    rare:      { key: 'rare',      label: 'редкий',      mult: 2.2, salvage: 11, color: 'rare' },
    legendary: { key: 'legendary', label: 'легендарный', mult: 3.2, salvage: 25, color: 'legendary' }
  };

  // База бонуса на портале 1 для common; растёт с номером портала и редкостью.
  var BASE_VALUE = { weapon: 2, armor: 2, amulet: 1.5 };
  var PORTAL_GROWTH = 0.6;    // value *= 1 + 0.6·(N−1)
  var SALVAGE_GROWTH = 0.25;  // золото *= 1 + 0.25·(N−1)

  var NAMES = {
    weapon: ['Ржавый клинок', 'Короткий меч', 'Топор лесоруба', 'Копьё', 'Серп', 'Палаш', 'Булава', 'Тесак'],
    armor: ['Стёганый дублет', 'Кожаный панцирь', 'Кольчуга', 'Чешуйчатый доспех', 'Бригантина', 'Латы', 'Плащ-накидка'],
    amulet: ['Костяной оберег', 'Осколок амулета', 'Зубчатая подвеска', 'Каменный талисман', 'Амулет золы', 'Перстень-печатка']
  };

  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }

  function rarityIndex(r) { return RARITIES.indexOf(r); }

  function portalFactor(portal) {
    var n = Math.max(1, isInt(portal) ? portal : 1);
    return 1 + PORTAL_GROWTH * (n - 1);
  }

  // Сила предмета: база слота × множитель редкости × рост портала.
  // Округление: оружие/броня — целые; крит — десятые доли процента.
  function valueFor(slot, rarity, portal) {
    if (SLOTS.indexOf(slot) < 0 || !RARITY[rarity]) return 0;
    var raw = BASE_VALUE[slot] * RARITY[rarity].mult * portalFactor(portal);
    if (SLOT_STAT[slot] === 'crit') return Math.round(raw * 10) / 10;
    return Math.max(1, Math.round(raw));
  }

  // Веса редкостей (сумма 100): с ростом портала rare/legendary вытесняют common.
  function rarityWeights(portal) {
    var n = Math.max(1, isInt(portal) ? portal : 1);
    var k = Math.min(9, n - 1);
    return { common: 60 - 5 * k, magic: 30, rare: 8 + 3 * k, legendary: 2 + 2 * k };
  }

  function rollRarity(rng, portal) {
    var w = rarityWeights(portal);
    var r = rng.next() * 100;
    var acc = 0;
    for (var i = 0; i < RARITIES.length; i++) {
      acc += w[RARITIES[i]];
      if (r < acc) return RARITIES[i];
    }
    return RARITIES[RARITIES.length - 1];
  }

  // Сколько предметов падает при запечатывании портала N: 2, 2, 3, 3, 4, 4, …
  function bundleCount(portal) {
    var n = Math.max(1, isInt(portal) ? portal : 1);
    return 2 + Math.floor((n - 1) / 2);
  }

  function emptyEquipment() { return { weapon: null, armor: null, amulet: null }; }

  function makeItem(slot, rarity, portal, rng) {
    var names = NAMES[slot];
    return {
      slot: slot,
      rarity: rarity,
      name: names[rng.int(names.length)],
      portal: portal,
      value: valueFor(slot, rarity, portal)
    };
  }

  function generateBundle(seed, portal) {
    var rng = Magic.RNG.makeRng(String(seed));
    var items = [];
    var count = bundleCount(portal);
    for (var i = 0; i < count; i++) {
      var slot = SLOTS[rng.int(SLOTS.length)];
      var rarity = rollRarity(rng, portal);
      items.push(makeItem(slot, rarity, portal, rng));
    }
    return items;
  }

  // Лучший предмет в слоте: больше value; при равенстве — выше редкость.
  function isBetter(a, b) {
    if (!b) return true;
    if (!a) return false;
    if (a.value !== b.value) return a.value > b.value;
    return rarityIndex(a.rarity) > rarityIndex(b.rarity);
  }

  function salvageValue(item) {
    if (!item || !RARITY[item.rarity]) return 0;
    var n = Math.max(1, isInt(item.portal) ? item.portal : 1);
    return Math.round(RARITY[item.rarity].salvage * (1 + SALVAGE_GROWTH * (n - 1)));
  }

  // Суммарные бонусы надетой экипировки: { damage, armor, crit }.
  function equipmentStats(equipment) {
    var out = { damage: 0, armor: 0, crit: 0 };
    if (!equipment) return out;
    for (var i = 0; i < SLOTS.length; i++) {
      var slot = SLOTS[i];
      var item = equipment[slot];
      if (item && RARITY[item.rarity] && typeof item.value === 'number') out[SLOT_STAT[slot]] += item.value;
    }
    return out;
  }

  // Добыча при запечатывании: все предметы «притягиваются» к герою; лучший в слоте
  // надевается (старый — в продажу), лишние — в золото. Мутирует hero.equipment/gold.
  function applySealLoot(hero, seed, portal) {
    if (!hero.equipment) hero.equipment = emptyEquipment();
    for (var s = 0; s < SLOTS.length; s++) if (!(SLOTS[s] in hero.equipment)) hero.equipment[SLOTS[s]] = null;
    var items = generateBundle(seed, portal);
    var equipped = [], salvaged = [], gold = 0;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var cur = hero.equipment[item.slot];
      if (isBetter(item, cur)) {
        if (cur) { salvaged.push(cur); gold += salvageValue(cur); }
        hero.equipment[item.slot] = item;
        equipped.push(item);
      } else {
        salvaged.push(item);
        gold += salvageValue(item);
      }
    }
    hero.gold = (isInt(hero.gold) ? hero.gold : 0) + gold;
    return { items: items, equipped: equipped, salvaged: salvaged, gold: gold };
  }

  Magic.Loot = {
    SLOTS: SLOTS,
    RARITIES: RARITIES,
    RARITY: RARITY,
    SLOT_STAT: SLOT_STAT,
    STAT_LABEL: STAT_LABEL,
    BASE_VALUE: BASE_VALUE,
    PORTAL_GROWTH: PORTAL_GROWTH,
    SALVAGE_GROWTH: SALVAGE_GROWTH,
    emptyEquipment: emptyEquipment,
    valueFor: valueFor,
    rarityWeights: rarityWeights,
    rollRarity: rollRarity,
    bundleCount: bundleCount,
    generateBundle: generateBundle,
    isBetter: isBetter,
    salvageValue: salvageValue,
    equipmentStats: equipmentStats,
    applySealLoot: applySealLoot
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
