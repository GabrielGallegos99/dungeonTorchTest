import * as THREE from 'three';
import { generateCave } from './dungeon.js';
import { createLocalPlayer } from './player.js';
import { createRemotePlayer } from './remotePlayer.js';
import { createTorch, createFireball, createExplosionEffect, createHitChipsEffect } from './torch.js';
import { createRoomConnection, generateRoomCode } from './network.js';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const crosshair = document.getElementById('crosshair');
const pickupPrompt = document.getElementById('pickup-prompt');
const hotbar = document.getElementById('hotbar');
const slotTorch = document.getElementById('slot-torch');
const slotStaff = document.getElementById('slot-staff');
const slotPickaxe = document.getElementById('slot-pickaxe');
const slotTorchSub = document.getElementById('slot-torch-sub');

const hud = document.getElementById('hud');
const hudRoomCode = document.getElementById('hud-room-code');
const hudStatusDot = document.getElementById('hud-status-dot');
const hudStatusText = document.getElementById('hud-status-text');
const hudSeedText = document.getElementById('hud-seed-text');
const btnCopyLink = document.getElementById('btn-copy-link');
const btnNewCave = document.getElementById('btn-new-cave');

const lobbyOverlay = document.getElementById('lobby-overlay');
const btnHost = document.getElementById('btn-host');
const joinForm = document.getElementById('join-form');
const roomInput = document.getElementById('room-input');
const lobbyNote = document.getElementById('lobby-note');

const pauseOverlay = document.getElementById('pause-overlay');
const btnResume = document.getElementById('btn-resume');
const btnPauseCopy = document.getElementById('btn-pause-copy');
const btnLeave = document.getElementById('btn-leave');

// --- Three.js Scene Setup ---
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030305);
scene.fog = new THREE.FogExp2(0x030305, 0.112);

const camera = new THREE.PerspectiveCamera(
  72,
  window.innerWidth / window.innerHeight,
  0.08,
  45
);
scene.add(camera);

const ambient = new THREE.HemisphereLight(0x161924, 0x070709, 0.14);
scene.add(ambient);

// --- World Dynamic Entities ---
// Fireball blast radius = +50% larger than old dynamite (1.85 * 1.5 ≈ 2.78)
const FIREBALL_BLAST_RADIUS = 2.78;
const FIREBALL_GRAVITY = 22.0;
const FIREBALL_MAX_LIFE = 5.0;
const TORCH_PICKUP_RANGE = 2.6;
const PICKAXE_REACH = 3.5;

const droppedTorches = new Map(); // id -> { id, pos, vel, torch, worldLight, asleep }
const activeFireballs = new Map(); // id -> { id, ownerSelf, pos, vel, fb, worldLight, age }
const activeEffects = [];
const appliedExplosionIds = new Set();
const explosionHistory = []; // { bid, x, y, z, r }
const mineHistory = []; // [[gx, gy, gz], ...]
const appliedMineKeys = new Set();
let localEntitySeq = 0;

const _tmpLightPos = new THREE.Vector3();

function makeEntityId(prefix) {
  const uid = net ? net.selfId : 'local';
  return `${prefix}_${uid}_${++localEntitySeq}`;
}

function clearWorldEntities() {
  for (const t of droppedTorches.values()) {
    scene.remove(t.torch.group);
    scene.remove(t.worldLight);
    t.torch.dispose();
  }
  droppedTorches.clear();

  for (const f of activeFireballs.values()) {
    scene.remove(f.fb.group);
    scene.remove(f.worldLight);
    f.fb.dispose();
  }
  activeFireballs.clear();

  appliedExplosionIds.clear();
  explosionHistory.length = 0;
  mineHistory.length = 0;
  appliedMineKeys.clear();
}

