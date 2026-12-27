import * as THREE from 'three';
import { CELL, CHUNK, GRID } from '../../shared/world.ts';
import { airUniforms, noiseTex } from './atmosphere.ts';
import { surfaceUniforms } from './detail.ts';
import { AURORA } from './firmament.ts';
import { LAYER } from './surface/index.ts';

export const waterMat = new THREE.ShaderMaterial({
  transparent: true,
  // Colour blends as usual, but alpha is written as zero: that is how post.ts knows which pixels are water.
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.ZeroFactor,
  fog: true,
  uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...airUniforms(), uNoise: noiseTex, uSurfA: surfaceUniforms.uSurfA },
  vertexShader: `
    attribute float depth;
    varying float vDepth; varying vec3 vW;
    uniform vec4 skMisc;
    #include <fog_pars_vertex>
    void main() {
      vDepth = depth;
      vec4 w = modelMatrix * vec4(position, 1.0);
      float swell = smoothstep(0.2, 2.0, depth);
      w.y += (sin(w.x * 0.35 + skMisc.y * 1.1) + sin(w.z * 0.27 - skMisc.y * 0.9)) * 0.06 * swell;
      vW = w.xyz;
      vec4 mvPosition = viewMatrix * w;
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    varying float vDepth; varying vec3 vW;
    uniform sampler2D uNoise;
    uniform highp sampler2DArray uSurfA;
    #include <common>
    #include <fog_pars_fragment>
    ${AURORA}
    void main() {
      float t = skMisc.y, night = skMisc.x;
      vec2 p = vW.xz;
      vec3 toEye = cameraPosition - vW;
      float dist = length(toEye);
      vec3 v = toEye / dist;

      // Three sizes of painted ripples sliding across each other: a slow swell,
      // the wavelets you notice, and a fine chop that only shows close by. Far
      // away they flatten out, or the reflections would boil.
      float calm = 1.0 / (1.0 + dist * 0.018);
      const float RIP = ${LAYER.ripple.toFixed(1)};
      vec4 swell = texture(uSurfA, vec3(p / 31.0 + t * vec2(0.011, 0.006), RIP));
      vec4 wave = texture(uSurfA, vec3(p.yx / 9.0 + t * vec2(-0.019, 0.014), RIP));
      vec4 chop = texture(uSurfA, vec3(p / 2.7 + t * vec2(0.031, -0.043), RIP));
      vec2 tilt = ((swell.rg - 0.5) * 2.6 + (wave.gr - 0.5) * 2.2 + (chop.rg - 0.5) * 1.5 * calm) * mix(0.35, 1.0, calm);
      vec3 n = normalize(vec3(tilt.x, 1.0, tilt.y));
      float crest = wave.a * 0.6 + chop.a * 0.4 * calm;

      vec3 light = mix(skSun * 0.7 + skTop * 0.45, vec3(0.16, 0.19, 0.36), night);
      vec3 shallow = vec3(0.16, 0.62, 0.58), deep = vec3(0.015, 0.13, 0.24);
      float murk = 1.0 - exp(-max(vDepth, 0.0) * 0.8);
      vec3 body = mix(shallow, deep, murk) * light;
      // Sun shining through the backs of the waves
      body += shallow * skSun * pow(max(dot(-v, skDir), 0.0), 4.0) * 0.25 * (1.0 - night);

      float facing = max(dot(n, v), 0.0);
      float fres = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
      vec3 r = reflect(-v, n);
      r.y = abs(r.y);
      vec3 sky = skyBase(r);
      if (night > .05 && r.y > .015 && r.y < .98) {
        sky += curtain(normalize(r.xz),r.y,t,0.) * night * .76
          * smoothstep(.015,.17,r.y) * (1. - smoothstep(.68,.98,r.y));
      }
      float cloud = smoothstep(0.52, 0.74, texture2D(uNoise, r.xz / (r.y + 0.25) * 0.11 + t * 0.0006).r);
      sky = mix(sky, mix(skSun * 0.9 + 0.1, vec3(0.1, 0.11, 0.22), night), cloud * 0.45 * smoothstep(0.02, 0.3, r.y));
      vec3 col = mix(body, sky, fres);

      float sd = max(dot(r, skDir), 0.0);
      float glint = pow(sd, 520.0) * 6.0 + pow(sd, 90.0) * 0.16;
      // The tops of the wavelets catch the light as small bright flecks.
      glint += pow(sd, 22.0) * smoothstep(0.35, 0.8, crest) * 0.5 * calm;
      col += skSun * glint * mix(1.0, 0.45, night) * cloudShade(vW);

      // Foam: a ragged line at the shore and thin rings washing in behind it.
      float rag = texture2D(uNoise, p / 7.0 + t * 0.01).r - 0.5;
      float lace = texture2D(uNoise, p / 5.2 - t * vec2(0.008, 0.005)).g;
      float edge = vDepth + rag * 0.42 + sin(t * 0.9 + p.x * 0.12 + p.y * 0.09) * 0.05;
      float foam = (1.0 - smoothstep(0.03, 0.17, edge)) * mix(0.35, 1.0, smoothstep(0.3, 0.6, lace + rag));
      float ring = abs(fract(edge * 1.5 - t * 0.11) - 0.5);
      foam += (1.0 - smoothstep(0.03, 0.1, ring)) * smoothstep(0.35, 0.7, lace) * (1.0 - smoothstep(0.25, 1.5, edge)) * 0.75;
      foam = clamp(foam, 0.0, 1.0) * (1.0 - smoothstep(60.0, 170.0, dist) * 0.6);
      col = mix(col, light * 1.12 + 0.03, foam * 0.85);

      float alpha = mix(0.42, 0.97, 1.0 - exp(-max(vDepth, 0.0) * 1.5));
      alpha = max(max(alpha, fres), foam) * smoothstep(-0.12, 0.05, vDepth);
      gl_FragColor = vec4(col, alpha);
      #include <fog_fragment>
    }`,
});

/** One chunk of water. It uses the ground's own triangles, so the shoreline lands where the land really is. */
export function waterMesh(cx: number, cz: number, heights: Float32Array): THREE.Mesh {
  const pos = new Float32Array(GRID * GRID * 3);
  const depth = new Float32Array(GRID * GRID);
  const idx: number[] = [];
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const v = j * GRID + i;
      pos.set([i * CELL, 0, j * CELL], v * 3);
      depth[v] = -0.12 - heights[v];
      if (i === GRID - 1 || j === GRID - 1) continue;
      // Skip squares that are dry on all sides.
      if (Math.min(heights[v], heights[v + 1], heights[v + GRID], heights[v + GRID + 1]) > 0.3) continue;
      idx.push(v, v + GRID, v + 1, v + GRID + 1, v + 1, v + GRID);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('depth', new THREE.BufferAttribute(depth, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const m = new THREE.Mesh(geo, waterMat);
  m.position.set(cx * CHUNK, -0.12, cz * CHUNK);
  m.renderOrder = 1;
  return m;
}
