import * as THREE from 'three';
import { generateCave, hashString, MAT_DIRT, MAT_STONE, MAT_IRON, MAT_METAL_SHEET, MAT_COAL } from './dungeon.js?v=8';
import { createLocalPlayer } from './player.js?v=10';
import { createRemotePlayer } from './remotePlayer.js?v=10';
import { createTorch, createFireball, createClosedChestSprite, createWorldFurnaceSprite, createWorldItemSprite, createGrappleVisual, createHealEffect, createHealCastEffect, createExplosionEffect, createHitChipsEffect } from './torch.js?v=10';
import { createViewmodelOverlay, renderClassPortrait, renderDarkFantasyPortrait, renderSlimePortrait, getItemIconDataUrl } from './sprites.js?v=10';
import { createEnemyManager } from './enemies.js?v=10';
import { createRoomConnection, generateRoomCode, MAX_PLAYERS } from './network.js?v=8';
import { createSoundEngine } from './audio.js?v=8';
import { CLASS_ORDER, CLASS_DEFS, ITEM_META, createCharacterSheet } from './classes.js?v=10';
import { INV_COLS, INV_ROWS, HOTBAR_SLOTS, CHEST_COLS, CHEST_ROWS, EQUIP_SLOT_KEYS, getItemTemplate, getUnlockedRecipes, getRecipeById, createInventoryAuthority, createInventoryMirror } from './inventory.js?v=9';

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const viewmodelCanvas = document.getElementById('viewmodel-canvas');
const viewmodelOverlay = createViewmodelOverlay(viewmodelCanvas);
const damageFlash = document.getElementById('damage-flash');
const healFlash = document.getElementById('heal-flash');
const crosshair = document.getElementById('crosshair');
const pickupPrompt = document.getElementById('pickup-prompt');
const selfUnitFrame = document.getElementById('self-unit-frame');
const selfPortraitCanvas = document.getElementById('self-portrait-canvas');
const selfUnitName = document.getElementById('self-unit-name');
const healthFill = document.getElementById('health-fill');
const healthValue = document.getElementById('health-value');
const resourceFill = document.getElementById('resource-fill');
const resourceValue = document.getElementById('resource-value');
const targetUnitFrame = document.getElementById('target-unit-frame');
const targetPortraitCanvas = document.getElementById('target-portrait-canvas');
const targetUnitName = document.getElementById('target-unit-name');
const targetHpFill = document.getElementById('target-hp-fill');
const targetHpValue = document.getElementById('target-hp-value');
const targetResRow = document.getElementById('target-res-row');
const targetResFill = document.getElementById('target-res-fill');
const targetResValue = document.getElementById('target-res-value');
const hotbar = document.getElementById('hotbar');
const pickupToastStack = document.getElementById('pickup-toast-stack');
const craftProgressWrap = document.getElementById('craft-progress-wrap');
const craftProgressIcon = document.getElementById('craft-progress-icon');
const craftProgressLabel = document.getElementById('craft-progress-label');
const craftProgressTime = document.getElementById('craft-progress-time');
const craftProgressFill = document.getElementById('craft-progress-fill');

const deathOverlay = document.getElementById('death-overlay');
const deathCauseText = document.getElementById('death-cause');
const btnRespawn = document.getElementById('btn-respawn');
const btnDeathLeave = document.getElementById('btn-death-leave');

const classOverlay = document.getElementById('class-overlay');
const classRoomSubtitle = document.getElementById('class-room-subtitle');
const classGrid = document.getElementById('class-grid');
const btnClassBack = document.getElementById('btn-class-back');
const btnClassConfirm = document.getElementById('btn-class-confirm');

const charSheetOverlay = document.getElementById('char-sheet-overlay');
const charSheetFrame = document.getElementById('char-sheet-frame');
const chestFrame = document.getElementById('chest-frame');
const chestGridEl = document.getElementById('chest-grid');
const chestGridItemsEl = document.getElementById('chest-grid-items');
const btnCloseChest = document.getElementById('btn-close-chest');
const furnaceFrame = document.getElementById('furnace-frame');
const btnCloseFurnace = document.getElementById('btn-close-furnace');
const btnPickupFurnace = document.getElementById('btn-pickup-furnace');
const charPortraitCanvas = document.getElementById('char-portrait-canvas');
const charPortraitCaption = document.getElementById('char-portrait-caption');
const charClassName = document.getElementById('char-class-name');
const charClassTagline = document.getElementById('char-class-tagline');
const charHpFill = document.getElementById('char-hp-fill');
const charHpText = document.getElementById('char-hp-text');
const charCoreStats = document.getElementById('char-core-stats');
const charAbilityStats = document.getElementById('char-ability-stats');
const charGearList = document.getElementById('char-gear-list');
const charSkillList = document.getElementById('char-skill-list');
const btnCloseCharSheet = document.getElementById('btn-close-charsheet');

const tabInvInventory = document.getElementById('tab-inv-inventory');
const tabInvCrafting = document.getElementById('tab-inv-crafting');
const invPageInventory = document.getElementById('inv-page-inventory');
const invPageCrafting = document.getElementById('inv-page-crafting');
const invSyncBadge = document.getElementById('inv-sync-badge');
const invGridEl = document.getElementById('inv-grid');
const invGridItemsEl = document.getElementById('inv-grid-items');
const invHotbarSlotsEl = document.getElementById('inv-hotbar-slots');
const invCursorItemEl = document.getElementById('inv-cursor-item');
const craftClassBadge = document.getElementById('craft-class-badge');
const craftRecipeListEl = document.getElementById('craft-recipe-list');
const craftDetailPanel = document.getElementById('craft-detail-panel');
const craftDetailIcon = document.getElementById('craft-detail-icon');
const craftDetailName = document.getElementById('craft-detail-name');
const craftDetailTime = document.getElementById('craft-detail-time');
const craftIngredientsList = document.getElementById('craft-ingredients-list');
const btnCraftConfirm = document.getElementById('btn-craft-confirm');
const craftEmptyHint = document.getElementById('craft-empty-hint');

const hud = document.getElementById('hud');
const hudRoomCode = document.getElementById('hud-room-code');
const hudStatusDot = document.getElementById('hud-status-dot');
const hudStatusText = document.getElementById('hud-status-text');
const hudClassText = document.getElementById('hud-class-text');
const hudSeedText = document.getElementById('hud-seed-text');
const hudPixelText = document.getElementById('hud-pixel-text');
const btnCopyLink = document.getElementById('btn-copy-link');
const btnNewCave = document.getElementById('btn-new-cave');

const lobbyOverlay = document.getElementById('lobby-overlay');
const btnHost = document.getElementById('btn-host');
const joinForm = document.getElementById('join-form');
const roomInput = document.getElementById('room-input');
const lobbyNote = document.getElementById('lobby-note');
const lobbyPixelSlider = document.getElementById('lobby-pixel-slider');
const lobbyPixelValue = document.getElementById('lobby-pixel-value');

const pauseOverlay = document.getElementById('pause-overlay');
const pausePixelSlider = document.getElementById('pause-pixel-slider');
const pausePixelValue = document.getElementById('pause-pixel-value');
const btnResume = document.getElementById('btn-resume');
const btnPauseCopy = document.getElementById('btn-pause-copy');
const btnLeave = document.getElementById('btn-leave');

// --- Three.js Scene Setup ---
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

// --- Camera Pixelation Filter (adjustable 1 = Off/Native up to 8 = 8x chunky retro pixels) ---
const PIXEL_STORAGE_KEY = 'torchlight_pixelation';
let pixelationLevel = 3;
try {
  const saved = Number(window.localStorage.getItem(PIXEL_STORAGE_KEY));
  if (Number.isFinite(saved) && saved >= 1 && saved <= 8) {
    pixelationLevel = Math.round(saved);
  }
} catch {
  // Ignore restricted storage environments
}

function applyPixelation(level) {
  const clamped = Math.max(1, Math.min(8, Math.round(Number(level) || 1)));
  pixelationLevel = clamped;

  try {
    window.localStorage.setItem(PIXEL_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore restricted storage environments
  }

  const isPixelated = clamped > 1;
  canvas.classList.toggle('pixelated', isPixelated);

  // Render into a scaled-down WebGL framebuffer while CSS scales the canvas full-screen with nearest-neighbor
  renderer.setPixelRatio(isPixelated ? 1 : Math.min(window.devicePixelRatio, 2));
  const bufW = Math.max(1, Math.floor(window.innerWidth / clamped));
  const bufH = Math.max(1, Math.floor(window.innerHeight / clamped));
  renderer.setSize(bufW, bufH, false);

  const label = isPixelated ? `${clamped}x` : 'Off';
  if (pausePixelSlider) pausePixelSlider.value = String(clamped);
  if (pausePixelValue) pausePixelValue.textContent = label;
  if (lobbyPixelSlider) lobbyPixelSlider.value = String(clamped);
  if (lobbyPixelValue) lobbyPixelValue.textContent = label;
  if (hudPixelText) hudPixelText.textContent = `Pixel: ${label}`;
}

applyPixelation(pixelationLevel);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030305);
// Lighter atmospheric dark fog for the tall 4-tier caverns and bottom Mega-Cavern Arena
scene.fog = new THREE.FogExp2(0x030305, 0.031);

// Near plane = 0.05 prevents near-clipping; far plane = 128 covers the Mega-Cavern Arena
const camera = new THREE.PerspectiveCamera(
  72,
  window.innerWidth / window.innerHeight,
  0.05,
  128
);
scene.add(camera);

const ambient = new THREE.HemisphereLight(0x161924, 0x070709, 0.12);
scene.add(ambient);

const sound = createSoundEngine();

// --- Pickaxe Target Highlight Overlay (subtle glowing faces + edges of voxels that will be hit) ---
const highlightGroup = new THREE.Group();
highlightGroup.visible = false;
highlightGroup.renderOrder = 2;

const highlightFaceGeo = new THREE.BufferGeometry();
const highlightFaceMat = new THREE.MeshBasicMaterial({
  color: 0xffd28a,
  transparent: true,
  opacity: 0.14,
  depthWrite: false,
  side: THREE.FrontSide,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});
const highlightFaceMesh = new THREE.Mesh(highlightFaceGeo, highlightFaceMat);
highlightGroup.add(highlightFaceMesh);

const highlightEdgeGeo = new THREE.BufferGeometry();
const highlightEdgeMat = new THREE.LineBasicMaterial({
  color: 0xffe0a3,
  transparent: true,
  opacity: 0.62,
  depthWrite: false,
});
const highlightEdgeLines = new THREE.LineSegments(highlightEdgeGeo, highlightEdgeMat);
highlightGroup.add(highlightEdgeLines);
scene.add(highlightGroup);

let lastHighlightKey = '';
let highlightTerrainVersion = 0;

function clearMineHighlight() {
  if (highlightGroup.visible) {
    highlightGroup.visible = false;
    lastHighlightKey = '';
  }
}

function updateMineHighlight(target) {
  if (!target || !target.cells || target.cells.length === 0 || !activeCave) {
    clearMineHighlight();
    return;
  }

  const key = `${highlightTerrainVersion}|${target.cells.map((c) => `${c[0]},${c[1]},${c[2]}`).join(';')}`;
  if (key === lastHighlightKey && highlightGroup.visible) return;
  lastHighlightKey = key;

  const { facePositions, edgePositions } = activeCave.getCellsSurfaceHighlight(target.cells);
  if (facePositions.length === 0) {
    highlightGroup.visible = false;
    return;
  }

  highlightFaceGeo.setAttribute('position', new THREE.Float32BufferAttribute(facePositions, 3));
  highlightFaceGeo.computeBoundingSphere();

  highlightEdgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
  highlightEdgeGeo.computeBoundingSphere();

  highlightGroup.visible = true;
}

// --- World Dynamic Entities ---
const FIREBALL_BLAST_RADIUS = 2.78;
const FIREBALL_PLAYER_RADIUS = 4.6;
const FIREBALL_GRAVITY = 22.0;
const FIREBALL_MAX_LIFE = 5.0;
const TORCH_PICKUP_RANGE = 2.6;
const PICKAXE_REACH = 2.7; // Reduced by 25% from 3.6m

const PARTNER_CLOAK_PALETTE = [0x4f5b6e, 0x475e4b, 0x6b454b, 0x6e5c42];

const remotePlayers = new Map(); // peerId -> RemotePlayer instance
const peerHostFlags = new Map(); // peerId -> boolean (true if room creator)
const droppedTorches = new Map(); // id -> { id, pos, vel, torch, worldLight, asleep, spinAngle }
const activeFireballs = new Map(); // id -> { id, ownerSelf, pos, vel, fb, worldLight, age }
const worldChests = []; // { id, visual } Closed isometric chest billboard sprites spawned at POI floor coords
const worldFurnaces = new Map(); // fid -> { fid, pos, vel, flying, visual }
const worldItems = new Map(); // wid -> { wid, templateId, stack, pos, vel, asleep, dropperId, dropGrace, visual }
const pendingPickupClaims = new Map(); // wid -> timestamp ms (prevents spam claims)
const authorityActiveCrafts = new Map(); // peerId -> { recipeId, startedAt }
const enemyManager = createEnemyManager(scene);
const localGrappleVis = createGrappleVisual(scene);
const activeEffects = [];
let roomJoinedAt = 0;

// --- Active RMB Entity Target State ({ type: 'player'|'slime', id } | null) ---
let currentTarget = null;
let lastTargetPortraitKey = '';

// --- Active Player RPG Character Sheet & Server-Authoritative Inventory ---
const characterSheet = createCharacterSheet('dwarf');
const invAuthority = createInventoryAuthority();
const invMirror = createInventoryMirror();
let selectedClassId = 'dwarf';
let pendingRoomChoice = null; // { code, hostRole } while Class Selection overlay is open
let charSheetOpen = false;
let openChestId = null; // Non-null chestId when viewing a 5x5 chest alongside Inventory!
let openFurnaceId = null; // Non-null fid when viewing a placed Furnace menu alongside Inventory!
let menuOpenedAt = 0; // Guard against same-keypress KeyE immediately re-closing a menu!
let suppressPauseOverlay = false; // Closing an in-game menu via Esc returns to gameplay; only Esc with NO menu open opens pause menu!
let escapeClosedMenuAt = 0;
let pendingRelockAfterEsc = false;
let activeInvTab = 'inventory'; // 'inventory' | 'crafting'
let selectedRecipeId = null;
let activeCraft = null; // { recipe, elapsed, duration } while crafting locks the player!

/**
 * Single-Authority Simulation Host Election (immune to PC clock skew & join race conditions!):
 *  1) Room Creator (isHost === true) always outranks joiners (rank 0 vs rank 1).
 *  2) Ties break deterministically by lowest peerId across all active network peers.
 *  3) A joining guest (isHost === false) waits up to 6s while connecting so it NEVER
 *     spawns stray client-side slimes before receiving the authoritative Host's state!
 */
function getAuthoritativeHostId() {
  if (!net) return null;
  const peers = net.getPeerIds();

  // While a joining client is still establishing relay/P2P connection, defer authority to Host
  if (!isHost && peers.length === 0 && (performance.now() - roomJoinedAt) < 6000) {
    return null;
  }

  let bestId = net.selfId;
  let bestRank = isHost ? 0 : 1;

  for (const pid of peers) {
    const pRank = peerHostFlags.get(pid) ? 0 : 1;
    if (pRank < bestRank || (pRank === bestRank && pid < bestId)) {
      bestId = pid;
      bestRank = pRank;
    }
  }
  return bestId;
}

