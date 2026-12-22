/* RP.GPGPU: ping-pong particle state on the GPU.
   State lives in `count` RGBA float textures of w x h texels (one texel per
   particle). A single fragment pass reads all of them and writes all of them
   through multiple render targets, so every state change is consistent. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});

  const VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

  class GPGPU {
    /**
     * @param {THREE.WebGLRenderer} renderer
     * @param {number} w @param {number} h  texture size
     * @param {string[]} names  sampler names for the previous state, in output order
     * @param {string} frag  GLSL3 fragment shader: reads `names`, writes layout(location=i) outs
     * @param {object} uniforms  extra uniforms (shared objects are fine)
     * @param {Float32Array[]} init  initial RGBA data per state texture
     */
    constructor(renderer, w, h, names, frag, uniforms, init) {
      this.renderer = renderer; this.w = w; this.h = h; this.names = names;
      const count = names.length;
      const opts = {
        type: THREE.FloatType, format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        depthBuffer: false, stencilBuffer: false,
      };
      this.rt = [0, 1].map(() => new THREE.WebGLMultipleRenderTargets(w, h, count, opts));
      this.read = 0;
      this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.scene = new THREE.Scene();
      this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
      this.quad.frustumCulled = false;
      this.scene.add(this.quad);

      for (const n of names) uniforms[n] = { value: null };
      this.material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms, vertexShader: VERT, fragmentShader: frag });

      // seed both targets from the initial data
      const dts = init.map(a => { const t = new THREE.DataTexture(a, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; });
      const cu = {};
      dts.forEach((t, i) => (cu['tIn' + i] = { value: t }));
      const copy = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms: cu, vertexShader: VERT,
        fragmentShader: `precision highp float;\n` +
          dts.map((_, i) => `uniform sampler2D tIn${i};\nlayout(location=${i}) out vec4 o${i};`).join('\n') +
          `\nvoid main() { ivec2 p = ivec2(gl_FragCoord.xy);\n` +
          dts.map((_, i) => `o${i} = texelFetch(tIn${i}, p, 0);`).join('\n') + `\n}`,
      });
      this.quad.material = copy;
      for (const rt of this.rt) this.render(rt);
      copy.dispose(); dts.forEach(t => t.dispose());
      this.quad.material = this.material;
    }

    render(target) {
      const r = this.renderer, prev = r.getRenderTarget();
      r.setRenderTarget(target);
      r.render(this.scene, this.camera);
      r.setRenderTarget(prev);
    }

    step() {
      const src = this.rt[this.read], dst = this.rt[1 - this.read];
      this.names.forEach((n, i) => (this.material.uniforms[n].value = src.texture[i]));
      this.render(dst);
      this.read = 1 - this.read;
    }

    /** Current state textures, in `names` order. */
    get textures() { return this.rt[this.read].texture; }
  }

  /** Static per-particle data (traits) as a float texture. */
  GPGPU.dataTexture = function (arr, w, h) {
    const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  };

  RP.GPGPU = GPGPU;
})();
