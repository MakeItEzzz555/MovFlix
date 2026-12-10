/*
 * AnimatedGradient: a vanilla-JS port of the React <AnimatedGradient> WebGL2 component.
 *
 * Same fragment shader, same presets and same parameter mapping as the React version, so
 * any preset or custom config from that component renders identically here. Differences are
 * for this site only:
 *   - no React: `new AnimatedGradient(container, { config, noise })`
 *   - colors can change at runtime (setColors) and glide to the new value instead of jumping
 *   - the loop pauses while the canvas is off screen, the tab is hidden, or setPaused(true)
 *   - prefers-reduced-motion draws one still frame and only redraws when colors change
 *   - the canvas renders at a reduced resolution (the image is soft, so this is invisible) and
 *     the shader is told the matching pixel ratio, so the pattern scale is unchanged
 *   - the frame rate is capped (default 30fps): a background never needs 120fps
 */
(() => {
  const PatternShapes = { Checks: 0, Stripes: 1, Edge: 2 };

  const presets = {
    Prism: { color1: '#050505', color2: '#66B3FF', color3: '#FFFFFF', rotation: -50, proportion: 1, scale: 0.01, speed: 30, distortion: 0, swirl: 50, swirlIterations: 16, softness: 47, offset: -299, shape: 'Checks', shapeSize: 45 },
    Lava: { color1: '#FF9F21', color2: '#FF0303', color3: '#000000', rotation: 114, proportion: 100, scale: 0.52, speed: 30, distortion: 7, swirl: 18, swirlIterations: 20, softness: 100, offset: 717, shape: 'Edge', shapeSize: 12 },
    Plasma: { color1: '#B566FF', color2: '#000000', color3: '#000000', rotation: 0, proportion: 63, scale: 0.75, speed: 30, distortion: 5, swirl: 61, swirlIterations: 5, softness: 100, offset: -168, shape: 'Checks', shapeSize: 28 },
    Pulse: { color1: '#66FF85', color2: '#000000', color3: '#000000', rotation: -167, proportion: 92, scale: 0, speed: 20, distortion: 54, swirl: 75, swirlIterations: 3, softness: 28, offset: -813, shape: 'Checks', shapeSize: 79 },
    Vortex: { color1: '#000000', color2: '#FFFFFF', color3: '#000000', rotation: 50, proportion: 41, scale: 0.4, speed: 20, distortion: 0, swirl: 100, swirlIterations: 3, softness: 5, offset: -744, shape: 'Stripes', shapeSize: 80 },
    Mist: { color1: '#050505', color2: '#FF66B8', color3: '#050505', rotation: 0, proportion: 33, scale: 0.48, speed: 39, distortion: 4, swirl: 65, swirlIterations: 5, softness: 100, offset: -235, shape: 'Edge', shapeSize: 48 },
  };

  // Same defaults as the React component's custom branch.
  const resolveParams = (config = { preset: 'Prism' }) => {
    if (config.preset === 'custom') {
      return {
        color1: config.color1,
        color2: config.color2,
        color3: config.color3,
        rotation: config.rotation ?? 0,
        proportion: config.proportion ?? 35,
        scale: config.scale ?? 1,
        speed: config.speed ?? 25,
        distortion: config.distortion ?? 12,
        swirl: config.swirl ?? 80,
        swirlIterations: config.swirlIterations ?? 10,
        softness: config.softness ?? 100,
        offset: config.offset ?? 0,
        shape: config.shape ?? 'Checks',
        shapeSize: config.shapeSize ?? 10,
      };
    }
    const preset = presets[config.preset] || presets.Prism;
    return { ...preset, speed: config.speed ?? preset.speed };
  };

  const VERTEX_SHADER = `#version 300 es
  in vec4 a_position;
  void main() {
    gl_Position = a_position;
  }`;

  const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_time;
uniform float u_pixelRatio;
uniform vec2 u_resolution;

uniform float u_scale;
uniform float u_rotation;
uniform vec4 u_color1;
uniform vec4 u_color2;
uniform vec4 u_color3;
uniform float u_proportion;
uniform float u_softness;
uniform float u_shape;
uniform float u_shapeScale;
uniform float u_distortion;
uniform float u_swirl;
uniform float u_swirlIterations;

out vec4 fragColor;

#define TWO_PI 6.28318530718
#define PI 3.14159265358979323846

vec2 rotate(vec2 uv, float th) {
  return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv;
}

float random(vec2 st) {
  return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123);
}

float noise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = random(i);
  float b = random(i + vec2(1.0, 0.0));
  float c = random(i + vec2(0.0, 1.0));
  float d = random(i + vec2(1.0, 1.0));

  vec2 u = f * f * (3.0 - 2.0 * f);

  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}

