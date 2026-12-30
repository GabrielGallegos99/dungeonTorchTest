import * as THREE from 'three';
import {
  getWorldTorchTextures,
  getFireballTextures,
  getClosedChestTexture,
  getGrappleHookTexture,
  getHealSparkTexture,
  getExplosionSpriteTextures,
  getChipSpriteTexture,
  applyDynamicSpriteLighting,
} from './sprites.js';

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

  // Long-reaching warm torchlight with slow, gradual taper-off (distance 46m, gentle decay 1.05)
  const baseIntensity = isLocal ? 9.5 : (isWorld ? 9.0 : 8.5);
  const light = new THREE.PointLight(0xff9240, baseIntensity, 46, 1.05);
  light.position.set(0, 0.38, 0);
  group.add(light);

  const offset = Math.random() * 100;

  function setSpinAngle(rad) {
    mat.rotation = rad;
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
  }

  function dispose() {
    mat.dispose();
  }

  return { group, light, sprite, setSpinAngle, update, dispose };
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

  const lightProbe = new THREE.Vector3();

  function updateLighting(lightSources) {
    lightProbe.set(group.position.x, group.position.y + 0.55, group.position.z);
    applyDynamicSpriteLighting(mat, lightProbe, lightSources);
  }

  function dispose() {
    mat.dispose();
  }

  return { group, sprite, updateLighting, dispose };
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
 * 2D billboard Grappling Hook claw sprite + taut 3D rope line connecting player hand to hook anchor.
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
  hookSprite.scale.set(0.46, 0.46, 1);
  group.add(hookSprite);

  const ropePos = new Float32Array(6);
  const ropeGeo = new THREE.BufferGeometry();
  ropeGeo.setAttribute('position', new THREE.BufferAttribute(ropePos, 3));
  const ropeMat = new THREE.LineBasicMaterial({
    color: 0xa67c4e,
    fog: true,
  });
  const ropeLine = new THREE.Line(ropeGeo, ropeMat);
  ropeLine.frustumCulled = false;
  group.add(ropeLine);

  scene.add(group);

  function setEndpoints(startPos, hookPos, active) {
    group.visible = Boolean(active);
    if (!active) return;
    hookSprite.position.copy(hookPos);
    ropePos[0] = startPos.x;
    ropePos[1] = startPos.y;
    ropePos[2] = startPos.z;
    ropePos[3] = hookPos.x;
    ropePos[4] = hookPos.y;
    ropePos[5] = hookPos.z;
    ropeGeo.attributes.position.needsUpdate = true;
  }

  function updateLighting(lightSources) {
    if (!group.visible) return;
    applyDynamicSpriteLighting(hookMat, hookSprite.position, lightSources);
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
 * Warm golden 2D pixel sparkle burst + brief holy glow around a healed player.
 */
export function createHealEffect(scene, x, y, z) {
  const group = new THREE.Group();
  scene.add(group);

  const glow = new THREE.PointLight(0xffe073, 14, 10, 1.6);
  glow.position.set(x, y + 0.9, z);
  group.add(glow);

  const tex = getHealSparkTexture();
  const particles = [];
  for (let i = 0; i < 14; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.1,
      fog: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const rad = 0.25 + Math.random() * 0.45;
    sprite.position.set(
      x + Math.cos(ang) * rad,
      y + 0.2 + Math.random() * 1.1,
      z + Math.sin(ang) * rad
    );
    const scale = 0.18 + Math.random() * 0.16;
    sprite.scale.set(scale, scale, 1);
    group.add(sprite);
    particles.push({
      sprite,
      mat,
      vy: 1.1 + Math.random() * 1.2,
      swirl: ang,
      rad,
      life: 0.65 + Math.random() * 0.35,
      baseScale: scale,
    });
  }

  let age = 0;
  function update(dt) {
    age += dt;
    glow.intensity = 14 * Math.max(0, 1 - age / 0.55);

    for (const p of particles) {
      if (age >= p.life) {
        p.sprite.visible = false;
        continue;
      }
      p.swirl += dt * 3.0;
      p.sprite.position.x = x + Math.cos(p.swirl) * p.rad;
      p.sprite.position.z = z + Math.sin(p.swirl) * p.rad;
      p.sprite.position.y += p.vy * dt;
      const s = p.baseScale * Math.max(0.08, 1 - age / p.life);
      p.sprite.scale.set(s, s, 1);
    }

    if (age >= 1.05) {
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
 * 2D billboard Grappling Hook claw sprite + taut 3D rope line connecting player hand to hook anchor.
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
  hookSprite.scale.set(0.46, 0.46, 1);
  group.add(hookSprite);

  const ropePos = new Float32Array(6);
  const ropeGeo = new THREE.BufferGeometry();
  ropeGeo.setAttribute('position', new THREE.BufferAttribute(ropePos, 3));
  const ropeMat = new THREE.LineBasicMaterial({
    color: 0xa67c4e,
    fog: true,
  });
  const ropeLine = new THREE.Line(ropeGeo, ropeMat);
  ropeLine.frustumCulled = false;
  group.add(ropeLine);

  scene.add(group);

  function setEndpoints(startPos, hookPos, active) {
    group.visible = Boolean(active);
    if (!active) return;
    hookSprite.position.copy(hookPos);
    ropePos[0] = startPos.x;
    ropePos[1] = startPos.y;
    ropePos[2] = startPos.z;
    ropePos[3] = hookPos.x;
    ropePos[4] = hookPos.y;
    ropePos[5] = hookPos.z;
    ropeGeo.attributes.position.needsUpdate = true;
  }

  function updateLighting(lightSources) {
    if (!group.visible) return;
    applyDynamicSpriteLighting(hookMat, hookSprite.position, lightSources);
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
 * Warm golden 2D pixel sparkle burst + brief holy glow around a healed player.
 */
export function createHealEffect(scene, x, y, z) {
  const group = new THREE.Group();
  scene.add(group);

  const glow = new THREE.PointLight(0xffe073, 14, 10, 1.6);
  glow.position.set(x, y + 0.9, z);
  group.add(glow);

  const tex = getHealSparkTexture();
  const particles = [];
  for (let i = 0; i < 14; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.1,
      fog: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const rad = 0.25 + Math.random() * 0.45;
    sprite.position.set(
      x + Math.cos(ang) * rad,
      y + 0.2 + Math.random() * 1.1,
      z + Math.sin(ang) * rad
    );
    const scale = 0.18 + Math.random() * 0.16;
    sprite.scale.set(scale, scale, 1);
    group.add(sprite);
    particles.push({
      sprite,
      mat,
      vy: 1.1 + Math.random() * 1.2,
      swirl: ang,
      rad,
      life: 0.65 + Math.random() * 0.35,
      baseScale: scale,
    });
  }

  let age = 0;
  function update(dt) {
    age += dt;
    glow.intensity = 14 * Math.max(0, 1 - age / 0.55);

    for (const p of particles) {
      if (age >= p.life) {
        p.sprite.visible = false;
        continue;
      }
      p.swirl += dt * 3.0;
      p.sprite.position.x = x + Math.cos(p.swirl) * p.rad;
      p.sprite.position.z = z + Math.sin(p.swirl) * p.rad;
      p.sprite.position.y += p.vy * dt;
      const s = p.baseScale * Math.max(0.08, 1 - age / p.life);
      p.sprite.scale.set(s, s, 1);
    }

    if (age >= 1.05) {
      scene.remove(group);
      for (const p of particles) p.mat.dispose();
      return false;
    }
    return true;
  }

  return { update };
}
