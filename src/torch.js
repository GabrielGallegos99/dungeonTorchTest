import * as THREE from 'three';

/**
 * Barebones low-poly semi-voxel torch with warm flickering PointLight & rising embers.
 */
export function createTorch({ isLocal = true, isWorld = false } = {}) {
  const group = new THREE.Group();

  const handleGeo = new THREE.BoxGeometry(0.065, 0.44, 0.065);
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x4b311e,
    flatShading: true,
    roughness: 0.95,
  });
  const handle = new THREE.Mesh(handleGeo, handleMat);
  group.add(handle);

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

  const flameGeo = new THREE.OctahedronGeometry(0.075, 0);
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.scale.set(0.8, 1.35, 0.8);
  flame.position.y = 0.31;
  group.add(flame);

  const coreGeo = new THREE.BoxGeometry(0.045, 0.065, 0.045);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff0b8 });
  const core = new THREE.Mesh(coreGeo, coreMat);
  core.position.y = 0.29;
  group.add(core);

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

  // Long-reaching warm torchlight with slow, gradual taper-off (distance 46m, gentle decay 1.05)
  const baseIntensity = isLocal ? 9.5 : (isWorld ? 9.0 : 8.5);
  const light = new THREE.PointLight(0xff9240, baseIntensity, 46, 1.05);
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
 * Barebones low-poly Fire Staff with a cradled ember orb and a smaller light radius than the torch.
 * Casts heavy gravity-drop fireballs that explode on contact.
 */
export function createFireStaff({ isLocal = true } = {}) {
  const group = new THREE.Group();

  // Dark gnarled staff shaft
  const shaftGeo = new THREE.BoxGeometry(0.052, 0.72, 0.052);
  const shaftMat = new THREE.MeshStandardMaterial({
    color: 0x3b2419,
    flatShading: true,
    roughness: 0.92,
  });
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.y = -0.06;
  group.add(shaft);

  // Iron crown & 3 prongs holding the ember orb
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x31343d,
    flatShading: true,
    roughness: 0.55,
    metalness: 0.55,
  });

  const ringGeo = new THREE.BoxGeometry(0.095, 0.05, 0.095);
  const ring = new THREE.Mesh(ringGeo, metalMat);
  ring.position.y = 0.29;
  group.add(ring);

  const prongGeo = new THREE.BoxGeometry(0.024, 0.14, 0.024);
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const prong = new THREE.Mesh(prongGeo, metalMat);
    prong.position.set(Math.cos(angle) * 0.055, 0.36, Math.sin(angle) * 0.055);
    prong.rotation.z = -Math.cos(angle) * 0.24;
    prong.rotation.x = Math.sin(angle) * 0.24;
    group.add(prong);
  }

  // Hovering low-poly ember orb
  const orbGeo = new THREE.OctahedronGeometry(0.065, 0);
  const orbMat = new THREE.MeshBasicMaterial({ color: 0xff6e24 });
  const orb = new THREE.Mesh(orbGeo, orbMat);
  orb.position.y = 0.39;
  group.add(orb);

  const innerGeo = new THREE.OctahedronGeometry(0.036, 0);
  const innerMat = new THREE.MeshBasicMaterial({ color: 0xffe094 });
  const inner = new THREE.Mesh(innerGeo, innerMat);
  inner.position.y = 0.39;
  group.add(inner);

  // Smaller, dimmer light radius compared to the torch (distance 6.0 vs 16.0)
  const baseIntensity = isLocal ? 3.2 : 2.6;
  const light = new THREE.PointLight(0xff5e1f, baseIntensity, 6.0, 2.0);
  if (isLocal) {
    light.position.set(-0.14, 0.32, 0.30);
  } else {
    light.position.set(-0.08, 0.40, 0.14);
  }
  group.add(light);

  const offset = Math.random() * 100;

  function update(elapsed) {
    const t = elapsed + offset;
    const pulse = Math.sin(t * 6.5) * 0.12 + Math.sin(t * 15.2) * 0.06;
    light.intensity = baseIntensity * (1 + pulse);

    orb.rotation.y = t * 1.9;
    orb.rotation.x = t * 1.1;
    orb.position.y = 0.39 + Math.sin(t * 3.5) * 0.012;
    orb.scale.setScalar(1 + pulse * 0.5);

    inner.rotation.y = -t * 2.8;
    inner.position.y = orb.position.y;
  }

  function dispose() {
    shaftGeo.dispose();
    shaftMat.dispose();
    ringGeo.dispose();
    prongGeo.dispose();
    metalMat.dispose();
    orbGeo.dispose();
    orbMat.dispose();
    innerGeo.dispose();
    innerMat.dispose();
  }

  return { group, light, update, dispose };
}

/**
 * Heavy glowing low-poly Fireball projectile cast from the Fire Staff.
 */
