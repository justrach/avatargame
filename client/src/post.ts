import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { air } from './atmosphere.ts';
import { surfaceUniforms } from './detail.ts';
import type { Sky } from './sky.ts';
import { LAYER } from './surface/index.ts';

export interface PostQuality {
  /** multisample count for the main picture */
  samples: number;
  /** contact shading in corners and under things */
  ao: boolean;
  /** shafts of light around the sun */
  rays: boolean;
  bloom: boolean;
  /** water mirrors the land, by tracing rays through the finished picture */
  mirror: boolean;
  /** Short screen-space rays towards the sun or moon for contact shadows. */
  trace?: boolean;
}

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) =>
  new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: 'varying vec2 vUv;\n' + fragmentShader, depthTest: false, depthWrite: false, toneMapped: false });

const NOISE = 'float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }';

/** Everything that happens between drawing the world and showing it. */
export class Post {
  readonly hdr: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private q: PostQuality = { samples: 4, ao: true, rays: true, bloom: true, mirror: true };
  private main: THREE.WebGLRenderTarget;
  private mid: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget[];
  private ray: THREE.WebGLRenderTarget[];
  private quad = new FullScreenQuad();
  private bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.34, 0.62, 1.05);
  private white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  private black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  private tmp = new THREE.Vector3();

  private aoMat = pass(
    {
      tDepth: { value: null }, uPx: { value: new THREE.Vector2() }, uLens: { value: new THREE.Vector4() },
      uLight: { value: new THREE.Vector4() }, uAO: { value: true },
    },
    `uniform sampler2D tDepth; uniform vec2 uPx; uniform vec4 uLens; // near, far, 1/P00, 1/P11
    uniform vec4 uLight; // direction in camera space, strength
    uniform bool uAO;
    ${NOISE}
    // Rebuild each point from the middle of a real depth texel. Half-size pixels
    // sit on the line between two of them, where rounding would pick at random.
    vec3 pointAt(ivec2 t, ivec2 size) {
      float z = uLens.x * uLens.y / (uLens.y - texelFetch(tDepth, t, 0).r * (uLens.y - uLens.x));
      return vec3(((vec2(t) + 0.5) / vec2(size) * 2.0 - 1.0) * uLens.zw * z, -z);
    }
    vec3 at(vec2 uv) {
      ivec2 size = textureSize(tDepth, 0);
      return pointAt(clamp(ivec2(uv * vec2(size) + 0.25), ivec2(0), size - 1), size);
    }
    // Trace from the receiver towards the light. The shadow map handles distant
    // blockers. Shorter samples at the origin pick up feet, foliage and trim.
    float contact(vec3 p, vec3 n, float jitter) {
      float facing = dot(n, uLight.xyz);
      float z = -p.z;
      if (facing <= 0.04 || z >= 55.0) return 0.0;
      ivec2 size = textureSize(tDepth, 0);
      float pixel = uPx.y * uLens.w * z;
      float bias = 0.012 + pixel * 0.9;
      vec3 origin = p + n * bias;
      float reach = min(1.8, z * 0.35);
      for (int i = 0; i < 10; i++) {
        float f = (float(i) + 0.3 + 0.7 * jitter) * 0.1;
        vec3 ray = origin + uLight.xyz * (reach * f * (0.4 + f * 0.6));
        if (ray.z >= -uLens.x) break;
        vec2 uv = 0.5 - 0.5 * ray.xy / (ray.z * uLens.zw);
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) break;
        vec3 surface = pointAt(ivec2(uv * vec2(size)), size);
        float gap = surface.z - ray.z;
        // A finite depth slab rejects unrelated foreground silhouettes. Also
        // require the hit to rise clear of the receiver's own tangent plane.
        float thickness = 0.32 + 0.32 * f + pixel;
        if (gap > bias && gap < thickness && dot(n, surface - p) > bias) {
          vec2 edge = min(uv, 1.0 - uv);
          float fade = smoothstep(0.0, 0.035, min(edge.x, edge.y))
            * (1.0 - smoothstep(30.0, 55.0, z)) * (1.0 - smoothstep(0.55, 1.0, f));
          return uLight.w * smoothstep(0.04, 0.45, facing) * fade
            * (1.0 - smoothstep(0.65, 1.0, gap / thickness));
        }
      }
      return 0.0;
    }
    void main() {
      vec3 p = at(vUv);
      float z = -p.z;
      if (z > 95.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
      // Use whichever neighbour is nearer in depth, so edges keep a true normal.
      vec3 l = p - at(vUv - vec2(uPx.x, 0.0)), r = at(vUv + vec2(uPx.x, 0.0)) - p;
      vec3 b = p - at(vUv - vec2(0.0, uPx.y)), t = at(vUv + vec2(0.0, uPx.y)) - p;
      vec3 n = cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t);
      // Clamped neighbours at the edge can coincide with the receiver.
      if (dot(n, n) == 0.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
      n = normalize(n);
      const float R = 1.5;
      float rad = clamp(R / (uLens.w * z) * 0.5, uPx.y * 4.0, 0.16);
      float jitter = ign(gl_FragCoord.xy);
      float spin = jitter * 6.2832;
      vec2 fit = vec2(uPx.x / uPx.y, 1.0) * rad;
      float occ = 0.0;
      if (uAO) for (int i = 0; i < 10; i++) {
        float k = (float(i) + 0.5) / 10.0;
        float a = spin + float(i) * 2.39996;
        vec3 q = at(vUv + vec2(cos(a), sin(a)) * k * fit) - p;
        float d2 = dot(q, q);
        occ += max(0.0, dot(n, q) - 0.012 * z - 0.02) / (d2 + 0.06) * max(0.0, 1.0 - d2 / (R * R * 1.6));
      }
      float ao = 1.0 / (1.0 + occ * 0.34);
      if (uLight.w > 0.0) ao *= 1.0 - contact(p, n, jitter);
      gl_FragColor = vec4(mix(ao, 1.0, smoothstep(45.0, 95.0, z)), z, 0.0, 1.0);
    }`,
  );
  private blurMat = pass(
    { tAO: { value: null }, uPx: { value: new THREE.Vector2() } },
    `uniform sampler2D tAO; uniform vec2 uPx;
    void main() {
      vec2 c = texture2D(tAO, vUv).rg;
      float sum = 0.0, w = 0.0;
      for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) {
        vec2 s = texture2D(tAO, vUv + (vec2(float(x), float(y)) + 0.5) * uPx).rg;
        float k = 1.0 / (0.02 + abs(s.g - c.g) / (c.g * 0.03 + 0.05));
        sum += s.r * k; w += k;
      }
      gl_FragColor = vec4(sum / w, 0.0, 0.0, 1.0);
    }`,
  );
  private rayMat = pass(
    { tSrc: { value: null }, tDepth: { value: null }, uSun: { value: new THREE.Vector2() }, uFirst: { value: 1 }, uStep: { value: 1 } },
    `uniform sampler2D tSrc, tDepth; uniform vec2 uSun; uniform float uFirst, uStep;
    ${NOISE}
    vec3 src(vec2 uv) {
      if (uFirst < 0.5) return texture2D(tSrc, uv).rgb;
      // Only the bright sky close around the sun sends out light.
      vec3 c = max(min(texture2D(tSrc, uv).rgb, vec3(4.0)) - 0.85, 0.0);
      return c * step(0.99999, texture2D(tDepth, uv).r) * smoothstep(0.5, 0.05, distance(uv, uSun));
    }
    void main() {
      vec2 d = (uSun - vUv) * uStep;
      float j = ign(gl_FragCoord.xy);
      vec3 sum = vec3(0.0); float w = 0.0;
      for (int i = 0; i < 10; i++) {
        float k = (float(i) + j) / 10.0;
        float f = 1.0 - k * 0.55;
        sum += src(vUv + d * k) * f; w += f;
      }
      gl_FragColor = vec4(sum / w, 1.0);
    }`,
  );
  private mixMat = pass(
    {
      tMain: { value: null },
      tAO: { value: null },
      tRay: { value: null },
      tDepth: { value: null },
      uSurfA: surfaceUniforms.uSurfA,
      uRay: { value: new THREE.Vector4() },
      uSun: { value: new THREE.Vector2() },
      uLens: { value: new THREE.Vector4() },
      uProj: { value: new THREE.Matrix4() },
      uCam: { value: new THREE.Matrix4() },
      uUp: { value: new THREE.Vector3() },
      uMirror: { value: 0 },
      uTime: { value: 0 },
    },
    `uniform sampler2D tMain, tAO, tRay, tDepth; uniform highp sampler2DArray uSurfA;
    uniform vec4 uRay, uLens; uniform vec2 uSun; uniform mat4 uProj, uCam; uniform vec3 uUp; uniform float uMirror, uTime;
    ${NOISE}
    float deep(vec2 uv) { return uLens.x * uLens.y / (uLens.y - texture2D(tDepth, uv).r * (uLens.y - uLens.x)); }
    // Water mirrors what stands beside it. There is no second view of the world to
    // look into, so a ray is sent from each drop of water, bounced off the
    // surface, and walked across the picture already drawn until it passes
    // behind something. What it meets is what the water shows.
    vec3 mirror(vec3 c, float wet) {
      float z = deep(vUv);
      vec3 p = vec3((vUv * 2.0 - 1.0) * uLens.zw * z, -z);
      vec3 v = normalize(p);
      vec3 d = reflect(v, uUp);
      float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-v, uUp), 0.0), 5.0);
      float weight = wet * clamp(fres * 1.9 + 0.08, 0.0, 0.92) * (1.0 - smoothstep(-0.25, 0.02, d.z));
      if (weight < 0.01) return c;
      // Both ends of the ray on screen. Along it, 1/distance changes evenly, so
      // the ray's distance at any point of the line is known without stepping in 3D.
      vec4 h0 = uProj * vec4(p, 1.0), h1 = uProj * vec4(p + d * 700.0, 1.0);
      float k0 = 1.0 / h0.w, k1 = 1.0 / h1.w;
      vec2 s0 = h0.xy * k0, ds = h1.xy * k1 - s0;
      // How far along the ray stays inside the picture.
      vec2 way = step(0.0, ds) * 2.0 - 1.0;
      vec2 edge = (way - s0) / (max(abs(ds), 1e-6) * way);
      float reach = min(1.0, min(edge.x, edge.y));
      const int STEPS = 40;
      float jit = ign(gl_FragCoord.xy);
      float a = reach * pow(jit / float(STEPS), 1.25), before = 0.0, hit = -1.0, seen = 0.0;
      vec2 at = s0;
      for (int i = 0; i < STEPS; i++) {
        float next = reach * pow((float(i) + 1.0 + jit) / float(STEPS), 1.25);
        float here = 1.0 / mix(k0, k1, a), there = 1.0 / mix(k0, k1, next);
        vec2 s = s0 + ds * a;
        float far = deep(s * 0.5 + 0.5);
        // Something stands here if the ray is behind it now, or will be by the
        // next step: that second case is what keeps thin treetops from being
        // stepped over. It must rise above the water, and the ray must not
        // already be far behind it, which would mean passing behind, not hitting.
        float above = dot(vec3(s * uLens.zw * far, -far) - p, uUp);
        if (above > 0.05 && far < mix(here, there, 0.55) && far > here - max(1.5, (there - here) * 1.6) && far < uLens.y * 0.98) { hit = a; seen = far; at = s; break; }
        before = a; a = next;
      }
      if (hit < 0.0) return c;
      // Slide to where the ray's distance matches what is drawn there.
      for (int i = 0; i < 3; i++) {
        float want = clamp((k0 - 1.0 / seen) / (k0 - k1), before, reach);
        vec2 s = s0 + ds * want;
        float far = deep(s * 0.5 + 0.5);
        if (far > uLens.y * 0.98 || dot(vec3(s * uLens.zw * far, -far) - p, uUp) < 0.05 || abs(far - seen) > max(2.0, seen * 0.2)) break;
        seen = far; at = s;
      }
      vec2 uv = at * 0.5 + 0.5;
      // Ripples bend the picture more the farther away the thing reflected is.
      vec3 w = (uCam * vec4(p, 1.0)).xyz;
      const float RIP = ${LAYER.ripple.toFixed(1)};
      vec2 tilt = (texture(uSurfA, vec3(w.zx / 9.0 + uTime * vec2(-0.019, 0.014), RIP)).gr - 0.5) * 2.2 + (texture(uSurfA, vec3(w.xz / 2.7 + uTime * vec2(0.031, -0.043), RIP)).rg - 0.5) * 1.5 / (1.0 + z * 0.018);
      float run = max(seen - z, 0.0);
      vec2 bent = uv + (vec4(tilt.x, 0.0, tilt.y, 0.0) * uCam).xy * vec2(0.05, 0.11) * run / (run + z) / (1.0 + z * 0.012);
      vec4 got = texture2D(tMain, bent);
      // A bent ray that lands on sky or on the water itself falls back to the straight one.
      if (got.a < 0.99 || texture2D(tDepth, bent).r > 0.99999) got = texture2D(tMain, uv);
      vec2 rim = smoothstep(vec2(0.0), vec2(0.07), uv) * (1.0 - smoothstep(vec2(0.93, 0.9), vec2(1.0), uv));
      return mix(c, min(got.rgb, vec3(5.0)) * 0.92, weight * rim.x * rim.y * step(0.99, got.a));
    }
    void main() {
      vec4 px = texture2D(tMain, vUv);
      vec3 c = px.rgb;
      // The water draws itself with no alpha, which marks it out from everything else.
      if (uMirror > 0.5 && px.a < 0.99) c = mirror(c, 1.0 - px.a);
      float lum = dot(c, vec3(0.25, 0.65, 0.1));
      float ao = mix(texture2D(tAO, vUv).r, 1.0, smoothstep(0.9, 2.0, lum));
      // Corners fall towards a cool violet rather than plain black.
      c *= mix(vec3(0.24, 0.2, 0.34), vec3(1.0), ao);
      c += texture2D(tRay, vUv).rgb * uRay.rgb * uRay.a * exp(-distance(vUv, uSun) * 2.9);
      gl_FragColor = vec4(c, 1.0);
    }`,
  );
  private endMat = pass(
    { tMain: { value: null }, uPx: { value: new THREE.Vector2() }, uSharp: { value: 0.3 }, uNight: { value: 0 } },
    `uniform sampler2D tMain; uniform vec2 uPx; uniform float uSharp, uNight;
    ${NOISE}
    vec3 tone(vec3 c) {
      // Keeps hues true and rolls bright light off gently.
      const float S = 0.7;
      float x = min(c.r, min(c.g, c.b));
      c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
      float peak = max(c.r, max(c.g, c.b));
      if (peak < S) return c;
      float d = 1.0 - S, np = 1.0 - d * d / (peak + d - S);
      c *= np / peak;
      return mix(c, vec3(np), 1.0 - 1.0 / (0.14 * (peak - np) + 1.0));
    }
    void main() {
      vec3 c = texture2D(tMain, vUv).rgb;
      if (uSharp > 0.0) {
        vec3 a = texture2D(tMain, vUv + vec2(uPx.x, 0.0)).rgb + texture2D(tMain, vUv - vec2(uPx.x, 0.0)).rgb + texture2D(tMain, vUv + vec2(0.0, uPx.y)).rgb + texture2D(tMain, vUv - vec2(0.0, uPx.y)).rgb;
        c += clamp((c - a * 0.25) * uSharp, -0.12 * c, 0.12 * c);
      }
      c = max(c, 0.0) * 0.98;
      float l = dot(c, vec3(0.25, 0.65, 0.1));
      c *= mix(vec3(0.93, 0.96, 1.13), vec3(1.035, 1.0, 0.955), smoothstep(0.02, 0.5, l));
      c = tone(c);
      l = dot(c, vec3(0.25, 0.65, 0.1));
      c = max(mix(vec3(l), c, 1.1), 0.0);
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.16);
      vec2 v = (vUv - 0.5) * vec2(1.05, 1.15);
      c *= 1.0 - smoothstep(0.32, 0.95, length(v)) * mix(0.22, 0.4, uNight);
      gl_FragColor = sRGBTransferOETF(vec4(c, 1.0));
      gl_FragColor.rgb += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
    }`,
  );

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, allowHDR = true) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.hdr = allowHDR && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
    if (!this.hdr) this.q = { samples: 0, ao: false, rays: false, bloom: false, mirror: false };
    this.main = this.makeMain(this.q.samples);
    const rt = (type: THREE.TextureDataType, format: THREE.PixelFormat = THREE.RGBAFormat) => new THREE.WebGLRenderTarget(1, 1, { type, format, depthBuffer: false });
    this.mid = rt(THREE.HalfFloatType);
    this.ao = [rt(THREE.HalfFloatType, THREE.RGFormat), rt(THREE.HalfFloatType, THREE.RGFormat)];
    this.ray = [rt(THREE.HalfFloatType), rt(THREE.HalfFloatType)];
    this.white.needsUpdate = this.black.needsUpdate = true;
  }

  private makeMain(samples: number) {
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    return new THREE.WebGLRenderTarget(1, 1, {
      type: this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples, depthTexture,
    });
  }

  setQuality(q: PostQuality) {
    // Half-float AO stores linear distances, which a byte target would clamp.
    // On devices without renderable floats the final colour pass reads RGBA8 directly.
    if (!this.hdr) return;
    if (q.samples !== this.q.samples) {
      this.main.depthTexture?.dispose();
      this.main.dispose();
      this.main = this.makeMain(q.samples);
    }
    this.q = q;
  }

  /** Size in real pixels. */
  setSize(w: number, h: number) {
    const half = (n: number, by: number) => Math.max(1, Math.round(n / by));
    this.main.setSize(w, h);
    this.mid.setSize(w, h);
    for (const t of this.ao) t.setSize(half(w, 2), half(h, 2));
    for (const t of this.ray) t.setSize(half(w, 4), half(h, 4));
    this.bloom.setSize(w, h);
    this.aoMat.uniforms.uPx.value.set(1 / half(w, 2), 1 / half(h, 2));
    this.blurMat.uniforms.uPx.value.set(1 / half(w, 2), 1 / half(h, 2));
    this.endMat.uniforms.uPx.value.set(1 / w, 1 / h);
  }

  private draw(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.quad.render(this.renderer);
  }

  render(sky: Sky) {
    const { renderer, camera, q } = this;
    renderer.setRenderTarget(this.main);
    renderer.render(this.scene, camera);
    let out: THREE.Texture = this.main.texture;

    if (q.ao || q.trace || q.rays || q.bloom || q.mirror) {
      const mix = this.mixMat.uniforms;
      mix.tMain.value = out;
      mix.tAO.value = this.white;
      mix.tRay.value = this.black;
      mix.uMirror.value = q.mirror ? 1 : 0;
      if (q.mirror) {
        const e = camera.projectionMatrix.elements;
        mix.tDepth.value = this.main.depthTexture;
        mix.uLens.value.set(camera.near, camera.far, 1 / e[0], 1 / e[5]);
        mix.uProj.value.copy(camera.projectionMatrix);
        mix.uCam.value.copy(camera.matrixWorld);
        mix.uUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
        mix.uTime.value = air.misc[1];
      }
      if (q.ao || q.trace) {
        const p = camera.projectionMatrix.elements;
        const u = this.aoMat.uniforms;
        u.tDepth.value = this.main.depthTexture;
        u.uLens.value.set(camera.near, camera.far, 1 / p[0], 1 / p[5]);
        u.uAO.value = q.ao;
        if (q.trace) {
          const dir = this.tmp.copy(sky.dir).transformDirection(camera.matrixWorldInverse);
          u.uLight.value.set(dir.x, dir.y, dir.z, 0.46 - 0.23 * sky.night);
        } else u.uLight.value.w = 0;
        this.draw(this.aoMat, this.ao[0]);
        this.blurMat.uniforms.tAO.value = this.ao[0].texture;
        this.draw(this.blurMat, this.ao[1]);
        mix.tAO.value = this.ao[1].texture;
      }
      // Shafts only matter while the light is somewhere near the frame.
      const s = this.tmp.copy(camera.position).addScaledVector(sky.dir, 500).project(camera);
      const off = Math.max(Math.abs(s.x), Math.abs(s.y));
      const seen = s.z < 1 ? Math.max(0, 1 - Math.max(0, off - 0.9) / 0.9) : 0;
      if (q.rays && seen > 0) {
        const r = this.rayMat.uniforms;
        r.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
        r.tDepth.value = this.main.depthTexture;
        for (let i = 0; i < 2; i++) {
          r.uFirst.value = i ? 0 : 1;
          r.uStep.value = i ? 0.14 : 0.85;
          r.tSrc.value = i ? this.ray[0].texture : out;
          this.draw(this.rayMat, this.ray[i]);
        }
        mix.tRay.value = this.ray[1].texture;
        mix.uSun.value.copy(r.uSun.value);
        const low = 1 - Math.min(1, Math.max(0, sky.dir.y - 0.15) / 0.75);
        mix.uRay.value.set(1, 0.86, 0.66, seen * (0.18 + 0.75 * low) * (1 - sky.night * 0.75));
      }
      this.draw(this.mixMat, this.mid);
      if (q.bloom) this.bloom.render(renderer, this.mid, this.mid, 0, false);
      out = this.mid.texture;
    }

    this.endMat.uniforms.tMain.value = out;
    this.endMat.uniforms.uSharp.value = q.ao ? 0.35 : 0;
    this.endMat.uniforms.uNight.value = sky.night;
    this.draw(this.endMat, null);
  }
}
