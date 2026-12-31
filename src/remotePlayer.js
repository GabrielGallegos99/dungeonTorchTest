import * as THREE from 'three';
import {
  getClassPlayerTexture,
  attachSpriteOutline,
  applyDynamicSpriteLighting,
  computeSpriteFacing4,
} from './sprites.js?v=10';
import { classIdFromNetCode, getClassDef } from './classes.js?v=10';
import { createGrappleVisual } from './torch.js?v=10';

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * 2D DOOM-style 4-directional billboarding co-op partner sprite (up to 4 distinct players in a room).
 * Automatically adapts sprite artwork, physical scale (half-size Dwarf, tall Paladin, standard Wizard/Hunter),
 * 3D collision capsule size, held item lighting, and remote Grappling Hook rope/claw rendering!
 */
export function createRemotePlayer({ classId = 'wizard', scene = null } = {}) {
  const root = new THREE.Group();
  root.visible = false;

  let currentClassId = classId;
  let classDef = getClassDef(currentClassId);

  const spriteMat = new THREE.SpriteMaterial({
    map: getClassPlayerTexture(currentClassId, 'idle', 't', 0, 'front'),
    transparent: true,
    alphaTest: 0.15,
    fog: true,
  });

  const sprite = new THREE.Sprite(spriteMat);
  sprite.center.set(0.5, 0.05);
  sprite.scale.set(classDef.body.spriteW, classDef.body.spriteH, 1);
  root.add(sprite);
  const outline = attachSpriteOutline(root, sprite);
  let outlined = false;

  // Real 3D PointLights for remote player's held Torch, Fireball, or Healing Touch
  const torchBaseIntensity = 8.5;
  const torchLight = new THREE.PointLight(0xff9240, torchBaseIntensity, 46, 1.05);
  torchLight.position.set(0, classDef.body.eyeHeight * 0.85, 0);
  root.add(torchLight);

  const fireballBaseIntensity = 2.6;
  const fireballLight = new THREE.PointLight(0xff5e1f, fireballBaseIntensity, 6.0, 2.0);
  fireballLight.position.set(0, classDef.body.eyeHeight * 0.82, 0);
  fireballLight.visible = false;
  root.add(fireballLight);

  const healBaseIntensity = 2.4;
  const healLight = new THREE.PointLight(0x4ade80, healBaseIntensity, 5.5, 2.0);
  healLight.position.set(0, classDef.body.eyeHeight * 0.82, 0);
  healLight.visible = false;
  root.add(healLight);

  // Optional remote Grappling Hook visual (2D claw sprite + 3D braided rope)
  const grappleVis = scene ? createGrappleVisual(scene) : null;
  let remoteGrappleActive = false;
  const remoteGrapplePos = new THREE.Vector3();
  const remoteGrappleTarget = new THREE.Vector3();
  const handPosTmp = new THREE.Vector3();

  const targetPos = new THREE.Vector3();
  const lightProbe = new THREE.Vector3();
  const lightPhaseOffset = Math.random() * 100;

  let targetSpeed = 0;
  let currentYaw = 0;
  let targetYaw = 0;
  let heldItem = 't';
  let isDead = false;
  let remoteHp = classDef.baseStats.maxHealth;
  let remoteMaxHp = classDef.baseStats.maxHealth;
  let remoteRes = classDef.baseStats.maxResource || 100;
  let remoteMaxRes = classDef.baseStats.maxResource || 100;
  let walkCycle = 0;
  let swingAnim = 0;
  let hasInitialState = false;

  function applyClass(nextClassId) {
    if (nextClassId === currentClassId) return;
    currentClassId = nextClassId;
    classDef = getClassDef(currentClassId);
    sprite.scale.set(classDef.body.spriteW, classDef.body.spriteH, 1);
    torchLight.position.y = classDef.body.eyeHeight * 0.85;
    fireballLight.position.y = classDef.body.eyeHeight * 0.82;
    healLight.position.y = classDef.body.eyeHeight * 0.82;
  }

  function setHeldItem(code) {
    heldItem = code || 't';
    torchLight.visible = !isDead && heldItem === 't';
    fireballLight.visible = !isDead && heldItem === 'f';
    healLight.visible = !isDead && heldItem === 'h';
  }

  function applyNetworkState(state) {
    if (state.cls) {
      const prevCls = currentClassId;
      applyClass(classIdFromNetCode(state.cls));
      if (prevCls !== currentClassId) {
        remoteMaxHp = classDef.baseStats.maxHealth;
        remoteHp = remoteMaxHp;
        remoteMaxRes = classDef.baseStats.maxResource || 100;
        remoteRes = remoteMaxRes;
      }
    }
    if (typeof state.mhp === 'number' && state.mhp > 0) remoteMaxHp = state.mhp;
    if (typeof state.hp === 'number') remoteHp = Math.max(0, Math.min(remoteMaxHp, state.hp));
    if (typeof state.mres === 'number' && state.mres > 0) remoteMaxRes = state.mres;
    if (typeof state.res === 'number') remoteRes = Math.max(0, Math.min(remoteMaxRes, state.res));
    targetPos.set(state.x, state.y ?? 0, state.z);
    if (typeof state.yaw === 'number') targetYaw = state.yaw;
    targetSpeed = state.spd || 0;
    isDead = Boolean(state.dead);
    setHeldItem(isDead ? 'n' : (state.it || 't'));
    if (isDead) {
      remoteGrappleActive = false;
      grappleVis?.setEndpoints(root.position, remoteGrapplePos, false);
    } else if (Array.isArray(state.ga) && state.ga.length === 3) {
      const wasActive = remoteGrappleActive;
      remoteGrappleActive = true;
      remoteGrappleTarget.set(state.ga[0], state.ga[1], state.ga[2]);
      if (!wasActive) remoteGrapplePos.copy(remoteGrappleTarget);
    } else if (state.ga === undefined && remoteGrappleActive) {
      remoteGrappleActive = false;
      grappleVis?.setEndpoints(root.position, remoteGrapplePos, false);
    }

    if (!hasInitialState) {
      root.position.copy(targetPos);
      currentYaw = targetYaw;
      hasInitialState = true;
    }
    root.visible = true;
  }

  function setGrappleRemote(active, ax = 0, ay = 0, az = 0) {
    const wasActive = remoteGrappleActive;
    remoteGrappleActive = Boolean(active);
    if (remoteGrappleActive) {
      remoteGrappleTarget.set(ax, ay, az);
      if (!wasActive) remoteGrapplePos.copy(remoteGrappleTarget);
    } else {
      grappleVis?.setEndpoints(root.position, remoteGrapplePos, false);
    }
  }

  function triggerSwing() {
    swingAnim = 1.0;
  }

  function hide() {
    root.visible = false;
    hasInitialState = false;
    remoteGrappleActive = false;
    grappleVis?.setEndpoints(root.position, remoteGrapplePos, false);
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

    const t = elapsed + lightPhaseOffset;
    if (torchLight.visible) {
      const flicker =
        Math.sin(t * 7.3) * 0.07
        + Math.sin(t * 17.1) * 0.045
        + Math.sin(t * 29.7) * 0.025;
      torchLight.intensity = torchBaseIntensity * (1 + flicker);
    }
    if (fireballLight.visible) {
      const pulse = Math.sin(t * 6.5) * 0.12 + Math.sin(t * 15.2) * 0.06;
      fireballLight.intensity = fireballBaseIntensity * (1 + pulse);
    }
    if (healLight.visible) {
      const pulse = Math.sin(t * 5.0) * 0.14;
      healLight.intensity = healBaseIntensity * (1 + pulse);
    }

    let pose = 'idle';
    if (isDead) {
      pose = 'dead';
    } else if (targetSpeed > 0.25) {
      pose = (Math.floor(walkCycle) & 1) === 0 ? 'walk0' : 'walk1';
    }

    const facing = isDead ? 'front' : computeSpriteFacing4(root.position, currentYaw, cameraPos);
    const animTick = Math.floor(elapsed * 8);
    const tex = getClassPlayerTexture(currentClassId, pose, isDead ? 'n' : heldItem, animTick, facing);
    if (spriteMat.map !== tex) {
      spriteMat.map = tex;
      spriteMat.needsUpdate = true;
    }

    const swingDir = facing === 'left' ? 1 : -1;
    spriteMat.rotation = isDead ? 0 : swingDir * Math.sin(swingAnim * Math.PI) * 0.14;
    outline.sync(outlined && !isDead);

    if (grappleVis) {
      if (remoteGrappleActive && !isDead) {
        remoteGrapplePos.lerp(remoteGrappleTarget, 1 - Math.exp(-22 * dt));
        handPosTmp.set(root.position.x, root.position.y + classDef.body.eyeHeight * 0.72, root.position.z);
        grappleVis.setEndpoints(handPosTmp, remoteGrapplePos, true);
      } else {
        grappleVis.setEndpoints(root.position, remoteGrapplePos, false);
      }
    }
  }

  function updateLighting(lightSources) {
    if (!root.visible) return;
    lightProbe.set(root.position.x, root.position.y + classDef.body.height * 0.55, root.position.z);
    applyDynamicSpriteLighting(spriteMat, lightProbe, lightSources);
    grappleVis?.updateLighting(lightSources);
  }

  function getActiveLightInfo() {
    if (!root.visible || isDead) return null;
    if (torchLight.visible) {
      return {
        x: root.position.x,
        y: root.position.y + torchLight.position.y,
        z: root.position.z,
        intensity: torchLight.intensity,
        distance: 46,
        decay: 1.05,
        r: 1.0,
        g: 0.62,
        b: 0.30,
      };
    }
    if (fireballLight.visible) {
      return {
        x: root.position.x,
        y: root.position.y + fireballLight.position.y,
        z: root.position.z,
        intensity: fireballLight.intensity,
        distance: 6.0,
        decay: 2.0,
        r: 1.0,
        g: 0.42,
        b: 0.16,
      };
    }
    if (healLight.visible) {
      return {
        x: root.position.x,
        y: root.position.y + healLight.position.y,
        z: root.position.z,
        intensity: healLight.intensity,
        distance: 5.5,
        decay: 2.0,
        r: 0.30,
        g: 1.0,
        b: 0.48,
      };
    }
    return null;
  }

  function setOutlined(flag) {
    outlined = Boolean(flag);
    outline.sync(outlined && !isDead && root.visible);
  }

  function getTargetInfo() {
    if (!root.visible) return null;
    return {
      x: root.position.x,
      y: root.position.y,
      z: root.position.z,
      radius: classDef.body.radius,
      height: classDef.body.height,
      dead: isDead,
      classId: currentClassId,
      name: classDef.name,
      hp: remoteHp,
      maxHp: remoteMaxHp,
      res: remoteRes,
      maxRes: remoteMaxRes,
      resource: classDef.resource,
    };
  }

  function dispose() {
    outline.dispose();
    spriteMat.dispose();
    grappleVis?.dispose();
  }

  return {
    root,
    applyNetworkState,
    setGrappleRemote,
    setOutlined,
    triggerSwing,
    hide,
    update,
    updateLighting,
    getActiveLightInfo,
    getTargetInfo,
    dispose,
  };
}
