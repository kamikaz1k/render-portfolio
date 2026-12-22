# Render Portfolio

Real-time particle renders in WebGL 2, plus a showcase page (`index.html`) that links to each one. All of them share one look, set out in [AESTHETIC.md](AESTHETIC.md): near-white Somei-Yoshino petals with the colour at the base, scenes built on value contrast from the traditional Japanese colours, and a wind that breathes in sets.

| Render | What it is | Status |
|---|---|---|
| [Hanafubuki](renders/hanafubuki/) | Petals at night under lanterns (also dusk and a cloudy day), from still air to a petal blizzard | Done |
| [Hanafubuki 2D](renders/hanafubuki-2d/) | A woodblock print: crisp white petals on one deep, grainy pigment (ink, indigo or iron red) | Done |
| [Hanafubuki Layers](renders/hanafubuki-layers/) | Cut washi: indigo-dyed paper planes, each with its own 2D wind | Done |
| [Hanafubuki Layers 3D](renders/hanafubuki-layers-3d/) | The planes at dawn, with curled 3D petals lit through by a low sun | Done |
| [Hanafubuki Anime](renders/hanafubuki-anime/) | A painted afternoon: low sun, backlit petals, a branch that sheds in sets | Done |
| [Autumn Leaves](renders/autumn-leaves/) | Maple, ginkgo and zelkova as falling plates: they flutter, tumble or spin | Done |
| [Snowfall](renders/snowfall/) | Snow that traces the wind, from still air to a blizzard, past paper lanterns | Done |
| [Snow Crystals](renders/snow-crystals/) | Snowfall close to: crystals grown on the GPU at load, lit as clear ice | Done |
| Fish | A flocking school in moving water | Planned |

No build step. Open any `index.html` straight from disk, or serve the folder.

Published at https://kamikaz1k.github.io/render-portfolio/ by `.github/workflows/pages.yml` on every push to `main`. `tools/site.sh` assembles what is published: the showcase, `renders/` and `shared/`.

## Layout

```
index.html              showcase
AESTHETIC.md            the house look: petals, colour, gusting
renders/<name>/         one render per folder: index.html + poster.jpg
appendix/original/      the first five Hanafubuki renders with the shared scripts they used, frozen (commit f83261f)
shared/
  noise.js              CPU simplex noise and small helpers
  sakura.js             RP.Sakura: traditional colours, the petal outline (2D path and mesh), tints, face painting
  glsl.js               GLSL chunks: simplex noise, wind field, quaternions, RNG
  wind.js               RP.Wind: the shared wind field and its intensity scale
  gpgpu.js              RP.GPGPU: particle state in float textures, one MRT pass per frame
  stage.js              RP.Stage: renderer, camera, sky, ground, palettes, pointer gestures
  stage2d.js            RP.Stage2D: the Canvas 2D counterpart (world mapping, eased palettes, same gestures)
  petal2d.js            RP.curlPetal: draws a 2D petal flat through curled (cupped edges, hollow, folded tip)
  lens.js               RP.Lens: blur as a lens does it, and things passing close to the camera
  snowcrystal.js        RP.SnowCrystals: grows a sheet of snow crystals on the GPU
  lanterns.js           RP.Lanterns: paper lanterns strung along the far bank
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

- **The breath**: gusts no longer arrive at random. The wind runs a cycle of lull → swell → a set of one to three gust fronts (each weaker than the last) → linger. The steady wind dips in the lull and surges in the set (`wind.breath`). `wind.shed` says how fast petals come loose: sparse in the lull, a burst with each front. Renders gate their spawning by it. While `wind.ribbon` is high, they bring new petals in around `wind.source` (a height and depth picked for each set), so a gust arrives carrying a streamer. That bunching comes from where petals enter, not from the air, so the field stays divergence-free. Below a breeze there are no sets, only a slow breathing. See [AESTHETIC.md](AESTHETIC.md).

One intensity value from 0 to 1 sets all of it (base speed, turbulence, gust and vortex rates), and it eases toward its target over a few seconds, so moving between presets always flows. `RP.Wind` runs the breath, the gust and the vortex lifecycles on the CPU and packs them into uniforms. The GPU evaluates the field per particle (`RP.glsl.wind`). `RP.Wind.windAt` is a CPU copy used for the m/s readout. The 2D renders read `RP.Wind`'s state (intensity, direction, gusts, eddies, pointer strokes) and build their own 2D field from it (see below). **Change both together.**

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

## Hanafubuki at night

The 3D render opens on 夜桜 (Yozakura): lanterns behind the viewer light every petal face turned toward us warm, while the night stays cool in the shade. A thin petal glows when light comes through it (the back term). An edge-on petal gets a faint rim instead of a dark line. Up to 16 foreground petals fly on their own, on the CPU, 2.4 to 6 units from the camera. The ground is out of frame that close, so they enter past one edge and leave past another and never land in view. Each is lit once, sharp, into a tile of a small multisampled picture, then every point is spread over an even disc of 96 samples added up as light, the disc's radius following from the distance (the method is from wake-on's memories and storybook). The lanterns are 3D: paper bodies hung on sagging cords between posts, at real sizes 20 and 36 units behind the origin, swinging with the wind and softened by the same lens. Petals wait (dead) after they leave or have rested, and come loose again at a rate set by `wind.shed`, so the air thins in a lull. In a gust set, many of them enter through the upwind face as one streamer around `wind.source`. 120 fps at every preset on M1 Max.

## Three ways to answer one wind

Petals, leaves and snow share `RP.Wind`, its breath and its streamers. What differs is how each responds.

| | petal | leaf | snow |
|---|---|---|---|
| sinks at | 0.4 to 1.4 m/s | about 1.8 m/s | 0.35 to 1.35 m/s |
| follows the air | within about 0.4 s | about 0.2 s late in a 6 m/s gust | within 0.03 to 0.17 s |
| turning | for show, no effect on its path | decides its path: a rigid plate with torque | held level, only rocks |
| on the ground | rests, lifts above 2.6 m/s | rests, hops and cartwheels above 3.2 m/s | becomes the ground, or skips along it |

**Leaves** (`renders/autumn-leaves`) are integrated as plates, three substeps a frame. Air resists them about five times harder face-on than edge-on, so a tilted leaf slides. The push acts ahead of the middle and turns it broadside again. Traits per species then pick a flutter, a tumble or a spin. `window.__render.stepPlate` is a CPU copy of the same step, used for the foreground leaves and for checking the falls. **Change both together.** Measured in still air: flutterers rock about 38° off level and almost never flip; tumblers turn over about 3 times a second and drift 0.3 m/s; spinners make about 0.75 turns a second. With edge-on drag at a twentieth instead of a fifth, all of them knife-dived.

**Snow** (`renders/snowfall`) is a particle that relaxes to the air's velocity less its sinking speed. A dot out of focus has an exact form (a disc, fainter as it is wider), and so does that disc smeared along its path, so every flake gets the lens and a 1/60 s shutter in its own shader, with no extra pass.

## Growing snow crystals

`RP.SnowCrystals` runs Reiter's 2005 growth model on a hexagonal grid: water vapour spreads out, and any cell touching ice freezes. Branching and six-fold symmetry come out of that; neither is drawn. The damp of the air (`gamma`) varies over each crystal's life on its own random history, which is why no two match. Sixteen grow side by side in one float texture, 16 steps a frame, for about 1.3 to 1.7 seconds (M1 Max), then are baked once into a mipmapped sheet of coverage, slope and thickness. After that a flake in focus costs one texture read, a softly blurred one seven, and most of the snow none. `?seed=7` on the page grows the same sheet again.
