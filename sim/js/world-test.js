// Flat test road (milestone 1 / fallback: /sim/?world=test).
import * as THREE from 'three';

export function buildTestWorld(scene) {
  const group = new THREE.Group();
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshLambertMaterial({ color: 0x8fb36a }));
  grass.rotation.x = -Math.PI / 2;
  group.add(grass);

  const L = 700, W = 7;
  const road = new THREE.Mesh(new THREE.PlaneGeometry(L, W), new THREE.MeshLambertMaterial({ color: 0x5d6168 }));
  road.rotation.x = -Math.PI / 2; road.position.set(L / 2 - 100, 0.01, 0);
  group.add(road);
  const cyc = new THREE.Mesh(new THREE.PlaneGeometry(L, 2.6), new THREE.MeshLambertMaterial({ color: 0xb4483b }));
  cyc.rotation.x = -Math.PI / 2; cyc.position.set(L / 2 - 100, 0.012, -6.5);
  group.add(cyc);
  const white = new THREE.MeshBasicMaterial({ color: 0xf2f2f2 });
  for (let x = -100; x < L - 100; x += 9) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.12), white);
    d.rotation.x = -Math.PI / 2; d.position.set(x, 0.02, 0);
    group.add(d);
  }
  const boxMat = new THREE.MeshLambertMaterial({ color: 0xd9cbb5 });
  for (let i = 0; i < 24; i++) {
    const h = 8 + (i % 4) * 3;
    const b = new THREE.Mesh(new THREE.BoxGeometry(20, h, 16), boxMat);
    b.position.set(-80 + i * 28, h / 2, (i % 2 ? 1 : -1) * 22);
    group.add(b);
  }
  const trunk = new THREE.MeshLambertMaterial({ color: 0x6b4f3a }), crown = new THREE.MeshLambertMaterial({ color: 0x4f8a3c, flatShading: true });
  for (let x = -90; x < 560; x += 14) {
    for (const z of [-9.5, 5]) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 2.4, 6), trunk); t.position.set(x, 1.2, z);
      const c = new THREE.Mesh(new THREE.IcosahedronGeometry(2, 0), crown); c.position.set(x, 3.6, z);
      group.add(t, c);
    }
  }
  scene.add(group);
  return {
    group,
    name: 'Test road',
    start: { x: 500, z: 1.7, heading: Math.PI },
    constrain(car) {
      const lim = 5.5;
      if (Math.abs(car.pos.z) > lim) { car.pos.z = Math.sign(car.pos.z) * lim; car.speed *= 0.97; }
      if (car.pos.x < -95) { car.pos.x = -95; car.speed = 0; }
      if (car.pos.x > 595) { car.pos.x = 595; car.speed = 0; }
    },
    heightAt() { return 0; },
    streetAt() { return 'Test road'; },
    update() {},
    dispose() { scene.remove(group); },
  };
}
