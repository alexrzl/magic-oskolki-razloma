/* MAGIC M0 — изометрический рендер на Canvas 2D.
   Слои (docs/art/layout-m0.md): фон -> пол -> наземные эффекты -> декор/сущности по глубине
   -> свечение (additive) -> затемнение с дырами света -> виньетка -> UI.
   Графика — процедурные плейсхолдеры в точных цветах docs/art/palette.md и спеков. */
(function (global) {
  var Magic = global.Magic = global.Magic || {};
  var P = Magic.Palette;

  var TW = 64, TH = 32;          // ромб тайла
  var WALL_EXTRUDE = 48;         // фиксированная высота стены (specs/tile-wall-cave.md, v2 — см. decision-log)
  var HERO_LIGHT = 128;          // ~2 тайла
  var TORCH_LIGHT = 192;         // ~3 тайла (specs/prop-torch.md)

  function project(x, y) { return { sx: (x - y) * (TW / 2), sy: (x + y) * (TH / 2) }; }
  function unproject(sx, sy) {
    return { x: (sx / (TW / 2) + sy / (TH / 2)) / 2, y: (sy / (TH / 2) - sx / (TW / 2)) / 2 };
  }

  function diamond(ctx, cx, cy, w, h) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - h / 2);
    ctx.lineTo(cx + w / 2, cy);
    ctx.lineTo(cx, cy + h / 2);
    ctx.lineTo(cx - w / 2, cy);
    ctx.closePath();
  }

  function create(canvas) {
    var ctx = canvas.getContext('2d');
    var lightCanvas = document.createElement('canvas');
    var lightCtx = lightCanvas.getContext('2d');
    var floorCanvas = null, floorCtx = null, floorSim = null;

    var cam = { x: 0, y: 0, zoom: 1 };
    var W = 0, H = 0, DPR = 1;
    var floorOffset = { x: 0, y: 0 };

    function resize() {
      DPR = Math.min(2, global.devicePixelRatio || 1);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = Math.round(W * DPR);
      canvas.height = Math.round(H * DPR);
      lightCanvas.width = canvas.width; lightCanvas.height = canvas.height;
    }

    // ---- слой 2: пол (кэш на забег; вариации детерминированы координатами+сидом) ----
    function bakeFloor(sim) {
      if (floorSim === sim && floorCanvas) return;
      var m = sim.map;
      var wpx = (m.w + m.h) * (TW / 2) + TW;
      var hpx = (m.w + m.h) * (TH / 2) + TH * 3;
      floorCanvas = floorCanvas || document.createElement('canvas');
      floorCanvas.width = wpx; floorCanvas.height = hpx;
      floorCtx = floorCanvas.getContext('2d');
      var fox = m.h * (TW / 2) + TW / 2, foy = TH / 2;
      floorCtx.setTransform(1, 0, 0, 1, fox, foy);
      floorOffset = { x: fox, y: foy };
      var cols = [P.umbra.floorBase, P.umbra.floorLight, P.umbra.floorDark];
      for (var y = 0; y < m.h; y++) {
        for (var x = 0; x < m.w; x++) {
          if (m.tiles[y * m.w + x] !== Magic.ProcGen.FLOOR) continue;
          var pr = project(x, y);
          var v = Magic.RNG.hash2(x, y, m.seedU32 ^ 0x1f10) % 3;
          floorCtx.fillStyle = cols[v];
          diamond(floorCtx, pr.sx, pr.sy, TW, TH);
          floorCtx.fill();
          // трещины/прожилки — детерминированно, поверх части тайлов
          var cr = Magic.RNG.hash2(x, y, m.seedU32 ^ 0x0c4c);
          if (cr % 7 === 0) {
            floorCtx.strokeStyle = P.umbra.floorCrack;
            floorCtx.lineWidth = 1;
            floorCtx.beginPath();
            var a = (cr % 4) - 2;
            floorCtx.moveTo(pr.sx - TW / 4, pr.sy + a);
            floorCtx.lineTo(pr.sx + TW / 6, pr.sy - a * 2);
            floorCtx.lineTo(pr.sx + TW / 4, pr.sy + a);
            floorCtx.stroke();
          }
        }
      }
      floorSim = sim;
    }

    // ---- слой 3: наземные маски телеграфов (specs/fx-attack-telegraph.md) ----
    function drawTelegraphs(sim, t) {
      // волна Ядра: расширяющееся кольцо-предупреждение (docs/03-procgen.md)
      var c = sim.core;
      if (c && c.telegraph && (c.state === 'windup' || c.state === 'wave')) {
        var cpr = project(c.x, c.y);
        var prog = Math.min(1, c.telegraph.t / c.telegraph.dur);
        ctx.save();
        ctx.translate(cpr.sx, cpr.sy);
        // кольцо растёт до реального радиуса волны (telegraph.radius в тайлах)
        var rr = (TW / 2) * c.telegraph.radius * (0.25 + 0.75 * prog);
        ctx.globalAlpha = 0.20 + 0.45 * prog;
        ctx.strokeStyle = P.blood.bright;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(0, 0, rr, rr * 0.5, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 0.12 + 0.18 * prog;
        ctx.fillStyle = P.blood.base;
        ctx.beginPath(); ctx.ellipse(0, 0, rr, rr * 0.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = P.portal.bright;
        ctx.beginPath(); ctx.ellipse(0, 0, rr * 0.6, rr * 0.3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        ctx.globalAlpha = 1;
      }
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (!e.telegraph || e.state === 'dead') continue;
        var tg = e.telegraph;
        var pr = project(tg.x, tg.y);
        var phase = Math.min(3, Math.floor((tg.t / tg.dur) * 4));
        var bright = [0.25, 0.6, 0.85, 1][phase];
        var strikeFlash = tg.t >= tg.dur;
        ctx.save();
        ctx.translate(pr.sx, pr.sy);
        // заполнение #C41E24 25% + внутренний блик #FFE3B3 10%
        diamond(ctx, 0, 0, TW - 4, TH - 2);
        ctx.globalAlpha = 0.25 * (strikeFlash ? 1 : (0.4 + 0.6 * bright));
        ctx.fillStyle = P.blood.base;
        ctx.fill();
        ctx.globalAlpha = 0.10 * bright;
        ctx.fillStyle = P.amber.core;
        ctx.fill();
        // контур #FF4A4A 2px, яркость по пульсу
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2;
        ctx.strokeStyle = P.blood.bright;
        ctx.globalAlpha = bright;
        diamond(ctx, 0, 0, TW - 4, TH - 2);
        ctx.stroke();
        if (strikeFlash) { ctx.globalAlpha = 0.9; ctx.fillStyle = P.blood.bright; diamond(ctx, 0, 0, TW - 4, TH - 2); ctx.globalAlpha = 0.35; ctx.fill(); }
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    // ---- слой 4: стены / декор / сущности, сортировка y+x ----
    function drawBlocks(sim, ui) {
      var m = sim.map;
      var items = [];
      for (var y = 0; y < m.h; y++) {
        for (var x = 0; x < m.w; x++) {
          if (m.tiles[y * m.w + x] !== Magic.ProcGen.WALL) continue;
          // рисуем только стены у пола (сплошная толща скалы за кадром не видна)
          var near = false;
          for (var d = 0; d < 4 && !near; d++) {
            var nx2 = x + Magic.ProcGen.DIRS4[d][0], ny2 = y + Magic.ProcGen.DIRS4[d][1];
            if (nx2 >= 0 && ny2 >= 0 && nx2 < m.w && ny2 < m.h && m.tiles[ny2 * m.w + nx2] === Magic.ProcGen.FLOOR) near = true;
          }
          if (!near) continue;
          var pr = project(x, y);
          // вьюпорт-коллинг в экранных координатах относительно камеры (мировые sx/sy
          // без cam.x сравнивались с размером окна — стены с x-y<-2 вырезались всегда,
          // из-за чего колонны/край массивов проваливались в чёрные ромбы-«дыры»)
          var vwx = worldView.w / 2, vwy = worldView.h / 2;
          if (pr.sx < cam.x - vwx - TW || pr.sx > cam.x + vwx + TW ||
              pr.sy < cam.y - vwy - TH * 2 - WALL_EXTRUDE || pr.sy > cam.y + vwy + TH * 2) continue;
          items.push({ depth: x + y, kind: 'wall', x: x, y: y, pr: pr });
        }
      }
      // декор
      for (var i = 0; i < m.decor.length; i++) {
        var d = m.decor[i];
        items.push({ depth: d.x + d.y + 0.2, kind: 'decor', obj: d, pr: project(d.x, d.y) });
      }
      // факелы
      for (var i = 0; i < m.torches.length; i++) {
        var tc = m.torches[i];
        items.push({ depth: tc.x + tc.y + 0.3, kind: 'torch', obj: tc, pr: project(tc.x, tc.y) });
      }
      // цель: Ядро разлома на уровне / портал №N в Междумирье
      if (sim.core) items.push({ depth: sim.core.x + sim.core.y + 0.4, kind: 'core', pr: project(sim.core.x, sim.core.y) });
      else items.push({ depth: m.goal.x + m.goal.y + 0.4, kind: 'goal', pr: project(m.goal.x, m.goal.y) });
      // вход (обратный портал) — только на уровне
      if (!sim.hub) items.push({ depth: m.entry.x + m.entry.y + 0.4, kind: 'entry', pr: project(m.entry.x, m.entry.y) });
      // враги
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (e.state === 'dead') continue;
        var ep = Magic.Sim.lerpPos(e);
        items.push({ depth: ep.x + ep.y + 0.5, kind: 'enemy', obj: e, pr: project(ep.x, ep.y) });
      }
      var p = sim.player;
      if (p.state !== 'dead') {
        var pp = Magic.Sim.lerpPos(p);
        items.push({ depth: pp.x + pp.y + 0.5, kind: 'hero', obj: p, pr: project(pp.x, pp.y) });
      }
      items.sort(function (a, b) { return a.depth - b.depth || a.pr.sx - b.pr.sx; });
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.kind === 'wall') drawWall(it.x, it.y, it.pr);
        else if (it.kind === 'decor') drawDecor(it.obj, it.pr);
        else if (it.kind === 'torch') drawTorch(it.pr, sim.time, it.obj.x * 7 + it.obj.y * 13);
        else if (it.kind === 'core') drawCore(it.pr, sim, sim.time);
        else if (it.kind === 'goal') drawGoal(it.pr, sim.time, ui && ui.portal ? ui.portal : 0);
        else if (it.kind === 'entry') drawEntry(it.pr, sim.time);
        else if (it.kind === 'enemy' && it.obj.kind === 'guardian') drawGuardian(it.obj, it.pr, sim.time);
        else if (it.kind === 'enemy') drawRatnik(it.obj, it.pr, sim.time);
        else if (it.kind === 'hero') drawHero(it.obj, it.pr, sim.time);
      }
    }

    var worldView = { w: 0, h: 0 };

    function drawWall(x, y, pr) {
      var m = worldView.sim.map;
      var h = WALL_EXTRUDE;
      // боковые грани (видимые: юго-запад и юго-восток)
      ctx.fillStyle = P.umbra.wallSide;
      ctx.beginPath();
      ctx.moveTo(pr.sx - TW / 2, pr.sy);
      ctx.lineTo(pr.sx, pr.sy + TH / 2);
      ctx.lineTo(pr.sx, pr.sy + TH / 2 + h);
      ctx.lineTo(pr.sx - TW / 2, pr.sy + h);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(pr.sx + TW / 2, pr.sy);
      ctx.lineTo(pr.sx, pr.sy + TH / 2);
      ctx.lineTo(pr.sx, pr.sy + TH / 2 + h);
      ctx.lineTo(pr.sx + TW / 2, pr.sy + h);
      ctx.closePath(); ctx.fill();
      // верхняя грань
      var v = Magic.RNG.hash2(x, y, m.seedU32 ^ 0x4a11);
      ctx.fillStyle = P.umbra.wallTop;
      diamond(ctx, pr.sx, pr.sy, TW, TH);
      ctx.fill();
      // вариант текстуры верха: трещины
      if (v % 3 === 0) {
        ctx.strokeStyle = P.umbra.floorCrack; ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pr.sx - 14, pr.sy + (v % 5) - 2);
        ctx.lineTo(pr.sx + 4, pr.sy - 6);
        ctx.lineTo(pr.sx + 16, pr.sy + 3);
        ctx.stroke();
      }
      // ребро/подсветка верхних граней
      ctx.strokeStyle = P.umbra.wallEdge; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pr.sx - TW / 2, pr.sy);
      ctx.lineTo(pr.sx, pr.sy + TH / 2);
      ctx.lineTo(pr.sx + TW / 2, pr.sy);
      ctx.stroke();
    }

    function drawDecor(d, pr) {
      if (d.type === 'bones') {
        ctx.strokeStyle = P.ratnik.bone; ctx.globalAlpha = 0.75; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pr.sx - 8, pr.sy + 2); ctx.lineTo(pr.sx + 6, pr.sy - 3);
        ctx.moveTo(pr.sx - 4, pr.sy + 5); ctx.lineTo(pr.sx + 8, pr.sy + 4);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        // грибы — нейтральная костяная гамма (decision-log 2026-12-13, вариант 1):
        // кислотно-зелёный в темноте читался как кристалл/лут; зелёный освобождён
        // под яд/природу, циан — под осколки
        ctx.fillStyle = P.ui.textDim;
        ctx.fillRect(pr.sx - 1, pr.sy - 4, 2, 4);
        ctx.fillStyle = P.ratnik.bone;
        diamond(ctx, pr.sx, pr.sy - 5, 8, 5); ctx.fill();
        ctx.fillStyle = P.rarity.common;
        diamond(ctx, pr.sx - 2, pr.sy - 6, 3, 2); ctx.fill();
      }
    }

    function drawTorch(pr, t, phaseSeed) {
      // древко/кронштейн; основание на 24px выше уровня пола (specs/prop-torch.md)
      var bx = pr.sx, by = pr.sy - 24;
      ctx.fillStyle = P.torch.rust;
      ctx.fillRect(bx - 2, by - 2, 4, 18);
      ctx.fillStyle = P.torch.bracket;
      ctx.fillRect(bx - 4, by + 12, 8, 4);
      // пламя 6-кадровый цикл, фаза от позиции (рассинхрон)
      var f = Math.floor((t * 8 + phaseSeed) % 6);
      var sway = [0, 1, 2, 1, -1, -2][f];
      var fh = [10, 12, 13, 12, 11, 10][f];
      ctx.fillStyle = P.torch.ember;
      diamond(ctx, bx, by + 1, 10, 5); ctx.fill();
      ctx.fillStyle = P.torch.mid;
      flame(bx + sway * 0.5, by, 8, fh + 3);
      ctx.fillStyle = P.torch.flame;
      flame(bx + sway, by - 2, 5.5, fh);
      ctx.fillStyle = P.torch.core;
      flame(bx + sway, by - 1, 2.5, fh * 0.45);
    }
    function flame(cx, cy, w, h) {
      ctx.beginPath();
      ctx.moveTo(cx - w / 2, cy);
      ctx.quadraticCurveTo(cx - w / 2, cy - h * 0.6, cx, cy - h);
      ctx.quadraticCurveTo(cx + w / 2, cy - h * 0.6, cx + w / 2, cy);
      ctx.closePath(); ctx.fill();
    }

    function drawGoal(pr, t, portalNum) {
      // Междумирье: портал №N (семейство «портал»); на уровне — маркер цели вне core-ветки
      var pulse = 1 + 0.06 * Math.sin(t * 3.2);
      ctx.save();
      ctx.translate(pr.sx, pr.sy - (portalNum ? 30 : 26));
      ctx.scale(pulse, pulse);
      ctx.fillStyle = P.portal.deep;
      diamond(ctx, 0, 26, portalNum ? 52 : 40, portalNum ? 22 : 16); ctx.fill(); // основание-ореол
      ctx.fillStyle = P.portal.base;
      poly([[0, -26], [12, -4], [4, 20], [-10, 14], [-14, -8]]);
      ctx.fill();
      ctx.fillStyle = P.portal.bright;
      poly([[0, -22], [8, -4], [2, 14], [-7, 9], [-9, -7]]);
      ctx.fill();
      ctx.restore();
      if (portalNum) {
        ctx.fillStyle = P.ui.text;
        ctx.font = '16px "PT Serif","Times New Roman",serif';
        ctx.textAlign = 'center';
        ctx.fillText('Портал №' + portalNum, pr.sx, pr.sy + 34);
      }
      ctx.globalAlpha = 1;
    }

    function drawCore(pr, sim, t) {
      // Ядро разлома: осколок семейства «портал», полоса HP, гибель при запечатывании
      var c = sim.core, B = Magic.Sim.BALANCE.core;
      var dying = (c.state === 'dying' || c.state === 'dead');
      var pulse = dying ? 1 : 1 + 0.08 * Math.sin(t * 4.1);
      var alpha = c.state === 'dead' ? 0 : (dying ? Math.max(0, 1 - c.stateT / B.death) : 1);
      if (alpha <= 0) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pr.sx, pr.sy - 30);
      ctx.scale(pulse, pulse);
      if (dying) ctx.scale(1 + c.stateT * 0.5, 1 + c.stateT * 0.5);
      ctx.fillStyle = P.portal.deep;
      diamond(ctx, 0, 26, 44, 18); ctx.fill();
      ctx.fillStyle = P.portal.base;
      poly([[0, -30], [14, -6], [6, 22], [-12, 16], [-16, -10]]);
      ctx.fill();
      ctx.fillStyle = P.portal.bright;
      poly([[0, -25], [9, -5], [3, 16], [-8, 11], [-11, -8]]);
      ctx.fill();
      if (c.hurtFlash > 0) {
        ctx.globalAlpha = alpha * Math.min(1, c.hurtFlash * 5);
        ctx.fillStyle = P.ui.text;
        poly([[0, -30], [14, -6], [6, 22], [-12, 16], [-16, -10]]);
        ctx.fill();
        ctx.globalAlpha = alpha;
      }
      ctx.restore();
      if (!dying && c.hp < B.hp) {
        var bw = 40, frac = Math.max(0, c.hp / B.hp);
        ctx.fillStyle = P.ui.panel;
        ctx.fillRect(pr.sx - bw / 2, pr.sy - 66, bw, 4);
        ctx.fillStyle = P.portal.bright;
        ctx.fillRect(pr.sx - bw / 2, pr.sy - 66, bw * frac, 4);
        ctx.strokeStyle = P.ui.frame; ctx.lineWidth = 1;
        ctx.strokeRect(pr.sx - bw / 2, pr.sy - 66, bw, 4);
      }
      ctx.globalAlpha = 1;
    }

    // ---- Каменный страж: плейсхолдер — камень/умбра с янтарной подсветкой ----
    function drawGuardian(e, pr, t) {
      var S = P.umbra, A = P.amber;
      ctx.save();
      ctx.translate(pr.sx, pr.sy);
      if (e.state === 'dying') {
        var k = Math.min(1, e.dyingT / 0.6);
        ctx.globalAlpha = Math.max(0, 1 - Math.max(0, e.dyingT - 0.6) / 0.4);
        ctx.rotate(k * 0.9);
        ctx.translate(0, k * 10);
      }
      var flip = (e.dir[0] === -1) ? -1 : 1;
      ctx.scale(flip, 1);
      var bob = (e.state === 'pursue') ? Math.abs(Math.sin(t * 8 + e.id)) * -2 : Math.sin(t * 2 + e.id) * 1;
      shadowOval(0, 0, 20, 9);
      // ноги-колонны
      ctx.fillStyle = S.wallSide;
      ctx.fillRect(-11, -20, 8, 20);
      ctx.fillRect(3, -20, 8, 20);
      // каменный корпус (монолит)
      ctx.fillStyle = S.wallTop;
      poly([[-14, -52], [14, -52], [17, -20], [-17, -20]]);
      ctx.fill();
      ctx.fillStyle = S.wallSide;
      poly([[6, -52], [14, -52], [17, -20], [6, -20]]);
      ctx.fill();
      // трещины-прожилки
      ctx.strokeStyle = S.floorCrack; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-8, -46); ctx.lineTo(-2, -34); ctx.lineTo(-7, -24);
      ctx.moveTo(6, -44); ctx.lineTo(10, -30);
      ctx.stroke();
      // голова-валун
      ctx.fillStyle = S.wallTop;
      circle(0, -58 + bob, 9);
      ctx.fillStyle = S.wallEdge;
      ctx.beginPath(); ctx.arc(0, -60 + bob, 9, Math.PI * 1.15, Math.PI * 1.85); ctx.fill();
      // янтарные глаза (подсветка — specs: янтарная подсветка у свечения)
      var eyeBoost = (e.state === 'windup' || e.state === 'strike') ? 1 : 0.7;
      ctx.globalAlpha = eyeBoost;
      ctx.fillStyle = A.core;
      ctx.fillRect(-5, -59 + bob, 3, 2.5);
      ctx.fillRect(3, -59 + bob, 3, 2.5);
      ctx.globalAlpha = 1;
      // кулаки
      ctx.fillStyle = S.wallSide;
      ctx.fillRect(-22, -38, 9, 14);
      ctx.fillRect(14, -38, 9, 14);
      ctx.strokeStyle = S.wallEdge; ctx.lineWidth = 1;
      ctx.strokeRect(-22, -38, 9, 14);
      ctx.strokeRect(14, -38, 9, 14);
      if (e.hurtFlash > 0) {
        ctx.globalAlpha = Math.min(1, e.hurtFlash * 5);
        ctx.fillStyle = P.ui.text;
        poly([[-14, -64], [14, -64], [17, -20], [-17, -20]]);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    function drawEntry(pr, t) {
      // обратный портал у входа
      var pulse = 0.8 + 0.2 * Math.sin(t * 2.1);
      ctx.save();
      ctx.translate(pr.sx, pr.sy - 14);
      ctx.strokeStyle = P.portal.base; ctx.lineWidth = 3;
      ctx.globalAlpha = 0.9;
      ellipsePath(0, 0, 16, 26 * pulse); ctx.stroke();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = P.portal.deep;
      ellipsePath(0, 0, 13, 22 * pulse); ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = P.portal.bright; ctx.lineWidth = 1.5;
      ellipsePath(0, 0, 15, 24 * pulse); ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    function poly(pts) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
    }
    function ellipsePath(cx, cy, rx, ry) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }

    // ---- герой: процедурный плейсхолдер по specs/hero-warrior.md ----
    function drawHero(p, pr, t) {
      var H = P.hero;
      ctx.save();
      ctx.translate(pr.sx, pr.sy);
      var flip = (p.dir[0] === -1 || p.dir[1] === 1) ? -1 : 1;
      var back = p.dir[1] === -1;
      var anim = Math.floor(t * 8) % 4;
      var bob = 0, legA = 0;
      if (p.state === 'walk') { bob = Math.abs(Math.sin(t * 10)) * -2; legA = Math.sin(t * 12) * 4; }
      else if (p.state === 'idle') { bob = Math.sin(t * 2.5) * 0.8; }

      if (p.state === 'dying' || p.state === 'dead') {
        // 6 кадров падения
        var k = Math.min(1, p.dyingT / 0.6);
        ctx.globalAlpha = p.state === 'dead' ? 0 : 1 - Math.max(0, (p.dyingT - 0.5) * 2);
        ctx.rotate(k * 1.35 * flip);
        ctx.translate(0, k * 8);
      }
      ctx.scale(flip, 1);
      // тень
      shadowOval(0, 0, 16, 7);
      // ноги
      ctx.fillStyle = H.steelShadow;
      ctx.fillRect(-7 + legA * 0.4, -14, 6, 14);
      ctx.fillRect(1 - legA * 0.4, -14, 6, 14);
      // плащ
      ctx.fillStyle = H.cloakDark;
      poly([[-10, -40], [10, -40], [13, -12], [-13, -12]]);
      ctx.fill();
      ctx.fillStyle = H.cloak;
      poly([[-9, -40], [9, -40], [11, -14], [-11, -14]]);
      ctx.fill();
      // торс
      ctx.fillStyle = H.steel;
      poly([[-8, -38], [8, -38], [9, -16], [-9, -16]]);
      ctx.fill();
      ctx.fillStyle = H.steelShadow;
      poly([[3, -38], [8, -38], [9, -16], [3, -16]]);
      ctx.fill();
      // наплечник (широкий — «самый крупный силуэт»)
      ctx.fillStyle = H.steel;
      circle(-9, -37, 6);
      ctx.fillStyle = H.steelShadow;
      circle(9, -36, 5);
      // голова
      ctx.fillStyle = back ? H.steelShadow : H.skin;
      circle(0, -46 + bob, 6);
      if (!back) { ctx.fillStyle = H.steel; ctx.fillRect(-6, -52 + bob, 12, 4); }
      // обводка-разделение силуэта
      ctx.strokeStyle = H.outline; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-10, -14); ctx.lineTo(-10, 0);
      ctx.moveTo(10, -14); ctx.lineTo(10, 0);
      ctx.stroke();
      // оружие + атака
      var swing = null;
      if (p.state === 'attack') {
        var f5 = Math.min(4, Math.floor(p.animT / (0.4 / 5)));
        var prog = [ -0.35, 0.2, 0.9, 1.25, 1.5 ][f5];
        swing = -1.1 + prog * 2.2;
        // трейслэш
        ctx.strokeStyle = P.amber.flame;
        ctx.globalAlpha = 0.55 * (1 - prog / 1.6);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(6, -30, 26, -1.9 + prog * 1.6, -1.2 + prog * 1.9);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.save();
      ctx.translate(7, -30);
      ctx.rotate(swing === null ? -0.5 : swing);
      ctx.strokeStyle = H.weapon; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(20, -8); ctx.stroke();
      if (p.state === 'attack') {
        ctx.strokeStyle = H.spark; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(16, -6); ctx.lineTo(22, -9); ctx.stroke();
      }
      ctx.restore();
      // контровой тёплый свет по верхним рёбрам
      ctx.strokeStyle = H.rim; ctx.lineWidth = 1; ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(-8, -38); ctx.lineTo(8, -38); ctx.stroke();
      ctx.globalAlpha = 1;
      // вспышка урона (кровь — только урон по герою)
      if (p.hurtFlash > 0) {
        ctx.globalAlpha = p.hurtFlash * 2.5;
        ctx.fillStyle = P.blood.bright;
        poly([[-9, -52], [9, -52], [10, 0], [-10, 0]]);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // ---- ратник: процедурный плейсхолдер по specs/enemy-bone-ratnik.md ----
    function drawRatnik(e, pr, t) {
      var R = P.ratnik;
      ctx.save();
      ctx.translate(pr.sx, pr.sy);
      if (e.state === 'dying') {
        // развал на кости за 6 кадров, кости исчезают ~1 с
        var k = Math.min(1, e.dyingT / 0.6);
        var fade = Math.max(0, 1 - Math.max(0, e.dyingT - 0.6) / 0.4);
        ctx.globalAlpha = fade;
        ctx.fillStyle = R.bone;
        for (var i = 0; i < 6; i++) {
          var a = i * 1.05 + e.id;
          var d = k * (10 + i * 3);
          ctx.save();
          ctx.translate(Math.cos(a) * d, -6 + Math.sin(a) * d * 0.35 + k * 6);
          ctx.rotate(a);
          ctx.fillRect(-4, -1.5, 8, 3);
          ctx.restore();
        }
        ctx.restore(); ctx.globalAlpha = 1;
        return;
      }
      var flip = (e.dir[0] === -1) ? -1 : 1;
      ctx.scale(flip, 1);
      var anim = Math.floor(t * 8 + e.id) % 4;
      var bob = 0, lean = 0;
      if (e.state === 'pursue') bob = Math.abs(Math.sin(t * 11 + e.id)) * -1.5;
      if (e.state === 'windup') {
        var k = Math.min(1, e.stateT / Sim0().windup);
        lean = -6 * k; // отвод копья назад
      }
      shadowOval(0, 0, 13, 6);
      // сутулый костяной корпус, ниже героя
      ctx.fillStyle = R.bone;
      poly([[-7, -30], [6, -32], [9, -18], [7, -8], [-8, -8]]);
      ctx.fill();
      ctx.fillStyle = R.boneShadow;
      poly([[-7, -30], [0, -31], [1, -10], [-8, -8]]);
      ctx.fill();
      // горб
      ctx.fillStyle = R.bone;
      circle(-2, -30, 5);
      // ноги
      ctx.strokeStyle = R.boneShadow; ctx.lineWidth = 3;
      var stride = (e.state === 'pursue') ? Math.sin(t * 12 + e.id) * 3 : 0;
      ctx.beginPath(); ctx.moveTo(-3, -8); ctx.lineTo(-5 - stride, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(3, -8); ctx.lineTo(5 + stride, 0); ctx.stroke();
      // голова-череп
      ctx.fillStyle = R.bone;
      circle(3, -34 + bob, 5);
      ctx.fillStyle = R.boneShadow;
      ctx.fillRect(1, -31 + bob, 6, 2);
      // ржавые щит и копьё
      ctx.fillStyle = R.rust;
      circle(-9, -18, 7);
      ctx.fillStyle = R.dark;
      circle(-9, -18, 2.5);
      ctx.save();
      ctx.translate(8, -20);
      ctx.rotate(lean === 0 ? 0.5 : 0.5 + lean * 0.08);
      ctx.strokeStyle = R.rust; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(-8, 6); ctx.lineTo(12, -12); ctx.stroke();
      ctx.fillStyle = R.boneShadow;
      poly([[12, -12], [17, -15], [14, -10]]);
      ctx.fill();
      ctx.restore();
      // глаза-точки (холодное свечение) — ярче в телеграфе
      var eyeBoost = (e.state === 'windup' || e.state === 'strike') ? 1 : 0.55;
      ctx.globalAlpha = eyeBoost;
      ctx.fillStyle = R.eyes;
      ctx.fillRect(2, -35 + bob, 1.6, 1.6);
      ctx.fillRect(5.5, -35 + bob, 1.6, 1.6);
      ctx.globalAlpha = 1;
      if (e.hurtFlash > 0) {
        ctx.globalAlpha = e.hurtFlash * 4;
        ctx.fillStyle = R.bone;
        poly([[-9, -40], [11, -40], [11, 0], [-9, 0]]);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    function Sim0() { return Magic.Sim.BALANCE.ratnik; }

    function shadowOval(cx, cy, rx, ry) {
      ctx.fillStyle = P.umbra.void;
      ctx.globalAlpha = 0.5;
      ellipsePath(cx, cy, rx, ry);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    function circle(cx, cy, r) {
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    }

    // ---- слой 5: свечение (additive) ----
    function drawGlow(sim) {
      ctx.globalCompositeOperation = 'lighter';
      var m = sim.map;
      for (var i = 0; i < m.torches.length; i++) {
        var tc = m.torches[i];
        var pr = project(tc.x, tc.y);
        radial(pr.sx, pr.sy - 28, 46, P.amber.flame, 0.30 + 0.05 * Math.sin(sim.time * 6 + i * 2.3));
      }
      var gsrc = sim.core || m.goal;
      if (gsrc.state !== 'dead') {
        var g = project(gsrc.x, gsrc.y);
        radial(g.sx, g.sy - 26, 54, P.portal.bright, 0.25 + 0.08 * Math.sin(sim.time * 3.2));
      }
      // янтарная подсветка стража
      for (var gi = 0; gi < sim.enemies.length; gi++) {
        var ge = sim.enemies[gi];
        if (ge.kind !== 'guardian' || ge.state === 'dead' || ge.state === 'dying') continue;
        var glp = Magic.Sim.lerpPos(ge);
        var gpr = project(glp.x, glp.y);
        radial(gpr.sx, gpr.sy - 50, 26, P.amber.flame, 0.18 + 0.06 * Math.sin(sim.time * 5 + ge.id));
      }
      for (var i = 0; i < sim.enemies.length; i++) {
        var e = sim.enemies[i];
        if (e.state === 'dead' || e.state === 'dying') continue;
        var lp = Magic.Sim.lerpPos(e);
        var pr2 = project(lp.x, lp.y);
        var boost = (e.state === 'windup') ? 0.35 : 0.15;
        radial(pr2.sx + 4, pr2.sy - 35, 12, P.ice.light, boost);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    function radial(cx, cy, r, color, alpha) {
      var grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }

    // ---- слой 6: затемнение с дырами света ----
    function drawDarkness(sim) {
      var m = sim.map;
      lightCtx.setTransform(DPR, 0, 0, DPR, 0, 0);
      lightCtx.globalCompositeOperation = 'source-over';
      lightCtx.fillStyle = 'rgba(11,10,8,0.88)';
      lightCtx.fillRect(0, 0, W, H);
      lightCtx.globalCompositeOperation = 'destination-out';
      function hole(cx, cy, r, strength) {
        var g = lightCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, 'rgba(0,0,0,' + strength + ')');
        g.addColorStop(0.65, 'rgba(0,0,0,' + strength * 0.55 + ')');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        lightCtx.fillStyle = g;
        lightCtx.beginPath(); lightCtx.arc(cx, cy, r, 0, Math.PI * 2); lightCtx.fill();
      }
      for (var i = 0; i < m.torches.length; i++) {
        var tc = m.torches[i];
        var pr = project(tc.x, tc.y);
        var sx = W / 2 + (pr.sx - cam.x) * cam.zoom, sy = H / 2 + (pr.sy - cam.y) * cam.zoom;
        if (sx < -TORCH_LIGHT || sx > W + TORCH_LIGHT || sy < -TORCH_LIGHT || sy > H + TORCH_LIGHT) continue;
        hole(sx, sy - 20 * cam.zoom, TORCH_LIGHT * cam.zoom * (0.95 + 0.05 * Math.sin(sim.time * 4 + i)), 1);
      }
      var pp = Magic.Sim.lerpPos(sim.player);
      var ppr = project(pp.x, pp.y);
      hole(W / 2 + (ppr.sx - cam.x) * cam.zoom, H / 2 + (ppr.sy - cam.y) * cam.zoom, HERO_LIGHT * cam.zoom, 0.95);
      lightCtx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(lightCanvas, 0, 0);
      ctx.restore();
    }

    // ---- слой 7: виньетка ----
    var vigCache = null, vigKey = '';
    function drawVignette() {
      var key = W + 'x' + H;
      if (!vigCache || vigKey !== key) {
        vigCache = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.75);
        vigCache.addColorStop(0, 'rgba(11,10,8,0)');
        vigCache.addColorStop(1, 'rgba(11,10,8,0.65)');
        vigKey = key;
      }
      ctx.save();
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.fillStyle = vigCache;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    // ---- кадр ----
    function drawFrame(sim, ui) {
      var m = sim.map;
      worldView.sim = sim;
      var pp = Magic.Sim.lerpPos(sim.player);
      var target = project(pp.x, pp.y);
      // упреждение камеры в сторону движения
      var look = project(pp.x + sim.player.dir[0] * 0.6, pp.y + sim.player.dir[1] * 0.6);
      var speed = Math.min(1, ui.dt * 6);
      cam.x += (look.sx - cam.x) * speed * 0.6 + (target.sx - look.sx) * 0;
      cam.y += (look.sy - cam.y) * speed * 0.6;
      worldView.w = W / cam.zoom; worldView.h = H / cam.zoom;

      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      // 1 фон
      ctx.fillStyle = P.umbra.void;
      ctx.fillRect(0, 0, W, H);
      // мир: центруем камеру, целочисленный зум
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);
      // 2 пол
      bakeFloor(sim);
      ctx.drawImage(floorCanvas, -floorOffset.x, -floorOffset.y);
      // 3 телеграфы
      drawTelegraphs(sim, sim.time);
      // 4 блоки/сущности
      drawBlocks(sim, ui);
      // 5 свечение
      drawGlow(sim);
      ctx.restore();
      // 6 затемнение
      drawDarkness(sim);
      // 6.5 rim-контур стен поверх темноты (в мировом трансформе)
      ctx.save();
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.translate(W / 2, H / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);
      drawWallRims(sim);
      ctx.restore();
      // 7 виньетка
      drawVignette();
      // 8 UI
      drawHud(sim, ui);
    }

    // ---- HUD (docs/art/layout-m0.md) ----
    function drawHud(sim, ui) {
      ctx.textBaseline = 'alphabetic';
      // отладочная строка: сцена, портал, сид, fps
      ctx.font = '12px "Inter","IBM Plex Sans",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      ctx.textAlign = 'left';
      var scene = sim.hub ? 'Междумирье' : 'Портал №' + (ui.portal || 1);
      var sealTotal = ui.totalPortals || 5;
      // бесконечный режим (M1-03): запечатано больше 5 — без знаменателя, с пометкой режима
      var sealTxt = ui.sealed > sealTotal
        ? ' · запечатано ' + ui.sealed + ' · бесконечный режим'
        : ' · запечатано ' + (ui.sealed || 0) + '/' + sealTotal;
      ctx.fillText(scene + sealTxt + ' · ' + Math.round(ui.fps) + ' fps', 12, 20);
      // M2-01: золото и экипировка (HUD справа сверху; цвета редкости — P.rarity)
      if (ui.equipment) {
        ctx.textAlign = 'right';
        ctx.font = '12px "Inter","IBM Plex Sans",system-ui,sans-serif';
        ctx.fillStyle = P.gold.base;
        ctx.fillText('Золото: ' + (ui.gold || 0), W - 12, 20);
        var L = Magic.Loot;
        if (L) {
          var slotLabels = { weapon: 'Оружие', armor: 'Доспех', amulet: 'Амулет' };
          for (var hi = 0; hi < L.SLOTS.length; hi++) {
            var hslot = L.SLOTS[hi];
            var hit = ui.equipment[hslot];
            if (hit && L.RARITY[hit.rarity]) {
              ctx.fillStyle = P.rarity[L.RARITY[hit.rarity].color] || P.ui.text;
              var stat = L.SLOT_STAT[hslot];
              ctx.fillText(slotLabels[hslot] + ': ' + hit.name + ' +' + hit.value + (stat === 'crit' ? '%' : '') + ' ' + L.STAT_LABEL[stat], W - 12, 36 + hi * 15);
            } else {
              ctx.fillStyle = P.ui.textDim;
              ctx.fillText(slotLabels[hslot] + ': —', W - 12, 36 + hi * 15);
            }
          }
        }
      }
      // подсказка взаимодействия
      if (ui.hint) {
        ctx.textAlign = 'center';
        ctx.font = '14px "Inter",system-ui,sans-serif';
        ctx.fillStyle = P.ui.text;
        ctx.fillText(ui.hint, W / 2, H - 84);
      }
      if (sim.state === 'sealing') {
        ctx.textAlign = 'center';
        ctx.font = '20px "PT Serif","Times New Roman",serif';
        ctx.fillStyle = P.portal.bright;
        ctx.fillText('Запечатывание разлома…', W / 2, 64);
      }
      // HP-сфера
      var cx = 46, cy = H - 46, r = 26;
      var frac = Math.max(0, sim.player.hp / sim.balance.player.hp);
      var grad = ctx.createRadialGradient(cx - 6, cy - 8, 2, cx, cy, r);
      grad.addColorStop(0, P.blood.dark);
      grad.addColorStop(1, '#000000');
      ctx.fillStyle = grad;
      circle(cx, cy, r);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r - 2, 0, Math.PI * 2); ctx.clip();
      var fillGrad = ctx.createLinearGradient(cx, cy + r, cx, cy - r);
      fillGrad.addColorStop(0, P.blood.base);
      fillGrad.addColorStop(1, P.blood.bright);
      ctx.fillStyle = fillGrad;
      ctx.fillRect(cx - r, cy + r - (r * 2 - 4) * frac, r * 2, (r * 2 - 4) * frac);
      ctx.restore();
      ctx.strokeStyle = P.ui.frame; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.font = 'bold 13px "Inter",system-ui,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ui.text;
      ctx.fillText(String(Math.max(0, Math.ceil(sim.player.hp))), cx, cy + 4);
      // счётчик убийств
      ctx.textAlign = 'left';
      ctx.font = '12px "Inter",system-ui,sans-serif';
      ctx.fillStyle = P.ui.textDim;
      ctx.fillText('убито: ' + sim.stats.kills, 12, H - 14);
    }

    // rim-контур граней стен: рисуется ПОСЛЕ слоя темноты, чтобы блоки читались
    // объёмом и вне луж света (иначе куб в тени = чёрный ромб-«дыра»)
    function drawWallRims(sim) {
      var m = sim.map;
      var h = WALL_EXTRUDE;
      var vwx = worldView.w / 2, vwy = worldView.h / 2;
      ctx.strokeStyle = P.umbra.wallEdge;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.4;
      for (var y = 0; y < m.h; y++) {
        for (var x = 0; x < m.w; x++) {
          if (m.tiles[y * m.w + x] !== Magic.ProcGen.WALL) continue;
          var near = false;
          for (var d = 0; d < 4 && !near; d++) {
            var nx2 = x + Magic.ProcGen.DIRS4[d][0], ny2 = y + Magic.ProcGen.DIRS4[d][1];
            if (nx2 >= 0 && ny2 >= 0 && nx2 < m.w && ny2 < m.h && m.tiles[ny2 * m.w + nx2] === Magic.ProcGen.FLOOR) near = true;
          }
          if (!near) continue;
          var pr = project(x, y);
          if (pr.sx < cam.x - vwx - TW || pr.sx > cam.x + vwx + TW ||
              pr.sy < cam.y - vwy - TH * 2 - WALL_EXTRUDE || pr.sy > cam.y + vwy + TH * 2) continue;
          // силуэт куба: верхний ромб (на уровне pr.sy, тело свисает вниз на h)
          // + три видимых вертикальных ребра
          ctx.beginPath();
          ctx.moveTo(pr.sx, pr.sy - TH / 2);
          ctx.lineTo(pr.sx + TW / 2, pr.sy);
          ctx.lineTo(pr.sx, pr.sy + TH / 2);
          ctx.lineTo(pr.sx - TW / 2, pr.sy);
          ctx.closePath();
          ctx.moveTo(pr.sx - TW / 2, pr.sy);
          ctx.lineTo(pr.sx - TW / 2, pr.sy + h);
          ctx.moveTo(pr.sx, pr.sy + TH / 2);
          ctx.lineTo(pr.sx, pr.sy + TH / 2 + h);
          ctx.moveTo(pr.sx + TW / 2, pr.sy);
          ctx.lineTo(pr.sx + TW / 2, pr.sy + h);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    function screenToWorld(mx, my) {
      return unproject((mx - W / 2) / cam.zoom + cam.x, (my - H / 2) / cam.zoom + cam.y);
    }

    // ---- пиклинг клетки под курсором ----
    // Чистый резолв по полу. Стены и факелы непроходимы через bfsPath/isWalkable,
    // а «стою на кубе» исправлено высотой стены (48 px). Силуэтный захват граней
    // из промежуточной версии давал мёртвые зоны (~26% пола за стенами) — удалён.
    function pickTile(mx, my) {
      var w = screenToWorld(mx, my);
      return { x: Math.round(w.x), y: Math.round(w.y) };
    }

    return {
      resize: resize,
      drawFrame: drawFrame,
      screenToWorld: screenToWorld,
      pickTile: pickTile,
      getCam: function () { return cam; },
      project: project
    };
  }

  Magic.Render = { create: create, project: project, unproject: unproject, TW: TW, TH: TH };
})(typeof globalThis !== 'undefined' ? globalThis : this);
