# 05 — Техническая архитектура (зона DeepSeek)

Обязанности и границы — в `agents/brief-deepseek.md`. Здесь — каркас.

## Модули (логические)

- Генерация уровней (чистые функции от сида; без глобального состояния).
- Сущности и бой (герой, враги, питомцы, снаряды).
- Лут и снаряжение (генерация предметов, редкость, сравнение, экипировка).
- Процедурный поток состояния: хаб ↔ уровень ↔ запечатывание ↔ смерть ↔ победа.
- Сохранение (сериализация в хранилище; версия схемы; миграции).
- Ввод (клавиатура + мышь + сенсор), аудио (синтез, без внешних файлов).
- Рендер (изометрия, сортировка по глубине, освещение, частицы, тряска).

## Требования к коду для агента

- Все правила игры читаются из ТЗ, а не выдумываются в коде.
- Генерация детерминирована сидом; чистые функции тестируемы.
- Никаких внешних платных ассетов; всё процедурно либо из ассетов по спекам.
- Сохранение идемпотентно и устойчиво к недоступности хранилища.
- При изменении правил — синхронно обновлять затронутые разделы `docs` и писать в `decision-log`.

## Сохранение (M1-02 → M1-03, `prj/js/save.js`)

- `Magic.Save` — модуль без DOM: `snapshot(run)` → `validate` / `parse` / `load(storage)` / `write(storage, run)` / `restore(save)` / `attach(run, storage)`. В браузере `storage = localStorage`; в Node-тестах — фейк с `getItem`/`setItem`/`removeItem`.
- Ключ: `magic.save`. Формат: `{ format: 'magic-oskolki-razloma/save', schema: 3, savedAt, hero: { classId, level, hp, maxHp }, run: { seed, state, portal, sealed, visits, time, number, infinite, kills, recordBeaten }, records: { best: { portals, timeSec, kills } | null, runs } }`. Снимок — только сериализуемые данные, без сцен/событий (≈0,25–0,5 КБ).
- `restore(save)` → `Run.create(seed, { hp, records, number })`: продолжение всегда с портала №1 (`portal=1`, `sealed=0`, `visits={}`), сид/время/hp/records/номер/флаг infinite/счёт убийств сохраняются. Исключение — сохранённые терминальные `dead`/`victory`: восстанавливаются как есть (экран гибели/победы не откатывается); `revive()` после `dead` → портал №1.
- Автосохранение: `run.onSave` (хук `attach`) вызывается из `run.js` при запечатывании (вкл. победу) и при гибели; `pagehide` в `game.js` — выход из игры (в режиме игры); кнопка «Сохранить и выйти» в паузе хаба; старт нового забега пишет снимок сразу.
- Устойчивость: `write` идемпотентна (сравнение payload без `savedAt` → `status:'unchanged'`, хранилище не трогается); ошибки `localStorage` не бросают наружу (`load` → `status:'unavailable'`; `write` → `{ok:false}`), игра идёт без сохранения. `load` → `status: 'empty' | 'ok' | 'corrupt' | 'unavailable'`.
- Миграции: `schema 1` — плоский снимок состояния забега M1-01 (`run.version=1`), `schema 2` — конверт M1-02, `schema 3` — текущий (M1-03: номер/счёт забега, рекорды, флаг infinite). Цепочка v1→v2→v3; сырой старый текст сохраняется в `magic.save.backup` перед перезаписью. Повреждённый/чужой/будущей схемы сейв сохраняется в `magic.save.broken` (не теряется) → fallback на новую игру с сообщением.
- UI (`game.js`): экран продолжения при валидном сейве (сводка забега, «Продолжить забег» / «Новая игра»); кнопка «Сохранить и выйти» в паузе хаба (Esc); уведомления «Сохранено» / о повреждённом сейве / недоступном хранилище.

## Победа, рекорды, бесконечный режим (M1-03, `prj/js/run.js`, `prj/js/game.js`)