function spawnDroppedTorch(id, pos, vel) {
  if (droppedTorches.has(id)) return;
  const torch = createTorch({ isLocal: false, isWorld: true });
  const worldLight = torch.light;
  torch.group.remove(worldLight);
  scene.add(worldLight);

  torch.group.position.copy(pos);
  torch.group.rotation.set(0.14, Math.random() * Math.PI * 2, 0.06);
  scene.add(torch.group);

  droppedTorches.set(id, {
    id,
    pos: pos.clone(),
    vel: vel.clone(),
    torch,
    worldLight,
    asleep: false,
  });
}

function removeDroppedTorch(id) {
  const item = droppedTorches.get(id);
  if (!item) return false;
  scene.remove(item.torch.group);
  scene.remove(item.worldLight);
  item.torch.dispose();
  droppedTorches.delete(id);
  return true;
}

function spawnFireball(id, pos, vel, ownerSelf) {
  if (activeFireballs.has(id)) return;
  const fb = createFireball();
  const worldLight = fb.light;
  fb.group.remove(worldLight);
  scene.add(worldLight);

  fb.group.position.copy(pos);
  scene.add(fb.group);

  activeFireballs.set(id, {
    id,
    ownerSelf,
    pos: pos.clone(),
    vel: vel.clone(),
    fb,
    worldLight,
    age: 0,
  });
}

function removeFireball(id) {
  const item = activeFireballs.get(id);
  if (!item) return;
  scene.remove(item.fb.group);
  scene.remove(item.worldLight);
  item.fb.dispose();
  activeFireballs.delete(id);
}

function triggerExplosion(blastId, x, y, z, radius, { silent = false } = {}) {
  if (appliedExplosionIds.has(blastId)) return;
  appliedExplosionIds.add(blastId);
  explosionHistory.push({ bid: blastId, x, y, z, r: radius });

  removeFireball(blastId);

  if (activeCave) {
    const destroyed = activeCave.carveSphere(x, y, z, radius);
    if (!silent) {
      activeEffects.push(createExplosionEffect(scene, x, y, z, destroyed));
    }
    // Wake any sleeping torches near the blast so they drop into new craters
    for (const t of droppedTorches.values()) {
      if (Math.hypot(t.pos.x - x, t.pos.y - y, t.pos.z - z) < radius + 1.5) {
        t.asleep = false;
      }
    }
  }
}

function applyMineCone(cells, hx, hy, hz, { silent = false } = {}) {
  if (!activeCave || !Array.isArray(cells) || cells.length === 0) return false;

  const freshCells = [];
  for (const c of cells) {
    const key = `${c[0]},${c[1]},${c[2]}`;
    if (!appliedMineKeys.has(key)) {
      appliedMineKeys.add(key);
      freshCells.push(c);
      mineHistory.push(c);
    }
  }
  if (freshCells.length === 0) return false;

  const broken = activeCave.mineVoxels(freshCells);
  if (broken.length === 0) return false;

  // Wake any sleeping torch right above mined terrain
  for (const t of droppedTorches.values()) {
    for (const b of broken) {
      if (Math.hypot(t.pos.x - b.x, t.pos.y - b.y, t.pos.z - b.z) < 2.2) {
        t.asleep = false;
        break;
      }
    }
  }

  if (!silent) {
    const cx = hx !== undefined ? hx : broken[0].x;
    const cy = hy !== undefined ? hy : broken[0].y;
    const cz = hz !== undefined ? hz : broken[0].z;
    activeEffects.push(createHitChipsEffect(scene, cx, cy, cz, 8 + broken.length * 2));
  }
  return true;
}

function findNearestDroppedTorch() {
  let best = null;
  let bestDist = TORCH_PICKUP_RANGE;
  const px = localPlayer.position.x;
  const py = localPlayer.position.y + 0.9;
  const pz = localPlayer.position.z;

  for (const t of droppedTorches.values()) {
    const dist = Math.hypot(t.pos.x - px, t.pos.y - py, t.pos.z - pz);
    if (dist < bestDist) {
      bestDist = dist;
      best = t;
    }
  }
  return best;
}

