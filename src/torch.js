import * as THREE from 'three';

/**
 * Barebones low-poly semi-voxel torch with a warm flickering PointLight
 * and tiny rising ember voxels.
 * Note: For held & world torches, light position can be safely clamped in world-space
 * so it never clips inside terrain geometry.
 */
export function createTorch({ isLocal = true, isWorld = false } = {}) {
  const group = new THREE.Group();

  // Wooden handle
  const handleGeo = new THREE.BoxGeometry(0.065, 0.44, 0.065);
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x4b311e,
    flatShading: true,
    roughness: 0.95,
  });
  const handle = new THREE.Mesh(handleGeo, handleMat);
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

  // Glowing low-poly flame
  const flameGeo = new THREE.OctahedronGeometry(0.075, 0);
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.scale.set(0.8, 1.35, 0.8);
  flame.position.y = 0.31;
  group.add(flame);

  // Bright core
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
      driftX: Math.sin(i * 4.1) * 0.05,
      driftZ: Math.cos(i * 2.7) * 0.05,
    });
  }

  // Warm flickering PointLight (pulled back from walls on held & remote torches to prevent clipping)
  const baseIntensity = isLocal ? 14 : (isWorld ? 13.5 : 12);
  const light = new THREE.PointLight(0xff8c38, baseIntensity, 16, 1.85);
  if (isLocal) {
    light.position.set(-0.18, 0.30, 0.34);
  } else if (!isWorld) {
    light.position.set(-0.08, 0.36, 0.14);
  } else {
    light.position.set(0, 0.38, 0);
  }
  group.add(light);

  const baseLightPos = light.position.clone();
  const offset = Math.random() * 100;

  function update(elapsed) {
    const t = elapsed + offset;
    const flicker =
      Math.sin(t * 7.3) * 0.07
      + Math.sin(t * 17.1) * 0.045
      + Math.sin(t * 29.7) * 0.025;

    light.intensity = baseIntensity * (1 + flicker);
    light.position.set(
      baseLightPos.x + Math.sin(t * 13.4) * 0.012,
      baseLightPos.y,
      baseLightPos.z + Math.cos(t * 11.2) * 0.012
    );

    const scaleY = 1.28 + flicker * 1.4;
    flame.scale.set(0.78 - flicker * 0.3, scaleY, 0.78 - flicker * 0.3);
    flame.rotation.y = t * 1.5;

    for (const e of embers) {
      const cycle = ((t * 0.85 + e.phase) % 1 + 1) % 1;
      e.mesh.position.set(
        e.driftX * cycle + Math.sin(t * 5 + e.phase) * 0.015,
        0.31 + cycle * 0.32,
        e.driftZ * cycle + Math.cos(t * 4 + e.phase) * 0.015
      );
      e.mesh.scale.setScalar(1 - cycle * 0.85);
    }
  }

  function dispose() {
    handleGeo.dispose();
    handleMat.dispose();
    collarGeo.dispose();
    collarMat.dispose();
    flameGeo.dispose();
    flameMat.dispose();
    coreGeo.dispose();
    coreMat.dispose();
    emberGeo.dispose();
    emberMat.dispose();
  }

  return { group, light, flame, update, dispose };
}

/**
 * Barebones low-poly stick of dynamite with a sizzling fuse and a MUCH smaller light radius
 * than the torch.
 */
