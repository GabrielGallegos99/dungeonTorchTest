import * as THREE from 'three';
import {
  getRemotePlayerTexture,
  applyDynamicSpriteLighting,
  computeSpriteFacing4,
} from './sprites.js';

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * 2D DOOM-style billboarding co-op partner sprite (up to 4 distinct players in a room).
 * Visually rendered as a camera-facing pixel-art sprite (zero 3D geometry!) while maintaining
 * 3D world position, held Torch/Fireball PointLight illumination, walk animation, & death pose.
 */
export function createRemotePlayer({ cloakColor = 0x4f5b6e } = {}) {
  const root = new THREE.Group();
  root.visible = false;

  const spriteMat = new THREE.SpriteMaterial({
    map: getRemotePlayerTexture(cloakColor, 'idle', 't', 0),
    transparent: true,
    alphaTest: 0.15,
    fog: true,
  });

  const sprite = new THREE.Sprite(spriteMat);
  // Anchor bottom of boots cleanly to the 3D floor height
  sprite.center.set(0.5, 0.05);
  sprite.scale.set(1.18, 1.78, 1);
  root.add(sprite);

  // Real 3D PointLights for remote player's held Torch or Fireball
  const torchBaseIntensity = 8.5;
  const torchLight = new THREE.PointLight(0xff9240, torchBaseIntensity, 46, 1.05);
  torchLight.position.set(0, 1.25, 0);
  root.add(torchLight);

  const staffBaseIntensity = 2.6;
  const staffLight = new THREE.PointLight(0xff5e1f, staffBaseIntensity, 6.0, 2.0);
  staffLight.position.set(0, 1.20, 0);
  staffLight.visible = false;
  root.add(staffLight);

  const targetPos = new THREE.Vector3();
  const lightProbe = new THREE.Vector3();
  const lightPhaseOffset = Math.random() * 100;

  let targetSpeed = 0;
  let currentYaw = 0;
  let targetYaw = 0;
  let heldItem = 't';
  let isDead = false;
  let walkCycle = 0;
  let swingAnim = 0;
  let hasInitialState = false;

  function setHeldItem(code) {
    heldItem = code || 't';
    torchLight.visible = !isDead && heldItem === 't';
    staffLight.visible = !isDead && heldItem === 'f';
  }

  function applyNetworkState(state) {
    targetPos.set(state.x, state.y ?? 0, state.z);
    if (typeof state.yaw === 'number') targetYaw = state.yaw;
    targetSpeed = state.spd || 0;
    isDead = Boolean(state.dead);
    setHeldItem(isDead ? 'n' : (state.it || 't'));

    if (!hasInitialState) {
      root.position.copy(targetPos);
      currentYaw = targetYaw;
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

  function update(dt, elapsed, cameraPos = null) {
    if (!root.visible) return;

    const smooth = 1 - Math.exp(-15 * dt);
    root.position.lerp(targetPos, smooth);
    currentYaw = lerpAngle(currentYaw, targetYaw, smooth);

    if (swingAnim > 0) swingAnim = Math.max(0, swingAnim - dt * 4.0);
    if (targetSpeed > 0.25 && !isDead) {
      walkCycle += dt * (6.8 + targetSpeed * 0.55);
    }

    // Flicker held 3D lights
    const t = elapsed + lightPhaseOffset;
    if (torchLight.visible) {
      const flicker =
        Math.sin(t * 7.3) * 0.07
        + Math.sin(t * 17.1) * 0.045
        + Math.sin(t * 29.7) * 0.025;
      torchLight.intensity = torchBaseIntensity * (1 + flicker);
    }
    if (staffLight.visible) {
      const pulse = Math.sin(t * 6.5) * 0.12 + Math.sin(t * 15.2) * 0.06;
      staffLight.intensity = staffBaseIntensity * (1 + pulse);
    }

    // Select crisp pixel-art sprite pose, flame frame, & 4-way horizontal facing relative to client
    let pose = 'idle';
    if (isDead) {
      pose = 'dead';
    } else if (targetSpeed > 0.25) {
      pose = (Math.floor(walkCycle) & 1) === 0 ? 'walk0' : 'walk1';
    }

    const facing = isDead ? 'front' : computeSpriteFacing4(root.position, currentYaw, cameraPos);
    const animTick = Math.floor(elapsed * 8);
    const tex = getRemotePlayerTexture(cloakColor, pose, isDead ? 'n' : heldItem, animTick, facing);
    if (spriteMat.map !== tex) {
      spriteMat.map = tex;
      spriteMat.needsUpdate = true;
    }

    // Subtle 2D tilt punch when swinging pickaxe or casting (respects left/right profile!)
    const swingDir = facing === 'left' ? 1 : -1;
    spriteMat.rotation = isDead ? 0 : swingDir * Math.sin(swingAnim * Math.PI) * 0.14;
  }

  function updateLighting(lightSources) {
    if (!root.visible) return;
    lightProbe.set(root.position.x, root.position.y + 0.95, root.position.z);
    applyDynamicSpriteLighting(spriteMat, lightProbe, lightSources);
  }

  function getActiveLightInfo() {
    if (!root.visible || isDead) return null;
    if (torchLight.visible) {
      return {
        x: root.position.x,
        y: root.position.y + 1.25,
        z: root.position.z,
        intensity: torchLight.intensity,
        distance: 46,
        decay: 1.05,
        r: 1.0,
        g: 0.62,
        b: 0.30,
      };
    }
    if (staffLight.visible) {
      return {
        x: root.position.x,
        y: root.position.y + 1.20,
        z: root.position.z,
        intensity: staffLight.intensity,
        distance: 6.0,
        decay: 2.0,
        r: 1.0,
        g: 0.42,
        b: 0.16,
      };
    }
    return null;
  }

  function getTargetInfo() {
    if (!root.visible) return null;
    return {
      x: root.position.x,
      y: root.position.y,
      z: root.position.z,
      dead: isDead,
    };
  }

  function dispose() {
    spriteMat.dispose();
  }

  return {
    root,
    applyNetworkState,
    triggerSwing,
    hide,
    update,
    updateLighting,
    getActiveLightInfo,
    getTargetInfo,
    dispose,
  };
}