function updateHotbarUI({ hasTorch, selectedSlot }) {
  slotTorch.classList.toggle('active', selectedSlot === 'torch');
  slotTorch.classList.toggle('empty', !hasTorch);
  slotStaff.classList.toggle('active', selectedSlot === 'staff');
  slotPickaxe.classList.toggle('active', selectedSlot === 'pickaxe');
  slotTorchSub.textContent = hasTorch ? 'Bright' : 'Dropped';
}

// --- Local & Remote Players ---
const localPlayer = createLocalPlayer(camera, canvas, {
  onInventoryChange: updateHotbarUI,
  onThrowTorch(origin, vel) {
    const id = makeEntityId('torch');
    spawnDroppedTorch(id, origin, vel);
    net?.sendEvent({
      kind: 'torch_throw',
      tid: id,
      x: round3(origin.x), y: round3(origin.y), z: round3(origin.z),
      vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    });
  },
  onCastFireball(origin, vel) {
    const id = makeEntityId('fb');
    spawnFireball(id, origin, vel, true);
    net?.sendEvent({
      kind: 'fb_cast',
      fid: id,
      x: round3(origin.x), y: round3(origin.y), z: round3(origin.z),
      vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    });
  },
  onMineSwing(origin, dir) {
    if (!activeCave) return;
    const hit = activeCave.raycastMineCone(origin, dir, PICKAXE_REACH);
    if (hit && hit.cells.length > 0) {
      const { cells, hitPos } = hit;
      if (applyMineCone(cells, hitPos.x, hitPos.y, hitPos.z)) {
        net?.sendEvent({
          kind: 'mine_cone',
          cells,
          hx: round3(hitPos.x), hy: round3(hitPos.y), hz: round3(hitPos.z),
        });
      }
    } else {
      net?.sendEvent({ kind: 'pick_swing' });
    }
  },
  onPickupRequest() {
    if (localPlayer.hasTorch()) return;
    const nearest = findNearestDroppedTorch();
    if (!nearest) return;
    if (removeDroppedTorch(nearest.id)) {
      localPlayer.giveTorch();
      net?.sendEvent({ kind: 'torch_pickup', tid: nearest.id });
    }
  },
});

const remotePlayer = createRemotePlayer();
scene.add(remotePlayer.root);

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

// --- Game / Room State ---
let inGame = false;
let isHost = true;
let activeRoomCode = null;
let caveSeedNum = 1;
let activeCave = null;
let net = null;

function buildCave(seedNum) {
  caveSeedNum = seedNum;
  clearWorldEntities();
  if (activeCave) {
    scene.remove(activeCave.mesh);
    activeCave.dispose();
  }

  const fullSeed = `${activeRoomCode}-${caveSeedNum}`;
  activeCave = generateCave(fullSeed);
  scene.add(activeCave.mesh);

  const spawnIndex = isHost ? 0 : 1;
  const spawnPos = activeCave.spawnPoints[spawnIndex] || activeCave.spawnPoints[0];
  const spawnYaw = isHost ? -Math.PI / 2 : Math.PI / 2;
  localPlayer.spawnAt(spawnPos, spawnYaw);
  localPlayer.resetInventory();

  hudSeedText.textContent = `Cave #${caveSeedNum}`;
}

function sendWorldSnapshot() {
  if (!net || !inGame) return;
  if (explosionHistory.length === 0 && mineHistory.length === 0 && droppedTorches.size === 0) return;

  const torches = [];
  for (const t of droppedTorches.values()) {
    torches.push({
      tid: t.id,
      x: round3(t.pos.x),
      y: round3(t.pos.y),
      z: round3(t.pos.z),
    });
  }

  net.sendEvent({
    kind: 'world_sync',
    seedNum: caveSeedNum,
    blasts: explosionHistory.slice(-40),
    mines: mineHistory.slice(-200),
    torches,
  });
}

