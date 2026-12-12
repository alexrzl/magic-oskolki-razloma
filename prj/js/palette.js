/* MAGIC M0 — закреплённая палитра v1 (docs/art/palette.md).
   Любое изменение цвета — только через запись в docs/decision-log.md. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};

  Magic.Palette = {
    umbra: {
      void: '#0B0A08',
      floorBase: '#1E1A15',
      floorLight: '#221D17',
      floorDark: '#1A1611',
      floorCrack: '#2C251C',
      wallTop: '#2A241C',
      wallSide: '#171310',
      wallEdge: '#3A3226'
    },
    amber: {
      core: '#FFE3B3',
      flame: '#FFB347',
      mid: '#E8891C',
      ember: '#8A4F12'
    },
    blood: {
      base: '#C41E24',
      dark: '#7A1014',
      bright: '#FF4A4A'
    },
    ice: {
      base: '#6FB7E8',
      deep: '#1E4F73',
      light: '#BFE7FF'
    },
    portal: {
      base: '#9B30C4',
      bright: '#D24BE0',
      deep: '#3A1152'
    },
    crystal: {
      base: '#35E0D2',
      deep: '#0E5C56',
      light: '#A8FFF4'
    },
    acid: {
      base: '#A4E02B',
      deep: '#3E5C10',
      light: '#D4FF7A'
    },
    gold: {
      base: '#E8B923',
      dark: '#7A5C0E',
      light: '#FFE08A'
    },
    rarity: {
      common: '#E8E6E1',
      magic: '#4A90D9',
      rare: '#E8C400',
      legendary: '#FF8A1E'
    },
    ui: {
      text: '#D8CFBE',
      textDim: '#8A8272',
      panel: '#14110D',
      frame: '#3A3226'
    },
    /* Цвета спек ассетов (specs/*.md) */
    hero: {
      steel: '#6E6A61',
      steelShadow: '#3F3C36',
      cloak: '#C41E24',
      cloakDark: '#7A1014',
      skin: '#C89B7A',
      weapon: '#D8CFBE',
      spark: '#FFE3B3',
      rim: '#FFB347',
      outline: '#0B0A08'
    },
    ratnik: {
      bone: '#D8CFBE',
      boneShadow: '#8A8272',
      rust: '#6B3A1F',
      dark: '#3F3C36',
      eyes: '#BFE7FF',
      outline: '#0B0A08'
    },
    torch: {
      bracket: '#3F3C36',
      rust: '#6B3A1F',
      core: '#FFE3B3',
      flame: '#FFB347',
      mid: '#E8891C',
      ember: '#8A4F12'
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
