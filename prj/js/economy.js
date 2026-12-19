/* MAGIC M2-04 — экономика: зелья, пояс и алтарь (черновые числа — decision-log, OQ-3).
   Чистые функции без DOM: герой — обычный объект {gold, potions, ...}.
   Числа: лимит пояса 3, цена зелья 10 золота, лечение 35% от maxHp (округление). */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  var ECON = {
    BELT_MAX: 3,
    POTION_PRICE: 10,
    POTION_HEAL_FRAC: 0.35
  };

  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }

  function beltMax() { return ECON.BELT_MAX; }
  function potionPrice() { return ECON.POTION_PRICE; }

  function potionHeal(maxHp) {
    var mh = (typeof maxHp === 'number' && isFinite(maxHp) && maxHp > 0) ? maxHp : 1;
    return Math.max(1, Math.round(mh * ECON.POTION_HEAL_FRAC));
  }

  function clampPotions(n) {
    if (!isInt(n) || n < 0) return 0;
    return Math.min(ECON.BELT_MAX, n);
  }

  // Покупка одного зелья у алтаря: золото списывается только при успехе.
  // hero: {gold, potions}; возвращает {ok, ...} c причиной отказа.
  function buyPotion(hero) {
    if (!hero || typeof hero !== 'object') return { ok: false, reason: 'noHero' };
    var potions = clampPotions(hero.potions);
    hero.potions = potions;
    if (potions >= ECON.BELT_MAX) return { ok: false, reason: 'beltFull', potions: potions };
    var gold = isInt(hero.gold) ? hero.gold : 0;
    if (gold < ECON.POTION_PRICE) return { ok: false, reason: 'noGold', price: ECON.POTION_PRICE, gold: gold };
    hero.gold = gold - ECON.POTION_PRICE;
    hero.potions = potions + 1;
    return { ok: true, price: ECON.POTION_PRICE, gold: hero.gold, potions: hero.potions, healed: 0 };
  }

  // Выпить зелье: тратит 1 из пояса, лечит долю maxHp (не выше maxHp).
  // Не тратит зелье, если пояс пуст или здоровье уже полное. hp не меняет hero.
  function usePotion(hero, hp, maxHp) {
    if (!hero || typeof hero !== 'object') return { ok: false, reason: 'noHero' };
    var potions = clampPotions(hero.potions);
    hero.potions = potions;
    if (potions <= 0) return { ok: false, reason: 'empty', potions: 0 };
    var cur = (typeof hp === 'number' && isFinite(hp)) ? Math.max(0, hp) : 0;
    var mh = (typeof maxHp === 'number' && isFinite(maxHp) && maxHp > 0) ? maxHp : cur;
    if (cur >= mh) return { ok: false, reason: 'full', potions: potions };
    var heal = Math.min(mh - cur, potionHeal(mh));
    hero.potions = potions - 1;
    return { ok: true, hp: cur + heal, healed: heal, potions: hero.potions };
  }

  Magic.Economy = {
    CONFIG: ECON,
    beltMax: beltMax,
    potionPrice: potionPrice,
    potionHeal: potionHeal,
    clampPotions: clampPotions,
    buyPotion: buyPotion,
    usePotion: usePotion
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