vec4 blend_colors(vec4 c1, vec4 c2, vec4 c3, float mixer, float edgesWidth, float edge_blur) {
    vec3 color1 = c1.rgb * c1.a;
    vec3 color2 = c2.rgb * c2.a;
    vec3 color3 = c3.rgb * c3.a;

    float r1 = smoothstep(.0 + .35 * edgesWidth, .7 - .35 * edgesWidth + .5 * edge_blur, mixer);
    float r2 = smoothstep(.3 + .35 * edgesWidth, 1. - .35 * edgesWidth + edge_blur, mixer);

    vec3 blended_color_2 = mix(color1, color2, r1);
    float blended_opacity_2 = mix(c1.a, c2.a, r1);

    vec3 c = mix(blended_color_2, color3, r2);
    float o = mix(blended_opacity_2, c3.a, r2);
    return vec4(c, o);
}

void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution.xy;

    float t = .5 * u_time;

    float noise_scale = .0005 + .006 * u_scale;

    uv -= .5;
    uv *= (noise_scale * u_resolution);
    uv = rotate(uv, u_rotation * .5 * PI);
    uv /= u_pixelRatio;
    uv += .5;

    float n1 = noise(uv * 1. + t);
    float n2 = noise(uv * 2. - t);
    float angle = n1 * TWO_PI;
    uv.x += 4. * u_distortion * n2 * cos(angle);
    uv.y += 4. * u_distortion * n2 * sin(angle);

    float iterations_number = ceil(clamp(u_swirlIterations, 1., 30.));
    for (float i = 1.; i <= iterations_number; i++) {
        uv.x += clamp(u_swirl, 0., 2.) / i * cos(t + i * 1.5 * uv.y);
        uv.y += clamp(u_swirl, 0., 2.) / i * cos(t + i * 1. * uv.x);
    }

    float proportion = clamp(u_proportion, 0., 1.);

    float shape = 0.;
    float mixer = 0.;
    if (u_shape < .5) {
      vec2 checks_shape_uv = uv * (.5 + 3.5 * u_shapeScale);
      shape = .5 + .5 * sin(checks_shape_uv.x) * cos(checks_shape_uv.y);
      mixer = shape + .48 * sign(proportion - .5) * pow(abs(proportion - .5), .5);
    } else if (u_shape < 1.5) {
      vec2 stripes_shape_uv = uv * (.25 + 3. * u_shapeScale);
      float f = fract(stripes_shape_uv.y);
      shape = smoothstep(.0, .55, f) * smoothstep(1., .45, f);
      mixer = shape + .48 * sign(proportion - .5) * pow(abs(proportion - .5), .5);
    } else {
      float sh = 1. - uv.y;
      sh -= .5;
      sh /= (noise_scale * u_resolution.y);
      sh += .5;
      float shape_scaling = .2 * (1. - u_shapeScale);
      shape = smoothstep(.45 - shape_scaling, .55 + shape_scaling, sh + .3 * (proportion - .5));
      mixer = shape;
    }

    vec4 color_mix = blend_colors(u_color1, u_color2, u_color3, mixer, 1. - clamp(u_softness, 0., 1.), .01 + .01 * u_scale);

    fragColor = vec4(color_mix.rgb, color_mix.a);
}
`;

  const NOISE_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwBAMAAAClLOS0AAAAElBMVEUAAAAAAAAAAAAAAAAAAAAAAADgKxmiAAAABnRSTlMCCgkGBAVJOAVJAAAASklEQVQ4y2NgGAWjYBSMglEwCgY/YGRgZBQUYmJiZGQEkYwMjIyMgoKCjIyMIJKBgRFIMjIyAklGRkYGRkFBYEcwMDIyMjAOUQAA1I4HwVwZAkYAAAAASUVORK5CYII=';

  function hslToRgb(h, s, l) {
    if (s === 0) return [l, l, l];
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
  }

  function hexToRgba(input) {
    const hex = String(input || '').trim();
    let r = 0, g = 0, b = 0, a = 1;
    if (hex.startsWith('rgba(')) {
      const parts = hex.slice(5, -1).split(',');
      r = parseInt(parts[0]) / 255; g = parseInt(parts[1]) / 255; b = parseInt(parts[2]) / 255; a = parseFloat(parts[3]);
    } else if (hex.startsWith('rgb(')) {
      const parts = hex.slice(4, -1).split(',');
      r = parseInt(parts[0]) / 255; g = parseInt(parts[1]) / 255; b = parseInt(parts[2]) / 255;
    } else if (hex.startsWith('hsla(') || hex.startsWith('hsl(')) {
      const isHsla = hex.startsWith('hsla(');
      const parts = hex.slice(isHsla ? 5 : 4, -1).split(',');
      a = isHsla ? parseFloat(parts[3]) : 1;
      [r, g, b] = hslToRgb(parseFloat(parts[0]) / 360, parseFloat(parts[1]) / 100, parseFloat(parts[2]) / 100);
    } else if (hex.startsWith('#')) {
      const c = hex.slice(1);
      if (c.length === 3) {
        r = parseInt(c[0] + c[0], 16) / 255; g = parseInt(c[1] + c[1], 16) / 255; b = parseInt(c[2] + c[2], 16) / 255;
      } else if (c.length >= 6) {
        r = parseInt(c.slice(0, 2), 16) / 255; g = parseInt(c.slice(2, 4), 16) / 255; b = parseInt(c.slice(4, 6), 16) / 255;
        if (c.length === 8) a = parseInt(c.slice(6, 8), 16) / 255;
      }
    }
    return [r, g, b, a];
  }

  class AnimatedGradient {
    /**
     * @param {HTMLElement} container  positioned element the canvas fills
     * @param {object} options
     *   config        same shape as the React prop: { preset } or { preset: 'custom', color1..3, ... }
     *   noise         { opacity, scale } grain overlay, as in the React prop
     *   resolution    render scale vs CSS pixels (default 0.5; the gradient is soft so this is invisible)
     *   maxFps        frame cap (default 30)
     *   transitionMs  how long a color change takes (default 700)
     */
    constructor(container, options = {}) {
      this.container = container;
      this.params = resolveParams(options.config);
      this.resolution = options.resolution ?? 0.5;
      this.frameInterval = 1000 / (options.maxFps ?? 30);
      this.transitionMs = options.transitionMs ?? 700;
      this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      this.colors = [this.params.color1, this.params.color2, this.params.color3].map(hexToRgba);
      this.fromColors = this.colors.map((c) => c.slice());
      this.toColors = this.colors.map((c) => c.slice());
      this.colorStart = 0;
      this.visible = true;
      this.paused = false;
      this.frameId = null;
      this.lastFrame = 0;
      this.elapsed = 0; // animation clock in seconds; only advances while running
      this.ok = this.#setup(options.noise);
    }

    #setup(noise) {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'display:block;width:100%;height:100%;';
      canvas.setAttribute('aria-hidden', 'true');
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' });
      if (!gl) return false; // caller keeps its CSS background

      const compile = (type, src) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          console.warn('AnimatedGradient shader error:', gl.getShaderInfoLog(shader));
        }
        return shader;
      };
      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      const program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(program, 'a_position');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const names = ['u_time', 'u_resolution', 'u_pixelRatio', 'u_scale', 'u_rotation', 'u_color1', 'u_color2', 'u_color3', 'u_proportion', 'u_softness', 'u_shape', 'u_shapeScale', 'u_distortion', 'u_swirl', 'u_swirlIterations'];
      this.u = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]));
      Object.assign(this, { canvas, gl, program, vs, fs, buffer });

      this.container.appendChild(canvas);
      if (noise && noise.opacity > 0) {
        const grain = document.createElement('div');
        grain.style.cssText = `position:absolute;inset:0;background-image:url("${NOISE_PNG}");background-size:${(noise.scale ?? 1) * 200}px;background-repeat:repeat;opacity:${noise.opacity / 2};pointer-events:none;`;
        this.container.appendChild(grain);
        this.grain = grain;
      }

      this.#applyStaticUniforms();
      this.#resize();
      this.resizeObserver = new ResizeObserver(() => { this.#resize(); this.#drawIfStill(); });
      this.resizeObserver.observe(this.container);

      this.intersection = new IntersectionObserver(([entry]) => {
        this.visible = entry.isIntersecting;
        this.#sync();
      });
      this.intersection.observe(this.container);

      this.onVisibility = () => this.#sync();
      document.addEventListener('visibilitychange', this.onVisibility);
      this.onMotionChange = () => this.#sync();
      this.reducedMotion?.addEventListener?.('change', this.onMotionChange);

      this.#draw();
      this.#sync();
      return true;
    }

    #applyStaticUniforms() {
      const { gl, u, params: p } = this;
      gl.uniform1f(u.u_scale, p.scale);
      gl.uniform1f(u.u_rotation, (p.rotation * Math.PI) / 180);
      gl.uniform1f(u.u_proportion, p.proportion / 100);
      gl.uniform1f(u.u_softness, p.softness / 100);
      gl.uniform1f(u.u_shape, PatternShapes[p.shape] ?? 0);
      gl.uniform1f(u.u_shapeScale, p.shapeSize / 100);
      gl.uniform1f(u.u_distortion, p.distortion / 50);
      gl.uniform1f(u.u_swirl, p.swirl / 100);
      gl.uniform1f(u.u_swirlIterations, p.swirl === 0 ? 0 : p.swirlIterations);
    }

    #pixelRatio() {
      // Effective device pixels per CSS pixel the canvas is rendered at.
      return Math.min(window.devicePixelRatio || 1, 2) * this.resolution;
    }

    #resize() {
      const ratio = this.#pixelRatio();
      const w = Math.max(1, Math.round(this.container.clientWidth * ratio));
      const h = Math.max(1, Math.round(this.container.clientHeight * ratio));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.gl.viewport(0, 0, w, h);
      }
    }

    #shouldAnimate() {
      return this.visible && !this.paused && document.visibilityState !== 'hidden' && !this.reducedMotion?.matches;
    }

    #sync() {
      if (this.#shouldAnimate()) {
        if (this.frameId === null) {
          this.lastFrame = performance.now();
          this.frameId = requestAnimationFrame(this.#tick);
        }
      } else {
        if (this.frameId !== null) cancelAnimationFrame(this.frameId);
        this.frameId = null;
        this.#drawIfStill();
      }
    }

    #drawIfStill() {
      if (this.frameId === null && this.gl) this.#draw();
    }

    #tick = (now) => {
      this.frameId = requestAnimationFrame(this.#tick);
      const delta = now - this.lastFrame;
      if (delta < this.frameInterval - 1) return;
      this.lastFrame = now;
      this.elapsed += Math.min(delta, 100) / 1000; // no jump after a long pause
      this.#draw(now);
    };

    #draw(now = performance.now()) {
      const { gl, u, params: p } = this;
      const speed = (p.speed / 100) * 5;
      gl.uniform1f(u.u_time, this.elapsed * speed + p.offset * 0.01);
      gl.uniform2f(u.u_resolution, this.canvas.width, this.canvas.height);
      gl.uniform1f(u.u_pixelRatio, this.#pixelRatio());

      // Color glide (ease-out cubic). With reduced motion the change is immediate.
      const t = this.reducedMotion?.matches || !this.transitionMs
        ? 1
        : Math.min(1, (now - this.colorStart) / this.transitionMs);
      const k = 1 - Math.pow(1 - t, 3);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 4; j++) {
          this.colors[i][j] = this.fromColors[i][j] + (this.toColors[i][j] - this.fromColors[i][j]) * k;
        }
      }
      const [c1, c2, c3] = this.colors;
      gl.uniform4f(u.u_color1, c1[0], c1[1], c1[2], c1[3]);
      gl.uniform4f(u.u_color2, c2[0], c2[1], c2[2], c2[3]);
      gl.uniform4f(u.u_color3, c3[0], c3[1], c3[2], c3[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // A still canvas (reduced motion / hidden) still needs to finish a color glide.
      if (t < 1 && this.frameId === null && !this.reducedMotion?.matches) {
        requestAnimationFrame((n) => this.#drawIfStill(n));
      }
    }

    /** Stop the loop while something opaque covers the canvas (e.g. a full-screen overlay). */
    setPaused(paused) {
      if (!this.ok) return;
      this.paused = Boolean(paused);
      this.#sync();
    }

    /** Change any of the three colors; omitted ones keep their current target. */
    setColors({ color1, color2, color3 } = {}) {
      if (!this.ok) return;
      this.fromColors = this.colors.map((c) => c.slice());
      const next = [color1, color2, color3];
      this.toColors = this.toColors.map((c, i) => (next[i] ? hexToRgba(next[i]) : c.slice()));
      this.colorStart = performance.now();
      this.#drawIfStill();
    }

    destroy() {
      if (!this.ok) return;
      if (this.frameId !== null) cancelAnimationFrame(this.frameId);
      this.resizeObserver.disconnect();
      this.intersection.disconnect();
      document.removeEventListener('visibilitychange', this.onVisibility);
      this.reducedMotion?.removeEventListener?.('change', this.onMotionChange);
      const { gl } = this;
      gl.deleteProgram(this.program);
      gl.deleteShader(this.vs);
      gl.deleteShader(this.fs);
      gl.deleteBuffer(this.buffer);
      this.canvas.remove();
      this.grain?.remove();
    }
  }

  AnimatedGradient.presets = presets;
  AnimatedGradient.hexToRgba = hexToRgba;
  window.AnimatedGradient = AnimatedGradient;
})();
