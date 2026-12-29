import * as THREE from 'three';
import { createTorch, createFireStaff, createPickaxe } from './torch.js';
import { WALKABLE_NORMAL_Y } from './dungeon.js';

const EYE_HEIGHT = 1.50;

// Brisk, floaty movement (no sprint, lower friction, lighter gravity & floatier jump)
const MOVE_SPEED = 5.6;
const GROUND_ACCEL = 23.0;
const GROUND_FRICTION = 5.2;
const AIR_ACCEL = 14.5;
const AIR_DRAG = 0.45;
const GRAVITY = 13.6;
const JUMP_VELOCITY = 6.25; // ~1.43m floaty single-jump arc
const COYOTE_TIME = 0.11;

const MOUSE_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI * 0.46;

const SLOTS = ['torch', 'staff', 'pickaxe'];

/**
 * First-person player controller with floaty inertia, single jump, 65-degree non-slip
 * slope collision, hold-to-mine Pickaxe, Fire Staff, and throwable Torch.
 */
export function createLocalPlayer(camera, domElement, callbacks = {}) {
  const position = new THREE.Vector3(0, 4, 0);
  const velocity = new THREE.Vector3(0, 0, 0);
  let yaw = 0;
  let pitch = 0;
  let bobTimer = 0;
  let landingDip = 0;
  let smoothEyeY = 4 + EYE_HEIGHT;
  let locked = false;
  let grounded = false;
  let groundNormalY = 1.0;
  let coyoteTimer = 0;
  let jumpLockTimer = 0;
  let jumpQueued = false;
  let primaryHeld = false;

  // Inventory state
  let hasTorch = true;
  let selectedSlot = 'torch'; // 'torch' | 'staff' | 'pickaxe'
  let actionCooldown = 0;
  let equipAnim = 0;
  let swingAnim = 0;
  let castAnim = 0;

  const keys = new Set();

  // Held viewmodels attached to camera
  const torch = createTorch({ isLocal: true });
  torch.group.position.set(0.36, -0.34, -0.54);
  torch.group.rotation.set(0.14, 0, -0.06);
  camera.add(torch.group);

  const staff = createFireStaff({ isLocal: true });
  staff.group.position.set(0.38, -0.38, -0.56);
  staff.group.rotation.set(0.16, -0.10, -0.05);
  staff.group.visible = false;
  staff.light.visible = false;
  camera.add(staff.group);

  const pickaxe = createPickaxe();
  pickaxe.group.position.set(0.38, -0.30, -0.52);
  pickaxe.group.rotation.set(0.18, -0.12, 0.08);
  pickaxe.group.visible = false;
  camera.add(pickaxe.group);

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const wishDir = new THREE.Vector3();
  const aimDir = new THREE.Vector3();

  function getActiveItem() {
    if (selectedSlot === 'staff') return 'staff';
    if (selectedSlot === 'pickaxe') return 'pickaxe';
    return hasTorch ? 'torch' : 'none';
  }

  function syncHeldVisuals() {
    const active = getActiveItem();
    torch.group.visible = active === 'torch';
    torch.light.visible = active === 'torch';
    staff.group.visible = active === 'staff';
    staff.light.visible = active === 'staff';
    pickaxe.group.visible = active === 'pickaxe';
    callbacks.onInventoryChange?.({ hasTorch, selectedSlot, activeItem: active });
  }

  function selectSlot(slot) {
    if (slot === selectedSlot) return;
    selectedSlot = slot;
    equipAnim = 1;
    swingAnim = 0;
    castAnim = 0;
    syncHeldVisuals();
  }

  function cycleSlot(dir = 1) {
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

  function tryPrimaryAction() {
    if (!locked || actionCooldown > 0) return;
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
      // Heavy fireball with clear gravity drop arc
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

    if (!locked) return;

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
    if (!locked) return;
    yaw -= e.movementX * MOUSE_SENSITIVITY;
    pitch -= e.movementY * MOUSE_SENSITIVITY;
    pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
  }

  function onMouseDown(e) {
    if (!locked) return;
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
    if (!locked) return;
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
    position.set(vec3.x, vec3.y, vec3.z);
    velocity.set(0, 0, 0);
    yaw = initialYaw;
    pitch = 0;
    bobTimer = 0;
    landingDip = 0;
    smoothEyeY = vec3.y + EYE_HEIGHT;
    grounded = true;
    groundNormalY = 1.0;
    coyoteTimer = 0;
    jumpLockTimer = 0;
    jumpQueued = false;
    primaryHeld = false;
    syncCamera(0);
  }

  function syncCamera(bobOffset, cave = null) {
    camera.position.set(position.x, smoothEyeY + bobOffset - landingDip, position.z);
    if (cave) {
      // Belt-and-suspenders guard: keep camera lens strictly in open air away from any acute voxel face
      cave.pushPointOutOfTerrain(camera.position, 0.24);
    }
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  }

  function update(dt, elapsed, cave) {
    if (actionCooldown > 0) actionCooldown = Math.max(0, actionCooldown - dt);
    if (equipAnim > 0) equipAnim = Math.max(0, equipAnim - dt * 4.8);
    if (swingAnim > 0) swingAnim = Math.max(0, swingAnim - dt * 3.8);
    if (castAnim > 0) castAnim = Math.max(0, castAnim - dt * 3.5);
    if (jumpLockTimer > 0) jumpLockTimer = Math.max(0, jumpLockTimer - dt);

    // Hold-to-mine while holding Left Click with Pickaxe
    if (primaryHeld && locked && getActiveItem() === 'pickaxe' && actionCooldown <= 0) {
      tryPrimaryAction();
    }

    const wasGrounded = grounded;
    const prevVelY = velocity.y;

    // 1. Floaty brisk horizontal movement (no sprint, lower friction, high air control)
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
        velocity.x += wishDir.x * GROUND_ACCEL * dt;
        velocity.z += wishDir.z * GROUND_ACCEL * dt;
      }
    } else {
      const airDamp = Math.exp(-AIR_DRAG * dt);
      velocity.x *= airDamp;
      velocity.z *= airDamp;

      if (wishDir.lengthSq() > 0) {
        velocity.x += wishDir.x * AIR_ACCEL * dt;
        velocity.z += wishDir.z * AIR_ACCEL * dt;
      }
    }

    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    if (horizSpeed > MOVE_SPEED) {
      const scale = MOVE_SPEED / horizSpeed;
      velocity.x *= scale;
      velocity.z *= scale;
    } else if (horizSpeed < 0.02 && wishDir.lengthSq() === 0) {
      velocity.x = 0;
      velocity.z = 0;
    }

    // 2. Single jump: allowed whenever any non-steep (<= 65 deg) terrain is close underneath
    //    (prevents voxel bumps lifting feet from blocking jumps, while disallowing >65 deg walls
    //    and preventing mid-air double jumps via jumpLockTimer)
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
        velocity.y = JUMP_VELOCITY;
        grounded = false;
        coyoteTimer = 0;
        jumpLockTimer = 0.22; // Prevents double-jumping during initial ascent past 0.44m probe
      }
    }

    // 3. Stationary rest lock: when standing completely still on a walkable edge/slope (<= 65 deg),
    // verify support without running micro-push collision iterations (eliminates 100% of standing jitter!)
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

      position.addScaledVector(velocity, dt);

      if (cave) {
        const res = cave.resolvePlayerCapsule(position, velocity, wasGrounded);
        grounded = res.grounded;
        groundNormalY = res.groundNormalY;
      }
    }

    // Smooth micro-steps in eye height when grounded so crossing curved edges feels silk-smooth
    const targetEyeY = position.y + EYE_HEIGHT;
    if (grounded && Math.abs(targetEyeY - smoothEyeY) < 0.35) {
      smoothEyeY += (targetEyeY - smoothEyeY) * (1 - Math.exp(-26 * dt));
    } else {
      smoothEyeY = targetEyeY;
    }

    if (!wasGrounded && grounded && prevVelY < -2.6) {
      landingDip = Math.min(0.10, Math.abs(prevVelY) * 0.012);
    }
    landingDip *= Math.exp(-12 * dt);

    // 4. Head & viewmodel bobbing
    const actualHorizSpeed = Math.hypot(velocity.x, velocity.z);
    if (grounded && actualHorizSpeed > 0.35) {
      bobTimer += dt * (7.2 + actualHorizSpeed * 0.5);
    }
    const bobScale = grounded ? Math.min(1, actualHorizSpeed / MOVE_SPEED) : 0;
    const headBob = Math.sin(bobTimer) * 0.038 * bobScale;
    syncCamera(headBob, cave);

    const swayX = Math.cos(bobTimer * 0.5) * 0.02 * bobScale;
    const swayY = Math.abs(Math.sin(bobTimer * 0.5)) * -0.02 * bobScale
      + Math.sin(elapsed * 1.8) * 0.005
      - equipAnim * 0.16;

    torch.group.position.set(0.36 + swayX, -0.34 + swayY, -0.54);

    // Fire Staff recoil pulse on cast
    const castKick = Math.sin(castAnim * Math.PI);
    staff.group.position.set(
      0.38 + swayX,
      -0.38 + swayY + castKick * 0.05,
      -0.56 + castKick * 0.10
    );
    staff.group.rotation.set(
      0.16 + castKick * 0.28,
      -0.10,
      -0.05
    );

    // Pickaxe swing arc animation
    const swingCurve = Math.sin(swingAnim * Math.PI);
    pickaxe.group.position.set(
      0.38 + swayX - swingCurve * 0.10,
      -0.30 + swayY - swingCurve * 0.08,
      -0.52 - swingCurve * 0.16
    );
    pickaxe.group.rotation.set(
      0.18 - swingCurve * 1.15,
      -0.12 + swingCurve * 0.25,
      0.08 + swingCurve * 0.22
    );

    if (torch.group.visible) torch.update(elapsed);
    if (staff.group.visible) staff.update(elapsed);
  }

  function requestLock() {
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
    };
  }

  syncHeldVisuals();

  return {
    position,
    velocity,
    spawnAt,
    update,
    updateTorch: (elapsed) => torch.update(elapsed),
    requestLock,
    getAimRay,
    getActiveItem,
    getNetworkState,
    hasTorch: () => hasTorch,
    giveTorch,
    resetInventory,
    selectSlot,
    isLocked: () => locked,
  };
}