- **Счёт забега** (в `run`): `time` (секунды, тикает `run.tick`), `kills` (суммируется из `level.stats.kills` при запечатывании, обратном выходе и гибели — один раз за посещение уровня), `sealed`/`portal`, сквозной `number` («забег №K», растёт в `records.runs`), `recordBeaten`.
- **Победа**: 5-й запечатанный портал (при `infinite=false`) → `state='victory'` ровно один раз (`victory`-событие), `run.scene=run.hub` — фон экрана победы. `run.tick` в `victory` — no-op (время/события заморожены). Экран победы (`specs/screen-victory.md`, панель 480×320, анимация 0.5 с затемнение + scale 0.96→1 за 150 мс): заголовок, «Порталов: 5 · забег №K», Время / Убито врагов, строка рекорда (янтарь `#FFE3B3` при побитии — правило 4 палитры), кнопки «Новый забег» (Enter) и «Бесконечный режим». `Magic.Run.victoryStats(run)` — единый источник чисел для рендера/тестов.
- **Рекорд лучшего забега**: `records.best = {portals, timeSec, kills}` обновляется после каждого запечатывания, если кандидат лучше: больше порталов → меньше время → больше убийств. `run.recordBeaten=true` ставится только при побитии; `Run.create(seed, {records})` клонирует рекорды (переживают новый забег и reload), `records.runs` — счётчик начатых забегов (номер «забег №K»).
- **Бесконечный режим**: `run.startInfinite()` (только из `victory`) → `infinite=true`, `portal=sealed+1` (№6), `state='hub'`, тот же забег/рекорды/время. В `infinite` запечатывание не завершает забег — `portal++` без победы. Флаг сохраняется за забегом (в т.ч. после `revive` и `restore`; после restore порталы по GDD начинаются с №1).
- **Сложность по номеру портала** (`Magic.Run.difficulty(N)`): паков = `2+N`, множитель HP врагов = `1+0.15·(N−1)` (растёт и для №6+: 8 паков/×1.75, №7: 9/×1.9). `enterPortal` берёт значения оттуда.
- **Цикл победа→старт**: «Новый забег» (кнопка/Enter) → `startRun()` → новый `Run.create` с прежними `records` (номер+1, события/убийства/счётчики новые); «Бесконечный режим» → `run.startInfinite()` → хаб №6. Глобального накопления нет: состояние только в объекте `run`, `records` клонируются.

## Ввод и движение (M1-04b, восстановлено в M1-03b)

- **Клавиатура:** одно нажатие WASD/стрелки (keydown без `repeat`) = ровно один шаг на клетку; события автоповтора (`repeat:true`) и удержание движение не продолжают; повторное нажатие — следующий шаг. Шаг — 0.5 с (2 тайла/с, `BALANCE.player.speed`), интерполяция в `sim` (`beginStep`/`moveT`).
- **Мышь:** `render.pickTile(x,y)` = `screenToWorld` → `Math.round` (чистый резолв клетки пола). На уровне ЛКМ по смежной клетке с живым врагом/Ядром — разворот к цели и `inputAttack()`. Иначе ЛКМ по клетке — `ProcGen.bfsPath(map, player, tile)` → `mousePath`; `followMousePath()` в цикле ведёт героя по маршруту, на каждом шаге проверяя `tileFree(nxt)`; при помехе, смене сцены или паузе путь сбрасывается. Клик по себе — без действия; клик по непроходимой клетке (стена/факел) — без движения (`bfsPath` → null). Клик по далёкому врагу — идти к нему, упрётся в соседнюю клетку. В хабе и на уровне поведение единообразно.
- **Препятствия:** `ProcGen` строит `map.blocked` из факелов (кроме клеток `entry` и `goal`; при разрыве связности блокировки снимаются с конца списка детерминированно); `isWalkable`/`bfsPath` учитывают `blocked` — герой, враги и маршрут их обходят; декор (кости/грибы) не блокирует; `WALL_EXTRUDE = 48px`.
- **Портал:** `run.atHubPortal` — манхэттен ≤ 1 → подсказка «E — войти» и вход по E с соседней клетки; в `run.tick` в хабе, если игрок стоит на клетке `goal` и `moveT >= 1`, срабатывает `enterPortal()` автоматически. Обратный портал на уровне — точная клетка `entry` + E.
- **Запечатывание:** эффект не блокирует движение героя (`sim.inputMove` разрешён в `playing` и `sealing`, `sim.step` в sealing продолжает `stepPlayer`), но новые атаки запрещены (`inputAttack` — только `playing`), а `run.exitReverse` при `sealing`/`sealed` возвращает `false` (обратный портал закрыт).
- **Цикл:** `requestAnimationFrame(loop)` — в начале тела `loop` (разовое исключение в кадре не убивает игровой цикл). При `startRun`/`continueSaved`/`startInfinite`/«Сохранить и выйти» `mousePath` сбрасывается (защита от «залипшего» маршрута между экранами).
- **Подсказка HUD (6 с):** «WASD/стрелки — шаг на клетку · ЛКМ — идти к клетке / удар по смежному · E — портал · Space — атака · Esc — пауза».