function isSimulationAuthority() {
  if (!net) return true;
  const authId = getAuthoritativeHostId();
  return authId !== null && authId === net.selfId;
}

function pushAuthoritativeEnemies() {
  if (!net || !inGame || !isSimulationAuthority()) return;
  const snap = enemyManager.getSyncSnapshot();
  net.sendEnemies({
    seedNum: caveSeedNum,
    host: isHost ? 1 : 0,
    seq: snap.seq,
    e: snap.e,
  });
}

// Authoritative voxel-state registry: guarantees 100% identical terrain across all 4 players!
const appliedOpIds = new Set();
const modifiedVoxelMap = new Map(); // cellIdx -> [hp, dens100, scorch] for exact late-join sync
const pickedNaturalTorches = new Set();
const syncedPeers = new Set();
let localEntitySeq = 0;

function recordVoxelDeltas(flatDeltas) {
  if (!Array.isArray(flatDeltas)) return;
  for (let k = 0; k + 3 < flatDeltas.length; k += 4) {
    modifiedVoxelMap.set(flatDeltas[k], [
      flatDeltas[k + 1],
      flatDeltas[k + 2],
      flatDeltas[k + 3],
    ]);
  }
}

const _tmpLightPos = new THREE.Vector3();

function makeEntityId(prefix) {
  const uid = net ? net.selfId : 'local';
  return `${prefix}_${uid}_${++localEntitySeq}`;
}

function clearRemotePlayers() {
  for (const rp of remotePlayers.values()) {
    scene.remove(rp.root);
    rp.dispose();
  }
  remotePlayers.clear();
  peerHostFlags.clear();
}

function getOrCreateRemotePlayer(peerId) {
  let rp = remotePlayers.get(peerId);
  if (!rp) {
    rp = createRemotePlayer({ classId: 'wizard', scene });
    scene.add(rp.root);
    remotePlayers.set(peerId, rp);
  }
  return rp;
}

function removeRemotePlayer(peerId) {
  syncedPeers.delete(peerId);
  peerHostFlags.delete(peerId);
  const rp = remotePlayers.get(peerId);
  if (!rp) return;
  scene.remove(rp.root);
  rp.dispose();
  remotePlayers.delete(peerId);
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

  for (const ch of worldChests) {
    scene.remove(ch.visual.group);
    ch.visual.dispose();
  }
  worldChests.length = 0;
  currentTarget = null;
  lastTargetPortraitKey = '';

  for (const wf of worldFurnaces.values()) {
    scene.remove(wf.visual.group);
    wf.visual.dispose();
    activeCave?.removeSolidProp(wf.fid);
  }
  worldFurnaces.clear();

  for (const wi of worldItems.values()) {
    scene.remove(wi.visual.group);
    wi.visual.dispose();
  }
  worldItems.clear();
  pendingPickupClaims.clear();
  authorityActiveCrafts.clear();

  enemyManager.clear();
  invAuthority.clear();
  invMirror.reset();
  openChestId = null;
  openFurnaceId = null;
  activeCraft = null;
  craftProgressWrap.classList.add('hidden');
  suppressPauseOverlay = false;

  // Finish & free any remaining particle effects cleanly
  for (const eff of activeEffects) {
    eff.update(99);
  }
  activeEffects.length = 0;

  appliedOpIds.clear();
  modifiedVoxelMap.clear();
  pickedNaturalTorches.clear();
  syncedPeers.clear();
  clearMineHighlight();
  highlightTerrainVersion++;
}

function disposeActiveCave() {
  clearWorldEntities();
  clearRemotePlayers();
  if (activeCave) {
    scene.remove(activeCave.mesh);
    activeCave.dispose();
    activeCave = null;
  }
}

function spawnDroppedTorch(id, pos, vel, { asleep = false } = {}) {
  if (droppedTorches.has(id)) return;
  const torch = createTorch({ isLocal: false, isWorld: true });
  const worldLight = torch.light;
  torch.group.remove(worldLight);
  scene.add(worldLight);

  torch.group.position.copy(pos);
  torch.setSpinAngle(0);
  scene.add(torch.group);

  droppedTorches.set(id, {
    id,
    pos: pos.clone(),
    vel: vel.clone(),
    torch,
    worldLight,
    asleep,
    spinAngle: 0,
  });
}

function removeDroppedTorch(id) {
  if (typeof id === 'string' && id.startsWith('nat_torch_')) {
    pickedNaturalTorches.add(id);
  }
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
    awaitingOwnerBlast: false,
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

// --- Placed & Tossed 2D Isometric World Furnaces (50% larger than chests, Fireball light!) ---
const FURNACE_COLLIDER_RADIUS = 0.69; // 1.5x chest radius (0.46)
const FURNACE_COLLIDER_HEIGHT = 1.17; // 1.5x chest height (0.78)

function spawnWorldFurnace(fid, pos, vel = null, flying = false) {
  if (worldFurnaces.has(fid)) return;
  const visual = createWorldFurnaceSprite(pos);
  scene.add(visual.group);
  const entry = {
    fid,
    pos: pos.clone(),
    vel: vel ? vel.clone() : new THREE.Vector3(0, 0, 0),
    flying: Boolean(flying),
    visual,
  };
  worldFurnaces.set(fid, entry);
  if (!entry.flying && activeCave) {
    activeCave.addSolidProp({
      id: fid,
      pos: entry.pos,
      radius: FURNACE_COLLIDER_RADIUS,
      height: FURNACE_COLLIDER_HEIGHT,
    });
  }
}

function settleWorldFurnace(wf) {
  if (!wf) return;
  wf.flying = false;
  wf.vel.set(0, 0, 0);
  // StepProjectile center is ~0.24 above voxel floor; seat furnace base flush onto the voxel surface!
  if (activeCave) {
    let floorY = wf.pos.y - 0.24;
    for (let y = wf.pos.y + 0.15; y >= wf.pos.y - 1.2; y -= 0.03) {
      if (activeCave.sampleDensity(wf.pos.x, y, wf.pos.z) > 0) {
        floorY = y + 0.02;
        break;
      }
    }
    wf.pos.y = floorY;
    wf.visual.group.position.copy(wf.pos);
    activeCave.addSolidProp({
      id: wf.fid,
      pos: wf.pos,
      radius: FURNACE_COLLIDER_RADIUS,
      height: FURNACE_COLLIDER_HEIGHT,
    });
  }
}

function removeWorldFurnace(fid) {
  const wf = worldFurnaces.get(fid);
  if (!wf) return false;
  if (openFurnaceId === fid) {
    toggleCharacterSheet(false);
  }
  scene.remove(wf.visual.group);
  wf.visual.dispose();
  activeCave?.removeSolidProp(fid);
  worldFurnaces.delete(fid);
  return true;
}

function computeFurnacePlacementPos(origin, dir) {
  if (!activeCave) return null;
  const hit = activeCave.raycastTerrainHit(origin, dir, 4.8);
  let wx, wy, wz;
  if (hit) {
    wx = hit.pos.x + hit.normal.x * 0.55;
    wz = hit.pos.z + hit.normal.z * 0.55;
    wy = hit.pos.y + Math.max(0.25, hit.normal.y * 0.45);
  } else {
    wx = origin.x + dir.x * 2.4;
    wy = origin.y + dir.y * 2.4;
    wz = origin.z + dir.z * 2.4;
  }

  // Push clear of player's own capsule so placing never traps the player inside the furnace
  const dx = wx - localPlayer.position.x;
  const dz = wz - localPlayer.position.z;
  const dXZ = Math.hypot(dx, dz);
  const minClear = characterSheet.getBody().radius + FURNACE_COLLIDER_RADIUS + 0.16;
  if (dXZ < minClear) {
    const fx = dXZ > 0.01 ? dx / dXZ : -Math.sin(camera.rotation.y);
    const fz = dXZ > 0.01 ? dz / dXZ : -Math.cos(camera.rotation.y);
    wx = localPlayer.position.x + fx * minClear;
    wz = localPlayer.position.z + fz * minClear;
  }

  // Snap downward onto first solid floor voxel below the target spot
  let floorY = null;
  for (let y = wy + 0.6; y >= wy - 5.0; y -= 0.04) {
    if (activeCave.sampleDensity(wx, y, wz) > 0) {
      floorY = y + 0.02;
      break;
    }
  }
  if (floorY === null) return null;
  return new THREE.Vector3(wx, floorY, wz);
}

function findInteractableFurnace() {
  if (!activeCave || worldFurnaces.size === 0) return null;
  const { origin, dir } = localPlayer.getAimRay();
  let best = null;
  let bestScore = Infinity;

  for (const wf of worldFurnaces.values()) {
    if (wf.flying) continue;
    const cx = wf.pos.x;
    const cy = wf.pos.y + FURNACE_COLLIDER_HEIGHT * 0.5;
    const cz = wf.pos.z;
    const dx = cx - origin.x;
    const dy = cy - origin.y;
    const dz = cz - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 3.6) continue;

    const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / Math.max(0.001, dist);
    if (dot < 0.70) continue;
    const score = dist * (1.25 - dot);
    if (score < bestScore) {
      bestScore = score;
      best = wf;
    }
  }
  return best;
}

// --- Authoritative 2D World Item Entities (Mined Raw Iron, Raw Coal & Dropped Items) ---
function spawnWorldItemEntity(wid, templateId, stack, pos, vel, dropperId = null, dropGrace = 0) {
  if (worldItems.has(wid)) return;
  if (!getItemTemplate(templateId)) return;
  const visual = createWorldItemSprite(templateId, pos);
  scene.add(visual.group);
  worldItems.set(wid, {
    wid,
    templateId,
    stack: Math.max(1, Math.floor(stack || 1)),
    pos: pos.clone(),
    vel: vel.clone(),
    asleep: false,
    dropperId,
    dropGrace,
    visual,
  });
}

function removeWorldItemEntity(wid) {
  pendingPickupClaims.delete(wid);
  const wi = worldItems.get(wid);
  if (!wi) return false;
  scene.remove(wi.visual.group);
  wi.visual.dispose();
  worldItems.delete(wid);
  return true;
}

function authoritySpawnWorldItem(templateId, stack, pos, vel, dropperId = null, dropGrace = 0) {
  if (!isSimulationAuthority()) return;
  const wid = makeEntityId('witem');
  spawnWorldItemEntity(wid, templateId, stack, pos, vel, dropperId, dropGrace);
  net?.sendEvent({
    kind: 'witem_spawn',
    wid,
    tid: templateId,
    qty: stack,
    x: round3(pos.x), y: round3(pos.y), z: round3(pos.z),
    vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    drp: dropperId || '',
    gr: round3(dropGrace),
  });
}

function authorityDropOreForBroken(brokenList) {
  if (!isSimulationAuthority() || !Array.isArray(brokenList)) return;
  for (const b of brokenList) {
    // Strictly natural MAT_IRON and MAT_COAL voxels (NEVER metal structures MAT_METAL_SHEET!)
    let dropTid = null;
    if (b.mat === MAT_IRON) dropTid = 'raw_iron';
    else if (b.mat === MAT_COAL) dropTid = 'raw_coal';
    if (!dropTid) continue;

    const pos = new THREE.Vector3(b.x, b.y + 0.12, b.z);
    const vel = new THREE.Vector3(
      (Math.random() - 0.5) * 2.4,
      2.6 + Math.random() * 1.2,
      (Math.random() - 0.5) * 2.4
    );
    authoritySpawnWorldItem(dropTid, 1, pos, vel, null, 0.25);
  }
}

// --- Bottom-Right Item Pickup Toast Notification (aggregates rapid pickups cleanly!) ---
const activePickupToasts = new Map(); // templateId -> { el, qtySpan, total, fadeTimer, removeTimer }

function showPickupNotification(templateId, count) {
  const tpl = getItemTemplate(templateId);
  if (!tpl || count <= 0) return;

  sound.playItemPop();

  let entry = activePickupToasts.get(templateId);
  if (entry) {
    clearTimeout(entry.fadeTimer);
    clearTimeout(entry.removeTimer);
    entry.total += count;
    entry.qtySpan.textContent = `+${entry.total}`;
    entry.el.classList.remove('fading');
  } else {
    const el = document.createElement('div');
    el.className = 'pickup-toast';
    const img = document.createElement('img');
    img.src = getItemIconDataUrl(templateId);
    img.alt = tpl.name;
    const qtySpan = document.createElement('span');
    qtySpan.className = 'pickup-toast-qty';
    qtySpan.textContent = `+${count}`;
    const nameSpan = document.createElement('span');
    nameSpan.textContent = tpl.name;
    el.appendChild(img);
    el.appendChild(qtySpan);
    el.appendChild(nameSpan);
    pickupToastStack.appendChild(el);
    entry = { el, qtySpan, total: count, fadeTimer: null, removeTimer: null };
    activePickupToasts.set(templateId, entry);
  }

  entry.fadeTimer = setTimeout(() => {
    entry.el.classList.add('fading');
  }, 2400);
  entry.removeTimer = setTimeout(() => {
    entry.el.remove();
    if (activePickupToasts.get(templateId) === entry) {
      activePickupToasts.delete(templateId);
    }
  }, 2800);
}

function authorityProcessWorldPickup(claimerId, wid) {
  if (!isSimulationAuthority()) return;
  const wi = worldItems.get(wid);
  if (!wi) return;
  if (wi.dropperId === claimerId && wi.dropGrace > 0) return;

  const added = invAuthority.grantItem(claimerId, wi.templateId, wi.stack);
  if (added <= 0) return;

  const snap = invAuthority.serializePlayer(claimerId);
  const selfPid = net ? net.selfId : 'local';

  if (added >= wi.stack) {
    removeWorldItemEntity(wid);
    net?.sendEvent({ kind: 'witem_remove', wid });
  } else {
    wi.stack -= added;
    net?.sendEvent({ kind: 'witem_update', wid, qty: wi.stack });
  }

  if (claimerId === selfPid) {
    invMirror.applySnapshot(snap);
    showPickupNotification(wi.templateId, added);
  } else {
    net?.sendEvent({ kind: 'inv_sync', targetId: claimerId, snap });
    net?.sendEvent({ kind: 'pickup_notice', targetId: claimerId, tid: wi.templateId, qty: added });
  }
}

let damageFlashTimer = null;
let healFlashTimer = null;

function refreshSelfUnitFramePortrait() {
  const def = characterSheet.getClassDef();
  renderDarkFantasyPortrait(selfPortraitCanvas, def.id);
  selfUnitName.textContent = def.shortName;
}

function updateHealthUI(hp, maxHp, delta, cause) {
  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  healthFill.style.width = `${pct}%`;
  healthValue.textContent = `${hp} / ${maxHp}`;

  // Continuous dynamic color ramp: green (100%) -> orange (50%) -> red (0%)
  const hue = pct >= 50
    ? 32 + ((pct - 50) / 50) * 106
    : 4 + (pct / 50) * 28;
  healthFill.style.backgroundColor = `hsl(${Math.round(hue)}, 74%, 52%)`;

  if (delta < 0) {
    if (cause === 'Fall damage') {
      sound.playFallDamage();
    } else {
      sound.playGenericDamage();
    }
    damageFlash.classList.add('active');
    clearTimeout(damageFlashTimer);
    damageFlashTimer = setTimeout(() => {
      damageFlash.classList.remove('active');
    }, 180);
  } else if (delta > 0 && cause === 'Healing Touch') {
    triggerHealFlash();
  }
  if (charSheetOpen) renderCharacterSheetUI();
}

