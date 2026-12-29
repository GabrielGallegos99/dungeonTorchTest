import * as THREE from 'three';
import { generateCave } from './dungeon.js';
import { createLocalPlayer } from './player.js';
import { createRemotePlayer } from './remotePlayer.js';
import { createTorch, createDynamite, createExplosionEffect } from './torch.js';
import { createRoomConnection, generateRoomCode } from './network.js';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const crosshair = document.getElementById('crosshair');
const pickupPrompt = document.getElementById('pickup-prompt');
const hotbar = document.getElementById('hotbar');
const slotTorch = document.getElementById('slot-torch');
const slotDynamite = document.getElementById('slot-dynamite');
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
scene.fog = new THREE.FogExp2(0x030305, 0.115);

const camera = new THREE.PerspectiveCamera(
  72,
  window.innerWidth / window.innerHeight,
  0.08,
  45
);
scene.add(camera);

const ambient = new THREE.HemisphereLight(0x161924, 0x070709, 0.14);
scene.add(ambient);

// --- World Dynamic Entities (Thrown Torches, Lit Dynamite, Explosions) ---
const DYNAMITE_FUSE_SECONDS = 2.0;
const DYNAMITE_BLAST_RADIUS = 1.85; // Tight radius voxel destruction
const TORCH_PICKUP_RANGE = 2.6;

const droppedTorches = new Map(); // id -> { id, pos, vel, torch, grounded }
const activeDynamites = new Map(); // id -> { id, ownerSelf, pos, vel, dyn, age }
const activeExplosions = [];
const appliedExplosionIds = new Set();
const explosionHistory = []; // { eid, x, y, z, r } for late-join sync
let localEntitySeq = 0;

function makeEntityId(prefix) {
  const uid = net ? net.selfId : 'local';
  return `${prefix}_${uid}_${++localEntitySeq}`;
}

function clearWorldEntities() {
  for (const t of droppedTorches.values()) {
    scene.remove(t.torch.group);
    t.torch.dispose();
  }
  droppedTorches.clear();

  for (const d of activeDynamites.values()) {
    scene.remove(d.dyn.group);
    d.dyn.dispose();
  }
  activeDynamites.clear();

  appliedExplosionIds.clear();
  explosionHistory.length = 0;
}

function spawnDroppedTorch(id, pos, vel) {
  if (droppedTorches.has(id)) return;
  const torch = createTorch({ isLocal: false, isWorld: true });
  torch.group.position.copy(pos);
  torch.group.rotation.set(0.4, Math.random() * Math.PI * 2, 0.25);
  scene.add(torch.group);

  droppedTorches.set(id, {
    id,
    pos: pos.clone(),
    vel: vel.clone(),
    torch,
    grounded: false,
  });
}

function removeDroppedTorch(id) {
  const item = droppedTorches.get(id);
  if (!item) return false;
  scene.remove(item.torch.group);
  item.torch.dispose();
  droppedTorches.delete(id);
  return true;
}

function spawnThrownDynamite(id, pos, vel, ownerSelf) {
  if (activeDynamites.has(id)) return;
  const dyn = createDynamite({ isLocal: false });
  dyn.group.position.copy(pos);
  scene.add(dyn.group);

  activeDynamites.set(id, {
    id,
    ownerSelf,
    pos: pos.clone(),
    vel: vel.clone(),
    dyn,
    age: 0,
  });
}

function removeDynamite(id) {
  const item = activeDynamites.get(id);
  if (!item) return;
  scene.remove(item.dyn.group);
  item.dyn.dispose();
  activeDynamites.delete(id);
}

