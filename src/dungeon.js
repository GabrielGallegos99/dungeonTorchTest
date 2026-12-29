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
 * Fast seeded PRNG (Mulberry32) so all 4 players generate the exact same mega-cave.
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

// 3x larger playtesting area (~106m x 27.5m x 106m = 11,200 m^2) with fine LoD
export const VX = 0.72;
export const VY = 0.64;
export const VZ = 0.72;

const SIZE_X = 148;
const SIZE_Y = 44;
const SIZE_Z = 148;
const CHUNK_SIZE = 8; // Small 8x8 chunks rebuild cleanly in ~2ms

// Walkable slope cutoff: player only slips on angles steeper than 65 degrees
export const WALKABLE_NORMAL_Y = Math.cos((65 * Math.PI) / 180);

// Terrain Materials
export const MAT_BEDROCK = 0;
export const MAT_DIRT = 1;        // 1 hit from pickaxe or fire staff
export const MAT_STONE = 2;       // 2 hits from pickaxe or fire staff
export const MAT_IRON = 3;        // 4 hits from pickaxe, immune to fire staff
export const MAT_METAL_SHEET = 4; // 4 hits from pickaxe, 1 voxel at a time, immune to fire staff

const MAT_MAX_HP = {
  [MAT_BEDROCK]: 255,
  [MAT_DIRT]: 1,
  [MAT_STONE]: 2,
  [MAT_IRON]: 4,
  [MAT_METAL_SHEET]: 4,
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

const SY_STRIDE = SIZE_Z * SIZE_X;

/**
 * Generates a massive 3x-area cave network featuring colossal vaulted caverns mixed with
 * small tight caves, ~10x-player-size Metal Platforms (Iron hardness, 1-voxel-at-a-time breaking)
 * with naturally spawned pick-upable torches, and many architectural cut-Stone structures
 * carved right into the terrain.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  const totalCells = SIZE_X * SIZE_Y * SIZE_Z;
  const density = new Float32Array(totalCells).fill(1.0);
  // Smoothed invisible collision field used strictly for player movement (eliminates lip-catching!)
  const collisionDensity = new Float32Array(totalCells).fill(1.0);
  // Base rock = Stone (~75%), with large Dirt pockets (~25%) and rare small Iron veins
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

  function addEllipsoid(cx, cy, cz, rx, ry, rz, mat = null) {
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
          if (clamped > density[i]) {
            density[i] = clamped;
            if (mat !== null && clamped > 0) {
              materialType[i] = mat;
              hp[i] = MAT_MAX_HP[mat];
            }
          }
        }
      }
    }
  }

  /**
   * Stamps a crisp architectural box (solid OR carved air) directly into the terrain
   * so built stone structures and metal platforms cut cleanly into the organic cave walls.
   */
  function fillBox(x0, y0, z0, x1, y1, z1, val, mat = null) {
    const ix0 = Math.max(2, Math.floor(Math.min(x0, x1)));
    const ix1 = Math.min(SIZE_X - 3, Math.ceil(Math.max(x0, x1)));
    const iy0 = Math.max(2, Math.floor(Math.min(y0, y1)));
    const iy1 = Math.min(SIZE_Y - 3, Math.ceil(Math.max(y0, y1)));
    const iz0 = Math.max(2, Math.floor(Math.min(z0, z1)));
    const iz1 = Math.min(SIZE_Z - 3, Math.ceil(Math.max(z0, z1)));

    for (let y = iy0; y <= iy1; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = iz0; z <= iz1; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = ix0; x <= ix1; x++) {
          const i = yzOff + x;
          density[i] = val;
          if (mat !== null) {
            materialType[i] = mat;
            hp[i] = MAT_MAX_HP[mat];
          }
        }
      }
    }
  }

  function carveWindingTunnel(r0, r1, widthR = 3.2, heightR = 3.7) {
    const midX = (r0.x + r1.x) * 0.5 + (rng() - 0.5) * 16;
    const midZ = (r0.z + r1.z) * 0.5 + (rng() - 0.5) * 16;
    const midY = (r0.floorY + r1.floorY) * 0.5 + (rng() - 0.5) * 2.0;

    const dist = Math.hypot(r1.x - r0.x, r1.z - r0.z);
    const steps = Math.max(14, Math.ceil(dist * 0.85));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const x = omt * omt * r0.x + 2 * omt * t * midX + t * t * r1.x;
      const z = omt * omt * r0.z + 2 * omt * t * midZ + t * t * r1.z;
      const floorY = omt * omt * r0.floorY + 2 * omt * t * midY + t * t * r1.floorY;

      const wMod = 1.0 + Math.sin(t * Math.PI * 3 + seed) * 0.14;
      carveEllipsoid(x, floorY + heightR * 0.72, z, widthR * wMod, heightR, widthR * wMod, floorY);
    }
  }

  function carveWormBranch(startX, startY, startZ, heading, lengthSteps) {
    let x = startX, y = startY, z = startZ;
    let yaw = heading;
    let pitch = (rng() - 0.5) * 0.22;

    for (let s = 0; s < lengthSteps; s++) {
      const r = 2.4 + Math.sin(s * 0.55) * 0.55;
      carveEllipsoid(x, y + r * 0.85, z, r, r * 1.15, r, y);

      yaw += (rng() - 0.5) * 0.6;
      pitch = Math.max(-0.26, Math.min(0.26, pitch + (rng() - 0.5) * 0.16));
      x += Math.cos(yaw) * 2.3;
      z += Math.sin(yaw) * 2.3;
      y = Math.max(4.5, Math.min(31.0, y + Math.sin(pitch) * 1.5));

      if (x < 9 || x > SIZE_X - 10 || z < 9 || z > SIZE_Z - 10) break;
    }
  }

  /**
   * Sign-preserving smooth beveling around mined/blasted terrain:
   *  - NEVER breaks or deletes any voxel that still has remaining HP (fixes the bug where
   *    full-HP Stone broke alongside 1-HP Stone, and stops chaotic fireball tearing!).
   *  - Only cleans up completely disconnected mid-air 0-neighbor specks (6 air neighbors)
   *    so nothing floats in empty space.
   *  - Softens density of surviving 2- and 3-air-face Dirt/Stone corner lips so Surface Nets
   *    plus Laplacian vertex relaxation produces smooth, non-jagged walkable slopes.
   * Records every touched cell index in `touchedIndices` (when provided) for exact co-op sync.
   */
  function relaxCarvedArea(x0, x1, y0, y1, z0, z1, dirtySet, touchedIndices = null, isInitialGen = false) {
    const minX = Math.max(2, x0);
    const maxX = Math.min(SIZE_X - 3, x1);
    const minY = Math.max(2, y0);
    const maxY = Math.min(SIZE_Y - 3, y1);
    const minZ = Math.max(2, z0);
    const maxZ = Math.min(SIZE_Z - 3, z1);

    // Pass 1: During live gameplay, ONLY remove completely floating 6-air-neighbor specks
    //         (never break attached Stone/Iron/Metal or untouched Dirt!).
    //         During initial cave generation, also tidy 5-air-neighbor Dirt/Stone nubs.
    const toRemove = [];
    for (let y = minY; y <= maxY; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = minZ; z <= maxZ; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = minX; x <= maxX; x++) {
          const i = yzOff + x;
          if (density[i] <= 0) continue;
          const mat = materialType[i];
          if (mat === MAT_BEDROCK) continue;

          let airNeighbors = 0;
          if (density[i + 1] <= 0) airNeighbors++;
          if (density[i - 1] <= 0) airNeighbors++;
          if (density[i + SIZE_X] <= 0) airNeighbors++;
          if (density[i - SIZE_X] <= 0) airNeighbors++;
          if (density[i + SY_STRIDE] <= 0) airNeighbors++;
          if (density[i - SY_STRIDE] <= 0) airNeighbors++;

          if (airNeighbors === 6) {
            toRemove.push([x, z, i]);
          } else if (isInitialGen && (mat === MAT_DIRT || mat === MAT_STONE) && airNeighbors >= 5) {
            toRemove.push([x, z, i]);
          }
        }
      }
    }
    for (const [x, z, i] of toRemove) {
      density[i] = -0.35;
      hp[i] = 0;
      if (dirtySet) markChunksAround(dirtySet, x, z);
      if (touchedIndices) touchedIndices.add(i);
    }

    // Pass 2: Sign-preserving density bevel on surviving Dirt/Stone corner lips (never changes HP!)
    for (let y = minY; y <= maxY; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = minZ; z <= maxZ; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = minX; x <= maxX; x++) {
          const i = yzOff + x;
          if (density[i] <= 0) continue;
          const mat = materialType[i];
          if (mat !== MAT_DIRT && mat !== MAT_STONE) continue;

          let airNeighbors = 0;
          if (density[i + 1] <= 0) airNeighbors++;
          if (density[i - 1] <= 0) airNeighbors++;
          if (density[i + SIZE_X] <= 0) airNeighbors++;
          if (density[i - SIZE_X] <= 0) airNeighbors++;
          if (density[i + SY_STRIDE] <= 0) airNeighbors++;
          if (density[i - SY_STRIDE] <= 0) airNeighbors++;

          if (airNeighbors >= 3 && density[i] > 0.24) {
            density[i] = 0.24;
            if (dirtySet) markChunksAround(dirtySet, x, z);
            if (touchedIndices) touchedIndices.add(i);
          } else if (airNeighbors === 2 && density[i] > 0.52) {
            density[i] = 0.52;
            if (dirtySet) markChunksAround(dirtySet, x, z);
            if (touchedIndices) touchedIndices.add(i);
          }
        }
      }
    }
  }

  // =========================================================================
  // 1. MASSIVE CAVERNS (up to 3x larger) + SMALL COZY CAVES
  // =========================================================================
  const centerX = Math.floor(SIZE_X / 2);
  const centerZ = Math.floor(SIZE_Z / 2);
  const spawnFloorY = 16.0;

  // Grand Central Spawn Cavern (~20m wide, vaulted 11m ceiling)
  carveEllipsoid(centerX, spawnFloorY + 7.2, centerZ, 13.5, 10.5, 13.5, spawnFloorY);

  const rooms = [
    { x: centerX, z: centerZ, floorY: spawnFloorY, rx: 13.5, ry: 10.5, rz: 13.5, kind: 'hub' },
  ];

  // Mix of 4 Colossal Mega-Caverns (3x bigger!), 5 Medium Halls, and 6 Small Cozy Caves
  const roomSpecs = [
    // 4 Colossal Caverns (huge vaulted POIs!)
    { kind: 'colossal', rx: [16, 21], rz: [16, 21], ry: [12, 16], minY: 6.5, maxY: 13.0, spacing: 32 },
    { kind: 'colossal', rx: [15, 20], rz: [15, 20], ry: [12, 15], minY: 16.0, maxY: 22.0, spacing: 32 },
    { kind: 'colossal', rx: [16, 21], rz: [15, 20], ry: [12, 16], minY: 9.0, maxY: 17.0, spacing: 32 },
    { kind: 'colossal', rx: [14, 19], rz: [14, 19], ry: [11, 15], minY: 20.0, maxY: 25.0, spacing: 30 },
    // 5 Medium Chambers
    { kind: 'medium', rx: [8, 12], rz: [8, 12], ry: [7, 10], minY: 6.0, maxY: 12.0, spacing: 22 },
    { kind: 'medium', rx: [8, 12], rz: [8, 12], ry: [7, 10], minY: 15.0, maxY: 21.0, spacing: 22 },
    { kind: 'medium', rx: [8, 11], rz: [8, 11], ry: [7, 9], minY: 22.0, maxY: 28.0, spacing: 22 },
    { kind: 'medium', rx: [9, 12], rz: [8, 11], ry: [7, 10], minY: 11.0, maxY: 18.0, spacing: 22 },
    { kind: 'medium', rx: [8, 11], rz: [8, 11], ry: [7, 9], minY: 7.0, maxY: 14.0, spacing: 22 },
    // 6 Small Cozy Caves (intimate contrast!)
    { kind: 'small', rx: [4.2, 6], rz: [4.2, 6], ry: [4.5, 6], minY: 8.0, maxY: 26.0, spacing: 15 },
    { kind: 'small', rx: [4.0, 5.8], rz: [4.0, 5.8], ry: [4.5, 6], minY: 6.0, maxY: 24.0, spacing: 15 },
    { kind: 'small', rx: [4.2, 6], rz: [4.2, 6], ry: [4.5, 6], minY: 12.0, maxY: 28.0, spacing: 15 },
    { kind: 'small', rx: [4.0, 5.5], rz: [4.0, 5.5], ry: [4.2, 5.5], minY: 7.0, maxY: 20.0, spacing: 15 },
    { kind: 'small', rx: [4.2, 6], rz: [4.2, 6], ry: [4.5, 6], minY: 14.0, maxY: 28.0, spacing: 15 },
    { kind: 'small', rx: [4.0, 5.8], rz: [4.0, 5.8], ry: [4.5, 6], minY: 8.0, maxY: 24.0, spacing: 15 },
  ];

  for (const spec of roomSpecs) {
    for (let attempt = 0; attempt < 55; attempt++) {
      const rx = spec.rx[0] + rng() * (spec.rx[1] - spec.rx[0]);
      const rz = spec.rz[0] + rng() * (spec.rz[1] - spec.rz[0]);
      const ry = spec.ry[0] + rng() * (spec.ry[1] - spec.ry[0]);
      const margin = Math.ceil(Math.max(rx, rz)) + 5;
      if (margin * 2 >= SIZE_X - 4) continue;

      const x = margin + rng() * (SIZE_X - margin * 2);
      const z = margin + rng() * (SIZE_Z - margin * 2);
      if (rooms.some((r) => Math.hypot(r.x - x, r.z - z) < spec.spacing)) continue;

      const floorY = Math.min(SIZE_Y - ry - 6, spec.minY + rng() * (spec.maxY - spec.minY));
      carveEllipsoid(x, floorY + ry * 0.72, z, rx, ry, rz, floorY);

      // Organic cave formations inside colossal & medium chambers
      if (spec.kind === 'colossal') {
        // Massive cave columns & terraced rock formations
        const colCount = 2 + Math.floor(rng() * 2);
        for (let c = 0; c < colCount; c++) {
          const ang = (c / colCount) * Math.PI * 2 + rng() * 0.9;
          const dist = rx * (0.42 + rng() * 0.22);
          addEllipsoid(
            x + Math.cos(ang) * dist,
            floorY + ry * 0.65,
            z + Math.sin(ang) * dist,
            2.3 + rng() * 1.1,
            ry * 0.95,
            2.3 + rng() * 1.1
          );
        }
      } else if (spec.kind === 'medium' && rng() < 0.6) {
        addEllipsoid(x + (rng() - 0.5) * 3, floorY + ry * 0.6, z + (rng() - 0.5) * 3, 2.0, ry * 0.9, 2.0);
      }

      rooms.push({ x, z, floorY, rx, ry, rz, kind: spec.kind });
      break;
    }
  }

  // Connect all chambers via spanning tree + 6 exploration loops (varied wide & tight tunnels)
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
    const isSmall = rooms[i].kind === 'small';
    carveWindingTunnel(best, rooms[i], isSmall ? 2.4 : 3.4, isSmall ? 3.0 : 4.0);
  }
  for (let i = 0; i < 6 && rooms.length >= 4; i++) {
    const a = rooms[Math.floor(rng() * rooms.length)];
    const b = rooms[Math.floor(rng() * rooms.length)];
    if (a !== b) carveWindingTunnel(a, b, 2.8, 3.4);
  }

  // Natural meandering worm tunnels off random chambers
  for (let b = 0; b < 6 && rooms.length > 2; b++) {
    const src = rooms[1 + Math.floor(rng() * (rooms.length - 1))];
    carveWormBranch(src.x, src.floorY, src.z, rng() * Math.PI * 2, 8 + Math.floor(rng() * 6));
  }

  // 2. Smooth the natural organic cave rock BEFORE stamping architectural structures & platforms!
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

  // =========================================================================
  // 3. NATURAL MATERIAL DISTRIBUTION (75% Stone, 25% Large Dirt, Rare Small Iron)
  // =========================================================================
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
          if (Math.sqrt(dx * dx + dyz2) <= 1.0 + cellNoise(x, y, z, seed + 211 + mat * 31) * warpAmp) {
            setMaterial(x, y, z, mat);
          }
        }
      }
    }
  }

  // ~16 LARGE sweeping Dirt banks (~25% of world volume, 1 bordering the central cavern)
  const dirtAng = rng() * Math.PI * 2;
  paintMaterialEllipsoid(
    centerX + Math.cos(dirtAng) * 16,
    spawnFloorY + 3,
    centerZ + Math.sin(dirtAng) * 16,
    15, 11, 15,
    MAT_DIRT,
    0.22
  );
  const dirtCenters = [[centerX + Math.cos(dirtAng) * 16, centerZ + Math.sin(dirtAng) * 16]];
  for (let attempt = 0; attempt < 90 && dirtCenters.length < 16; attempt++) {
    const rPick = rooms[1 + Math.floor(rng() * (rooms.length - 1))];
    const dx = rPick.x + (rng() - 0.5) * 16;
    const dz = rPick.z + (rng() - 0.5) * 16;
    if (dirtCenters.some((p) => Math.hypot(p[0] - dx, p[1] - dz) < 22)) continue;
    dirtCenters.push([dx, dz]);
    paintMaterialEllipsoid(
      dx,
      rPick.floorY + 3,
      dz,
      12 + rng() * 6,
      9 + rng() * 4,
      12 + rng() * 6,
      MAT_DIRT,
      0.22
    );
  }

  // Collect surface spots for rare, small Iron ore veins
  const surfaceSpots = [];
  const nearSpawnSpots = [];
  for (let y = 5; y <= SIZE_Y - 6; y += 3) {
    const yOff = y * SY_STRIDE;
    for (let z = 8; z <= SIZE_Z - 9; z += 3) {
      const yzOff = yOff + z * SIZE_X;
      for (let x = 8; x <= SIZE_X - 9; x += 3) {
        const i = yzOff + x;
        if (density[i] <= 0) continue;
        if (
          density[i + 1] <= 0 || density[i - 1] <= 0 ||
          density[i + SIZE_X] <= 0 || density[i - SIZE_X] <= 0 ||
          density[i + SY_STRIDE] <= 0 || density[i - SY_STRIDE] <= 0
        ) {
          const dSpawn = Math.hypot(x - centerX, z - centerZ);
          if (dSpawn >= 9 && dSpawn <= 18) nearSpawnSpots.push([x, y, z]);
          else if (dSpawn > 18) surfaceSpots.push([x, y, z]);
        }
      }
    }
  }

  const ironCenters = [];
  if (nearSpawnSpots.length > 0) {
    const pick = nearSpawnSpots[Math.floor(rng() * nearSpawnSpots.length)];
    ironCenters.push(pick);
    paintMaterialEllipsoid(pick[0], pick[1], pick[2], 1.65, 1.5, 1.65, MAT_IRON, 0.16);
  }
  for (let attempt = 0; attempt < 120 && ironCenters.length < 13 && surfaceSpots.length > 0; attempt++) {
    const pick = surfaceSpots[Math.floor(rng() * surfaceSpots.length)];
    if (ironCenters.some((p) => Math.hypot(p[0] - pick[0], p[1] - pick[1], p[2] - pick[2]) < 19)) continue;
    ironCenters.push(pick);
    const r = 1.4 + rng() * 0.55;
    paintMaterialEllipsoid(pick[0], pick[1], pick[2], r, r * 0.9, r, MAT_IRON, 0.16);
  }

  // =========================================================================
  // 4. AREAS OF INTEREST: METAL PLATFORMS (~10x PLAYER SIZE) + NATURAL TORCHES
  // =========================================================================
  // Player diameter ≈ 0.76m -> 10x player size ≈ 7.6m (11x11 voxels at 0.72m = 7.9m x 7.9m!)
  const naturalTorches = [];
  const platformRooms = rooms.filter((r) => r.kind === 'colossal' || r.kind === 'hub');

  function buildMetalPlatform(cx, floorY, cz, deckHeightOffset, halfSpan = 5) {
    const py = Math.round(floorY + deckHeightOffset);
    const px = Math.round(cx);
    const pz = Math.round(cz);
    const yBase = Math.max(3, Math.round(floorY) - 2);

    // Clear generous headroom directly above the metal platform deck
    fillBox(px - halfSpan, py + 1, pz - halfSpan, px + halfSpan, py + 6, pz + halfSpan, -0.85);

    // Stamp 2-voxel-thick riveted Metal Sheet platform deck (~7.9m x 7.9m)
    fillBox(px - halfSpan, py - 1, pz - halfSpan, px + halfSpan, py, pz + halfSpan, 0.95, MAT_METAL_SHEET);

    // 4 sturdy Metal Sheet corner support legs reaching down into the cavern floor
    const corners = [
      [px - halfSpan + 1, pz - halfSpan + 1],
      [px + halfSpan - 1, pz - halfSpan + 1],
      [px - halfSpan + 1, pz + halfSpan - 1],
      [px + halfSpan - 1, pz + halfSpan - 1],
    ];
    for (const [lx, lz] of corners) {
      fillBox(lx, yBase, lz, lx + 1, py - 1, lz + 1, 0.95, MAT_METAL_SHEET);
    }

    // Add a stepped stone ramp/stairs up onto one edge if the platform is elevated above floorY
    if (deckHeightOffset >= 2) {
      const rampDir = rng() < 0.5 ? 1 : -1;
      for (let step = 0; step <= deckHeightOffset; step++) {
        const sy = Math.round(floorY) + step;
        const sx = px + rampDir * (halfSpan + 1 + (deckHeightOffset - step) * 2);
        fillBox(sx - 1, yBase, pz - 2, sx + 1, sy, pz + 2, 0.92, MAT_STONE);
        fillBox(sx - 1, sy + 1, pz - 2, sx + 1, sy + 5, pz + 2, -0.85);
      }
    }

    // Place a naturally spawned pick-upable torch seated flush on the metal deck surface!
    const tx = gridToWorldX(px + (rng() - 0.5) * 2.5);
    const tz = gridToWorldZ(pz + (rng() - 0.5) * 2.5);
    const ty = gridToWorldY(py + 0.53) + 0.22;
    naturalTorches.push({
      tid: `nat_torch_${naturalTorches.length}`,
      pos: new THREE.Vector3(tx, ty, tz),
    });
  }

  // Place 1 elevated Metal Platform inside each colossal cavern + 1 overlooking the hub cavern!
  for (let i = 0; i < platformRooms.length && naturalTorches.length < 5; i++) {
    const r = platformRooms[i];
    if (r.kind === 'hub') {
      // Cantilevered metal deck tucked on one side of the central cavern so players spot a POI early
      const ang = dirtAng + Math.PI;
      const mx = r.x + Math.cos(ang) * 7.5;
      const mz = r.z + Math.sin(ang) * 7.5;
      buildMetalPlatform(mx, r.floorY, mz, 2, 5);
    } else {
      const elevate = 2 + Math.floor(rng() * 4); // 2..5 voxels raised above the giant cavern floor!
      buildMetalPlatform(r.x, r.floorY, r.z, elevate, 5);
    }
  }

  // =========================================================================
  // 5. MANY CUT-STONE STRUCTURES CARVED INTO THE TERRAIN (Built Ruins!)
  // =========================================================================
  function buildCutStoneBunker(cx, floorY, cz, facingAxis) {
    // Rectangular stone room cutting right into a cavern wall with a crisp framed doorway
    const x = Math.round(cx);
    const y = Math.round(floorY);
    const z = Math.round(cz);
    const hw = 5, hd = 5, h = 6;

    // Outer solid stone shell cutting cleanly into cave rock
    fillBox(x - hw - 1, y - 1, z - hd - 1, x + hw + 1, y + h + 1, z + hd + 1, 0.95, MAT_STONE);
    // Crisp flat-walled hollow interior
    fillBox(x - hw, y + 1, z - hd, x + hw, y + h, z + hd, -0.88);
    // Cut wide front doorway (and optional side archways) opening into the cavern
    if (facingAxis === 'x') {
      fillBox(x - hw - 2, y + 1, z - 2, x + hw + 2, y + 4, z + 2, -0.88);
    } else {
      fillBox(x - 2, y + 1, z - hd - 2, x + 2, y + 4, z + hd + 2, -0.88);
    }
  }

  function buildStoneArchway(cx, floorY, cz, axis) {
    const x = Math.round(cx);
    const y = Math.round(floorY);
    const z = Math.round(cz);
    if (axis === 'x') {
      // Pillars along Z, opening through X
      fillBox(x - 1, y - 2, z - 5, x + 1, y + 7, z - 3, 0.95, MAT_STONE);
      fillBox(x - 1, y - 2, z + 3, x + 1, y + 7, z + 5, 0.95, MAT_STONE);
      fillBox(x - 1, y + 6, z - 5, x + 1, y + 8, z + 5, 0.95, MAT_STONE); // Heavy stone lintel
      fillBox(x - 2, y + 1, z - 2, x + 2, y + 5, z + 2, -0.88);          // Crisp walkway opening
      fillBox(x - 2, y - 1, z - 4, x + 2, y, z + 4, 0.95, MAT_STONE);    // Flagstone threshold
    } else {
      fillBox(x - 5, y - 2, z - 1, x - 3, y + 7, z + 1, 0.95, MAT_STONE);
      fillBox(x + 3, y - 2, z - 1, x + 5, y + 7, z + 1, 0.95, MAT_STONE);
      fillBox(x - 5, y + 6, z - 1, x + 5, y + 8, z + 1, 0.95, MAT_STONE);
      fillBox(x - 2, y + 1, z - 2, x + 2, y + 5, z + 2, -0.88);
      fillBox(x - 4, y - 1, z - 2, x + 4, y, z + 2, 0.95, MAT_STONE);
    }
  }

  function buildStoneColonnade(cx, floorY, cz, axis) {
    // Cut-stone raised walkway flanked by squared architectural pillars
    const x = Math.round(cx);
    const y = Math.round(floorY);
    const z = Math.round(cz);
    for (let s = -8; s <= 8; s += 4) {
      if (axis === 'x') {
        fillBox(x + s - 1, y - 2, z - 4, x + s, y + 7, z - 3, 0.95, MAT_STONE);
        fillBox(x + s - 1, y - 2, z + 3, x + s, y + 7, z + 4, 0.95, MAT_STONE);
      } else {
        fillBox(x - 4, y - 2, z + s - 1, x - 3, y + 7, z + s, 0.95, MAT_STONE);
        fillBox(x + 3, y - 2, z + s - 1, x + 4, y + 7, z + s, 0.95, MAT_STONE);
      }
    }
    if (axis === 'x') {
      fillBox(x - 9, y - 1, z - 3, x + 9, y, z + 3, 0.95, MAT_STONE);
      fillBox(x - 9, y + 1, z - 2, x + 9, y + 5, z + 2, -0.88);
    } else {
      fillBox(x - 3, y - 1, z - 9, x + 3, y, z + 9, 0.95, MAT_STONE);
      fillBox(x - 2, y + 1, z - 9, x + 2, y + 5, z + 9, -0.88);
    }
  }

  function buildStoneBridge(cx, floorY, cz, axis) {
    // Elevated cut-stone bridge spanning across a large chamber with parapet curbs & piers
    const x = Math.round(cx);
    const y = Math.round(floorY) + 4;
    const z = Math.round(cz);
    const yBase = Math.max(3, Math.round(floorY) - 2);

    if (axis === 'x') {
      fillBox(x - 11, y - 1, z - 2, x + 11, y, z + 2, 0.95, MAT_STONE);
      fillBox(x - 11, y + 1, z - 2, x + 11, y + 5, z + 2, -0.88);
      // Support piers
      fillBox(x - 6, yBase, z - 2, x - 5, y - 1, z + 2, 0.95, MAT_STONE);
      fillBox(x + 5, yBase, z - 2, x + 6, y - 1, z + 2, 0.95, MAT_STONE);
    } else {
      fillBox(x - 2, y - 1, z - 11, x + 2, y, z + 11, 0.95, MAT_STONE);
      fillBox(x - 2, y + 1, z - 11, x + 2, y + 5, z + 11, -0.88);
      fillBox(x - 2, yBase, z - 6, x + 2, y - 1, z - 5, 0.95, MAT_STONE);
      fillBox(x - 2, yBase, z + 5, x + 2, y - 1, z + 6, 0.95, MAT_STONE);
    }
  }

  // Stamp many built stone structures across the hub, colossal caverns, and medium chambers!
  // 1) Framed archway right at one side of the starting cavern
  buildStoneArchway(centerX + 8, spawnFloorY, centerZ, 'x');
  buildStoneArchway(centerX, spawnFloorY, centerZ - 8, 'z');

  // 2) Cut-stone bunkers, colonnades, bridges, and arches across the rest of the chambers
  for (let i = 1; i < rooms.length; i++) {
    const r = rooms[i];
    const axis = rng() < 0.5 ? 'x' : 'z';

    if (r.kind === 'colossal') {
      // Every colossal cavern gets an embedded stone bunker on its perimeter + an archway or bridge
      const ang = rng() * Math.PI * 2;
      const bx = r.x + Math.cos(ang) * (r.rx * 0.82);
      const bz = r.z + Math.sin(ang) * (r.rz * 0.82);
      buildCutStoneBunker(bx, r.floorY, bz, Math.abs(Math.cos(ang)) > Math.abs(Math.sin(ang)) ? 'x' : 'z');

      if (rng() < 0.55) {
        buildStoneBridge(r.x + (rng() - 0.5) * 6, r.floorY, r.z + (rng() - 0.5) * 6, axis);
      } else {
        buildStoneColonnade(r.x + (rng() - 0.5) * 6, r.floorY, r.z + (rng() - 0.5) * 6, axis);
      }
    } else if (r.kind === 'medium') {
      const roll = rng();
      if (roll < 0.45) {
        // Cut a ruined stone bunker directly into the chamber wall
        const ang = rng() * Math.PI * 2;
        buildCutStoneBunker(
          r.x + Math.cos(ang) * (r.rx * 0.78),
          r.floorY,
          r.z + Math.sin(ang) * (r.rz * 0.78),
          axis
        );
      } else if (roll < 0.75) {
        buildStoneColonnade(r.x, r.floorY, r.z, axis);
      } else {
        buildStoneArchway(r.x, r.floorY, r.z, axis);
      }
    } else if (r.kind === 'small' && rng() < 0.5) {
      buildStoneArchway(r.x, r.floorY, r.z, axis);
    }
  }

  // Keep central spawn circle clear & open for all 4 players
  carveEllipsoid(centerX, spawnFloorY + 3.5, centerZ, 5.2, 4.5, 5.2, spawnFloorY);

  // 6. Indestructible outer bedrock shell, initial floater cleanup & crisp surface separation
  for (let y = 0; y < SIZE_Y; y++) {
    const yOff = y * SY_STRIDE;
    const yEdge = y <= 1 || y >= SIZE_Y - 2;
    for (let z = 0; z < SIZE_Z; z++) {
      const yzOff = yOff + z * SIZE_X;
      const zEdge = z <= 1 || z >= SIZE_Z - 2;
      for (let x = 0; x < SIZE_X; x++) {
        const i = yzOff + x;
        if (yEdge || zEdge || x <= 1 || x >= SIZE_X - 2) {
          density[i] = 1.0;
          materialType[i] = MAT_BEDROCK;
          hp[i] = MAT_MAX_HP[MAT_BEDROCK];
        } else if (Math.abs(density[i]) < 0.06) {
          // Eliminate fuzzy near-zero phantom values so visual mesh and collision agree 100%
          density[i] = density[i] > 0 ? 0.08 : -0.08;
        }
      }
    }
  }
  relaxCarvedArea(2, SIZE_X - 3, 2, SIZE_Y - 3, 2, SIZE_Z - 3, null, null, true);

  /**
   * Updates the smoothed invisible `collisionDensity` field inside [x0..x1, y0..y1, z0..z1]:
   *  - Averages terrain across 2 fast passes so sharp mined lips & tiny 1-voxel floor dimples
   *    become silky continuous surfaces for player collision.
   *  - Convex-safe (NEVER creates invisible ghost walls in open tunnels/doorways!).
   *  - Preserves riveted Metal Sheet platforms and thin 1-voxel stone bridges solidly.
   */
  const _colScratch = new Float32Array(totalCells);

  function updateCollisionField(x0, x1, y0, y1, z0, z1) {
    const minX = Math.max(2, x0);
    const maxX = Math.min(SIZE_X - 3, x1);
    const minY = Math.max(2, y0);
    const maxY = Math.min(SIZE_Y - 3, y1);
    const minZ = Math.max(2, z0);
    const maxZ = Math.min(SIZE_Z - 3, z1);

    // Reset only the local dirty region from raw density (outer ring stays already-smoothed)
    for (let y = minY; y <= maxY; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = minZ; z <= maxZ; z++) {
        const yzOff = yOff + z * SIZE_X;
        for (let x = minX; x <= maxX; x++) {
          const i = yzOff + x;
          collisionDensity[i] = density[i];
        }
      }
    }

    // 2 smooth averaging passes
    for (let pass = 0; pass < 2; pass++) {
      for (let y = minY; y <= maxY; y++) {
        const yOff = y * SY_STRIDE;
        for (let z = minZ; z <= maxZ; z++) {
          const yzOff = yOff + z * SIZE_X;
          for (let x = minX; x <= maxX; x++) {
            const i = yzOff + x;
            const raw = density[i];
            const mat = materialType[i];

            // Keep Bedrock and riveted Metal Sheet platforms crisp & unblurred
            if (mat === MAT_BEDROCK || mat === MAT_METAL_SHEET) {
              _colScratch[i] = raw;
              continue;
            }

            // Skip deep interior solid rock / deep empty air far from surfaces for speed
            const cur = collisionDensity[i];
            const nx1 = collisionDensity[i + 1];
            const nx0 = collisionDensity[i - 1];
            const nz1 = collisionDensity[i + SIZE_X];
            const nz0 = collisionDensity[i - SIZE_X];
            const ny1 = collisionDensity[i + SY_STRIDE];
            const ny0 = collisionDensity[i - SY_STRIDE];

            if (
              cur > 0.96 && nx1 > 0.96 && nx0 > 0.96 &&
              nz1 > 0.96 && nz0 > 0.96 && ny1 > 0.96 && ny0 > 0.96
            ) {
              _colScratch[i] = cur;
              continue;
            }
            if (
              cur < -0.96 && nx1 < -0.96 && nx0 < -0.96 &&
              nz1 < -0.96 && nz0 < -0.96 && ny1 < -0.96 && ny0 < -0.96
            ) {
              _colScratch[i] = cur;
              continue;
            }

            const avg = (cur * 2.0 + nx1 + nx0 + nz1 + nz0 + ny1 + ny0) * 0.125;

            if (raw <= 0) {
              // Visually open air: ONLY bridge tiny 1-voxel floor dimples surrounded on >=3 sides
              // by solid floor with rock underneath and air above; everywhere else stay strictly air
              // so tunnels & doorways NEVER grow invisible ghost walls!
              let horizSolid = 0;
              if (density[i + 1] > 0) horizSolid++;
              if (density[i - 1] > 0) horizSolid++;
              if (density[i + SIZE_X] > 0) horizSolid++;
              if (density[i - SIZE_X] > 0) horizSolid++;

              const isTinyFloorDimple =
                horizSolid >= 3 &&
                density[i - SY_STRIDE] > 0 &&
                density[i + SY_STRIDE] <= 0;

              _colScratch[i] = isTinyFloorDimple ? Math.min(0.28, avg) : Math.min(-0.02, avg);
            } else {
              // Solid rock: protect thin 1-voxel stone bridges from blurring into air,
              // while rounding protruding wall/floor lips smoothly!
              const isThinBridge = density[i + SY_STRIDE] <= 0 && density[i - SY_STRIDE] <= 0;
              if (isThinBridge) {
                _colScratch[i] = Math.max(0.14, avg);
              } else {
                _colScratch[i] = avg;
              }
            }
          }
        }
      }

      // Copy pass results back into collisionDensity
      for (let y = minY; y <= maxY; y++) {
        const yOff = y * SY_STRIDE;
        for (let z = minZ; z <= maxZ; z++) {
          const yzOff = yOff + z * SIZE_X;
          for (let x = minX; x <= maxX; x++) {
            const i = yzOff + x;
            collisionDensity[i] = _colScratch[i];
          }
        }
      }
    }
  }

  // Build initial smoothed invisible collision field for the whole cave
  collisionDensity.set(density);
  updateCollisionField(2, SIZE_X - 3, 2, SIZE_Y - 3, 2, SIZE_Z - 3);

  // --- Continuous Density Sampling & Analytic Surface Normal ---
  function sampleField(field, wx, wy, wz) {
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

    const c00 = field[i000] + (field[i000 + 1] - field[i000]) * fx;
    const c10 = field[i010] + (field[i010 + 1] - field[i010]) * fx;
    const c01 = field[i001] + (field[i001 + 1] - field[i001]) * fx;
    const c11 = field[i011] + (field[i011 + 1] - field[i011]) * fx;

    const c0 = c00 + (c10 - c00) * fy;
    const c1 = c01 + (c11 - c01) * fy;

    return c0 + (c1 - c0) * fz;
  }

  function sampleDensity(wx, wy, wz) {
    return sampleField(density, wx, wy, wz);
  }

  function sampleCollisionDensity(wx, wy, wz) {
    return sampleField(collisionDensity, wx, wy, wz);
  }

  function sampleFieldNormal(field, wx, wy, wz, eps, out = new THREE.Vector3()) {
    const nx = sampleField(field, wx - eps, wy, wz) - sampleField(field, wx + eps, wy, wz);
    const ny = sampleField(field, wx, wy - eps, wz) - sampleField(field, wx, wy + eps, wz);
    const nz = sampleField(field, wx, wy, wz - eps) - sampleField(field, wx, wy, wz + eps);
    out.set(nx, ny, nz);
    const len = out.length();
    if (len > 1e-5) out.divideScalar(len);
    else out.set(0, 1, 0);
    return out;
  }

  function sampleAirNormal(wx, wy, wz, out = new THREE.Vector3()) {
    return sampleFieldNormal(density, wx, wy, wz, 0.18, out);
  }

  function sampleCollisionNormal(wx, wy, wz, out = new THREE.Vector3()) {
    // Slightly wider gradient step (0.24m) yields silky smooth, lip-free slide normals!
    return sampleFieldNormal(collisionDensity, wx, wy, wz, 0.24, out);
  }

  // --- Chunked Per-Material Surface Nets Mesher (Progressive Background Build!) ---
  const group = new THREE.Group();
  group.name = 'CaveSurfaceNetsGroup';

  const terrainMaterials = createTerrainMaterials();
  const chunksX = Math.ceil((SIZE_X - 1) / CHUNK_SIZE);
  const chunksZ = Math.ceil((SIZE_Z - 1) / CHUNK_SIZE);
  const chunkGroups = new Array(chunksX * chunksZ).fill(null);
  const chunkBuilt = new Uint8Array(chunksX * chunksZ);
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

    // Keep Metal Sheet surfaces dead-flat architectural; slight facet variation on organic rock
    const hasMetal =
      materialType[i0] === MAT_METAL_SHEET || materialType[i1] === MAT_METAL_SHEET ||
      materialType[i2] === MAT_METAL_SHEET || materialType[i3] === MAT_METAL_SHEET;
    const amp = hasMetal ? 0.0 : 0.012;

    const nx = amp ? cellNoise(cx, cy, cz, seed + 41) * amp : 0;
    const ny = amp ? cellNoise(cx, cy, cz, seed + 53) * (amp * 0.8) : 0;
    const nz = amp ? cellNoise(cx, cy, cz, seed + 67) * amp : 0;

    return [
      gridToWorldX(cx + lx) + nx,
      gridToWorldY(cy + ly) + ny,
      gridToWorldZ(cz + lz) + nz,
      hasMetal ? 1 : 0, // Flag: index 3 = 1 keeps Metal Sheets crisp & un-relaxed
    ];
  }

  /**
   * Computes a Laplacian-relaxed Surface Nets vertex by blending each organic dual-cell vertex
   * 36% toward the average of its adjacent 6 cardinal surface dual-cell vertices.
   * Eliminates sharp diagonal bowtie pinches & raised fins seamlessly across chunk boundaries!
   */
  function relaxDualVertex(cx, cy, cz, getRawVert) {
    const base = getRawVert(cx, cy, cz);
    if (!base) return null;
    if (base[3] === 1) return base; // Keep riveted Metal Sheet decks dead-flat & crisp

    let ax = 0, ay = 0, az = 0, count = 0;
    const n0 = getRawVert(cx + 1, cy, cz); if (n0) { ax += n0[0]; ay += n0[1]; az += n0[2]; count++; }
    const n1 = getRawVert(cx - 1, cy, cz); if (n1) { ax += n1[0]; ay += n1[1]; az += n1[2]; count++; }
    const n2 = getRawVert(cx, cy + 1, cz); if (n2) { ax += n2[0]; ay += n2[1]; az += n2[2]; count++; }
    const n3 = getRawVert(cx, cy - 1, cz); if (n3) { ax += n3[0]; ay += n3[1]; az += n3[2]; count++; }
    const n4 = getRawVert(cx, cy, cz + 1); if (n4) { ax += n4[0]; ay += n4[1]; az += n4[2]; count++; }
    const n5 = getRawVert(cx, cy, cz - 1); if (n5) { ax += n5[0]; ay += n5[1]; az += n5[2]; count++; }

    if (count === 0) return base;
    const w = 0.36;
    const inv = 1 / count;
    return [
      base[0] * (1 - w) + (ax * inv) * w,
      base[1] * (1 - w) + (ay * inv) * w,
      base[2] * (1 - w) + (az * inv) * w,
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

    const uvScale = 0.40;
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
    chunkBuilt[chunkIdx] = 1;
    if (chunkGroups[chunkIdx]) {
      disposeChunkGroup(chunkGroups[chunkIdx]);
      chunkGroups[chunkIdx] = null;
    }

    const xStart = Math.max(1, chunkX * CHUNK_SIZE);
    const zStart = Math.max(1, chunkZ * CHUNK_SIZE);
    const xEnd = Math.min(SIZE_X - 2, (chunkX + 1) * CHUNK_SIZE - 1);
    const zEnd = Math.min(SIZE_Z - 2, (chunkZ + 1) * CHUNK_SIZE - 1);

    // Raw vertex cache extends 1 cell wider on each side so Laplacian relaxation stitches seamlessly across chunks
    const rxMin = xStart - 2;
    const rzMin = zStart - 2;
    const rSpanX = (xEnd + 1) - rxMin + 1;
    const rSpanZ = (zEnd + 1) - rzMin + 1;
    const rawCache = new Array(rSpanX * (SIZE_Y - 1) * rSpanZ);

    function getRawVert(cx, cy, cz) {
      if (cx < rxMin || cx > xEnd + 1 || cy < 0 || cy >= SIZE_Y - 1 || cz < rzMin || cz > zEnd + 1) {
        return computeCellVertex(cx, cy, cz);
      }
      const k = (cy * rSpanZ + (cz - rzMin)) * rSpanX + (cx - rxMin);
      let v = rawCache[k];
      if (v === undefined) {
        v = computeCellVertex(cx, cy, cz);
        rawCache[k] = v;
      }
      return v;
    }

    const cxMin = xStart - 1;
    const czMin = zStart - 1;
    const spanX = xEnd - cxMin + 1;
    const spanZ = zEnd - czMin + 1;
    const vertCache = new Array(spanX * (SIZE_Y - 1) * spanZ);

    function getVert(cx, cy, cz) {
      const k = (cy * spanZ + (cz - czMin)) * spanX + (cx - cxMin);
      let v = vertCache[k];
      if (v === undefined) {
        v = relaxDualVertex(cx, cy, cz, getRawVert);
        vertCache[k] = v;
      }
      return v;
    }

    // 5 material buckets (Bedrock, Dirt, Stone, Iron, Metal Sheet)
    const buckets = [
      { pos: [], uv: [], col: [] },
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
      } else if (mat === MAT_IRON || mat === MAT_METAL_SHEET) {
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
              const v1 = getVert(x, y, z - 1);
              const v2 = getVert(x, y, z);
              const v3 = getVert(x, y - 1, z);
              if (d0) pushQuad(v0, v1, v2, v3, x, y, z);
              else pushQuad(v0, v3, v2, v1, x + 1, y, z);
            }
          }

          if (y + 1 < SIZE_Y) {
            const dy = density[ci + SY_STRIDE] > 0;
            if (d0 !== dy) {
              const v0 = getVert(x - 1, y, z - 1);
              const v1 = getVert(x - 1, y, z);
              const v2 = getVert(x, y, z);
              const v3 = getVert(x, y, z - 1);
              if (d0) pushQuad(v0, v1, v2, v3, x, y, z);
              else pushQuad(v0, v3, v2, v1, x, y + 1, z);
            }
          }

          if (z + 1 < SIZE_Z) {
            const dz = density[ci + SIZE_X] > 0;
            if (d0 !== dz) {
              const v0 = getVert(x - 1, y - 1, z);
              const v1 = getVert(x, y - 1, z);
              const v2 = getVert(x, y, z);
              const v3 = getVert(x - 1, y, z);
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
      geo.computeBoundingSphere();

      const mesh = new THREE.Mesh(geo, terrainMaterials.byId[m]);
      mesh.userData.matId = m;
      cGroup.add(mesh);
    }

    if (cGroup.children.length > 0) {
      group.add(cGroup);
      chunkGroups[chunkIdx] = cGroup;
    }
  }

  function ensureChunkBuilt(cx, cz) {
    if (cx < 0 || cx >= chunksX || cz < 0 || cz >= chunksZ) return;
    if (!chunkBuilt[cz * chunksX + cx]) {
      buildChunk(cx, cz);
    }
  }

  /**
   * Ensures every chunk within `chunkRadius` of world position `pos` is synchronously meshed
   * so players can never outrun progressive chunk loading into invisible terrain.
   */
  function ensureChunksNear(pos, chunkRadius = 2) {
    const pcx = Math.floor(worldToGridX(pos.x) / CHUNK_SIZE);
    const pcz = Math.floor(worldToGridZ(pos.z) / CHUNK_SIZE);
    for (let dz = -chunkRadius; dz <= chunkRadius; dz++) {
      for (let dx = -chunkRadius; dx <= chunkRadius; dx++) {
        ensureChunkBuilt(pcx + dx, pcz + dz);
      }
    }
  }

  /**
   * Builds exact Surface Nets face triangle positions & perimeter edge segments
   * for the set of solid voxels `cells` that the pickaxe will strike on the next swing.
   */
  function getCellsSurfaceHighlight(cells) {
    const facePositions = [];
    const edgePositions = [];
    if (!Array.isArray(cells) || cells.length === 0) {
      return { facePositions, edgePositions };
    }

    function addHighlightQuad(v0, v1, v2, v3) {
      if (!v0 || !v1 || !v2 || !v3) return;

      // Compute outward face normal to offset by 0.012m (prevents z-fighting cleanly)
      const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
      const vx = v2[0] - v0[0], vy = v2[1] - v0[1], vz = v2[2] - v0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-5) return;
      const off = 0.014 / len;
      nx *= off; ny *= off; nz *= off;

      const p0 = [v0[0] + nx, v0[1] + ny, v0[2] + nz];
      const p1 = [v1[0] + nx, v1[1] + ny, v1[2] + nz];
      const p2 = [v2[0] + nx, v2[1] + ny, v2[2] + nz];
      const p3 = [v3[0] + nx, v3[1] + ny, v3[2] + nz];

      // Match exact shorter-diagonal triangulation used in buildChunk
      if (distSq3(v0, v2) <= distSq3(v1, v3)) {
        facePositions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      } else {
        facePositions.push(...p0, ...p1, ...p3, ...p1, ...p2, ...p3);
      }

      // Quad perimeter outline edges
      edgePositions.push(
        ...p0, ...p1,
        ...p1, ...p2,
        ...p2, ...p3,
        ...p3, ...p0
      );
    }

    // Use the exact same Laplacian-relaxed vertices as buildChunk so the highlight hugs every smoothed face!
    const getHighlightVert = (cx, cy, cz) => relaxDualVertex(cx, cy, cz, computeCellVertex);

    for (const [x, y, z] of cells) {
      if (!inInterior(x, y, z)) continue;
      const ci = idx(x, y, z);
      if (density[ci] <= 0) continue;

      if (density[ci + 1] <= 0) {
        addHighlightQuad(
          getHighlightVert(x, y - 1, z - 1),
          getHighlightVert(x, y, z - 1),
          getHighlightVert(x, y, z),
          getHighlightVert(x, y - 1, z)
        );
      }
      if (density[ci - 1] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z - 1),
          getHighlightVert(x - 1, y - 1, z),
          getHighlightVert(x - 1, y, z),
          getHighlightVert(x - 1, y, z - 1)
        );
      }
      if (density[ci + SY_STRIDE] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y, z - 1),
          getHighlightVert(x - 1, y, z),
          getHighlightVert(x, y, z),
          getHighlightVert(x, y, z - 1)
        );
      }
      if (density[ci - SY_STRIDE] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z - 1),
          getHighlightVert(x, y - 1, z - 1),
          getHighlightVert(x, y - 1, z),
          getHighlightVert(x - 1, y - 1, z)
        );
      }
      if (density[ci + SIZE_X] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z),
          getHighlightVert(x, y - 1, z),
          getHighlightVert(x, y, z),
          getHighlightVert(x - 1, y, z)
        );
      }
      if (density[ci - SIZE_X] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z - 1),
          getHighlightVert(x - 1, y, z - 1),
          getHighlightVert(x, y, z - 1),
          getHighlightVert(x, y - 1, z - 1)
        );
      }
    }

    return { facePositions, edgePositions };
  }

  function rebuildDirtyChunks(dirtySet) {
    for (const cIdx of dirtySet) {
      const cz = Math.floor(cIdx / chunksX);
      const cx = cIdx % chunksX;
      buildChunk(cx, cz);
    }
  }

  // Border width = 2 accounts for 1-ring Laplacian vertex relaxation across chunk edges
  function markChunksAround(dirtySet, gx, gz) {
    const cx = Math.floor(gx / CHUNK_SIZE);
    const cz = Math.floor(gz / CHUNK_SIZE);
    const lx = gx - cx * CHUNK_SIZE;
    const lz = gz - cz * CHUNK_SIZE;

    const minDx = lx <= 2 ? -1 : 0;
    const maxDx = lx >= CHUNK_SIZE - 3 ? 1 : 0;
    const minDz = lz <= 2 ? -1 : 0;
    const maxDz = lz >= CHUNK_SIZE - 3 ? 1 : 0;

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

  // Sort all chunks nearest-to-spawn first: build immediate 7x7 ring synchronously for instant spawn,
  // then progressively build distant chunks over the next ~15 frames with zero startup freeze!
  const spawnCX = Math.floor(centerX / CHUNK_SIZE);
  const spawnCZ = Math.floor(centerZ / CHUNK_SIZE);
  const pendingChunks = [];

  for (let cz = 0; cz < chunksZ; cz++) {
    for (let cx = 0; cx < chunksX; cx++) {
      const d = Math.hypot(cx - spawnCX, cz - spawnCZ);
      if (d <= 3.6) {
        buildChunk(cx, cz);
      } else {
        pendingChunks.push({ cx, cz, d });
      }
    }
  }
  pendingChunks.sort((a, b) => a.d - b.d);
  let pendingCursor = 0;

  function buildNextChunks(budget = 16) {
    let built = 0;
    while (pendingCursor < pendingChunks.length && built < budget) {
      const item = pendingChunks[pendingCursor++];
      if (!chunkBuilt[item.cz * chunksX + item.cx]) {
        buildChunk(item.cx, item.cz);
        built++;
      }
    }
  }

  /**
   * Returns true if solid voxel (x, y, z) has at least one exposed face adjacent to air.
   */
  function isExposedSolid(x, y, z) {
    if (!inInterior(x, y, z)) return false;
    const ci = idx(x, y, z);
    if (density[ci] <= 0 || materialType[ci] === MAT_BEDROCK) return false;
    return (
      density[ci + 1] <= 0 || density[ci - 1] <= 0 ||
      density[ci + SIZE_X] <= 0 || density[ci - SIZE_X] <= 0 ||
      density[ci + SY_STRIDE] <= 0 || density[ci - SY_STRIDE] <= 0
    );
  }

  /**
   * Checks whether the player at `origin` actually has direct line of sight to an exposed face
   * of voxel (x, y, z) (so the pickaxe NEVER targets or breaks hidden voxels behind a wall!).
   */
  const _cardinalDirs = [
    [1, 0, 0], [-1, 0, 0],
    [0, 1, 0], [0, -1, 0],
    [0, 0, 1], [0, 0, -1],
  ];
  function isVoxelVisibleFrom(x, y, z, origin) {
    const ci = idx(x, y, z);
    const wx = gridToWorldX(x);
    const wy = gridToWorldY(y);
    const wz = gridToWorldZ(z);

    // Check every exposed cardinal face of (x, y, z)
    for (let d = 0; d < 6; d++) {
      const dx = _cardinalDirs[d][0];
      const dy = _cardinalDirs[d][1];
      const dz = _cardinalDirs[d][2];
      const ni = ci + dx + dy * SY_STRIDE + dz * SIZE_X;
      if (density[ni] > 0) continue; // not exposed on this side

      // Point squarely inside the adjacent open-air cell just outside that exposed face
      const fx = wx + dx * (VX * 0.82);
      const fy = wy + dy * (VY * 0.82);
      const fz = wz + dz * (VZ * 0.82);

      // Must face toward the camera (dot(faceNormal, toCamera) > 0.02)
      const toCamX = origin.x - fx;
      const toCamY = origin.y - fy;
      const toCamZ = origin.z - fz;
      const dist = Math.hypot(toCamX, toCamY, toCamZ);
      if (dist < 0.05) return true;
      const dot = (dx * toCamX + dy * toCamY + dz * toCamZ) / dist;
      if (dot <= 0.02) continue;

      // March along line of sight from camera to the open-air face point
      let occluded = false;
      const steps = Math.max(3, Math.ceil(dist / 0.16));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const sx = origin.x + (fx - origin.x) * t;
        const sy = origin.y + (fy - origin.y) * t;
        const sz = origin.z + (fz - origin.z) * t;
        if (sampleDensity(sx, sy, sz) > 0.05) {
          occluded = true;
          break;
        }
      }
      if (!occluded) return true;
    }
    return false;
  }

  /**
   * Returns the material ID directly underfoot at world pos (for subtle footstep sound variation).
   */
  function getMaterialUnderfoot(pos) {
    const gx = Math.max(0, Math.min(SIZE_X - 1, Math.round(worldToGridX(pos.x))));
    const gy = Math.max(0, Math.min(SIZE_Y - 1, Math.round(worldToGridY(pos.y - 0.32))));
    const gz = Math.max(0, Math.min(SIZE_Z - 1, Math.round(worldToGridZ(pos.z))));
    return materialType[idx(gx, gy, gz)];
  }

  // --- Exact Visual-Mesh Raycaster + Visible Touching-Neighbor Targeting ---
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
        ensureChunkBuilt(cx, cz);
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
    // Step slightly behind the struck visual triangle into the exact front voxel
    const inX = fn ? -fn.x * 0.30 : dir.x * 0.28;
    const inY = fn ? -fn.y * 0.28 : dir.y * 0.28;
    const inZ = fn ? -fn.z * 0.30 : dir.z * 0.28;

    const probeX = p.x + inX;
    const probeY = p.y + inY;
    const probeZ = p.z + inZ;

    const gx0 = Math.round(worldToGridX(probeX));
    const gy0 = Math.round(worldToGridY(probeY));
    const gz0 = Math.round(worldToGridZ(probeZ));

    // 1. Locate the single exact primary visible exposed voxel under the crosshair
    let primary = null;
    let bestPrimaryDist = Infinity;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = gx0 + dx;
          const cy = gy0 + dy;
          const cz = gz0 + dz;
          if (!isExposedSolid(cx, cy, cz)) continue;
          if (!isVoxelVisibleFrom(cx, cy, cz, origin)) continue;

          const d = Math.hypot(
            gridToWorldX(cx) - probeX,
            gridToWorldY(cy) - probeY,
            gridToWorldZ(cz) - probeZ
          );
          if (d < bestPrimaryDist) {
            bestPrimaryDist = d;
            primary = { gx: cx, gy: cy, gz: cz, mat: materialType[idx(cx, cy, cz)] };
          }
        }
      }
    }

    if (!primary) return null;

    // Metal Sheet platforms strictly break 1 single voxel at a time
    if (primary.mat === MAT_METAL_SHEET || hit.object.userData.matId === MAT_METAL_SHEET) {
      return {
        cells: [[primary.gx, primary.gy, primary.gz]],
        hitPos: p.clone(),
      };
    }

    // 2. Gather close TOUCHING neighbors of the primary voxel that are ALSO exposed & visible!
    //    (Checks immediate 26-neighborhood touching primary, prioritizes face-touching neighbors
    //     closest to hit.point, never includes hidden back-row voxels or Metal Sheets.)
    const neighbors = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const manhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
          // Only face-touching (1) or edge-touching (2) neighbors—skip far diagonal corners (3)
          if (manhattan > 2) continue;

          const cx = primary.gx + dx;
          const cy = primary.gy + dy;
          const cz = primary.gz + dz;
          if (!isExposedSolid(cx, cy, cz)) continue;
          const mat = materialType[idx(cx, cy, cz)];
          if (mat === MAT_METAL_SHEET) continue;
          if (!isVoxelVisibleFrom(cx, cy, cz, origin)) continue;

          const d = Math.hypot(
            gridToWorldX(cx) - p.x,
            gridToWorldY(cy) - p.y,
            gridToWorldZ(cz) - p.z
          );
          // Keep tightly clustered around the exact impact point
          if (d > 1.05) continue;

          // Slight preference for face-adjacent neighbors so groups stay compact and natural
          neighbors.push({ gx: cx, gy: cy, gz: cz, score: d + (manhattan === 2 ? 0.14 : 0) });
        }
      }
    }

    neighbors.sort((a, b) => a.score - b.score);

    const cells = [[primary.gx, primary.gy, primary.gz]];
    for (let i = 0; i < Math.min(3, neighbors.length); i++) {
      cells.push([neighbors[i].gx, neighbors[i].gy, neighbors[i].gz]);
    }

    return {
      cells,
      hitPos: p.clone(),
    };
  }

  /**
   * Encodes a set of modified cell indices into a compact flat integer array
   * [idx, hp, densityScaled100, scorch, ...] for 100% exact co-op synchronization.
   */
  function encodeCellDeltas(touchedIndices) {
    const out = [];
    for (const i of touchedIndices) {
      out.push(i, hp[i], Math.round(density[i] * 100), scorch[i]);
    }
    return out;
  }

  /**
   * Applies authoritative voxel state deltas received from another player so every client
   * has the EXACT same broken/damaged voxels, crater geometry, and HP values!
   */
  function applyVoxelDeltas(flatDeltas) {
    if (!Array.isArray(flatDeltas) || flatDeltas.length < 4) {
      return { broken: [], primaryMat: MAT_STONE };
    }
    const dirty = new Set();
    const broken = [];
    let primaryMat = MAT_STONE;
    let firstMatSet = false;
    let minX = SIZE_X, maxX = 0, minY = SIZE_Y, maxY = 0, minZ = SIZE_Z, maxZ = 0;

    for (let k = 0; k + 3 < flatDeltas.length; k += 4) {
      const i = flatDeltas[k];
      const newHp = flatDeltas[k + 1];
      const newDens = flatDeltas[k + 2] / 100;
      const newScorch = flatDeltas[k + 3];
      if (i < 0 || i >= totalCells) continue;

      const mat = materialType[i];
      if (!firstMatSet && mat !== MAT_BEDROCK) {
        primaryMat = mat;
        firstMatSet = true;
      }

      const wasSolid = density[i] > 0;
      hp[i] = newHp;
      density[i] = newDens;
      scorch[i] = newScorch;

      const y = Math.floor(i / SY_STRIDE);
      const rem = i - y * SY_STRIDE;
      const z = Math.floor(rem / SIZE_X);
      const x = rem - z * SIZE_X;
      markChunksAround(dirty, x, z);

      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;

      if (wasSolid && newDens <= 0) {
        broken.push({
          x: gridToWorldX(x),
          y: gridToWorldY(y),
          z: gridToWorldZ(z),
          mat,
        });
      }
    }

    if (minX <= maxX) {
      updateCollisionField(minX - 2, maxX + 2, minY - 2, maxY + 2, minZ - 2, maxZ + 2);
    }
    rebuildDirtyChunks(dirty);
    return { broken, primaryMat };
  }

  function mineVoxels(cells) {
    if (!Array.isArray(cells) || cells.length === 0) {
      return { affected: [], broken: [], primaryMat: MAT_STONE, deltas: [] };
    }

    const dirty = new Set();
    const touched = new Set();
    const affected = [];
    const broken = [];
    let primaryMat = MAT_STONE;
    let metalDamaged = false;
    let minX = SIZE_X, maxX = 0, minY = SIZE_Y, maxY = 0, minZ = SIZE_Z, maxZ = 0;

    for (const [gx, gy, gz] of cells) {
      if (!inInterior(gx, gy, gz)) continue;
      const i = idx(gx, gy, gz);
      if (density[i] <= 0) continue;
      const mat = materialType[i];
      if (mat === MAT_BEDROCK) continue;

      if (mat === MAT_METAL_SHEET) {
        if (metalDamaged) continue;
        metalDamaged = true;
      }

      if (affected.length === 0) primaryMat = mat;

      // Strictly decrement each individual voxel's own HP by 1 (never breaks full-HP Stone early!)
      if (hp[i] > 1) {
        hp[i] -= 1;
      } else {
        hp[i] = 0;
        density[i] = -0.36;
        broken.push({
          x: gridToWorldX(gx),
          y: gridToWorldY(gy),
          z: gridToWorldZ(gz),
          mat,
        });
      }

      touched.add(i);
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
      return { affected, broken, primaryMat, deltas: [] };
    }

    if (broken.length > 0) {
      relaxCarvedArea(minX - 2, maxX + 2, minY - 2, maxY + 2, minZ - 2, maxZ + 2, dirty, touched, false);
      updateCollisionField(minX - 3, maxX + 3, minY - 3, maxY + 3, minZ - 3, maxZ + 3);
    }
    rebuildDirtyChunks(dirty);
    return { affected, broken, primaryMat, deltas: encodeCellDeltas(touched) };
  }

  /**
   * Uniform spherical fireball hit: hits EVERY non-immune voxel strictly inside `radius` by 1 HP.
   *  - Dirt (1 HP) breaks cleanly across the whole sphere.
   *  - Stone (2 HP) uniformly takes 1 hit (darkens across the sphere); 2nd fireball breaks it cleanly!
   *  - Iron & Metal Sheets are immune.
   * Returns { destroyed, deltas } so the exact voxel changes sync identically to all players.
   */
  function carveSphere(wx, wy, wz, radius = 2.78) {
    const scorchRadius = radius + 0.85;
    const minX = Math.max(2, Math.floor(worldToGridX(wx - scorchRadius - 0.6)));
    const maxX = Math.min(SIZE_X - 3, Math.ceil(worldToGridX(wx + scorchRadius + 0.6)));
    const minY = Math.max(2, Math.floor(worldToGridY(wy - scorchRadius - 0.6)));
    const maxY = Math.min(SIZE_Y - 3, Math.ceil(worldToGridY(wy + scorchRadius + 0.6)));
    const minZ = Math.max(2, Math.floor(worldToGridZ(wz - scorchRadius - 0.6)));
    const maxZ = Math.min(SIZE_Z - 3, Math.ceil(worldToGridZ(wz + scorchRadius + 0.6)));

    const dirty = new Set();
    const touched = new Set();
    const destroyed = [];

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

          if (mat === MAT_IRON || mat === MAT_METAL_SHEET || mat === MAT_BEDROCK) continue;

          if (dist <= radius && density[i] > 0) {
            if (hp[i] > 1) {
              hp[i] -= 1;
              touched.add(i);
              markChunksAround(dirty, x, z);
            } else {
              hp[i] = 0;
              // Smooth, uniform spherical cavity falloff strictly inside radius
              const normDist = dist / radius;
              const blastVal = -0.35 - (1 - normDist) * 0.55;
              if (blastVal < density[i]) density[i] = blastVal;
              touched.add(i);
              markChunksAround(dirty, x, z);
              destroyed.push({ x: cx, y: cy, z: cz, mat });
            }
          }

          if (dist <= scorchRadius && density[i] > 0) {
            const intensity = Math.round(
              Math.max(0, 1 - Math.max(0, dist - radius * 0.72) / (scorchRadius - radius * 0.72)) * 145
            );
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(165, intensity);
              touched.add(i);
              markChunksAround(dirty, x, z);
            }
          }
        }
      }
    }

    if (destroyed.length > 0) {
      relaxCarvedArea(minX - 1, maxX + 1, minY - 1, maxY + 1, minZ - 1, maxZ + 1, dirty, touched, false);
      updateCollisionField(minX - 2, maxX + 2, minY - 2, maxY + 2, minZ - 2, maxZ + 2);
    }
    rebuildDirtyChunks(dirty);
    return { destroyed, deltas: encodeCellDeltas(touched) };
  }

  const _lightNorm = new THREE.Vector3();
  function pushPointOutOfTerrain(pos, clearance = 0.28) {
    for (let iter = 0; iter < 5; iter++) {
      sampleAirNormal(pos.x, pos.y, pos.z, _lightNorm);
      const d = sampleDensity(
        pos.x - _lightNorm.x * clearance,
        pos.y - _lightNorm.y * clearance,
        pos.z - _lightNorm.z * clearance
      );
      if (d > 0.0) {
        pos.addScaledVector(_lightNorm, Math.min(0.22, d * 0.38 + 0.015));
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

  // 4 inward-facing spawn points inside the Grand Central Cavern
  const spawnRadius = 1.85;
  const spawnPoints = [];
  for (let s = 0; s < 4; s++) {
    const ang = (s / 4) * Math.PI * 2 + Math.PI * 0.25;
    const wx = gridToWorldX(centerX) + Math.cos(ang) * spawnRadius;
    const wz = gridToWorldZ(centerZ) + Math.sin(ang) * spawnRadius;
    const wy = findFloorY(wx, wz, gridToWorldY(spawnFloorY + 4));
    const yawToCenter = Math.atan2(wx - gridToWorldX(centerX), wz - gridToWorldZ(centerZ));
    spawnPoints.push({ pos: new THREE.Vector3(wx, wy, wz), yaw: yawToCenter });
  }

  // --- Smoothed Invisible Collision-Net Capsule Collision (Lip-Free & Ghost-Free!) ---
  const _n = new THREE.Vector3();
  const _sc = new THREE.Vector3();
  const VISUAL_MARGIN = 0.0;

  function hasWalkableSupport(pos) {
    const footR = 0.38;
    sampleCollisionNormal(pos.x, pos.y + footR, pos.z, _n);
    if (_n.y < WALKABLE_NORMAL_Y) return false;
    const d = sampleCollisionDensity(
      pos.x - _n.x * footR,
      pos.y + footR - _n.y * footR - 0.08,
      pos.z - _n.z * footR
    );
    return d > -0.02;
  }

  const _jumpNorm = new THREE.Vector3();
  const JUMP_OFFSETS = [
    [0, 0], [0.28, 0], [-0.28, 0], [0, 0.28], [0, -0.28],
  ];
  function canJumpOffTerrain(pos) {
    const maxProbeDepth = 0.44;
    const step = 0.07;

    for (let p = 0; p < JUMP_OFFSETS.length; p++) {
      const px = pos.x + JUMP_OFFSETS[p][0];
      const pz = pos.z + JUMP_OFFSETS[p][1];

      for (let depth = 0.0; depth <= maxProbeDepth; depth += step) {
        const py = pos.y - depth;
        if (sampleCollisionDensity(px, py, pz) > 0.0) {
          sampleCollisionNormal(px, py + 0.10, pz, _jumpNorm);
          if (_jumpNorm.y >= WALKABLE_NORMAL_Y) return true;
          break;
        }
      }
    }
    return false;
  }

  function resolvePlayerCapsule(pos, vel, wasGrounded) {
    let grounded = false;
    let groundNormalY = 1.0;

    // 1. Torso & Head spheres collide against smoothed invisible collision field
    const upperSpheres = [
      { yOff: 0.92, r: 0.41 },
      { yOff: 1.50, r: 0.44 },
    ];
    for (let iter = 0; iter < 4; iter++) {
      for (const s of upperSpheres) {
        _sc.set(pos.x, pos.y + s.yOff, pos.z);
        sampleCollisionNormal(_sc.x, _sc.y, _sc.z, _n);
        const pen = sampleCollisionDensity(_sc.x - _n.x * s.r, _sc.y - _n.y * s.r, _sc.z - _n.z * s.r) - VISUAL_MARGIN;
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

    // 2. Foot sphere glides smoothly over averaged floor dimples & rounded rock lips
    const footR = 0.38;
    for (let iter = 0; iter < 4; iter++) {
      _sc.set(pos.x, pos.y + footR, pos.z);
      sampleCollisionNormal(_sc.x, _sc.y, _sc.z, _n);
      const pen = sampleCollisionDensity(_sc.x - _n.x * footR, _sc.y - _n.y * footR, _sc.z - _n.z * footR) - VISUAL_MARGIN;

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

    // 3. Smooth downhill ground-snap along the averaged collision surface
    const horizSpeed = Math.hypot(vel.x, vel.z);
    if (!grounded && wasGrounded && vel.y <= 0.15 && horizSpeed > 0.06) {
      const maxSnap = 0.22;
      sampleCollisionNormal(pos.x, pos.y + footR, pos.z, _n);
      if (_n.y >= WALKABLE_NORMAL_Y) {
        const footAt = (y) => sampleCollisionDensity(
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
    naturalTorches,
    buildNextChunks,
    ensureChunksNear,
    getCellsSurfaceHighlight,
    getMaterialUnderfoot,
    raycastMineCone,
    mineVoxels,
    carveSphere,
    applyVoxelDeltas,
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
