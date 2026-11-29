# Render Portfolio

Real-time particle renders in WebGL 2, plus a showcase page (`index.html`) that links to each one.

| Render | What it is | Status |
|---|---|---|
| [Hanafubuki](renders/hanafubuki/) | Sakura petals in a wind that eases from still air to a petal blizzard | Done |
| [Hanafubuki 2D](renders/hanafubuki-2d/) | The Kami Keys Seasons look (flat petals over a soft wash) on the same wind | Done |
| [Hanafubuki Layers](renders/hanafubuki-layers/) | Cut-paper planes, each with its own 2D wind, so petals and swirls stay in their layer | Done |
| [Hanafubuki Anime](renders/hanafubuki-anime/) | The same wind as a painted anime scene: cel-shaded petals, cumulus, swaying branch | Done |
| Autumn leaves | Same wind field, heavier leaves | Planned |
| Snowfall | Same wind field, snow | Planned |
| Fish | A flocking school in moving water | Planned |

No build step. Open any `index.html` straight from disk, or serve the folder.

## Layout

```
index.html              showcase
renders/<name>/         one render per folder: index.html + poster.jpg
shared/
  noise.js              CPU simplex noise and small helpers
  glsl.js               GLSL chunks: simplex noise, wind field, quaternions, RNG
  wind.js               RP.Wind: the shared wind field and its intensity scale
  gpgpu.js              RP.GPGPU: particle state in float textures, one MRT pass per frame
  stage.js              RP.Stage: renderer, camera, sky, ground, palettes, pointer gestures
  stage2d.js            RP.Stage2D: the Canvas 2D counterpart (world mapping, eased palettes, same gestures)
  petal2d.js            RP.curlPetal: draws a 2D petal flat through curled (cupped edges, hollow, folded tip)
  panel.js, panel.css   RP.Panel: the wind control card
tools/
  measure.js            frame rate and particle count on this machine's GPU
  poster.js             capture renders/<name>/poster.jpg
  flow.js               clumping, layer likeness and divergence of a 2D render's wind
  aa.js / aa.html       score 2D petal drawing for aliasing on the screen's pixel grid against an 8x supersampled reference
```

