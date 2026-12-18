# Отчёт: M1-03 — Победа, рекорды, бесконечный режим (флаг)

> Обновление 2026-12-18 (перенос M1-04): строка побитого рекорда теперь янтарная `#FFE3B3` (`P.amber.core`) вместо золота `#E8B923` — правило 4 палитры, см. `specs/screen-victory.md` и decision-log.

Исполнитель: DeepSeek (ведущий разработчик)
Дата: 2026-12-18
Ветка: `dev/m1-03` (от `dev/m1-02` = `ce2c6c6`; включает M1-02, локально, не пушилось)
Статус: **все пункты чек-листа приёмки выполнены и проверены** (4/4)

## Что сделано

- **`prj/js/run.js`** — счёт забега и рекорды: `number` (сквозной «забег №K»), `kills`, `infinite`,
  `recordBeaten`; `considerRecord()` после каждого запечатывания; `addLevelKills()` при
  запечатывании / обратном выходе / гибели; победа на 5-м портале (только при `infinite=false`)
  → `state='victory'`, `run.scene=run.hub` (фон экрана победы), `run.tick` в победе — no-op;
  `run.startInfinite()`; `Magic.Run.difficulty(N)`; `Magic.Run.victoryStats(run)`.
- **`prj/js/game.js`** — экран победы по `specs/screen-victory.md` (панель 480×320, анимация
  0.5 с затемнение → scale 0.96→1 за 150 мс, счёт, рекорд янтарём при побитии, кнопки
  «Новый забег» / «Бесконечный режим», hover-рамка), живой хаб на фоне, `startInfinite()`,
  сброс таймера победы, поддержка `infinite` в экране продолжения; HUD-редакция — в `render.js`.
- **`prj/js/save.js`** — схема **v3**: поля `run.number/infinite/kills/recordBeaten`,
  `records={best,runs}`; миграция **v2→v3** (плюс существовавшая v1→v2, теперь цепочка до v3);
  `restore` переносит новые поля.
- **`prj/js/render.js`** — HUD в бесконечном режиме: `запечатано N · бесконечный режим`
  вместо «N/5» при `sealed > 5`.
- **`prj/tests/victory.test.js`** (новый) — 56 проверок; **`prj/tests/save.test.js`** обновлён
  под v3 (76 проверок, включая миграции v1→v3 и v2→v3).
- **`docs/05-architecture.md`** — разделы о сохранении v3 и о победе/рекордах/бесконечном
  режиме; **`docs/decision-log.md`** — 4 записи от 2026-12-18.

## Правила (decision-log 2026-12-18)

- **Счёт забега.** `run.time` (секунды; копится с начала забега, паузы не тикают, после
  Continue продолжается с сохранённого), `run.kills` (сумма `level.stats.kills` по посещённым
  уровням, один раз за посещение), `run.sealed`/`portal`, `run.number` («забег №K»),
  `run.recordBeaten`. «Убито врагов» и «Время» на экране победы = `run.kills`/`run.time`
  (через `Magic.Run.victoryStats(run)`).
- **Рекорд лучшего забега** `records.best = { portals, timeSec, kills }` (timeSec = `run.time`
  с округлением до 0.01 с): обновляется после каждого запечатывания, если кандидат лучше:
  больше порталов → меньше время (при равенстве порталов) → больше убийств (при равенстве
  времени). `run.recordBeaten=true` только если рекорд побит этим забегом; на экране победы
  тогда янтарная строка `#FFE3B3`, иначе строка рекорда приглушённая. Рекорды клонируются
  `Run.create(..., {records})` — переживают reload и новый забег. `records.runs` — счётчик
  начатых забегов (= номер последнего: №1, №2, …).
- **Бесконечный режим:** `run.startInfinite()` доступен только из `victory` (кнопка «Бесконечный
  режим»): `infinite=true`, `portal=sealed+1` (№6), `state='hub'`, тот же забег (номер, время,
  рекорды, убийства). В `infinite` запечатывание не даёт победу — `portal++` без конца.
  Сложность — черновая формула по номеру портала (OQ-3): **паков = 2+N, HP врагов ×(1+0.15·(N−1))**
  → №6: 8 паков / ×1.75 (ратник 79 HP, страж 280), №7: 9 / ×1.9 (ратник 86 HP). Вынесена в
  `Magic.Run.difficulty(N)`; `enterPortal` берёт её оттуда. Флаг сохраняется за забегом
  (в т.ч. `revive` и `restore`; `restore` по GDD начинает порталы с №1).