function handleGameEvent(evt) {
  if (!inGame || !evt) return;

  if (evt.kind === 'torch_throw') {
    spawnDroppedTorch(
      evt.tid,
      new THREE.Vector3(evt.x, evt.y, evt.z),
      new THREE.Vector3(evt.vx, evt.vy, evt.vz)
    );
  } else if (evt.kind === 'torch_pickup') {
    removeDroppedTorch(evt.tid);
  } else if (evt.kind === 'fb_cast') {
    remotePlayer.triggerSwing();
    spawnFireball(
      evt.fid,
      new THREE.Vector3(evt.x, evt.y, evt.z),
      new THREE.Vector3(evt.vx, evt.vy, evt.vz),
      false
    );
  } else if (evt.kind === 'fb_explode') {
    triggerExplosion(evt.fid, evt.x, evt.y, evt.z, evt.r || FIREBALL_BLAST_RADIUS);
  } else if (evt.kind === 'mine_cone') {
    remotePlayer.triggerSwing();
    applyMineCone(evt.cells, evt.hx, evt.hy, evt.hz);
  } else if (evt.kind === 'pick_swing') {
    remotePlayer.triggerSwing();
  } else if (evt.kind === 'world_sync' && evt.seedNum === caveSeedNum) {
    if (Array.isArray(evt.blasts)) {
      for (const b of evt.blasts) {
        triggerExplosion(b.bid, b.x, b.y, b.z, b.r || FIREBALL_BLAST_RADIUS, { silent: true });
      }
    }
    if (Array.isArray(evt.mines) && evt.mines.length > 0) {
      applyMineCone(evt.mines, undefined, undefined, undefined, { silent: true });
    }
    if (Array.isArray(evt.torches)) {
      for (const t of evt.torches) {
        spawnDroppedTorch(t.tid, new THREE.Vector3(t.x, t.y, t.z), new THREE.Vector3(0, 0, 0));
      }
    }
  }
}

function updateConnectionUI(connected, modeLabel) {
  if (connected) {
    hudStatusDot.className = 'dot connected';
    hudStatusText.textContent = `2/2 Players Connected (${modeLabel})`;
  } else {
    hudStatusDot.className = 'dot waiting';
    hudStatusText.textContent = `Waiting for 2nd player... (${modeLabel})`;
  }
}

function updateOverlays() {
  if (!inGame) {
    lobbyOverlay.classList.remove('hidden');
    pauseOverlay.classList.add('hidden');
    hud.classList.add('hidden');
    hotbar.classList.add('hidden');
    crosshair.classList.add('hidden');
    pickupPrompt.classList.add('hidden');
    return;
  }

  lobbyOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  hotbar.classList.remove('hidden');

  if (localPlayer.isLocked()) {
    pauseOverlay.classList.add('hidden');
    crosshair.classList.remove('hidden');
  } else {
    pauseOverlay.classList.remove('hidden');
    crosshair.classList.add('hidden');
    pickupPrompt.classList.add('hidden');
  }
}

function enterRoom(code, hostRole) {
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (!cleanCode) return;

  if (net) {
    net.destroy();
    net = null;
  }

  inGame = true;
  isHost = hostRole;
  activeRoomCode = cleanCode;
  hudRoomCode.textContent = cleanCode;

  const url = new URL(window.location.href);
  url.searchParams.set('room', cleanCode);
  window.history.replaceState({}, '', url.toString());

  buildCave(1);
  updateConnectionUI(false, 'Connecting relay...');

  net = createRoomConnection(cleanCode, {
    onConnectionChange(connected, modeLabel) {
      updateConnectionUI(connected, modeLabel);
      if (connected) {
        net?.sendHello(caveSeedNum);
        net?.sendState(localPlayer.getNetworkState());
        sendWorldSnapshot();
      } else {
        remotePlayer.hide();
      }
    },
    onPeerJoinedRaw() {
      net?.sendHello(caveSeedNum);
      net?.sendState(localPlayer.getNetworkState());
      sendWorldSnapshot();
    },
    onPeerHello(msg) {
      if (typeof msg.seedNum === 'number' && msg.seedNum > caveSeedNum) {
        buildCave(msg.seedNum);
      } else if (typeof msg.seedNum === 'number' && msg.seedNum < caveSeedNum) {
        net?.sendSeed(caveSeedNum);
      }
      net?.sendState(localPlayer.getNetworkState());
      sendWorldSnapshot();
    },
    onSeedSync(seedNum) {
      if (typeof seedNum === 'number' && seedNum !== caveSeedNum) {
        buildCave(seedNum);
      }
    },
    onRemoteState(state) {
      remotePlayer.applyNetworkState(state);
    },
    onGameEvent: handleGameEvent,
  });

  setTimeout(() => net?.sendHello(caveSeedNum), 150);

  updateOverlays();
  localPlayer.requestLock();
}

