import * as THREE from 'three';
import { createTorch, createDynamite } from './torch.js';

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Barebones low-poly semi-voxel representation of the co-op partner.
 * Syncs full 3D movement (including vertical jumping/ledges) and dynamically shows
 * their held Torch (bright light), Dynamite (small dim light), or empty hand.
 */
export function createRemotePlayer() {
  const root = new THREE.Group();
  root.visible = false;

  const cloakMat = new THREE.MeshStandardMaterial({
    color: 0x4f5b6e,
    flatShading: true,
    roughness: 0.9,
  });

  const headMat = new THREE.MeshStandardMaterial({
    color: 0xb8a694,
    flatShading: true,
    roughness: 0.88,
  });

  // Simple blocky torso
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.92, 0.32), cloakMat);
  body.position.y = 0.86;
  root.add(body);

  // Simple legs
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.42, 0.21), cloakMat);
  leftLeg.position.set(-0.14, 0.21, 0);
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.42, 0.21), cloakMat);
  rightLeg.position.set(0.14, 0.21, 0);
  root.add(rightLeg);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.y = 1.50;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.35), headMat);
  headPivot.add(head);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.27, 0.08, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x1b1d24, flatShading: true, roughness: 0.9 })
  );
  visor.position.set(0, 0.03, -0.16);
  headPivot.add(visor);
  root.add(headPivot);

  // Right arm holding Torch OR Dynamite OR nothing
  const armPivot = new THREE.Group();
  armPivot.position.set(0.34, 1.20, -0.05);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.44, 0.15), cloakMat);
  arm.position.set(0, -0.14, -0.14);
  arm.rotation.x = Math.PI * 0.32;
  armPivot.add(arm);

  const torch = createTorch({ isLocal: false });
  torch.group.position.set(0.02, -0.04, -0.35);
  torch.group.rotation.set(0.2, 0, 0);
  armPivot.add(torch.group);

  const dynamite = createDynamite({ isLocal: false });
  dynamite.group.position.set(0.02, -0.06, -0.34);
  dynamite.group.rotation.set(0.28, 0, 0);
  dynamite.group.visible = false;
  dynamite.light.visible = false;
  armPivot.add(dynamite.group);

  root.add(armPivot);

  // Interpolation state
  const targetPos = new THREE.Vector3();
  let targetYaw = 0;
  let targetPitch = 0;
  let targetSpeed = 0;
  let heldItem = 't'; // 't' | 'd' | 'n'
  let walkCycle = 0;
  let hasInitialState = false;

  function setHeldItem(code) {
    heldItem = code || 't';
    const isTorch = heldItem === 't';
    const isDyn = heldItem === 'd';
    torch.group.visible = isTorch;
    torch.light.visible = isTorch;
    dynamite.group.visible = isDyn;
    dynamite.light.visible = isDyn;
  }

  function applyNetworkState(state) {
    targetPos.set(state.x, state.y ?? 0, state.z);
    targetYaw = state.yaw;
    targetPitch = state.pitch;
    targetSpeed = state.spd || 0;
    setHeldItem(state.it || 't');

    if (!hasInitialState) {
      root.position.copy(targetPos);
      root.rotation.y = targetYaw;
      hasInitialState = true;
    }
    root.visible = true;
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
    headPivot.rotation.x += (targetPitch * 0.7 - headPivot.rotation.x) * smooth;

    if (targetSpeed > 0.25) {
      walkCycle += dt * (targetSpeed > 4.6 ? 10.5 : 7.5);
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
    if (dynamite.group.visible) dynamite.update(elapsed, 0.15);
  }

  return {
    root,
    applyNetworkState,
    hide,
    update,
  };
}
