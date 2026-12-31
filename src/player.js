import * as THREE from 'three';
import { WALKABLE_NORMAL_Y } from './dungeon.js?v=8';
import { ITEM_META } from './classes.js?v=10';

const GROUND_ACCEL = 18.0;
const GROUND_FRICTION = 5.0;
const AIR_DRAG = 0.42;
const SWING_AIR_DRAG = 0.14;        // Low drag while grappling so jungle-vine swings soar smoothly!
const MAX_BOOST_HORIZ_SPEED = 16.5; // Supports additive fireball rocket-jumps & high-speed grapple swings!
const MAX_BOOST_VERT_SPEED = 12.2;

const COYOTE_TIME = 0.11;
const FALL_SAFE_SPEED = 8.8;
const MOUSE_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI * 0.46;

/**
 * First-person RPG player controller powered by a live CharacterSheet (classes.js).
 * Supports class-scaled 3D collision & eye height (half-size Dwarf, tall Paladin, standard Wizard/Hunter),
 * per-class 2-slot loadouts, Healing Touch, and Spider-Man / jungle-vine Grappling Hook swinging!
 */
export function createLocalPlayer(camera, domElement, characterSheet, callbacks = {}) {
  const position = new THREE.Vector3(0, 4, 0);
  const velocity = new THREE.Vector3(0, 0, 0);
  let yaw = 0;
  let pitch = 0;
  let bobTimer = 0;
  let lastStepIndex = 0;
  let landingDip = 0;
  let smoothEyeY = 4 + characterSheet.getBody().eyeHeight;
  let locked = false;
  let grounded = false;
  let groundNormalY = 1.0;
  let coyoteTimer = 0;
  let jumpLockTimer = 0;
  let jumpQueued = false;
  let primaryHeld = false;

  // Health, Secondary Resource (Mana / Stamina) & death state (reads live values from CharacterSheet!)
  let health = Math.round(characterSheet.stats.maxHealth);
  let resource = characterSheet.stats.maxResource || 100;
  let lastReportedRes = Math.round(resource);
  let dead = false;

  // Dynamic 3-slot authoritative hotbar (synced from Inventory Mirror!)
  let hotbarSlots = [null, null, null]; // Each entry: { templateId, stack } | null
  let selectedSlotIndex = 0;
  let craftingLocked = false;
  let carryingFurnace = false;
  let actionCooldown = 0;
  let equipAnim = 0;
  let swingAnim = 0;
  let castAnim = 0;
  let healAnim = 0;

  // Royal Hunter Grappling Hook state (Spider-Man / jungle-vine pendulum + gentle pull-in)
  const grapple = {
    phase: 'idle', // 'idle' | 'flying' | 'latched'
    hookPos: new THREE.Vector3(),
    hookVel: new THREE.Vector3(),
    anchor: new THREE.Vector3(),
    ropeLength: 0,
    flyDist: 0,
  };

  const keys = new Set();

  // Invisible 3D PointLights attached to camera for held Torch, Fireball, & Healing Touch
  const torchBaseIntensity = 9.5;
  const torchLight = new THREE.PointLight(0xff9240, torchBaseIntensity, 46, 1.05);
  torchLight.position.set(0.18, -0.04, -0.20);
  camera.add(torchLight);

  const fireballBaseIntensity = 3.2;
  const fireballLight = new THREE.PointLight(0xff5e1f, fireballBaseIntensity, 6.0, 2.0);
  fireballLight.position.set(0.0, -0.10, -0.24);
  fireballLight.visible = false;
  camera.add(fireballLight);

  const healBaseIntensity = 2.6;
  const healLight = new THREE.PointLight(0x4ade80, healBaseIntensity, 6.8, 1.7);
  healLight.position.set(0.0, -0.08, -0.26);
  healLight.visible = false;
  camera.add(healLight);

  // Fireball-equivalent warm light emitted while carrying a picked-up Furnace!
  const furnaceCarryBaseIntensity = 14;
  const furnaceCarryLight = new THREE.PointLight(0xff6b20, furnaceCarryBaseIntensity, 14, 1.7);
  furnaceCarryLight.position.set(0.0, -0.14, -0.42);
  furnaceCarryLight.visible = false;
  camera.add(furnaceCarryLight);

  const lightPhaseOffset = Math.random() * 100;
  let vmBobX = 0;
  let vmBobY = 0;

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const wishDir = new THREE.Vector3();
  const aimDir = new THREE.Vector3();
  const _toAnchor = new THREE.Vector3();

  function getMaxHealth() {
    return Math.max(1, Math.round(characterSheet.stats.maxHealth));
  }

  function getMaxResource() {
    return Math.max(1, Math.round(characterSheet.stats.maxResource || 100));
  }

  function notifyResource(force = false) {
    const maxRes = getMaxResource();
    const rounded = Math.round(resource);
    if (force || rounded !== lastReportedRes) {
      lastReportedRes = rounded;
      callbacks.onResourceChange?.(resource, maxRes, characterSheet.getClassDef().resource);
    }
  }

  function consumeResource(cost) {
    if (cost <= 0) return true;
    if (resource < cost) return false;
    resource = Math.max(0, resource - cost);
    notifyResource(true);
    return true;
  }

  function getActiveItem() {
    if (dead || craftingLocked) return 'none';
    if (carryingFurnace) return 'carrying_furnace';
    const slot = hotbarSlots[selectedSlotIndex];
    return slot?.templateId || 'none';
  }

  function hasTorch() {
    return hotbarSlots.some((s) => s && s.templateId === 'torch');
  }

  function releaseGrapple(notify = true) {
    if (grapple.phase === 'idle') return;
    grapple.phase = 'idle';
    if (notify) {
      callbacks.onGrappleStateChange?.(false, grapple.anchor);
    }
  }

  function updateHeldLights(elapsed) {
    const t = elapsed + lightPhaseOffset;
    if (torchLight.visible) {
      const flicker =
        Math.sin(t * 7.3) * 0.07
        + Math.sin(t * 17.1) * 0.045
        + Math.sin(t * 29.7) * 0.025;
      torchLight.intensity = torchBaseIntensity * (1 + flicker);
      torchLight.position.set(
        0.18 + Math.sin(t * 13.4) * 0.014,
        -0.04,
        -0.20 + Math.cos(t * 11.2) * 0.014
      );
    }
    if (fireballLight.visible) {
      const pulse = Math.sin(t * 6.5) * 0.12 + Math.sin(t * 15.2) * 0.06;
      const castFlash = castAnim > 0 ? Math.sin(castAnim * Math.PI) * 5.5 : 0;
      fireballLight.intensity = fireballBaseIntensity * (1 + pulse) + castFlash;
    }
    if (healLight.visible) {
      const pulse = Math.sin(t * 5.2) * 0.12;
      const healFlash = healAnim > 0 ? Math.sin(healAnim * Math.PI) * 8.0 : 0;
      healLight.intensity = healBaseIntensity * (1 + pulse) + healFlash;
    }
    if (furnaceCarryLight.visible) {
      const flicker = Math.sin(t * 11.4) * 0.07 + Math.sin(t * 23.2) * 0.04;
      furnaceCarryLight.intensity = furnaceCarryBaseIntensity * (1 + flicker);
    }
  }

  function syncHeldVisuals() {
    const active = getActiveItem();
    if (active !== 'grapple' && grapple.phase !== 'idle') {
      releaseGrapple(true);
    }
    torchLight.visible = active === 'torch';
    fireballLight.visible = active === 'fireball';
    healLight.visible = active === 'heal';
    furnaceCarryLight.visible = active === 'carrying_furnace';
    callbacks.onInventoryChange?.({
      hasTorch: hasTorch(),
      selectedSlotIndex,
      hotbarSlots,
      activeItem: active,
      carryingFurnace,
      craftingLocked,
    });
  }

  function setHotbarSlots(nextSlots) {
    hotbarSlots = [
      nextSlots?.[0] ? { templateId: nextSlots[0].templateId, stack: nextSlots[0].stack || 1 } : null,
      nextSlots?.[1] ? { templateId: nextSlots[1].templateId, stack: nextSlots[1].stack || 1 } : null,
      nextSlots?.[2] ? { templateId: nextSlots[2].templateId, stack: nextSlots[2].stack || 1 } : null,
    ];
    syncHeldVisuals();
  }

  function setCraftingLocked(isLocked) {
    craftingLocked = !!isLocked;
    if (craftingLocked) {
      primaryHeld = false;
      jumpQueued = false;
      keys.clear();
      releaseGrapple(true);
    }
    syncHeldVisuals();
  }

  function setCarryingFurnace(isCarrying) {
    carryingFurnace = !!isCarrying;
    if (carryingFurnace) {
      primaryHeld = false;
      releaseGrapple(true);
      equipAnim = 1;
    }
    syncHeldVisuals();
  }

  function triggerTossCarriedFurnace() {
    if (!carryingFurnace || dead) return false;
    camera.getWorldDirection(aimDir);
    const spawnOrigin = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(aimDir, 0.42)
      .add(new THREE.Vector3(0, -0.08, 0));
    const throwVel = aimDir
      .clone()
      .multiplyScalar(8.4)
      .add(new THREE.Vector3(velocity.x * 0.25, 1.8 + Math.max(0, velocity.y * 0.2), velocity.z * 0.25));
    carryingFurnace = false;
    actionCooldown = 0.28;
    equipAnim = 1;
    syncHeldVisuals();
    callbacks.onTossFurnace?.(spawnOrigin, throwVel);
    return true;
  }

  function selectSlotIndex(idx) {
    if (dead || craftingLocked) return;
    if (idx < 0 || idx > 2) return;
    if (carryingFurnace) {
      triggerTossCarriedFurnace();
    }
    if (idx === selectedSlotIndex) {
      syncHeldVisuals();
      return;
    }
    selectedSlotIndex = idx;
    equipAnim = 1;
    swingAnim = 0;
    castAnim = 0;
    healAnim = 0;
    syncHeldVisuals();
  }

  function cycleSlot(dir = 1) {
    if (dead || craftingLocked) return;
    if (carryingFurnace) {
      triggerTossCarriedFurnace();
    }
    const nextIdx = (selectedSlotIndex + dir + 3) % 3;
    selectSlotIndex(nextIdx);
  }

  function resetInventory() {
    selectedSlotIndex = 0;
    craftingLocked = false;
    carryingFurnace = false;
    actionCooldown = 0;
    equipAnim = 0;
    swingAnim = 0;
    castAnim = 0;
    healAnim = 0;
    primaryHeld = false;
    releaseGrapple(true);
    syncHeldVisuals();
  }

  function setHealth(val, cause = '') {
    const maxHp = getMaxHealth();
    const clamped = Math.max(0, Math.min(maxHp, Math.round(val)));
    const delta = clamped - health;
    health = clamped;
    callbacks.onHealthChange?.(health, maxHp, delta, cause);

    if (health <= 0 && !dead) {
      dead = true;
      craftingLocked = false;
      carryingFurnace = false;
      primaryHeld = false;
      jumpQueued = false;
      keys.clear();
      velocity.set(0, 0, 0);
      releaseGrapple(true);
      syncHeldVisuals();
      if (document.pointerLockElement === domElement) {
        document.exitPointerLock();
      }
      callbacks.onDeath?.(cause);
    }
  }

  function applyDamage(amount, cause = '') {
    if (dead || amount <= 0) return;
    setHealth(health - amount, cause);
  }

  function heal(amount) {
    if (dead || amount <= 0) return 0;
    const before = health;
    setHealth(health + amount, 'Healing Touch');
    return health - before;
  }

  function applyClassChange() {
    const maxHp = getMaxHealth();
    health = maxHp;
    resource = getMaxResource();
    smoothEyeY = position.y + characterSheet.getBody().eyeHeight;
    resetInventory();
    callbacks.onHealthChange?.(health, maxHp, 0, '');
    notifyResource(true);
  }

  function applyImpulse(ix, iy, iz) {
    if (dead) return;
    velocity.x += ix;
    velocity.y += iy;
    velocity.z += iz;

    const hSpeed = Math.hypot(velocity.x, velocity.z);
    if (hSpeed > MAX_BOOST_HORIZ_SPEED) {
      const s = MAX_BOOST_HORIZ_SPEED / hSpeed;
      velocity.x *= s;
      velocity.z *= s;
    }
    velocity.y = Math.max(-18, Math.min(MAX_BOOST_VERT_SPEED, velocity.y));

    if (iy > 0.5) {
      grounded = false;
      coyoteTimer = 0;
    }
  }

  function tryPrimaryAction() {
    if (!locked || dead || craftingLocked || actionCooldown > 0) return;
    if (carryingFurnace) {
      triggerTossCarriedFurnace();
      return;
    }
    const active = getActiveItem();
    if (active === 'none') return;

    camera.getWorldDirection(aimDir);

    if (active === 'pickaxe') {
      actionCooldown = characterSheet.stats.mineCooldown;
      swingAnim = 1.0;
      callbacks.onMineSwing?.(camera.position.clone(), aimDir.clone());
      return;
    }

    if (active === 'heal') {
      const manaCost = characterSheet.stats.healManaCost || 15;
      if (!consumeResource(manaCost)) return;
      actionCooldown = characterSheet.stats.healCooldown;
      healAnim = 1.0;
      callbacks.onHealCast?.(camera.position.clone(), aimDir.clone());
      return;
    }

    if (active === 'grapple') {
      if (grapple.phase === 'idle') {
        grapple.phase = 'flying';
        grapple.hookPos.copy(camera.position).addScaledVector(aimDir, 0.45);
        grapple.hookVel.copy(aimDir).multiplyScalar(characterSheet.stats.grappleSpeed);
        grapple.flyDist = 0;
        actionCooldown = 0.14;
        callbacks.onGrappleShoot?.();
        callbacks.onGrappleStateChange?.(true, grapple.hookPos, false);
      }
      return;
    }

    if (active === 'furnace') {
      actionCooldown = 0.30;
      callbacks.onPlaceFurnace?.(selectedSlotIndex, camera.position.clone(), aimDir.clone());
      return;
    }

    const spawnOrigin = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(aimDir, 0.28)
      .add(new THREE.Vector3(0, -0.06, 0));

    if (active === 'torch') {
      const throwVel = aimDir
        .clone()
        .multiplyScalar(8.4)
        .add(new THREE.Vector3(velocity.x * 0.25, 1.8 + Math.max(0, velocity.y * 0.2), velocity.z * 0.25));
      actionCooldown = 0.28;
      callbacks.onThrowTorch?.(selectedSlotIndex, spawnOrigin, throwVel);
    } else if (active === 'fireball') {
      const manaCost = characterSheet.stats.fireballManaCost || 20;
      if (!consumeResource(manaCost)) return;
      const castVel = aimDir
        .clone()
        .multiplyScalar(13.6)
        .add(new THREE.Vector3(velocity.x * 0.25, 2.5 + Math.max(0, velocity.y * 0.2), velocity.z * 0.25));
      actionCooldown = characterSheet.stats.fireballCooldown;
      castAnim = 1.0;
      callbacks.onCastFireball?.(spawnOrigin, castVel);
    }
  }

  function onKeyDown(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys.add(e.code);

    if (!locked || dead || craftingLocked) return;

    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      jumpQueued = true;
    } else if (e.code === 'Digit1') {
      selectSlotIndex(0);
    } else if (e.code === 'Digit2') {
      selectSlotIndex(1);
    } else if (e.code === 'Digit3') {
      selectSlotIndex(2);
    } else if (e.code === 'KeyQ' && !e.repeat) {
      cycleSlot(1);
    } else if (e.code === 'KeyE' && !e.repeat) {
      callbacks.onPickupRequest?.();
    }
  }

  function onKeyUp(e) {
    keys.delete(e.code);
  }

  function onMouseMove(e) {
    if (!locked || dead) return;
    yaw -= e.movementX * MOUSE_SENSITIVITY;
    pitch -= e.movementY * MOUSE_SENSITIVITY;
    pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
  }

  function onMouseDown(e) {
    if (!locked || dead || craftingLocked) return;
    // If carrying a picked-up Furnace, clicking ANY mouse button tosses it immediately!
    if (carryingFurnace) {
      e.preventDefault();
      triggerTossCarriedFurnace();
      return;
    }
    if (e.button === 0) {
      primaryHeld = true;
      tryPrimaryAction();
    } else if (e.button === 2) {
      e.preventDefault();
      camera.getWorldDirection(aimDir);
      callbacks.onRightClickTarget?.(camera.position.clone(), aimDir.clone());
    }
  }

  function onMouseUp(e) {
    if (e.button === 0) {
      primaryHeld = false;
      // Release Grappling Hook rope cleanly while retaining 100% of swing velocity!
      if (grapple.phase !== 'idle') {
        releaseGrapple(true);
      }
    }
  }

  function onWheel(e) {
    if (!locked || dead || craftingLocked) return;
    if (Math.abs(e.deltaY) > 4) {
      cycleSlot(e.deltaY > 0 ? 1 : -1);
    }
  }

  function onContextMenu(e) {
    if (locked) e.preventDefault();
  }

  function onPointerLockChange() {
    locked = document.pointerLockElement === domElement;
    if (!locked) {
      keys.clear();
      jumpQueued = false;
      primaryHeld = false;
      releaseGrapple(true);
    }
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('pointerlockchange', onPointerLockChange);

  function spawnAt(vec3, initialYaw = 0) {
    dead = false;
    const maxHp = getMaxHealth();
    health = maxHp;
    resource = getMaxResource();
    callbacks.onHealthChange?.(health, maxHp, 0, '');
    notifyResource(true);

    position.set(vec3.x, vec3.y, vec3.z);
    velocity.set(0, 0, 0);
    yaw = initialYaw;
    pitch = 0;
    bobTimer = 0;
    lastStepIndex = 0;
    landingDip = 0;
    smoothEyeY = vec3.y + characterSheet.getBody().eyeHeight;
    grounded = true;
    groundNormalY = 1.0;
    coyoteTimer = 0;
    jumpLockTimer = 0;
    jumpQueued = false;
    primaryHeld = false;
    releaseGrapple(true);
    syncHeldVisuals();
    syncCamera(0);
  }

  function syncCamera(bobOffset, cave = null) {
    const body = characterSheet.getBody();
    camera.position.set(position.x, smoothEyeY + bobOffset - landingDip, position.z);
    if (cave) {
      cave.pushPointOutOfTerrain(camera.position, body.camClearance);
    }
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  }

  function update(dt, elapsed, cave) {
    const body = characterSheet.getBody();
    const stats = characterSheet.stats;

    if (dead) {
      camera.position.set(position.x, position.y + Math.min(0.55, body.eyeHeight * 0.55), position.z);
      if (cave) cave.pushPointOutOfTerrain(camera.position, body.camClearance);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = yaw;
      camera.rotation.x = 0.25;
      camera.rotation.z = 0.28;
      return;
    }

    if (actionCooldown > 0) actionCooldown = Math.max(0, actionCooldown - dt);
    if (equipAnim > 0) equipAnim = Math.max(0, equipAnim - dt * 4.8);
    if (swingAnim > 0) swingAnim = Math.max(0, swingAnim - dt * 3.8);
    if (castAnim > 0) castAnim = Math.max(0, castAnim - dt * 3.5);
    if (healAnim > 0) healAnim = Math.max(0, healAnim - dt * 3.2);
    if (jumpLockTimer > 0) jumpLockTimer = Math.max(0, jumpLockTimer - dt);

    // Passive secondary resource regeneration (Mana: 1/s for Paladin & Wizard, Stamina: 10/s for Dwarf & Hunter)
    const maxRes = getMaxResource();
    if (resource < maxRes) {
      const regenRate = stats.resourceRegen || 1;
      resource = Math.min(maxRes, resource + regenRate * dt);
      notifyResource(false);
    }

    if (primaryHeld && locked && getActiveItem() === 'pickaxe' && actionCooldown <= 0) {
      tryPrimaryAction();
    }

    // --- Step Flying Grappling Hook Projectile ---
    if (grapple.phase === 'flying') {
      if (!primaryHeld || getActiveItem() !== 'grapple') {
        releaseGrapple(true);
      } else if (cave) {
        const stepDist = grapple.hookVel.length() * dt;
        const dir = grapple.hookVel.clone().normalize();
        const hit = cave.raycastTerrainHit(grapple.hookPos, dir, stepDist + 0.3);
        if (hit) {
          grapple.anchor.copy(hit.pos);
          grapple.hookPos.copy(hit.pos);
          grapple.phase = 'latched';
          const bodyCenterY = position.y + body.height * 0.65;
          const dist = Math.hypot(
            grapple.anchor.x - position.x,
            grapple.anchor.y - bodyCenterY,
            grapple.anchor.z - position.z
          );
          grapple.ropeLength = Math.max(2.0, Math.min(stats.grappleRange, dist));
          // Slight initial lift if grounded so swinging immediately feels crisp!
          if (grounded && grapple.anchor.y > position.y + body.height * 0.5) {
            velocity.y = Math.max(velocity.y, 2.2);
            grounded = false;
          }
          callbacks.onGrappleLatch?.(grapple.anchor);
          callbacks.onGrappleStateChange?.(true, grapple.anchor, true);
        } else {
          grapple.hookPos.addScaledVector(grapple.hookVel, dt);
          grapple.flyDist += stepDist;
          if (grapple.flyDist >= stats.grappleRange) {
            releaseGrapple(true);
          }
        }
      }
    }

    const isSwinging = grapple.phase === 'latched';
    const wasGrounded = grounded;
    const prevVelY = velocity.y;

    // 1. Movement (reads live class stats: moveSpeed, airAccel, gravity — locked during Crafting!)
    let inputZ = 0;
    let inputX = 0;
    if (locked && !craftingLocked) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;
    }

    wishDir.set(0, 0, 0);
    if (inputX !== 0 || inputZ !== 0) {
      forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      right.set(Math.cos(yaw), 0, -Math.sin(yaw));
      wishDir.addScaledVector(forward, inputZ);
      wishDir.addScaledVector(right, inputX);
      wishDir.normalize();
    }

    const moveSpeed = stats.moveSpeed;
    const airAccel = stats.airAccel;
    const gravity = stats.gravity;

    if (grounded && !isSwinging) {
      const damping = Math.exp(-GROUND_FRICTION * dt);
      velocity.x *= damping;
      velocity.z *= damping;

      if (wishDir.lengthSq() > 0) {
        const curAlongWish = velocity.x * wishDir.x + velocity.z * wishDir.z;
        const addLimit = Math.max(0, moveSpeed - curAlongWish);
        const addMag = Math.min(addLimit, GROUND_ACCEL * dt);
        velocity.x += wishDir.x * addMag;
        velocity.z += wishDir.z * addMag;
      }
    } else {
      // Lower drag while swinging so Spider-Man / jungle-vine arcs preserve momentum!
      const airDamp = Math.exp(-(isSwinging ? SWING_AIR_DRAG : AIR_DRAG) * dt);
      velocity.x *= airDamp;
      velocity.z *= airDamp;

      if (wishDir.lengthSq() > 0) {
        const swingCap = isSwinging ? moveSpeed * 2.1 : moveSpeed;
        const curAlongWish = velocity.x * wishDir.x + velocity.z * wishDir.z;
        const addLimit = Math.max(0, swingCap - curAlongWish);
        const addMag = Math.min(addLimit, (isSwinging ? airAccel * 1.15 : airAccel) * dt);
        velocity.x += wishDir.x * addMag;
        velocity.z += wishDir.z * addMag;
      }
    }

    // --- Spider-Man / Jungle-Vine Pendulum + Gentle Reel-In Pull ---
    if (isSwinging) {
      const centerY = position.y + body.height * 0.65;
      _toAnchor.set(
        grapple.anchor.x - position.x,
        grapple.anchor.y - centerY,
        grapple.anchor.z - position.z
      );
      const dist = _toAnchor.length();
      if (dist > 0.35) {
        _toAnchor.divideScalar(dist);

        // Gently shorten rope so it reels you in steadily while letting you swing freely!
        grapple.ropeLength = Math.max(2.0, Math.min(grapple.ropeLength, dist) - stats.grappleReelSpeed * dt);

        // Gentle inward pull toward anchor (pull-in + lift feel without killing swing momentum!)
        const pullMag = stats.grapplePull * dt;
        velocity.addScaledVector(_toAnchor, pullMag);

        // Taut rope pendulum constraint: cancel ONLY outward velocity away from anchor,
        // preserving 100% of tangential swing momentum!
        if (dist >= grapple.ropeLength) {
          const radialVel = velocity.dot(_toAnchor);
          if (radialVel < 0) {
            velocity.addScaledVector(_toAnchor, -radialVel);
          }
          // Soft positional tension pull back onto rope arc
          const stretch = dist - grapple.ropeLength;
          if (stretch > 0.02) {
            velocity.addScaledVector(_toAnchor, Math.min(8.5, stretch * 9.5) * dt);
          }
        }
      }
    }

    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    if (horizSpeed > MAX_BOOST_HORIZ_SPEED) {
      const scale = MAX_BOOST_HORIZ_SPEED / horizSpeed;
      velocity.x *= scale;
      velocity.z *= scale;
    } else if (grounded && !isSwinging && horizSpeed < 0.02 && wishDir.lengthSq() === 0) {
      velocity.x = 0;
      velocity.z = 0;
    }

    // 2. Single Jump OR Mid-Swing Vault Detach
    if (grounded && groundNormalY >= WALKABLE_NORMAL_Y) {
      coyoteTimer = COYOTE_TIME;
    } else {
      coyoteTimer = Math.max(0, coyoteTimer - dt);
    }

    if (jumpQueued && !craftingLocked) {
      jumpQueued = false;
      if (isSwinging) {
        // Space mid-swing vaults you upward off the vine while preserving 100% horizontal swing speed!
        releaseGrapple(true);
        velocity.y = Math.min(MAX_BOOST_VERT_SPEED, Math.max(velocity.y + 3.2, stats.jumpVelocity * 0.85));
        grounded = false;
        coyoteTimer = 0;
        jumpLockTimer = 0.22;
        callbacks.onJump?.();
      } else {
        const canJump =
          jumpLockTimer <= 0 &&
          (coyoteTimer > 0 || (cave && cave.canJumpOffTerrain(position, body.radius)));
        if (canJump) {
          velocity.y = Math.max(stats.jumpVelocity, velocity.y + stats.jumpVelocity);
          velocity.y = Math.min(MAX_BOOST_VERT_SPEED, velocity.y);
          grounded = false;
          coyoteTimer = 0;
          jumpLockTimer = 0.22;
          callbacks.onJump?.();
        }
      }
    }

    // 3. Stationary rest lock OR sub-stepped class-scaled capsule collision
    const stationary =
      grounded &&
      !isSwinging &&
      groundNormalY >= WALKABLE_NORMAL_Y &&
      wishDir.lengthSq() === 0 &&
      Math.hypot(velocity.x, velocity.z) < 0.04 &&
      Math.abs(velocity.y) < 0.04;

    if (stationary && cave && cave.hasWalkableSupport(position, body.radius)) {
      velocity.set(0, 0, 0);
    } else {
      if (!grounded || groundNormalY < WALKABLE_NORMAL_Y || isSwinging) {
        velocity.y -= gravity * dt;
      } else {
        velocity.y = 0;
      }

      const moveDist = velocity.length() * dt;
      const subSteps = Math.max(1, Math.min(8, Math.ceil(moveDist / 0.14)));
      const subDt = dt / subSteps;
      let stepWasGrounded = wasGrounded;

      for (let s = 0; s < subSteps; s++) {
        position.addScaledVector(velocity, subDt);
        if (cave) {
          const res = cave.resolvePlayerCapsule(position, velocity, stepWasGrounded, body.radius, body.height);
          grounded = res.grounded;
          groundNormalY = res.groundNormalY;
          stepWasGrounded = grounded;
        }
      }
    }

    // Small fall damage & landing dip on hard impact (reduced slightly when swinging cushioned)
    if (!wasGrounded && grounded && prevVelY < -2.6) {
      const impactSpeed = -prevVelY;
      landingDip = Math.min(0.11, impactSpeed * 0.012);
      if (impactSpeed > FALL_SAFE_SPEED) {
        const fallDmg = Math.max(3, Math.min(45, Math.round((impactSpeed - FALL_SAFE_SPEED) * 3.8)));
        applyDamage(fallDmg, 'Fall damage');
      }
    }
    landingDip *= Math.exp(-12 * dt);

    const targetEyeY = position.y + body.eyeHeight;
    if (grounded && Math.abs(targetEyeY - smoothEyeY) < 0.35) {
      smoothEyeY += (targetEyeY - smoothEyeY) * (1 - Math.exp(-26 * dt));
    } else {
      smoothEyeY = targetEyeY;
    }

    // 4. Head & 2D HUD viewmodel bobbing + footstep cadence
    const actualHorizSpeed = Math.hypot(velocity.x, velocity.z);
    if (grounded && actualHorizSpeed > 0.55) {
      const stepStride = body.scale < 0.75 ? 1.35 : 1.0; // Faster little dwarf footsteps!
      bobTimer += dt * (6.8 + actualHorizSpeed * 0.65) * stepStride;
      const stepIndex = Math.floor((bobTimer + Math.PI * 0.5) / Math.PI);
      if (stepIndex > lastStepIndex) {
        lastStepIndex = stepIndex;
        const underfootMat = cave ? cave.getMaterialUnderfoot(position) : undefined;
        callbacks.onFootstep?.(underfootMat);
      }
    }
    const bobScale = grounded ? Math.min(1, actualHorizSpeed / moveSpeed) : 0;
    const headBob = Math.sin(bobTimer) * 0.032 * body.scale * bobScale;
    syncCamera(headBob, cave);

    vmBobX = Math.cos(bobTimer * 0.5) * 2.2 * bobScale;
    vmBobY = Math.abs(Math.sin(bobTimer * 0.5)) * 3.0 * bobScale;

    updateHeldLights(elapsed);
  }

  function requestLock() {
    if (dead) return;
    if (document.pointerLockElement !== domElement && domElement.requestPointerLock) {
      try {
        const res = domElement.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore
      }
    }
  }

  function getAimRay() {
    camera.getWorldDirection(aimDir);
    return { origin: camera.position, dir: aimDir };
  }

  function getViewmodelState() {
    const active = getActiveItem();
    return {
      activeItem: active,
      isMining: primaryHeld && locked && active === 'pickaxe',
      grappleActive: grapple.phase === 'latched',
      grappleFiring: grapple.phase === 'flying',
      bobOffsetX: vmBobX,
      bobOffsetY: vmBobY,
      equipOffset: equipAnim * 22,
      visible: !dead && active !== 'none',
    };
  }

  function getGrappleState() {
    return {
      active: grapple.phase !== 'idle',
      latched: grapple.phase === 'latched',
      hookPos: grapple.hookPos,
      anchor: grapple.anchor,
    };
  }

  function getActiveLightInfo() {
    if (torchLight.visible) {
      const wp = new THREE.Vector3();
      torchLight.getWorldPosition(wp);
      return { x: wp.x, y: wp.y, z: wp.z, intensity: torchLight.intensity, distance: 46, decay: 1.05, r: 1.0, g: 0.62, b: 0.30 };
    }
    if (fireballLight.visible) {
      const wp = new THREE.Vector3();
      fireballLight.getWorldPosition(wp);
      return { x: wp.x, y: wp.y, z: wp.z, intensity: fireballLight.intensity, distance: 6.0, decay: 2.0, r: 1.0, g: 0.42, b: 0.16 };
    }
    if (healLight.visible) {
      const wp = new THREE.Vector3();
      healLight.getWorldPosition(wp);
      return { x: wp.x, y: wp.y, z: wp.z, intensity: healLight.intensity, distance: 6.8, decay: 1.7, r: 0.30, g: 1.0, b: 0.48 };
    }
    if (furnaceCarryLight.visible) {
      const wp = new THREE.Vector3();
      furnaceCarryLight.getWorldPosition(wp);
      return { x: wp.x, y: wp.y, z: wp.z, intensity: furnaceCarryLight.intensity, distance: 14, decay: 1.7, r: 1.0, g: 0.44, b: 0.16 };
    }
    return null;
  }

  function getNetworkState() {
    const active = getActiveItem();
    const itemCode = ITEM_META[active]?.netCode || 'n';
    const state = {
      x: Math.round(position.x * 1000) / 1000,
      y: Math.round(position.y * 1000) / 1000,
      z: Math.round(position.z * 1000) / 1000,
      yaw: Math.round(yaw * 1000) / 1000,
      pitch: Math.round(pitch * 1000) / 1000,
      spd: Math.round(Math.hypot(velocity.x, velocity.z) * 10) / 10,
      it: itemCode,
      cls: characterSheet.getClassDef().netCode,
      hp: health,
      mhp: getMaxHealth(),
      res: Math.round(resource),
      mres: getMaxResource(),
      dead: dead ? 1 : 0,
    };
    // Continuously sync active grapple hook world pos (flying OR latched!) so all players see rope & claw!
    if (!dead && grapple.phase !== 'idle') {
      state.ga = [
        Math.round(grapple.hookPos.x * 100) / 100,
        Math.round(grapple.hookPos.y * 100) / 100,
        Math.round(grapple.hookPos.z * 100) / 100,
      ];
    }
    return state;
  }

  syncHeldVisuals();

  return {
    position,
    velocity,
    spawnAt,
    update,
    updateTorch: (elapsed) => updateHeldLights(elapsed),
    requestLock,
    getAimRay,
    getActiveItem,
    getViewmodelState,
    getGrappleState,
    getActiveLightInfo,
    getNetworkState,
    applyDamage,
    heal,
    applyImpulse,
    applyClassChange,
    releaseGrapple,
    getHealth: () => health,
    getMaxHealth,
    getResource: () => resource,
    getMaxResource,
    consumeResource,
    isDead: () => dead,
    hasTorch,
    setHotbarSlots,
    getSelectedSlotIndex: () => selectedSlotIndex,
    setCraftingLocked,
    isCraftingLocked: () => craftingLocked,
    setCarryingFurnace,
    isCarryingFurnace: () => carryingFurnace,
    resetInventory,
    selectSlotIndex,
    isLocked: () => locked,
  };
}
