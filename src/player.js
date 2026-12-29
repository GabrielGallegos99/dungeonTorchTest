import * as THREE from 'three';
import { createTorch } from './torch.js';

const EYE_HEIGHT = 1.62;
const WALK_SPEED = 3.6;
const SPRINT_SPEED = 5.4;
const MOUSE_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI * 0.46; // ~83 degrees

/**
 * First-person player controller with Pointer Lock, WASD movement,
 * smooth cave-wall collision, and a held flickering torch viewmodel.
 */
export function createLocalPlayer(camera, domElement) {
  const position = new THREE.Vector3(0, 0, 0);
  let yaw = 0;
  let pitch = 0;
  let moveSpeed = 0;
  let bobTimer = 0;
  let locked = false;

  const keys = new Set();

  // Held first-person torch attached to camera
  const torch = createTorch({ isLocal: true });
  torch.group.position.set(0.36, -0.34, -0.56);
  torch.group.rotation.set(0.14, 0, -0.06);
  camera.add(torch.group);

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const moveDir = new THREE.Vector3();

  function onKeyDown(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys.add(e.code);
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

  function onPointerLockChange() {
    locked = document.pointerLockElement === domElement;
    if (!locked) keys.clear();
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onPointerLockChange);

  function spawnAt(vec3, initialYaw = 0) {
    position.set(vec3.x, 0, vec3.z);
    yaw = initialYaw;
    pitch = 0;
    bobTimer = 0;
    syncCamera(0);
  }

  function syncCamera(bobOffset) {
    camera.position.set(position.x, EYE_HEIGHT + bobOffset, position.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  }

  function update(dt, elapsed, cave) {
    if (locked) {
      let inputZ = 0;
      let inputX = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;

      if (inputX !== 0 || inputZ !== 0) {
        const sprinting = keys.has('ShiftLeft') || keys.has('ShiftRight');
        const speed = sprinting ? SPRINT_SPEED : WALK_SPEED;

        forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
        right.set(Math.cos(yaw), 0, -Math.sin(yaw));

        moveDir.set(0, 0, 0);
        moveDir.addScaledVector(forward, inputZ);
        moveDir.addScaledVector(right, inputX);
        moveDir.normalize();

        position.addScaledVector(moveDir, speed * dt);
        if (cave) cave.resolveCollision(position);

        moveSpeed = speed;
        bobTimer += dt * (sprinting ? 10.5 : 7.5);
      } else {
        moveSpeed = 0;
      }
    } else {
      moveSpeed = 0;
    }

    // Gentle head & torch bobbing while walking
    const bobAmp = moveSpeed > 0 ? 0.045 : 0;
    const headBob = Math.sin(bobTimer) * bobAmp;
    syncCamera(headBob);

    // Held torch subtle idle sway + walk bob
    const swayX = Math.cos(bobTimer * 0.5) * (moveSpeed > 0 ? 0.022 : 0.004);
    const swayY = Math.abs(Math.sin(bobTimer * 0.5)) * (moveSpeed > 0 ? -0.022 : 0) + Math.sin(elapsed * 1.8) * 0.005;
    torch.group.position.set(0.36 + swayX, -0.34 + swayY, -0.56);
    torch.update(elapsed);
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
    return {
      x: Math.round(position.x * 1000) / 1000,
      z: Math.round(position.z * 1000) / 1000,
      yaw: Math.round(yaw * 1000) / 1000,
      pitch: Math.round(pitch * 1000) / 1000,
      spd: Math.round(moveSpeed * 10) / 10,
    };
  }

  return {
    position,
    spawnAt,
    update,
    updateTorch: (elapsed) => torch.update(elapsed),
    requestLock,
    getNetworkState,
    isLocked: () => locked,
  };
}
