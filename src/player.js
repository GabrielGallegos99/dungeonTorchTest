import * as THREE from 'three';
import { WALKABLE_NORMAL_Y } from './dungeon.js';

const EYE_HEIGHT = 1.50;

// Calm floaty movement (-25% speed vs 5.6, -15% mid-air horizontal accel vs 14.5)
const MOVE_SPEED = 4.2;
const GROUND_ACCEL = 18.0;
const GROUND_FRICTION = 5.0;
const AIR_ACCEL = 12.3;
const AIR_DRAG = 0.42;
const MAX_BOOST_HORIZ_SPEED = 14.0; // Allows additive fireball rocket-jump horizontal boosts!
const MAX_BOOST_VERT_SPEED = 10.8;  // Allows additive jump + fireball vertical boosts safely!

const GRAVITY = 13.6;
const JUMP_VELOCITY = 6.25; // Full jump height ≈ 1.44m; half-jump velocity ≈ 4.42 m/s
const COYOTE_TIME = 0.11;

// Health & fall damage
export const MAX_HEALTH = 100;
const FALL_SAFE_SPEED = 8.8; // Normal jump lands at ~6.25 m/s; only significant drops hurt

const MOUSE_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI * 0.46;

const SLOTS = ['torch', 'staff', 'pickaxe'];

/**
 * First-person player controller with floaty movement, sub-stepped anti-clip collision,
 * additive fireball knockback support, health/fall damage, death state, and 3 items.
 */