- **Схема сохранения v3:** `run.{number,infinite,kills,recordBeaten}`, `records.{best,runs}`.
  Миграция v2→v3: старые данные сохраняются, новые поля по умолчанию (`number=1, infinite=false,
  kills=0, recordBeaten=false, runs=1`), `records.best` без `kills` получает `kills=0`; сырой
  старый сейв — в `magic.save.backup`. Ключ и остальные правила M1-02 без изменений.

## Экран победы (specs/screen-victory.md)

Панель **480×320** по центру, `#14110D` 95% / рамка `#3A3226`, скругление 6 px; заголовок
«Разлом запечатан» (PT Serif 32px `#D8CFBE`) + акцентная линия `#D24BE0`; подзаголовок
«Порталов: 5 · забег №K»; две колонки: ВРЕМЯ (`mm:ss`) и УБИТО ВРАГОВ; строка рекорда
(«★ Рекорд побит: …» — `#FFE3B3` (янтарь; до переноса M1-04 было золото `#E8B923`); иначе «Рекорд: …» — `#8A8272`); кнопки «Новый забег»
(клик / **Enter**) и «Бесконечный режим» (клик) — фон `#171310`, рамка `#3A3226`, hover
`#FFB347`; фон — затемнение 60% живой сцены хаба (`run.scene = hub`, `hub.step(dt)` в цикле,
HUD/портал №5 видны), появление: 0.5 с затемнение → панель масштаб 0.96→1 за 150 мс.

## Инструкция по запуску и проверке

`prj/index.html` в браузере (или статический сервер из `prj/`), опционально `?seed=…`.
Автотесты (Node):

```
node prj/tests/procgen.test.js   # 17
node prj/tests/sim.test.js       # 13
node prj/tests/run.test.js       # 22
node prj/tests/save.test.js      # 76 (v3-схема, v1→v3, v2→v3, round-trip, corrupt, идемпотентность)
node prj/tests/victory.test.js   # 56 (победа, счёт, рекорды, бесконечный режим, ×10-цикл, сохранение v3)
```

Итог финального прогона: **184/184 PASS**. Браузер (Playwright/Chromium, headless:
`--file`-подобный локальный HTTP-сервер, viewport 1280×720, `?seed=m1-03-browser`, скрипт
`.playwright-mcp/verify-m1-03.js`, локальный, не в git): **18/18 PASS**, консоль —
**0 error / 0 warning / 0 pageerror**. Для регрессии после изменений v3 прогнан и браузерный
сценарий M1-02: **28/28 PASS** (обновлены ожидания с учётом рекордов и схемы v3).

## Результаты чек-листа приёмки

- [x] **Победа достигается тестовым путём (5 порталов) ровно один раз за забег, экран
  показывает корректный счёт.**
  Node (`victory.test.js` §1): запечатано 1→5 боевым путём (вход в портал, убийство Ядра
  дуговыми атаками, запечатывание), `state=victory, sealed=5`; событие `victory` ровно одно
  (`portalSealed` — 5); после победы 100 тиков `run.tick` не меняют время/журнал и не
  добавляют второго victory; `enterPortal()===false`. `Run.victoryStats(run)` = `{portals:5,
  timeSec:run.time, kills:run.kills, runNumber:1, recordBeaten:true, record≈{portals:5,
  timeSec:round2(time), kills}}`; `run.scene===run.hub` — фон победы. §5: в 10 циклах
  ровно по одному victory-событию.
  Браузер: 5× `sealOne()` → `state=victory, sealed=5, number=1`; `ui.overlay='victory'`,
  `victoryShownAt` взведён, `sceneIsHub=true`; `victoryStats` = `{portals:5, kills:0,
  timeSec:11.44, runNumber:1, recordBeaten:true}` — скриншот `m1-03-victory.png` (панель:
  «Разлом запечатан», «Порталов: 5 · забег №1», ВРЕМЯ 0:11, УБИТО ВРАГОВ 0, «★ Рекорд побит:
  5 порт. · 0:11», кнопки); `m1-03-victory-hover.png` — hover-рамка `#FFB347` на «Бесконечный
  режим». Счёт «убито» отдельно проверен в §2: убийства уровня прибавляются при обратном
  выходе (7), гибели (+4=11), запечатывании (+3) ровно один раз; в хабе счёт не растёт.
  После reload рекорд и победа на месте: `m1-03-title-victory.png` («Время: 0:11 · запечатано
  5/5», «Разлом запечатан · забег завершён», «Лучший забег: 5 порт. за 0:11»), Continue →
  снова экран победы (`recordBeaten=true`).