function updateResourceUI(res, maxRes, resourceDef) {
  const pct = Math.max(0, Math.min(100, (res / Math.max(1, maxRes)) * 100));
  resourceFill.style.width = `${pct.toFixed(1)}%`;
  resourceFill.style.backgroundColor = resourceDef?.color || '#3b82f6';
  resourceValue.textContent = `${Math.round(res)} / ${Math.round(maxRes)}`;
}

function syncTargetVisualsAndUI() {
  let targetInfo = null;
  if (currentTarget && inGame && !localPlayer.isDead()) {
    if (currentTarget.type === 'player') {
      const info = remotePlayers.get(currentTarget.id)?.getTargetInfo();
      if (info && !info.dead) targetInfo = { kind: 'player', info };
      else currentTarget = null;
    } else if (currentTarget.type === 'slime') {
      const info = enemyManager.getSlimeInfo(currentTarget.id);
      if (info && !info.dead) targetInfo = { kind: 'slime', info };
      else currentTarget = null;
    }
  }

  // Update crisp white outline on targeted living entity (player or slime)
  for (const [pid, rp] of remotePlayers.entries()) {
    rp.setOutlined(Boolean(currentTarget && currentTarget.type === 'player' && currentTarget.id === pid));
  }
  enemyManager.setTargetedSlime(currentTarget && currentTarget.type === 'slime' ? currentTarget.id : null);

  if (!targetInfo) {
    targetUnitFrame.classList.add('hidden');
    return;
  }

  targetUnitFrame.classList.remove('hidden');
  const { kind, info } = targetInfo;
  const hpPct = Math.max(0, Math.min(100, (info.hp / Math.max(1, info.maxHp)) * 100));
  const hue = hpPct >= 50 ? 32 + ((hpPct - 50) / 50) * 106 : 4 + (hpPct / 50) * 28;
  targetHpFill.style.width = `${hpPct.toFixed(1)}%`;
  targetHpFill.style.backgroundColor = `hsl(${Math.round(hue)}, 74%, 52%)`;
  targetHpValue.textContent = `${Math.round(info.hp)} / ${Math.round(info.maxHp)}`;

  if (kind === 'player') {
    const pKey = `p_${info.classId}`;
    if (lastTargetPortraitKey !== pKey) {
      lastTargetPortraitKey = pKey;
      renderDarkFantasyPortrait(targetPortraitCanvas, info.classId);
    }
    targetUnitName.textContent = info.name;
    if (info.resource) {
      targetResRow.classList.remove('hidden');
      const rPct = Math.max(0, Math.min(100, (info.res / Math.max(1, info.maxRes)) * 100));
      targetResFill.style.width = `${rPct.toFixed(1)}%`;
      targetResFill.style.backgroundColor = info.resource.color || '#3b82f6';
      targetResValue.textContent = `${Math.round(info.res)} / ${Math.round(info.maxRes)}`;
    } else {
      targetResRow.classList.add('hidden');
    }
  } else {
    if (lastTargetPortraitKey !== 'slime') {
      lastTargetPortraitKey = 'slime';
      renderSlimePortrait(targetPortraitCanvas);
    }
    targetUnitName.textContent = info.name;
    targetResRow.classList.add('hidden');
  }
}

/**
 * Applies additive explosive pushback (~half-jump upward when right above blast)
 * and small fireball damage (including friendly fire) to the local player.
 */
function applyExplosionToLocalPlayer(bx, by, bz) {
  if (!inGame || localPlayer.isDead()) return;

  const px = localPlayer.position.x;
  const py = localPlayer.position.y + 0.82;
  const pz = localPlayer.position.z;

  const dx = px - bx;
  const dy = py - by;
  const dz = pz - bz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist >= FIREBALL_PLAYER_RADIUS) return;

  const falloff = Math.max(0, 1 - dist / FIREBALL_PLAYER_RADIUS);
  const invD = dist > 0.05 ? 1 / dist : 0;
  let nx = dist > 0.05 ? dx * invD : 0;
  let ny = dist > 0.05 ? dy * invD : 1;
  let nz = dist > 0.05 ? dz * invD : 0;

  // Slightly bias upward when blast is near foot level so ground rocket-jumps lift cleanly
  if (ny > -0.25 && ny < 0.45) {
    ny = 0.45;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
  }

  // Right above blast (ny ≈ 1, falloff ≈ 0.8..1.0): vertical impulse ≈ 4.42 m/s -> ~half a jump!
  // Horizontally: adds crisp rocket-jump speed onto existing movement!
  const horizStrength = 6.2 * falloff;
  const vertStrength = ny >= 0
    ? 4.48 * (0.35 + 0.65 * falloff)
    : 3.4 * falloff;

  localPlayer.applyImpulse(nx * horizStrength, ny * vertStrength, nz * horizStrength);

  // Small fireball damage (6 to 22 HP depending on proximity; applies to self & friendly fireballs)
  const dmg = Math.round(5 + falloff * 17);
  localPlayer.applyDamage(dmg, 'Fireball blast');
}

/**
 * Local caster triggers an authoritative explosion, computes exact voxel deltas,
 * and returns them so all other players apply the EXACT same voxel state!
 */
function triggerLocalExplosion(blastId, x, y, z, radius) {
  if (appliedOpIds.has(blastId) || !activeCave) return null;
  appliedOpIds.add(blastId);
  removeFireball(blastId);

  const { destroyed, deltas } = activeCave.carveSphere(x, y, z, radius);
  recordVoxelDeltas(deltas);
  highlightTerrainVersion++;

  activeEffects.push(createExplosionEffect(scene, x, y, z, destroyed));
  const dist = Math.hypot(
    localPlayer.position.x - x,
    localPlayer.position.y + 0.85 - y,
    localPlayer.position.z - z
  );
  sound.playFireballExplosion(dist);
  applyExplosionToLocalPlayer(x, y, z);

  // Fireballs damage & knock back slimes (Authority-validated, synced to all clients!)
  if (isSimulationAuthority()) {
    const deaths = enemyManager.applyFireballExplosion(x, y, z, FIREBALL_PLAYER_RADIUS);
    pushAuthoritativeEnemies();
    for (const d of deaths) {
      net?.sendEvent({ kind: 'slime_die', sid: d.id, x: round3(d.x), y: round3(d.y), z: round3(d.z) });
    }
  }

  for (const t of droppedTorches.values()) {
    if (Math.hypot(t.pos.x - x, t.pos.y - y, t.pos.z - z) < radius + 1.5) {
      t.asleep = false;
    }
  }
  return deltas;
}

/**
 * Applies a remote player's authoritative explosion using their exact voxel deltas.
 */
function applyRemoteExplosion(blastId, x, y, z, radius, deltas) {
  if (appliedOpIds.has(blastId) || !activeCave) return;
  appliedOpIds.add(blastId);
  removeFireball(blastId);

  let destroyed;
  if (Array.isArray(deltas) && deltas.length > 0) {
    const res = activeCave.applyVoxelDeltas(deltas);
    recordVoxelDeltas(deltas);
    destroyed = res.broken;
  } else {
    const res = activeCave.carveSphere(x, y, z, radius);
    recordVoxelDeltas(res.deltas);
    destroyed = res.destroyed;
  }
  highlightTerrainVersion++;

  activeEffects.push(createExplosionEffect(scene, x, y, z, destroyed));
  const dist = Math.hypot(
    localPlayer.position.x - x,
    localPlayer.position.y + 0.85 - y,
    localPlayer.position.z - z
  );
  sound.playFireballExplosion(dist);
  applyExplosionToLocalPlayer(x, y, z);

  // If a guest cast the fireball, the Host Authority applies damage & knockback to slimes!
  if (isSimulationAuthority()) {
    const deaths = enemyManager.applyFireballExplosion(x, y, z, FIREBALL_PLAYER_RADIUS);
    pushAuthoritativeEnemies();
    for (const d of deaths) {
      net?.sendEvent({ kind: 'slime_die', sid: d.id, x: round3(d.x), y: round3(d.y), z: round3(d.z) });
    }
  }

  for (const t of droppedTorches.values()) {
    if (Math.hypot(t.pos.x - x, t.pos.y - y, t.pos.z - z) < radius + 1.5) {
      t.asleep = false;
    }
  }
}

function chipColorForMaterial(mat) {
  if (mat === MAT_IRON || mat === MAT_METAL_SHEET) return 0xb8bec6;
  if (mat === MAT_COAL) return 0x222222;
  if (mat === MAT_STONE) return 0x676b73;
  return 0x6b4b32;
}

/**
 * Local player performs authoritative pickaxe mining and returns exact voxel deltas for sync.
 */
function triggerLocalMine(opId, cells, hx, hy, hz) {
  if (!activeCave || !Array.isArray(cells) || cells.length === 0) return null;
  if (appliedOpIds.has(opId)) return null;

  const { affected, broken, primaryMat, deltas } = activeCave.mineVoxels(cells);
  if (affected.length === 0) return null;

  appliedOpIds.add(opId);
  recordVoxelDeltas(deltas);
  highlightTerrainVersion++;

  if (broken.length > 0) {
    for (const t of droppedTorches.values()) {
      for (const b of broken) {
        if (Math.hypot(t.pos.x - b.x, t.pos.y - b.y, t.pos.z - b.z) < 2.2) {
          t.asleep = false;
          break;
        }
      }
    }
    authorityDropOreForBroken(broken);
  }

  const cx = hx !== undefined ? hx : affected[0].x;
  const cy = hy !== undefined ? hy : affected[0].y;
  const cz = hz !== undefined ? hz : affected[0].z;
  const chipCount = broken.length > 0 ? 8 + broken.length * 2 : 6;
  activeEffects.push(createHitChipsEffect(scene, cx, cy, cz, chipCount, chipColorForMaterial(primaryMat)));
  sound.playMaterialInteraction(primaryMat, broken.length > 0, 0);

  return { deltas, primaryMat, broke: broken.length > 0 };
}

/**
 * Applies a remote player's exact authoritative pickaxe voxel deltas.
 */
function applyRemoteMine(opId, deltas, primaryMat, broke, hx, hy, hz) {
  if (!activeCave || appliedOpIds.has(opId)) return;
  if (!Array.isArray(deltas) || deltas.length === 0) return;
  appliedOpIds.add(opId);

  const { broken, primaryMat: inferredMat } = activeCave.applyVoxelDeltas(deltas);
  recordVoxelDeltas(deltas);
  highlightTerrainVersion++;

  if (broken.length > 0) {
    for (const t of droppedTorches.values()) {
      for (const b of broken) {
        if (Math.hypot(t.pos.x - b.x, t.pos.y - b.y, t.pos.z - b.z) < 2.2) {
          t.asleep = false;
          break;
        }
      }
    }
    // If a remote guest mined Iron or Coal with a pickaxe, authoritative Host spawns the ore drops!
    authorityDropOreForBroken(broken);
  }

  const mat = primaryMat !== undefined ? primaryMat : inferredMat;
  const didBreak = broke !== undefined ? broke : broken.length > 0;
  if (hx !== undefined && hy !== undefined && hz !== undefined) {
    const chipCount = didBreak ? 8 + broken.length * 2 : 6;
    activeEffects.push(createHitChipsEffect(scene, hx, hy, hz, chipCount, chipColorForMaterial(mat)));
    const dist = Math.hypot(
      localPlayer.position.x - hx,
      localPlayer.position.y + 1.2 - hy,
      localPlayer.position.z - hz
    );
    sound.playMaterialInteraction(mat, didBreak, dist);
  }
}