function leaveRoom() {
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
  net?.destroy();
  net = null;
  remotePlayer.hide();
  clearWorldEntities();
  inGame = false;
  activeRoomCode = null;

  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());

  updateOverlays();
}

async function copyInviteLink(buttonEl) {
  if (!activeRoomCode) return;
  const url = new URL(window.location.href);
  url.searchParams.set('room', activeRoomCode);
  const inviteUrl = url.toString();

  const original = buttonEl.textContent;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    buttonEl.textContent = 'Copied!';
  } catch {
    window.prompt('Copy this invite link:', inviteUrl);
    buttonEl.textContent = 'Link Ready';
  }
  setTimeout(() => {
    buttonEl.textContent = original;
  }, 1500);
}

// --- UI Events ---
btnHost.addEventListener('click', () => {
  enterRoom(generateRoomCode(), true);
});

joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = roomInput.value.trim();
  if (!code) {
    roomInput.focus();
    return;
  }
  enterRoom(code, false);
});

btnCopyLink.addEventListener('click', (e) => {
  e.stopPropagation();
  copyInviteLink(btnCopyLink);
});

btnPauseCopy.addEventListener('click', (e) => {
  e.stopPropagation();
  copyInviteLink(btnPauseCopy);
});

btnNewCave.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!inGame) return;
  const nextSeed = caveSeedNum + 1;
  buildCave(nextSeed);
  net?.sendSeed(nextSeed);
  localPlayer.requestLock();
});

btnResume.addEventListener('click', () => {
  localPlayer.requestLock();
});

btnLeave.addEventListener('click', () => {
  leaveRoom();
});

pauseOverlay.addEventListener('click', (e) => {
  if (e.target === pauseOverlay) {
    localPlayer.requestLock();
  }
});

canvas.addEventListener('click', () => {
  if (inGame && !localPlayer.isLocked()) {
    localPlayer.requestLock();
  }
});

document.addEventListener('pointerlockchange', updateOverlays);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Invite Link Auto-Join ---
const initialParams = new URLSearchParams(window.location.search);
const urlRoom = initialParams.get('room');
if (urlRoom) {
  const clean = urlRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (clean) {
    roomInput.value = clean;
    lobbyNote.textContent = `Invite detected for room ${clean}. Joining...`;
    enterRoom(clean, false);
  }
} else {
  activeRoomCode = 'PREVIEW';
  buildCave(1);
  activeRoomCode = null;
}