- [x] **Рекорд лучшего забега переживает перезагрузку и новый забег; побитый рекорд
  обновляется.**
  Node (§3): r1 — победа, `best={portals:5,timeSec:T1,kills}`; `Run.create('records-b',
  {records:r1.records})` → `number=2, records.runs=2, best` тот же (r1.records не мутирован);
  r2 на порталах 1–4 рекорд не бьёт (best остаётся прежним), медленная победа (`time=T1+100`)
  → `recordBeaten=false`, рекорд прежний; r3 (`number=3`) с быстрой победой → `recordBeaten=true`,
  `best={portals:5, timeSec:round2(r3.time), kills:r3.kills}`, `timeSec < T1`;
  `victoryStats(r3).recordBeaten=true`. §6: `Save.write` после победы → `Save.load` v3 содержит
  `records.best`/`recordBeaten`/`number`, `Save.restore` → `state=victory, recordBeaten=true,
  records.best` тот же; новый забег из восстановленных records → `number=2` и рекорд 5 порт.;
  после бесконечного забега (№6) рекорд обновлён на `portals:6` и переживает reload
  (`m1-03-infinite-hub7.png` → title → Continue: рекорд 6, `infinite=true`).
  Браузер: после reload титул показывает «Лучший забег: 5 порт. за 0:11»; второй забег
  (`number=2`) с победой за 5 порталов при рекорде 6 порт. → `recordBeaten=false`, строка
  «Рекорд: 6 порт. · 0:14» без янтарной подсветки — `m1-03-victory-record-kept.png`; «Новый забег» →
  забег №3, `records.runs=3`, рекорд 6 сохранён, события нового забега пусты.
- [x] **Бесконечный режим: портал №6+ генерируется, множитель сложности применён (тест по
  формуле).**
  Node (§4): после обычной победы `startInfinite() → true`: `state=hub, portal=6, sealed=5,
  infinite=true`; `infiniteStarted`=1, victory остаётся 1. `Run.difficulty(6) = {enemyPacks:8,
  enemyHpMul:1.75}`; вход в №6 боевой: `map.params.enemyPacks===8`, `enemyHpMul===1.75`,
  ратник `79 HP` (`round(45·1.75)`), страж `280 HP` (`round(160·1.75)`), сид `seed:p6:v0`.
  После запечатывания №6 — `hub, portal=7, sealed=6, state≠victory`, victory-событие всё ещё 1;
  рекорд 6 порт. №7: `difficulty(7)={9, 1.9}`, вход → 9 паков, ×1.9, ратник 86 HP; после №7 —
  №8/`sealed=7`; далее №8→№11, `sealed=10`, `state=hub`, победа не повторяется. `startInfinite`
  вне victory → false.
  Браузер: клик «Бесконечный режим» (753,478) → `hub, portal=6, sealed=5, infinite=true` —
  `m1-03-infinite-hub6.png` (HUD «Междумирье · запечатано 5/5», «Портал №6»); вход →
  `packs=8, mul=1.75, enemies[0].hp=79` (`m1-03-portal6.png`); запечатывание №6 → `portal=7,
  sealed=6`, HUD «запечатано 6 · бесконечный режим» (`m1-03-infinite-hub7.png`), рекорд 6;
  reload → титул знает `infinite`, Continue → `hub, portal=1, sealed=0, infinite=true, best=6`.