function findNearestDroppedTorch() {
  const { origin, dir } = localPlayer.getAimRay();
  let best = null;
  let bestScore = Infinity;

  for (const t of droppedTorches.values()) {
    const cx = t.pos.x;
    const cy = t.pos.y + 0.22;
    const cz = t.pos.z;
    const dx = cx - origin.x;
    const dy = cy - origin.y;
    const dz = cz - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > TORCH_PICKUP_RANGE) continue;

    // Require looking roughly toward the torch within interaction range (or standing right beside it)
    const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / Math.max(0.001, dist);
    if (dot < 0.72 && dist > 1.25) continue;
    const score = dist * (1.28 - Math.max(0, dot));
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

function findInteractableChest() {
  if (!activeCave || !Array.isArray(activeCave.chests)) return null;
  const { origin, dir } = localPlayer.getAimRay();
  let best = null;
  let bestScore = Infinity;

  for (const c of activeCave.chests) {
    const cx = c.pos.x;
    const cy = c.pos.y + c.height * 0.5;
    const cz = c.pos.z;
    const dx = cx - origin.x;
    const dy = cy - origin.y;
    const dz = cz - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 3.2) continue;

    // Must be roughly looking toward the chest (within ~42 deg cone)
    const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / Math.max(0.001, dist);
    if (dot < 0.72) continue;
    const score = dist * (1.25 - dot);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function triggerHealFlash() {
  healFlash.classList.add('active');
  clearTimeout(healFlashTimer);
  healFlashTimer = setTimeout(() => {
    healFlash.classList.remove('active');
  }, 260);
}

/**
 * Reliable short-range 3D ray-to-capsule closest-point check for Paladin's Healing Touch.
 * Generously matches any visible part of a teammate's sprite (including half-size Dwarves!).
 */
function raycastAllyPlayer(origin, dir, maxRange) {
  let bestPeerId = null;
  let bestInfo = null;
  let bestT = maxRange;

  for (const [peerId, rp] of remotePlayers.entries()) {
    const info = rp.getTargetInfo();
    if (!info || info.dead) continue;

    const h = info.height || 1.68;
    const hitR = (info.radius || 0.38) + 0.58;
    const yMin = info.y - 0.15;
    const yMax = info.y + h + 0.28;

    // Sample 3 vertical points along ally's body (feet, chest, head) and pick closest ray approach
    let closestT = Infinity;
    let closestDist = Infinity;
    for (let s = 0; s < 3; s++) {
      const sy = yMin + ((yMax - yMin) * (s + 0.5)) / 3;
      const ox = info.x - origin.x;
      const oy = sy - origin.y;
      const oz = info.z - origin.z;
      const t = ox * dir.x + oy * dir.y + oz * dir.z;
      if (t < 0.1 || t > bestT) continue;
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      const clampedY = Math.max(yMin, Math.min(yMax, py));
      const d = Math.hypot(px - info.x, py - clampedY, pz - info.z);
      if (d < closestDist) {
        closestDist = d;
        closestT = t;
      }
    }

    if (closestDist <= hitR && closestT < bestT) {
      bestT = closestT;
      bestPeerId = peerId;
      bestInfo = info;
    }
  }
  return bestPeerId ? { peerId: bestPeerId, info: bestInfo, dist: bestT } : null;
}

function renderBottomHotbarUI(state = null) {
  const slots = invMirror.getHotbarItems();
  const selIdx = state && typeof state.selectedSlotIndex === 'number'
    ? state.selectedSlotIndex
    : localPlayer.getSelectedSlotIndex();
  const carrying = state && typeof state.carryingFurnace === 'boolean'
    ? state.carryingFurnace
    : localPlayer.isCarryingFurnace();

  hotbar.innerHTML = '';
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    const item = slots[i];
    const slotEl = document.createElement('div');
    slotEl.className = 'slot';
    if (!carrying && selIdx === i) slotEl.classList.add('active');
    if (!item) slotEl.classList.add('empty');

    const keySpan = document.createElement('span');
    keySpan.className = 'slot-key';
    keySpan.textContent = String(i + 1);
    slotEl.appendChild(keySpan);

    if (item) {
      const img = document.createElement('img');
      img.className = 'slot-icon';
      img.src = getItemIconDataUrl(item.templateId);
      img.alt = item.template.name;
      slotEl.appendChild(img);

      if (item.stack > 1) {
        const cnt = document.createElement('span');
        cnt.className = 'slot-count';
        cnt.textContent = String(item.stack);
        slotEl.appendChild(cnt);
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'slot-name';
      nameSpan.textContent = item.template.name;
      slotEl.appendChild(nameSpan);
    } else {
      const emptyName = document.createElement('span');
      emptyName.className = 'slot-name';
      emptyName.textContent = 'Empty';
      slotEl.appendChild(emptyName);
    }

    hotbar.appendChild(slotEl);
  }
}

function updateHotbarUI(state = null) {
  renderBottomHotbarUI(state);
  if (charSheetOpen) renderInventoryUI();
  viewmodelOverlay.resetAnimations();
}

// --- Local Player ---
const localPlayer = createLocalPlayer(camera, canvas, characterSheet, {
  onInventoryChange: updateHotbarUI,
  onHealthChange: updateHealthUI,
  onResourceChange: updateResourceUI,
  onFootstep(mat) {
    sound.playFootstep(mat);
  },
  onJump() {
    sound.playJump();
  },
  onDeath(cause) {
    activeCraft = null;
    craftProgressWrap.classList.add('hidden');
    deathCauseText.textContent = cause ? `Killed by ${cause.toLowerCase()}` : 'Fallen in the cave';
    localGrappleVis.setEndpoints(localPlayer.position, localPlayer.position, false);
    updateOverlays();
  },
  onThrowTorch(slotIdx, origin, vel) {
    const selfPid = net ? net.selfId : 'local';
    if (isSimulationAuthority()) {
      const res = invAuthority.consumeHotbarOne(selfPid, slotIdx, 'torch');
      if (!res.ok) return;
      invMirror.applySnapshot(res.playerSnap);
    }
    const id = makeEntityId('torch');
    spawnDroppedTorch(id, origin, vel);
    net?.sendEvent({
      kind: 'torch_throw',
      tid: id,
      slotIdx,
      x: round3(origin.x), y: round3(origin.y), z: round3(origin.z),
      vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    });
  },
  onPlaceFurnace(slotIdx, origin, dir) {
    const placePos = computeFurnacePlacementPos(origin, dir);
    if (!placePos) return;
    const selfPid = net ? net.selfId : 'local';
    const fid = makeEntityId('furnace');
    if (isSimulationAuthority()) {
      const res = invAuthority.consumeHotbarOne(selfPid, slotIdx, 'furnace');
      if (!res.ok) return;
      invMirror.applySnapshot(res.playerSnap);
      spawnWorldFurnace(fid, placePos, null, false);
      sound.playMaterialInteraction(MAT_STONE, false, 0);
      net?.sendEvent({
        kind: 'furnace_spawn',
        fid,
        x: round3(placePos.x), y: round3(placePos.y), z: round3(placePos.z),
      });
    } else {
      net?.sendEvent({
        kind: 'furnace_place_req',
        fid,
        slotIdx,
        x: round3(placePos.x), y: round3(placePos.y), z: round3(placePos.z),
      });
    }
  },
  onTossFurnace(origin, vel) {
    const fid = makeEntityId('furnace');
    spawnWorldFurnace(fid, origin, vel, true);
    net?.sendEvent({
      kind: 'furnace_toss',
      fid,
      x: round3(origin.x), y: round3(origin.y), z: round3(origin.z),
      vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    });
  },
  onCastFireball(origin, vel) {
    const id = makeEntityId('fb');
    viewmodelOverlay.triggerFireballCast();
    spawnFireball(id, origin, vel, true);
    sound.playFireballShoot(0);
    net?.sendEvent({
      kind: 'fb_cast',
      fid: id,
      x: round3(origin.x), y: round3(origin.y), z: round3(origin.z),
      vx: round3(vel.x), vy: round3(vel.y), vz: round3(vel.z),
    });
  },
  onMineSwing(origin, dir) {
    viewmodelOverlay.triggerPickaxeSwing();
    if (!activeCave) return;
    const hit = activeCave.raycastMineCone(origin, dir, characterSheet.stats.mineReach);
    if (hit && hit.cells.length > 0) {
      const { cells, hitPos } = hit;
      const mid = makeEntityId('mine');
      const res = triggerLocalMine(mid, cells, hitPos.x, hitPos.y, hitPos.z);
      if (res && res.deltas.length > 0) {
        net?.sendEvent({
          kind: 'mine_delta',
          mid,
          d: res.deltas,
          m: res.primaryMat,
          b: res.broke ? 1 : 0,
          hx: round3(hitPos.x), hy: round3(hitPos.y), hz: round3(hitPos.z),
        });
      }
    } else {
      net?.sendEvent({ kind: 'pick_swing' });
    }
  },
  onHealCast(origin, dir) {
    viewmodelOverlay.triggerHealCast();
    sound.playHeal(0);
    const range = characterSheet.stats.healRange;
    const amt = Math.round(characterSheet.stats.healAmount);

    // Resolve heal target: 1) aimed living ally, 2) RMB-targeted living ally in range, 3) self-heal!
    let ally = raycastAllyPlayer(origin, dir, range);
    if (!ally && currentTarget && currentTarget.type === 'player') {
      const tInfo = remotePlayers.get(currentTarget.id)?.getTargetInfo();
      if (tInfo && !tInfo.dead) {
        const d = Math.hypot(tInfo.x - origin.x, (tInfo.y + tInfo.height * 0.5) - origin.y, tInfo.z - origin.z);
        if (d <= range + 2.5) {
          ally = { peerId: currentTarget.id, info: tInfo, dist: d };
        }
      }
    }

    const castLen = ally ? Math.min(range, ally.dist) : Math.min(4.0, range * 0.65);

    // ALWAYS emit vibrant GREEN healing particles forward from the Paladin's hands!
    activeEffects.push(createHealCastEffect(scene, origin, dir, castLen));

    if (ally) {
      activeEffects.push(createHealEffect(scene, ally.info.x, ally.info.y, ally.info.z));
      net?.sendEvent({
        kind: 'heal_player',
        targetId: ally.peerId,
        amt,
        ox: round3(origin.x), oy: round3(origin.y), oz: round3(origin.z),
        dx: round3(dir.x), dy: round3(dir.y), dz: round3(dir.z),
        len: round3(castLen),
        x: round3(ally.info.x),
        y: round3(ally.info.y),
        z: round3(ally.info.z),
      });
    } else {
      // Self-heal when no ally is aimed at or targeted + swirling green healing sparkles around self!
      localPlayer.heal(amt);
      triggerHealFlash();
      activeEffects.push(createHealEffect(scene, localPlayer.position.x, localPlayer.position.y, localPlayer.position.z));
      net?.sendEvent({
        kind: 'heal_self',
        ox: round3(origin.x), oy: round3(origin.y), oz: round3(origin.z),
        dx: round3(dir.x), dy: round3(dir.y), dz: round3(dir.z),
        len: round3(castLen),
        x: round3(localPlayer.position.x),
        y: round3(localPlayer.position.y),
        z: round3(localPlayer.position.z),
      });
    }
  },
  onRightClickTarget(origin, dir) {
    if (activeCraft) return;
    const hitPlayer = raycastAllyPlayer(origin, dir, 28);
    const hitSlime = enemyManager.raycastSlime(origin, dir, 28);

    if (hitPlayer && (!hitSlime || hitPlayer.dist <= hitSlime.dist)) {
      currentTarget = { type: 'player', id: hitPlayer.peerId };
    } else if (hitSlime) {
      currentTarget = { type: 'slime', id: hitSlime.id };
    } else {
      currentTarget = null;
    }
    syncTargetVisualsAndUI();
  },
  onGrappleShoot() {
    sound.playGrappleShoot(0);
  },
  onGrappleLatch(anchor) {
    sound.playGrappleLatch(0);
  },
  onGrappleStateChange(active, anchor, latched = false) {
    net?.sendEvent({
      kind: 'grapple_state',
      a: active ? 1 : 0,
      l: latched ? 1 : 0,
      x: round3(anchor.x),
      y: round3(anchor.y),
      z: round3(anchor.z),
    });
  },
  onPickupRequest() {
    if (activeCraft) return;
    const furnace = findInteractableFurnace();
    if (furnace) {
      openFurnaceUI(furnace.fid);
      return;
    }
    const chest = findInteractableChest();
    if (chest) {
      openChestUI(chest.id);
      return;
    }
    const nearest = findNearestDroppedTorch();
    if (nearest) {
      const selfPid = net ? net.selfId : 'local';
      if (isSimulationAuthority()) {
        const added = invAuthority.grantItem(selfPid, 'torch', 1, { preferHotbar: true });
        if (added > 0 && removeDroppedTorch(nearest.id)) {
          invMirror.applySnapshot(invAuthority.serializePlayer(selfPid));
          showPickupNotification('torch', added);
          net?.sendEvent({ kind: 'torch_pickup', tid: nearest.id });
        }
      } else {
        net?.sendEvent({ kind: 'torch_pickup_req', tid: nearest.id });
      }
    }
  },
});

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
let originalSpawn = null;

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

  // Spawn natural pick-upable POI torches planted on Metal Platforms & Arena
  if (Array.isArray(activeCave.naturalTorches)) {
    for (const nt of activeCave.naturalTorches) {
      spawnDroppedTorch(nt.tid, nt.pos, new THREE.Vector3(0, 0, 0), { asleep: true });
    }
  }

  // Spawn 2D camera-facing Closed Isometric Chest sprites grounded on POI floors (with 3D collision!)
  if (Array.isArray(activeCave.chests)) {
    for (const c of activeCave.chests) {
      const chestSprite = createClosedChestSprite(c.pos);
      scene.add(chestSprite.group);
      worldChests.push({ id: c.id, visual: chestSprite });
    }
  }

  // Activate the Bottom Mega-Cavern Arena Slime Spawner (spawns a green slime every 10s!)
  if (activeCave.slimeSpawnerPos) {
    enemyManager.setupSpawner(activeCave.slimeSpawnerPos);
  }

  // Initialize local player's authoritative inventory & starting hotbar items on Host/Server
  const selfPid = net ? net.selfId : 'local';
  if (isSimulationAuthority()) {
    invAuthority.initPlayerLoadout(selfPid, characterSheet.getLoadout(), true);
    invMirror.applySnapshot(invAuthority.serializePlayer(selfPid));
  } else {
    net?.sendEvent({ kind: 'inv_init', cls: characterSheet.getClassDef().id });
  }

  const slotIndex = isHost ? 0 : 1 + (hashString(net?.selfId || String(Math.random())) % 3);
  const sp = activeCave.spawnPoints[slotIndex] || activeCave.spawnPoints[0];
  originalSpawn = { pos: sp.pos.clone(), yaw: sp.yaw };
  localPlayer.spawnAt(sp.pos, sp.yaw);
  localPlayer.resetInventory();
  refreshSelfUnitFramePortrait();

  hudSeedText.textContent = `Cave #${caveSeedNum}`;
  updateOverlays();
}

function respawnPlayer() {
  if (!inGame || !activeCave || !originalSpawn) return;
  localPlayer.spawnAt(originalSpawn.pos, originalSpawn.yaw);
  updateOverlays();
  localPlayer.requestLock();
}

function sendWorldSnapshot() {
  if (!net || !inGame) return;
  if (modifiedVoxelMap.size === 0 && droppedTorches.size === 0 && pickedNaturalTorches.size === 0) return;

  const torches = [];
  for (const t of droppedTorches.values()) {
    if (t.id.startsWith('nat_torch_')) continue;
    torches.push({
      tid: t.id,
      x: round3(t.pos.x),
      y: round3(t.pos.y),
      z: round3(t.pos.z),
    });
  }

  // Pack authoritative modified voxels in clean batches so late joiners match 100% pixel-for-pixel
  const allDeltas = [];
  for (const [cellI, vals] of modifiedVoxelMap.entries()) {
    allDeltas.push(cellI, vals[0], vals[1], vals[2]);
  }

  const BATCH_INTS = 1600; // 400 voxels per chunk (~4 KB)
  if (allDeltas.length <= BATCH_INTS) {
    net.sendEvent({
      kind: 'world_sync',
      seedNum: caveSeedNum,
      d: allDeltas,
      torches,
      pickedNat: Array.from(pickedNaturalTorches),
    });
  } else {
    for (let offset = 0; offset < allDeltas.length; offset += BATCH_INTS) {
      net.sendEvent({
        kind: 'world_sync',
        seedNum: caveSeedNum,
        d: allDeltas.slice(offset, offset + BATCH_INTS),
        torches: offset === 0 ? torches : [],
        pickedNat: offset === 0 ? Array.from(pickedNaturalTorches) : [],
      });
    }
  }
}

function handleGameEvent(evt, senderId) {
  if (!inGame || !evt) return;

  if (evt.kind === 'torch_throw') {
    if (isSimulationAuthority() && senderId && typeof evt.slotIdx === 'number') {
      const res = invAuthority.consumeHotbarOne(senderId, evt.slotIdx, 'torch');
      net?.sendEvent({ kind: 'inv_sync', targetId: senderId, snap: res.playerSnap });
    }
    spawnDroppedTorch(
      evt.tid,
      new THREE.Vector3(evt.x, evt.y, evt.z),
      new THREE.Vector3(evt.vx, evt.vy, evt.vz)
    );
  } else if (evt.kind === 'torch_pickup') {
    removeDroppedTorch(evt.tid);
  } else if (evt.kind === 'torch_pickup_req') {
    if (isSimulationAuthority() && senderId && evt.tid && droppedTorches.has(evt.tid)) {
      const added = invAuthority.grantItem(senderId, 'torch', 1, { preferHotbar: true });
      if (added > 0 && removeDroppedTorch(evt.tid)) {
        net?.sendEvent({ kind: 'torch_pickup', tid: evt.tid });
        net?.sendEvent({ kind: 'inv_sync', targetId: senderId, snap: invAuthority.serializePlayer(senderId) });
        net?.sendEvent({ kind: 'pickup_notice', targetId: senderId, tid: 'torch', qty: added });
      }
    }
  } else if (evt.kind === 'inv_init') {
    if (isSimulationAuthority() && senderId) {
      const def = CLASS_DEFS[evt.cls] || CLASS_DEFS.dwarf;
      invAuthority.initPlayerLoadout(senderId, def.loadout, false);
      net?.sendEvent({
        kind: 'inv_sync',
        targetId: senderId,
        snap: invAuthority.serializePlayer(senderId),
      });
    }
  } else if (evt.kind === 'craft_start') {
    if (isSimulationAuthority() && senderId && evt.recipeId) {
      const res = invAuthority.consumeRecipe(senderId, evt.recipeId, evt.cls);
      net?.sendEvent({ kind: 'inv_sync', targetId: senderId, snap: res.playerSnap });
      if (res.ok) {
        authorityActiveCrafts.set(senderId, { recipeId: res.recipe.id, startedAt: performance.now() });
        net?.sendEvent({ kind: 'craft_started', targetId: senderId, recipeId: res.recipe.id });
      }
    }
  } else if (evt.kind === 'craft_started') {
    if (net && evt.targetId === net.selfId && evt.recipeId) {
      const rec = getRecipeById(evt.recipeId);
      if (rec) beginLocalCraftTimer(rec);
    }
  } else if (evt.kind === 'craft_finish') {
    if (isSimulationAuthority() && senderId) {
      const pending = authorityActiveCrafts.get(senderId);
      if (pending) {
        authorityActiveCrafts.delete(senderId);
        const rec = getRecipeById(pending.recipeId);
        if (rec) {
          const added = invAuthority.grantItem(senderId, rec.outputId, rec.outputQty);
          net?.sendEvent({ kind: 'inv_sync', targetId: senderId, snap: invAuthority.serializePlayer(senderId) });
          if (added > 0) {
            net?.sendEvent({ kind: 'pickup_notice', targetId: senderId, tid: rec.outputId, qty: added });
          }
        }
      }
    }
  } else if (evt.kind === 'furnace_place_req') {
    if (isSimulationAuthority() && senderId && evt.fid) {
      const res = invAuthority.consumeHotbarOne(senderId, evt.slotIdx, 'furnace');
      net?.sendEvent({ kind: 'inv_sync', targetId: senderId, snap: res.playerSnap });
      if (res.ok) {
        const pos = new THREE.Vector3(evt.x, evt.y, evt.z);
        spawnWorldFurnace(evt.fid, pos, null, false);
        net?.sendEvent({
          kind: 'furnace_spawn',
          fid: evt.fid,
          x: round3(pos.x), y: round3(pos.y), z: round3(pos.z),
        });
      }
    }
  } else if (evt.kind === 'furnace_spawn') {
    if (evt.fid) {
      spawnWorldFurnace(evt.fid, new THREE.Vector3(evt.x, evt.y, evt.z), null, false);
    }
  } else if (evt.kind === 'furnace_toss') {
    if (evt.fid) {
      spawnWorldFurnace(
        evt.fid,
        new THREE.Vector3(evt.x, evt.y, evt.z),
        new THREE.Vector3(evt.vx || 0, evt.vy || 0, evt.vz || 0),
        true
      );
    }
  } else if (evt.kind === 'furnace_pickup') {
    if (evt.fid) {
      removeWorldFurnace(evt.fid);
    }
  } else if (evt.kind === 'fb_cast') {
    remotePlayers.get(senderId)?.triggerSwing();
    const castDist = Math.hypot(
      localPlayer.position.x - evt.x,
      localPlayer.position.y + 1.2 - evt.y,
      localPlayer.position.z - evt.z
    );
    sound.playFireballShoot(castDist);
    spawnFireball(
      evt.fid,
      new THREE.Vector3(evt.x, evt.y, evt.z),
      new THREE.Vector3(evt.vx, evt.vy, evt.vz),
      false
    );
  } else if (evt.kind === 'fb_explode') {
    applyRemoteExplosion(evt.fid, evt.x, evt.y, evt.z, evt.r || FIREBALL_BLAST_RADIUS, evt.d);
  } else if (evt.kind === 'mine_delta') {
    remotePlayers.get(senderId)?.triggerSwing();
    applyRemoteMine(evt.mid || evt.eid, evt.d, evt.m, Boolean(evt.b), evt.hx, evt.hy, evt.hz);
  } else if (evt.kind === 'pick_swing') {
    remotePlayers.get(senderId)?.triggerSwing();
  } else if (evt.kind === 'heal_cast' || evt.kind === 'heal_self') {
    remotePlayers.get(senderId)?.triggerSwing();
    if (evt.ox !== undefined && evt.dx !== undefined) {
      activeEffects.push(createHealCastEffect(
        scene,
        new THREE.Vector3(evt.ox, evt.oy, evt.oz),
        new THREE.Vector3(evt.dx, evt.dy, evt.dz),
        evt.len || 3.6
      ));
      const d = Math.hypot(localPlayer.position.x - evt.ox, localPlayer.position.y - evt.oy, localPlayer.position.z - evt.oz);
      sound.playHeal(d);
    }
    if (evt.kind === 'heal_self' && evt.x !== undefined) {
      activeEffects.push(createHealEffect(scene, evt.x, evt.y, evt.z));
    }
  } else if (evt.kind === 'slime_die') {
    if (!isSimulationAuthority() && evt.x !== undefined) {
      enemyManager.spawnSlimeCorpse(evt.x, evt.y, evt.z);
    }
  } else if (evt.kind === 'heal_player') {
    remotePlayers.get(senderId)?.triggerSwing();
    if (evt.ox !== undefined && evt.dx !== undefined) {
      activeEffects.push(createHealCastEffect(
        scene,
        new THREE.Vector3(evt.ox, evt.oy, evt.oz),
        new THREE.Vector3(evt.dx, evt.dy, evt.dz),
        evt.len || 3.8
      ));
    }
    if (net && evt.targetId === net.selfId) {
      localPlayer.heal(evt.amt || 18);
      sound.playHeal(0);
      triggerHealFlash();
      activeEffects.push(createHealEffect(scene, localPlayer.position.x, localPlayer.position.y, localPlayer.position.z));
    } else if (evt.x !== undefined) {
      activeEffects.push(createHealEffect(scene, evt.x, evt.y, evt.z));
      const d = Math.hypot(localPlayer.position.x - evt.x, localPlayer.position.y - evt.y, localPlayer.position.z - evt.z);
      sound.playHeal(d);
    }
  } else if (evt.kind === 'grapple_state') {
    remotePlayers.get(senderId)?.setGrappleRemote(Boolean(evt.a), evt.x, evt.y, evt.z);
    if (evt.a && evt.x !== undefined) {
      const d = Math.hypot(localPlayer.position.x - evt.x, localPlayer.position.y - evt.y, localPlayer.position.z - evt.z);
      if (evt.l) sound.playGrappleLatch(d);
      else sound.playGrappleShoot(d);
    }
  } else if (evt.kind === 'inv_intent') {
    // Only the Single Authoritative Host/Server validates & executes client inventory/chest intents!
    if (isSimulationAuthority() && senderId && evt.intent) {
      const res = invAuthority.handleIntent(senderId, evt.intent);
      net?.sendEvent({ kind: 'inv_sync', targetId: senderId, snap: res.playerSnap });
      if (res.chestSnap) {
        invMirror.applyChestSnapshot(res.chestSnap);
        net?.sendEvent({ kind: 'chest_sync', snap: res.chestSnap });
      }
      if (res.dropped) {
        const rp = remotePlayers.get(senderId)?.getTargetInfo();
        const dropPos = rp
          ? new THREE.Vector3(rp.x, rp.y + (rp.height || 1.6) * 0.65, rp.z)
          : localPlayer.position.clone().add(new THREE.Vector3(0, 1.0, 0));
        const dropVel = new THREE.Vector3((Math.random() - 0.5) * 3.0, 2.5, (Math.random() - 0.5) * 3.0);
        authoritySpawnWorldItem(res.dropped.templateId, res.dropped.stack, dropPos, dropVel, senderId, 1.25);
      }
    }
  } else if (evt.kind === 'inv_sync') {
    if (net && evt.targetId === net.selfId && evt.snap) {
      invMirror.applySnapshot(evt.snap);
    }
  } else if (evt.kind === 'chest_sync') {
    if (evt.snap) {
      invMirror.applyChestSnapshot(evt.snap);
    }
  } else if (evt.kind === 'chest_req') {
    if (isSimulationAuthority() && evt.cid) {
      net?.sendEvent({ kind: 'chest_sync', snap: invAuthority.serializeChest(evt.cid) });
    }
  } else if (evt.kind === 'witem_spawn') {
    if (evt.wid && evt.tid) {
      spawnWorldItemEntity(
        evt.wid,
        evt.tid,
        evt.qty || 1,
        new THREE.Vector3(evt.x, evt.y, evt.z),
        new THREE.Vector3(evt.vx || 0, evt.vy || 0, evt.vz || 0),
        evt.drp || null,
        evt.gr || 0
      );
    }
  } else if (evt.kind === 'witem_remove') {
    if (evt.wid) removeWorldItemEntity(evt.wid);
  } else if (evt.kind === 'witem_update') {
    const wi = worldItems.get(evt.wid);
    if (wi && evt.qty > 0) wi.stack = evt.qty;
  } else if (evt.kind === 'witem_claim') {
    if (isSimulationAuthority() && senderId && evt.wid) {
      authorityProcessWorldPickup(senderId, evt.wid);
    }
  } else if (evt.kind === 'pickup_notice') {
    if (net && evt.targetId === net.selfId && evt.tid) {
      showPickupNotification(evt.tid, evt.qty || 1);
    }
  } else if (evt.kind === 'world_sync' && evt.seedNum === caveSeedNum) {
    if (Array.isArray(evt.d) && evt.d.length >= 4 && activeCave) {
      activeCave.applyVoxelDeltas(evt.d);
      recordVoxelDeltas(evt.d);
      highlightTerrainVersion++;
    }
    if (Array.isArray(evt.pickedNat)) {
      for (const tid of evt.pickedNat) {
        removeDroppedTorch(tid);
      }
    }
    if (Array.isArray(evt.torches)) {
      for (const t of evt.torches) {
        spawnDroppedTorch(t.tid, new THREE.Vector3(t.x, t.y, t.z), new THREE.Vector3(0, 0, 0), { asleep: true });
      }
    }
  }
}

function updateConnectionUI(peerCount, modeLabel) {
  const totalPlayers = Math.min(MAX_PLAYERS, 1 + peerCount);
  if (peerCount > 0) {
    hudStatusDot.className = 'dot connected';
    hudStatusText.textContent = `${totalPlayers}/${MAX_PLAYERS} Players (${modeLabel})`;
  } else {
    hudStatusDot.className = 'dot waiting';
    hudStatusText.textContent = `1/${MAX_PLAYERS} Players — Waiting... (${modeLabel})`;
  }
}

function renderCharacterSheetUI() {
  const def = characterSheet.getClassDef();
  const body = characterSheet.getBody();
  const stats = characterSheet.stats;
  const hp = localPlayer.getHealth();
  const maxHp = localPlayer.getMaxHealth();

  renderDarkFantasyPortrait(charPortraitCanvas, def.id);
  charPortraitCaption.textContent = def.name.toUpperCase();
  charClassName.textContent = def.name;
  charClassTagline.textContent = def.tagline;

  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const hue = pct >= 50 ? 32 + ((pct - 50) / 50) * 106 : 4 + (pct / 50) * 28;
  charHpFill.style.width = `${pct}%`;
  charHpFill.style.backgroundColor = `hsl(${Math.round(hue)}, 74%, 52%)`;
  charHpText.textContent = `${hp} / ${maxHp}`;

  const sizeLabel = body.scale < 0.75 ? 'Half' : body.scale > 1.05 ? 'Tall' : 'Standard';
  const resDef = def.resource || { label: 'Mana' };
  const coreRows = [
    ['Max Health', `${maxHp}`],
    [resDef.label, `${Math.round(localPlayer.getResource())} / ${localPlayer.getMaxResource()} (+${stats.resourceRegen}/s)`],
    ['Move Speed', `${stats.moveSpeed.toFixed(2)} m/s`],
    ['Jump Power', `${stats.jumpVelocity.toFixed(2)} m/s`],
    ['Air Control', `${stats.airAccel.toFixed(1)}`],
    ['Stature', `${sizeLabel} (${body.height.toFixed(2)}m)`],
  ];
  charCoreStats.innerHTML = coreRows
    .map(([lbl, val]) => `<div class="char-stat-item"><span class="char-stat-label">${lbl}</span><span class="char-stat-val">${val}</span></div>`)
    .join('');

  let abilityRows = [];
  if (def.id === 'dwarf') {
    abilityRows = [
      ['Pickaxe Reach', `${stats.mineReach.toFixed(1)} m`],
      ['Mine Cadence', `${stats.mineCooldown.toFixed(2)} s`],
    ];
  } else if (def.id === 'wizard') {
    abilityRows = [
      ['Spell Cooldown', `${stats.fireballCooldown.toFixed(2)} s`],
      ['Blast Radius', `${FIREBALL_BLAST_RADIUS.toFixed(2)} m`],
    ];
  } else if (def.id === 'paladin') {
    abilityRows = [
      ['Healing Touch', `+${Math.round(stats.healAmount)} HP`],
      ['Cast Range', `${stats.healRange.toFixed(1)} m`],
      ['Cast Cooldown', `${stats.healCooldown.toFixed(2)} s`],
    ];
  } else {
    abilityRows = [
      ['Grapple Range', `${Math.round(stats.grappleRange)} m`],
      ['Reel Speed', `${stats.grappleReelSpeed.toFixed(1)} m/s`],
      ['Pull Force', `${stats.grapplePull.toFixed(1)}`],
    ];
  }
  charAbilityStats.innerHTML = abilityRows
    .map(([lbl, val]) => `<div class="char-stat-item"><span class="char-stat-label">${lbl}</span><span class="char-stat-val">${val}</span></div>`)
    .join('');

  const loadoutNames = characterSheet.getLoadout().map((id) => ITEM_META[id]?.name || id);
  charGearList.innerHTML = loadoutNames
    .map((name, i) => `<div class="char-list-row"><span class="char-muted">Slot ${i + 1}</span><span>${name}</span></div>`)
    .join('');

  charSkillList.innerHTML = (def.skills || [])
    .map((sk) => `<div><strong>${sk.name}</strong><div class="char-muted">${sk.desc}</div></div>`)
    .join('');

  renderInventoryUI();
}

// --- Server-Authoritative Diablo II / PoE Inventory + 5x5 Chest UI & Page Flippers ---
const INV_CELL_PX = 44;
const CHEST_CELL_PX = 62;

function setInventoryTab(tabName) {
  activeInvTab = tabName === 'crafting' ? 'crafting' : 'inventory';
  const isInv = activeInvTab === 'inventory';
  tabInvInventory.classList.toggle('active', isInv);
  tabInvInventory.setAttribute('aria-selected', String(isInv));
  tabInvCrafting.classList.toggle('active', !isInv);
  tabInvCrafting.setAttribute('aria-selected', String(!isInv));
  invPageInventory.classList.toggle('hidden', !isInv);
  invPageCrafting.classList.toggle('hidden', isInv);
  if (!isInv) renderCraftingUI();
}

function renderCraftingUI() {
  const clsDef = characterSheet.getClassDef();
  const recipes = getUnlockedRecipes(clsDef.id);
  if (craftClassBadge) craftClassBadge.textContent = clsDef.shortName;

  craftRecipeListEl.innerHTML = '';
  if (recipes.length === 0) {
    craftDetailPanel.classList.add('hidden');
    craftEmptyHint.classList.remove('hidden');
    return;
  }
  craftEmptyHint.classList.add('hidden');

  if (!recipes.some((r) => r.id === selectedRecipeId)) {
    selectedRecipeId = recipes[0].id;
  }

  for (const r of recipes) {
    const outTpl = getItemTemplate(r.outputId);
    const canCraft = r.ingredients.every((ing) => invMirror.countItem(ing.id) >= ing.qty);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'craft-recipe-row';
    if (r.id === selectedRecipeId) row.classList.add('selected');

    const img = document.createElement('img');
    img.src = getItemIconDataUrl(r.outputId);
    img.alt = outTpl?.name || r.name;

    const info = document.createElement('div');
    info.className = 'craft-recipe-info';
    const title = document.createElement('span');
    title.className = 'craft-recipe-name';
    title.textContent = outTpl?.name || r.name;
    const status = document.createElement('span');
    status.className = `craft-recipe-status${canCraft ? ' ready' : ''}`;
    status.textContent = canCraft ? 'Ready to Craft' : 'Missing Materials';
    info.appendChild(title);
    info.appendChild(status);

    row.appendChild(img);
    row.appendChild(info);
    row.addEventListener('click', () => {
      selectedRecipeId = r.id;
      renderCraftingUI();
    });
    craftRecipeListEl.appendChild(row);
  }

  const sel = recipes.find((r) => r.id === selectedRecipeId);
  if (!sel) {
    craftDetailPanel.classList.add('hidden');
    return;
  }
  craftDetailPanel.classList.remove('hidden');

  const outTpl = getItemTemplate(sel.outputId);
  craftDetailIcon.src = getItemIconDataUrl(sel.outputId);
  craftDetailIcon.alt = outTpl?.name || sel.name;
  craftDetailName.textContent = outTpl?.name || sel.name;
  craftDetailTime.textContent = `Craft Time: ${sel.duration.toFixed(1)}s`;

  craftIngredientsList.innerHTML = '';
  let allMet = true;
  for (const ing of sel.ingredients) {
    const ingTpl = getItemTemplate(ing.id);
    const have = invMirror.countItem(ing.id);
    const ok = have >= ing.qty;
    if (!ok) allMet = false;

    const ingRow = document.createElement('div');
    ingRow.className = 'craft-ing-row';

    const left = document.createElement('div');
    left.className = 'craft-ing-left';
    const iImg = document.createElement('img');
    iImg.src = getItemIconDataUrl(ing.id);
    iImg.alt = ingTpl?.name || ing.id;
    const iName = document.createElement('span');
    iName.textContent = ingTpl?.name || ing.id;
    left.appendChild(iImg);
    left.appendChild(iName);

    const qty = document.createElement('span');
    qty.className = `craft-ing-qty ${ok ? 'ok' : 'missing'}`;
    qty.textContent = `${have} / ${ing.qty}`;

    ingRow.appendChild(left);
    ingRow.appendChild(qty);
    craftIngredientsList.appendChild(ingRow);
  }

  btnCraftConfirm.disabled = !allMet || Boolean(activeCraft);
}

function beginLocalCraftTimer(recipe) {
  if (!recipe) return;
  activeCraft = {
    recipe,
    elapsed: 0,
    duration: recipe.duration || 3.5,
  };
  // Close all open menus immediately, hide held item, lock movement & menus until complete!
  if (charSheetOpen) {
    toggleCharacterSheet(false);
  }
  localPlayer.setCraftingLocked(true);
  localPlayer.requestLock();

  const outTpl = getItemTemplate(recipe.outputId);
  craftProgressIcon.src = getItemIconDataUrl(recipe.outputId);
  craftProgressLabel.textContent = `Crafting ${outTpl?.name || recipe.name}...`;
  craftProgressTime.textContent = `${activeCraft.duration.toFixed(1)}s`;
  craftProgressFill.style.width = '0%';
  craftProgressWrap.classList.remove('hidden');
}

function requestCraftSelectedRecipe() {
  if (!inGame || localPlayer.isDead() || activeCraft || !selectedRecipeId) return;
  const recipe = getRecipeById(selectedRecipeId);
  if (!recipe) return;
  const clsId = characterSheet.getClassDef().id;
  const selfPid = net ? net.selfId : 'local';

  if (isSimulationAuthority()) {
    const res = invAuthority.consumeRecipe(selfPid, recipe.id, clsId);
    if (!res.ok) return;
    invMirror.applySnapshot(res.playerSnap);
    beginLocalCraftTimer(res.recipe);
  } else {
    net?.sendEvent({ kind: 'craft_start', recipeId: recipe.id, cls: clsId });
  }
}

function finishLocalCraftTimer() {
  if (!activeCraft) return;
  const recipe = activeCraft.recipe;
  activeCraft = null;
  craftProgressWrap.classList.add('hidden');
  localPlayer.setCraftingLocked(false);

  const selfPid = net ? net.selfId : 'local';
  if (isSimulationAuthority()) {
    const added = invAuthority.grantItem(selfPid, recipe.outputId, recipe.outputQty);
    invMirror.applySnapshot(invAuthority.serializePlayer(selfPid));
    if (added > 0) showPickupNotification(recipe.outputId, added);
  } else {
    net?.sendEvent({ kind: 'craft_finish', recipeId: recipe.id });
  }
}

function sendInventoryIntent(op, payload = {}) {
  if (!inGame) return;
  const intent = invMirror.makeIntent(op, payload);
  const selfPid = net ? net.selfId : 'local';
  if (isSimulationAuthority()) {
    const res = invAuthority.handleIntent(selfPid, intent);
    invMirror.applySnapshot(res.playerSnap);
    if (res.chestSnap) {
      invMirror.applyChestSnapshot(res.chestSnap);
      net?.sendEvent({ kind: 'chest_sync', snap: res.chestSnap });
    }
    if (res.dropped) {
      const { origin, dir } = localPlayer.getAimRay();
      const dropPos = origin.clone().addScaledVector(dir, 0.75);
      const dropVel = dir.clone().multiplyScalar(4.4).add(new THREE.Vector3(0, 1.8, 0));
      authoritySpawnWorldItem(res.dropped.templateId, res.dropped.stack, dropPos, dropVel, selfPid, 1.25);
    }
  } else {
    net?.sendEvent({ kind: 'inv_intent', intent });
  }
}

function buildItemTileEl(item, cellPx) {
  const tile = document.createElement('div');
  tile.className = 'inv-item-tile';
  tile.style.left = `${item.x * cellPx + 1}px`;
  tile.style.top = `${item.y * cellPx + 1}px`;
  tile.style.width = `${item.template.w * cellPx - 2}px`;
  tile.style.height = `${item.template.h * cellPx - 2}px`;
  tile.style.borderColor = item.template.color || '#d9a446';
  tile.title = `${item.template.name}${item.stack > 1 ? ` (${item.stack})` : ''}`;

  const img = document.createElement('img');
  img.className = 'inv-item-icon';
  img.src = getItemIconDataUrl(item.templateId);
  img.alt = item.template.name;
  tile.appendChild(img);

  if (item.stack > 1) {
    const cnt = document.createElement('span');
    cnt.className = 'inv-item-count';
    cnt.textContent = String(item.stack);
    tile.appendChild(cnt);
  }
  return tile;
}

function buildInventoryGridUI() {
  // 10x5 Player Backpack Grid (LMB + RMB Minecraft stacking/splitting!)
  invGridEl.innerHTML = '';
  for (let y = 0; y < INV_ROWS; y++) {
    for (let x = 0; x < INV_COLS; x++) {
      const cell = document.createElement('div');
      cell.className = 'inv-cell';
      cell.dataset.gx = String(x);
      cell.dataset.gy = String(y);
      cell.addEventListener('contextmenu', (e) => e.preventDefault());
      cell.addEventListener('mousedown', (e) => {
        if (e.button !== 0 && e.button !== 2) return;
        e.preventDefault();
        e.stopPropagation();
        sendInventoryIntent('CLICK_GRID', { x, y, btn: e.button });
      });
      invGridEl.appendChild(cell);
    }
  }

  // 5x5 Shared Wooden Chest Grid (LMB + RMB Minecraft stacking/splitting!)
  chestGridEl.innerHTML = '';
  for (let y = 0; y < CHEST_ROWS; y++) {
    for (let x = 0; x < CHEST_COLS; x++) {
      const cell = document.createElement('div');
      cell.className = 'chest-cell';
      cell.dataset.cx = String(x);
      cell.dataset.cy = String(y);
      cell.addEventListener('contextmenu', (e) => e.preventDefault());
      cell.addEventListener('mousedown', (e) => {
        if (!openChestId || (e.button !== 0 && e.button !== 2)) return;
        e.preventDefault();
        e.stopPropagation();
        sendInventoryIntent('CLICK_CHEST', { chestId: openChestId, x, y, btn: e.button });
      });
      chestGridEl.appendChild(cell);
    }
  }

  for (const btn of document.querySelectorAll('[data-equip-slot]')) {
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      sendInventoryIntent('CLICK_EQUIP', { slot: btn.dataset.equipSlot, btn: e.button });
    });
  }

  tabInvInventory.addEventListener('click', () => setInventoryTab('inventory'));
  tabInvCrafting.addEventListener('click', () => setInventoryTab('crafting'));
  btnCraftConfirm.addEventListener('click', () => requestCraftSelectedRecipe());

  // Interactable 3-Slot Hotbar inside Inventory panel (supports full Minecraft LMB/RMB click rules!)
  invHotbarSlotsEl.innerHTML = '';
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    const slotBtn = document.createElement('button');
    slotBtn.type = 'button';
    slotBtn.className = 'inv-hotbar-slot';
    slotBtn.dataset.hotbarSlot = String(i);
    slotBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    slotBtn.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      sendInventoryIntent('CLICK_HOTBAR', { slotIdx: i, btn: e.button });
    });
    invHotbarSlotsEl.appendChild(slotBtn);
  }

  window.addEventListener('mousemove', (e) => {
    if (!charSheetOpen || invCursorItemEl.classList.contains('hidden')) return;
    invCursorItemEl.style.left = `${e.clientX - 20}px`;
    invCursorItemEl.style.top = `${e.clientY - 20}px`;
  });
}

