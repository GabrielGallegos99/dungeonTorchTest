import * as THREE from 'three';
import { createTorch, createDynamite, createPickaxe } from './torch.js';

const EYE_HEIGHT = 1.50;

// Unified brisk fluid movement (no sprint, lower friction, higher speed)
const MOVE_SPEED = 5.4;
const GROUND_ACCEL = 28.0;
const GROUND_FRICTION = 7.0;
const AIR_ACCEL = 10.5;
const AIR_DRAG = 0.9;
const GRAVITY = 19.5;
const JUMP_VELOCITY = 7.15;
const COYOTE_TIME = 0.09;

const MOUSE_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI * 0.46;

const SLOTS = ['torch', 'dynamite', 'pickaxe'];

/**
 * First-person player controller with fluid inertia, single jump, smooth density-field
 * capsule collision, and 3 switchable items: Torch, Dynamite, Pickaxe.
 */
export function createLocalPlayer(camera, domElement, callbacks = {}) {
  const position = new THREE.Vector3(0, 4, 0);
  const velocity = new THREE.Vector3(0, 0, 0);
  let yaw = 0;
  let pitch = 0;
  let bobTimer = 0;
  let landingDip = 0;
  let locked = false;
  let grounded = false;
  let coyoteTimer = 0;
  let jumpQueued = false;

  // Inventory state
  let hasTorch = true;
  let selectedSlot = 'torch'; // 'torch' | 'dynamite' | 'pickaxe'
  let actionCooldown = 0;
  let equipAnim = 0;
  let swingAnim = 0; // 0..1 pickaxe swing arc

  const keys = new Set();

  // Held viewmodels attached to camera
  const torch = createTorch({ isLocal: true });
  torch.group.position.set(0.36, -0.34, -0.54);
  torch.group.rotation.set(0.14, 0, -0.06);
  camera.add(torch.group);

  const dynamite = createDynamite({ isLocal: true });
  dynamite.group.position.set(0.34, -0.32, -0.50);
  dynamite.group.rotation.set(0.22, -0.18, -0.08);
  dynamite.group.visible = false;
  dynamite.light.visible = false;
  camera.add(dynamite.group);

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
    if (selectedSlot === 'dynamite') return 'dynamite';
    if (selectedSlot === 'pickaxe') return 'pickaxe';
    return hasTorch ? 'torch' : 'none';
  }

  function syncHeldVisuals() {
    const active = getActiveItem();
    torch.group.visible = active === 'torch';
    torch.light.visible = active === 'torch';
    dynamite.group.visible = active === 'dynamite';
    dynamite.light.visible = active === 'dynamite';
    pickaxe.group.visible = active === 'pickaxe';
    callbacks.onInventoryChange?.({ hasTorch, selectedSlot, activeItem: active });
  }

  function selectSlot(slot) {
    if (slot === selectedSlot) return;
    selectedSlot = slot;
    equipAnim = 1;
    swingAnim = 0;
    syncHeldVisuals();
  }

  function cycleSlot(dir = 1) {
    const idx = SLOTS.indexOf(selectedSlot);
    const next = SLOTS[(idx + dir + SLOTS.length) % SLOTS.length];
    selectSlot(next);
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
    syncHeldVisuals();
  }

  function tryPrimaryAction() {
    if (!locked || actionCooldown > 0) return;
    const active = getActiveItem();
    if (active === 'none') return;

    camera.getWorldDirection(aimDir);

    if (active === 'pickaxe') {
      actionCooldown = 0.34;
      swingAnim = 1.0;
      callbacks.onMineSwing?.(camera.position.clone(), aimDir.clone());
      return;
    }

    // Spawn safely inside the player's collision sphere so point-blank throws never clip terrain
    const spawnOrigin = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(aimDir, 0.24)
      .add(new THREE.Vector3(0, -0.06, 0));

    if (active === 'torch') {
      const throwVel = aimDir
        .clone()
        .multiplyScalar(8.6)
        .add(new THREE.Vector3(velocity.x * 0.28, 1.8 + Math.max(0, velocity.y * 0.2), velocity.z * 0.28));
      hasTorch = false;
      actionCooldown = 0.28;
      syncHeldVisuals();
      callbacks.onThrowTorch?.(spawnOrigin, throwVel);
    } else if (active === 'dynamite') {
      const throwVel = aimDir
        .clone()
        .multiplyScalar(11.0)
        .add(new THREE.Vector3(velocity.x * 0.32, 2.2 + Math.max(0, velocity.y * 0.25), velocity.z * 0.32));
      actionCooldown = 0.42;
      equipAnim = 1;
      callbacks.onThrowDynamite?.(spawnOrigin, throwVel);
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
      selectSlot('dynamite');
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
      tryPrimaryAction();
    } else if (e.button === 2) {
      callbacks.onPickupRequest?.();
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
    }
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mousedown', onMouseDown);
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
    grounded = true;
    coyoteTimer = 0;
    jumpQueued = false;
    syncCamera(0);
  }

  function syncCamera(bobOffset) {
    camera.position.set(position.x, position.y + EYE_HEIGHT + bobOffset - landingDip, position.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  }

  function update(dt, elapsed, cave) {
    if (actionCooldown > 0) actionCooldown = Math.max(0, actionCooldown - dt);
    if (equipAnim > 0) equipAnim = Math.max(0, equipAnim - dt * 4.8);
    if (swingAnim > 0) swingAnim = Math.max(0, swingAnim - dt * 3.6);

    const wasGrounded = grounded;
    const prevVelY = velocity.y;

    // 1. Unified brisk fluid movement (no sprint, lower friction)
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
    } else if (horizSpeed < 0.025 && wishDir.lengthSq() === 0) {
      velocity.x = 0;
      velocity.z = 0;
    }

    // 2. Single jump with coyote grace
    if (grounded) {
      coyoteTimer = COYOTE_TIME;
    } else {
      coyoteTimer = Math.max(0, coyoteTimer - dt);
    }

    if (jumpQueued) {
      jumpQueued = false;
      if (coyoteTimer > 0) {
        velocity.y = JUMP_VELOCITY;
        grounded = false;
        coyoteTimer = 0;
      }
    }

    // 3. Gravity + smooth capsule collision against Surface Nets density field
    velocity.y -= GRAVITY * dt;
    position.addScaledVector(velocity, dt);

    if (cave) {
      grounded = cave.resolvePlayerCapsule(position, velocity, wasGrounded);
    }

    if (!wasGrounded && grounded && prevVelY < -3.0) {
      landingDip = Math.min(0.11, Math.abs(prevVelY) * 0.012);
    }
    landingDip *= Math.exp(-14 * dt);

    // 4. Head & held-item bobbing
    const actualHorizSpeed = Math.hypot(velocity.x, velocity.z);
    if (grounded && actualHorizSpeed > 0.35) {
      bobTimer += dt * (7.5 + actualHorizSpeed * 0.55);
    }
    const bobScale = grounded ? Math.min(1, actualHorizSpeed / MOVE_SPEED) : 0;
    const headBob = Math.sin(bobTimer) * 0.042 * bobScale;
    syncCamera(headBob);

    const swayX = Math.cos(bobTimer * 0.5) * 0.022 * bobScale;
    const swayY = Math.abs(Math.sin(bobTimer * 0.5)) * -0.022 * bobScale
      + Math.sin(elapsed * 1.8) * 0.005
      - equipAnim * 0.16;

    torch.group.position.set(0.36 + swayX, -0.34 + swayY, -0.54);
    dynamite.group.position.set(0.34 + swayX, -0.32 + swayY, -0.50);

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
    if (dynamite.group.visible) dynamite.update(elapsed, 0.15);
  }

  function requestLock() {
    if (document.pointerLockElement !== domElement && domElement.requestPointerLock) {
      try {
        const res = domElement.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore browser pointer-lock rejections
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
      active === 'dynamite' ? 'd' :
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
