import * as THREE from 'three';

/**
 * Builds a barebones low-poly semi-voxel torch with a warm flickering PointLight
 * and a few tiny rising ember voxels. Used by both local player and co-op partner.
 */
export function createTorch({ isLocal = true } = {}) {
  const group = new THREE.Group();

  // Wooden handle
  const handleGeo = new THREE.BoxGeometry(0.065, 0.44, 0.065);
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x4b311e,
    flatShading: true,
    roughness: 0.95,
  });
  const handle = new THREE.Mesh(handleGeo, handleMat);
  handle.position.y = 0;
  group.add(handle);

  // Iron band near top
  const collarGeo = new THREE.BoxGeometry(0.088, 0.06, 0.088);
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x2a2b30,
    flatShading: true,
    roughness: 0.7,
    metalness: 0.4,
  });
  const collar = new THREE.Mesh(collarGeo, collarMat);
  collar.position.y = 0.21;
  group.add(collar);

  // Glowing low-poly flame core (faceted octahedron)
  const flameGeo = new THREE.OctahedronGeometry(0.075, 0);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
  });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.scale.set(0.8, 1.35, 0.8);
  flame.position.y = 0.31;
  group.add(flame);

  // Inner bright tip
  const coreGeo = new THREE.BoxGeometry(0.045, 0.065, 0.045);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff0b8 });
  const core = new THREE.Mesh(coreGeo, coreMat);
  core.position.y = 0.29;
  group.add(core);

  // Tiny floating voxel embers
  const emberCount = 5;
  const emberGeo = new THREE.BoxGeometry(0.018, 0.018, 0.018);
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xff9436 });
  const embers = [];
  for (let i = 0; i < emberCount; i++) {
    const mesh = new THREE.Mesh(emberGeo, emberMat);
    const phase = (i / emberCount) * Math.PI * 2;
    group.add(mesh);
    embers.push({
      mesh,
      phase,
      driftX: (Math.sin(i * 4.1) * 0.05),
      driftZ: (Math.cos(i * 2.7) * 0.05),
    });
  }

  // Warm flickering PointLight (physical decay so distant cave vanishes into darkness)
  const baseIntensity = isLocal ? 14 : 12;
  const light = new THREE.PointLight(0xff8c38, baseIntensity, 16, 1.85);
  light.position.set(0, 0.36, 0);
  group.add(light);

  // Randomize flicker phase per torch so two players' torches don't flicker identically
  const offset = Math.random() * 100;

  function update(elapsed) {
    const t = elapsed + offset;
    const flicker =
      Math.sin(t * 7.3) * 0.07
      + Math.sin(t * 17.1) * 0.045
      + Math.sin(t * 29.7) * 0.025;

    light.intensity = baseIntensity * (1 + flicker);
    light.position.x = Math.sin(t * 13.4) * 0.014;
    light.position.z = Math.cos(t * 11.2) * 0.014;

    // Subtle flame pulse
    const scaleY = 1.28 + flicker * 1.4;
    flame.scale.set(0.78 - flicker * 0.3, scaleY, 0.78 - flicker * 0.3);
    flame.rotation.y = t * 1.5;

    // Rising voxel embers
    for (const e of embers) {
      const cycle = ((t * 0.85 + e.phase) % 1 + 1) % 1;
      e.mesh.position.set(
        e.driftX * cycle + Math.sin(t * 5 + e.phase) * 0.015,
        0.31 + cycle * 0.32,
        e.driftZ * cycle + Math.cos(t * 4 + e.phase) * 0.015
      );
      const s = 1 - cycle * 0.85;
      e.mesh.scale.setScalar(s);
    }
  }

  return { group, light, update };
}