function triggerExplosion(blastId, x, y, z, radius, { silent = false } = {}) {
  if (appliedExplosionIds.has(blastId)) return;
  appliedExplosionIds.add(blastId);
  explosionHistory.push({ bid: blastId, x, y, z, r: radius });

  removeDynamite(blastId);

  if (activeCave) {
    const destroyed = activeCave.carveSphere(x, y, z, radius);
    if (!silent) {
      activeExplosions.push(createExplosionEffect(scene, x, y, z, destroyed));
    }
  }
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
  slotDynamite.classList.toggle('active', selectedSlot === 'dynamite');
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
  onThrowDynamite(origin, vel) {
    const id = makeEntityId('dyn');
    spawnThrownDynamite(id, origin, vel, true);
    net?.sendEvent({
      kind: 'dyn_throw',
      did: id,
      x: round3(origin.x), y: round3(origin.y), z: round3(origin.z),
      vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    });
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
  // Sync craters and dropped torches so late joiners see the exact same destructed cave
  if (explosionHistory.length === 0 && droppedTorches.size === 0) return;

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
  } else if (evt.kind === 'dyn_throw') {
    spawnThrownDynamite(
      evt.did,
      new THREE.Vector3(evt.x, evt.y, evt.z),
      new THREE.Vector3(evt.vx, evt.vy, evt.vz),
      false
    );
  } else if (evt.kind === 'dyn_explode') {
    triggerExplosion(evt.did, evt.x, evt.y, evt.z, evt.r || DYNAMITE_BLAST_RADIUS);
  } else if (evt.kind === 'world_sync' && evt.seedNum === caveSeedNum) {
    if (Array.isArray(evt.blasts)) {
      for (const b of evt.blasts) {
        triggerExplosion(b.bid, b.x, b.y, b.z, b.r || DYNAMITE_BLAST_RADIUS, { silent: true });
      }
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

    // Step dropped torches (fall if ground under them gets dynamited!)
    for (const t of droppedTorches.values()) {
      const grounded = activeCave.stepProjectile(t.pos, t.vel, dt, 0.14, 0.32);
      t.torch.group.position.copy(t.pos);
      if (!grounded) {
        t.torch.group.rotation.x += dt * 4.5;
        t.torch.group.rotation.z += dt * 2.5;
      } else {
        // Settle at a slight resting angle so flame stays upright above the cave floor
        t.torch.group.rotation.x += (0.38 - t.torch.group.rotation.x) * Math.min(1, dt * 8);
        t.torch.group.rotation.z += (0.18 - t.torch.group.rotation.z) * Math.min(1, dt * 8);
      }
      t.torch.update(elapsed);
    }

    // Step lit dynamite sticks (2-second fuse -> tight voxel blast)
    for (const d of Array.from(activeDynamites.values())) {
      d.age += dt;
      const grounded = activeCave.stepProjectile(d.pos, d.vel, dt, 0.12, 0.42);
      d.dyn.group.position.copy(d.pos);
      if (!grounded) {
        d.dyn.group.rotation.x += dt * 7.5;
        d.dyn.group.rotation.z += dt * 5.0;
      } else {
        d.dyn.group.rotation.x += (Math.PI * 0.48 - d.dyn.group.rotation.x) * Math.min(1, dt * 10);
      }
      d.dyn.update(elapsed, Math.min(1, d.age / DYNAMITE_FUSE_SECONDS));

      // Thrower authoritatively detonates at 2.0s; remote has a 2.6s safety fallback if packet dropped
      const detonateThreshold = d.ownerSelf ? DYNAMITE_FUSE_SECONDS : DYNAMITE_FUSE_SECONDS + 0.6;
      if (d.age >= detonateThreshold) {
        const bx = round3(d.pos.x);
        const by = round3(d.pos.y);
        const bz = round3(d.pos.z);
        if (d.ownerSelf) {
          net?.sendEvent({
            kind: 'dyn_explode',
            did: d.id,
            x: bx,
            y: by,
            z: bz,
            r: DYNAMITE_BLAST_RADIUS,
          });
        }
        triggerExplosion(d.id, bx, by, bz, DYNAMITE_BLAST_RADIUS);
      }
    }

    // Step active explosion debris/flash effects
    for (let i = activeExplosions.length - 1; i >= 0; i--) {
      if (!activeExplosions[i].update(dt)) {
        activeExplosions.splice(i, 1);
      }
    }

    // Show subtle "[E] Pick up Torch" prompt when near a dropped torch and hands lack a torch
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
    camera.position.y = localPlayer.position.y + 1.52;
    camera.rotation.order = 'YXZ';
    camera.rotation.y = elapsed * 0.12;
    camera.rotation.x = -0.05;
    localPlayer.updateTorch(elapsed);
  }

  renderer.render(scene, camera);
}

animate();
