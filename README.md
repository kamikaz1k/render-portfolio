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
  panel.js, panel.css   RP.Panel: the wind control card
tools/
  measure.js            frame rate and particle count on this machine's GPU
  poster.js             capture renders/<name>/poster.jpg
  flow.js               clumping, layer likeness and divergence, for renders that expose them
```

Everything is plain scripts that attach to `window.RP`, so pages work from `file://` (ES modules don't). Three.js is pinned to `three@0.149.0` from jsDelivr: the last line with a UMD build that also has multiple render targets.

## The wind

`v_wind = v_base + v_curl + v_gust + v_vortex (+ pointer strokes)`

- **Base**: a steady wind, stronger with height.
- **Curl noise**: the curl of a 3D noise vector potential, so the swirls have no sources or sinks. The pattern drifts downwind and slowly changes.
- **Gust fronts**: waves that travel downwind with a sharp leading edge and a long tail. They speed particles up, lift them at the front and veer them sideways. Strong gusts drag a rolling eddy behind them.
- **Vortices**: Lamb–Oseen cores, short-lived, some lying on their side, some upright like dust devils.

One intensity value from 0 to 1 sets all of it (base speed, turbulence, gust and vortex rates), and it eases toward its target over a few seconds, so moving between presets always flows. `RP.Wind` runs the gust and vortex lifecycles on the CPU and packs them into uniforms. The GPU evaluates the field per particle (`RP.glsl.wind`). `RP.Wind.windAt` is a CPU copy used for the m/s readout and by the 2D renders (which add the vortices and pointer strokes themselves). **Change both together.**

References behind the approach: Bridson, *Curl-Noise for Procedural Fluid Flow* (2007), and Sucker Punch's vorticle wind in *Ghost of Tsushima*.

## Adding a render

1. Copy `renders/hanafubuki/` to `renders/<name>/`.
2. Keep the stage, wind and panel. Replace the particle traits, the sim shader (per-particle physics) and the draw shader (geometry and shading).
3. Expose `window.__render = { count, wind, stage, panel }` so the tools can drive it.
4. Run `node tools/measure.js renders/<name>` and `node tools/poster.js renders/<name>`.
5. Add a card to `index.html` and a row to the table above.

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

The 2D renders differ in how they use the wind. Hanafubuki 2D and Anime take a flat slice of the 3D field per layer, which has sources and sinks in the plane, so petals bunch and spread as if moving in depth. Hanafubuki Layers keeps each layer's wind divergence-free instead: a stream function on a grid, with velocity taken from its bilinear interpolant (exactly divergence-free), gusts as surges that vary only with height, and each eddy given to one layer. All layers read one stream function at their own depth, so neighbouring layers move alike. New petals come in where, and as often as, the air flows in. `node tools/flow.js renders/hanafubuki-layers` reports clumping (petals per screen cell, variance / mean: 1 is an even scatter), how alike neighbouring layers move, and divergence / vorticity. Measured at Breeze, Gusts, Flurry: clumping 1.1, 1.5, 1.7 (was 2.1, 3.5, 3.8); layer likeness about 0.9 (was 0.2–0.6); divergence / vorticity 0.01 (was 0.2–0.5).
