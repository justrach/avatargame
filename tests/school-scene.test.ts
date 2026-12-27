import { expect, test } from 'vitest';
import { Color, InstancedMesh, PerspectiveCamera, Vector3 } from 'three';
import { frameSchool, MoonGate } from '../client/src/school-scene.ts';
import { HEARTH_Y } from '../shared/world.ts';

test('the hat and the Straw Wick stay apart in portrait, landscape and desktop framing', () => {
  for (const [w, h] of [[375, 812], [390, 844], [320, 640], [768, 1024], [844, 390], [1920, 1080]]) {
    const camera = new PerspectiveCamera(w < h ? 76 : 62, w / h, .15, 2600);
    const pos = new Vector3(0, HEARTH_Y, -18);
    frameSchool(camera, pos);
    const at = (x: number, y: number, z: number) => new Vector3(x, HEARTH_Y + y, z).project(camera);
    const brim = at(1, 1.87, -18);
    const target = at(-.5, 1.85, -26);
    expect(brim.x).toBeLessThan(target.x);
    expect(at(0, 0, -18).y).toBeGreaterThan(-.6);
    expect(at(0, 4.2, -26.8).y).toBeLessThan(.56);
    expect(at(2.45, 1.45, -26.8).x).toBeLessThan(1);
  }
});

test('one lamp lights per reaction up to five, reusing the same two draws', () => {
  const gate = new MoonGate();
  expect(gate.root.children).toHaveLength(2);
  const lamps = gate.root.children[1] as InstancedMesh;
  for (const streak of [0, 1, 3, 5, 12, 0]) {
    gate.light(streak);
    for (let i = 0; i < 5; i++) {
      const color = new Color();
      lamps.getColorAt(i, color);
      expect(color.r > 1).toBe(i < streak);
    }
  }
});
