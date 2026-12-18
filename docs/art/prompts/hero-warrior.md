# Промпт-пакет: герой-Воин (hero-warrior)

Готовые промпты для генерации всех состояний и направлений героя по референсу.
Направления/кадры/поведение — из `specs/hero-warrior.md`; стиль — из `docs/art/ai-generation-style-guide.md`; референс — `assets/hero/hero-warrior-ref.png`.

## Как собирать промпт

```
<МАСТЕР-СТИЛЬ> <ИДЕНТИЧНОСТЬ> <ПОЗА: состояние + кадр> <ПАЛИТРА> <НАПРАВЛЕНИЕ> canvas 64x64, silhouette ~40x56, feet on tile center.
```

Готовых кадров всего: **4 направления × 23 кадра = 92 спрайта** (idle 4, walk 6, attack 5, hurt 2, death 6).

## 1. Референс

- `assets/hero/hero-warrior-ref.png` — канонический референс (596×750, RGBA).
- `assets/hero/hero-warrior-idle-s-64.png` — уже готовый кадр `idle f1, south`.

Подавай референс как изображение-образец и добавляй в промпт:

```
Keep the exact silhouette, proportions, palette and 1px outline #0B0A08 of the reference.
```

## 2. Мастер-стиль (в начало каждого промпта)

```
Dark fantasy isometric 2D game sprite, flat cel shading, hard 1px outline #0B0A08, transparent background (RGBA), pixel-crisp edges, no gradients outside the palette, no text, no watermark, no photorealistic, no 3D render, centered, Diablo-like.
```

## 3. Идентичность (одинакова для всех кадров)

```
Armored knight hero: closed steel helmet with vertical visor slits and a top ridge, rusted steel plate armor with orange-brown rust patches, brown leather cross-straps and belt, kite shield on the left arm, longsword in the right hand, warm amber rim light on upper edges. No visible skin, no cloak.
```

## 4. Палитра (точные hex)

```
Exact palette only: steel #6E6A61, steel shadows #3F3C36, rust #6B3A1F, blade #D8CFBE, amber rim light #FFB347, highlight #FFE3B3, outline #0B0A08. Bright red #FF4A4A is reserved for attack telegraphs — do not use it on the hero.
```

## 5. Негатив (всегда)

```
text, watermark, logo, background, checkerboard, white sticker outline, blur, depth of field, photorealistic, 3D render, gradient shading, extra limbs, duplicate character, multiple characters, grayscale, bright neon red glow, telegraph-style red outline, bare face, open helmet, red cloak
```

## 6. Направления (модификатор, выбрать один)

| Код | Модификатор |
|---|---|
| south | `View: front, facing south toward the viewer; shield on the image-left arm, sword in the image-right hand.` |
| east | `View: isometric three-quarter, facing east to the image-right; sword side visible, shield arm partly behind the body.` |
| north | `View: from behind, facing north away from the viewer; back of helmet and backplate visible, shield at image-left.` |
| west | `View: isometric three-quarter, facing west to the image-left; shield arm forward, sword arm trailing.` |

> Диагонали в игре — зеркальное отражение (см. `specs/hero-warrior.md`), отдельные диагональные кадры не нужны.

## 7. Состояния (промпт позы; подставлять нужный кадр)

### idle — 4 кадра (дыхание, амплитуда ±1 px)

- **f1/4:** `Idle guard stance f1/4: standing steady, feet shoulder-width on tile center, shield held at chest-left, sword low at the right side, neutral.`
- **f2/4:** `Idle guard stance f2/4: same stance, breathing in — shoulders and pauldrons rise 1 px, chest slightly up.`
- **f3/4:** `Idle guard stance f3/4: same stance, breathing peak — chest up, small glint on the shield rim.`
- **f4/4:** `Idle guard stance f4/4: same stance, breathing out — shoulders settle down 1 px, relaxed exhale.`

### walk — 6 кадров (цикл)

- **f1/6:** `Walk cycle f1/6: left foot forward, right foot back, weight on the rear leg, slight forward lean.`
- **f2/6:** `Walk cycle f2/6: weight shifts onto the front leg, body dips 1 px, sword sways slightly back.`
- **f3/6:** `Walk cycle f3/6: passing pose — right leg swings forward past the left, body upright.`
- **f4/6:** `Walk cycle f4/6: right foot forward, left foot back, opposite contact.`
- **f5/6:** `Walk cycle f5/6: weight shifts onto the right leg, body dips 1 px, shield sways slightly.`
- **f6/6:** `Walk cycle f6/6: passing pose — left leg swings forward past the right, body upright.`

### attack — 5 кадров (дуга 120° впереди; f3 = максимальное раскрытие, момент урона)

