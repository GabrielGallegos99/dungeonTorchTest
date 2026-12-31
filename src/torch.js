import * as THREE from 'three';
import {
  getWorldTorchTextures,
  getFireballTextures,
  getClosedChestTexture,
  getFurnaceTextures,
  getGrappleHookTexture,
  getHealSparkTexture,
  getItemSpriteTexture,
  getExplosionSpriteTextures,
  getChipSpriteTexture,
  attachSpriteOutline,
  applyDynamicSpriteLighting,
} from './sprites.js?v=10';

/**
 * 2D DOOM-style billboarding World Torch sprite with animated flame & warm flickering PointLight.
 * Always faces each viewing client flat; spins in 2D screen-plane while thrown via setSpinAngle().
 */
export function createTorch({ isLocal = false, isWorld = true } = {}) {
  const group = new THREE.Group();
  const frames = getWorldTorchTextures();

  const mat = new THREE.SpriteMaterial({
    map: frames[0],
    transparent: true,
    alphaTest: 0.1,
    fog: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.46, 0.78, 1);
  sprite.position.y = 0.14;
  group.add(sprite);
  const outline = attachSpriteOutline(group, sprite);
  let outlined = false;

  // Long-reaching warm torchlight with slow, gradual taper-off (distance 46m, gentle decay 1.05)
  const baseIntensity = isLocal ? 9.5 : (isWorld ? 9.0 : 8.5);
  const light = new THREE.PointLight(0xff9240, baseIntensity, 46, 1.05);
  light.position.set(0, 0.38, 0);
  group.add(light);

  const offset = Math.random() * 100;

  function setSpinAngle(rad) {
    mat.rotation = rad;
  }

  function setOutlined(flag) {
    outlined = Boolean(flag);
    outline.sync(outlined);
  }

  function update(elapsed) {
    const t = elapsed + offset;
    const flicker =
      Math.sin(t * 7.3) * 0.07
      + Math.sin(t * 17.1) * 0.045
      + Math.sin(t * 29.7) * 0.025;

    light.intensity = baseIntensity * (1 + flicker);

    const frameIdx = Math.floor(t * 9.5) % frames.length;
    if (mat.map !== frames[frameIdx]) {
      mat.map = frames[frameIdx];
      mat.needsUpdate = true;
    }

    const pulse = 1 + flicker * 0.25;
    sprite.scale.set(0.46 * pulse, 0.78 * pulse, 1);
    outline.sync(outlined);
  }

  function dispose() {
    outline.dispose();
    mat.dispose();
  }

  return { group, light, sprite, setSpinAngle, setOutlined, update, dispose };
}

/**
 * 2D DOOM-style billboarding Fireball projectile sprite with animated flame frames & bright flight light.
 * Faces every client flat from any angle while using 3D gravity-drop physics & collision.
 */
export function createFireball() {
  const group = new THREE.Group();
  const frames = getFireballTextures();

  const mat = new THREE.SpriteMaterial({
    map: frames[0],
    transparent: true,
    alphaTest: 0.1,
    fog: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.62, 0.62, 1);
  group.add(sprite);

  // Bright warm flight light so lobbing a fireball illuminates dark caverns as it arcs
  const light = new THREE.PointLight(0xff6b20, 14, 14, 1.7);
  group.add(light);

  const phase = Math.random() * 10;

  function update(elapsed) {
    const t = elapsed + phase;
    const frameIdx = Math.floor(t * 14) % frames.length;
    if (mat.map !== frames[frameIdx]) {
      mat.map = frames[frameIdx];
      mat.needsUpdate = true;
    }
    mat.rotation = t * 5.2;
    const s = 0.62 * (1 + Math.sin(t * 24) * 0.08);
    sprite.scale.set(s, s, 1);
  }

  function dispose() {
    mat.dispose();
  }

  return { group, light, sprite, update, dispose };
}

/**
 * 2D DOOM-style billboarding Closed Isometric Chest sprite.
 * Always rotates client-side to face the viewer based on camera position & look direction,
 * while physically backed by 3D collision in dungeon.js and dynamically lit by nearby torches!
 */
export function createClosedChestSprite(pos) {
  const group = new THREE.Group();
  group.position.copy(pos);

  const mat = new THREE.SpriteMaterial({
    map: getClosedChestTexture(),
    transparent: true,
    alphaTest: 0.15,
    fog: true,
  });

  const sprite = new THREE.Sprite(mat);
  // Anchor slightly above bottom edge so contact shadow sits flush on cave & structure floors
  sprite.center.set(0.5, 0.08);
  sprite.scale.set(1.18, 1.18, 1);
  group.add(sprite);
  const outline = attachSpriteOutline(group, sprite);
  let outlined = false;

  const lightProbe = new THREE.Vector3();

  function setOutlined(flag) {
    outlined = Boolean(flag);
    outline.sync(outlined);
  }

  function updateLighting(lightSources) {
    lightProbe.set(group.position.x, group.position.y + 0.55, group.position.z);
    applyDynamicSpriteLighting(mat, lightProbe, lightSources);
    outline.sync(outlined);
  }

  function dispose() {
    outline.dispose();
    mat.dispose();
  }

  return { group, sprite, setOutlined, updateLighting, dispose };
}

/**
 * 2D DOOM-style billboarding Placed Isometric Furnace sprite.
 * ~50% larger than the Closed Chest (1.77 vs 1.18), physically backed by 3D collision,
 * and emits warm light identical to a Fireball (PointLight 0xff6b20, intensity 14, range 14, decay 1.7)!
 */
export function createWorldFurnaceSprite(pos) {
  const group = new THREE.Group();
  group.position.copy(pos);

  const frames = getFurnaceTextures();
  const mat = new THREE.SpriteMaterial({
    map: frames[0],
    transparent: true,
    alphaTest: 0.14,
    fog: true,
  });

  const sprite = new THREE.Sprite(mat);
  sprite.center.set(0.5, 0.08);
  // 50% larger than chest (1.18 * 1.5 = 1.77)
  sprite.scale.set(1.77, 1.77, 1);
  group.add(sprite);
  const outline = attachSpriteOutline(group, sprite);
  let outlined = false;

  // Fireball-equivalent warm orange glow!
  const baseIntensity = 14;
  const light = new THREE.PointLight(0xff6b20, baseIntensity, 14, 1.7);
  light.position.set(0, 0.65, 0);
  group.add(light);

  const offset = Math.random() * 50;
  const lightProbe = new THREE.Vector3();

  function setOutlined(flag) {
    outlined = Boolean(flag);
    outline.sync(outlined);
  }

  function update(elapsed, lightSources) {
    const t = elapsed + offset;
    const frameIdx = Math.floor(t * 7.5) % frames.length;
    if (mat.map !== frames[frameIdx]) {
      mat.map = frames[frameIdx];
      mat.needsUpdate = true;
    }

    const flicker = Math.sin(t * 11.4) * 0.07 + Math.sin(t * 23.2) * 0.04;
    light.intensity = baseIntensity * (1 + flicker);

    if (lightSources) {
      lightProbe.set(group.position.x, group.position.y + 0.72, group.position.z);
      applyDynamicSpriteLighting(mat, lightProbe, lightSources);
      // Self-illuminated warm hearth floor so the furnace's fire stays bright even in dark rooms
      mat.color.r = Math.min(1.18, Math.max(0.76, mat.color.r));
      mat.color.g = Math.min(1.12, Math.max(0.68, mat.color.g));
      mat.color.b = Math.min(1.08, Math.max(0.62, mat.color.b));
    }
    outline.sync(outlined);
  }

  function dispose() {
    outline.dispose();
    mat.dispose();
  }

  return { group, light, sprite, setOutlined, update, dispose };
}

/**
 * 2D DOOM-style billboarding World Item Entity sprite (uses the EXACT same 2D icon sprite
 * shown inside the Inventory & Chest UI!) with gentle hover bob & dynamic torchlight shading.
 */
export function createWorldItemSprite(templateId, pos) {
  const group = new THREE.Group();
  group.position.copy(pos);

  const mat = new THREE.SpriteMaterial({
    map: getItemSpriteTexture(templateId),
    transparent: true,
    alphaTest: 0.12,
    fog: true,
  });

  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.46, 0.46, 1);
  sprite.position.y = 0.24;
  group.add(sprite);

  const phase = Math.random() * Math.PI * 2;
  const lightProbe = new THREE.Vector3();

  function updateVisual(elapsed, lightSources) {
    sprite.position.y = 0.24 + Math.sin(elapsed * 3.4 + phase) * 0.055;
    lightProbe.set(group.position.x, group.position.y + 0.30, group.position.z);
    applyDynamicSpriteLighting(mat, lightProbe, lightSources);
    // Keep dropped ore/items slightly readable in dim corners
    mat.color.r = Math.min(1.2, Math.max(0.24, mat.color.r + 0.08));
    mat.color.g = Math.min(1.2, Math.max(0.24, mat.color.g + 0.08));
    mat.color.b = Math.min(1.2, Math.max(0.24, mat.color.b + 0.08));
  }

  function dispose() {
    mat.dispose();
  }

  return { group, sprite, updateVisual, dispose };
}

/**
 * Burst of 2D pixel-art material chips (brown dirt, grey stone, or silver iron sparks).
 */
export function createHitChipsEffect(scene, x, y, z, count = 10, colorHex = 0x5c4634) {
  const group = new THREE.Group();
  scene.add(group);

  const tex = getChipSpriteTexture(colorHex);
  const particles = [];

  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.1,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(
      x + (Math.random() - 0.5) * 0.45,
      y + (Math.random() - 0.5) * 0.45,
      z + (Math.random() - 0.5) * 0.45
    );
    const scale = 0.14 + Math.random() * 0.14;
    sprite.scale.set(scale, scale, 1);

    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      0.3 + Math.random() * 0.9,
      Math.random() - 0.5
    ).normalize();

    group.add(sprite);
    particles.push({
      sprite,
      mat,
      vel: dir.multiplyScalar(2.0 + Math.random() * 3.2),
      rotSpeed: (Math.random() - 0.5) * 14,
      life: 0.45 + Math.random() * 0.35,
      baseScale: scale,
    });
  }

  let age = 0;
  function update(dt) {
    age += dt;
    for (const p of particles) {
      if (age >= p.life) {
        p.sprite.visible = false;
        continue;
      }
      p.vel.y -= 15 * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.mat.rotation += p.rotSpeed * dt;
      const s = p.baseScale * Math.max(0.08, 1 - age / p.life);
      p.sprite.scale.set(s, s, 1);
    }

    if (age >= 0.85) {
      scene.remove(group);
      for (const p of particles) p.mat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}

/**
 * 2D pixel-art explosion flash + animated billboard firebursts & rock debris sprites.
 */
export function createExplosionEffect(scene, x, y, z, destroyedCoords = []) {
  const group = new THREE.Group();
  scene.add(group);

  const flashLight = new THREE.PointLight(0xff7e28, 48, 28, 1.5);
  flashLight.position.set(x, y, z);
  group.add(flashLight);

  const fireFrames = getExplosionSpriteTextures();
  const rockTex = getChipSpriteTexture(0x4b4642);
  const particles = [];

  const rockCount = Math.min(20, Math.max(10, destroyedCoords.length));
  for (let i = 0; i < rockCount; i++) {
    const src = destroyedCoords[i % Math.max(1, destroyedCoords.length)] || { x, y, z };
    const mat = new THREE.SpriteMaterial({
      map: rockTex,
      transparent: true,
      alphaTest: 0.1,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(
      src.x + (Math.random() - 0.5) * 0.55,
      src.y + (Math.random() - 0.5) * 0.55,
      src.z + (Math.random() - 0.5) * 0.55
    );
    const scale = 0.24 + Math.random() * 0.24;
    sprite.scale.set(scale, scale, 1);

    const dir = new THREE.Vector3(
      sprite.position.x - x + (Math.random() - 0.5) * 0.8,
      Math.max(0.2, sprite.position.y - y + Math.random() * 1.0),
      sprite.position.z - z + (Math.random() - 0.5) * 0.8
    ).normalize();

    group.add(sprite);
    particles.push({
      kind: 'rock',
      sprite,
      mat,
      vel: dir.multiplyScalar(3.8 + Math.random() * 5.8),
      rotSpeed: (Math.random() - 0.5) * 12,
      gravity: 15,
      life: 0.95 + Math.random() * 0.65,
      baseScale: scale,
    });
  }

  for (let i = 0; i < 14; i++) {
    const mat = new THREE.SpriteMaterial({
      map: fireFrames[0],
      transparent: true,
      alphaTest: 0.1,
      fog: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.25,
      Math.random() - 0.5
    ).normalize();
    const scale = 0.72 + Math.random() * 0.85;
    sprite.scale.set(scale, scale, 1);
    group.add(sprite);
    particles.push({
      kind: 'fire',
      sprite,
      mat,
      vel: dir.multiplyScalar(2.6 + Math.random() * 4.4),
      rotSpeed: (Math.random() - 0.5) * 5,
      gravity: -2.4,
      life: 0.42 + Math.random() * 0.28,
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
        p.sprite.visible = false;
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.mat.rotation += p.rotSpeed * dt;
      const frac = age / p.life;

      if (p.kind === 'fire') {
        const fi = Math.min(fireFrames.length - 1, Math.floor(frac * fireFrames.length));
        if (p.mat.map !== fireFrames[fi]) {
          p.mat.map = fireFrames[fi];
          p.mat.needsUpdate = true;
        }
        const s = p.baseScale * (0.85 + frac * 0.55);
        p.sprite.scale.set(s, s, 1);
      } else {
        const s = p.baseScale * Math.max(0.08, 1 - frac);
        p.sprite.scale.set(s, s, 1);
      }
    }

    if (age >= maxAge) {
      scene.remove(group);
      for (const p of particles) p.mat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}

/**
 * 2D billboard Grappling Hook claw sprite + visible 3D braided rope cylinder
 * connecting player hand to the flying or latched hook anchor (visible to ALL players!).
 */
export function createGrappleVisual(scene) {
  const group = new THREE.Group();
  group.visible = false;

  const hookMat = new THREE.SpriteMaterial({
    map: getGrappleHookTexture(),
    transparent: true,
    alphaTest: 0.1,
    fog: true,
  });
  const hookSprite = new THREE.Sprite(hookMat);
  hookSprite.scale.set(0.62, 0.62, 1);
  group.add(hookSprite);

  // Real 3D cylindrical braided hemp rope so it never vanishes under 3x-8x pixelation!
  const ropeGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 5, 1, true);
  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0xc99658,
    emissive: 0x3b2712,
    roughness: 0.92,
    metalness: 0.05,
    flatShading: true,
  });
  const ropeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  ropeMesh.frustumCulled = false;
  group.add(ropeMesh);

  const _dir = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);

  scene.add(group);

  function setEndpoints(startPos, hookPos, active) {
    group.visible = Boolean(active);
    if (!active) return;

    hookSprite.position.copy(hookPos);

    _dir.subVectors(hookPos, startPos);
    const len = _dir.length();
    if (len > 0.05) {
      ropeMesh.visible = true;
      ropeMesh.position.copy(startPos).addScaledVector(_dir, 0.5);
      ropeMesh.scale.set(1, len, 1);
      _dir.divideScalar(len);
      ropeMesh.quaternion.setFromUnitVectors(_up, _dir);
    } else {
      ropeMesh.visible = false;
    }
  }

  function updateLighting(lightSources) {
    if (!group.visible) return;
    applyDynamicSpriteLighting(hookMat, hookSprite.position, lightSources);
    // Keep steel hook claw readable even when latched high on a dark cavern ceiling
    hookMat.color.r = Math.min(1.2, Math.max(0.38, hookMat.color.r + 0.16));
    hookMat.color.g = Math.min(1.2, Math.max(0.38, hookMat.color.g + 0.16));
    hookMat.color.b = Math.min(1.2, Math.max(0.40, hookMat.color.b + 0.18));
  }

  function dispose() {
    scene.remove(group);
    hookMat.dispose();
    ropeGeo.dispose();
    ropeMat.dispose();
  }

  return { group, setEndpoints, updateLighting, dispose };
}

/**
 * Forward stream of vibrant 2D GREEN healing particles cast from the Paladin's hands.
 * Always spawns whenever Healing Touch is used so both caster & allies see the green particles!
 */
export function createHealCastEffect(scene, origin, dir, length = 4.0) {
  const group = new THREE.Group();
  scene.add(group);

  const glow = new THREE.PointLight(0x4ade80, 14, 10, 1.5);
  glow.position.copy(origin).addScaledVector(dir, 1.0);
  group.add(glow);

  const tex = getHealSparkTexture();
  const particles = [];
  const count = 22;

  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.08,
      fog: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const t = 0.55 + (i / count) * Math.max(1.4, length - 0.55);
    const spread = 0.18 + (i / count) * 0.40;
    sprite.position.set(
      origin.x + dir.x * t + (Math.random() - 0.5) * spread,
      origin.y + dir.y * t + (Math.random() - 0.5) * spread - 0.10,
      origin.z + dir.z * t + (Math.random() - 0.5) * spread
    );
    const scale = 0.22 + Math.random() * 0.20;
    sprite.scale.set(scale, scale, 1);
    group.add(sprite);

    particles.push({
      sprite,
      mat,
      vel: new THREE.Vector3(
        dir.x * (2.4 + Math.random() * 2.2) + (Math.random() - 0.5) * 0.8,
        dir.y * (1.8 + Math.random() * 1.4) + 0.75 + Math.random() * 0.7,
        dir.z * (2.4 + Math.random() * 2.2) + (Math.random() - 0.5) * 0.8
      ),
      life: 0.48 + Math.random() * 0.34,
      baseScale: scale,
    });
  }

  let age = 0;
  function update(dt) {
    age += dt;
    glow.intensity = 14 * Math.max(0, 1 - age / 0.42);

    for (const p of particles) {
      if (age >= p.life) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-2.8 * dt));
      const s = p.baseScale * Math.max(0.06, 1 - age / p.life);
      p.sprite.scale.set(s, s, 1);
    }

    if (age >= 0.86) {
      scene.remove(group);
      for (const p of particles) p.mat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}

/**
 * Vibrant emerald GREEN 2D pixel healing sparkle burst + glow swirling around a healed player.
 */
export function createHealEffect(scene, x, y, z) {
  const group = new THREE.Group();
  scene.add(group);

  const glow = new THREE.PointLight(0x4ade80, 18, 12, 1.5);
  glow.position.set(x, y + 0.9, z);
  group.add(glow);

  const tex = getHealSparkTexture();
  const particles = [];
  for (let i = 0; i < 22; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.08,
      fog: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const ang = (i / 22) * Math.PI * 2 + Math.random() * 0.35;
    const rad = 0.30 + Math.random() * 0.56;
    sprite.position.set(
      x + Math.cos(ang) * rad,
      y + 0.15 + Math.random() * 1.35,
      z + Math.sin(ang) * rad
    );
    const scale = 0.24 + Math.random() * 0.20;
    sprite.scale.set(scale, scale, 1);
    group.add(sprite);
    particles.push({
      sprite,
      mat,
      vy: 1.25 + Math.random() * 1.4,
      swirl: ang,
      rad,
      life: 0.78 + Math.random() * 0.42,
      baseScale: scale,
    });
  }

  let age = 0;
  function update(dt) {
    age += dt;
    glow.intensity = 18 * Math.max(0, 1 - age / 0.65);

    for (const p of particles) {
      if (age >= p.life) {
        p.sprite.visible = false;
        continue;
      }
      p.swirl += dt * 3.4;
      p.sprite.position.x = x + Math.cos(p.swirl) * p.rad;
      p.sprite.position.z = z + Math.sin(p.swirl) * p.rad;
      p.sprite.position.y += p.vy * dt;
      const s = p.baseScale * Math.max(0.08, 1 - age / p.life);
      p.sprite.scale.set(s, s, 1);
    }

    if (age >= 1.25) {
      scene.remove(group);
      for (const p of particles) p.mat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}
