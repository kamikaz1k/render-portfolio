# Hana no fubuki: the house look

All the renders share one point of view. This page says what it is and why, so a new render (or a change to an old one) can be checked against it.

## What was wrong before

- **Hearts.** The petals had deep, round notches and were widest near the tip, so at small sizes they read as Valentine hearts.
- **Candy pink.** Petals were saturated pink on pink washes. Real Somei-Yoshino petals are close to white. On a pink ground there was little value contrast, so the petals sat flat.
- **No breath.** Gusts came at random (a Poisson process), petals were respawned the moment they left, and the inflow was tuned to an even scatter. Every second of the render looked like every other second.

## Petals

- **Shape**: broad obovate, a little longer than wide, widest about a third from the tip, a narrow claw at the base, and a small shallow V at the tip (about 8% of the length). One lobe is often fuller than the other. A few petals are slimmer. In code: `RP.Sakura.petalPath` (2D) and `RP.Sakura.halfWidth` / `notch` (meshes).
- **Colour lives at the base.** Nearly white face (胡粉 gofun, 桜色 sakura), a blush from the claw (薄桜, 撫子, 鴇), and a small crimson fleck (韓紅) right at the claw. A few fine veins fan toward the tip. About half the petals are white, a third faintly pink, and a few warmer. `RP.Sakura.TINTS`, `pickTint`, `paintFace`.
- **Petals are thin.** When light is behind a petal it glows warm (translucency). When a petal is edge-on it is a sliver with a lit rim, never a hard dark line.
- **Size varies a lot** (about 0.7x to 1.4x), and depth adds to it. Petals close to the camera are out of focus, blurred as a lens does it (see below). Far petals dissolve into the air colour rather than shrinking into noise.

## Colour

- **Value carries the picture, not saturation.** Petals sit near the top of the value range. Each scene puts them against a ground that is clearly darker (indigo, dusk, ink) or, in the high-key scenes, a ground that is cooler and greyer than they are.
- **One cool dominant plus one warm accent.** Indigo with lantern gold, dove grey with dawn peach, cobalt with afternoon sun. Pink is never the dominant hue of a scene. It belongs to the petals.
- **Picked from the traditional colours** (`RP.Sakura.INK`): 藍 ai, 紺 kon, 鉄紺 tetsukon, 鳩羽鼠 hatoba-nezumi, 銀鼠 gin-nezumi, 生成 kinari, 東雲 shinonome, 山吹 yamabuki and others. Scenes are named for the moment they show: 花曇り hanagumori (a cloudy blossom-day sky), 夕暮れ yūgure (dusk), 夜桜 yozakura (blossoms at night).

- **No outlines.** The ground does the outlining. If a petal needs a dark line to be seen, the ground is too pale. White on a pale grey or cream ground was tried in 2D and looked washed out.

## The lens

Out of focus, a lens spreads every point into an even disc. So blur is never a soft edge or a bell curve: draw the thing sharp, then average it over a disc, adding up light rather than stored colours. The disc's size follows from the distance (`APERTURE · |d − FOCUS| / d`). Things in the foreground are really in the foreground: they have their own flight near the camera and leave past the edge of the frame. They never land in view.

## Gusting: the breath

Wind doesn't gust at random. It lulls, gathers and lets go in a set of two or three surges, then lingers in eddies before the next set. The lull is the point (間, *ma*): the air clears and petals hang, so the set that follows reads. `RP.Wind` now runs this cycle (`wind.br`):

| phase | steady wind (`wind.breath`) | petals coming loose (`wind.shed`) |
|---|---|---|
| lull, 2 to 6 s (shorter in strong wind) | dips (to about 0.6x at Gusts and above) | sparse, about 0.2x |
| swell, 1.5 to 2.5 s | gathers | rising |
| set: 1 to 3 gust fronts, each weaker than the last | surges, about 1.3x | a burst with each front |
| linger, 2 to 3.5 s | easing | easing off |

Below a breeze there are no sets, only a slow breathing of the steady wind.

**Petals come with the gust.** Each surge shakes the trees upwind, so the petals it frees arrive with it as a streamer, not as an even scatter. Renders gate their spawning by `wind.shed`. While `wind.ribbon` is high, they place new petals around `wind.source` (a height, a depth and a spread, picked fresh for each set, as if from a different branch). This bunching comes from where petals enter, not from the air, so the wind stays divergence-free and petals still never collapse into lines.

`wind.pressure` (0 to 1) tells a render how hard the current set is blowing, for looks: streaks, branch sway, bloom.

## The renders

| render | scenes | its idea |
|---|---|---|
| Hanafubuki (3D) | 夜桜 Yozakura (opens here), 夕暮れ Yūgure, 花曇り Hanagumori | Petals lit warm against indigo, paper lanterns strung along the far bank. A few petals pass close to the lens, far ones are lost in the dark. |
| Hanafubuki 2D | 墨 Sumi (opens here), 藍 Ai, 弁柄 Bengara | A woodblock print: crisp white petals, no outlines, on one deep, flat, grainy pigment. |
| Hanafubuki Layers | 藍染 Aizome, 東雲 Shinonome | Cut washi: indigo-dyed paper planes, paler toward the back, with white paper petals and soft cast shadows. |
| Hanafubuki Layers 3D | 東雲 Shinonome, 藍染 Aizome | The same planes at dawn, with 3D petals: translucent when the low sun is behind them. |
| Hanafubuki Anime | 午後 Gogo (afternoon), 夕焼け Yūyake (sunset), 夜 Yoru (night) | Low sun, backlit petals with glowing rims, a sky with depth, and a branch that sheds in sets. |
| Autumn Leaves | 夕 Low sun (opens here), 夜 Night, 朝霧 Mist | Here the leaves carry the colour, so the ground is cool and dark. Red and gold glow where light comes through them. |
| Snowfall | 雪夜 Night (opens here), 青の刻 Blue hour, 夕雪 Dusk | Snow is the lightest thing there is, so every sky is deep. It turns amber as it passes the lanterns. |
| Snow Crystals | the same three as Snowfall | Focus a few steps away: a few crystals of clear ice, sharp, and everything else soft, lanterns included. |
