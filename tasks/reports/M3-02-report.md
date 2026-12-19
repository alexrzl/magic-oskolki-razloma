# Отчёт: M3-02 — Сложность и кривая роста

Исполнитель: DeepSeek (разработка)
Дата: 2026-12-19
Ветка: `dev/m3` (от `main` = `459a16f`)
Статус: **все пункты чек-листа приёмки выполнены и проверены** (4/4)
Принят: 2026-12-19, смержен в `main` (merge `36f1bb4`).

## Критерии приёмки

- [x] **Три пресета и выбор сложности работают (множители HP, урона, число стай).**
  `Run.DIFFICULTIES`: **easy «Лёгкая»** — HP ×0.8, урон ×0.7, стаи −1; **normal «Обычная»** —
  1/1/0 (прежняя формула); **hard «Сложная»** — HP ×1.3, урон ×1.25, стаи +1.
  `Run.difficulty(N,tier)`: enemyPacks = max(1, 2+N+Δ); enemyHpMul = (1+0.15·(N−1))·hpMul;
  enemyDamageMul = (1+0.08·(N−1))·damageMul. На титуле — ряд из трёх кнопок сложности
  (`titleDifficultyRect`), клик меняет `ui.selectedDifficulty` (normal по умолчанию),
  `startRun` передаёт выбор в `Run.create` (`run.difficulty`). Проверено на уровне:
  easy п1 — packs 2, HP ×0.8, урон ×0.7, ратник 36 HP; normal п1 — 3 / 1 / 1, 45 HP;
  hard п1 — 4 / 1.3 / 1.25, 59 HP; hard п5 — packs 8, HP ×2.08, урон ×1.65.
- [x] **Кривая урона растёт с номером портала; пресеты ложатся поверх.** Добавлен рост
  урона врагов ×(1+0.08·(N−1)) к прежним HP ×(1+0.15·(N−1)) и packs (2+N). `sim.enemyDamageMul`
  (default 1) применяется через `scaledEnemyDamage` к ближнему удару, рывку волка, волне Ядра,
  вражеским снарядам и dps яда/поджога; урон героя/питомцев не масштабируется. Unit-тест:
  при `enemyDamageMul=2` ратник бьёт 30 вместо 15; normal остаётся 15.
- [x] **Сейв v7 / миграция v6→v7; автосейв.** `run.difficulty` в снимке и валидации
  (`Run.DIFFICULTY_IDS`); миграция v6→v7 добавляет `difficulty:'normal'`; `restore` передаёт
  difficulty в `Run.create`; `run.difficulty` сохраняется новым забегом (UI selection).
  Round-trip, миграция, неизвестное/отсутствующее значение — проверены в `m3.test.js`.
- [x] **Все тесты зелёные, браузерная проверка.** Node **540/540** (m3.test 33);
  `verify-m3.js` **11/11** — клики Лёгкая/Обычная/Сложная на титуле, hard/normal/easy
  параметры, HP ратника 59/45/36, hard на п2 — осколок с packs 5 / HP ×1.495 / урон ×1.35,
  консоль чистая; регрессии: m2-04 19/19, m2-03 14/14, m2-02 26/26, m2-01 11/11,
  m1-02 29/29, m1-03 18/18, movement 25/25, power-bindings 14/14, ability-memory 14/14,
  regen 6/6, pet-pass 5/5.

## Что сделано

- **`prj/js/run.js`** — `DIFFICULTIES`, `DIFFICULTY_IDS`, `normalizeDifficulty`, `difficulty(N,tier)`,
  `levelType`; `run.difficulty` (default normal); `enterPortal` передаёт `enemyDamageMul` и
  `procgenOpts.type`, лог `portalEntered {type, difficulty}`.
- **`prj/js/sim.js`** — `sim.enemyDamageMul`; `scaledEnemyDamage(sim, base)`; применение к
  melee/dash/coreWave/enemy projectile/poison/burn.
- **`prj/js/save.js`** — schema **7**: `run.difficulty` (+валидация), миграция v6→v7,
  snapshot/restore; `SCHEMA=7`.
- **`prj/js/game.js`** — `ui.selectedDifficulty` (normal), `titleDifficultyRect(i)` + отрисовка
  ряда «Сложность: Лёгкая | Обычная | Сложная» (выбранная — рамка `#FFB347`), клик на титуле,
  передача в `Run.create`; `ui.difficulty`; `ui.selectedDifficulty` синхронизируется при
  загрузке/возврате на титул.
- **`prj/js/render.js`** — HUD: «Портал №N · Осколок/Пещера · … · Название сложности».
- **`prj/tests/m3.test.js`** — формулы/пресеты, применение к уровню, реальный удар ×2,
  сейв v7/миграция/валидация (33 проверки); обновлены ожидания schema v7 в существующих
  тестах и браузерных скриптах.
- **`specs`**: (M3 не добавляла новых арт-спеков; осколок использует кристалл-палитру).

## Черновые числа (OQ-3, зафиксированы в decision-log)

| Пресет | Множ. HP | Множ. урона | Стаи |
|---|---|---|---|
| Лёгкая (easy) | ×0.8 | ×0.7 | −1 |
| Обычная (normal) | ×1 | ×1 | 0 |
| Сложная (hard) | ×1.3 | ×1.25 | +1 |

База: packs = 2+N; HP ×(1+0.15·(N−1)); урон ×(1+0.08·(N−1)).

## Дополнительно: «Новая игра» — полный сброс прогресса (репорт владельца, 2026-12-19)

- `game.startRun` больше не передаёт `hero`/`grave`/`selectedAbility` прошлого забега: новый `Run.create({records, classId, difficulty})` → герой **уровня 1, xp 0, gold 0, potions 0, вся экипировка null, grave null, selectedAbility 0**. Класс и сложность — выбор с титула (`ui.selectedClass`/`ui.selectedDifficulty`); рекорды (`records.best`, `records.runs`, номер забега) сохраняются как мета-статистика; «Продолжить забег» восстанавливает сейв без изменений.
- Затронуты все новые забеги: кнопка «Новая игра» на титуле, «Новый забег» после победы, Enter на экране победы. `startRun` сразу пишет чистый автосейв.
- Проверки: новый браузерный `verify-newgame-reset.js` — **8/8** (богатый герой до → класс/сложность выбраны → «Новая игра» → все поля сброшены, рекорд сохранён, hard применён, автосейв чистый, reload→Продолжить); обновлены `verify-m2-02.js` (D3/F1/F2 — сброс ур.1, урон 25) — 26/26, `verify-ability-memory.js` (M12 — слот 0) — 14/14; unit 540/540; остальные регрессии зелёные.
