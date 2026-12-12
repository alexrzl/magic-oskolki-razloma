/* MAGIC M0 — детерминированный RNG. Строковый сид -> 32-бит, далее mulberry32.
   Чистые функции: состояние носится в объекте, глобалльного состояния нет. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  function hashString(str) {
    // FNV-1a 32-bit
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function seedToU32(seed) {
    if (typeof seed === 'number') return seed >>> 0;
    return hashString(String(seed));
  }

  // 2D-хеш координат с затравкой сида — для детерминированных вариаций тайлов
  function hash2(x, y, salt) {
    var h = 0x811c9dc5;
    h ^= (x | 0) * 0x015f4a3c; h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (y | 0) * 0x2c1b3c6d; h = Math.imul(h, 0x01000193) >>> 0;
    h ^= salt >>> 0; h = Math.imul(h, 0x01000193) >>> 0;
    return h >>> 0;
  }

  function makeRng(seed) {
    var a = seedToU32(seed);
    return {
      seedU32: a,
      next: function () {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        var t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      int: function (n) { return Math.floor(this.next() * n); },
      range: function (lo, hi) { return lo + this.int(hi - lo + 1); },
      pick: function (arr) { return arr[this.int(arr.length)]; }
    };
  }

  Magic.RNG = { hashString: hashString, seedToU32: seedToU32, hash2: hash2, makeRng: makeRng };
})(typeof globalThis !== 'undefined' ? globalThis : this);
