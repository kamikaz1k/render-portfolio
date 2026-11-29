/* RP.Sakura: the house look for every petal in the portfolio (see AESTHETIC.md).

   A Somei-Yoshino petal is almost white. It is broad (a little longer than wide),
   widest past the middle, with a narrow claw where it held to the flower and a
   small, shallow V at the tip, not a heart. The colour lives at the base: a pale
   blush that deepens to a fleck of crimson right at the claw. Contrast comes
   from value (white petal, deep ground) rather than from saturated pink.

   Colours are named after the traditional Japanese colours they were picked from.
   Only RP.Sakura.INK and the helpers below are shared; each render builds its
   own scenes from them. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});

  const INK = {
    gofun:      '#fffcf7',  // 胡粉 shell white
    sakura:     '#fdf2f1',  // 桜色 the petal itself
    usuzakura:  '#fbe3e6',  // 薄桜
    nadeshiko:  '#f2bccb',  // 撫子
    toki:       '#efa7b8',  // 鴇色 the blush at the base
    ikkonzome:  '#f3aaa2',  // 一斤染 warm blush
    karakurenai:'#c9174f',  // 韓紅 the fleck at the claw
    kinari:     '#f7f1e3',  // 生成 unbleached paper
    shironeri:  '#f3f0ea',  // 白練
    hanagumori: '#d9d6dc',  // a cloudy spring sky
    ginnezumi:  '#a9a7ad',  // 銀鼠
    hatoba:     '#8e7f8c',  // 鳩羽鼠 dove-grey violet
    fuji:       '#b7b3d6',  // 藤 wisteria
    wasurenagusa:'#8fbfe0', // 勿忘草 forget-me-not
    ai:         '#1d5a7e',  // 藍 indigo
    kon:        '#1f2f5c',  // 紺 navy
    tetsukon:   '#141a38',  // 鉄紺 iron navy
    sumi:       '#2a2629',  // 墨 ink
    shinonome:  '#f0967a',  // 東雲 dawn
    yamabuki:   '#f4b23c',  // 山吹 lantern gold
    kaki:       '#e86f45',  // 柿 persimmon
    wakatake:   '#6aa88a',  // 若竹 young bamboo
  };

  /** '#rrggbb' → [r,g,b] 0..255 */
  const hex = v => { const n = parseInt(v.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  /** '#rrggbb' → [r,g,b] 0..1 (for shaders) */
  const lin = v => hex(v).map(c => c / 255);

  /* The outline, for 2D. Unit box, base (claw) at y = +0.9, tip at y = -0.9, the same
     frame as the old sprites. variant 0: even; 1: one lobe fuller (most real petals);
     2: slimmer, from the outer whorl. */
  function petalPath(c, variant = 0) {
    const a = variant === 1 ? 1.07 : 1, b = variant === 1 ? 0.93 : 1;
    const w = variant === 2 ? 0.5 : 0.6;
    c.beginPath();
    c.moveTo(0, 0.9);
    // claw, opening fast, widest about a third down from the tip
    c.bezierCurveTo(0.1 * a, 0.78, w * a, 0.3, w * a, -0.28);
    // round shoulder into the tip lobe
    c.bezierCurveTo(w * a, -0.68, 0.32 * a, -0.92, 0.12 * a, -0.9);
    // the shallow V (deep round lobes around a deep cut read as a heart)
    c.quadraticCurveTo(0.04, -0.88, 0, -0.81);
    c.quadraticCurveTo(-0.04, -0.88, -0.12 * b, -0.9);
    c.bezierCurveTo(-0.32 * b, -0.92, -w * b, -0.68, -w * b, -0.28);
    c.bezierCurveTo(-w * b, 0.3, -0.1 * b, 0.78, 0, 0.9);
    c.closePath();
  }

  /* The outline for meshes: half-width at v (0 claw .. 1 tip, length 1), and how far
     the V cuts back at u (-1..1 across). Matches petalPath variant 0. */
  function halfWidth(v) {
    const claw = Math.pow(Math.min(1, v / 0.62), 0.62);          // opens fast from the claw
    const tip = v > 0.62 ? Math.sqrt(Math.max(0, 1 - Math.pow((v - 0.62) / 0.4, 2))) : 1;
    // taper into the tip as petalPath does; a blunt tip with the V cut in reads as two heart lobes
    const t = Math.min(1, Math.max(0, (v - 0.78) / 0.22)), taper = 1 - 0.47 * Math.pow(t * t * (3 - 2 * t), 1.5);
    return Math.max(0.03, 0.34 * claw * (0.22 + 0.78 * tip) * taper);
  }
  // small and narrow: two big round lobes around a deep cut is what reads as a heart
  function notch(u) { return 0.05 * Math.max(0, 1 - Math.abs(u) / 0.24); }

  /* Tints. Most petals are white, a fifth faintly pink, a few warmer; every one
     blushes at the base. Returns { face, blush, fleck } as '#hex'. */
  const TINTS = [
    { w: 0.46, face: INK.gofun,     blush: INK.usuzakura },
    { w: 0.30, face: INK.sakura,    blush: INK.nadeshiko },
    { w: 0.17, face: INK.usuzakura, blush: INK.toki },
    { w: 0.07, face: '#f8d9d9',     blush: INK.ikkonzome },
  ];
  function pickTint(r = Math.random()) {
    for (let i = 0; i < TINTS.length; i++) { r -= TINTS[i].w; if (r <= 0) return i; }
    return TINTS.length - 1;
  }

  /* Paint a 2D petal's face: the tint, a blush from the claw, the crimson fleck,
     a few veins fanning to the tip, a brighter rim. path() rebuilds the outline;
     the canvas is in the unit box above. o.light is 0..1 extra brightness (backlight). */
  function paintFace(c, path, tint, o = {}) {
    const T = TINTS[tint], face = hex(T.face), bl = hex(T.blush), fl = hex(INK.karakurenai);
    const rgba = (k, a) => `rgba(${k[0]},${k[1]},${k[2]},${a})`;
    c.save(); path(); c.clip();
    c.fillStyle = rgba(face, 1); c.fillRect(-1.2, -1.2, 2.4, 2.4);
    const g = c.createRadialGradient(0, 0.95, 0, 0, 0.95, 1.15);
    g.addColorStop(0, rgba(bl, 0.95)); g.addColorStop(0.45, rgba(bl, 0.45)); g.addColorStop(1, rgba(bl, 0));
    c.fillStyle = g; c.fillRect(-1.2, -1.2, 2.4, 2.4);
    const f = c.createRadialGradient(0, 0.92, 0, 0, 0.92, 0.32);
    f.addColorStop(0, rgba(fl, 0.55 * (o.fleck ?? 1))); f.addColorStop(1, rgba(fl, 0));
    c.fillStyle = f; c.fillRect(-1.2, -1.2, 2.4, 2.4);
    if (o.veins !== false) {
      c.strokeStyle = rgba(bl, 0.35); c.lineWidth = 0.022;
      for (let k = -3; k <= 3; k++) {
        c.beginPath(); c.moveTo(0, 0.85);
        c.quadraticCurveTo(k * 0.09, 0.1, k * 0.13, -0.78 + Math.abs(k) * 0.02);
        c.stroke();
      }
    }
    if (o.light) { c.fillStyle = `rgba(255,250,240,${o.light})`; c.fillRect(-1.2, -1.2, 2.4, 2.4); }
    c.restore();
  }

  RP.Sakura = { INK, hex, lin, petalPath, halfWidth, notch, TINTS, pickTint, paintFace };
})();
