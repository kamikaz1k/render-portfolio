/* RP.Lanterns: paper lanterns strung between posts on the far bank.

   Real sizes at real distances, so they shrink, dim and close up on the horizon as they
   recede. Each is a ribbed paper body with dark rims top and bottom, brightest where the
   flame sits; RP.Lens softens them only slightly, so they keep their shape. They hang from
   sagging cords and swing with the wind. A scene lights them with u.uLamp (0 to 1).
   Call step(dt) every frame. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});

  RP.Lanterns = class Lanterns {
    constructor(stage, wind, lens = RP.Lens) {        // lens: { FOCUS, APERTURE }, if the render has its own
      this.wind = wind;
      const lamps = [], cords = [];
      {
        let seed = 41; const r = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * seed / 2147483647; };
        // rows of posts, near to far: depth, spacing of the posts, height of the cord, how many hang in a span
        for (const [z, gap, top, n] of [[-20, 11, 4.9, 5], [-36, 13, 4.5, 5]]) {
          const span = Math.ceil((15 - z) * 1.25 / gap), shift = r(0, gap);
          for (let k = -span; k <= span; k++) {
            const x0 = k * gap + shift, x1 = x0 + gap, zz = z + r(-0.6, 0.6), sag = r(0.5, 0.8);
            const at = t => [x0 + (x1 - x0) * t, top - 4 * sag * t * (1 - t), zz];
            cords.push([x0, 0, zz], [x0, top, zz]);
            for (let q = 0; q < 10; q++) cords.push(at(q / 10), at((q + 1) / 10));
            for (let q = 0; q < n; q++) {
              if (r(0, 1) < 0.12) continue;                        // a few gone, so it isn't a pattern
              const p = at((q + 0.5) / n);
              lamps.push({ p, h: r(0.84, 1.0), glow: r(0.78, 1.06), seed: r(0, 100) });
            }
          }
        }
      }
      const lampUniforms = (this.uniforms = Object.assign({ uTime: { value: 0 }, uSway: { value: 0 } }, stage.U));
      const lampGeo = new THREE.InstancedBufferGeometry();
      lampGeo.setIndex([0, 1, 2, 2, 1, 3]);
      lampGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
      lampGeo.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(lamps.flatMap(l => l.p)), 3));
      lampGeo.setAttribute('aLamp', new THREE.InstancedBufferAttribute(new Float32Array(lamps.flatMap(l => [l.h, l.glow, l.seed])), 3));
      lampGeo.instanceCount = lamps.length;
      const lampMesh = new THREE.Mesh(lampGeo, new THREE.ShaderMaterial({
        uniforms: lampUniforms, transparent: true, premultipliedAlpha: true, depthWrite: false,
        vertexShader: /* glsl */ `
          attribute vec3 aPos, aLamp;
          uniform float uTime, uSway;
          varying vec2 vP; varying float vSoft, vGlow, vFar;
          const float HALO = 3.6;               // the quad reaches this many lantern half-heights out
          void main() {
            float hh = aLamp.x * 0.5;
            vec4 mv = viewMatrix * vec4(aPos, 1.0);
            float d = -mv.z;
            // swings from the cord: a lean with the wind, and its own slow pendulum
            float a = uSway + (0.025 + abs(uSway) * 0.35) * sin(uTime * (1.5 + 0.02 * aLamp.z) + aLamp.z);
            vec2 q = position.xy * HALO * hh;
            vec2 hang = vec2(sin(a), -cos(a)) * hh * 1.25;
            mv.xy += hang + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
            vP = position.xy * HALO;            // in half-heights
            // the lens: disc radius in screen heights, turned into half-heights here
            float disc = ${lens.APERTURE.toFixed(5)} * abs(d - ${lens.FOCUS.toFixed(2)}) / d;
            vSoft = disc * 2.0 * d / projectionMatrix[1][1] / hh;
            vGlow = aLamp.y * (0.95 + 0.05 * sin(uTime * 2.3 + aLamp.z * 7.0) * sin(uTime * 5.1 + aLamp.z));
            vFar = smoothstep(30.0, 75.0, d);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uLamp;
          varying vec2 vP; varying float vSoft, vGlow, vFar;
          void main() {
            vec2 p = vP;
            float s = max(vSoft, fwidth(p.y) * 0.75);
            // body: a round-shouldered barrel, 0.74 as wide as it is tall, cut flat by its rims
            vec2 b = vec2(p.x / 0.74, p.y);
            float k = pow(pow(abs(b.x), 2.3) + pow(abs(b.y), 2.3), 1.0 / 2.3);
            float body = 1.0 - smoothstep(1.0 - s, 1.0 + s, k);
            float rimY = abs(p.y) - 0.86;
            float rim = (1.0 - smoothstep(-s, s, abs(rimY) - 0.1)) * (1.0 - smoothstep(-s, s, abs(p.x) - 0.40));
            body *= 1.0 - smoothstep(-s, s, rimY);
            // light through paper: hot round the flame, amber, then ember at the shoulders
            float hot = exp(-dot((p - vec2(0.0, -0.12)) * vec2(1.7, 1.15), (p - vec2(0.0, -0.12)) * vec2(1.7, 1.15)));
            vec3 col = mix(vec3(0.74, 0.29, 0.14), vec3(0.98, 0.66, 0.34), smoothstep(0.12, 0.6, hot));
            col = mix(col, vec3(1.0, 0.93, 0.74), smoothstep(0.58, 0.98, hot));
            // bamboo ribs, only while they are wide enough to see
            float ribs = 0.5 + 0.5 * cos(p.y * 22.0);
            col *= 1.0 - 0.16 * ribs * (1.0 - smoothstep(0.06, 0.2, s));
            col = min(col * vGlow, vec3(1.0));
            // what the air round it catches: tight, and gone before the next lantern
            float r = length(p * vec2(1.1, 1.0));
            float halo = 0.26 * exp(-max(r - 0.75, 0.0) * 1.9) * (1.0 - smoothstep(2.4, 3.6, r)) * vGlow;
            float dim = 1.0 - 0.55 * vFar;
            vec3 add = vec3(1.0, 0.52, 0.22) * halo * dim * (1.0 - body);
            vec3 c = mix(col, vec3(0.72, 0.36, 0.2), 0.7 * vFar) * body;    // further off: dimmer and redder, through more air
            c = mix(c, vec3(0.09, 0.05, 0.08), rim * 0.95);
            float a = max(body, rim * 0.95);
            gl_FragColor = vec4(c + add, a) * uLamp;      // the halo only adds light
          }`,
      }));
      lampMesh.frustumCulled = false; lampMesh.renderOrder = -1;
      const cordMesh = new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(cords.flat(), 3)),
        new THREE.ShaderMaterial({
          uniforms: lampUniforms, transparent: true, depthWrite: false,
          vertexShader: `varying float vD; void main() { vec4 mv = viewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
          fragmentShader: `uniform float uLamp; varying float vD; void main() { gl_FragColor = vec4(0.05, 0.05, 0.11, uLamp * 0.75 * (1.0 - smoothstep(30.0, 75.0, vD))); }`,
        }));
      cordMesh.frustumCulled = false; cordMesh.renderOrder = -2;
      stage.scene.add(cordMesh, lampMesh);
    }
    step(dt) {
      const w = this.wind;
      this.uniforms.uTime.value += dt;
      this.uniforms.uSway.value = w.dirX * (0.02 + 0.10 * w.I + 0.12 * w.pressure);
    }
  };
})();
