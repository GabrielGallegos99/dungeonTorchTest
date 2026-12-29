import * as THREE from 'three';
import { createTorch, createDynamite } from './torch.js';

const EYE_HEIGHT = 1.52;
const PLAYER_RADIUS = 0.36;
const PLAYER_HEIGHT = 1.62;

// Fluid movement with subtle inertia + crisp single jump
const WALK_SPEED = 4.0;
const SPRINT_SPEED = 5.8;
const GROUND_ACCEL = 26.0;
const GROUND_FRICTION = 10.5;
const AIR_ACCEL = 8.5;
const AIR_DRAG = 1.2;
const GRAVITY = 19.5;
const JUMP_VELOCITY = 7.05; // ~1.27m peak height (clears 0.85m voxel ledges comfortably)
const COYOTE_TIME = 0.085;

const MOUSE_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI * 0.46;

/**
 * First-person player controller with subtle inertia, single jump, 3D voxel collision,
 * and switchable held Torch / Dynamite (throwable).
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

  // Inventory state: torch (throwable & pick-upable) + dynamite
  let hasTorch = true;
  let selectedSlot = 'torch'; // 'torch' | 'dynamite'
  let throwCooldown = 0;
  let equipAnim = 0; // brief raise animation after switching / throwing

  const keys = new Set();

  // Held viewmodels attached to camera
  const torch = createTorch({ isLocal: true });
  torch.group.position.set(0.36, -0.34, -0.56);
  torch.group.rotation.set(0.14, 0, -0.06);
  camera.add(torch.group);

  const dynamite = createDynamite({ isLocal: true });
  dynamite.group.position.set(0.34, -0.32, -0.52);
  dynamite.group.rotation.set(0.22, -0.18, -0.08);
  dynamite.group.visible = false;
  camera.add(dynamite.group);

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const wishDir = new THREE.Vector3();
  const aimDir = new THREE.Vector3();

  function getActiveItem() {
    if (selectedSlot === 'dynamite') return 'dynamite';
    return hasTorch ? 'torch' : 'none';
  }

  function syncHeldVisuals() {
    const active = getActiveItem();
    torch.group.visible = active === 'torch';
    torch.light.visible = active === 'torch';
    dynamite.group.visible = active === 'dynamite';
    dynamite.light.visible = active === 'dynamite';
    callbacks.onInventoryChange?.({ hasTorch, selectedSlot, activeItem: active });
  }

  function selectSlot(slot) {
    if (slot === selectedSlot) return;
    selectedSlot = slot;
    equipAnim = 1;
    syncHeldVisuals();
  }

  function toggleSlot() {
    selectSlot(selectedSlot === 'torch' ? 'dynamite' : 'torch');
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
    throwCooldown = 0;
    equipAnim = 0;
    syncHeldVisuals();
  }

  function tryThrow() {
    if (!locked || throwCooldown > 0) return;
    const active = getActiveItem();
    if (active === 'none') return;

    camera.getWorldDirection(aimDir);
    // Spawn slightly forward inside the player's collision radius so point-blank throws never clip into walls
    const spawnOrigin = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(aimDir, 0.26)
      .add(new THREE.Vector3(0, -0.08, 0));

    // Inherit a fraction of player velocity so throws feel fluid
    const throwSpeed = active === 'torch' ? 10.2 : 11.2;
    const throwVel = aimDir
      .clone()
      .multiplyScalar(throwSpeed)
      .add(new THREE.Vector3(velocity.x * 0.35, 2.2 + Math.max(0, velocity.y * 0.25), velocity.z * 0.35));

    if (active === 'torch') {
      hasTorch = false;
      throwCooldown = 0.28;
      syncHeldVisuals();
      callbacks.onThrowTorch?.(spawnOrigin, throwVel);
    } else if (active === 'dynamite') {
      throwCooldown = 0.45;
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
    } else if (e.code === 'KeyQ') {
      toggleSlot();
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
      tryThrow();
    } else if (e.button === 2) {
      callbacks.onPickupRequest?.();
    }
  }

  function onWheel(e) {
    if (!locked) return;
    if (Math.abs(e.deltaY) > 4) {
      toggleSlot();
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
    if (throwCooldown > 0) throwCooldown = Math.max(0, throwCooldown - dt);
    if (equipAnim > 0) equipAnim = Math.max(0, equipAnim - dt * 4.5);

    const wasGrounded = grounded;
    const prevVelY = velocity.y;

    // 1. Compute horizontal desired movement with subtle fluid inertia
    let inputZ = 0;
    let inputX = 0;
    if (locked) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;
    }

    const sprinting = locked && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
    const maxSpeed = sprinting ? SPRINT_SPEED : WALK_SPEED;

    wishDir.set(0, 0, 0);
    if (inputX !== 0 || inputZ !== 0) {
      forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      right.set(Math.cos(yaw), 0, -Math.sin(yaw));
      wishDir.addScaledVector(forward, inputZ);
      wishDir.addScaledVector(right, inputX);
      wishDir.normalize();
    }

    if (grounded) {
      // Smooth damping + acceleration for fluid subtle inertia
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

    // Clamp horizontal speed smoothly
    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    if (horizSpeed > maxSpeed) {
      const scale = maxSpeed / horizSpeed;
      velocity.x *= scale;
      velocity.z *= scale;
    } else if (horizSpeed < 0.02 && wishDir.lengthSq() === 0) {
      velocity.x = 0;
      velocity.z = 0;
    }

    // 2. Single jump (with brief coyote-time grace on ledge edges)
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

    // 3. Apply gravity & integrate horizontal + vertical with 3D voxel collision
    velocity.y -= GRAVITY * dt;

    position.x += velocity.x * dt;
    position.z += velocity.z * dt;
    if (cave) {
      cave.resolvePlayerHorizontal(position, PLAYER_RADIUS, PLAYER_HEIGHT);
    }

    position.y += velocity.y * dt;
    if (cave) {
      const res = cave.resolvePlayerVertical(position, velocity.y, PLAYER_RADIUS * 0.88, PLAYER_HEIGHT);
      grounded = res.grounded;
      velocity.y = res.velY;
    }

    // Subtle landing camera dip
    if (!wasGrounded && grounded && prevVelY < -3.0) {
      landingDip = Math.min(0.11, Math.abs(prevVelY) * 0.012);
    }
    landingDip *= Math.exp(-14 * dt);

    // 4. Head & held-item bobbing
    const actualHorizSpeed = Math.hypot(velocity.x, velocity.z);
    if (grounded && actualHorizSpeed > 0.35) {
      bobTimer += dt * (actualHorizSpeed > 4.6 ? 10.5 : 7.8);
    }
    const bobScale = grounded ? Math.min(1, actualHorizSpeed / WALK_SPEED) : 0;
    const headBob = Math.sin(bobTimer) * 0.042 * bobScale;
    syncCamera(headBob);

    // Viewmodel sway + equip raise animation
    const swayX = Math.cos(bobTimer * 0.5) * 0.022 * bobScale;
    const swayY = Math.abs(Math.sin(bobTimer * 0.5)) * -0.022 * bobScale
      + Math.sin(elapsed * 1.8) * 0.005
      - equipAnim * 0.16;

    torch.group.position.set(0.36 + swayX, -0.34 + swayY, -0.56);
    dynamite.group.position.set(0.34 + swayX, -0.32 + swayY, -0.52);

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

  function getNetworkState() {
    const active = getActiveItem();
    const itemCode = active === 'torch' ? 't' : active === 'dynamite' ? 'd' : 'n';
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
    getNetworkState,
    hasTorch: () => hasTorch,
    giveTorch,
    resetInventory,
    selectSlot,
    isLocked: () => locked,
  };
}