export function createDynamite({ isLocal = true } = {}) {
  const group = new THREE.Group();

  const stickGeo = new THREE.BoxGeometry(0.072, 0.30, 0.072);
  const stickMat = new THREE.MeshStandardMaterial({
    color: 0xa82820,
    flatShading: true,
    roughness: 0.85,
  });
  const stick = new THREE.Mesh(stickGeo, stickMat);
  group.add(stick);

  const wrapGeo = new THREE.BoxGeometry(0.08, 0.032, 0.08);
  const wrapMat = new THREE.MeshStandardMaterial({
    color: 0x1d1d22,
    flatShading: true,
    roughness: 0.9,
  });
  const wrapTop = new THREE.Mesh(wrapGeo, wrapMat);
  wrapTop.position.y = 0.08;
  group.add(wrapTop);

  const wrapBot = new THREE.Mesh(wrapGeo, wrapMat);
  wrapBot.position.y = -0.08;
  group.add(wrapBot);

  const fuseGeo = new THREE.BoxGeometry(0.018, 0.11, 0.018);
  const fuseMat = new THREE.MeshStandardMaterial({
    color: 0xbda98a,
    flatShading: true,
    roughness: 0.95,
  });
  const fuse = new THREE.Mesh(fuseGeo, fuseMat);
  fuse.position.set(0.01, 0.19, 0);
  fuse.rotation.z = -0.25;
  group.add(fuse);

  const sparkGeo = new THREE.OctahedronGeometry(0.032, 0);
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc864 });
  const spark = new THREE.Mesh(sparkGeo, sparkMat);
  spark.position.set(0.025, 0.245, 0);
  group.add(spark);

  const miniSparkGeo = new THREE.BoxGeometry(0.014, 0.014, 0.014);
  const miniSparkMat = new THREE.MeshBasicMaterial({ color: 0xff7a29 });
  const sparks = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(miniSparkGeo, miniSparkMat);
    group.add(m);
    sparks.push({ mesh: m, phase: i * 2.1 });
  }

  const baseIntensity = isLocal ? 2.6 : 2.2;
  const light = new THREE.PointLight(0xff6b26, baseIntensity, 5.2, 2.0);
  if (isLocal) {
    light.position.set(-0.14, 0.24, 0.28);
  } else {
    light.position.set(0.03, 0.28, 0);
  }
  group.add(light);

  const offset = Math.random() * 100;

  function update(elapsed, urgency = 0) {
    const t = elapsed + offset;
    const speed = 1 + urgency * 2.2;
    const flicker =
      Math.sin(t * 21 * speed) * 0.22
      + Math.sin(t * 43 * speed) * 0.14;

    const pulseBoost = 1 + urgency * 0.65;
    light.intensity = Math.max(0.4, baseIntensity * pulseBoost * (1 + flicker));
    spark.scale.setScalar((0.85 + urgency * 0.5) * (1 + flicker * 0.5));
    spark.rotation.y = t * 8;
    spark.rotation.x = t * 6;

    const fuseScale = Math.max(0.25, 1 - urgency * 0.72);
    fuse.scale.y = fuseScale;
    fuse.position.y = 0.15 + 0.045 * fuseScale;
    spark.position.set(0.01 + 0.015 * fuseScale, 0.16 + 0.088 * fuseScale, 0);

    for (const s of sparks) {
      const c = ((t * (2.6 + urgency * 2) + s.phase) % 1 + 1) % 1;
      s.mesh.position.set(
        spark.position.x + Math.cos(s.phase * 3 + t * 5) * c * 0.09,
        spark.position.y + c * 0.08 - c * c * 0.11,
        spark.position.z + Math.sin(s.phase * 2 + t * 5) * c * 0.09
      );
      s.mesh.scale.setScalar(1 - c);
    }
  }

  function dispose() {
    stickGeo.dispose();
    stickMat.dispose();
    wrapGeo.dispose();
    wrapMat.dispose();
    fuseGeo.dispose();
    fuseMat.dispose();
    sparkGeo.dispose();
    sparkMat.dispose();
    miniSparkGeo.dispose();
    miniSparkMat.dispose();
  }

  return { group, light, update, dispose };
}

/**
 * Barebones low-poly pickaxe for breaking a single voxel per hit.
 */
export function createPickaxe() {
  const group = new THREE.Group();

  const handleGeo = new THREE.BoxGeometry(0.048, 0.52, 0.048);
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x5c3c24,
    flatShading: true,
    roughness: 0.92,
  });
  const handle = new THREE.Mesh(handleGeo, handleMat);
  group.add(handle);

  const headMat = new THREE.MeshStandardMaterial({
    color: 0x6a707c,
    flatShading: true,
    roughness: 0.55,
    metalness: 0.55,
  });

  // Center socket
  const hubGeo = new THREE.BoxGeometry(0.085, 0.085, 0.10);
  const hub = new THREE.Mesh(hubGeo, headMat);
  hub.position.y = 0.22;
  group.add(hub);

  // Front angled pick spike (-Z forward in viewmodel)
  const spikeGeo = new THREE.ConeGeometry(0.044, 0.23, 4);
  const frontSpike = new THREE.Mesh(spikeGeo, headMat);
  frontSpike.position.set(0, 0.20, -0.15);
  frontSpike.rotation.x = -Math.PI * 0.58;
  group.add(frontSpike);

  // Back angled counterbalance pick
  const backSpike = new THREE.Mesh(spikeGeo, headMat);
  backSpike.position.set(0, 0.20, 0.15);
  backSpike.rotation.x = Math.PI * 0.58;
  group.add(backSpike);

  function dispose() {
    handleGeo.dispose();
    handleMat.dispose();
    hubGeo.dispose();
    spikeGeo.dispose();
    headMat.dispose();
  }

  return { group, dispose };
}

/**
 * Small burst of low-poly stone chips when a pickaxe breaks a single voxel.
 */