export function createLocalPlayer(camera, domElement, callbacks = {}) {
  const position = new THREE.Vector3(0, 4, 0);
  const velocity = new THREE.Vector3(0, 0, 0);
  let yaw = 0;
  let pitch = 0;
  let bobTimer = 0;
  let lastStepIndex = 0;
  let landingDip = 0;
  let smoothEyeY = 4 + EYE_HEIGHT;
  let locked = false;
  let grounded = false;
  let groundNormalY = 1.0;
  let coyoteTimer = 0;
  let jumpLockTimer = 0;
  let jumpQueued = false;
  let primaryHeld = false;

  // Health & death state
  let health = MAX_HEALTH;
  let dead = false;

  // Inventory state
  let hasTorch = true;
  let selectedSlot = 'torch'; // 'torch' | 'staff' | 'pickaxe'
  let actionCooldown = 0;
  let equipAnim = 0;
  let swingAnim = 0;
  let castAnim = 0;

  const keys = new Set();

  // First-person held items are rendered as 2D client-side HUD GIF overlays (no 3D viewmodel meshes!).
  // We keep only the invisible 3D PointLights attached to the camera for real cave illumination.
  const torchBaseIntensity = 9.5;
  const torchLight = new THREE.PointLight(0xff9240, torchBaseIntensity, 46, 1.05);
  torchLight.position.set(0.18, -0.04, -0.20);
  camera.add(torchLight);

  const staffBaseIntensity = 3.2;
  const staffLight = new THREE.PointLight(0xff5e1f, staffBaseIntensity, 6.0, 2.0);
  staffLight.position.set(0.0, -0.10, -0.24);
  staffLight.visible = false;
  camera.add(staffLight);

  const lightPhaseOffset = Math.random() * 100;
  let vmBobX = 0;
  let vmBobY = 0;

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
    if (staffLight.visible) {
      const pulse = Math.sin(t * 6.5) * 0.12 + Math.sin(t * 15.2) * 0.06;
      const castFlash = castAnim > 0 ? Math.sin(castAnim * Math.PI) * 5.5 : 0;
      staffLight.intensity = staffBaseIntensity * (1 + pulse) + castFlash;
    }
  }

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const wishDir = new THREE.Vector3();
  const aimDir = new THREE.Vector3();

  function getActiveItem() {
    if (dead) return 'none';
    if (selectedSlot === 'staff') return 'staff';
    if (selectedSlot === 'pickaxe') return 'pickaxe';
    return hasTorch ? 'torch' : 'none';
  }

  function syncHeldVisuals() {
    const active = getActiveItem();
    torchLight.visible = active === 'torch';
    staffLight.visible = active === 'staff';
    callbacks.onInventoryChange?.({ hasTorch, selectedSlot, activeItem: active });
  }

  function selectSlot(slot) {
    if (dead || slot === selectedSlot) return;
    selectedSlot = slot;
    equipAnim = 1;
    swingAnim = 0;
    castAnim = 0;
    syncHeldVisuals();
  }

  function cycleSlot(dir = 1) {
    if (dead) return;
    const i = SLOTS.indexOf(selectedSlot);
    selectSlot(SLOTS[(i + dir + SLOTS.length) % SLOTS.length]);
  }

  function giveTorch() {
    hasTorch = true;
    selectedSlot = 'torch';
    equipAnim = 1;
    syncHeldVisuals();
  }

  function resetInventory() {
    hasTorch = true;
    selectedSlot = 'torch';
    actionCooldown = 0;
    equipAnim = 0;
    swingAnim = 0;
    castAnim = 0;
    primaryHeld = false;
    syncHeldVisuals();
  }

  function setHealth(val, cause = '') {
    const clamped = Math.max(0, Math.min(MAX_HEALTH, Math.round(val)));
    const delta = clamped - health;
    health = clamped;
    callbacks.onHealthChange?.(health, MAX_HEALTH, delta, cause);

    if (health <= 0 && !dead) {
      dead = true;
      primaryHeld = false;
      jumpQueued = false;
      keys.clear();
      velocity.set(0, 0, 0);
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

  /**
   * Adds explosive pushback directly onto current player velocity (additive rocket-jump!).
   * Sub-stepped collision during update() ensures pushback never clips the player into terrain.
   */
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
    velocity.y = Math.max(-16, Math.min(MAX_BOOST_VERT_SPEED, velocity.y));

    if (iy > 0.5) {
      grounded = false;
      coyoteTimer = 0;
    }
  }

  function tryPrimaryAction() {
    if (!locked || dead || actionCooldown > 0) return;
    const active = getActiveItem();
    if (active === 'none') return;

    camera.getWorldDirection(aimDir);

    if (active === 'pickaxe') {
      actionCooldown = 0.30;
      swingAnim = 1.0;
      callbacks.onMineSwing?.(camera.position.clone(), aimDir.clone());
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
      hasTorch = false;
      actionCooldown = 0.28;
      syncHeldVisuals();
      callbacks.onThrowTorch?.(spawnOrigin, throwVel);
    } else if (active === 'staff') {
      const castVel = aimDir
        .clone()
        .multiplyScalar(13.6)
        .add(new THREE.Vector3(velocity.x * 0.25, 2.5 + Math.max(0, velocity.y * 0.2), velocity.z * 0.25));
      actionCooldown = 0.55;
      castAnim = 1.0;
      callbacks.onCastFireball?.(spawnOrigin, castVel);
    }
  }

  function onKeyDown(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys.add(e.code);

    if (!locked || dead) return;

    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      jumpQueued = true;
    } else if (e.code === 'Digit1') {
      selectSlot('torch');
    } else if (e.code === 'Digit2') {
      selectSlot('staff');
    } else if (e.code === 'Digit3') {
      selectSlot('pickaxe');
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
    if (!locked || dead) return;
    if (e.button === 0) {
      primaryHeld = true;
      tryPrimaryAction();
    } else if (e.button === 2) {
      callbacks.onPickupRequest?.();
    }
  }

  function onMouseUp(e) {
    if (e.button === 0) {
      primaryHeld = false;
    }
  }

  function onWheel(e) {
    if (!locked || dead) return;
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
    health = MAX_HEALTH;
    callbacks.onHealthChange?.(health, MAX_HEALTH, 0, '');

    position.set(vec3.x, vec3.y, vec3.z);
    velocity.set(0, 0, 0);
    yaw = initialYaw;
    pitch = 0;
    bobTimer = 0;
    lastStepIndex = 0;
    landingDip = 0;
    smoothEyeY = vec3.y + EYE_HEIGHT;
    grounded = true;
    groundNormalY = 1.0;
    coyoteTimer = 0;
    jumpLockTimer = 0;
    jumpQueued = false;
    primaryHeld = false;
    syncHeldVisuals();
    syncCamera(0);
  }

  function syncCamera(bobOffset, cave = null) {
    camera.position.set(position.x, smoothEyeY + bobOffset - landingDip, position.z);
    if (cave) {
      cave.pushPointOutOfTerrain(camera.position, 0.24);
    }
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  }

  function update(dt, elapsed, cave) {
    if (dead) {
      // Slightly lower collapsed camera angle while dead screen is visible
      camera.position.set(position.x, position.y + 0.55, position.z);
      if (cave) cave.pushPointOutOfTerrain(camera.position, 0.24);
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
    if (jumpLockTimer > 0) jumpLockTimer = Math.max(0, jumpLockTimer - dt);

    if (primaryHeld && locked && getActiveItem() === 'pickaxe' && actionCooldown <= 0) {
      tryPrimaryAction();
    }

    const wasGrounded = grounded;
    const prevVelY = velocity.y;

    // 1. Calm floaty horizontal movement (-25% speed, -15% mid-air accel, preserves blast boosts!)
    let inputZ = 0;
    let inputX = 0;
    if (locked) {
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

    if (grounded) {
      const damping = Math.exp(-GROUND_FRICTION * dt);
      velocity.x *= damping;
      velocity.z *= damping;

      if (wishDir.lengthSq() > 0) {
        const curAlongWish = velocity.x * wishDir.x + velocity.z * wishDir.z;
        const addLimit = Math.max(0, MOVE_SPEED - curAlongWish);
        const addMag = Math.min(addLimit, GROUND_ACCEL * dt);
        velocity.x += wishDir.x * addMag;
        velocity.z += wishDir.z * addMag;
      }
    } else {
      const airDamp = Math.exp(-AIR_DRAG * dt);
      velocity.x *= airDamp;
      velocity.z *= airDamp;

      // Air steering adds velocity up to MOVE_SPEED along wishDir WITHOUT erasing higher blast speed!
      if (wishDir.lengthSq() > 0) {
        const curAlongWish = velocity.x * wishDir.x + velocity.z * wishDir.z;
        const addLimit = Math.max(0, MOVE_SPEED - curAlongWish);
        const addMag = Math.min(addLimit, AIR_ACCEL * dt);
        velocity.x += wishDir.x * addMag;
        velocity.z += wishDir.z * addMag;
      }
    }

    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    if (horizSpeed > MAX_BOOST_HORIZ_SPEED) {
      const scale = MAX_BOOST_HORIZ_SPEED / horizSpeed;
      velocity.x *= scale;
      velocity.z *= scale;
    } else if (grounded && horizSpeed < 0.02 && wishDir.lengthSq() === 0) {
      velocity.x = 0;
      velocity.z = 0;
    }

    // 2. Single jump (works whenever any <= 65 deg terrain is close underneath)
    if (grounded && groundNormalY >= WALKABLE_NORMAL_Y) {
      coyoteTimer = COYOTE_TIME;
    } else {
      coyoteTimer = Math.max(0, coyoteTimer - dt);
    }

    if (jumpQueued) {
      jumpQueued = false;
      const canJump =
        jumpLockTimer <= 0 &&
        (coyoteTimer > 0 || (cave && cave.canJumpOffTerrain(position)));
      if (canJump) {
        velocity.y = Math.max(JUMP_VELOCITY, velocity.y + JUMP_VELOCITY);
        velocity.y = Math.min(MAX_BOOST_VERT_SPEED, velocity.y);
        grounded = false;
        coyoteTimer = 0;
        jumpLockTimer = 0.22;
        callbacks.onJump?.();
      }
    }

    // 3. Stationary rest lock OR sub-stepped collision integration (prevents blast pushback clipping!)
    const stationary =
      grounded &&
      groundNormalY >= WALKABLE_NORMAL_Y &&
      wishDir.lengthSq() === 0 &&
      Math.hypot(velocity.x, velocity.z) < 0.04 &&
      Math.abs(velocity.y) < 0.04;

    if (stationary && cave && cave.hasWalkableSupport(position)) {
      velocity.set(0, 0, 0);
    } else {
      if (!grounded || groundNormalY < WALKABLE_NORMAL_Y) {
        velocity.y -= GRAVITY * dt;
      } else {
        velocity.y = 0;
      }

      // Sub-step movement whenever moving fast (e.g. fireball pushback) so player NEVER enters terrain
      const moveDist = velocity.length() * dt;
      const subSteps = Math.max(1, Math.min(8, Math.ceil(moveDist / 0.14)));
      const subDt = dt / subSteps;
      let stepWasGrounded = wasGrounded;

      for (let s = 0; s < subSteps; s++) {
        position.addScaledVector(velocity, subDt);
        if (cave) {
          const res = cave.resolvePlayerCapsule(position, velocity, stepWasGrounded);
          grounded = res.grounded;
          groundNormalY = res.groundNormalY;
          stepWasGrounded = grounded;
        }
      }
    }

    // Small fall damage & landing dip on hard impact
    if (!wasGrounded && grounded && prevVelY < -2.6) {
      const impactSpeed = -prevVelY;
      landingDip = Math.min(0.11, impactSpeed * 0.012);
      if (impactSpeed > FALL_SAFE_SPEED) {
        const fallDmg = Math.max(3, Math.min(45, Math.round((impactSpeed - FALL_SAFE_SPEED) * 3.8)));
        applyDamage(fallDmg, 'Fall damage');
      }
    }
    landingDip *= Math.exp(-12 * dt);

    const targetEyeY = position.y + EYE_HEIGHT;
    if (grounded && Math.abs(targetEyeY - smoothEyeY) < 0.35) {
      smoothEyeY += (targetEyeY - smoothEyeY) * (1 - Math.exp(-26 * dt));
    } else {
      smoothEyeY = targetEyeY;
    }

    // 4. Head & viewmodel bobbing + footstep cadence
    const actualHorizSpeed = Math.hypot(velocity.x, velocity.z);
    if (grounded && actualHorizSpeed > 0.55) {
      bobTimer += dt * (6.8 + actualHorizSpeed * 0.65);
      const stepIndex = Math.floor((bobTimer + Math.PI * 0.5) / Math.PI);
      if (stepIndex > lastStepIndex) {
        lastStepIndex = stepIndex;
        const underfootMat = cave ? cave.getMaterialUnderfoot(position) : undefined;
        callbacks.onFootstep?.(underfootMat);
      }
    }
    const bobScale = grounded ? Math.min(1, actualHorizSpeed / MOVE_SPEED) : 0;
    const headBob = Math.sin(bobTimer) * 0.036 * bobScale;
    syncCamera(headBob, cave);

    // Subtle 2D pixel-space bob for client-side HUD overlay (downward-only so wrists stay anchored)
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

  function getNetworkState() {
    const active = getActiveItem();
    const itemCode =
      active === 'torch' ? 't' :
      active === 'staff' ? 'f' :
      active === 'pickaxe' ? 'p' : 'n';
    return {
      x: Math.round(position.x * 1000) / 1000,
      y: Math.round(position.y * 1000) / 1000,
      z: Math.round(position.z * 1000) / 1000,
      yaw: Math.round(yaw * 1000) / 1000,
      pitch: Math.round(pitch * 1000) / 1000,
      spd: Math.round(Math.hypot(velocity.x, velocity.z) * 10) / 10,
      it: itemCode,
      dead: dead ? 1 : 0,
    };
  }

  function getViewmodelState() {
    const active = getActiveItem();
    return {
      activeItem: active,
      isMining: primaryHeld && locked && active === 'pickaxe',
      bobOffsetX: vmBobX,
      bobOffsetY: vmBobY,
      equipOffset: equipAnim * 22,
      visible: !dead && active !== 'none',
    };
  }

  function getActiveLightInfo() {
    if (torchLight.visible) {
      const wp = new THREE.Vector3();
      torchLight.getWorldPosition(wp);
      return { x: wp.x, y: wp.y, z: wp.z, intensity: torchLight.intensity, distance: 46, decay: 1.05, r: 1.0, g: 0.62, b: 0.30 };
    }
    if (staffLight.visible) {
      const wp = new THREE.Vector3();
      staffLight.getWorldPosition(wp);
      return { x: wp.x, y: wp.y, z: wp.z, intensity: staffLight.intensity, distance: 6.0, decay: 2.0, r: 1.0, g: 0.42, b: 0.16 };
    }
    return null;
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
    getActiveLightInfo,
    getNetworkState,
    applyDamage,
    applyImpulse,
    getHealth: () => health,
    isDead: () => dead,
    hasTorch: () => hasTorch,
    giveTorch,
    resetInventory,
    selectSlot,
    isLocked: () => locked,
  };
}