export function createFireball() {
  const group = new THREE.Group();

  const outerGeo = new THREE.OctahedronGeometry(0.20, 0);
  const outerMat = new THREE.MeshBasicMaterial({ color: 0xff5a18 });
  const outer = new THREE.Mesh(outerGeo, outerMat);
  group.add(outer);

  const coreGeo = new THREE.OctahedronGeometry(0.12, 0);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffe28a });
  const core = new THREE.Mesh(coreGeo, coreMat);
  group.add(core);

  // Orbiting hot cinder flakes
  const flakeGeo = new THREE.BoxGeometry(0.055, 0.055, 0.055);
  const flakeMat = new THREE.MeshBasicMaterial({ color: 0xff8c2b });
  const flakes = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(flakeGeo, flakeMat);
    group.add(m);
    flakes.push({ mesh: m, angle: (i / 4) * Math.PI * 2 });
  }

  // Bright warm flight light so lobbing a fireball illuminates dark caverns as it arcs
  const light = new THREE.PointLight(0xff6b20, 14, 14, 1.7);
  group.add(light);

  function update(elapsed) {
    outer.rotation.x = elapsed * 6.5;
    outer.rotation.y = elapsed * 5.2;
    core.rotation.z = -elapsed * 8.0;
    const s = 1 + Math.sin(elapsed * 24) * 0.09;
    outer.scale.setScalar(s);

    for (const f of flakes) {
      const a = f.angle + elapsed * 7.5;
      f.mesh.position.set(
        Math.cos(a) * 0.24,
        Math.sin(a * 1.3) * 0.16,
        Math.sin(a) * 0.24
      );
      f.mesh.rotation.y = a;
    }
  }

  function dispose() {
    outerGeo.dispose();
    outerMat.dispose();
    coreGeo.dispose();
    coreMat.dispose();
    flakeGeo.dispose();
    flakeMat.dispose();
  }

  return { group, light, update, dispose };
}

/**
 * Barebones low-poly pickaxe for cone mining.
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

  const hubGeo = new THREE.BoxGeometry(0.085, 0.085, 0.10);
  const hub = new THREE.Mesh(hubGeo, headMat);
  hub.position.y = 0.22;
  group.add(hub);

  const spikeGeo = new THREE.ConeGeometry(0.044, 0.23, 4);
  const frontSpike = new THREE.Mesh(spikeGeo, headMat);
  frontSpike.position.set(0, 0.20, -0.15);
  frontSpike.rotation.x = -Math.PI * 0.58;
  group.add(frontSpike);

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
 * Burst of material-colored low-poly chips (brown dirt, grey stone, or metallic sparks on iron).
 */
export function createHitChipsEffect(scene, x, y, z, count = 10, colorHex = 0x5c4634) {
  const group = new THREE.Group();
  scene.add(group);

  const chipGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  const chipMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    flatShading: true,
    roughness: 0.9,
  });

  const particles = [];
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(chipGeo, chipMat);
    mesh.position.set(
      x + (Math.random() - 0.5) * 0.45,
      y + (Math.random() - 0.5) * 0.45,
      z + (Math.random() - 0.5) * 0.45
    );
    const scale = 0.6 + Math.random() * 0.85;
    mesh.scale.setScalar(scale);

    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      0.3 + Math.random() * 0.9,
      Math.random() - 0.5
    ).normalize();

    group.add(mesh);
    particles.push({
      mesh,
      vel: dir.multiplyScalar(2.0 + Math.random() * 3.2),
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
 * Barebones low-poly explosion flash + tumbling rock & fire voxel debris (scaled for +50% fireball blast).
 */
export function createExplosionEffect(scene, x, y, z, destroyedCoords = []) {
  const group = new THREE.Group();
  scene.add(group);

  const flashLight = new THREE.PointLight(0xff7e28, 48, 28, 1.5);
  flashLight.position.set(x, y, z);
  group.add(flashLight);

  const rockGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x3b3835,
    flatShading: true,
    roughness: 0.95,
  });

  const fireGeo = new THREE.OctahedronGeometry(0.24, 0);
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xff7b22 });

  const particles = [];

  const rockCount = Math.min(22, Math.max(10, destroyedCoords.length));
  for (let i = 0; i < rockCount; i++) {
    const src = destroyedCoords[i % Math.max(1, destroyedCoords.length)] || { x, y, z };
    const mesh = new THREE.Mesh(rockGeo, rockMat);
    mesh.position.set(
      src.x + (Math.random() - 0.5) * 0.55,
      src.y + (Math.random() - 0.5) * 0.55,
      src.z + (Math.random() - 0.5) * 0.55
    );
    const scale = 0.7 + Math.random() * 1.0;
    mesh.scale.setScalar(scale);

    const dir = new THREE.Vector3(
      mesh.position.x - x + (Math.random() - 0.5) * 0.8,
      Math.max(0.2, mesh.position.y - y + Math.random() * 1.0),
      mesh.position.z - z + (Math.random() - 0.5) * 0.8
    ).normalize();

    const speed = 3.8 + Math.random() * 5.8;
    group.add(mesh);
    particles.push({
      mesh,
      vel: dir.multiplyScalar(speed),
      rot: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
      gravity: 15,
      life: 0.95 + Math.random() * 0.65,
      baseScale: scale,
    });
  }

  for (let i = 0; i < 14; i++) {
    const mesh = new THREE.Mesh(fireGeo, fireMat);
    mesh.position.set(x, y, z);
    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.25,
      Math.random() - 0.5
    ).normalize();
    const scale = 0.9 + Math.random() * 1.3;
    group.add(mesh);
    particles.push({
      mesh,
      vel: dir.multiplyScalar(3.2 + Math.random() * 4.8),
      rot: new THREE.Vector3(4, 5, 3),
      gravity: -2.4,
      life: 0.36 + Math.random() * 0.26,
      baseScale: scale,
    });
  }

  let age = 0;
  const maxAge = 1.65;

  function update(dt) {
    age += dt;
    const flashT = Math.max(0, 1 - age / 0.42);
    flashLight.intensity = 48 * flashT * flashT;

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