export function createHitChipsEffect(scene, x, y, z) {
  const group = new THREE.Group();
  scene.add(group);

  const chipGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  const chipMat = new THREE.MeshStandardMaterial({
    color: 0x4b4642,
    flatShading: true,
    roughness: 0.95,
  });

  const particles = [];
  for (let i = 0; i < 8; i++) {
    const mesh = new THREE.Mesh(chipGeo, chipMat);
    mesh.position.set(
      x + (Math.random() - 0.5) * 0.25,
      y + (Math.random() - 0.5) * 0.25,
      z + (Math.random() - 0.5) * 0.25
    );
    const scale = 0.6 + Math.random() * 0.8;
    mesh.scale.setScalar(scale);

    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      0.3 + Math.random() * 0.9,
      Math.random() - 0.5
    ).normalize();

    group.add(mesh);
    particles.push({
      mesh,
      vel: dir.multiplyScalar(2.0 + Math.random() * 3.0),
      rot: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
      life: 0.45 + Math.random() * 0.35,
      baseScale: scale,
    });
  }

  let age = 0;
  function update(dt) {
    age += dt;
    for (const p of particles) {
      if (age >= p.life) {
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= 15 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rot.x * dt;
      p.mesh.rotation.y += p.rot.y * dt;
      p.mesh.rotation.z += p.rot.z * dt;
      p.mesh.scale.setScalar(p.baseScale * Math.max(0.05, 1 - age / p.life));
    }

    if (age >= 0.85) {
      scene.remove(group);
      chipGeo.dispose();
      chipMat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}

/**
 * Barebones low-poly explosion flash + tumbling rock & ember voxel debris.
 */
export function createExplosionEffect(scene, x, y, z, destroyedCoords = []) {
  const group = new THREE.Group();
  scene.add(group);

  const flashLight = new THREE.PointLight(0xff8e36, 36, 22, 1.6);
  flashLight.position.set(x, y, z);
  group.add(flashLight);

  const rockGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x3b3835,
    flatShading: true,
    roughness: 0.95,
  });

  const fireGeo = new THREE.OctahedronGeometry(0.18, 0);
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xff8a2b });

  const particles = [];

  const rockCount = Math.min(16, Math.max(8, destroyedCoords.length));
  for (let i = 0; i < rockCount; i++) {
    const src = destroyedCoords[i % Math.max(1, destroyedCoords.length)] || { x, y, z };
    const mesh = new THREE.Mesh(rockGeo, rockMat);
    mesh.position.set(
      src.x + (Math.random() - 0.5) * 0.4,
      src.y + (Math.random() - 0.5) * 0.4,
      src.z + (Math.random() - 0.5) * 0.4
    );
    const scale = 0.65 + Math.random() * 0.9;
    mesh.scale.setScalar(scale);

    const dir = new THREE.Vector3(
      mesh.position.x - x + (Math.random() - 0.5) * 0.7,
      Math.max(0.2, mesh.position.y - y + Math.random() * 0.9),
      mesh.position.z - z + (Math.random() - 0.5) * 0.7
    ).normalize();

    const speed = 3.2 + Math.random() * 5.2;
    group.add(mesh);
    particles.push({
      mesh,
      vel: dir.multiplyScalar(speed),
      rot: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
      gravity: 16,
      life: 0.9 + Math.random() * 0.6,
      baseScale: scale,
    });
  }

  for (let i = 0; i < 9; i++) {
    const mesh = new THREE.Mesh(fireGeo, fireMat);
    mesh.position.set(x, y, z);
    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.3,
      Math.random() - 0.5
    ).normalize();
    const scale = 0.8 + Math.random() * 1.1;
    group.add(mesh);
    particles.push({
      mesh,
      vel: dir.multiplyScalar(2.4 + Math.random() * 3.8),
      rot: new THREE.Vector3(4, 5, 3),
      gravity: -2.0,
      life: 0.32 + Math.random() * 0.22,
      baseScale: scale,
    });
  }

  let age = 0;
  const maxAge = 1.6;

  function update(dt) {
    age += dt;
    const flashT = Math.max(0, 1 - age / 0.36);
    flashLight.intensity = 36 * flashT * flashT;

    for (const p of particles) {
      if (age >= p.life) {
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rot.x * dt;
      p.mesh.rotation.y += p.rot.y * dt;
      p.mesh.rotation.z += p.rot.z * dt;
      const remain = 1 - age / p.life;
      p.mesh.scale.setScalar(p.baseScale * Math.max(0.05, remain));
    }

    if (age >= maxAge) {
      scene.remove(group);
      rockGeo.dispose();
      rockMat.dispose();
      fireGeo.dispose();
      fireMat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}
