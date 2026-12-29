import * as THREE from 'three';
import { createTorch } from './torch.js';

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Barebones low-poly semi-voxel representation of the co-op partner,
 * holding a real flickering torch that illuminates the dark cave around them.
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
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.96, 0.34), cloakMat);
  body.position.y = 0.88;
  root.add(body);

  // Simple legs
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.44, 0.22), cloakMat);
  leftLeg.position.set(-0.15, 0.22, 0);
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.44, 0.22), cloakMat);
  rightLeg.position.set(0.15, 0.22, 0);
  root.add(rightLeg);

  // Head pivot (pitches with player's look angle)
  const headPivot = new THREE.Group();
  headPivot.position.y = 1.56;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), headMat);
  headPivot.add(head);

  // Subtle hood/visor notch so facing direction is easy to read in dim light
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.08, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x1b1d24, flatShading: true, roughness: 0.9 })
  );
  visor.position.set(0, 0.03, -0.17);
  headPivot.add(visor);
  root.add(headPivot);

  // Right arm holding a live torch
  const armPivot = new THREE.Group();
  armPivot.position.set(0.36, 1.24, -0.05);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.46, 0.16), cloakMat);
  arm.position.set(0, -0.14, -0.14);
  arm.rotation.x = Math.PI * 0.32;
  armPivot.add(arm);

  const torch = createTorch({ isLocal: false });
  torch.group.position.set(0.02, -0.04, -0.36);
  torch.group.rotation.set(0.2, 0, 0);
  armPivot.add(torch.group);

  root.add(armPivot);

  // Interpolation state
  const targetPos = new THREE.Vector3();
  let targetYaw = 0;
  let targetPitch = 0;
  let targetSpeed = 0;
  let walkCycle = 0;
  let hasInitialState = false;

  function applyNetworkState(state) {
    targetPos.set(state.x, 0, state.z);
    targetYaw = state.yaw;
    targetPitch = state.pitch;
    targetSpeed = state.spd || 0;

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

    const smooth = 1 - Math.exp(-14 * dt);
    root.position.lerp(targetPos, smooth);
    root.rotation.y = lerpAngle(root.rotation.y, targetYaw, smooth);
    headPivot.rotation.x += (targetPitch * 0.7 - headPivot.rotation.x) * smooth;

    if (targetSpeed > 0.2) {
      walkCycle += dt * (targetSpeed > 4.2 ? 10 : 7);
      const swing = Math.sin(walkCycle) * 0.42;
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      armPivot.position.y = 1.24 + Math.abs(Math.sin(walkCycle)) * 0.03;
    } else {
      leftLeg.rotation.x *= 0.85;
      rightLeg.rotation.x *= 0.85;
      armPivot.position.y = 1.24 + Math.sin(elapsed * 2) * 0.01;
    }

    torch.update(elapsed);
  }

  return {
    root,
    applyNetworkState,
    hide,
    update,
  };
}