function renderInventoryUI() {
  if (invSyncBadge) {
    invSyncBadge.textContent = isSimulationAuthority() ? 'Server Auth' : 'Server Synced';
  }

  // Update all 10 Equipment Slots in the Diablo II / PoE paperdoll
  for (const slotKey of EQUIP_SLOT_KEYS) {
    const btn = document.querySelector(`[data-equip-slot="${slotKey}"]`);
    if (!btn) continue;
    const item = invMirror.getEquippedItem(slotKey);
    const itemSpan = btn.querySelector('.equip-slot-item');
    btn.classList.toggle('occupied', Boolean(item));
    if (itemSpan) {
      itemSpan.innerHTML = '';
      if (item) {
        const img = document.createElement('img');
        img.src = getItemIconDataUrl(item.templateId);
        img.alt = item.template.name;
        itemSpan.appendChild(img);
      }
    }
  }

  // Render spatial grid items (with identical 2D pixel sprites + Minecraft stack counts!)
  invGridItemsEl.innerHTML = '';
  for (const item of invMirror.getGridItems()) {
    invGridItemsEl.appendChild(buildItemTileEl(item, INV_CELL_PX));
  }

  // Render active 5x5 Chest items when a chest is open
  chestGridItemsEl.innerHTML = '';
  if (openChestId) {
    for (const item of invMirror.getChestItems(openChestId)) {
      chestGridItemsEl.appendChild(buildItemTileEl(item, CHEST_CELL_PX));
    }
  }

  // Render interactable 3-Slot Hotbar inside the Inventory panel
  const hbSlots = invMirror.getHotbarItems();
  const selIdx = localPlayer.getSelectedSlotIndex();
  for (const slotBtn of invHotbarSlotsEl.querySelectorAll('[data-hotbar-slot]')) {
    const idx = Number(slotBtn.dataset.hotbarSlot);
    const item = hbSlots[idx];
    slotBtn.classList.toggle('active-selected', selIdx === idx);
    slotBtn.innerHTML = `<span class="inv-hotbar-key">${idx + 1}</span>`;
    slotBtn.title = item ? `${item.template.name}${item.stack > 1 ? ` (${item.stack})` : ''}` : `Hotbar Slot ${idx + 1}`;
    if (item) {
      const img = document.createElement('img');
      img.src = getItemIconDataUrl(item.templateId);
      img.alt = item.template.name;
      slotBtn.appendChild(img);
      if (item.stack > 1) {
        const cnt = document.createElement('span');
        cnt.className = 'inv-item-count';
        cnt.textContent = String(item.stack);
        slotBtn.appendChild(cnt);
      }
    }
  }

  if (activeInvTab === 'crafting') {
    renderCraftingUI();
  }

  // Floating server-held cursor item sprite + stack count
  const cursorItem = invMirror.getCursorItem();
  if (cursorItem && charSheetOpen) {
    invCursorItemEl.innerHTML = '';
    const img = document.createElement('img');
    img.className = 'inv-item-icon';
    img.src = getItemIconDataUrl(cursorItem.templateId);
    img.alt = cursorItem.template.name;
    invCursorItemEl.appendChild(img);
    if (cursorItem.stack > 1) {
      const cnt = document.createElement('span');
      cnt.className = 'inv-item-count';
      cnt.textContent = String(cursorItem.stack);
      invCursorItemEl.appendChild(cnt);
    }
    invCursorItemEl.classList.remove('hidden');
  } else {
    invCursorItemEl.classList.add('hidden');
  }
}