Everything is plain scripts that attach to `window.RP`, so pages work from `file://` (ES modules don't). Three.js is pinned to `three@0.149.0` from jsDelivr: the last line with a UMD build that also has multiple render targets.

## The wind

`v_wind = v_base + v_curl + v_gust + v_vortex (+ pointer strokes)`

- **Base**: a steady wind, stronger with height.
- **Curl noise**: the curl of a 3D noise vector potential, so the swirls have no sources or sinks. The pattern drifts downwind and slowly changes.
- **Gust fronts**: waves that travel downwind with a sharp leading edge and a long tail. They speed particles up, lift them at the front and veer them sideways. Strong gusts drag a rolling eddy behind them.
- **Vortices**: Lamb–Oseen cores, short-lived, some lying on their side, some upright like dust devils.

One intensity value from 0 to 1 sets all of it (base speed, turbulence, gust and vortex rates), and it eases toward its target over a few seconds, so moving between presets always flows. `RP.Wind` runs the gust and vortex lifecycles on the CPU and packs them into uniforms. The GPU evaluates the field per particle (`RP.glsl.wind`). `RP.Wind.windAt` is a CPU copy used for the m/s readout. The 2D renders read `RP.Wind`'s state (intensity, direction, gusts, eddies, pointer strokes) and build their own 2D field from it (see below). **Change both together.**

References behind the approach: Bridson, *Curl-Noise for Procedural Fluid Flow* (2007), and Sucker Punch's vorticle wind in *Ghost of Tsushima*.

## Adding a render

1. Copy `renders/hanafubuki/` to `renders/<name>/`.
2. Keep the stage, wind and panel. Replace the particle traits, the sim shader (per-particle physics) and the draw shader (geometry and shading).
3. Expose `window.__render = { count, wind, stage, panel }` so the tools can drive it.
4. Run `node tools/measure.js renders/<name>` and `node tools/poster.js renders/<name>`.
5. Add a card to `index.html` and a row to the table above.

## Curl in 2D

The 3D petals are curled in the vertex shader as a height field over a flat mesh (cup across, bend along the length, a slight twist), with per-petal amounts and normals taken from that same surface, so the light rolls across a petal as it turns. Wind pressure bends it along its length and opens the cup, but never flat, so a petal never thins to a flickering line edge-on. Small petals are also kept from aliasing (the renderer's MSAA only smooths outlines): the vein stripes fade out where they'd be finer than about two pixels, the glint broadens on small petals, and a petal under 2.5 pixels is drawn at 2.5 and faded to match, so far petals don't blink. That costs about 1 ms per frame at 34,000 petals on M1 Max. Curl cost (uncapped, 34,000 petals: 3.8 ms per frame before, 3.3 ms after, within noise). The 2D renders draw each petal four times, flat to fully curled (`RP.curlPetal`): the edges cup up so it reads narrower, a hollow forms down the middle with a lit rim, and the tip folds back to show a band of the paler back with a crease. A curled drawing is also bowed (drawn flat, then copied back row by row, each row shifted along an arc) and shaded across its width with a curved midrib, so the curve reads at normal size, not only enlarged. Each petal has its own natural cup (most are visibly curled at rest) and curls more as the air presses on it; it switches between the four drawings as that changes.

## Tools

```bash
npm install
CHROME="/path/to/Chromium" node tools/measure.js renders/hanafubuki 2,4,6 --density=3
CHROME="/path/to/Chromium" node tools/poster.js renders/hanafubuki --key=5 --scene=dusk
```

Both open a visible browser window so the real GPU is used. `CHROME` can point at any Chromium, for example one from `~/Library/Caches/ms-playwright`.

## Measured

On an M1 Max at 1440×900, 2× pixel ratio:

- Hanafubuki: 120 fps at every preset, including 56,824 petals at Blizzard with the Petals slider at 500%.
- Hanafubuki 2D: 120 fps up to 5,283 petals (Blizzard, Petals slider at 350%); 106 fps at 7,535 (500%). Physics runs on the CPU; the wind is sampled on a coarse grid per parallax layer.
- Hanafubuki Layers and Anime: 120 fps at every preset.

All three 2D renders keep each layer's wind divergence-free, so petals neither bunch nor thin as if moving in depth: a stream function on a grid, with velocity taken from its bilinear interpolant (exactly divergence-free), gusts as surges that vary only with height, and each eddy given to one layer. All layers read one stream function at their own depth, so neighbouring layers move alike. New petals come in where, and as often as, the air flows in. (Taking a flat slice of the 3D field per layer, as they first did, has sources and sinks in the plane.) `node tools/flow.js renders/hanafubuki-layers` reports clumping (petals per screen cell, variance / mean: 1 is an even scatter), how alike neighbouring layers move, and divergence / vorticity. Clumping at Breeze, Gusts, Flurry, before → after: Layers 2.1, 3.5, 3.8 → 1.1, 1.5, 1.7; 2D 4.2, 5.9, 7.1 → 1.1, 1.2, 1.5; Anime 5.1, 5.5, 17.5 → 1.2, 1.3, 1.4. Layer likeness about 0.9 (was 0.2–0.7); divergence / vorticity about 0.01.

## Smooth 2D edges on phones

Measured with `tools/aa.js`: one petal through 160 random poses, scored as RMSE against an 8x supersampled reference on the phone's own pixel grid (lower is smoother). For a mid-size petal on a 3x phone:

| | error |
|---|---|
| canvas capped at 2x, stretched to the screen (before) | 7.1 |
| canvas at the phone's full 3x | 3.2 |
| + petal pictures drawn at 2x and shrunk when placed | 2.2 |
| (smoothing quality 'high': no change; pre-shrunk copies: worse; pictures at 3x: worse) | |

So 2D canvases now default to the device's full density (up to 3x, dropping to 2x by themselves if frames run slow) and petal sprites are drawn at `RP.Stage2D.OVER` = 2.

## Hanafubuki Layers 3D

Layers with the petals drawn as an instanced 3D mesh in WebGL 2 instead of pre-drawn pictures, so nothing swaps between drawings: the curl is a height field in the vertex shader (cup across, bend along, a slight twist) with its own normals, and the shape (notched or oval) is set per petal in the same shader. A petal turns about its length (lingering face-on, passing quickly through edge-on, where its cup still shows), rocks a little and turns in its plane; it never leaves its plane. Each petal gets its own slice of the depth buffer, so petals in a plane stack cleanly and a curled petal covers itself correctly. Paper shadows use the stencil buffer: a plane's shadow lands only on petals already drawn behind it, each pixel darkened once. The wind, inflow and panel are Layers'.