- [x] **Возврат из победы в хаб/меню без утечек (цикл старт-победа-старт ×10, сущности/события
  не накапливаются).**
  Node (§5): 10 циклов `Run.create('cycle-seed', {records})` → победа (5 порталов) → на чётных
  циклах `startInfinite()` (→ hub, портал №6), затем следующий забег с прежними records:
  номера забегов 1..10, `records.runs=10`, в каждом забеге ровно 1 victory и 5 portalSealed,
  длина журнала событий одинакова во всех циклах (16), врагов хаба 0, стартовые поля
  (portal=1, sealed=0, kills=0, events=0) чисты, первый `run.records` не мутирован
  последующими (runs=1), `records.best` — один объект. Браузер: цикл победа→reload→Continue→
  «Бесконечный режим»→…→«Новый забег»→№3: после возврата в хаб `state=hub, portal=1, sealed=0,
  events=0, victoryEvents=0, scene=hub`, номер 3, `records.runs=3`, рекорд сохранён
  (`m1-03-newrun3-hub.png`); консоль чистая.

## Дополнительно проверено

- **Миграции** (`save.test.js` §9, §9b): v1→v3 (seed/portal/sealed/visits/time/playerHp→hero.hp,
  кламп hp, `records={best:null,runs:1}`, `number=1, infinite=false, kills=0,
  recordBeaten=false`; backup сырого v1; повторная загрузка без миграции; restore → портал №1,
  hp=70); v2→v3 (все данные M1-02 перенесены, `records.best` сохранён, `kills` отсутствовавший
  → 0, `runs=1`, backup сырого v2, основной ключ schema 3, restore → портал №1 hp=70,
  рекорд перенесён). v1 с невалидными полями → corrupt/invalid.
- **Схема v3 round-trip/идемпотентность/повреждённые сейвы** — прежние 76 проверок
  `save.test.js` (обновлены ожидания схемы) проходят; автосейвы (запечатывание/смерть),
  `pagehide`, `/unavailable`, `/broken`, `/newer` — без изменений.
- **HUD бесконечного режима** — `render.js`: при `sealed>5` строка «запечатано N ·
  бесконечный режим» (скриншот `m1-03-infinite-hub7.png`).

## Ограничения и передаваемое дальше

- «Лучший забег» — максимум запечатанных порталов; в него попадает и частичный/бесконечный
  результат (например 6 порт. из бесконечного режима), поэтому обычная победа за 5 порталов
  после него рекорд не бьёт (видно на `m1-03-victory-record-kept.png`).
- Рекорд времени учитывает только активное время забега (`run.tick`), пауза и экран
  продолжения не тикают; время забега сохраняется/восстанавливается (M1-02).
- Флаг `infinite` — свойство забега: сохраняется после `revive`/`restore`; после `restore` из
  сейва порталы по GDD начинаются с №1 (в бесконечном режиме это значит, что победа больше
  не наступает).
- Отдельной кнопки «в меню» на экране победы нет — по спеке только «Новый забег» (Enter) и
  «Бесконечный режим»; новая игра/пауза/меню доступны как раньше.
- Арт — процедурные плейсхолдеры в палитре `docs/art/palette.md`; экран победы — по
  `specs/screen-victory.md` (M1-04). Ветка `dev/m1-04b` (render/input UX) влита в `dev/m1-03`
  отдельным merge-коммитом M1-03b — см. `tasks/reports/M1-03b-movement-audit.md`.

## Доказательства

- Скриншоты (1280×720, `tasks/reports/assets/`): `m1-03-victory.png` (экран победы, янтарный
  рекорд), `m1-03-victory-hover.png` (hover-рамка), `m1-03-title-victory.png` (титул после
  reload), `m1-03-infinite-hub6.png` (хаб, портал №6), `m1-03-portal6.png` (уровень №6),
  `m1-03-infinite-hub7.png` (HUD бесконечного режима, портал №7, 6 запечатанных),
  `m1-03-victory-record-kept.png` (рекорд 6 не побит), `m1-03-newrun3-hub.png` (забег №3).
- Логи: `node prj/tests/*.test.js` → **184 PASS / 0 FAIL**; браузерный прогон M1-03 →
  **18 PASS / 0 FAIL** (`ALL M1-03 BROWSER CHECKS PASSED`, console messages = 0); регрессия
  браузерного сценария M1-02 → **28 PASS / 0 FAIL**.
- Записи `docs/decision-log.md` от 2026-12-18: схема v3 и миграция v2→v3; рекорд/счёт забега;
  бесконечный режим и формула сложности; экран победы.
