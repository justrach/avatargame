import * as THREE from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import { Grass } from '../client/src/grass.ts';
import { Terrain } from '../client/src/terrain.ts';
import { CHUNK, GRID, WorldGen } from '../shared/world.ts';

afterEach(() => { vi.restoreAllMocks(); });

const quality = { view: 2, leafy: 2, grass: { dense: 0, reach: 0 } };
const feet = new THREE.Vector3(CHUNK / 2, 0, CHUNK / 2);

test('a quality change keeps nearby ground and water, trims distant trees and updates foliage without moving', () => {
  const scene = new THREE.Scene();
  const gen = new WorldGen(7);
  const heights = vi.spyOn(gen, 'chunkHeights').mockReturnValue(new Float32Array(GRID * GRID).fill(-1));
  vi.spyOn(gen, 'propsIn').mockImplementation((cx, cz) => [
    { type: 'tree', biome: 0, x: cx * CHUNK, z: cz * CHUNK, y: 0, s: 1, rot: 0, r: 1, top: 5 },
  ]);
  const terrain = new Terrain(scene, gen, quality);
  expect(terrain.update(feet, feet, Infinity)).toBe(0);
  const meshes = scene.getObjectsByProperty('isMesh', true) as THREE.Mesh[];
  const ground = meshes.find(m => m.geometry.hasAttribute('land') && m.position.x === 0 && m.position.z === 0)!;
  const water = meshes.find(m => m.geometry.hasAttribute('depth') && m.position.x === 0 && m.position.z === 0)!;
  const outer = meshes.find(m => m.geometry.hasAttribute('land') && m.position.x === 2 * CHUNK)!;
  const trees = meshes.filter((m): m is THREE.InstancedMesh => m instanceof THREE.InstancedMesh);
  const centre = trees.find(t => {
    const matrix = new THREE.Matrix4();
    t.getMatrixAt(0, matrix);
    const { x, z } = new THREE.Vector3().setFromMatrixPosition(matrix);
    return x === 0 && z === 0;
  })!;
  const full = centre.geometry;
  const removed = vi.spyOn(outer.geometry, 'dispose');
  const kept = vi.spyOn(ground.geometry, 'dispose');
  heights.mockClear();

  terrain.setQuality({ ...quality, view: 1, leafy: 0 });
  expect(terrain.update(feet, feet, Infinity)).toBe(0);
  expect(heights).not.toHaveBeenCalled();
  expect(removed).toHaveBeenCalledOnce();
  expect(kept).not.toHaveBeenCalled();
  expect(ground.parent).not.toBeNull();
  expect(water.parent).toBe(ground.parent);
  expect(centre.parent).toBe(ground.parent);
  expect(trees.filter(t => t.parent)).toHaveLength(1);
  expect(centre.geometry).not.toBe(full);

  terrain.setQuality(quality);
  expect(terrain.update(feet, feet, Infinity)).toBe(0);
  expect(centre.geometry).toBe(full);
  expect(scene.getObjectsByProperty('isInstancedMesh', true)).toHaveLength(trees.length);
  terrain.dispose();
  expect(kept).toHaveBeenCalledOnce();
  expect(scene.children).toHaveLength(0);
});

test('a slow grass cell can consume the frame budget before ground building starts', () => {
  const gen = new WorldGen(7);
  const terrain = new Terrain(new THREE.Scene(), gen, { ...quality, view: 0 });
  const heights = vi.spyOn(gen, 'chunkHeights');
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Grass.prototype, 'update').mockImplementationOnce(() => { now += 6; return false; });
  expect(terrain.update(feet, feet, 5)).toBeGreaterThan(0);
  expect(heights).not.toHaveBeenCalled();
  expect(terrain.update(feet, feet, 5)).toBe(0);
  expect(heights).toHaveBeenCalledOnce();
  terrain.dispose();
});

test('new grass already uses the distance limit on its first draw', () => {
  const scene = new THREE.Scene();
  const grass = new Grass(scene, new WorldGen(7), { dense: 100, reach: 26 }, () => 1);
  const camera = new THREE.Vector3(168, 0, 168);
  expect(grass.update(camera, camera, Infinity)).toBe(true);
  const meshes = scene.getObjectsByProperty('isMesh', true) as THREE.Mesh<THREE.InstancedBufferGeometry>[];
  const counts = () => meshes.map(m => m.geometry.instanceCount);
  const initial = counts();
  expect(Math.max(...initial)).toBe(100);
  expect(Math.min(...initial)).toBeLessThan(10);
  grass.update(camera, camera, Infinity);
  expect(counts()).toEqual(initial);
  grass.dispose();
  expect(scene.children).toHaveLength(0);
});
