import * as THREE from 'three';
import { generateCave } from './dungeon.js';
import { createLocalPlayer } from './player.js';
import { createRemotePlayer } from './remotePlayer.js';
import { createRoomConnection, generateRoomCode } from './network.js';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const crosshair = document.getElementById('crosshair');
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
// Thick dark cave fog so corridors drop off quickly into near pitch-black
scene.fog = new THREE.FogExp2(0x030305, 0.115);

const camera = new THREE.PerspectiveCamera(
  72,
  window.innerWidth / window.innerHeight,
  0.08,
  40
);
scene.add(camera);

// Very faint cool ambient light so pitch black still hints at close silhouettes
const ambient = new THREE.HemisphereLight(0x161924, 0x070709, 0.14);
scene.add(ambient);

const localPlayer = createLocalPlayer(camera, canvas);
const remotePlayer = createRemotePlayer();
scene.add(remotePlayer.root);

// --- Game / Room State ---
let inGame = false;
let isHost = true;
let activeRoomCode = null;
let caveSeedNum = 1;
let activeCave = null;
let net = null;

function buildCave(seedNum) {
  caveSeedNum = seedNum;
  if (activeCave) {
    scene.remove(activeCave.mesh);
    activeCave.dispose();
  }

  const fullSeed = `${activeRoomCode}-${caveSeedNum}`;
  activeCave = generateCave(fullSeed);
  scene.add(activeCave.mesh);

  const spawnIndex = isHost ? 0 : 1;
  const spawnPos = activeCave.spawnPoints[spawnIndex] || activeCave.spawnPoints[0];
  // Spawn facing each other across the starting chamber so both players immediately see each other's torch
  const spawnYaw = isHost ? -Math.PI / 2 : Math.PI / 2;
  localPlayer.spawnAt(spawnPos, spawnYaw);

  hudSeedText.textContent = `Cave #${caveSeedNum}`;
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
    crosshair.classList.add('hidden');
    return;
  }

  lobbyOverlay.classList.add('hidden');
  hud.classList.remove('hidden');

  if (localPlayer.isLocked()) {
    pauseOverlay.classList.add('hidden');
    crosshair.classList.remove('hidden');
  } else {
    pauseOverlay.classList.remove('hidden');
    crosshair.classList.add('hidden');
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

  // Update URL so copying the browser address bar also works as an invite link
  const url = new URL(window.location.href);
  url.searchParams.set('room', cleanCode);
  window.history.replaceState({}, '', url.toString());

  buildCave(1);
  updateConnectionUI(false, 'P2P');

  net = createRoomConnection(cleanCode, {
    onConnectionChange(connected, modeLabel) {
      updateConnectionUI(connected, modeLabel);
      if (connected) {
        net?.sendHello(caveSeedNum);
        net?.sendState(localPlayer.getNetworkState());
      } else {
        remotePlayer.hide();
      }
    },
    onPeerJoinedRaw() {
      net?.sendHello(caveSeedNum);
      net?.sendState(localPlayer.getNetworkState());
    },
    onPeerHello(msg) {
      // If the other player is on a newer cave generation, jump to match them
      if (typeof msg.seedNum === 'number' && msg.seedNum > caveSeedNum) {
        buildCave(msg.seedNum);
      } else if (typeof msg.seedNum === 'number' && msg.seedNum < caveSeedNum) {
        net?.sendSeed(caveSeedNum);
      }
      net?.sendState(localPlayer.getNetworkState());
    },
    onSeedSync(seedNum) {
      if (typeof seedNum === 'number' && seedNum !== caveSeedNum) {
        buildCave(seedNum);
      }
    },
    onRemoteState(state) {
      remotePlayer.applyNetworkState(state);
    },
  });

  // Immediately broadcast hello (for instant local tab discovery)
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

// --- Invite Link Auto-Prefill / Instant Join ---
const initialParams = new URLSearchParams(window.location.search);
const urlRoom = initialParams.get('room');
if (urlRoom) {
  const clean = urlRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (clean) {
    roomInput.value = clean;
    lobbyNote.textContent = `Invite detected for room ${clean}. Click Join to enter with your partner.`;
    // Auto-enter immediately into the cave (paused overlay prompts 1 click to lock mouse)
    enterRoom(clean, false);
  }
} else {
  // Show a preview cave behind the dark lobby overlay so the background isn't blank
  activeRoomCode = 'PREVIEW';
  buildCave(1);
  activeRoomCode = null;
}

// --- Main Loop ---
const clock = new THREE.Clock();
let netAccumulator = 0;
let helloAccumulator = 0;
const P2P_SEND_INTERVAL = 1 / 20;   // 20 Hz over direct WebRTC P2P
const RELAY_SEND_INTERVAL = 1 / 15; // 15 Hz over WSS MQTT fallback

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.1);
  const elapsed = clock.elapsedTime;

  if (inGame) {
    localPlayer.update(dt, elapsed, activeCave);
    remotePlayer.update(dt, elapsed);

    const sendInterval = net?.isP2PActive() ? P2P_SEND_INTERVAL : RELAY_SEND_INTERVAL;
    netAccumulator += dt;
    if (net && netAccumulator >= sendInterval) {
      netAccumulator = 0;
      net.sendState(localPlayer.getNetworkState());
    }

    // Periodic lightweight hello so late joiners sync seed immediately
    helloAccumulator += dt;
    if (net && helloAccumulator >= 2.5) {
      helloAccumulator = 0;
      net.sendHello(caveSeedNum);
    }
  } else {
    // Slow atmospheric camera drift in the dark preview cave behind the lobby menu
    camera.position.y = 1.62;
    camera.rotation.order = 'YXZ';
    camera.rotation.y = elapsed * 0.12;
    camera.rotation.x = -0.05;
    localPlayer.updateTorch(elapsed);
  }

  renderer.render(scene, camera);
}

animate();