## Лут и экипировка (M2-01, `prj/js/loot.js`)

- **Предмет:** `{slot:'weapon'|'armor'|'amulet', rarity:'common'|'magic'|'rare'|'legendary', name, portal, value}`. Слот задаёт стат: weapon → `damage`, armor → `armor` (плоское снижение урона, мин. 1), amulet → `crit` (%, ×2 урон). Цвета редкости — `P.rarity` (common/magic/rare/legendary).
- **Формулы (черновик, decision-log):** `BASE={weapon:2,armor:2,amulet:1.5}`; `valueFor = round(BASE × mult(rarity) × (1+0.6·(N−1)))` (крит — до десятых); `mult`: common 1.0 / magic 1.5 / rare 2.2 / legendary 3.2. Веса редкостей: common 60−5k, magic 30, rare 8+3k, legendary 2+2k, `k=min(9,N−1)`. `salvageValue = round(salvageBase × (1+0.25·(N−1)))` (2/5/11/25).
- **Добыча:** `Loot.generateBundle(seed, portal)` — `bundleCount = 2+floor((N−1)/2)` предметов; сид = `Run.levelSeed(seed, portal, visit) + ':loot'`; `Math.random` не используется. `Loot.applySealLoot(hero, seed, portal)` вызывается в `finishSeal`: лучший предмет в слоте (isBetter: value, затем редкость) надевается, снятые/лишние → золото; результат в `run.lastLoot`, событие `loot`.
- **Герой:** `run.hero = {classId,level,gold,equipment:{weapon,armor,amulet}}`; `Run.create(seed,{hero})` клонирует; `startRun` передаёт hero прошлого забега (золото/экипировка переносятся); `run.enterPortal`/`buildHub` передают `mods = Loot.equipmentStats(equipment)` в `Sim.createRun`.
- **Бой:** `createRun(seed,{mods})`: `player.damage=BASE+mods.damage`, `player.armor=mods.armor`, `player.crit=mods.crit`; урон в `hitEnemy/hitCore`; броня `actual=max(1,amount−armor)` в `applyDamageToPlayer` (лог `playerHit {dmg:actual, raw}`); крит — `RNG(seed+':crit')` при crit>0, ×2.
- **Сейв v4:** `hero.gold` и `hero.equipment` в снимке; валидация предмета; миграция v3→v4 (gold=0, слоты null, бэкап v3 в `magic.save.backup`); `restore` передаёт hero в `Run.create`.
- **UI:** `render.drawHud` — справа сверху «Золото: N» и 3 слота (имя, +value, цвет редкости); `game.js` — `ui.gold/ui.equipment/ui.lastLootShown`, тост «Добыча: надето N · продано M · +G золота».
