import * as THREE from 'three';
import { createTerrainMaterials } from './textures.js';

/**
 * Deterministic string -> 32-bit unsigned integer hash (FNV-1a).
 */
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Fast seeded PRNG (Mulberry32) so all 4 players generate the exact same cave.
 */
function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic 3D integer hash in [-1, 1].
 */
function cellNoise(ix, iy, iz, salt) {
  let n = Math.imul(ix, 374761393)
    ^ Math.imul(iy, 668265263)
    ^ Math.imul(iz, 2147483647)
    ^ Math.imul(salt, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return ((n >>> 0) / 4294967295) * 2 - 1;
}

// 2x finer LoD (was 1.15m x 0.92m) + 2x larger area (~61m x 61m vs ~42.5m x 42.5m)
export const VX = 0.64;
export const VY = 0.56;
export const VZ = 0.64;

const SIZE_X = 96;
const SIZE_Y = 30;
const SIZE_Z = 96;
const CHUNK_SIZE = 8; // Smaller 8x8 chunks rebuild >2x faster on fireball blasts

// Walkable slope cutoff: player only slips on angles steeper than 65 degrees
export const WALKABLE_NORMAL_Y = Math.cos((65 * Math.PI) / 180);

// Terrain Materials
export const MAT_BEDROCK = 0;
export const MAT_DIRT = 1;  // 1 hit from pickaxe or fire staff
export const MAT_STONE = 2; // 2 hits from pickaxe or fire staff
export const MAT_IRON = 3;  // 4 hits from pickaxe, immune to fire staff

const MAT_MAX_HP = {
  [MAT_BEDROCK]: 255,
  [MAT_DIRT]: 1,
  [MAT_STONE]: 2,
  [MAT_IRON]: 4,
};

const CELL_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const CORNER_OFFSETS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];

const CARDINAL_6 = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
];

const SY_STRIDE = SIZE_Z * SIZE_X;