invMirror.onChange(() => {
  // Automatically apply authoritative equipped gear stats & 3-slot hotbar into player controller!
  characterSheet.syncEquipmentMap(invMirror.getEquippedTemplateMap());
  localPlayer.setHotbarSlots(invMirror.getHotbarItems());
  renderBottomHotbarUI();
  if (charSheetOpen) renderInventoryUI();
});

buildInventoryGridUI();

function openChestUI(chestId) {
  if (!inGame || localPlayer.isDead() || activeCraft || !chestId) return;
  openChestId = chestId;
  openFurnaceId = null;
  charSheetOpen = true;
  suppressPauseOverlay = false;
  menuOpenedAt = performance.now();
  // Always open player's Inventory tab right beside the 5x5 Chest for fast transfers!
  setInventoryTab('inventory');
  sound.playChestOpen();

  if (isSimulationAuthority()) {
    invMirror.applyChestSnapshot(invAuthority.serializeChest(chestId));
  } else {
    net?.sendEvent({ kind: 'chest_req', cid: chestId });
  }

  renderInventoryUI();
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
  updateOverlays();
}

function openFurnaceUI(fid) {
  if (!inGame || localPlayer.isDead() || activeCraft || !fid) return;
  openFurnaceId = fid;
  openChestId = null;
  charSheetOpen = true;
  suppressPauseOverlay = false;
  menuOpenedAt = performance.now();
  setInventoryTab('inventory');
  renderInventoryUI();
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
  updateOverlays();
}

function pickUpActiveFurnace() {
  if (!openFurnaceId || !worldFurnaces.has(openFurnaceId)) return;
  const fid = openFurnaceId;
  openFurnaceId = null;
  removeWorldFurnace(fid);
  net?.sendEvent({ kind: 'furnace_pickup', fid });

  // Close menu cleanly & hold the Furnace in front of the player!
  toggleCharacterSheet(false);
  localPlayer.setCarryingFurnace(true);
  localPlayer.requestLock();
}