// --- Main Loop ---
const clock = new THREE.Clock();
let netAccumulator = 0;
let helloAccumulator = 0;
const P2P_SEND_INTERVAL = 1 / 20;
const RELAY_SEND_INTERVAL = 1 / 15;

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.08);
  const elapsed = clock.elapsedTime;

  if (inGame) {
    localPlayer.update(dt, elapsed, activeCave);
    remotePlayer.update(dt, elapsed);

    // Step dropped torches: ultra-high friction + sleep state (zero jitter on low slopes!)
    for (const t of droppedTorches.values()) {
      if (t.asleep) {
        // Wake up only if terrain underneath was mined or blasted away
        if (activeCave.sampleDensity(t.pos.x, t.pos.y - 0.34, t.pos.z) <= 0) {
          t.asleep = false;
        }
      } else {
        const { grounded, shouldSleep } = activeCave.stepTorchProjectile(t.pos, t.vel, dt);
        t.torch.group.position.copy(t.pos);
        if (!grounded) {
          t.torch.group.rotation.x += dt * 3.6;
          t.torch.group.rotation.z += dt * 1.6;
        } else {
          t.torch.group.rotation.x += (0.14 - t.torch.group.rotation.x) * Math.min(1, dt * 12);
          t.torch.group.rotation.z += (0.06 - t.torch.group.rotation.z) * Math.min(1, dt * 12);
        }
        if (shouldSleep) {
          t.asleep = true;
          t.torch.group.rotation.x = 0.14;
          t.torch.group.rotation.z = 0.06;
        }
      }

      t.torch.update(elapsed);

      // Keep torch PointLight safely in open air above flame
      _tmpLightPos.set(t.pos.x, t.pos.y + 0.42, t.pos.z);
      activeCave.pushPointOutOfTerrain(_tmpLightPos, 0.34);
      t.worldLight.position.copy(_tmpLightPos);
    }

    // Step heavy gravity-drop fireballs -> detonate on contact (+50% blast radius!)
    for (const f of Array.from(activeFireballs.values())) {
      f.age += dt;
      const impacted = activeCave.stepFireballProjectile(f.pos, f.vel, dt, FIREBALL_GRAVITY, 0.22);
      f.fb.group.position.copy(f.pos);
      f.fb.update(elapsed);

      _tmpLightPos.copy(f.pos);
      activeCave.pushPointOutOfTerrain(_tmpLightPos, 0.28);
      f.worldLight.position.copy(_tmpLightPos);

      if (impacted || f.age >= FIREBALL_MAX_LIFE) {
        const bx = round3(f.pos.x);
        const by = round3(f.pos.y);
        const bz = round3(f.pos.z);
        if (f.ownerSelf) {
          net?.sendEvent({
            kind: 'fb_explode',
            fid: f.id,
            x: bx,
            y: by,
            z: bz,
            r: FIREBALL_BLAST_RADIUS,
          });
          triggerExplosion(f.id, bx, by, bz, FIREBALL_BLAST_RADIUS);
        } else if (impacted || f.age >= FIREBALL_MAX_LIFE) {
          // Remote client also triggers locally on impact (deduplicated by blastId if packet arrives)
          triggerExplosion(f.id, bx, by, bz, FIREBALL_BLAST_RADIUS);
        }
      }
    }

    // Step explosion & pickaxe chip effects
    for (let i = activeEffects.length - 1; i >= 0; i--) {
      if (!activeEffects[i].update(dt)) {
        activeEffects.splice(i, 1);
      }
    }

    // Subtle crosshair highlight when pickaxe cone is in range of breakable rock
    if (localPlayer.isLocked() && localPlayer.getActiveItem() === 'pickaxe' && activeCave) {
      const { origin, dir } = localPlayer.getAimRay();
      const target = activeCave.raycastMineCone(origin, dir, PICKAXE_REACH);
      crosshair.classList.toggle('can-mine', Boolean(target));
    } else {
      crosshair.classList.remove('can-mine');
    }

    // Torch pickup prompt
    if (localPlayer.isLocked() && !localPlayer.hasTorch() && findNearestDroppedTorch()) {
      pickupPrompt.classList.remove('hidden');
    } else {
      pickupPrompt.classList.add('hidden');
    }

    // Network sync
    const sendInterval = net?.isP2PActive() ? P2P_SEND_INTERVAL : RELAY_SEND_INTERVAL;
    netAccumulator += dt;
    if (net && netAccumulator >= sendInterval) {
      netAccumulator = 0;
      net.sendState(localPlayer.getNetworkState());
    }

    helloAccumulator += dt;
    if (net && helloAccumulator >= 2.5) {
      helloAccumulator = 0;
      net.sendHello(caveSeedNum);
    }
  } else {
    camera.position.y = localPlayer.position.y + 1.50;
    camera.rotation.order = 'YXZ';
    camera.rotation.y = elapsed * 0.12;
    camera.rotation.x = -0.05;
    localPlayer.updateTorch(elapsed);
  }

  renderer.render(scene, camera);
}

animate();
