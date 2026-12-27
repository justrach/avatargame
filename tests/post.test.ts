import { expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { Post, type PostQuality } from '../client/src/post.ts';
import type { Sky } from '../client/src/sky.ts';

// Use real Three cameras, render targets and fullscreen passes without a window.
vi.mock('../client/src/detail.ts', () => ({ surfaceUniforms: { uSurfA: { value: null } } }));
vi.mock('../client/src/atmosphere.ts', () => ({ air: { misc: new Float32Array(4) } }));

function setup(extension: string | null = 'EXT_color_buffer_float', allowHDR = true) {
  const camera = new THREE.PerspectiveCamera(62, 801 / 605, 0.15, 2600);
  camera.position.set(4, 7, -3);
  camera.lookAt(1, 2, 5);
  camera.updateMatrixWorld();
  const sky = { dir: new THREE.Vector3(1, 1, 0).normalize(), night: 0 } as Sky;
  const dest: (THREE.WebGLRenderTarget | null)[] = [];
  const lights: THREE.Vector4[] = [];
  const renderer = {
    extensions: { has: (name: string) => name === extension },
    setRenderTarget(t: THREE.WebGLRenderTarget | null) { dest.push(t); },
    render(obj: THREE.Scene | THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>) {
      if (obj instanceof THREE.Mesh && obj.material.uniforms.uLight)
        lights.push(obj.material.uniforms.uLight.value.clone());
    },
  } as unknown as THREE.WebGLRenderer;
  const post = new Post(renderer, new THREE.Scene(), camera, allowHDR);
  function draw(overrides: Partial<PostQuality>) {
    dest.length = lights.length = 0;
    post.setQuality({ ao: false, trace: false, rays: false, mirror: false, samples: 0, bloom: false, ...overrides });
    post.setSize(801, 605);
    post.render(sky);
    return lights[0];
  }
  return { camera, sky, dest, post, draw };
}

test('Lite keeps the byte target even with HDR support and a saved tracing override', () => {
  const { post, dest, draw } = setup('EXT_color_buffer_float', false);
  expect(post.hdr).toBe(false);
  draw({ trace: true, mirror: true, samples: 4, bloom: true });
  expect(dest).toHaveLength(2);
  expect(dest[0]?.texture.type).toBe(THREE.UnsignedByteType);
  expect(dest[0]?.samples).toBe(0);
});

test('contact rays follow the light in view space and reuse the half-resolution AO buffers', () => {
  const { camera, sky, dest, post, draw } = setup();
  expect(post.hdr).toBe(true);
  const morning = draw({ trace: true, ao: true });
  const dir = sky.dir.clone().transformDirection(camera.matrixWorldInverse);
  expect(morning.toArray().slice(0, 3)).toEqual(dir.toArray());
  expect(morning.w).toBeGreaterThan(0);
  expect(dest[0]?.texture.type).toBe(THREE.HalfFloatType);
  expect(dest[1]).toMatchObject({ width: 401, height: 303 });
  const buffers = [...dest];
  sky.night = 1;
  sky.dir.x *= -1;
  const moon = draw({ trace: true });
  expect(moon.x).not.toBe(morning.x);
  expect(moon.w).toBeGreaterThan(0);
  expect(moon.w).toBeLessThan(morning.w);
  expect(draw({ ao: true }).w).toBe(0);
  expect(dest).toHaveLength(buffers.length);
  dest.forEach((target, i) => expect(target).toBe(buffers[i]));
  expect(draw({})).toBeUndefined();
  expect(dest).toHaveLength(2);
});

test('half-float alone supports tracing, while RGBA8 skips all float passes', () => {
  expect(setup('EXT_color_buffer_half_float').draw({ trace: true }).w).toBeGreaterThan(0);
  const { post, draw, dest } = setup(null);
  expect(post.hdr).toBe(false);
  const high = { samples: 4, trace: true, ao: true, rays: true, mirror: true, bloom: true };
  expect(draw(high)).toBeUndefined();
  expect(dest).toHaveLength(2);
  expect(dest[0]?.texture.type).toBe(THREE.UnsignedByteType);
  expect(dest[0]?.samples).toBe(0);
  expect(dest[1]).toBeNull();
});