function toggleCharacterSheet(forceState = null, { viaEscape = false } = {}) {
  if (!inGame || localPlayer.isDead()) return;
  const next = forceState !== null ? Boolean(forceState) : !charSheetOpen;
  if (next && activeCraft) return; // Cannot open any menus while crafting!
  if (next === charSheetOpen) return;

  if (!next && openChestId) {
    // Closing an open chest plays the exact reversed creaky wooden closing sound!
    sound.playChestClose();
    openChestId = null;
  }
  if (!next && openFurnaceId) {
    openFurnaceId = null;
  }

  charSheetOpen = next;
  if (charSheetOpen) {
    openChestId = null;
    openFurnaceId = null;
    suppressPauseOverlay = false;
    renderCharacterSheetUI();
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
    updateOverlays();
  } else {
    invCursorItemEl.classList.add('hidden');
    // Closing any in-game menu NEVER opens the Escape pause menu!
    suppressPauseOverlay = true;
    if (viaEscape) {
      escapeClosedMenuAt = performance.now();
      pendingRelockAfterEsc = true;
      updateOverlays();
    } else {
      updateOverlays();
      localPlayer.requestLock();
    }
  }
}

characterSheet.onChange(() => {
  refreshSelfUnitFramePortrait();
  if (charSheetOpen) renderCharacterSheetUI();
});

function updateOverlays() {
  if (!inGame) {
    charSheetOpen = false;
    charSheetOverlay.classList.add('hidden');
    if (pendingRoomChoice) {
      lobbyOverlay.classList.add('hidden');
      classOverlay.classList.remove('hidden');
    } else {
      lobbyOverlay.classList.remove('hidden');
      classOverlay.classList.add('hidden');
    }
    pauseOverlay.classList.add('hidden');
    deathOverlay.classList.add('hidden');
    hud.classList.add('hidden');
    hotbar.classList.add('hidden');
    selfUnitFrame.classList.add('hidden');
    targetUnitFrame.classList.add('hidden');
    crosshair.classList.add('hidden');
    pickupPrompt.classList.add('hidden');
    return;
  }

  lobbyOverlay.classList.add('hidden');
  classOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  hotbar.classList.remove('hidden');
  selfUnitFrame.classList.remove('hidden');

  if (localPlayer.isDead()) {
    charSheetOpen = false;
    charSheetOverlay.classList.add('hidden');
    targetUnitFrame.classList.add('hidden');
    deathOverlay.classList.remove('hidden');
    pauseOverlay.classList.add('hidden');
    crosshair.classList.add('hidden');
    pickupPrompt.classList.add('hidden');
    return;
  }

  deathOverlay.classList.add('hidden');
  if (charSheetOpen) {
    charSheetOverlay.classList.remove('hidden');
    // Show Chest [E], Furnace [E], or Dark Fantasy Character Sheet [F] on left beside Inventory!
    charSheetFrame.classList.toggle('hidden', Boolean(openChestId || openFurnaceId));
    chestFrame.classList.toggle('hidden', !openChestId);
    furnaceFrame.classList.toggle('hidden', !openFurnaceId);
    pauseOverlay.classList.add('hidden');
    crosshair.classList.add('hidden');
    pickupPrompt.classList.add('hidden');
    return;
  }

  charSheetOverlay.classList.add('hidden');
  if (localPlayer.isLocked() || suppressPauseOverlay) {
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
  clearRemotePlayers();

  inGame = true;
  isHost = hostRole;
  roomJoinedAt = performance.now();
  activeRoomCode = cleanCode;
  hudRoomCode.textContent = cleanCode;
  hudClassText.textContent = `Class: ${characterSheet.getClassDef().name}`;

  const url = new URL(window.location.href);
  url.searchParams.set('room', cleanCode);
  window.history.replaceState({}, '', url.toString());

  net = createRoomConnection(cleanCode, {
    onConnectionChange(peerCount, modeLabel) {
      updateConnectionUI(peerCount, modeLabel);
      if (peerCount > 0) {
        net?.sendHello(caveSeedNum, isHost);
        net?.sendState(localPlayer.getNetworkState());
        if (!isSimulationAuthority()) {
          net?.sendEvent({ kind: 'inv_init', cls: characterSheet.getClassDef().id });
        }
        pushAuthoritativeEnemies();
      }
    },
    onPeerJoinedRaw() {
      net?.sendHello(caveSeedNum, isHost);
      net?.sendState(localPlayer.getNetworkState());
      pushAuthoritativeEnemies();
    },
    onPeerLeave(peerId) {
      removeRemotePlayer(peerId);
    },
    onRoomFull() {
      const fullCode = activeRoomCode;
      leaveRoom(`Room ${fullCode} is full (${MAX_PLAYERS}/${MAX_PLAYERS} players). Create a new cave or try another code.`);
    },
    onPeerHello(peerId, msg) {
      if (peerId && typeof msg.host === 'boolean') {
        peerHostFlags.set(peerId, msg.host);
      }
      if (typeof msg.seedNum === 'number' && msg.seedNum > caveSeedNum) {
        buildCave(msg.seedNum);
      } else if (typeof msg.seedNum === 'number' && msg.seedNum < caveSeedNum) {
        net?.sendSeed(caveSeedNum);
      }
      net?.sendState(localPlayer.getNetworkState());
      // Only send full world_sync ONCE when a new peer first appears (not every 2.5s heartbeat!)
      if (peerId && !syncedPeers.has(peerId)) {
        syncedPeers.add(peerId);
        sendWorldSnapshot();
        pushAuthoritativeEnemies();
        if (isSimulationAuthority()) {
          net?.sendEvent({
            kind: 'inv_sync',
            targetId: peerId,
            snap: invAuthority.serializePlayer(peerId),
          });
          // Also sync existing ground world items & non-empty chests to late-joining peers
          for (const wi of worldItems.values()) {
            net?.sendEvent({
              kind: 'witem_spawn',
              wid: wi.wid,
              tid: wi.templateId,
              qty: wi.stack,
              x: round3(wi.pos.x), y: round3(wi.pos.y), z: round3(wi.pos.z),
              vx: 0, vy: 0, vz: 0,
              drp: '',
              gr: 0,
            });
          }
          for (const cs of invAuthority.serializeAllChests()) {
            net?.sendEvent({ kind: 'chest_sync', snap: cs });
          }
          for (const wf of worldFurnaces.values()) {
            if (!wf.flying) {
              net?.sendEvent({
                kind: 'furnace_spawn',
                fid: wf.fid,
                x: round3(wf.pos.x), y: round3(wf.pos.y), z: round3(wf.pos.z),
              });
            }
          }
        } else {
          net?.sendEvent({ kind: 'inv_init', cls: characterSheet.getClassDef().id });
        }
      }
    },
    onSeedSync(seedNum) {
      if (typeof seedNum === 'number' && seedNum !== caveSeedNum) {
        buildCave(seedNum);
      }
    },
    onRemoteState(peerId, state) {
      const rp = getOrCreateRemotePlayer(peerId);
      rp.applyNetworkState(state);
    },
    onEnemySync(senderId, payload) {
      if (!inGame || !payload || payload.seedNum !== caveSeedNum) return;
      if (payload.host) {
        peerHostFlags.set(senderId, true);
      }
      // Strictly mirror authoritative Host's enemy state; never overwrite if WE are the elected Host
      if (!isSimulationAuthority()) {
        enemyManager.applySyncSnapshot(payload.e, payload.seq || 0, senderId);
      }
    },
    onGameEvent: handleGameEvent,
  });

  buildCave(1);
  updateConnectionUI(0, 'Connecting relay...');

  setTimeout(() => net?.sendHello(caveSeedNum, isHost), 150);

  updateOverlays();
  localPlayer.requestLock();
}

/**
 * Cleanly leaves the room and deletes/disposes all cave state & relay subscriptions.
 * When all players abandon a cave, zero server/relay state remains.
 */
function leaveRoom(noticeText = null) {
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
  net?.destroy();
  net = null;
  disposeActiveCave();
  localGrappleVis.setEndpoints(localPlayer.position, localPlayer.position, false);

  inGame = false;
  activeRoomCode = null;
  pendingRoomChoice = null;

  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());

  if (noticeText) {
    lobbyNote.textContent = noticeText;
  } else {
    lobbyNote.textContent = `Up to ${MAX_PLAYERS} players per cave. Abandoned caves are cleaned up automatically.`;
  }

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

// --- Class Selection Modal Setup ---
function buildClassSelectionCards() {
  classGrid.innerHTML = '';
  for (const cid of CLASS_ORDER) {
    const def = CLASS_DEFS[cid];
    const secondItem = ITEM_META[def.loadout[1]]?.name || '';
    const sizeLabel = def.body.scale < 0.75 ? 'Half Size' : def.body.scale > 1.05 ? 'Tall' : 'Base Size';

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'class-card';
    card.dataset.classId = cid;
    card.innerHTML = `
      <div class="class-portrait-wrap">
        <canvas class="class-portrait"></canvas>
      </div>
      <div class="class-name">${def.name}</div>
      <div class="class-loadout">Torch • ${secondItem}</div>
      <div class="class-meta">${sizeLabel} &nbsp;|&nbsp; ${def.baseStats.maxHealth} HP</div>
      <div class="class-desc">${def.tagline}</div>
    `;

    const portraitCanvas = card.querySelector('.class-portrait');
    const itemCode = ITEM_META[def.loadout[1]]?.netCode || 't';
    renderClassPortrait(portraitCanvas, cid, itemCode);
    // Visually scale portrait height inside the frame to reflect Dwarf vs Base vs Paladin height!
    const displayH = Math.round(64 * def.body.scale);
    const displayW = Math.round((displayH * 32) / 48);
    portraitCanvas.style.height = `${Math.min(84, Math.max(36, displayH))}px`;
    portraitCanvas.style.width = `${Math.min(62, Math.max(24, displayW))}px`;

    card.addEventListener('click', () => {
      selectClassCard(cid);
    });
    card.addEventListener('dblclick', () => {
      selectClassCard(cid);
      confirmClassAndEnter();
    });
    classGrid.appendChild(card);
  }
  selectClassCard(selectedClassId);
}

function selectClassCard(cid) {
  selectedClassId = cid;
  for (const el of classGrid.querySelectorAll('.class-card')) {
    el.classList.toggle('selected', el.dataset.classId === cid);
  }
  const def = CLASS_DEFS[cid];
  btnClassConfirm.textContent = `Enter Cave as ${def.shortName}`;
}

function openClassPicker(code, hostRole) {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (!clean) return;
  pendingRoomChoice = { code: clean, hostRole };
  classRoomSubtitle.textContent = hostRole
    ? `Creating Room ${clean} — Choose your class before descending`
    : `Joining Room ${clean} — Choose your class before descending`;
  selectClassCard(selectedClassId);
  updateOverlays();
}

function confirmClassAndEnter() {
  if (!pendingRoomChoice) return;
  const { code, hostRole } = pendingRoomChoice;
  pendingRoomChoice = null;
  characterSheet.setClass(selectedClassId);
  localPlayer.applyClassChange();
  enterRoom(code, hostRole);
}

buildClassSelectionCards();

// --- UI Events ---
btnHost.addEventListener('click', () => {
  openClassPicker(generateRoomCode(), true);
});

joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = roomInput.value.trim();
  if (!code) {
    roomInput.focus();
    return;
  }
  openClassPicker(code, false);
});

btnClassBack.addEventListener('click', () => {
  pendingRoomChoice = null;
  updateOverlays();
});

