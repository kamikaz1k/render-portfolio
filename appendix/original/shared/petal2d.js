/* RP.curlPetal: draws a petal at a given amount of curl, for 2D renders that
   pre-draw each petal as a few pictures (flat ... curled) and switch between them.

   Curl k in [0, 1] does three things, the way a hand-drawn tumbling petal is shown:
   - the edges cup up toward the viewer, so the petal reads narrower;
   - a hollow forms down the middle (a soft shadow) and the rim catches light;
   - the tip folds back over, showing a band of the paler back with a crease.

   shape(c) builds the petal's path in its own units, tip at tipY, base at baseY.
   paintFront(c, path) and paintBack(c, path) paint one side, given a function that
   rebuilds the path; they own their fill, clip and stroke. Call with the canvas
   already scaled to petal units, petal upright (its length along canvas y).

   A curled petal is also bowed: drawn flat on a scratch canvas, then copied back
   one pixel row at a time, each row shifted sideways along an arc, so its outline
   bends like a cupped petal seen at an angle. Leave room in the sprite for
   about 0.16 x length of sideways bow. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});
  const CURLS = [0, 0.34, 0.67, 1];

  let scratch = null;
  function curlPetal(c, shape, k, tipY, baseY, paintFront, paintBack, o = {}) {
    const bow = (o.bow ?? 0.16) * k;
    if (bow < 0.002) return drawCurl(c, shape, k, tipY, baseY, paintFront, paintBack, o);
    const W = c.canvas.width, H = c.canvas.height, T = c.getTransform();
    scratch = scratch || document.createElement('canvas');
    scratch.width = W; scratch.height = H;
    const t = scratch.getContext('2d');
    t.clearRect(0, 0, W, H); t.setTransform(T); t.filter = c.filter;
    drawCurl(t, shape, k, tipY, baseY, paintFront, paintBack, o);
    const len = baseY - tipY, filter = c.filter;
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.filter = 'none';
    for (let y = 0; y < H; y++) {
      const v = Math.min(1, Math.max(0, ((y + 0.5 - T.f) / T.d - tipY) / len));
      const dx = bow * len * T.a * 4 * v * (1 - v);
      c.drawImage(scratch, 0, y, W, 1, dx, y, W, 1);
    }
    c.restore(); c.filter = filter;
  }

  function drawCurl(c, shape, k, tipY, baseY, paintFront, paintBack, o = {}) {
    const len = baseY - tipY;
    const fold = (o.fold ?? 0.3) * k * len;        // how much of the tip folds back
    const yf = tipY + fold;
    const path = () => shape(c);
    c.save();
    c.scale(1 - (o.narrow ?? 0.3) * k, 1);

    // the body, below the fold; the fold's edge is rounded, a rolled-over lip
    const hw = 0.3 * len, arc = () => c.ellipse(0, yf, hw, fold * 0.45, 0, Math.PI, 2 * Math.PI);
    const lip = () => { c.beginPath(); c.moveTo(-3, baseY + 3); c.lineTo(-3, yf); c.lineTo(-hw, yf); arc(); c.lineTo(3, yf); c.lineTo(3, baseY + 3); c.closePath(); };
    c.save();
    lip(); c.clip();
    paintFront(c, path);
    if (k > 0.01) {
      // the hollow down the middle and the lit rim
      c.save(); path(); c.clip();
      const mid = (yf + baseY) / 2, span = (baseY - yf) / 2;
      const g = c.createRadialGradient(0.08 * len, mid, 0, 0.08 * len, mid, span * 1.05);
      g.addColorStop(0, `rgba(${o.hollow || '90,20,50'},${(0.2 * k).toFixed(3)})`);
      g.addColorStop(1, `rgba(${o.hollow || '90,20,50'},0)`);
      c.fillStyle = g;
      c.save(); c.translate(0.08 * len, mid); c.scale(0.55, 1); c.translate(-0.08 * len, -mid);
      c.fillRect(-3, tipY - 1, 6, len + 2); c.restore();
      // rounded across its width: lit on one side, shaded toward the other edge
      const rw = 0.32 * len, gx = c.createLinearGradient(-rw, 0, rw, 0);
      gx.addColorStop(0, `rgba(255,255,255,${(0.3 * k).toFixed(3)})`);
      gx.addColorStop(0.4, 'rgba(255,255,255,0)');
      gx.addColorStop(1, `rgba(${o.hollow || '90,20,50'},${(0.38 * k).toFixed(3)})`);
      c.fillStyle = gx; c.fillRect(-3, tipY - 1, 6, len + 2);
      // the midrib, following the cup
      c.beginPath(); c.moveTo(0, baseY); c.quadraticCurveTo(0.1 * len * k, (yf + baseY) / 2, 0.02 * len, yf + 0.05 * len);
      c.lineWidth = 0.025 * len; c.strokeStyle = `rgba(${o.hollow || '90,20,50'},${(0.28 * k).toFixed(3)})`; c.stroke();
      path();
      c.lineWidth = 0.09 * len * k; c.strokeStyle = `rgba(255,255,255,${(0.32 * k).toFixed(3)})`; c.stroke();
      c.restore();
    }
    c.restore();

    // the folded tip: the part above the fold, mirrored down over the body and
    // foreshortened, so its back shows; darker toward the crease
    if (fold > 0.004 * len) {
      c.save();
      c.translate(0, yf); c.scale(1, -0.55); c.translate(0, -yf);
      c.beginPath(); c.rect(-3, tipY - 1, 6, yf - tipY + 1); c.clip();
      paintBack(c, path);
      // lighter as it turns toward the light, a little shade right at the crease
      c.save(); path(); c.clip();
      const g = c.createLinearGradient(0, yf, 0, tipY);
      g.addColorStop(0, `rgba(${o.hollow || '90,20,50'},0.14)`);
      g.addColorStop(0.35, 'rgba(255,255,255,0.25)');
      g.addColorStop(1, 'rgba(255,255,255,0.35)');
      c.fillStyle = g; c.fillRect(-3, tipY - 1, 6, len + 2);
      c.restore();
      c.restore();
      // the crease along the rolled lip
      c.save(); path(); c.clip();
      c.beginPath(); arc();
      c.lineWidth = 0.035 * len; c.strokeStyle = `rgba(${o.hollow || '90,20,50'},${(0.25 + 0.3 * k).toFixed(3)})`; c.stroke();
      c.restore();
    }
    c.restore();
  }

  RP.curlPetal = curlPetal;
  RP.curlPetal.CURLS = CURLS;
})();