- **f1/5:** `Attack f1/5 windup: torso twisted to the right, sword raised back over the right shoulder, weight on the back foot, shield tucked in front, helmet facing the target.`
- **f2/5:** `Attack f2/5 swing start: sword begins a horizontal arc at shoulder height, the amber trail starts to form.`
- **f3/5:** `Attack f3/5 maximum extension (damage frame): sword fully extended forward, arm straight, wide 120-degree arc at shoulder height, bright amber slash trail #FFE3B3 core with #FFB347 edges, body lunged forward.`
- **f4/5:** `Attack f4/5 follow-through: sword continues across to the left, torso rotated left, shield drawn back.`
- **f5/5:** `Attack f5/5 recovery: sword returns toward guard, torso squares up, weight rebalances.`

### hurt — 2 кадра

- **f1/2:** `Hurt f1/2 recoil: torso jerks backward, head tilts, shield arm loosens, armor flashes briefly with warm #FFE3B3 highlight, stagger 1 px.`
- **f2/2:** `Hurt f2/2 recover: regaining balance, returning toward guard stance.`

### death — 6 кадров (падение, затем игра затемняет спрайт)

- **f1/6:** `Death f1/6 stagger: knees bend, torso folds forward, sword drops from guard.`
- **f2/6:** `Death f2/6 knees buckle: body tilts, the shield slips.`
- **f3/6:** `Death f3/6 falling: body falls to the side/forward, armor angled.`
- **f4/6:** `Death f4/6 impact: armor hits the ground, limbs sprawled.`
- **f5/6:** `Death f5/6 collapse: lying still on the ground, limbs relaxed.`
- **f6/6:** `Death f6/6 final: lying motionless, amber rim light fading, armor dimmed.`

## 8. Полный пример (attack, f3, south)

```
Dark fantasy isometric 2D game sprite, flat cel shading, hard 1px outline #0B0A08, transparent background (RGBA), pixel-crisp edges, no gradients outside the palette, no text, no watermark, no photorealistic, no 3D render, centered, Diablo-like. Armored knight hero: closed steel helmet with vertical visor slits and a top ridge, rusted steel plate armor with orange-brown rust patches, brown leather cross-straps and belt, kite shield on the left arm, longsword in the right hand, warm amber rim light on upper edges. No visible skin, no cloak. Attack f3/5 maximum extension (damage frame): sword fully extended forward, arm straight, wide 120-degree arc at shoulder height, bright amber slash trail #FFE3B3 core with #FFB347 edges, body lunged forward. Exact palette only: steel #6E6A61, steel shadows #3F3C36, rust #6B3A1F, blade #D8CFBE, amber rim light #FFB347, highlight #FFE3B3, outline #0B0A08. View: front, facing south toward the viewer; shield on the image-left arm, sword in the image-right hand. canvas 64x64, silhouette ~40x56, feet on tile center. Negative: text, watermark, logo, background, checkerboard, white sticker outline, blur, depth of field, photorealistic, 3D render, gradient shading, extra limbs, duplicate character, multiple characters, grayscale, bright neon red glow, telegraph-style red outline, bare face, open helmet, red cloak
```

## 9. Пайплайн (консистентность)

1. Канонический ключ — `hero-warrior-ref.png`; `idle f1 south` уже готов.
2. Генерируй по одному состоянию, начиная с `south`; каждый кадр сверяй с чек-листом (раздел 10).
3. Остальные кадры состояния — по референсу + лучшему принятому кадру как образцу силуэта.
4. Направления `east / north / west` — генерируй от `south`-кадра (один и тот же герой, разворот).
5. Рабочий размер — 128×128 или 256×256, затем downscale до 64×64; фон строго RGBA-прозрачный.
6. Источник истины по кадрам/поведению — `specs/hero-warrior.md` (idle 4, walk 6, attack 5, hurt 2, death 6).

## 10. Чек-лист на кадр

- [ ] Канвас 64×64, силуэт ≈40×56, ноги на центре тайла.
- [ ] Прозрачный фон; нет шахматки и белого sticker-контура.
- [ ] Палитра — только разрешённые hex; красного `#FF4A4A` на герое нет.
- [ ] Обводка `#0B0A08` 1 px; силуэт читается на фоне `#0B0A08`.
- [ ] Идентичность сохранена: закрытый шлем, щит слева, меч справа.
- [ ] attack f3 — максимальное раскрытие (момент урона), дуга ~120°.
- [ ] Число кадров состояния совпадает со спекой.
- [ ] Консистентность между кадрами (пропорции, палитра, силуэт).

## 11. Открытые вопросы

- Референс принят как канон 2026-12-15; `specs/hero-warrior.md` обновлена под него (сталь + ржавчина, закрытый шлем, щит, без плаща и видимой кожи).
- Анимации в `docs/art/layout-m0.md`/`specs/hero-warrior.md` — процедурные плейсхолдеры; подключение спрайтов в игру — отдельная задача (правка `prj/js/render.js`).