btnClassConfirm.addEventListener('click', () => {
  confirmClassAndEnter();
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

btnRespawn.addEventListener('click', () => {
  respawnPlayer();
});

btnDeathLeave.addEventListener('click', () => {
  leaveRoom();
});

pauseOverlay.addEventListener('click', (e) => {
  if (e.target === pauseOverlay) {
    localPlayer.requestLock();
  }
});

for (const slider of [pausePixelSlider, lobbyPixelSlider]) {
  if (!slider) continue;
  slider.addEventListener('input', (e) => {
    applyPixelation(e.target.value);
  });
  slider.addEventListener('click', (e) => e.stopPropagation());
}

btnCloseCharSheet.addEventListener('click', () => {
  toggleCharacterSheet(false);
});

btnCloseChest.addEventListener('click', () => {
  toggleCharacterSheet(false);
});

btnCloseFurnace.addEventListener('click', () => {
  toggleCharacterSheet(false);
});

btnPickupFurnace.addEventListener('click', () => {
  pickUpActiveFurnace();
});

charSheetOverlay.addEventListener('contextmenu', (e) => {
  if (charSheetOpen) e.preventDefault();
});

charSheetOverlay.addEventListener('mousedown', (e) => {
  if (e.target !== charSheetOverlay) return;
  if (e.button !== 0 && e.button !== 2) return;
  // Explicitly clicking OUTSIDE the inventory/chest/furnace windows while holding an item drops it into the 3D world!
  if (invMirror.getCursorItem()) {
    e.preventDefault();
    sendInventoryIntent('DROP_CURSOR', { btn: e.button });
  } else if (e.button === 0) {
    toggleCharacterSheet(false);
  }
});

window.addEventListener('keydown', (e) => {
  if (!inGame) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'KeyF' && !e.repeat) {
    e.preventDefault();
    if (!activeCraft) toggleCharacterSheet();
  } else if (e.code === 'KeyE' && !e.repeat && (openChestId || openFurnaceId) && (performance.now() - menuOpenedAt > 120)) {
    e.preventDefault();
    toggleCharacterSheet(false);
  } else if (e.code === 'Escape' && !e.repeat) {
    if (charSheetOpen) {
      // Pressing ESC inside any open menu ONLY closes that menu (never opens Escape pause menu!)
      e.preventDefault();
      toggleCharacterSheet(false, { viaEscape: true });
    } else if (!localPlayer.isDead()) {
      // Pressing ESC with NO other menus open opens the Escape pause menu!
      pendingRelockAfterEsc = false;
      if (suppressPauseOverlay) {
        e.preventDefault();
        suppressPauseOverlay = false;
        updateOverlays();
      } else {
        suppressPauseOverlay = false;
      }
    }
  } else if (e.code === 'BracketLeft') {
    applyPixelation(pixelationLevel - 1);
  } else if (e.code === 'BracketRight') {
    applyPixelation(pixelationLevel + 1);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Escape' && pendingRelockAfterEsc) {
    pendingRelockAfterEsc = false;
    if (inGame && !charSheetOpen && !localPlayer.isDead()) {
      localPlayer.requestLock();
    }
  }
});

canvas.addEventListener('click', () => {
  if (inGame && !localPlayer.isLocked()) {
    suppressPauseOverlay = false;
    localPlayer.requestLock();
  }
});

document.addEventListener('pointerlockchange', () => {
  if (localPlayer.isLocked()) {
    const elapsedSinceEsc = performance.now() - escapeClosedMenuAt;
    if (elapsedSinceEsc > 280) {
      suppressPauseOverlay = false;
    } else {
      setTimeout(() => {
        if (localPlayer.isLocked()) {
          suppressPauseOverlay = false;
        }
      }, 300);
    }
  }
  updateOverlays();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  applyPixelation(pixelationLevel);
});

// Clean up cave memory & relay subscriptions if the browser tab is closed
window.addEventListener('pagehide', () => {
  net?.destroy();
  net = null;
  disposeActiveCave();
});

// --- Invite Link Auto-Join (asks player to pick a class before entering!) ---
const initialParams = new URLSearchParams(window.location.search);
const urlRoom = initialParams.get('room');
if (urlRoom) {
  const clean = urlRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (clean) {
    roomInput.value = clean;
    lobbyNote.textContent = `Invite detected for room ${clean}. Choose your class to join!`;
    openClassPicker(clean, false);
  }
}

// --- Main Loop ---
const clock = new THREE.Clock();
let netAccumulator = 0;
let helloAccumulator = 0;
let enemySyncAccumulator = 0;
const P2P_SEND_INTERVAL = 1 / 20;
const RELAY_SEND_INTERVAL = 1 / 15;
const ENEMY_P2P_INTERVAL = 1 / 15;
const ENEMY_RELAY_INTERVAL = 1 / 10;

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.08);
  const elapsed = clock.elapsedTime;

  if (inGame && activeCave) {
    // Progressively mesh distant chunks & guarantee chunks right around player are always built
    activeCave.buildNextChunks(18);
    activeCave.ensureChunksNear(localPlayer.position, 2);

    localPlayer.update(dt, elapsed, activeCave);
    for (const rp of remotePlayers.values()) {
      rp.update(dt, elapsed, camera.position);
    }

    for (const t of droppedTorches.values()) {
      if (t.asleep) {
        if (activeCave.sampleDensity(t.pos.x, t.pos.y - 0.34, t.pos.z) <= 0) {
          t.asleep = false;
        }
      } else {
        const { grounded, shouldSleep } = activeCave.stepTorchProjectile(t.pos, t.vel, dt);
        t.torch.group.position.copy(t.pos);
        if (!grounded) {
          // Rotate sprite around in 2D screen-plane while flying, keeping flat orientation toward camera!
          t.spinAngle += dt * 7.8;
        } else {
          // Settle upright cleanly on the floor
          const wrapped = ((t.spinAngle + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
          t.spinAngle = wrapped * Math.exp(-14 * dt);
        }
        if (shouldSleep) {
          t.asleep = true;
          t.spinAngle = 0;
        }
        t.torch.setSpinAngle(t.spinAngle);
      }

      t.torch.update(elapsed);

      _tmpLightPos.set(t.pos.x, t.pos.y + 0.42, t.pos.z);
      activeCave.pushPointOutOfTerrain(_tmpLightPos, 0.30);
      t.worldLight.position.copy(_tmpLightPos);
    }

    for (const f of Array.from(activeFireballs.values())) {
      f.age += dt;
      if (!f.awaitingOwnerBlast) {
        const impacted = activeCave.stepFireballProjectile(f.pos, f.vel, dt, FIREBALL_GRAVITY, 0.22);
        f.fb.group.position.copy(f.pos);
        f.fb.update(elapsed);

        _tmpLightPos.copy(f.pos);
        activeCave.pushPointOutOfTerrain(_tmpLightPos, 0.26);
        f.worldLight.position.copy(_tmpLightPos);

        if (impacted || f.age >= FIREBALL_MAX_LIFE) {
          if (f.ownerSelf) {
            // Caster authoritatively detonates and broadcasts exact modified voxel deltas!
            const bx = round3(f.pos.x);
            const by = round3(f.pos.y);
            const bz = round3(f.pos.z);
            const deltas = triggerLocalExplosion(f.id, bx, by, bz, FIREBALL_BLAST_RADIUS);
            net?.sendEvent({
              kind: 'fb_explode',
              fid: f.id,
              x: bx,
              y: by,
              z: bz,
              r: FIREBALL_BLAST_RADIUS,
              d: deltas || [],
            });
          } else {
            // Remote client hides the projectile visually and waits for caster's authoritative fb_explode
            // so BOTH players ALWAYS carve the 100% exact same voxels!
            f.awaitingOwnerBlast = true;
            f.fb.group.visible = false;
            f.worldLight.visible = false;
          }
        }
      } else if (f.age >= FIREBALL_MAX_LIFE + 2.0) {
        removeFireball(f.id);
      }
    }

    for (let i = activeEffects.length - 1; i >= 0; i--) {
      if (!activeEffects[i].update(dt)) {
        activeEffects.splice(i, 1);
      }
    }

    const activeItem = localPlayer.getActiveItem();
    let aimedAlly = null;
    if (localPlayer.isLocked() && activeItem === 'pickaxe') {
      const { origin, dir } = localPlayer.getAimRay();
      const target = activeCave.raycastMineCone(origin, dir, characterSheet.stats.mineReach);
      crosshair.classList.toggle('can-mine', Boolean(target));
      crosshair.classList.remove('can-heal', 'can-grapple');
      updateMineHighlight(target);
    } else if (localPlayer.isLocked() && activeItem === 'heal') {
      const { origin, dir } = localPlayer.getAimRay();
      aimedAlly = raycastAllyPlayer(origin, dir, characterSheet.stats.healRange);
      crosshair.classList.toggle('can-heal', Boolean(aimedAlly));
      crosshair.classList.remove('can-mine', 'can-grapple');
      clearMineHighlight();
    } else if (localPlayer.isLocked() && activeItem === 'grapple') {
      const { origin, dir } = localPlayer.getAimRay();
      const gHit = activeCave.raycastTerrainHit(origin, dir, characterSheet.stats.grappleRange);
      crosshair.classList.toggle('can-grapple', Boolean(gHit));
      crosshair.classList.remove('can-mine', 'can-heal');
      clearMineHighlight();
    } else {
      crosshair.classList.remove('can-mine', 'can-heal', 'can-grapple');
      clearMineHighlight();
    }

    // Update local Royal Hunter's 2D Grapple Hook sprite & 3D taut rope
    const gState = localPlayer.getGrappleState();
    if (gState.active) {
      const handAnchor = camera.position.clone()
        .add(new THREE.Vector3(0.24, -0.22, -0.32).applyQuaternion(camera.quaternion));
      localGrappleVis.setEndpoints(handAnchor, gState.hookPos, true);
    } else {
      localGrappleVis.setEndpoints(localPlayer.position, localPlayer.position, false);
    }

    // Step active Crafting progress timer (locks movement & menus until complete!)
    if (activeCraft) {
      activeCraft.elapsed += dt;
      const pct = Math.min(100, (activeCraft.elapsed / activeCraft.duration) * 100);
      craftProgressFill.style.width = `${pct.toFixed(1)}%`;
      craftProgressTime.textContent = `${Math.max(0, activeCraft.duration - activeCraft.elapsed).toFixed(1)}s`;
      if (activeCraft.elapsed >= activeCraft.duration) {
        finishLocalCraftTimer();
      }
    }

    // Resolve in-range interactable object (Furnace > Chest > Torch) and apply crisp white outline!
    const canInteractNow = localPlayer.isLocked() && !activeCraft && !localPlayer.isCarryingFurnace();
    const aimedFurnace = canInteractNow ? findInteractableFurnace() : null;
    const aimedChest = (canInteractNow && !aimedFurnace) ? findInteractableChest() : null;
    const aimedTorch = (canInteractNow && !aimedFurnace && !aimedChest) ? findNearestDroppedTorch() : null;

    for (const wf of worldFurnaces.values()) {
      wf.visual.setOutlined(Boolean(aimedFurnace && aimedFurnace.fid === wf.fid));
    }
    for (const ch of worldChests) {
      ch.visual.setOutlined(Boolean(aimedChest && aimedChest.id === ch.id));
    }
    for (const t of droppedTorches.values()) {
      t.torch.setOutlined(Boolean(aimedTorch && aimedTorch.id === t.id));
    }

    if (aimedFurnace) {
      pickupPrompt.textContent = '[E] Open Furnace';
      pickupPrompt.classList.remove('hidden');
    } else if (aimedChest) {
      pickupPrompt.textContent = '[E] Open Chest';
      pickupPrompt.classList.remove('hidden');
    } else if (aimedTorch) {
      pickupPrompt.textContent = '[E] Pick up Torch';
      pickupPrompt.classList.remove('hidden');
    } else if (localPlayer.isLocked() && localPlayer.isCarryingFurnace()) {
      pickupPrompt.textContent = 'Click or Press 1-3 to Toss & Place Furnace';
      pickupPrompt.classList.remove('hidden');
    } else if (localPlayer.isLocked() && aimedAlly) {
      pickupPrompt.textContent = '[LMB] Heal Ally';
      pickupPrompt.classList.remove('hidden');
    } else {
      pickupPrompt.classList.add('hidden');
    }

    // Keep RMB-targeted entity outline & mirrored bottom-right Target Unit Frame synced live!
    syncTargetVisualsAndUI();

    // Gather active 3D dynamic lights to shade non-emissive 2D sprites (Chests, Partners, Pickaxe HUD)
    const activeLights = [];
    const localLight = localPlayer.getActiveLightInfo();
    if (localLight) activeLights.push(localLight);
    for (const rp of remotePlayers.values()) {
      const rl = rp.getActiveLightInfo();
      if (rl) activeLights.push(rl);
    }
    for (const t of droppedTorches.values()) {
      activeLights.push({
        x: t.worldLight.position.x,
        y: t.worldLight.position.y,
        z: t.worldLight.position.z,
        intensity: t.worldLight.intensity,
        distance: 46,
        decay: 1.05,
        r: 1.0,
        g: 0.62,
        b: 0.30,
      });
    }
    for (const f of activeFireballs.values()) {
      if (f.worldLight.visible) {
        activeLights.push({
          x: f.worldLight.position.x,
          y: f.worldLight.position.y,
          z: f.worldLight.position.z,
          intensity: f.worldLight.intensity,
          distance: 14,
          decay: 1.7,
          r: 1.0,
          g: 0.45,
          b: 0.15,
        });
      }
    }
    const spawnerLight = enemyManager.getSpawnerLightInfo();
    if (spawnerLight) activeLights.push(spawnerLight);

    // Every placed/tossed Furnace emits warm Fireball-equivalent light!
    for (const wf of worldFurnaces.values()) {
      activeLights.push({
        x: wf.pos.x,
        y: wf.pos.y + 0.65,
        z: wf.pos.z,
        intensity: wf.visual.light.intensity,
        distance: 14,
        decay: 1.7,
        r: 1.0,
        g: 0.44,
        b: 0.16,
      });
    }

    // Gather all active players (local + remote partners) so slimes pursue the nearest alive explorer
    const allPlayers = [{
      x: localPlayer.position.x,
      y: localPlayer.position.y,
      z: localPlayer.position.z,
      dead: localPlayer.isDead(),
    }];
    for (const rp of remotePlayers.values()) {
      const info = rp.getTargetInfo();
      if (info) allPlayers.push(info);
    }

    const auth = isSimulationAuthority();
    enemyManager.update(dt, elapsed, {
      cave: activeCave,
      players: allPlayers,
      isAuthority: auth,
      lightSources: activeLights,
      cameraPos: camera.position,
    });

    // Resolve local player 3D collision against every active slime's 3D body shape (scaled to player class!)
    if (!localPlayer.isDead()) {
      const body = characterSheet.getBody();
      enemyManager.resolvePlayerVsEnemies(localPlayer.position, localPlayer.velocity, body.radius, body.height);
    }

    // Authoritative Host broadcasts compact slime state on dedicated enemy channel (15Hz P2P / 10Hz Relay)
    const enemyInterval = net?.isP2PActive() ? ENEMY_P2P_INTERVAL : ENEMY_RELAY_INTERVAL;
    enemySyncAccumulator += dt;
    if (auth && net && net.getPeerCount() > 0 && enemySyncAccumulator >= enemyInterval) {
      enemySyncAccumulator = 0;
      pushAuthoritativeEnemies();
    }

    for (const ch of worldChests) {
      ch.visual.updateLighting(activeLights);
    }

    // Step tossed & placed Isometric World Furnaces (places itself on the voxel it lands on like a Torch!)
    for (const wf of worldFurnaces.values()) {
      if (wf.flying) {
        const { grounded, shouldSleep } = activeCave.stepTorchProjectile(wf.pos, wf.vel, dt);
        wf.visual.group.position.copy(wf.pos);
        if (grounded || shouldSleep) {
          settleWorldFurnace(wf);
          sound.playMaterialInteraction(MAT_STONE, false, Math.hypot(
            localPlayer.position.x - wf.pos.x,
            localPlayer.position.y - wf.pos.y,
            localPlayer.position.z - wf.pos.z
          ));
        }
      }
      wf.visual.update(elapsed, activeLights);
    }

    // Step 2D World Item Entities (Mined Raw Iron & Dropped Items) + Walk-Over Pickup!
    const selfPid = net ? net.selfId : 'local';
    const nowMs = performance.now();
    for (const wi of Array.from(worldItems.values())) {
      if (wi.dropGrace > 0) wi.dropGrace = Math.max(0, wi.dropGrace - dt);

      if (wi.asleep) {
        if (activeCave.sampleDensity(wi.pos.x, wi.pos.y - 0.30, wi.pos.z) <= 0) {
          wi.asleep = false;
        }
      } else {
        const { shouldSleep } = activeCave.stepTorchProjectile(wi.pos, wi.vel, dt);
        wi.visual.group.position.copy(wi.pos);
        if (shouldSleep) wi.asleep = true;
      }

      wi.visual.updateVisual(elapsed, activeLights);

      // Walk-over automatic pickup (respects dropper's short throw grace period)
      if (!localPlayer.isDead() && !(wi.dropperId === selfPid && wi.dropGrace > 0)) {
        const dx = localPlayer.position.x - wi.pos.x;
        const dy = (localPlayer.position.y + characterSheet.getBody().height * 0.45) - (wi.pos.y + 0.25);
        const dz = localPlayer.position.z - wi.pos.z;
        if (dx * dx + dz * dz < 1.35 * 1.35 && Math.abs(dy) < 1.35) {
          if (auth) {
            authorityProcessWorldPickup(selfPid, wi.wid);
          } else {
            const lastClaim = pendingPickupClaims.get(wi.wid) || 0;
            if (nowMs - lastClaim > 350) {
              pendingPickupClaims.set(wi.wid, nowMs);
              net?.sendEvent({ kind: 'witem_claim', wid: wi.wid });
            }
          }
        }
      }
    }

    for (const rp of remotePlayers.values()) {
      rp.updateLighting(activeLights);
    }
    localGrappleVis.updateLighting(activeLights);

    // Update client-side 2D Aseprite GIF first-person viewmodel overlay
    const vmState = localPlayer.getViewmodelState();
    let handBrightness = 0.42;
    for (const L of activeLights) {
      const d = Math.hypot(camera.position.x - L.x, camera.position.y - L.y, camera.position.z - L.z);
      if (d < L.distance) {
        handBrightness += (L.intensity * 0.12) * Math.max(0, 1 - d / L.distance) / (1 + d * 0.25);
      }
    }
    viewmodelOverlay.update(dt, {
      ...vmState,
      lightBrightness: handBrightness,
    });

    const sendInterval = net?.isP2PActive() ? P2P_SEND_INTERVAL : RELAY_SEND_INTERVAL;
    netAccumulator += dt;
    if (net && netAccumulator >= sendInterval) {
      netAccumulator = 0;
      net.sendState(localPlayer.getNetworkState());
    }

    helloAccumulator += dt;
    if (net && helloAccumulator >= 2.5) {
      helloAccumulator = 0;
      net.sendHello(caveSeedNum, isHost);
    }
  } else {
    localPlayer.updateTorch(elapsed);
    viewmodelOverlay.update(dt, { activeItem: 'none', visible: false });
  }

  renderer.render(scene, camera);
}

animate();
