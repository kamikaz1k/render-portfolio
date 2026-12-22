/* RP.Stage: renderer, camera, sky and ground, eased lighting palettes, the frame
   loop, and pointer gestures that push the wind (drag to blow, tap to whirl).

   A palette ("scene") looks like:
   { label, sky: CSS background, glow: CSS background, fog, ground, groundB,
     light: [r,g,b], ambient: [r,g,b], lightDir: [x,y,z], fogNear, fogFar,
     u: { uMyColor: '#hex' | [r,g,b], uMyNumber: 0.2 } }   // render-specific uniforms
   Every value eases when the scene changes. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});

  function toTarget(v) {
    if (typeof v === 'number') return { num: v };
    if (typeof v === 'string') return { col: new THREE.Color(v) };
    return { col: new THREE.Color().setRGB(v[0], v[1], v[2]) };
  }

  class Stage {
    constructor(o) {
      this.container = o.container;
      this.glow = o.glow;
      this.scenes = o.scenes;
      this.wind = o.wind;
      this.paused = false;
      this.listeners = [];

      const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }));
      if (!r.capabilities.isWebGL2) throw new Error('This render needs WebGL 2.');
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.setClearColor(0x000000, 0);
      this.container.appendChild(r.domElement);

      const cam = o.camera || {};
      this.camCfg = { fov: cam.fov ?? 50, fovPortrait: cam.fovPortrait ?? 66 };
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(this.camCfg.fov, 1, 0.1, 300);
      this.camera.position.fromArray(cam.pos || [0, 3.2, 15]);
      this.camera.lookAt(new THREE.Vector3().fromArray(cam.target || [0, 5, 0]));

      // palette uniforms, shared by every material that wants them
      this.U = {
        uLightDir: { value: new THREE.Vector3(0, 1, 0) },
        uLight: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() },
        uFog: { value: new THREE.Color() }, uFogNear: { value: 14 }, uFogFar: { value: 60 },
        uGround: { value: new THREE.Color() }, uGroundB: { value: new THREE.Color() },
      };
      this.targets = {};
      for (const s of Object.values(this.scenes)) for (const k of Object.keys(s.u || {})) {
        if (!this.U[k]) this.U[k] = { value: typeof s.u[k] === 'number' ? 0 : new THREE.Color() };
      }

      if (o.ground !== false) this.addGround();
      this.resize = this.resize.bind(this);
      window.addEventListener('resize', this.resize);
      this.resize();
      if (o.pointer !== false) this.bindPointer();
    }

    addGround() {
      const mat = new THREE.ShaderMaterial({
        uniforms: this.U,
        vertexShader: `
          varying vec3 vW; varying float vDepth;
          void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vec4 mv = viewMatrix * wp; vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `
          uniform vec3 uGround, uGroundB, uFog; uniform float uFogNear, uFogFar;
          varying vec3 vW; varying float vDepth;
          float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
            return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
          void main() {
            float n = vn(vW.xz * 0.35) * 0.6 + vn(vW.xz * 1.7) * 0.4;
            vec3 c = mix(uGroundB, uGround, n);
            float f = smoothstep(uFogNear * 0.6, uFogFar * 0.9, vDepth);
            gl_FragColor = vec4(mix(c, uFog, f), 1.0);
          }`,
      });
      const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), mat);
      g.rotation.x = -Math.PI / 2;
      this.scene.add(g);
      this.groundMesh = g;
    }

    applyScene(key, instant) {
      const S = this.scenes[key];
      if (!S) return;
      this.sceneKey = key;
      this.container.style.background = S.sky;
      if (this.glow) this.glow.style.background = S.glow || 'none';
      this.fitSky();
      const t = (this.targets = {
        uLight: toTarget(S.light), uAmbient: toTarget(S.ambient),
        uFog: toTarget(S.fog), uGround: toTarget(S.ground), uGroundB: toTarget(S.groundB),
        uFogNear: toTarget(S.fogNear), uFogFar: toTarget(S.fogFar),
      });
      for (const [k, v] of Object.entries(S.u || {})) t[k] = toTarget(v);
      this.lightDirT = new THREE.Vector3().fromArray(S.lightDir).normalize();
      if (instant) this.ease(0, true);
      this.listeners.forEach(f => f(key));
    }

    onScene(f) { this.listeners.push(f); }

    ease(dt, instant) {
      const a = instant ? 1 : 1 - Math.exp(-dt * 1.5);
      for (const [k, t] of Object.entries(this.targets)) {
        const u = this.U[k];
        if (t.col) u.value.lerp(t.col, a); else u.value += (t.num - u.value) * a;
      }
      if (this.lightDirT) this.U.uLightDir.value.lerp(this.lightDirT, a).normalize();
    }

    resize() {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.fov = this.camera.aspect < 1 ? this.camCfg.fovPortrait : this.camCfg.fov;
      this.camera.updateProjectionMatrix();
      this.fitSky();
    }

    /** Scenes grade their sky to meet the ground's fog at the horizon as it sits on a landscape
        screen. The portrait lens is wider and puts it higher, so scale the sky to match. */
    fitSky() {
      this.camera.updateMatrixWorld();
      const e = this.camera.matrixWorldInverse.elements;
      const tilt = -e[6] / e[5], half = f => Math.tan(f * Math.PI / 360);         // slope of the view, up
      const at = f => 0.5 + 0.5 * Math.abs(tilt) / half(f);
      const size = `100% ${(at(this.camera.fov) / at(this.camCfg.fov) * 100).toFixed(2)}%`;
      for (const el of [this.container, this.glow]) if (el) { el.style.backgroundSize = size; el.style.backgroundRepeat = 'no-repeat'; }
    }

    bindPointer() {
      const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), hit = new THREE.Vector3();
      const el = this.container;
      const worldAt = e => {
        const r = this.renderer.domElement.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, this.camera);
        return ray.ray.intersectPlane(plane, hit) ? hit.clone() : null;
      };
      let drag = null;
      el.addEventListener('pointerdown', e => {
        const p = worldAt(e); if (!p) return;
        el.setPointerCapture(e.pointerId);
        drag = { sx: e.clientX, sy: e.clientY, t0: performance.now(), last: p, lt: performance.now(), moved: 0 };
      });
      el.addEventListener('pointermove', e => {
        if (!drag) return;
        const now = performance.now();
        drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
        if (now - drag.lt < 28) return;
        const p = worldAt(e); if (!p) return;
        const dt = (now - drag.lt) / 1000;
        let vx = (p.x - drag.last.x) / dt, vy = (p.y - drag.last.y) / dt;
        const sp = Math.hypot(vx, vy), cap = 16;
        if (sp > cap) { vx *= cap / sp; vy *= cap / sp; }
        if (sp > 0.5) this.wind.blow(p.x, p.y, 0, vx * 0.9, vy * 0.9, -sp * 0.05);
        drag.last = p; drag.lt = now;
      });
      el.addEventListener('pointerup', e => {
        if (drag && drag.moved < 8 && performance.now() - drag.t0 < 350) {
          const p = worldAt(e);
          if (p) this.wind.whirl(p.x, p.y, 0);
        }
        drag = null;
      });
      el.addEventListener('pointercancel', () => { drag = null; });
    }

    /** update(dt) runs every unpaused frame before rendering. */
    start(update) {
      let last = performance.now();
      const frame = now => {
        requestAnimationFrame(frame);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        this.ease(dt);
        if (!this.paused) update(dt);
        this.renderer.render(this.scene, this.camera);
      };
      requestAnimationFrame(frame);
    }
  }

  RP.Stage = Stage;
})();