/**
 * Generates a 2x-LoD, 2x-size multi-tier cave with smooth Surface Nets terrain,
 * 75% Stone / 25% large Dirt pockets / rare small Iron veins, exact visual mesh raycasting
 * for pickaxe mining, and tight capsule collision preventing camera/head clipping.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  const totalCells = SIZE_X * SIZE_Y * SIZE_Z;
  const density = new Float32Array(totalCells).fill(1.0);
  // Base material = Stone (3x more common than Dirt); large Dirt pockets & rare small Iron veins painted on top
  const materialType = new Uint8Array(totalCells).fill(MAT_STONE);
  const hp = new Uint8Array(totalCells).fill(MAT_MAX_HP[MAT_STONE]);
  const scorch = new Uint8Array(totalCells);

  const halfW = ((SIZE_X - 1) * VX) / 2;
  const halfD = ((SIZE_Z - 1) * VZ) / 2;

  const idx = (x, y, z) => y * SY_STRIDE + z * SIZE_X + x;
  const inInterior = (x, y, z) =>
    x >= 2 && x <= SIZE_X - 3 &&
    y >= 2 && y <= SIZE_Y - 3 &&
    z >= 2 && z <= SIZE_Z - 3;

  function gridToWorldX(gx) { return gx * VX - halfW; }
  function gridToWorldY(gy) { return gy * VY; }
  function gridToWorldZ(gz) { return gz * VZ - halfD; }
  function worldToGridX(wx) { return (wx + halfW) / VX; }
  function worldToGridY(wy) { return wy / VY; }
  function worldToGridZ(wz) { return (wz + halfD) / VZ; }

  function setMaterial(x, y, z, mat) {
    const i = idx(x, y, z);
    materialType[i] = mat;
    hp[i] = MAT_MAX_HP[mat];
  }

  function carveEllipsoid(cx, cy, cz, rx, ry, rz, flatFloorY = null) {
    const x0 = Math.max(2, Math.floor(cx - rx - 1));
    const x1 = Math.min(SIZE_X - 3, Math.ceil(cx + rx + 1));
    const y0 = Math.max(2, Math.floor(cy - ry - 1));
    const y1 = Math.min(SIZE_Y - 3, Math.ceil(cy + ry + 1));
    const z0 = Math.max(2, Math.floor(cz - rz - 1));
    const z1 = Math.min(SIZE_Z - 3, Math.ceil(cz + rz + 1));

    const invRx = 1 / rx;
    const invRy = 1 / ry;
    const invRz = 1 / rz;

    for (let y = y0; y <= y1; y++) {
      const dy = (y - cy) * invRy;
      const dy2 = dy * dy;
      const floorDist = flatFloorY !== null ? (flatFloorY - y) * 0.55 : -10;
      const yOff = y * SY_STRIDE;

      for (let z = z0; z <= z1; z++) {
        const dz = (z - cz) * invRz;
        const dyz2 = dy2 + dz * dz;
        const yzOff = yOff + z * SIZE_X;

        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) * invRx;
          let d = Math.sqrt(dx * dx + dyz2) - 1.0;
          if (floorDist > d) d = floorDist;

          const val = d * 1.45;
          const clamped = val < -1.0 ? -1.0 : val > 1.0 ? 1.0 : val;
          const i = yzOff + x;
          if (clamped < density[i]) density[i] = clamped;
        }
      }
    }
  }

  function addEllipsoid(cx, cy, cz, rx, ry, rz) {
    const x0 = Math.max(2, Math.floor(cx - rx - 1));
    const x1 = Math.min(SIZE_X - 3, Math.ceil(cx + rx + 1));
    const y0 = Math.max(2, Math.floor(cy - ry - 1));
    const y1 = Math.min(SIZE_Y - 3, Math.ceil(cy + ry + 1));
    const z0 = Math.max(2, Math.floor(cz - rz - 1));
    const z1 = Math.min(SIZE_Z - 3, Math.ceil(cz + rz + 1));

    const invRx = 1 / rx;
    const invRy = 1 / ry;
    const invRz = 1 / rz;

    for (let y = y0; y <= y1; y++) {
      const dy = (y - cy) * invRy;
      const dy2 = dy * dy;
      const yOff = y * SY_STRIDE;

      for (let z = z0; z <= z1; z++) {
        const dz = (z - cz) * invRz;
        const dyz2 = dy2 + dz * dz;
        const yzOff = yOff + z * SIZE_X;

        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) * invRx;
          const d = 1.0 - Math.sqrt(dx * dx + dyz2);
          const val = d * 1.4;
          const clamped = val < -1.0 ? -1.0 : val > 1.0 ? 1.0 : val;
          const i = yzOff + x;
          if (clamped > density[i]) density[i] = clamped;
        }
      }
    }
  }

  /**
   * Carves an organic winding tunnel connecting two 3D points with smooth slope & headroom.
   */
  function carveWindingTunnel(r0, r1, widthR = 3.1, heightR = 3.6) {
    const midX = (r0.x + r1.x) * 0.5 + (rng() - 0.5) * 11;
    const midZ = (r0.z + r1.z) * 0.5 + (rng() - 0.5) * 11;
    const midY = (r0.floorY + r1.floorY) * 0.5 + (rng() - 0.5) * 1.5;

    const dist = Math.hypot(r1.x - r0.x, r1.z - r0.z);
    const steps = Math.max(12, Math.ceil(dist * 0.95));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const x = omt * omt * r0.x + 2 * omt * t * midX + t * t * r1.x;
      const z = omt * omt * r0.z + 2 * omt * t * midZ + t * t * r1.z;
      const floorY = omt * omt * r0.floorY + 2 * omt * t * midY + t * t * r1.floorY;

      // Subtle width breathing along the tunnel
      const wMod = 1.0 + Math.sin(t * Math.PI * 3 + seed) * 0.14;
      carveEllipsoid(x, floorY + heightR * 0.72, z, widthR * wMod, heightR, widthR * wMod, floorY);
    }
  }

  /**
   * Carves a meandering natural cave worm branch (dead-end alcove or hidden shortcut loop).
   */
  function carveWormBranch(startX, startY, startZ, heading, lengthSteps) {
    let x = startX;
    let y = startY;
    let z = startZ;
    let yaw = heading;
    let pitch = (rng() - 0.5) * 0.25;

    for (let s = 0; s < lengthSteps; s++) {
      const r = 2.6 + Math.sin(s * 0.55) * 0.6;
      carveEllipsoid(x, y + r * 0.85, z, r, r * 1.15, r, y);

      yaw += (rng() - 0.5) * 0.65;
      pitch = Math.max(-0.28, Math.min(0.28, pitch + (rng() - 0.5) * 0.18));
      x += Math.cos(yaw) * 2.1;
      z += Math.sin(yaw) * 2.1;
      y = Math.max(4.0, Math.min(20.0, y + Math.sin(pitch) * 1.4));

      if (x < 7 || x > SIZE_X - 8 || z < 7 || z > SIZE_Z - 8) break;
    }
  }

  /**
   * Removes isolated floating specks.
   * During initial generation, trims 0-1 neighbor nubs; during live digging/blasting,
   * ONLY removes completely disconnected 0-neighbor specks so terrain shaves predictably
   * without surrounding rock collapsing dramatically.
   */
  function pruneTinyFloaters(x0, x1, y0, y1, z0, z1, dirtySet = null, strictDisconnectedOnly = false) {
    const minX = Math.max(2, x0);
    const maxX = Math.min(SIZE_X - 3, x1);
    const minY = Math.max(2, y0);
    const maxY = Math.min(SIZE_Y - 3, y1);
    const minZ = Math.max(2, z0);
    const maxZ = Math.min(SIZE_Z - 3, z1);

    const passes = strictDisconnectedOnly ? 1 : 2;
    for (let pass = 0; pass < passes; pass++) {
      const toRemove = [];
      for (let y = minY; y <= maxY; y++) {
        const yOff = y * SY_STRIDE;
        for (let z = minZ; z <= maxZ; z++) {
          const yzOff = yOff + z * SIZE_X;
          for (let x = minX; x <= maxX; x++) {
            const i = yzOff + x;
            if (density[i] <= 0) continue;

            let solidNeighbors = 0;
            if (density[i + 1] > 0) solidNeighbors++;
            if (density[i - 1] > 0) solidNeighbors++;
            if (density[i + SIZE_X] > 0) solidNeighbors++;
            if (density[i - SIZE_X] > 0) solidNeighbors++;
            if (density[i + SY_STRIDE] > 0) solidNeighbors++;
            if (density[i - SY_STRIDE] > 0) solidNeighbors++;

            const threshold = (strictDisconnectedOnly || materialType[i] === MAT_IRON) ? 0 : 1;
            if (solidNeighbors <= threshold) {
              toRemove.push([x, z, i]);
            }
          }
        }
      }
      if (toRemove.length === 0) break;
      for (const [x, z, i] of toRemove) {
        density[i] = -0.35;
        hp[i] = 0;
        if (dirtySet) markChunksAround(dirtySet, x, z);
      }
    }
  }

  // --- INTERESTING MULTI-TIER CAVE LAYOUT (2x area, 2x LoD) ---
  const centerX = Math.floor(SIZE_X / 2);
  const centerZ = Math.floor(SIZE_Z / 2);
  const spawnFloorY = 11.0;

  // 1. Grand Central Cavern (vaulted ceiling + overlooking rock balcony + natural stone arch/pillar)
  carveEllipsoid(centerX, spawnFloorY + 5.2, centerZ, 9.2, 7.6, 9.2, spawnFloorY);
  // Subtle terraced rock overlook along one side of the central cavern
  const terraceAngle = rng() * Math.PI * 2;
  addEllipsoid(
    centerX + Math.cos(terraceAngle) * 6.8,
    spawnFloorY + 1.4,
    centerZ + Math.sin(terraceAngle) * 6.8,
    3.6,
    2.2,
    4.6
  );

  // 2. Carve 10 diverse chambers across 3 vertical strata:
  //    - Deep Abyssal Grottos (y = 4..7)
  //    - Mid Winding Halls (y = 10..13)
  //    - Upper Overlook Galleries (y = 16..19)
  const rooms = [{ x: centerX, z: centerZ, floorY: spawnFloorY, tier: 'mid' }];
  const tierSpec = [
    { tier: 'high', minY: 16.5, maxY: 19.0 },
    { tier: 'low',  minY: 4.5,  maxY: 6.8  },
    { tier: 'high', minY: 16.0, maxY: 18.5 },
    { tier: 'low',  minY: 4.5,  maxY: 7.2  },
    { tier: 'mid',  minY: 10.0, maxY: 13.5 },
    { tier: 'mid',  minY: 9.5,  maxY: 13.0 },
    { tier: 'low',  minY: 5.0,  maxY: 7.5  },
    { tier: 'high', minY: 15.5, maxY: 18.0 },
    { tier: 'mid',  minY: 10.5, maxY: 14.0 },
    { tier: 'low',  minY: 4.8,  maxY: 7.0  },
  ];

  for (let tIdx = 0; tIdx < tierSpec.length; tIdx++) {
    const spec = tierSpec[tIdx];
    for (let attempt = 0; attempt < 40; attempt++) {
      const rx = 5.2 + rng() * 3.8;
      const rz = 5.2 + rng() * 3.8;
      const x = 10 + rng() * (SIZE_X - 20);
      const z = 10 + rng() * (SIZE_Z - 20);

      if (rooms.some((r) => Math.hypot(r.x - x, r.z - z) < 16.5)) continue;

      const floorY = spec.minY + rng() * (spec.maxY - spec.minY);
      const ry = 5.2 + rng() * 2.8;
      carveEllipsoid(x, floorY + ry * 0.72, z, rx, ry, rz, floorY);

      // Interesting chamber features: twin pillars, central rock island, or hanging stalactite boss
      const featureRoll = rng();
      if (featureRoll < 0.38) {
        // Dramatic stone column(s)
        addEllipsoid(x + (rng() - 0.5) * 2.5, floorY + ry * 0.65, z + (rng() - 0.5) * 2.5, 2.0, ry * 0.95, 2.0);
      } else if (featureRoll < 0.70) {
        // Stepped central mound/island to jump onto
        addEllipsoid(x, floorY + 0.9, z, 3.2, 1.8, 3.2);
      } else {
        // Hanging ceiling stalactite outcrop
        addEllipsoid(x + (rng() - 0.5) * 2.0, floorY + ry * 1.25, z + (rng() - 0.5) * 2.0, 2.4, 2.8, 2.4);
      }

      rooms.push({ x, z, floorY, tier: spec.tier });
      break;
    }
  }

  // 3. Connect all chambers via nearest-neighbor spanning tree + 4 vertical/loop tunnels
  for (let i = 1; i < rooms.length; i++) {
    let best = rooms[0];
    let bestDist = Infinity;
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(rooms[j].x - rooms[i].x, rooms[j].z - rooms[i].z);
      if (d < bestDist) {
        bestDist = d;
        best = rooms[j];
      }
    }
    carveWindingTunnel(best, rooms[i], 3.1, 3.6);
  }
  for (let i = 0; i < 4 && rooms.length >= 4; i++) {
    const a = rooms[Math.floor(rng() * rooms.length)];
    const b = rooms[Math.floor(rng() * rooms.length)];
    if (a !== b) carveWindingTunnel(a, b, 2.7, 3.2);
  }

  // 4. Add 1 dramatic vertical sinkhole/chimney connecting an upper gallery to a lower grotto
  const highRoom = rooms.find((r) => r.tier === 'high');
  if (highRoom) {
    // Carve an overlook chamber beneath/beside the high gallery so you can peer or drop down!
    const pitX = highRoom.x + (highRoom.x > centerX ? -5.0 : 5.0);
    const pitZ = highRoom.z + (highRoom.z > centerZ ? -5.0 : 5.0);
    carveEllipsoid(pitX, 8.5, pitZ, 5.5, 4.8, 5.5, 5.0);
    // Vertical shaft connecting upper edge into the lower pit
    for (let y = 6; y <= highRoom.floorY + 2; y += 1.6) {
      carveEllipsoid(pitX, y, pitZ, 2.8, 2.4, 2.8);
    }
    // Sloped escape tunnel back to the central cavern
    carveWindingTunnel({ x: pitX, z: pitZ, floorY: 5.0 }, rooms[0], 2.9, 3.4);
  }

  // 5. Carve 4 natural meandering worm branches off random rooms for extra nooks & exploration
  for (let b = 0; b < 4 && rooms.length > 2; b++) {
    const src = rooms[1 + Math.floor(rng() * (rooms.length - 1))];
    carveWormBranch(src.x, src.floorY, src.z, rng() * Math.PI * 2, 7 + Math.floor(rng() * 5));
  }

  // 6. Two gentle 3D smoothing passes on the interior density field so 2x-LoD edges stay smooth & non-jagged
  const smoothed = new Float32Array(density);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 3; y <= SIZE_Y - 4; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = 3; z <= SIZE_Z - 4; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = 3; x <= SIZE_X - 4; x++) {
          const i = yzOff + x;
          const c = density[i];
          if (c > 0.94 || c < -0.94) {
            smoothed[i] = c;
            continue;
          }
          smoothed[i] = (
            c * 3.0 +
            density[i + 1] + density[i - 1] +
            density[i + SIZE_X] + density[i - SIZE_X] +
            density[i + SY_STRIDE] + density[i - SY_STRIDE]
          ) / 9.0;
        }
      }
    }
    density.set(smoothed);
  }

  // 7. Assign Materials:
  //    - Stone = ~75% (default base, 3x more common than Dirt)
  //    - Dirt  = ~25% in LARGE sweeping organic patches/banks
  //    - Iron  = MUCH less common, SMALL tight veins (~half as small as before)
  function paintMaterialEllipsoid(cx, cy, cz, rx, ry, rz, mat, warpAmp = 0.20) {
    const x0 = Math.max(2, Math.floor(cx - rx * 1.25));
    const x1 = Math.min(SIZE_X - 3, Math.ceil(cx + rx * 1.25));
    const y0 = Math.max(2, Math.floor(cy - ry * 1.25));
    const y1 = Math.min(SIZE_Y - 3, Math.ceil(cy + ry * 1.25));
    const z0 = Math.max(2, Math.floor(cz - rz * 1.25));
    const z1 = Math.min(SIZE_Z - 3, Math.ceil(cz + rz * 1.25));

    const invRx = 1 / rx;
    const invRy = 1 / ry;
    const invRz = 1 / rz;

    for (let y = y0; y <= y1; y++) {
      const dy = (y - cy) * invRy;
      const dy2 = dy * dy;
      for (let z = z0; z <= z1; z++) {
        const dz = (z - cz) * invRz;
        const dyz2 = dy2 + dz * dz;
        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) * invRx;
          const nd = Math.sqrt(dx * dx + dyz2);
          if (nd <= 1.0 + cellNoise(x, y, z, seed + 211 + mat * 31) * warpAmp) {
            setMaterial(x, y, z, mat);
          }
        }
      }
    }
  }

  // Paint ~7-8 LARGE Dirt pockets (~25% of the cave volume, big sweeping earthy banks!)
  // Guarantee 1 large Dirt bank touching one edge of the central cavern so players see Stone & Dirt early
  const dirtAng = terraceAngle + Math.PI * 0.85;
  paintMaterialEllipsoid(
    centerX + Math.cos(dirtAng) * 11.5,
    spawnFloorY + 2.0,
    centerZ + Math.sin(dirtAng) * 11.5,
    11.5, 9.0, 11.5,
    MAT_DIRT,
    0.22
  );

  const dirtCenters = [[centerX + Math.cos(dirtAng) * 11.5, centerZ + Math.sin(dirtAng) * 11.5]];
  for (let attempt = 0; attempt < 60 && dirtCenters.length < 7; attempt++) {
    const rPick = rooms[1 + Math.floor(rng() * (rooms.length - 1))];
    const dx = rPick.x + (rng() - 0.5) * 10;
    const dz = rPick.z + (rng() - 0.5) * 10;
    if (dirtCenters.some((p) => Math.hypot(p[0] - dx, p[1] - dz) < 20)) continue;
    dirtCenters.push([dx, dz]);
    paintMaterialEllipsoid(
      dx,
      rPick.floorY + 2.5,
      dz,
      10.5 + rng() * 4.5,
      8.0 + rng() * 3.5,
      10.5 + rng() * 4.5,
      MAT_DIRT,
      0.22
    );
  }

  // Collect surface solid spots for rare, small Iron veins
  const surfaceSpots = [];
  const nearSpawnSpots = [];
  for (let y = 4; y <= SIZE_Y - 5; y += 2) {
    const yOff = y * SY_STRIDE;
    for (let z = 6; z <= SIZE_Z - 7; z += 2) {
      const yzOff = yOff + z * SIZE_X;
      for (let x = 6; x <= SIZE_X - 7; x += 2) {
        const i = yzOff + x;
        if (density[i] <= 0) continue;
        if (
          density[i + 1] <= 0 || density[i - 1] <= 0 ||
          density[i + SIZE_X] <= 0 || density[i - SIZE_X] <= 0 ||
          density[i + SY_STRIDE] <= 0 || density[i - SY_STRIDE] <= 0
        ) {
          const dSpawn = Math.hypot(x - centerX, z - centerZ);
          if (dSpawn >= 7 && dSpawn <= 14) nearSpawnSpots.push([x, y, z]);
          else if (dSpawn > 14) surfaceSpots.push([x, y, z]);
        }
      }
    }
  }

  // Rare & half-as-small Iron veins (~1.4-2.0 fine voxels ≈ ~1.0m tight shiny deposits!)
  // 1 small vein near the starting area + only 6 rare veins scattered across the rest of the giant cave
  const ironCenters = [];
  if (nearSpawnSpots.length > 0) {
    const pick = nearSpawnSpots[Math.floor(rng() * nearSpawnSpots.length)];
    ironCenters.push(pick);
    paintMaterialEllipsoid(pick[0], pick[1], pick[2], 1.7, 1.5, 1.7, MAT_IRON, 0.16);
  }

  for (let attempt = 0; attempt < 100 && ironCenters.length < 7 && surfaceSpots.length > 0; attempt++) {
    const pick = surfaceSpots[Math.floor(rng() * surfaceSpots.length)];
    if (ironCenters.some((p) => Math.hypot(p[0] - pick[0], p[1] - pick[1], p[2] - pick[2]) < 16)) {
      continue;
    }
    ironCenters.push(pick);
    const r = 1.45 + rng() * 0.55;
    paintMaterialEllipsoid(pick[0], pick[1], pick[2], r, r * 0.9, r, MAT_IRON, 0.16);
  }

  // 8. Indestructible outer bedrock shell & floater cleanup
  for (let y = 0; y < SIZE_Y; y++) {
    const yOff = y * SY_STRIDE;
    const yEdge = y <= 1 || y >= SIZE_Y - 2;
    for (let z = 0; z < SIZE_Z; z++) {
      const yzOff = yOff + z * SIZE_X;
      const zEdge = z <= 1 || z >= SIZE_Z - 2;
      for (let x = 0; x < SIZE_X; x++) {
        if (yEdge || zEdge || x <= 1 || x >= SIZE_X - 2) {
          const i = yzOff + x;
          density[i] = 1.0;
          materialType[i] = MAT_BEDROCK;
          hp[i] = MAT_MAX_HP[MAT_BEDROCK];
        }
      }
    }
  }
  pruneTinyFloaters(2, SIZE_X - 3, 2, SIZE_Y - 3, 2, SIZE_Z - 3);

  // --- Continuous Density Sampling & Analytic Surface Normal ---
  function sampleDensity(wx, wy, wz) {
    const gx = worldToGridX(wx);
    const gy = worldToGridY(wy);
    const gz = worldToGridZ(wz);

    if (gx < 0 || gx >= SIZE_X - 1 || gy < 0 || gy >= SIZE_Y - 1 || gz < 0 || gz >= SIZE_Z - 1) {
      return 1.0;
    }

    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const z0 = Math.floor(gz);
    const fx = gx - x0;
    const fy = gy - y0;
    const fz = gz - z0;

    const i000 = y0 * SY_STRIDE + z0 * SIZE_X + x0;
    const i010 = i000 + SY_STRIDE;
    const i001 = i000 + SIZE_X;
    const i011 = i010 + SIZE_X;

    const c00 = density[i000] + (density[i000 + 1] - density[i000]) * fx;
    const c10 = density[i010] + (density[i010 + 1] - density[i010]) * fx;
    const c01 = density[i001] + (density[i001 + 1] - density[i001]) * fx;
    const c11 = density[i011] + (density[i011 + 1] - density[i011]) * fx;

    const c0 = c00 + (c10 - c00) * fy;
    const c1 = c01 + (c11 - c01) * fy;

    return c0 + (c1 - c0) * fz;
  }

  function sampleAirNormal(wx, wy, wz, out = new THREE.Vector3()) {
    const eps = 0.16;
    const nx = sampleDensity(wx - eps, wy, wz) - sampleDensity(wx + eps, wy, wz);
    const ny = sampleDensity(wx, wy - eps, wz) - sampleDensity(wx, wy + eps, wz);
    const nz = sampleDensity(wx, wy, wz - eps) - sampleDensity(wx, wy, wz + eps);
    out.set(nx, ny, nz);
    const len = out.length();
    if (len > 1e-5) out.divideScalar(len);
    else out.set(0, 1, 0);
    return out;
  }

  // --- Chunked Per-Material Surface Nets Mesher ---
  const group = new THREE.Group();
  group.name = 'CaveSurfaceNetsGroup';

  const terrainMaterials = createTerrainMaterials();
  const chunksX = Math.ceil((SIZE_X - 1) / CHUNK_SIZE);
  const chunksZ = Math.ceil((SIZE_Z - 1) / CHUNK_SIZE);
  const chunkGroups = new Array(chunksX * chunksZ).fill(null);

  // Reusable temporary 8-corner buffer to avoid GC allocations during chunk builds
  const _vals = new Float32Array(8);

  function computeCellVertex(cx, cy, cz) {
    if (cx < 0 || cx >= SIZE_X - 1 || cy < 0 || cy >= SIZE_Y - 1 || cz < 0 || cz >= SIZE_Z - 1) {
      return null;
    }

    const i0 = cy * SY_STRIDE + cz * SIZE_X + cx;
    const i1 = i0 + SY_STRIDE;
    const i2 = i0 + SIZE_X;
    const i3 = i1 + SIZE_X;

    const v0 = density[i0];
    const v1 = density[i0 + 1];
    const v2 = density[i1];
    const v3 = density[i1 + 1];
    const v4 = density[i2];
    const v5 = density[i2 + 1];
    const v6 = density[i3];
    const v7 = density[i3 + 1];

    const mask =
      (v0 > 0 ? 1 : 0) | (v1 > 0 ? 2 : 0) | (v2 > 0 ? 4 : 0) | (v3 > 0 ? 8 : 0) |
      (v4 > 0 ? 16 : 0) | (v5 > 0 ? 32 : 0) | (v6 > 0 ? 64 : 0) | (v7 > 0 ? 128 : 0);

    if (mask === 0 || mask === 255) return null;

    _vals[0] = v0; _vals[1] = v1; _vals[2] = v2; _vals[3] = v3;
    _vals[4] = v4; _vals[5] = v5; _vals[6] = v6; _vals[7] = v7;

    let sx = 0, sy = 0, sz = 0, crossings = 0;
    for (let e = 0; e < 12; e++) {
      const a = CELL_EDGES[e][0];
      const b = CELL_EDGES[e][1];
      const va = _vals[a];
      const vb = _vals[b];
      if ((va > 0) === (vb > 0)) continue;

      const rawT = va / (va - vb);
      const t = rawT < 0.20 ? 0.20 : rawT > 0.80 ? 0.80 : rawT;
      const oa = CORNER_OFFSETS[a];
      const ob = CORNER_OFFSETS[b];
      sx += oa[0] + (ob[0] - oa[0]) * t;
      sy += oa[1] + (ob[1] - oa[1]) * t;
      sz += oa[2] + (ob[2] - oa[2]) * t;
      crossings++;
    }

    if (crossings === 0) return null;

    const inv = 1 / crossings;
    let lx = sx * inv; if (lx < 0.20) lx = 0.20; else if (lx > 0.80) lx = 0.80;
    let ly = sy * inv; if (ly < 0.20) ly = 0.20; else if (ly > 0.80) ly = 0.80;
    let lz = sz * inv; if (lz < 0.20) lz = 0.20; else if (lz > 0.80) lz = 0.80;

    // Very slight facet variation proportional to 2x finer grid so visual & collision align tightly
    const nx = cellNoise(cx, cy, cz, seed + 41) * 0.018;
    const ny = cellNoise(cx, cy, cz, seed + 53) * 0.014;
    const nz = cellNoise(cx, cy, cz, seed + 67) * 0.018;

    return [
      gridToWorldX(cx + lx) + nx,
      gridToWorldY(cy + ly) + ny,
      gridToWorldZ(cz + lz) + nz,
    ];
  }

  function distSq3(a, b) {
    const dx = a[0] - b[0];
    const dy = a[1] - b[1];
    const dz = a[2] - b[2];
    return dx * dx + dy * dy + dz * dz;
  }

  function pushTriangleWithUV(bucket, a, b, c, shade) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const anx = Math.abs(uy * vz - uz * vy);
    const any = Math.abs(uz * vx - ux * vz);
    const anz = Math.abs(ux * vy - uy * vx);

    const uvScale = 0.42;
    let au, av, bu, bv, cu, cv;
    if (any >= anx && any >= anz) {
      au = a[0] * uvScale; av = a[2] * uvScale;
      bu = b[0] * uvScale; bv = b[2] * uvScale;
      cu = c[0] * uvScale; cv = c[2] * uvScale;
    } else if (anx >= anz) {
      au = a[2] * uvScale; av = a[1] * uvScale;
      bu = b[2] * uvScale; bv = b[1] * uvScale;
      cu = c[2] * uvScale; cv = c[1] * uvScale;
    } else {
      au = a[0] * uvScale; av = a[1] * uvScale;
      bu = b[0] * uvScale; bv = b[1] * uvScale;
      cu = c[0] * uvScale; cv = c[1] * uvScale;
    }

    bucket.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    bucket.uv.push(au, av, bu, bv, cu, cv);
    bucket.col.push(shade, shade, shade, shade, shade, shade, shade, shade, shade);
  }

  function disposeChunkGroup(cGroup) {
    if (!cGroup) return;
    for (const child of cGroup.children) {
      child.geometry.dispose();
    }
    group.remove(cGroup);
  }

  function buildChunk(chunkX, chunkZ) {
    const chunkIdx = chunkZ * chunksX + chunkX;
    if (chunkGroups[chunkIdx]) {
      disposeChunkGroup(chunkGroups[chunkIdx]);
      chunkGroups[chunkIdx] = null;
    }

    const xStart = Math.max(1, chunkX * CHUNK_SIZE);
    const zStart = Math.max(1, chunkZ * CHUNK_SIZE);
    const xEnd = Math.min(SIZE_X - 2, (chunkX + 1) * CHUNK_SIZE - 1);
    const zEnd = Math.min(SIZE_Z - 2, (chunkZ + 1) * CHUNK_SIZE - 1);

    const cxMin = xStart - 1;
    const czMin = zStart - 1;
    const spanX = xEnd - cxMin + 1;
    const spanZ = zEnd - czMin + 1;
    const vertCache = new Array(spanX * (SIZE_Y - 1) * spanZ);

    function getVert(cx, cy, cz) {
      const k = (cy * spanZ + (cz - czMin)) * spanX + (cx - cxMin);
      let v = vertCache[k];
      if (v === undefined) {
        v = computeCellVertex(cx, cy, cz);
        vertCache[k] = v;
      }
      return v;
    }

    const buckets = [
      { pos: [], uv: [], col: [] },
      { pos: [], uv: [], col: [] },
      { pos: [], uv: [], col: [] },
      { pos: [], uv: [], col: [] },
    ];

    function pushQuad(v0, v1, v2, v3, gx, gy, gz) {
      if (!v0 || !v1 || !v2 || !v3) return;

      const cellI = idx(gx, gy, gz);
      const mat = materialType[cellI];
      const bucket = buckets[mat] || buckets[MAT_STONE];
      const maxHp = MAT_MAX_HP[mat] || 1;
      const curHp = hp[cellI];

      let damageMult = 1.0;
      if (mat !== MAT_BEDROCK && maxHp > 1 && curHp < maxHp) {
        const ratio = Math.max(0, curHp / maxHp);
        damageMult = 0.14 + ratio * 0.80;
      }

      const sVal = scorch[cellI] / 255;
      const charMult = 1 - sVal * 0.55;

      let s1, s2;
      if (mat === MAT_STONE) {
        const micro = cellNoise(gx, gy, gz, seed + 89) * 0.015;
        s1 = Math.max(0.10, Math.min(1, (0.98 + micro) * damageMult * charMult));
        s2 = Math.max(0.10, Math.min(1, (0.97 + micro) * damageMult * charMult));
      } else if (mat === MAT_IRON) {
        s1 = Math.max(0.12, Math.min(1, 1.0 * damageMult));
        s2 = Math.max(0.12, Math.min(1, 0.98 * damageMult));
      } else {
        const elev = 0.92 + (gy / SIZE_Y) * 0.14;
        const n = cellNoise(gx, gy, gz, seed + 89) * 0.05;
        s1 = Math.max(0.10, Math.min(1, (elev + n + 0.02) * damageMult * charMult));
        s2 = Math.max(0.10, Math.min(1, (elev + n - 0.02) * damageMult * charMult));
      }

      if (distSq3(v0, v2) <= distSq3(v1, v3)) {
        pushTriangleWithUV(bucket, v0, v1, v2, s1);
        pushTriangleWithUV(bucket, v0, v2, v3, s2);
      } else {
        pushTriangleWithUV(bucket, v0, v1, v3, s1);
        pushTriangleWithUV(bucket, v1, v2, v3, s2);
      }
    }

    for (let y = 1; y <= SIZE_Y - 2; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = zStart; z <= zEnd; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = xStart; x <= xEnd; x++) {
          const ci = yzOff + x;
          const d0 = density[ci] > 0;

          if (x + 1 < SIZE_X) {
            const dx = density[ci + 1] > 0;
            if (d0 !== dx) {
              const v0 = getVert(x, y - 1, z - 1);
              const v1 = getVert(x, y,     z - 1);
              const v2 = getVert(x, y,     z    );
              const v3 = getVert(x, y - 1, z    );
              if (d0) pushQuad(v0, v1, v2, v3, x, y, z);
              else pushQuad(v0, v3, v2, v1, x + 1, y, z);
            }
          }

          if (y + 1 < SIZE_Y) {
            const dy = density[ci + SY_STRIDE] > 0;
            if (d0 !== dy) {
              const v0 = getVert(x - 1, y, z - 1);
              const v1 = getVert(x - 1, y, z    );
              const v2 = getVert(x,     y, z    );
              const v3 = getVert(x,     y, z - 1);
              if (d0) pushQuad(v0, v1, v2, v3, x, y, z);
              else pushQuad(v0, v3, v2, v1, x, y + 1, z);
            }
          }

          if (z + 1 < SIZE_Z) {
            const dz = density[ci + SIZE_X] > 0;
            if (d0 !== dz) {
              const v0 = getVert(x - 1, y - 1, z);
              const v1 = getVert(x,     y - 1, z);
              const v2 = getVert(x,     y,     z);
              const v3 = getVert(x - 1, y,     z);
              if (d0) pushQuad(v0, v1, v2, v3, x, y, z);
              else pushQuad(v0, v3, v2, v1, x, y, z + 1);
            }
          }
        }
      }
    }

    const cGroup = new THREE.Group();
    for (let m = 0; m < buckets.length; m++) {
      const b = buckets[m];
      if (b.pos.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, terrainMaterials.byId[m]);
      mesh.userData.matId = m;
      cGroup.add(mesh);
    }

    if (cGroup.children.length > 0) {
      group.add(cGroup);
      chunkGroups[chunkIdx] = cGroup;
    }
  }

  function rebuildDirtyChunks(dirtySet) {
    for (const cIdx of dirtySet) {
      const cz = Math.floor(cIdx / chunksX);
      const cx = cIdx % chunksX;
      buildChunk(cx, cz);
    }
  }

  // Only dirty adjacent chunks when a modified voxel actually touches a chunk boundary
  function markChunksAround(dirtySet, gx, gz) {
    const cx = Math.floor(gx / CHUNK_SIZE);
    const cz = Math.floor(gz / CHUNK_SIZE);
    const lx = gx - cx * CHUNK_SIZE;
    const lz = gz - cz * CHUNK_SIZE;

    const minDx = lx <= 1 ? -1 : 0;
    const maxDx = lx >= CHUNK_SIZE - 2 ? 1 : 0;
    const minDz = lz <= 1 ? -1 : 0;
    const maxDz = lz >= CHUNK_SIZE - 2 ? 1 : 0;

    for (let dz = minDz; dz <= maxDz; dz++) {
      const ncz = cz + dz;
      if (ncz < 0 || ncz >= chunksZ) continue;
      for (let dx = minDx; dx <= maxDx; dx++) {
        const ncx = cx + dx;
        if (ncx < 0 || ncx >= chunksX) continue;
        dirtySet.add(ncz * chunksX + ncx);
      }
    }
  }

  /**
   * Local smoothing pass around mined/blasted regions to eliminate jagged 1-voxel lips
   * that could snag the player while walking.
   */
  function smoothLocalRegion(x0, x1, y0, y1, z0, z1, dirtySet) {
    const minX = Math.max(3, x0);
    const maxX = Math.min(SIZE_X - 4, x1);
    const minY = Math.max(3, y0);
    const maxY = Math.min(SIZE_Y - 4, y1);
    const minZ = Math.max(3, z0);
    const maxZ = Math.min(SIZE_Z - 4, z1);

    const updates = [];
    for (let y = minY; y <= maxY; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = minZ; z <= maxZ; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = minX; x <= maxX; x++) {
          const i = yzOff + x;
          // Preserve intact Iron veins cleanly
          if (materialType[i] === MAT_IRON && density[i] > 0) continue;
          const c = density[i];
          if (c > 0.92 || c < -0.92) continue;
          const avg = (
            c * 4.0 +
            density[i + 1] + density[i - 1] +
            density[i + SIZE_X] + density[i - SIZE_X] +
            density[i + SY_STRIDE] + density[i - SY_STRIDE]
          ) * 0.1;
          if (Math.abs(avg - c) > 0.02) {
            updates.push(i, avg, x, z);
          }
        }
      }
    }

    for (let k = 0; k < updates.length; k += 4) {
      density[updates[k]] = updates[k + 1];
      markChunksAround(dirtySet, updates[k + 2], updates[k + 3]);
    }
  }

  for (let cz = 0; cz < chunksZ; cz++) {
    for (let cx = 0; cx < chunksX; cx++) {
      buildChunk(cx, cz);
    }
  }

  // --- Exact Visual-Mesh Raycaster for Pickaxe (100% aligned with visible triangles!) ---
  const _raycaster = new THREE.Raycaster();
  const _nearbyMeshes = [];

  function raycastMineCone(origin, dir, maxDist = 2.7) {
    const minCX = Math.max(0, Math.floor((worldToGridX(origin.x - maxDist - 1.5)) / CHUNK_SIZE));
    const maxCX = Math.min(chunksX - 1, Math.floor((worldToGridX(origin.x + maxDist + 1.5)) / CHUNK_SIZE));
    const minCZ = Math.max(0, Math.floor((worldToGridZ(origin.z - maxDist - 1.5)) / CHUNK_SIZE));
    const maxCZ = Math.min(chunksZ - 1, Math.floor((worldToGridZ(origin.z + maxDist + 1.5)) / CHUNK_SIZE));

    _nearbyMeshes.length = 0;
    for (let cz = minCZ; cz <= maxCZ; cz++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        const cg = chunkGroups[cz * chunksX + cx];
        if (!cg) continue;
        for (const mesh of cg.children) {
          if (mesh.userData.matId !== MAT_BEDROCK) {
            _nearbyMeshes.push(mesh);
          }
        }
      }
    }
    if (_nearbyMeshes.length === 0) return null;

    _raycaster.set(origin, dir);
    _raycaster.near = 0.05;
    _raycaster.far = maxDist;
    const hits = _raycaster.intersectObjects(_nearbyMeshes, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const p = hit.point;
    const fn = hit.face ? hit.face.normal : null;
    // Stay very close to the struck surface so mining shaves thin surface layers instead of deep holes
    const inX = fn ? (dir.x * 0.14 - fn.x * 0.22) : dir.x * 0.28;
    const inY = fn ? (dir.y * 0.14 - fn.y * 0.22) : dir.y * 0.28;
    const inZ = fn ? (dir.z * 0.14 - fn.z * 0.22) : dir.z * 0.28;

    const coneCenterX = p.x + inX;
    const coneCenterY = p.y + inY;
    const coneCenterZ = p.z + inZ;

    const gx0 = Math.round(worldToGridX(coneCenterX));
    const gy0 = Math.round(worldToGridY(coneCenterY));
    const gz0 = Math.round(worldToGridZ(coneCenterZ));

    // Compact surface-shaving cone (~3-4 surface voxels per swing)
    const coneRadius = 0.72;
    const candidates = [];

    for (let dy = -2; dy <= 2; dy++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const cx = gx0 + dx;
          const cy = gy0 + dy;
          const cz = gz0 + dz;
          if (!inInterior(cx, cy, cz)) continue;
          const ci = idx(cx, cy, cz);
          if (density[ci] <= 0 || materialType[ci] === MAT_BEDROCK) continue;

          const wx = gridToWorldX(cx);
          const wy = gridToWorldY(cy);
          const wz = gridToWorldZ(cz);

          const distToCenter = Math.hypot(wx - coneCenterX, wy - coneCenterY, wz - coneCenterZ);
          if (distToCenter > coneRadius) continue;

          candidates.push({ gx: cx, gy: cy, gz: cz, d: distToCenter });
        }
      }
    }

    if (candidates.length === 0) {
      let best = null;
      let bestD = 1.3;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const cx = gx0 + dx, cy = gy0 + dy, cz = gz0 + dz;
            if (!inInterior(cx, cy, cz)) continue;
            const ci = idx(cx, cy, cz);
            if (density[ci] <= 0 || materialType[ci] === MAT_BEDROCK) continue;
            const d = Math.hypot(gridToWorldX(cx) - p.x, gridToWorldY(cy) - p.y, gridToWorldZ(cz) - p.z);
            if (d < bestD) {
              bestD = d;
              best = { gx: cx, gy: cy, gz: cz, d };
            }
          }
        }
      }
      if (best) candidates.push(best);
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.d - b.d);

    const cells = candidates.slice(0, 4).map((c) => [c.gx, c.gy, c.gz]);
    return {
      cells,
      hitPos: p.clone(),
    };
  }

  function mineVoxels(cells) {
    if (!Array.isArray(cells) || cells.length === 0) {
      return { affected: [], broken: [], primaryMat: MAT_STONE };
    }

    const dirty = new Set();
    const affected = [];
    const broken = [];
    let primaryMat = MAT_STONE;
    let minX = SIZE_X, maxX = 0, minY = SIZE_Y, maxY = 0, minZ = SIZE_Z, maxZ = 0;

    for (const [gx, gy, gz] of cells) {
      if (!inInterior(gx, gy, gz)) continue;
      const i = idx(gx, gy, gz);
      if (density[i] <= 0) continue;
      const mat = materialType[i];
      if (mat === MAT_BEDROCK) continue;

      if (affected.length === 0) primaryMat = mat;

      if (hp[i] > 1) {
        hp[i] -= 1;
      } else {
        hp[i] = 0;
        // Gently push density just into air (-0.36) so Surface Nets shaves the face cleanly
        // without dramatically pulling or warping untouched neighboring faces
        density[i] = -0.36;
        broken.push({
          x: gridToWorldX(gx),
          y: gridToWorldY(gy),
          z: gridToWorldZ(gz),
          mat,
        });
      }

      affected.push({
        x: gridToWorldX(gx),
        y: gridToWorldY(gy),
        z: gridToWorldZ(gz),
        mat,
      });

      markChunksAround(dirty, gx, gz);
      if (gx < minX) minX = gx;
      if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
      if (gz < minZ) minZ = gz;
      if (gz > maxZ) maxZ = gz;
    }

    if (affected.length === 0) {
      return { affected, broken, primaryMat };
    }

    // Only prune completely disconnected 0-neighbor specks (no dramatic local re-smoothing!)
    if (broken.length > 0) {
      pruneTinyFloaters(minX - 1, maxX + 1, minY - 1, maxY + 1, minZ - 1, maxZ + 1, dirty, true);
    }
    rebuildDirtyChunks(dirty);
    return { affected, broken, primaryMat };
  }

  function carveSphere(wx, wy, wz, radius = 2.78) {
    const scorchRadius = radius + 0.85;
    const minX = Math.max(2, Math.floor(worldToGridX(wx - scorchRadius - 0.6)));
    const maxX = Math.min(SIZE_X - 3, Math.ceil(worldToGridX(wx + scorchRadius + 0.6)));
    const minY = Math.max(2, Math.floor(worldToGridY(wy - scorchRadius - 0.6)));
    const maxY = Math.min(SIZE_Y - 3, Math.ceil(worldToGridY(wy + scorchRadius + 0.6)));
    const minZ = Math.max(2, Math.floor(worldToGridZ(wz - scorchRadius - 0.6)));
    const maxZ = Math.min(SIZE_Z - 3, Math.ceil(worldToGridZ(wz + scorchRadius + 0.6)));

    const dirty = new Set();
    const destroyedPositions = [];

    for (let y = minY; y <= maxY; y++) {
      const cy = gridToWorldY(y);
      const yOff = y * SY_STRIDE;
      for (let z = minZ; z <= maxZ; z++) {
        const cz = gridToWorldZ(z);
        const yzOff = yOff + z * SIZE_X;
        for (let x = minX; x <= maxX; x++) {
          const cx = gridToWorldX(x);
          const dist = Math.hypot(cx - wx, cy - wy, cz - wz);
          const i = yzOff + x;
          const mat = materialType[i];

          if (mat === MAT_IRON || mat === MAT_BEDROCK) continue;

          if (dist <= radius && density[i] > 0) {
            if (hp[i] > 1) {
              hp[i] -= 1;
              markChunksAround(dirty, x, z);
            } else {
              hp[i] = 0;
              // Clean simple carve strictly inside radius without mutating outer untouched walls
              const blastVal = Math.max(-0.85, Math.min(-0.30, (dist - radius) * 0.9 - 0.30));
              if (blastVal < density[i]) density[i] = blastVal;
              markChunksAround(dirty, x, z);
              destroyedPositions.push({ x: cx, y: cy, z: cz, mat });
            }
          }

          if (dist <= scorchRadius && density[i] > 0) {
            const intensity = Math.round(
              Math.max(0, 1 - Math.max(0, dist - radius * 0.72) / (scorchRadius - radius * 0.72)) * 145
            );
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(165, intensity);
              markChunksAround(dirty, x, z);
            }
          }
        }
      }
    }

    if (destroyedPositions.length > 0) {
      pruneTinyFloaters(minX - 1, maxX + 1, minY - 1, maxY + 1, minZ - 1, maxZ + 1, dirty, true);
    }
    rebuildDirtyChunks(dirty);
    return destroyedPositions;
  }

  const _lightNorm = new THREE.Vector3();
  function pushPointOutOfTerrain(pos, clearance = 0.30) {
    for (let iter = 0; iter < 5; iter++) {
      sampleAirNormal(pos.x, pos.y, pos.z, _lightNorm);
      const d = sampleDensity(
        pos.x - _lightNorm.x * clearance,
        pos.y - _lightNorm.y * clearance,
        pos.z - _lightNorm.z * clearance
      );
      if (d > -0.04) {
        pos.addScaledVector(_lightNorm, Math.min(0.22, (d + 0.04) * 0.36 + 0.02));
      } else {
        break;
      }
    }
    return pos;
  }

  function findFloorY(wx, wz, startY) {
    for (let y = startY; y >= gridToWorldY(2); y -= 0.03) {
      if (sampleDensity(wx, y, wz) > 0) return y + 0.04;
    }
    return gridToWorldY(spawnFloorY);
  }

  // 4 distinct spawn points arranged in a circle inside the central cavern (facing inward!)
  const spawnRadius = 1.65;
  const spawnPoints = [];
  for (let s = 0; s < 4; s++) {
    const ang = (s / 4) * Math.PI * 2 + Math.PI * 0.25;
    const wx = gridToWorldX(centerX) + Math.cos(ang) * spawnRadius;
    const wz = gridToWorldZ(centerZ) + Math.sin(ang) * spawnRadius;
    const wy = findFloorY(wx, wz, gridToWorldY(spawnFloorY + 4));
    // Yaw facing inward toward chamber center
    const yawToCenter = Math.atan2(wx - gridToWorldX(centerX), wz - gridToWorldZ(centerZ));
    spawnPoints.push({ pos: new THREE.Vector3(wx, wy, wz), yaw: yawToCenter });
  }

  // --- Tight, Zero-Head-Clipping, Jitter-Free 65-Degree Slope Capsule Collision ---
  const _n = new THREE.Vector3();
  const _sc = new THREE.Vector3();

  // Slightly negative surface margin (-0.06) accounts for clamped visual vertex overhang
  // so the camera/head can NEVER clip inside a visual voxel face!
  const VISUAL_MARGIN = -0.06;

  function hasWalkableSupport(pos) {
    const footR = 0.38;
    sampleAirNormal(pos.x, pos.y + footR, pos.z, _n);
    if (_n.y < WALKABLE_NORMAL_Y) return false;
    const d = sampleDensity(
      pos.x - _n.x * footR,
      pos.y + footR - _n.y * footR - 0.08,
      pos.z - _n.z * footR
    );
    return d > VISUAL_MARGIN - 0.04;
  }

  /**
   * Jump eligibility check: returns true if ANY terrain within 0.44m beneath the player's feet
   * has a walkable slope (<= 65 deg, i.e., normal.y >= WALKABLE_NORMAL_Y).
   * Only disallows jumping if no terrain is close underneath OR the only terrain underneath
   * is steeper than the slide-off angle (> 65 deg).
   */
  const _jumpNorm = new THREE.Vector3();
  const JUMP_OFFSETS = [
    [0, 0],
    [0.28, 0],
    [-0.28, 0],
    [0, 0.28],
    [0, -0.28],
  ];
  function canJumpOffTerrain(pos) {
    const maxProbeDepth = 0.44;
    const step = 0.07;

    for (let p = 0; p < JUMP_OFFSETS.length; p++) {
      const px = pos.x + JUMP_OFFSETS[p][0];
      const pz = pos.z + JUMP_OFFSETS[p][1];

      for (let depth = 0.0; depth <= maxProbeDepth; depth += step) {
        const py = pos.y - depth;
        if (sampleDensity(px, py, pz) > VISUAL_MARGIN - 0.02) {
          sampleAirNormal(px, py + 0.10, pz, _jumpNorm);
          if (_jumpNorm.y >= WALKABLE_NORMAL_Y) {
            return true;
          }
          // Hit a steep >65 deg surface on this column; check other columns around feet
          break;
        }
      }
    }
    return false;
  }

  function resolvePlayerCapsule(pos, vel, wasGrounded) {
    let grounded = false;
    let groundNormalY = 1.0;

    // 1. Torso & Head spheres (centered directly on EYE_HEIGHT=1.50 with generous 0.42m clearance
    //    against the visual margin so the camera near-plane NEVER pokes inside terrain!)
    const upperSpheres = [
      { yOff: 0.92, r: 0.40 },
      { yOff: 1.50, r: 0.42 },
    ];
    for (let iter = 0; iter < 4; iter++) {
      for (const s of upperSpheres) {
        _sc.set(pos.x, pos.y + s.yOff, pos.z);
        sampleAirNormal(_sc.x, _sc.y, _sc.z, _n);
        const pen = sampleDensity(_sc.x - _n.x * s.r, _sc.y - _n.y * s.r, _sc.z - _n.z * s.r) - VISUAL_MARGIN;
        if (pen > 0.002) {
          const push = Math.min(0.18, pen * 0.38);
          pos.addScaledVector(_n, push);
          const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
          if (vn < 0) {
            vel.x -= _n.x * vn;
            vel.y -= _n.y * vn;
            vel.z -= _n.z * vn;
          }
        }
      }
    }

    // 2. Foot sphere collision (65-degree walkable vs steep-wall separation)
    const footR = 0.38;
    for (let iter = 0; iter < 4; iter++) {
      _sc.set(pos.x, pos.y + footR, pos.z);
      sampleAirNormal(_sc.x, _sc.y, _sc.z, _n);
      const pen = sampleDensity(_sc.x - _n.x * footR, _sc.y - _n.y * footR, _sc.z - _n.z * footR) - VISUAL_MARGIN;

      if (pen > 0.002) {
        const push = Math.min(0.18, pen * 0.38);
        if (_n.y >= WALKABLE_NORMAL_Y) {
          pos.y += push / Math.max(0.45, _n.y);
          grounded = true;
          groundNormalY = _n.y;
          if (vel.y < 0) vel.y = 0;
        } else {
          pos.addScaledVector(_n, push);
          const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
          if (vn < 0) {
            vel.x -= _n.x * vn;
            vel.y -= _n.y * vn;
            vel.z -= _n.z * vn;
          }
        }
      } else {
        if (pen > -0.03 && _n.y >= WALKABLE_NORMAL_Y && vel.y <= 0.1) {
          grounded = true;
          groundNormalY = _n.y;
          if (vel.y < 0) vel.y = 0;
        }
        break;
      }
    }

    // 3. Downhill ground-snap ONLY while moving horizontally
    const horizSpeed = Math.hypot(vel.x, vel.z);
    if (!grounded && wasGrounded && vel.y <= 0.15 && horizSpeed > 0.06) {
      const maxSnap = 0.22;
      sampleAirNormal(pos.x, pos.y + footR, pos.z, _n);
      if (_n.y >= WALKABLE_NORMAL_Y) {
        const footAt = (y) => sampleDensity(
          pos.x - _n.x * footR,
          y + footR - _n.y * footR,
          pos.z - _n.z * footR
        ) - VISUAL_MARGIN;
        if (footAt(pos.y - maxSnap) > 0) {
          let lo = pos.y - maxSnap;
          let hi = pos.y;
          for (let k = 0; k < 6; k++) {
            const mid = (lo + hi) * 0.5;
            if (footAt(mid) > 0) lo = mid;
            else hi = mid;
          }
          pos.y = hi;
          vel.y = 0;
          grounded = true;
          groundNormalY = _n.y;
        }
      }
    }

    return { grounded, groundNormalY };
  }

  const _projNorm = new THREE.Vector3();
  function stepTorchProjectile(pos, vel, dt) {
    const radius = 0.24;
    const gravity = 17.5;
    const restitution = 0.05;
    const groundFriction = 32.0;

    vel.y -= gravity * dt;

    const speed = vel.length();
    const steps = Math.max(1, Math.min(6, Math.ceil((speed * dt) / 0.15)));
    const subDt = dt / steps;
    let grounded = false;
    let floorNormalY = 0;

    for (let s = 0; s < steps; s++) {
      pos.addScaledVector(vel, subDt);

      for (let iter = 0; iter < 3; iter++) {
        sampleAirNormal(pos.x, pos.y, pos.z, _projNorm);
        const pen = sampleDensity(
          pos.x - _projNorm.x * radius,
          pos.y - _projNorm.y * radius,
          pos.z - _projNorm.z * radius
        ) - VISUAL_MARGIN;

        if (pen > 0.002) {
          const push = Math.min(0.18, pen * 0.42);
          if (_projNorm.y >= 0.52) {
            pos.y += push / _projNorm.y;
            grounded = true;
            floorNormalY = Math.max(floorNormalY, _projNorm.y);
            if (vel.y < 0) {
              vel.y = Math.abs(vel.y) < 2.2 ? 0 : -vel.y * restitution;
            }
            const drag = Math.exp(-groundFriction * subDt);
            vel.x *= drag;
            vel.z *= drag;
          } else {
            pos.addScaledVector(_projNorm, push);
            const vn = vel.x * _projNorm.x + vel.y * _projNorm.y + vel.z * _projNorm.z;
            if (vn < 0) {
              vel.x -= (1 + restitution) * vn * _projNorm.x;
              vel.y -= (1 + restitution) * vn * _projNorm.y;
              vel.z -= (1 + restitution) * vn * _projNorm.z;
            }
          }
        } else {
          break;
        }
      }
    }

    const hSpeed = Math.hypot(vel.x, vel.z);
    const shouldSleep = grounded && floorNormalY >= 0.52 && hSpeed < 0.45 && Math.abs(vel.y) < 0.35;
    if (shouldSleep) vel.set(0, 0, 0);

    return { grounded, shouldSleep };
  }

  function stepFireballProjectile(pos, vel, dt, gravity = 22.0, radius = 0.22) {
    vel.y -= gravity * dt;
    const speed = vel.length();
    const steps = Math.max(1, Math.min(8, Math.ceil((speed * dt) / 0.14)));
    const subDt = dt / steps;

    for (let s = 0; s < steps; s++) {
      pos.addScaledVector(vel, subDt);
      if (sampleDensity(pos.x, pos.y, pos.z) > VISUAL_MARGIN) {
        sampleAirNormal(pos.x, pos.y, pos.z, _projNorm);
        pos.addScaledVector(_projNorm, radius * 0.35);
        return true;
      }
    }
    return false;
  }

  return {
    mesh: group,
    spawnPoints,
    raycastMineCone,
    mineVoxels,
    carveSphere,
    sampleDensity,
    sampleAirNormal,
    pushPointOutOfTerrain,
    hasWalkableSupport,
    canJumpOffTerrain,
    resolvePlayerCapsule,
    stepTorchProjectile,
    stepFireballProjectile,
    dispose() {
      for (const cg of chunkGroups) {
        disposeChunkGroup(cg);
      }
      terrainMaterials.dispose();
    },
  };
}
