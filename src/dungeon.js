import * as THREE from 'three';
import { createTerrainMaterials } from './textures.js?v=8';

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
 * Fast seeded PRNG (Mulberry32) so all 4 players generate the exact same vertical dungeon.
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

// Tall multi-tier subterranean world (~89m x 47m x 89m) for a full 4-layer vertical descent!
export const VX = 0.72;
export const VY = 0.64;
export const VZ = 0.72;

const SIZE_X = 124;
const SIZE_Y = 74;
const SIZE_Z = 124;
const CHUNK_SIZE = 8;

// Walkable slope cutoff: player only slips on angles steeper than 65 degrees
export const WALKABLE_NORMAL_Y = Math.cos((65 * Math.PI) / 180);

// Terrain Materials
export const MAT_BEDROCK = 0;
export const MAT_DIRT = 1;        // 1 hit from pickaxe or fireball spell
export const MAT_STONE = 2;       // 2 hits from pickaxe or fireball spell
export const MAT_IRON = 3;        // 4 hits from pickaxe, immune to fireball spell
export const MAT_METAL_SHEET = 4; // 4 hits from pickaxe, 1 voxel at a time, immune to fireball spell
export const MAT_COAL = 5;        // 3 hits from pickaxe, immune to fireball spell

const MAT_MAX_HP = {
  [MAT_BEDROCK]: 255,
  [MAT_DIRT]: 1,
  [MAT_STONE]: 2,
  [MAT_IRON]: 4,
  [MAT_METAL_SHEET]: 4,
  [MAT_COAL]: 3,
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
 * Generates a deep 4-tier vertical cave expedition:
 *  - Tier 0 (Top): Upper Spawn Cavern
 *  - Tier 1 (Upper-Mid): Large caverns + small pockets linked via curving, undulating descending caves
 *  - Tier 2 (Lower-Mid): Second deeper layer of caverns reached by winding downward caves
 *  - Tier 3 (Bottom): Colossal Mega-Cavern housing a grand open pillared Arena
 *
 * Includes buried Iron ore patches inside terrain, large overlapping open Stone structures,
 * and large Metal Platform complexes inserted LAST so nothing overwrites metal.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  const totalCells = SIZE_X * SIZE_Y * SIZE_Z;
  const density = new Float32Array(totalCells).fill(1.0);
  const collisionDensity = new Float32Array(totalCells).fill(1.0);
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

  function fillCylinderY(cx, y0, y1, cz, radius, val, mat = null) {
    const ix0 = Math.max(2, Math.floor(cx - radius));
    const ix1 = Math.min(SIZE_X - 3, Math.ceil(cx + radius));
    const iy0 = Math.max(2, Math.floor(Math.min(y0, y1)));
    const iy1 = Math.min(SIZE_Y - 3, Math.ceil(Math.max(y0, y1)));
    const iz0 = Math.max(2, Math.floor(cz - radius));
    const iz1 = Math.min(SIZE_Z - 3, Math.ceil(cz + radius));
    const r2 = radius * radius;

    for (let y = iy0; y <= iy1; y++) {
      const yOff = y * SY_STRIDE;
      for (let z = iz0; z <= iz1; z++) {
        const dz = z - cz;
        const yzOff = yOff + z * SIZE_X;
        for (let x = ix0; x <= ix1; x++) {
          const dx = x - cx;
          if (dx * dx + dz * dz <= r2) {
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
  }

  /**
   * Carves a strongly curving S-bend / corkscrew cave with random vertical undulations
   * (dips, rises, varied width) so caves never feel like straight corridors!
   */
  function carveCurvingCave(r0, r1, baseWidth = 3.1, baseHeight = 3.8) {
    const dx = r1.x - r0.x;
    const dz = r1.z - r0.z;
    const horizLen = Math.max(1, Math.hypot(dx, dz));
    const perpX = -dz / horizLen;
    const perpZ = dx / horizLen;

    // Alternating lateral S-curve control points + random verticality wave
    const sideSign = rng() < 0.5 ? 1 : -1;
    const bend1 = (11 + rng() * 14) * sideSign;
    const bend2 = -(10 + rng() * 14) * sideSign;
    const vertWave1 = (rng() - 0.5) * 6.5;
    const vertWave2 = (rng() - 0.5) * 6.5;

    const p0 = { x: r0.x, y: r0.floorY, z: r0.z };
    const p1 = {
      x: Math.max(8, Math.min(SIZE_X - 9, r0.x + dx * 0.33 + perpX * bend1)),
      y: Math.max(4.5, Math.min(SIZE_Y - 10, r0.floorY + (r1.floorY - r0.floorY) * 0.30 + vertWave1)),
      z: Math.max(8, Math.min(SIZE_Z - 9, r0.z + dz * 0.33 + perpZ * bend1)),
    };
    const p2 = {
      x: Math.max(8, Math.min(SIZE_X - 9, r0.x + dx * 0.67 + perpX * bend2)),
      y: Math.max(4.5, Math.min(SIZE_Y - 10, r0.floorY + (r1.floorY - r0.floorY) * 0.72 + vertWave2)),
      z: Math.max(8, Math.min(SIZE_Z - 9, r0.z + dz * 0.67 + perpZ * bend2)),
    };
    const p3 = { x: r1.x, y: r1.floorY, z: r1.z };

    // Estimate arc length along cubic Bezier so carving steps are always continuous
    const approxArc =
      Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) +
      Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z) +
      Math.hypot(p3.x - p2.x, p3.y - p2.y, p3.z - p2.z);

    const steps = Math.max(22, Math.ceil(approxArc * 0.85));
    const phase = rng() * Math.PI * 2;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const omt2 = omt * omt;
      const t2 = t * t;

      const x = omt2 * omt * p0.x + 3 * omt2 * t * p1.x + 3 * omt * t2 * p2.x + t2 * t * p3.x;
      const z = omt2 * omt * p0.z + 3 * omt2 * t * p1.z + 3 * omt * t2 * p2.z + t2 * t * p3.z;
      let floorY = omt2 * omt * p0.y + 3 * omt2 * t * p1.y + 3 * omt * t2 * p2.y + t2 * t * p3.y;

      // Extra organic vertical ripple along the middle of the tunnel (fades smoothly to 0 at endpoints)
      const midEnvelope = Math.sin(t * Math.PI);
      floorY += Math.sin(t * Math.PI * 3.5 + phase) * 1.45 * midEnvelope;

      // Organic width/height breathing so caves squeeze and open up naturally
      const wMod = 1.0 + Math.sin(t * Math.PI * 4.0 + phase) * 0.22;
      const hMod = 1.0 + Math.cos(t * Math.PI * 3.0 + phase) * 0.16;

      carveEllipsoid(
        x,
        floorY + baseHeight * hMod * 0.72,
        z,
        baseWidth * wMod,
        baseHeight * hMod,
        baseWidth * wMod,
        floorY
      );
    }
  }

  /**
   * Carves a meandering, curving organic side-cave branch with strong twists and verticality.
   */
  function carveWormBranch(startX, startY, startZ, heading, lengthSteps, trendDown = -0.15) {
    let x = startX, y = startY, z = startZ;
    let yaw = heading;
    let yawVel = (rng() < 0.5 ? 1 : -1) * (0.20 + rng() * 0.22);
    let pitch = trendDown;

    for (let s = 0; s < lengthSteps; s++) {
      const r = 2.4 + Math.sin(s * 0.65) * 0.7;
      carveEllipsoid(x, y + r * 0.9, z, r, r * 1.2, r, y);

      yawVel += (rng() - 0.5) * 0.28;
      yawVel = Math.max(-0.55, Math.min(0.55, yawVel));
      yaw += yawVel;
      pitch = Math.max(-0.42, Math.min(0.32, pitch + (rng() - 0.5) * 0.28));

      x += Math.cos(yaw) * 2.1;
      z += Math.sin(yaw) * 2.1;
      y = Math.max(5.5, Math.min(SIZE_Y - 11, y + Math.sin(pitch) * 1.8));

      if (x < 9 || x > SIZE_X - 10 || z < 9 || z > SIZE_Z - 10) break;
    }
  }

  function relaxCarvedArea(x0, x1, y0, y1, z0, z1, dirtySet, touchedIndices = null, isInitialGen = false) {
    const minX = Math.max(2, x0);
    const maxX = Math.min(SIZE_X - 3, x1);
    const minY = Math.max(2, y0);
    const maxY = Math.min(SIZE_Y - 3, y1);
    const minZ = Math.max(2, z0);
    const maxZ = Math.min(SIZE_Z - 3, z1);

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
  // 1. MULTI-TIER VERTICAL DESCENT GENERATION
  //    Tier 0 (Top): Spawn Cavern (y = 58)
  //    Tier 1 (Upper-Mid): 4 Large Caverns + 2 Small Caves (y = 41..47)
  //    Tier 2 (Lower-Mid): 4 Large Caverns + 2 Small Caves (y = 23..30)
  //    Tier 3 (Bottom): Colossal Mega-Cavern Arena (y = 4.5, ceiling y = 21)
  // =========================================================================
  const centerX = Math.floor(SIZE_X / 2);
  const centerZ = Math.floor(SIZE_Z / 2);
  const spawnFloorY = 58.0;

  // TIER 0: Top Spawn Cavern
  const spawnRoom = {
    x: centerX,
    z: centerZ,
    floorY: spawnFloorY,
    rx: 12.0,
    ry: 8.5,
    rz: 12.0,
    tier: 0,
    kind: 'spawn',
  };
  carveEllipsoid(spawnRoom.x, spawnRoom.floorY + 5.8, spawnRoom.z, spawnRoom.rx, spawnRoom.ry, spawnRoom.rz, spawnRoom.floorY);

  // Helper to place a ring of rooms for a vertical tier
  function generateTierRooms(tier, countLarge, countSmall, yMin, yMax, ringDistMin, ringDistMax) {
    const tierRooms = [];
    const baseAngle = rng() * Math.PI * 2;

    for (let i = 0; i < countLarge; i++) {
      const ang = baseAngle + (i / countLarge) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const dist = ringDistMin + rng() * (ringDistMax - ringDistMin);
      const rx = 13.5 + rng() * 5.0;
      const rz = 13.5 + rng() * 5.0;
      const ry = 9.0 + rng() * 3.5;
      const margin = Math.ceil(Math.max(rx, rz)) + 5;
      const x = Math.max(margin, Math.min(SIZE_X - margin, centerX + Math.cos(ang) * dist));
      const z = Math.max(margin, Math.min(SIZE_Z - margin, centerZ + Math.sin(ang) * dist));
      const floorY = yMin + rng() * (yMax - yMin);

      carveEllipsoid(x, floorY + ry * 0.72, z, rx, ry, rz, floorY);

      // Organic cave columns in some large caverns
      if (rng() < 0.55) {
        const colAng = rng() * Math.PI * 2;
        addEllipsoid(
          x + Math.cos(colAng) * (rx * 0.45),
          floorY + ry * 0.65,
          z + Math.sin(colAng) * (rz * 0.45),
          2.2 + rng() * 0.9,
          ry * 0.95,
          2.2 + rng() * 0.9
        );
      }

      tierRooms.push({ x, z, floorY, rx, ry, rz, tier, kind: 'large' });
    }

    for (let i = 0; i < countSmall; i++) {
      const ang = baseAngle + ((i + 0.5) / countSmall) * Math.PI * 2 + (rng() - 0.5) * 0.6;
      const dist = 16 + rng() * 28;
      const rx = 4.6 + rng() * 2.2;
      const rz = 4.6 + rng() * 2.2;
      const ry = 4.5 + rng() * 1.8;
      const margin = 12;
      const x = Math.max(margin, Math.min(SIZE_X - margin, centerX + Math.cos(ang) * dist));
      const z = Math.max(margin, Math.min(SIZE_Z - margin, centerZ + Math.sin(ang) * dist));
      const floorY = yMin + rng() * (yMax - yMin);

      carveEllipsoid(x, floorY + ry * 0.75, z, rx, ry, rz, floorY);
      tierRooms.push({ x, z, floorY, rx, ry, rz, tier, kind: 'small' });
    }

    return tierRooms;
  }

  // TIER 1 (Upper-Mid Level): 4 Large Caverns + 2 Small Caves
  const tier1Rooms = generateTierRooms(1, 4, 2, 41.0, 47.0, 26, 40);

  // TIER 2 (Lower-Mid Level): 4 Large Caverns + 2 Small Caves
  const tier2Rooms = generateTierRooms(2, 4, 2, 23.0, 30.0, 24, 42);

  // TIER 3 (Bottom): COLOSSAL MEGA-CAVERN ARENA (~58m wide dome across the bottom!)
  const arenaFloorY = 4.5;
  const arenaRoom = {
    x: centerX + (rng() - 0.5) * 8,
    z: centerZ + (rng() - 0.5) * 8,
    floorY: arenaFloorY,
    rx: 34.0,
    ry: 16.5,
    rz: 34.0,
    tier: 3,
    kind: 'arena',
  };
  carveEllipsoid(arenaRoom.x, arenaFloorY + 9.5, arenaRoom.z, arenaRoom.rx, arenaRoom.ry, arenaRoom.rz, arenaFloorY);
  // Carve 3 dramatic domed alcove wings around the mega-cavern for grand scale
  for (let w = 0; w < 3; w++) {
    const a = (w / 3) * Math.PI * 2 + rng() * 0.5;
    carveEllipsoid(
      arenaRoom.x + Math.cos(a) * 26,
      arenaFloorY + 7.5,
      arenaRoom.z + Math.sin(a) * 26,
      14.0, 11.5, 14.0,
      arenaFloorY
    );
  }

  const allRooms = [spawnRoom, ...tier1Rooms, ...tier2Rooms, arenaRoom];

  // --- Connect Tiers With Curving, Vertical Descending Caves ---
  const t1Large = tier1Rooms.filter((r) => r.kind === 'large');
  const t2Large = tier2Rooms.filter((r) => r.kind === 'large');

  // Spawn -> 3 curving downward caves into Tier 1 large caverns
  for (let i = 0; i < Math.min(3, t1Large.length); i++) {
    carveCurvingCave(spawnRoom, t1Large[i], 3.1, 3.8);
  }
  // Connect Tier 1 rooms horizontally with curving caves + attach small caves
  for (let i = 0; i < t1Large.length; i++) {
    const next = t1Large[(i + 1) % t1Large.length];
    carveCurvingCave(t1Large[i], next, 2.9, 3.5);
  }
  for (const small of tier1Rooms.filter((r) => r.kind === 'small')) {
    const target = t1Large[Math.floor(rng() * t1Large.length)];
    carveCurvingCave(target, small, 2.3, 3.0);
  }

  // Tier 1 -> Tier 2: 4 curving descending caves linking Tier 1 down into Tier 2!
  for (let i = 0; i < t2Large.length; i++) {
    const parent = t1Large[i % t1Large.length];
    carveCurvingCave(parent, t2Large[i], 3.2, 3.8);
    // Occasional cross-link between different Tier 1 & Tier 2 chambers
    if (i % 2 === 0) {
      const altParent = t1Large[(i + 1) % t1Large.length];
      carveCurvingCave(altParent, t2Large[i], 2.7, 3.3);
    }
  }
  // Connect Tier 2 rooms horizontally + small caves
  for (let i = 0; i < t2Large.length; i++) {
    const next = t2Large[(i + 1) % t2Large.length];
    carveCurvingCave(t2Large[i], next, 3.0, 3.6);
  }
  for (const small of tier2Rooms.filter((r) => r.kind === 'small')) {
    const target = t2Large[Math.floor(rng() * t2Large.length)];
    carveCurvingCave(target, small, 2.3, 3.0);
  }

  // Tier 2 -> Tier 3 Bottom Mega-Cavern Arena: 3 dramatic curving descending passages
  // aimed cleanly through open bays between the 8 arena pillars (avoiding balconies & metal overlook)!
  const arenaOpenBayAngles = [
    (5.5 / 8) * Math.PI * 2, // NNW open bay
    (6.5 / 8) * Math.PI * 2, // NNE open bay
    (3.5 / 8) * Math.PI * 2, // WSW open bay (sweeps beneath the West Arena Balcony!)
  ];
  for (let i = 0; i < Math.min(3, t2Large.length); i++) {
    const src = t2Large[i];
    const bayAng = arenaOpenBayAngles[i];
    const arenaEntry = {
      x: arenaRoom.x + Math.cos(bayAng) * 18.0,
      z: arenaRoom.z + Math.sin(bayAng) * 18.0,
      floorY: arenaFloorY,
    };
    carveCurvingCave(src, arenaEntry, 3.6, 4.4);
  }

  // Extra meandering worm branches off Tier 1 & Tier 2 chambers for winding dead-ends & exploration
  for (let b = 0; b < 6; b++) {
    const pool = b < 3 ? tier1Rooms : tier2Rooms;
    const src = pool[Math.floor(rng() * pool.length)];
    carveWormBranch(src.x, src.floorY, src.z, rng() * Math.PI * 2, 8 + Math.floor(rng() * 5), -0.18);
  }

  // 2. Smooth natural cave rock BEFORE stamping architectural structures & metal platforms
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
  // 3. NATURAL MATERIAL DISTRIBUTION
  //    - Stone (~75% base), Large Dirt Banks (~25%)
  //    - Iron ore veins generated INSIDE SOLID TERRAIN (not forced onto cavern walls!)
  // =========================================================================
  function paintMaterialEllipsoid(cx, cy, cz, rx, ry, rz, mat, warpAmp = 0.20, solidOnly = false) {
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
      const yOff = y * SY_STRIDE;
      for (let z = z0; z <= z1; z++) {
        const dz = (z - cz) * invRz;
        const dyz2 = dy2 + dz * dz;
        const yzOff = yOff + z * SIZE_X;
        for (let x = x0; x <= x1; x++) {
          const i = yzOff + x;
          if (solidOnly && density[i] <= 0) continue;
          const dx = (x - cx) * invRx;
          if (Math.sqrt(dx * dx + dyz2) <= 1.0 + cellNoise(x, y, z, seed + 211 + mat * 31) * warpAmp) {
            materialType[i] = mat;
            hp[i] = MAT_MAX_HP[mat];
          }
        }
      }
    }
  }

  // ~18 LARGE sweeping Dirt banks (~25% of world) across all tiers, 1 bordering Spawn
  const dirtAng = rng() * Math.PI * 2;
  paintMaterialEllipsoid(
    centerX + Math.cos(dirtAng) * 14,
    spawnFloorY + 2,
    centerZ + Math.sin(dirtAng) * 14,
    13, 10, 13,
    MAT_DIRT,
    0.22
  );
  for (let d = 0; d < 17; d++) {
    const dx = 14 + rng() * (SIZE_X - 28);
    const dy = 7 + rng() * (SIZE_Y - 16);
    const dz = 14 + rng() * (SIZE_Z - 28);
    paintMaterialEllipsoid(
      dx, dy, dz,
      11 + rng() * 6,
      8 + rng() * 5,
      11 + rng() * 6,
      MAT_DIRT,
      0.22
    );
  }

  // Generate ~22 small Iron ore patches BURIED INSIDE SOLID TERRAIN across all depths
  // (Not forced onto exposed cave faces—players discover veins by digging or blasting into walls!)
  const ironCenters = [];
  for (let attempt = 0; attempt < 240 && ironCenters.length < 22; attempt++) {
    const ix = 8 + Math.floor(rng() * (SIZE_X - 16));
    const iy = 5 + Math.floor(rng() * (SIZE_Y - 12));
    const iz = 8 + Math.floor(rng() * (SIZE_Z - 16));
    // Must be buried inside genuinely solid rock (not floating in open cavern air)
    if (density[idx(ix, iy, iz)] < 0.65) continue;
    if (ironCenters.some((p) => Math.hypot(p[0] - ix, p[1] - iy, p[2] - iz) < 13)) continue;

    ironCenters.push([ix, iy, iz]);
    const r = 1.5 + rng() * 0.7;
    paintMaterialEllipsoid(ix, iy, iz, r, r * 0.9, r, MAT_IRON, 0.16, true);
  }

  // Generate ~24 small Coal ore patches BURIED INSIDE SOLID TERRAIN (spawns similarly to Iron)
  const coalCenters = [];
  for (let attempt = 0; attempt < 260 && coalCenters.length < 24; attempt++) {
    const cx = 8 + Math.floor(rng() * (SIZE_X - 16));
    const cy = 5 + Math.floor(rng() * (SIZE_Y - 12));
    const cz = 8 + Math.floor(rng() * (SIZE_Z - 16));
    if (density[idx(cx, cy, cz)] < 0.65) continue;
    if (coalCenters.some((p) => Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) < 12)) continue;
    if (ironCenters.some((p) => Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) < 6)) continue;

    coalCenters.push([cx, cy, cz]);
    const r = 1.6 + rng() * 0.75;
    paintMaterialEllipsoid(cx, cy, cz, r, r * 0.9, r, MAT_COAL, 0.18, true);
  }

  // =========================================================================
  // 4. LARGER, OPEN, INTERSECTING STONE STRUCTURES (Stamped BEFORE Metal!)
  //    Structures intentionally overlap/combine inside caverns to form larger ruined complexes!
  // =========================================================================

  /**
   * Large open-sided pillared Stone Cloister / Pavilion (16x16 footprint, 9 voxels tall).
   * Open archways on all 4 sides let intersecting cloisters merge into huge combined halls!
   */
  function buildStoneCloister(cx, floorY, cz, hw = 8, hd = 8, h = 9) {
    const x = Math.round(cx), y = Math.round(floorY), z = Math.round(cz);
    const yBase = Math.max(3, y - 3);

    // Solid flagstone base foundation reaching into terrain below
    fillBox(x - hw, yBase, z - hd, x + hw, y, z + hd, 0.95, MAT_STONE);
    // Open interior hall space
    fillBox(x - hw + 1, y + 1, z - hd + 1, x + hw - 1, y + h - 1, z + hd - 1, -0.88);
    // Heavy vaulted stone roof cornice (leaving open central skylight/atrium cutout!)
    fillBox(x - hw, y + h, z - hd, x + hw, y + h + 1, z + hd, 0.95, MAT_STONE);
    fillBox(x - hw + 4, y + h - 1, z - hd + 4, x + hw - 4, y + h + 2, z + hd - 4, -0.88);

    // 4 massive corner stone piers + mid-span archway columns (wide open sides!)
    const pxList = [x - hw, x + hw - 1];
    const pzList = [z - hd, z + hd - 1];
    for (const px of pxList) {
      for (const pz of pzList) {
        fillBox(px, yBase, pz, px + 1, y + h, pz + 1, 0.95, MAT_STONE);
      }
    }
    // Wide open arched cutouts on all 4 sides
    fillBox(x - hw - 1, y + 1, z - 3, x + hw + 1, y + h - 2, z + 3, -0.88);
    fillBox(x - 3, y + 1, z - hd - 1, x + 3, y + h - 2, z + hd + 1, -0.88);
  }

  /**
   * Larger 2-story open Stone Sanctum / Ruined Keep cutting into cave rock,
   * with an upper stone mezzanine balcony & wide side openings that merge with nearby ruins.
   */
  function buildStoneSanctum(cx, floorY, cz, axis) {
    const x = Math.round(cx), y = Math.round(floorY), z = Math.round(cz);
    const hw = 7, hd = 7, h = 11;
    const yBase = Math.max(3, y - 3);

    // Outer shell
    fillBox(x - hw - 1, yBase, z - hd - 1, x + hw + 1, y + h + 1, z + hd + 1, 0.95, MAT_STONE);
    // Tall hollow interior
    fillBox(x - hw, y + 1, z - hd, x + hw, y + h, z + hd, -0.88);

    // Wide open portals on 3 sides so overlapping structures combine openly!
    fillBox(x - hw - 2, y + 1, z - 3, x + hw + 2, y + 6, z + 3, -0.88);
    if (axis === 'x') {
      fillBox(x - 3, y + 1, z - hd - 2, x + 3, y + 6, z + hd + 2, -0.88);
    } else {
      fillBox(x - 3, y + 1, z - hd - 2, x + 3, y + 6, z, -0.88);
    }

    // Internal upper mezzanine gallery ledge around the back wall + stepped ramp up
    fillBox(x - hw, y + 5, z - hd, x + hw, y + 5, z - hd + 3, 0.95, MAT_STONE);
    for (let s = 0; s <= 4; s++) {
      fillBox(x - hw + 1, y + 1, z - hd + 4 + s * 2, x - hw + 3, y + 5 - s, z - hd + 5 + s * 2, 0.95, MAT_STONE);
    }
  }

  /**
   * Grand Elevated Stone Viaduct / Multi-Arch Bridge spanning ~28 voxels across huge caverns.
   */
  function buildGrandStoneBridge(cx, floorY, cz, axis, elevOffset = 5) {
    const x = Math.round(cx), y = Math.round(floorY) + elevOffset, z = Math.round(cz);
    const yBase = Math.max(3, Math.round(floorY) - 3);
    const span = 14;

    if (axis === 'x') {
      // Deck + open headroom
      fillBox(x - span, y - 1, z - 3, x + span, y, z + 3, 0.95, MAT_STONE);
      fillBox(x - span, y + 1, z - 3, x + span, y + 6, z + 3, -0.88);
      // 3 grand piers with open arches underneath
      for (const ox of [-9, 0, 9]) {
        fillBox(x + ox - 1, yBase, z - 3, x + ox + 1, y - 1, z + 3, 0.95, MAT_STONE);
      }
    } else {
      fillBox(x - 3, y - 1, z - span, x + 3, y, z + span, 0.95, MAT_STONE);
      fillBox(x - 3, y + 1, z - span, x + 3, y + 6, z + span, -0.88);
      for (const oz of [-9, 0, 9]) {
        fillBox(x - 3, yBase, z + oz - 1, x + 3, y - 1, z + oz + 1, 0.95, MAT_STONE);
      }
    }
  }

  /**
   * Wide monumental cut-stone stepped staircase ascending out of a cavern floor.
   */
  function buildStoneStaircase(cx, floorY, cz, dirX, dirZ, stepsCount = 7) {
    const x = Math.round(cx), y = Math.round(floorY), z = Math.round(cz);
    const yBase = Math.max(3, y - 2);
    for (let s = 0; s < stepsCount; s++) {
      const sx = x + dirX * s * 2;
      const sz = z + dirZ * s * 2;
      const sy = y + s;
      if (dirX !== 0) {
        fillBox(sx - 1, yBase, sz - 3, sx + 1, sy, sz + 3, 0.95, MAT_STONE);
        fillBox(sx - 1, sy + 1, sz - 3, sx + 1, sy + 6, sz + 3, -0.88);
      } else {
        fillBox(sx - 3, yBase, sz - 1, sx + 3, sy, sz + 1, 0.95, MAT_STONE);
        fillBox(sx - 3, sy + 1, sz - 1, sx + 3, sy + 6, sz + 1, -0.88);
      }
    }
  }

  // Stamp grand Stone Ruins on Spawn, Tier 1, and Tier 2 (deliberately overlapping open structures!)
  const chestCandidates = [];
  buildStoneCloister(centerX + 8, spawnFloorY, centerZ, 6, 6, 7);
  // 1 closed chest inside the Spawn Cloister so players see one near the start!
  chestCandidates.push({ gx: centerX + 9, gy: spawnFloorY + 3, gz: centerZ + 1 });

  for (const r of [...tier1Rooms, ...tier2Rooms]) {
    if (r.kind !== 'large') continue;
    const axis = rng() < 0.5 ? 'x' : 'z';

    // Combine 2 intersecting open stone structures inside each large cavern for rich combined ruins!
    buildStoneCloister(r.x - 3, r.floorY, r.z - 2, 8, 8, 9);
    // Place a closed chest inside the Stone Cloister / Sanctum POI floor
    chestCandidates.push({
      gx: r.x - 3 + (rng() - 0.5) * 5,
      gy: r.floorY + 4,
      gz: r.z - 2 + (rng() - 0.5) * 5,
    });

    const comboRoll = rng();
    if (comboRoll < 0.45) {
      // Intersect a second shifted Cloister + Grand Bridge right across it!
      buildStoneCloister(r.x + 6, r.floorY, r.z + 5, 7, 7, 8);
      buildGrandStoneBridge(r.x, r.floorY, r.z, axis, 5);
    } else if (comboRoll < 0.80) {
      // Intersect a 2-story Stone Sanctum + monumental staircase!
      buildStoneSanctum(r.x + 6, r.floorY, r.z - 4, axis);
      buildStoneStaircase(r.x - 6, r.floorY, r.z + 6, axis === 'x' ? 1 : 0, axis === 'x' ? 0 : 1, 6);
    } else {
      // Twin intersecting Grand Bridges forming an elevated stone cross-overpass!
      buildGrandStoneBridge(r.x, r.floorY, r.z, 'x', 5);
      buildGrandStoneBridge(r.x, r.floorY, r.z, 'z', 5);
    }
  }

  // =========================================================================
  // 5. BOTTOM MEGA-CAVERN GRAND OPEN ARENA (Tier 3!)
  // =========================================================================
  const naturalTorches = [];
  const ax = Math.round(arenaRoom.x);
  const ay = Math.round(arenaFloorY);
  const az = Math.round(arenaRoom.z);

  // Huge open circular flagstone Arena Floor (~30m diameter open space!)
  fillCylinderY(ax, ay - 2, ay, az, 21, 0.95, MAT_STONE);
  fillCylinderY(ax, ay + 1, ay + 14, az, 20, -0.88); // Guarantee massive open arena volume!

  // Raised low circular central stone dais (~8m wide, easy 1-step jump up)
  fillCylinderY(ax, ay, ay + 1, az, 6, 0.95, MAT_STONE);

  // Ring of 8 towering open Stone Arena Pillars + High Perimeter Arch Ring (very open architecture!)
  const ringR = 19.5;
  for (let p = 0; p < 8; p++) {
    const ang = (p / 8) * Math.PI * 2;
    const px = Math.round(ax + Math.cos(ang) * ringR);
    const pz = Math.round(az + Math.sin(ang) * ringR);

    // Tall squared stone column (leaves ~10m wide open bays between every pillar!)
    fillBox(px - 1, ay - 2, pz - 1, px + 1, ay + 12, pz + 1, 0.95, MAT_STONE);
    // Flared capital / arch crown at the top
    fillBox(px - 2, ay + 11, pz - 2, px + 2, ay + 13, pz + 2, 0.95, MAT_STONE);
  }

  // Two opposing open elevated Stone Spectator Balconies overlooking the Arena with wide access stairs
  for (const side of [-1, 1]) {
    const bx = ax + side * 22;
    fillBox(bx - 4, ay + 5, az - 10, bx + 4, ay + 6, az + 10, 0.95, MAT_STONE);
    fillBox(bx - 4, ay + 7, az - 10, bx + 4, ay + 12, az + 10, -0.88);
    // Symmetric support piers beneath balcony
    fillBox(bx - 1, ay - 2, az - 9, bx + 1, ay + 4, az - 7, 0.95, MAT_STONE);
    fillBox(bx - 1, ay - 2, az + 7, bx + 1, ay + 4, az + 9, 0.95, MAT_STONE);
    // Wide stone stairs starting on the Arena floor (az - 20) and ascending smoothly UP onto the balcony edge (az - 10)
    buildStoneStaircase(bx - side * 2, ay, az - 20, 0, 1, 6);
  }

  // Plant 2 glowing natural torches on opposite sides of the grand Arena so it glows like a landmark!
  for (const side of [-1, 1]) {
    const tx = gridToWorldX(ax + side * 12);
    const tz = gridToWorldZ(az);
    const ty = gridToWorldY(ay + 0.53) + 0.22;
    naturalTorches.push({
      tid: `nat_torch_${naturalTorches.length}`,
      pos: new THREE.Vector3(tx, ty, tz),
    });
  }
  // Place closed chests on the Bottom Mega-Cavern Arena central dais & East balcony
  chestCandidates.push({ gx: ax, gy: ay + 5, gz: az });
  chestCandidates.push({ gx: ax + 22, gy: ay + 10, gz: az });

  // Generate visible Iron ore veins embedded right along the outer rock edges of the Bottom Mega-Cavern Arena!
  for (let v = 0; v < 8; v++) {
    const ang = (v / 8) * Math.PI * 2 + 0.22 + (rng() - 0.5) * 0.18;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const probeY = Math.min(SIZE_Y - 6, ay + 2);
    // March outward from outside the 8-pillar ring (r=23) until hitting the Arena's natural outer rock wall
    for (let r = 23; r <= 44; r += 1) {
      const gx = Math.round(ax + cosA * r);
      const gz = Math.round(az + sinA * r);
      if (gx < 4 || gx > SIZE_X - 5 || gz < 4 || gz > SIZE_Z - 5) break;
      if (density[idx(gx, probeY, gz)] > 0.15) {
        // Skip if this edge spot is part of the stone balconies directly East/West
        if (Math.abs(gx - ax) >= 18 && Math.abs(gx - ax) <= 26 && Math.abs(gz - az) <= 11) break;
        const veinY = ay + 1.5 + rng() * 2.2;
        paintMaterialEllipsoid(gx, veinY, gz, 2.4, 2.0, 2.4, MAT_IRON, 0.22, true);
        break;
      }
    }
  }

  // Generate visible Coal ore veins embedded along the outer rock edges of the Bottom Mega-Cavern Arena!
  for (let v = 0; v < 8; v++) {
    const ang = (v / 8) * Math.PI * 2 + 0.61 + (rng() - 0.5) * 0.16;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const probeY = Math.min(SIZE_Y - 6, ay + 2);
    for (let r = 23; r <= 44; r += 1) {
      const gx = Math.round(ax + cosA * r);
      const gz = Math.round(az + sinA * r);
      if (gx < 4 || gx > SIZE_X - 5 || gz < 4 || gz > SIZE_Z - 5) break;
      if (density[idx(gx, probeY, gz)] > 0.15) {
        if (Math.abs(gx - ax) >= 18 && Math.abs(gx - ax) <= 26 && Math.abs(gz - az) <= 11) break;
        const veinY = ay + 1.4 + rng() * 2.2;
        paintMaterialEllipsoid(gx, veinY, gz, 2.5, 2.0, 2.5, MAT_COAL, 0.22, true);
        break;
      }
    }
  }

  // =========================================================================
  // 6. LARGE METAL PLATFORMS & CATWALK COMPLEXES — STAMPED ABSOLUTELY LAST!!
  //    (Guarantees stone structures NEVER replace or carve into metal platforms!)
  // =========================================================================
  function buildMetalComplex(cx, floorY, cz, deckOffset = 3, halfSpan = 6, addCatwalk = true) {
    const px = Math.round(cx);
    const py = Math.round(floorY + deckOffset);
    const pz = Math.round(cz);
    const yBase = Math.max(3, Math.round(floorY) - 3);

    // Clear generous headroom directly above the metal deck
    fillBox(px - halfSpan, py + 1, pz - halfSpan, px + halfSpan, py + 7, pz + halfSpan, -0.88);

    // Main large riveted Metal Sheet deck (~9.4m x 9.4m — 12x+ player size!)
    fillBox(px - halfSpan, py - 1, pz - halfSpan, px + halfSpan, py, pz + halfSpan, 0.95, MAT_METAL_SHEET);

    // 4 heavy riveted Metal support columns down to floor
    const legs = [
      [px - halfSpan + 1, pz - halfSpan + 1],
      [px + halfSpan - 2, pz - halfSpan + 1],
      [px - halfSpan + 1, pz + halfSpan - 2],
      [px + halfSpan - 2, pz + halfSpan - 2],
    ];
    for (const [lx, lz] of legs) {
      fillBox(lx, yBase, lz, lx + 1, py - 1, lz + 1, 0.95, MAT_METAL_SHEET);
    }

    // Optional connected Metal Catwalk Wing extending out into the cavern (creates multi-piece metal structures!)
    if (addCatwalk) {
      const catAxis = rng() < 0.5 ? 'x' : 'z';
      const dir = rng() < 0.5 ? 1 : -1;
      const wingLen = 11;
      if (catAxis === 'x') {
        const xA = px + dir * halfSpan;
        const xB = px + dir * (halfSpan + wingLen);
        fillBox(xA, py - 1, pz - 2, xB, py, pz + 2, 0.95, MAT_METAL_SHEET);
        fillBox(xA, py + 1, pz - 2, xB, py + 6, pz + 2, -0.88);
        fillBox(xB - 1, yBase, pz - 2, xB, py - 1, pz + 2, 0.95, MAT_METAL_SHEET);
      } else {
        const zA = pz + dir * halfSpan;
        const zB = pz + dir * (halfSpan + wingLen);
        fillBox(px - 2, py - 1, zA, px + 2, py, zB, 0.95, MAT_METAL_SHEET);
        fillBox(px - 2, py + 1, zA, px + 2, py + 6, zB, -0.88);
        fillBox(px - 2, yBase, zB - 1, px + 2, py - 1, zB, 0.95, MAT_METAL_SHEET);
      }
    }

    // Plant a natural pick-upable torch flush on the Metal Platform deck!
    if (naturalTorches.length < 6) {
      const tx = gridToWorldX(px + (rng() - 0.5) * 3.0);
      const tz = gridToWorldZ(pz + (rng() - 0.5) * 3.0);
      const ty = gridToWorldY(py + 0.53) + 0.22;
      naturalTorches.push({
        tid: `nat_torch_${naturalTorches.length}`,
        pos: new THREE.Vector3(tx, ty, tz),
      });
    }
    // Place a closed chest on each large Metal Platform Complex deck (offset from center/torch)
    chestCandidates.push({ gx: px + 2.5, gy: py + 4, gz: pz - 2.5 });
  }

  // Stamp large Metal Complexes LAST on:
  //  - 1 suspended Metal Overlook Deck inside the Bottom Mega-Cavern Arena (overlooking the central dais!)
  buildMetalComplex(ax, ay, az + 14, 7, 6, true);
  //  - 2 large Metal Platform Complexes in Tier 1 & Tier 2 caverns (cutting cleanly through any stone ruins!)
  if (t1Large.length > 0) {
    const r1 = t1Large[0];
    buildMetalComplex(r1.x + 2, r1.floorY, r1.z + 2, 3, 6, true);
  }
  if (t1Large.length > 2) {
    const r1b = t1Large[2];
    buildMetalComplex(r1b.x, r1b.floorY, r1b.z, 2, 5, true);
  }
  if (t2Large.length > 0) {
    const r2 = t2Large[0];
    buildMetalComplex(r2.x - 2, r2.floorY, r2.z + 2, 3, 6, true);
  }
  if (t2Large.length > 2) {
    const r2b = t2Large[2];
    buildMetalComplex(r2b.x + 3, r2b.floorY, r2b.z - 2, 4, 5, false);
  }

  // Keep top Spawn Chamber center cleanly open for all 4 players
  carveEllipsoid(centerX, spawnFloorY + 3.5, centerZ, 5.2, 4.5, 5.2, spawnFloorY);

  // 7. Indestructible outer bedrock shell, crisp surface separation & initial beveling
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
          density[i] = density[i] > 0 ? 0.08 : -0.08;
        }
      }
    }
  }
  relaxCarvedArea(2, SIZE_X - 3, 2, SIZE_Y - 3, 2, SIZE_Z - 3, null, null, true);

  // --- Smoothed Invisible Collision Field (Option 1: Lip-Free & Ghost-Free!) ---
  const _colScratch = new Float32Array(totalCells);

  function updateCollisionField(x0, x1, y0, y1, z0, z1) {
    const minX = Math.max(2, x0);
    const maxX = Math.min(SIZE_X - 3, x1);
    const minY = Math.max(2, y0);
    const maxY = Math.min(SIZE_Y - 3, y1);
    const minZ = Math.max(2, z0);
    const maxZ = Math.min(SIZE_Z - 3, z1);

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

    for (let pass = 0; pass < 2; pass++) {
      for (let y = minY; y <= maxY; y++) {
        const yOff = y * SY_STRIDE;
        for (let z = minZ; z <= maxZ; z++) {
          const yzOff = yOff + z * SIZE_X;
          for (let x = minX; x <= maxX; x++) {
            const i = yzOff + x;
            const raw = density[i];
            const mat = materialType[i];

            if (mat === MAT_BEDROCK || mat === MAT_METAL_SHEET) {
              _colScratch[i] = raw;
              continue;
            }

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
              const isThinBridge = density[i + SY_STRIDE] <= 0 && density[i - SY_STRIDE] <= 0;
              _colScratch[i] = isThinBridge ? Math.max(0.14, avg) : avg;
            }
          }
        }
      }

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

  collisionDensity.set(density);
  updateCollisionField(2, SIZE_X - 3, 2, SIZE_Y - 3, 2, SIZE_Z - 3);

  // --- Continuous Density & Collision Sampling ---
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
    return sampleFieldNormal(collisionDensity, wx, wy, wz, 0.24, out);
  }

  // --- Chunked Per-Material Surface Nets Mesher ---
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
      hasMetal ? 1 : 0,
    ];
  }

  function relaxDualVertex(cx, cy, cz, getRawVert) {
    const base = getRawVert(cx, cy, cz);
    if (!base) return null;
    if (base[3] === 1) return base;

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

    const buckets = [
      { pos: [], uv: [], col: [] },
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

  function ensureChunksNear(pos, chunkRadius = 2) {
    const pcx = Math.floor(worldToGridX(pos.x) / CHUNK_SIZE);
    const pcz = Math.floor(worldToGridZ(pos.z) / CHUNK_SIZE);
    for (let dz = -chunkRadius; dz <= chunkRadius; dz++) {
      for (let dx = -chunkRadius; dx <= chunkRadius; dx++) {
        ensureChunkBuilt(pcx + dx, pcz + dz);
      }
    }
  }

  function getCellsSurfaceHighlight(cells) {
    const facePositions = [];
    const edgePositions = [];
    if (!Array.isArray(cells) || cells.length === 0) {
      return { facePositions, edgePositions };
    }

    function addHighlightQuad(v0, v1, v2, v3) {
      if (!v0 || !v1 || !v2 || !v3) return;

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

      if (distSq3(v0, v2) <= distSq3(v1, v3)) {
        facePositions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      } else {
        facePositions.push(...p0, ...p1, ...p3, ...p1, ...p2, ...p3);
      }

      edgePositions.push(
        ...p0, ...p1,
        ...p1, ...p2,
        ...p2, ...p3,
        ...p3, ...p0
      );
    }

    const getHighlightVert = (cx, cy, cz) => relaxDualVertex(cx, cy, cz, computeCellVertex);

    for (const [x, y, z] of cells) {
      if (!inInterior(x, y, z)) continue;
      const ci = idx(x, y, z);
      if (density[ci] <= 0) continue;

      if (density[ci + 1] <= 0) {
        addHighlightQuad(
          getHighlightVert(x, y - 1, z - 1),
          getHighlightVert(x, y,     z - 1),
          getHighlightVert(x, y,     z    ),
          getHighlightVert(x, y - 1, z    )
        );
      }
      if (density[ci - 1] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z - 1),
          getHighlightVert(x - 1, y - 1, z    ),
          getHighlightVert(x - 1, y,     z    ),
          getHighlightVert(x - 1, y,     z - 1)
        );
      }
      if (density[ci + SY_STRIDE] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y, z - 1),
          getHighlightVert(x - 1, y, z    ),
          getHighlightVert(x,     y, z    ),
          getHighlightVert(x,     y, z - 1)
        );
      }
      if (density[ci - SY_STRIDE] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z - 1),
          getHighlightVert(x,     y - 1, z - 1),
          getHighlightVert(x,     y - 1, z    ),
          getHighlightVert(x - 1, y - 1, z    )
        );
      }
      if (density[ci + SIZE_X] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z),
          getHighlightVert(x,     y - 1, z),
          getHighlightVert(x,     y,     z),
          getHighlightVert(x - 1, y,     z)
        );
      }
      if (density[ci - SIZE_X] <= 0) {
        addHighlightQuad(
          getHighlightVert(x - 1, y - 1, z - 1),
          getHighlightVert(x - 1, y,     z - 1),
          getHighlightVert(x,     y,     z - 1),
          getHighlightVert(x,     y - 1, z - 1)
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

  function buildNextChunks(budget = 14) {
    let built = 0;
    while (pendingCursor < pendingChunks.length && built < budget) {
      const item = pendingChunks[pendingCursor++];
      if (!chunkBuilt[item.cz * chunksX + item.cx]) {
        buildChunk(item.cx, item.cz);
        built++;
      }
    }
  }

  // --- Pickaxe Visibility & Touching-Neighbor Targeting ---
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

    for (let d = 0; d < 6; d++) {
      const dx = _cardinalDirs[d][0];
      const dy = _cardinalDirs[d][1];
      const dz = _cardinalDirs[d][2];
      const ni = ci + dx + dy * SY_STRIDE + dz * SIZE_X;
      if (density[ni] > 0) continue;

      const fx = wx + dx * (VX * 0.82);
      const fy = wy + dy * (VY * 0.82);
      const fz = wz + dz * (VZ * 0.82);

      const toCamX = origin.x - fx;
      const toCamY = origin.y - fy;
      const toCamZ = origin.z - fz;
      const dist = Math.hypot(toCamX, toCamY, toCamZ);
      if (dist < 0.05) return true;
      const dot = (dx * toCamX + dy * toCamY + dz * toCamZ) / dist;
      if (dot <= 0.02) continue;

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

  function getMaterialUnderfoot(pos) {
    const gx = Math.max(0, Math.min(SIZE_X - 1, Math.round(worldToGridX(pos.x))));
    const gy = Math.max(0, Math.min(SIZE_Y - 1, Math.round(worldToGridY(pos.y - 0.32))));
    const gz = Math.max(0, Math.min(SIZE_Z - 1, Math.round(worldToGridZ(pos.z))));
    return materialType[idx(gx, gy, gz)];
  }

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
    const inX = fn ? -fn.x * 0.30 : dir.x * 0.28;
    const inY = fn ? -fn.y * 0.28 : dir.y * 0.28;
    const inZ = fn ? -fn.z * 0.30 : dir.z * 0.28;

    const probeX = p.x + inX;
    const probeY = p.y + inY;
    const probeZ = p.z + inZ;

    const gx0 = Math.round(worldToGridX(probeX));
    const gy0 = Math.round(worldToGridY(probeY));
    const gz0 = Math.round(worldToGridZ(probeZ));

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

    if (primary.mat === MAT_METAL_SHEET || hit.object.userData.matId === MAT_METAL_SHEET) {
      return {
        cells: [[primary.gx, primary.gy, primary.gz]],
        hitPos: p.clone(),
      };
    }

    const neighbors = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const manhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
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
          if (d > 1.05) continue;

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

  function encodeCellDeltas(touchedIndices) {
    const out = [];
    for (const i of touchedIndices) {
      out.push(i, hp[i], Math.round(density[i] * 100), scorch[i]);
    }
    return out;
  }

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

          if (mat === MAT_IRON || mat === MAT_METAL_SHEET || mat === MAT_BEDROCK || mat === MAT_COAL) continue;

          if (dist <= radius && density[i] > 0) {
            if (hp[i] > 1) {
              hp[i] -= 1;
              touched.add(i);
              markChunksAround(dirty, x, z);
            } else {
              hp[i] = 0;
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

  // 4 inward-facing spawn points inside the Upper Spawn Cavern (Tier 0)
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

  // Ground all POI Closed Chests cleanly onto solid floors with guaranteed open headroom & 3D collision!
  const chests = [];
  for (const cand of chestCandidates) {
    const wx = gridToWorldX(cand.gx);
    const wz = gridToWorldZ(cand.gz);
    const probeStartY = gridToWorldY(cand.gy);
    // Find the first solid floor below an air cell (avoid embedding inside ceilings)
    let foundAir = false;
    let floorY = null;
    const minY = Math.max(gridToWorldY(2), probeStartY - 8.0);
    for (let y = probeStartY; y >= minY; y -= 0.04) {
      const d = sampleDensity(wx, y, wz);
      if (d <= 0) {
        foundAir = true;
      } else if (foundAir && d > 0) {
        floorY = y + 0.02;
        break;
      }
    }
    if (floorY === null) continue;
    // Verify generous open space above the chest & don't stack two chests on top of each other
    if (sampleDensity(wx, floorY + 0.55, wz) > 0 || sampleDensity(wx, floorY + 1.15, wz) > 0) continue;
    if (chests.some((c) => Math.hypot(c.pos.x - wx, c.pos.y - floorY, c.pos.z - wz) < 2.2)) continue;

    chests.push({
      id: `chest_${chests.length}`,
      pos: new THREE.Vector3(wx, floorY, wz),
      radius: 0.46,
      height: 0.78,
    });
  }

  // Ground the Bottom Mega-Cavern Arena Slime Spawner cleanly on the open Arena floor
  const spawnerWX = gridToWorldX(ax);
  const spawnerWZ = gridToWorldZ(az - 9);
  const spawnerWY = findFloorY(spawnerWX, spawnerWZ, gridToWorldY(ay + 5));
  const slimeSpawnerPos = new THREE.Vector3(spawnerWX, spawnerWY, spawnerWZ);

  // Dynamic placed world props (e.g. player-placed Furnaces) that share full 3D collision
  const dynamicProps = [];
  function addSolidProp(prop) {
    removeSolidProp(prop.id);
    dynamicProps.push(prop);
  }
  function removeSolidProp(id) {
    const idxP = dynamicProps.findIndex((p) => p.id === id);
    if (idxP !== -1) dynamicProps.splice(idxP, 1);
  }

  // --- Smoothed Invisible Collision-Net Capsule Collision ---
  const _n = new THREE.Vector3();
  const _sc = new THREE.Vector3();
  const VISUAL_MARGIN = 0.0;

  function hasWalkableSupport(pos, radius = 0.38) {
    for (let i = 0; i < chests.length; i++) {
      const c = chests[i];
      const dXZ = Math.hypot(pos.x - c.pos.x, pos.z - c.pos.z);
      if (dXZ <= c.radius + radius && Math.abs(pos.y - (c.pos.y + c.height)) < 0.14) {
        return true;
      }
    }
    for (let i = 0; i < dynamicProps.length; i++) {
      const c = dynamicProps[i];
      const dXZ = Math.hypot(pos.x - c.pos.x, pos.z - c.pos.z);
      if (dXZ <= c.radius + radius && Math.abs(pos.y - (c.pos.y + c.height)) < 0.14) {
        return true;
      }
    }
    const footR = radius;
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
  function canJumpOffTerrain(pos, radius = 0.38) {
    for (let i = 0; i < chests.length; i++) {
      const c = chests[i];
      const dXZ = Math.hypot(pos.x - c.pos.x, pos.z - c.pos.z);
      const topY = c.pos.y + c.height;
      if (dXZ <= c.radius + radius && pos.y >= topY - 0.15 && pos.y <= topY + 0.44) {
        return true;
      }
    }
    for (let i = 0; i < dynamicProps.length; i++) {
      const c = dynamicProps[i];
      const dXZ = Math.hypot(pos.x - c.pos.x, pos.z - c.pos.z);
      const topY = c.pos.y + c.height;
      if (dXZ <= c.radius + radius && pos.y >= topY - 0.15 && pos.y <= topY + 0.44) {
        return true;
      }
    }
    const maxProbeDepth = 0.44;
    const step = 0.07;
    const scale = radius / 0.38;

    for (let p = 0; p < JUMP_OFFSETS.length; p++) {
      const px = pos.x + JUMP_OFFSETS[p][0] * scale;
      const pz = pos.z + JUMP_OFFSETS[p][1] * scale;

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

  function resolvePlayerCapsule(pos, vel, wasGrounded, radius = 0.38, height = 1.68) {
    let grounded = false;
    let groundNormalY = 1.0;

    // Class-scaled upper collision spheres:
    //  - Dwarf (r=0.27, h=0.84): 1 tight head sphere at 0.57m (fits into small nooks!)
    //  - Standard (r=0.38, h=1.68): mid at 0.92m + head at 1.30m
    //  - Paladin (r=0.42, h=1.98): mid at 1.04m + head at 1.56m
    const upperSpheres = [];
    const headY = Math.max(radius + 0.14, height - radius);
    const headR = radius + 0.02;
    if (height >= 1.35) {
      upperSpheres.push({ yOff: (radius + headY) * 0.52, r: radius + 0.02 });
    }
    upperSpheres.push({ yOff: headY, r: headR });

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

    const footR = radius;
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

    // 3D solid collision against POI Closed Chests & Placed Furnaces (scales to player class height & radius!)
    const playerR = radius;
    const propTotal = chests.length + dynamicProps.length;
    for (let i = 0; i < propTotal; i++) {
      const c = i < chests.length ? chests[i] : dynamicProps[i - chests.length];
      const dx = pos.x - c.pos.x;
      const dz = pos.z - c.pos.z;
      const minDist = c.radius + playerR;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minDist * minDist) continue;

      const topY = c.pos.y + c.height;
      if (pos.y >= topY - 0.26 && pos.y <= topY + 0.06 && vel.y <= 0.15) {
        pos.y = topY;
        vel.y = 0;
        grounded = true;
        groundNormalY = 1.0;
      } else if (pos.y < topY - 0.22 && pos.y + height > c.pos.y) {
        const d = Math.sqrt(d2);
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const push = minDist - d;
        pos.x += nx * push;
        pos.z += nz * push;
        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= nx * vn;
          vel.z -= nz * vn;
        }
      }
    }

    return { grounded, groundNormalY };
  }

  // --- Generalized Per-Archetype 3D Enemy Collision (adjusted to each enemy sprite's radius & height) ---
  function resolveEntityCapsule(pos, vel, wasGrounded, radius = 0.34, height = 0.58) {
    let grounded = false;
    let groundNormalY = 1.0;
    let hitWall = false;

    // Upper sphere(s) for taller enemies (skipped for short compact enemies like Slimes!)
    if (height > radius * 2.15) {
      const topY = height - radius;
      for (let iter = 0; iter < 3; iter++) {
        _sc.set(pos.x, pos.y + topY, pos.z);
        sampleCollisionNormal(_sc.x, _sc.y, _sc.z, _n);
        const pen = sampleCollisionDensity(_sc.x - _n.x * radius, _sc.y - _n.y * radius, _sc.z - _n.z * radius) - VISUAL_MARGIN;
        if (pen > 0.002) {
          const push = Math.min(0.18, pen * 0.38);
          pos.addScaledVector(_n, push);
          if (_n.y < WALKABLE_NORMAL_Y && _n.y > -0.6) hitWall = true;
          const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
          if (vn < 0) {
            vel.x -= _n.x * vn;
            vel.y -= _n.y * vn;
            vel.z -= _n.z * vn;
          }
        }
      }
    }

    // Primary lower sphere (resolves floor, slopes, walls & low ceilings cleanly)
    for (let iter = 0; iter < 4; iter++) {
      _sc.set(pos.x, pos.y + radius, pos.z);
      sampleCollisionNormal(_sc.x, _sc.y, _sc.z, _n);
      const pen = sampleCollisionDensity(_sc.x - _n.x * radius, _sc.y - _n.y * radius, _sc.z - _n.z * radius) - VISUAL_MARGIN;

      if (pen > 0.002) {
        const push = Math.min(0.18, pen * 0.38);
        if (_n.y >= WALKABLE_NORMAL_Y) {
          pos.y += push / Math.max(0.45, _n.y);
          grounded = true;
          groundNormalY = _n.y;
          if (vel.y < 0) vel.y = 0;
        } else {
          pos.addScaledVector(_n, push);
          if (_n.y > -0.55) hitWall = true;
          const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
          if (vn < 0) {
            vel.x -= _n.x * vn;
            vel.y -= _n.y * vn;
            vel.z -= _n.z * vn;
          }
        }
      } else {
        if (pen > -0.035 && _n.y >= WALKABLE_NORMAL_Y && vel.y <= 0.12) {
          grounded = true;
          groundNormalY = _n.y;
          if (vel.y < 0) vel.y = 0;
        }
        break;
      }
    }

    // Floor snap when walking down ramps/slopes
    const horizSpeed = Math.hypot(vel.x, vel.z);
    if (!grounded && wasGrounded && vel.y <= 0.15 && horizSpeed > 0.05) {
      const maxSnap = 0.22;
      sampleCollisionNormal(pos.x, pos.y + radius, pos.z, _n);
      if (_n.y >= WALKABLE_NORMAL_Y) {
        const footAt = (y) => sampleCollisionDensity(
          pos.x - _n.x * radius,
          y + radius - _n.y * radius,
          pos.z - _n.z * radius
        ) - VISUAL_MARGIN;
        if (footAt(pos.y - maxSnap) > 0) {
          let lo = pos.y - maxSnap;
          let hi = pos.y;
          for (let k = 0; k < 5; k++) {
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

    // Solid 3D collision against POI Closed Chests & Placed Furnaces
    const propTotalE = chests.length + dynamicProps.length;
    for (let i = 0; i < propTotalE; i++) {
      const c = i < chests.length ? chests[i] : dynamicProps[i - chests.length];
      const dx = pos.x - c.pos.x;
      const dz = pos.z - c.pos.z;
      const minDist = c.radius + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minDist * minDist) continue;

      const topY = c.pos.y + c.height;
      if (pos.y >= topY - 0.24 && pos.y <= topY + 0.08 && vel.y <= 0.15) {
        pos.y = topY;
        vel.y = 0;
        grounded = true;
        groundNormalY = 1.0;
      } else if (pos.y < topY - 0.20 && pos.y + height > c.pos.y) {
        const d = Math.sqrt(d2);
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const push = minDist - d;
        pos.x += nx * push;
        pos.z += nz * push;
        hitWall = true;
        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= nx * vn;
          vel.z -= nz * vn;
        }
      }
    }

    return { grounded, groundNormalY, hitWall };
  }

  // =========================================================================
  // ZERO-GC DIRECT SURFACE-VOXEL 3D A* PATHFINDER (Live Destructible Terrain!)
  //   - Queries collisionDensity directly so mined tunnels & blast craters
  //     become navigable immediately with zero NavMesh baking!
  //   - Supports flat moves, step-ups (+1), slime jump-ups (+2), and drop-downs (-1..-4).
  // =========================================================================
  const pfVisitedGen = new Int32Array(totalCells);
  const pfClosedGen = new Int32Array(totalCells);
  const pfParent = new Int32Array(totalCells);
  const pfG = new Float32Array(totalCells);
  const PF_HEAP_CAP = 4096;
  const pfHeapNodes = new Int32Array(PF_HEAP_CAP);
  const pfHeapF = new Float32Array(PF_HEAP_CAP);
  let pfGen = 0;

  const PF_DIRS = [
    [1, 0, 1.0], [-1, 0, 1.0], [0, 1, 1.0], [0, -1, 1.0],
    [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
  ];

  function isCellOpen(gx, gy, gz) {
    if (gx < 2 || gx > SIZE_X - 3 || gy < 2 || gy > SIZE_Y - 3 || gz < 2 || gz > SIZE_Z - 3) return false;
    return collisionDensity[idx(gx, gy, gz)] <= 0;
  }

  function isWalkableVoxel(gx, gy, gz, clearanceY = 1) {
    if (gx < 2 || gx > SIZE_X - 3 || gy < 3 || gy > SIZE_Y - 4 || gz < 2 || gz > SIZE_Z - 3) return false;
    // Must have solid support directly beneath
    if (collisionDensity[idx(gx, gy - 1, gz)] <= 0) return false;
    // Must have open air at body + clearance height
    for (let cy = 0; cy < clearanceY; cy++) {
      if (collisionDensity[idx(gx, gy + cy, gz)] > 0) return false;
    }
    return true;
  }

  function snapToWalkableVoxel(wx, wy, wz, clearanceY = 1) {
    const cx = Math.max(2, Math.min(SIZE_X - 3, Math.round(worldToGridX(wx))));
    const cy = Math.max(3, Math.min(SIZE_Y - 4, Math.round(worldToGridY(wy))));
    const cz = Math.max(2, Math.min(SIZE_Z - 3, Math.round(worldToGridZ(wz))));

    for (let r = 0; r <= 2; r++) {
      for (let dy = 0; dy <= 4; dy++) {
        const yOffsets = dy === 0 ? [0] : [-dy, dy];
        for (const yo of yOffsets) {
          const ty = cy + yo;
          if (ty < 3 || ty > SIZE_Y - 4) continue;
          for (let dz = -r; dz <= r; dz++) {
            for (let dx = -r; dx <= r; dx++) {
              if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
              if (isWalkableVoxel(cx + dx, ty, cz + dz, clearanceY)) {
                return idx(cx + dx, ty, cz + dz);
              }
            }
          }
        }
      }
    }
    return -1;
  }

  function findVoxelPath(startPos, goalPos, {
    clearanceY = 1,
    maxJumpUp = 2,
    maxDropDown = 4,
    maxExpansions = 550,
  } = {}) {
    const startIdx = snapToWalkableVoxel(startPos.x, startPos.y + 0.25, startPos.z, clearanceY);
    const goalIdx = snapToWalkableVoxel(goalPos.x, goalPos.y + 0.25, goalPos.z, clearanceY);
    if (startIdx < 0 || goalIdx < 0) return null;
    if (startIdx === goalIdx) return [{ x: goalPos.x, y: goalPos.y, z: goalPos.z, jump: false }];

    pfGen++;
    if (pfGen >= 0x7ffffff0) {
      pfVisitedGen.fill(0);
      pfClosedGen.fill(0);
      pfGen = 1;
    }
    const gen = pfGen;

    const goalY = Math.floor(goalIdx / SY_STRIDE);
    const goalRem = goalIdx - goalY * SY_STRIDE;
    const goalZ = Math.floor(goalRem / SIZE_X);
    const goalX = goalRem - goalZ * SIZE_X;

    let heapLen = 0;
    function heapPush(node, fVal) {
      if (heapLen >= PF_HEAP_CAP - 1) return;
      let i = heapLen++;
      pfHeapNodes[i] = node;
      pfHeapF[i] = fVal;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (pfHeapF[p] <= pfHeapF[i]) break;
        const tn = pfHeapNodes[p]; pfHeapNodes[p] = pfHeapNodes[i]; pfHeapNodes[i] = tn;
        const tf = pfHeapF[p]; pfHeapF[p] = pfHeapF[i]; pfHeapF[i] = tf;
        i = p;
      }
    }

    function heapPop() {
      const top = pfHeapNodes[0];
      heapLen--;
      if (heapLen > 0) {
        pfHeapNodes[0] = pfHeapNodes[heapLen];
        pfHeapF[0] = pfHeapF[heapLen];
        let i = 0;
        while (true) {
          const l = (i << 1) + 1;
          const r = l + 1;
          let smallest = i;
          if (l < heapLen && pfHeapF[l] < pfHeapF[smallest]) smallest = l;
          if (r < heapLen && pfHeapF[r] < pfHeapF[smallest]) smallest = r;
          if (smallest === i) break;
          const tn = pfHeapNodes[i]; pfHeapNodes[i] = pfHeapNodes[smallest]; pfHeapNodes[smallest] = tn;
          const tf = pfHeapF[i]; pfHeapF[i] = pfHeapF[smallest]; pfHeapF[smallest] = tf;
          i = smallest;
        }
      }
      return top;
    }

    const heuristic = (x, y, z) =>
      1.18 * Math.hypot((x - goalX) * VX, (y - goalY) * VY, (z - goalZ) * VZ);

    const startY = Math.floor(startIdx / SY_STRIDE);
    const startRem = startIdx - startY * SY_STRIDE;
    const startZ = Math.floor(startRem / SIZE_X);
    const startX = startRem - startZ * SIZE_X;

    pfVisitedGen[startIdx] = gen;
    pfParent[startIdx] = -1;
    pfG[startIdx] = 0;
    const startH = heuristic(startX, startY, startZ);
    heapPush(startIdx, startH);

    let bestNode = startIdx;
    let bestH = startH;
    let expansions = 0;

    while (heapLen > 0 && expansions < maxExpansions) {
      const cur = heapPop();
      if (pfClosedGen[cur] === gen) continue;
      pfClosedGen[cur] = gen;
      expansions++;

      if (cur === goalIdx) {
        bestNode = cur;
        break;
      }

      const cy = Math.floor(cur / SY_STRIDE);
      const rem = cur - cy * SY_STRIDE;
      const cz = Math.floor(rem / SIZE_X);
      const cx = rem - cz * SIZE_X;
      const curG = pfG[cur];

      const ch = heuristic(cx, cy, cz);
      if (ch < bestH) {
        bestH = ch;
        bestNode = cur;
      }

      for (let d = 0; d < 8; d++) {
        const dx = PF_DIRS[d][0];
        const dz = PF_DIRS[d][1];
        const baseStepCost = PF_DIRS[d][2];
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 2 || nx > SIZE_X - 3 || nz < 2 || nz > SIZE_Z - 3) continue;

        // Avoid diagonal squeezing between two solid wall corners
        if (dx !== 0 && dz !== 0) {
          if (!isCellOpen(cx + dx, cy, cz) && !isCellOpen(cx, cy, cz + dz)) continue;
        }

        let targetY = -1;
        let moveExtraCost = 0;

        // 1. Flat walk (dy = 0)
        if (isWalkableVoxel(nx, cy, nz, clearanceY)) {
          targetY = cy;
        }
        // 2. Step-up / Jump-up (+1 .. +maxJumpUp)
        else {
          for (let up = 1; up <= maxJumpUp; up++) {
            // Ensure vertical jump headroom above current cell
            if (!isCellOpen(cx, cy + up, cz)) break;
            if (isWalkableVoxel(nx, cy + up, nz, clearanceY)) {
              targetY = cy + up;
              moveExtraCost = up === 1 ? 0.35 : 0.85 * up;
              break;
            }
          }
          // 3. Drop-down (-1 .. -maxDropDown) if horizontal entry is open air
          if (targetY < 0 && isCellOpen(nx, cy, nz)) {
            for (let dn = 1; dn <= maxDropDown; dn++) {
              const ty = cy - dn;
              if (ty < 3) break;
              if (isWalkableVoxel(nx, ty, nz, clearanceY)) {
                targetY = ty;
                moveExtraCost = 0.2 * dn;
                break;
              }
              if (!isCellOpen(nx, ty, nz)) break;
            }
          }
        }

        if (targetY < 0) continue;

        const nIdx = idx(nx, targetY, nz);
        if (pfClosedGen[nIdx] === gen) continue;

        const nextG = curG + baseStepCost * VX + moveExtraCost;
        if (pfVisitedGen[nIdx] !== gen || nextG < pfG[nIdx]) {
          pfVisitedGen[nIdx] = gen;
          pfParent[nIdx] = cur;
          pfG[nIdx] = nextG;
          heapPush(nIdx, nextG + heuristic(nx, targetY, nz));
        }
      }
    }

    if (bestNode === startIdx) return null;

    // Reconstruct path from bestNode back to startIdx
    const rawCells = [];
    let walk = bestNode;
    let safety = 0;
    while (walk !== -1 && walk !== startIdx && safety++ < 256) {
      rawCells.push(walk);
      walk = pfParent[walk];
    }
    rawCells.reverse();
    if (rawCells.length === 0) return null;

    // Convert grid cells to thinned 3D world waypoints (preserving every jump/turn!)
    const waypoints = [];
    let prevGx = startX, prevGy = startY, prevGz = startZ;
    let prevDirX = 0, prevDirZ = 0;

    for (let k = 0; k < rawCells.length; k++) {
      const ci = rawCells[k];
      const gy = Math.floor(ci / SY_STRIDE);
      const rem = ci - gy * SY_STRIDE;
      const gz = Math.floor(rem / SIZE_X);
      const gx = rem - gz * SIZE_X;

      const dGx = gx - prevGx;
      const dGy = gy - prevGy;
      const dGz = gz - prevGz;
      const isJump = dGy >= 1;
      const isLast = k === rawCells.length - 1;

      const sameFlatDir = !isJump && dGy === 0 && dGx === prevDirX && dGz === prevDirZ && waypoints.length > 0 && !waypoints[waypoints.length - 1].jump;

      const wx = gridToWorldX(gx);
      const wz = gridToWorldZ(gz);
      const wy = gridToWorldY(gy - 0.5);

      if (sameFlatDir && !isLast) {
        // Extend previous straight waypoint instead of cluttering with collinear points
        waypoints[waypoints.length - 1].x = wx;
        waypoints[waypoints.length - 1].y = wy;
        waypoints[waypoints.length - 1].z = wz;
      } else {
        waypoints.push({ x: wx, y: wy, z: wz, jump: isJump });
      }

      prevGx = gx; prevGy = gy; prevGz = gz;
      prevDirX = dGx; prevDirZ = dGz;
    }

    return waypoints;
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
      // Fireballs also collide with 3D POI chests & placed Furnaces
      const propTotalF = chests.length + dynamicProps.length;
      for (let ci = 0; ci < propTotalF; ci++) {
        const c = ci < chests.length ? chests[ci] : dynamicProps[ci - chests.length];
        if (pos.y >= c.pos.y && pos.y <= c.pos.y + c.height + radius) {
          const dx = pos.x - c.pos.x;
          const dz = pos.z - c.pos.z;
          const rSum = c.radius + radius;
          if (dx * dx + dz * dz < rSum * rSum) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Fast straight-line terrain raycast for Royal Hunter's Grappling Hook latch detection.
   */
  function raycastTerrainHit(origin, dir, maxDist = 26.0) {
    const step = 0.18;
    let px = origin.x;
    let py = origin.y;
    let pz = origin.z;
    for (let d = 0.45; d <= maxDist; d += step) {
      const nx = origin.x + dir.x * d;
      const ny = origin.y + dir.y * d;
      const nz = origin.z + dir.z * d;
      if (sampleDensity(nx, ny, nz) > 0.0) {
        // Refine contact point with 5 binary-search steps
        let lo = d - step;
        let hi = d;
        for (let b = 0; b < 5; b++) {
          const mid = (lo + hi) * 0.5;
          if (sampleDensity(origin.x + dir.x * mid, origin.y + dir.y * mid, origin.z + dir.z * mid) > 0.0) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        const hitPos = new THREE.Vector3(
          origin.x + dir.x * lo,
          origin.y + dir.y * lo,
          origin.z + dir.z * lo
        );
        const normal = sampleAirNormal(hitPos.x, hitPos.y, hitPos.z);
        return { pos: hitPos, normal, dist: lo };
      }
      px = nx; py = ny; pz = nz;
    }
    return null;
  }

  return {
    mesh: group,
    spawnPoints,
    naturalTorches,
    chests,
    addSolidProp,
    removeSolidProp,
    slimeSpawnerPos,
    buildNextChunks,
    ensureChunksNear,
    getCellsSurfaceHighlight,
    getMaterialUnderfoot,
    raycastMineCone,
    raycastTerrainHit,
    mineVoxels,
    carveSphere,
    applyVoxelDeltas,
    sampleDensity,
    sampleAirNormal,
    pushPointOutOfTerrain,
    hasWalkableSupport,
    canJumpOffTerrain,
    resolvePlayerCapsule,
    resolveEntityCapsule,
    findVoxelPath,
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
