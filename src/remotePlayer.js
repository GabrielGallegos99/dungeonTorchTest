import * as THREE from 'three';
import { createTorch, createFireStaff, createPickaxe } from './torch.js';

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Barebones low-poly co-op partner model (supports up to 4 distinct players in a room)
 * syncing 3D movement, jumping, held item (Torch / Fire Staff / Pickaxe / Empty), and swing animation.
 */
export function createRemotePlayer({ cloakColor = 0x4f5b6e } = {}) {
  const root = new THREE.Group();
  root.visible = false;

  const cloakMat = new THREE.MeshStandardMaterial({
    color: cloakColor,
    flatShading: true,
    roughness: 0.9,
  });

  const headMat = new THREE.MeshStandardMaterial({
    color: 0xb8a694,
    flatShading: true,
    roughness: 0.88,
  });

  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x1b1d24,
    flatShading: true,
    roughness: 0.9,
  });

  const bodyGeo = new THREE.BoxGeometry(0.54, 0.92, 0.32);
  const body = new THREE.Mesh(bodyGeo, cloakMat);
  body.position.y = 0.86;
  root.add(body);

  const legGeo = new THREE.BoxGeometry(0.19, 0.42, 0.21);
  const leftLeg = new THREE.Mesh(legGeo, cloakMat);
  leftLeg.position.set(-0.14, 0.21, 0);
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(legGeo, cloakMat);
  rightLeg.position.set(0.14, 0.21, 0);
  root.add(rightLeg);

  const headPivot = new THREE.Group();
  headPivot.position.y = 1.50;
  const headGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
  const head = new THREE.Mesh(headGeo, headMat);
  headPivot.add(head);

  const visorGeo = new THREE.BoxGeometry(0.27, 0.08, 0.08);
  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.position.set(0, 0.03, -0.16);
  headPivot.add(visor);
  root.add(headPivot);

  const armPivot = new THREE.Group();
  armPivot.position.set(0.34, 1.20, -0.05);

  const armGeo = new THREE.BoxGeometry(0.15, 0.44, 0.15);
  const arm = new THREE.Mesh(armGeo, cloakMat);
  arm.position.set(0, -0.14, -0.14);
  arm.rotation.x = Math.PI * 0.32;
  armPivot.add(arm);

  const torch = createTorch({ isLocal: false });
  torch.group.position.set(0.02, -0.04, -0.35);
  torch.group.rotation.set(0.2, 0, 0);
  armPivot.add(torch.group);

  const staff = createFireStaff({ isLocal: false });
  staff.group.position.set(0.02, -0.04, -0.36);
  staff.group.rotation.set(0.24, 0, 0);
  staff.group.visible = false;
  staff.light.visible = false;
  armPivot.add(staff.group);

  const pickaxe = createPickaxe();
  pickaxe.group.position.set(0.02, -0.04, -0.36);
  pickaxe.group.rotation.set(0.32, 0, 0);
  pickaxe.group.visible = false;
  armPivot.add(pickaxe.group);

  root.add(armPivot);

  const targetPos = new THREE.Vector3();
  let targetYaw = 0;
  let targetPitch = 0;
  let targetSpeed = 0;
  let heldItem = 't';
  let isDead = false;
  let walkCycle = 0;
  let swingAnim = 0;
  let hasInitialState = false;

  function setHeldItem(code) {
    heldItem = code || 't';
    const isTorch = heldItem === 't';
    const isStaff = heldItem === 'f';
    const isPick = heldItem === 'p';
    torch.group.visible = isTorch;
    torch.light.visible = isTorch;
    staff.group.visible = isStaff;
    staff.light.visible = isStaff;
    pickaxe.group.visible = isPick;
  }

  function applyNetworkState(state) {
    targetPos.set(state.x, state.y ?? 0, state.z);
    targetYaw = state.yaw;
    targetPitch = state.pitch;
    targetSpeed = state.spd || 0;
    isDead = Boolean(state.dead);
    setHeldItem(isDead ? 'n' : (state.it || 't'));

    if (!hasInitialState) {
      root.position.copy(targetPos);
      root.rotation.y = targetYaw;
      hasInitialState = true;
    }
    root.visible = true;
  }

  function triggerSwing() {
    swingAnim = 1.0;
  }

  function hide() {
    root.visible = false;
    hasInitialState = false;
  }

  function update(dt, elapsed) {
    if (!root.visible) return;

    const smooth = 1 - Math.exp(-15 * dt);
    root.position.lerp(targetPos, smooth);
    root.rotation.y = lerpAngle(root.rotation.y, targetYaw, smooth);
    // Tilt fallen co-op partners onto the floor until they respawn
    const targetDeadTilt = isDead ? Math.PI * 0.48 : 0;
    root.rotation.z += (targetDeadTilt - root.rotation.z) * smooth;
    headPivot.rotation.x += (targetPitch * 0.7 - headPivot.rotation.x) * smooth;

    if (swingAnim > 0) swingAnim = Math.max(0, swingAnim - dt * 3.8);
    armPivot.rotation.x = -Math.sin(swingAnim * Math.PI) * 1.05;

    if (targetSpeed > 0.25) {
      walkCycle += dt * (7.2 + targetSpeed * 0.5);
      const swing = Math.sin(walkCycle) * 0.42;
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      armPivot.position.y = 1.20 + Math.abs(Math.sin(walkCycle)) * 0.03;
    } else {
      leftLeg.rotation.x *= 0.85;
      rightLeg.rotation.x *= 0.85;
      armPivot.position.y = 1.20 + Math.sin(elapsed * 2) * 0.01;
    }

    if (torch.group.visible) torch.update(elapsed);
    if (staff.group.visible) staff.update(elapsed);
  }

  function dispose() {
    bodyGeo.dispose();
    legGeo.dispose();
    headGeo.dispose();
    visorGeo.dispose();
    armGeo.dispose();
    cloakMat.dispose();
    headMat.dispose();
    visorMat.dispose();
    torch.dispose();
    staff.dispose();
    pickaxe.dispose();
  }

  return {
    root,
    applyNetworkState,
    triggerSwing,
    hide,
    update,
    dispose,
  };
}
