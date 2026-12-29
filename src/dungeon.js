import * as THREE from 'three';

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
 * Fast seeded PRNG (Mulberry32) so both players generate the exact same 3D cave.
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
 * Deterministic 3D integer hash in [-1, 1] for subtle low-poly stone variation.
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

// Consistent, finely incremented 3D grid for smooth connected triangular Surface Nets
export const VX = 1.15;
export const VY = 0.92;
export const VZ = 1.15;

const SIZE_X = 38;
const SIZE_Y = 16;
const SIZE_Z = 38;
const CHUNK_SIZE = 8;

// Walkable slope cutoff: player only slips on slopes STEEPER than 65 degrees
// cos(65 deg) ≈ 0.4226
export const WALKABLE_NORMAL_Y = Math.cos((65 * Math.PI) / 180);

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

/**
 * Generates a connected, consistently-faceted triangular low-poly semi-voxel cave
 * using clamped Surface Nets + shortest-diagonal triangulation + tiny-floater cleanup,
 * with non-jittering 65-degree slope collision, cone pickaxe mining, and heavy fireball blasts.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  const density = new Float32Array(SIZE_X * SIZE_Y * SIZE_Z).fill(1.0);
  const scorch = new Uint8Array(SIZE_X * SIZE_Y * SIZE_Z);

  const halfW = ((SIZE_X - 1) * VX) / 2;
  const halfD = ((SIZE_Z - 1) * VZ) / 2;

  const idx = (x, y, z) => (y * SIZE_Z + z) * SIZE_X + x;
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

  function carveEllipsoid(cx, cy, cz, rx, ry, rz, flatFloorY = null) {
    const x0 = Math.max(2, Math.floor(cx - rx - 1));
    const x1 = Math.min(SIZE_X - 3, Math.ceil(cx + rx + 1));
    const y0 = Math.max(2, Math.floor(cy - ry - 1));
    const y1 = Math.min(SIZE_Y - 3, Math.ceil(cy + ry + 1));
    const z0 = Math.max(2, Math.floor(cz - rz - 1));
    const z1 = Math.min(SIZE_Z - 3, Math.ceil(cz + rz + 1));

    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) / rx;
          const dy = (y - cy) / ry;
          const dz = (z - cz) / rz;
          let d = Math.sqrt(dx * dx + dy * dy + dz * dz) - 1.0;

          if (flatFloorY !== null) {
            const floorDist = (flatFloorY - y) * 0.72;
            d = Math.max(d, floorDist);
          }

          const val = Math.max(-1.0, Math.min(1.0, d * 1.45));
          const i = idx(x, y, z);
          if (val < density[i]) density[i] = val;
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

    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) / rx;
          const dy = (y - cy) / ry;
          const dz = (z - cz) / rz;
          const d = 1.0 - Math.sqrt(dx * dx + dy * dy + dz * dz);
          const val = Math.max(-1.0, Math.min(1.0, d * 1.4));
          const i = idx(x, y, z);
          if (val > density[i]) density[i] = val;
        }
      }
    }
  }

  function carveSlopedTunnel(r0, r1) {
    const midX = (r0.x + r1.x) * 0.5 + (rng() - 0.5) * 4.5;
    const midZ = (r0.z + r1.z) * 0.5 + (rng() - 0.5) * 4.5;
    const midY = (r0.floorY + r1.floorY) * 0.5;

    const dist = Math.hypot(r1.x - r0.x, r1.z - r0.z);
    const steps = Math.max(10, Math.ceil(dist * 1.6));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const x = omt * omt * r0.x + 2 * omt * t * midX + t * t * r1.x;
      const z = omt * omt * r0.z + 2 * omt * t * midZ + t * t * r1.z;
      const floorY = omt * omt * r0.floorY + 2 * omt * t * midY + t * t * r1.floorY;

      carveEllipsoid(x, floorY + 1.85, z, 1.9, 2.3, 1.9, floorY);
    }
  }

  /**
   * Removes isolated tiny floating stone specks (solid nodes with <= 1 solid cardinal neighbor)
   * so digging or blasting never leaves microscopic floating crumbs in mid-air.
   */
  function pruneTinyFloaters(x0, x1, y0, y1, z0, z1, dirtySet = null) {
    const minX = Math.max(2, x0);
    const maxX = Math.min(SIZE_X - 3, x1);
    const minY = Math.max(2, y0);
    const maxY = Math.min(SIZE_Y - 3, y1);
    const minZ = Math.max(2, z0);
    const maxZ = Math.min(SIZE_Z - 3, z1);

    for (let pass = 0; pass < 2; pass++) {
      const toRemove = [];
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            const i = idx(x, y, z);
            if (density[i] <= 0) continue;

            let solidNeighbors = 0;
            for (const [dx, dy, dz] of CARDINAL_6) {
              if (density[idx(x + dx, y + dy, z + dz)] > 0) solidNeighbors++;
            }
            if (solidNeighbors <= 1) {
              toRemove.push([x, y, z, i]);
            }
          }
        }
      }
      if (toRemove.length === 0) break;
      for (const [x, _y, z, i] of toRemove) {
        density[i] = -0.65;
        if (dirtySet) markChunksAround(dirtySet, x, z);
      }
    }
  }

  // 1. Central starting chamber (floorY = 5.0)
  const centerX = Math.floor(SIZE_X / 2);
  const centerZ = Math.floor(SIZE_Z / 2);
  const spawnFloorY = 5.0;
  carveEllipsoid(centerX, spawnFloorY + 2.5, centerZ, 4.4, 3.6, 4.4, spawnFloorY);

  // Climbable smooth stone ledge near spawn
  const ledgeDir = rng() < 0.5 ? -1 : 1;
  addEllipsoid(centerX + ledgeDir * 3.2, spawnFloorY + 0.55, centerZ, 1.45, 0.95, 2.5);

  // 2. Carve multi-elevation side caverns
  const rooms = [{ x: centerX, z: centerZ, floorY: spawnFloorY }];
  const elevationPalette = [2.6, 3.6, 5.0, 6.4, 7.6];
  const targetRooms = 7;

  for (let attempt = 0; attempt < 70 && rooms.length < targetRooms; attempt++) {
    const rx = 2.8 + rng() * 1.6;
    const rz = 2.8 + rng() * 1.6;
    const x = 5 + rng() * (SIZE_X - 10);
    const z = 5 + rng() * (SIZE_Z - 10);

    if (rooms.some((r) => Math.hypot(r.x - x, r.z - z) < 8.5)) continue;

    let floorY;
    if (rooms.length === 1) floorY = 7.4;
    else if (rooms.length === 2) floorY = 2.6;
    else floorY = elevationPalette[Math.floor(rng() * elevationPalette.length)];

    const ry = 2.8 + rng() * 1.3;
    carveEllipsoid(x, floorY + ry * 0.72, z, rx, ry, rz, floorY);

    if (rx > 3.3 && rz > 3.3 && rng() < 0.65) {
      if (rng() < 0.55) {
        addEllipsoid(x + (rng() - 0.5) * 1.2, floorY + 2.2, z + (rng() - 0.5) * 1.2, 1.15, 3.5, 1.15);
      } else {
        addEllipsoid(x, floorY + 0.45, z, 1.75, 0.9, 1.75);
      }
    }

    rooms.push({ x, z, floorY });
  }

  // 3. Connect chambers with smooth sloped tunnels + 2 exploration loops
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
    carveSlopedTunnel(best, rooms[i]);
  }
  for (let i = 0; i < 2 && rooms.length >= 3; i++) {
    const a = rooms[Math.floor(rng() * rooms.length)];
    const b = rooms[Math.floor(rng() * rooms.length)];
    if (a !== b) carveSlopedTunnel(a, b);
  }

  // 4. Gentle organic stone variation (restrained so triangle sizes stay consistent)
  for (let y = 2; y <= SIZE_Y - 3; y++) {
    for (let z = 2; z <= SIZE_Z - 3; z++) {
      for (let x = 2; x <= SIZE_X - 3; x++) {
        if (Math.hypot(x - centerX, z - centerZ) < 2.6 && Math.abs(y - spawnFloorY) < 2.2) continue;
        const i = idx(x, y, z);
        if (Math.abs(density[i]) < 0.8) {
          const n = cellNoise(x, y, z, seed + 17) * 0.11;
          density[i] = Math.max(-1.0, Math.min(1.0, density[i] + n));
        }
      }
    }
  }

  // 5. Indestructible outer bedrock shell & clean initial floaters
  for (let y = 0; y < SIZE_Y; y++) {
    for (let z = 0; z < SIZE_Z; z++) {
      for (let x = 0; x < SIZE_X; x++) {
        if (
          x <= 1 || x >= SIZE_X - 2 ||
          y <= 1 || y >= SIZE_Y - 2 ||
          z <= 1 || z >= SIZE_Z - 2
        ) {
          density[idx(x, y, z)] = 1.0;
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

    const c000 = density[idx(x0, y0, z0)];
    const c100 = density[idx(x0 + 1, y0, z0)];
    const c010 = density[idx(x0, y0 + 1, z0)];
    const c110 = density[idx(x0 + 1, y0 + 1, z0)];
    const c001 = density[idx(x0, y0, z0 + 1)];
    const c101 = density[idx(x0 + 1, y0, z0 + 1)];
    const c011 = density[idx(x0, y0 + 1, z0 + 1)];
    const c111 = density[idx(x0 + 1, y0 + 1, z0 + 1)];

    const c00 = c000 + (c100 - c000) * fx;
    const c10 = c010 + (c110 - c010) * fx;
    const c01 = c001 + (c101 - c001) * fx;
    const c11 = c011 + (c111 - c011) * fx;

    const c0 = c00 + (c10 - c00) * fy;
    const c1 = c01 + (c11 - c01) * fy;

    return c0 + (c1 - c0) * fz;
  }

  /**
   * Unit normal pointing from solid rock OUT into open air.
   */
  function sampleAirNormal(wx, wy, wz, out = new THREE.Vector3()) {
    const eps = 0.24;
    const nx = sampleDensity(wx - eps, wy, wz) - sampleDensity(wx + eps, wy, wz);
    const ny = sampleDensity(wx, wy - eps, wz) - sampleDensity(wx, wy + eps, wz);
    const nz = sampleDensity(wx, wy, wz - eps) - sampleDensity(wx, wy, wz + eps);
    out.set(nx, ny, nz);
    const len = out.length();
    if (len > 1e-5) {
      out.divideScalar(len);
    } else {
      out.set(0, 1, 0);
    }
    return out;
  }

  // --- Chunked Clamped Surface Nets Mesher (Consistent Triangular Wrapping) ---
  const group = new THREE.Group();
  group.name = 'CaveSurfaceNetsGroup';

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.93,
    metalness: 0.03,
  });

  const chunksX = Math.ceil((SIZE_X - 1) / CHUNK_SIZE);
  const chunksZ = Math.ceil((SIZE_Z - 1) / CHUNK_SIZE);
  const chunkMeshes = new Array(chunksX * chunksZ).fill(null);

  /**
   * Computes a clamped dual-cell vertex in [0.22, 0.78] so neighboring vertices never
   * pinch or overlap into sliver edges, yielding consistent low-poly triangular wrapping.
   */
  function computeCellVertex(cx, cy, cz) {
    if (cx < 0 || cx >= SIZE_X - 1 || cy < 0 || cy >= SIZE_Y - 1 || cz < 0 || cz >= SIZE_Z - 1) {
      return null;
    }

    const vals = [
      density[idx(cx,     cy,     cz    )],
      density[idx(cx + 1, cy,     cz    )],
      density[idx(cx,     cy + 1, cz    )],
      density[idx(cx + 1, cy + 1, cz    )],
      density[idx(cx,     cy,     cz + 1)],
      density[idx(cx + 1, cy,     cz + 1)],
      density[idx(cx,     cy + 1, cz + 1)],
      density[idx(cx + 1, cy + 1, cz + 1)],
    ];

    let mask = 0;
    for (let i = 0; i < 8; i++) {
      if (vals[i] > 0) mask |= (1 << i);
    }
    if (mask === 0 || mask === 255) return null;

    let sx = 0, sy = 0, sz = 0, crossings = 0;
    for (let e = 0; e < 12; e++) {
      const a = CELL_EDGES[e][0];
      const b = CELL_EDGES[e][1];
      const va = vals[a];
      const vb = vals[b];
      if ((va > 0) === (vb > 0)) continue;

      // Clamp edge interpolation away from 0/1 to prevent tiny pinched cross-sections
      const rawT = va / (va - vb);
      const t = Math.max(0.24, Math.min(0.76, rawT));
      const oa = CORNER_OFFSETS[a];
      const ob = CORNER_OFFSETS[b];
      sx += oa[0] + (ob[0] - oa[0]) * t;
      sy += oa[1] + (ob[1] - oa[1]) * t;
      sz += oa[2] + (ob[2] - oa[2]) * t;
      crossings++;
    }

    if (crossings === 0) return null;

    const inv = 1 / crossings;
    // Clamp final dual vertex strictly inside [0.22, 0.78] for uniform triangle sizes & zero overlap
    const lx = Math.max(0.22, Math.min(0.78, sx * inv));
    const ly = Math.max(0.22, Math.min(0.78, sy * inv));
    const lz = Math.max(0.22, Math.min(0.78, sz * inv));

    // Subtle organic variation that never causes adjacent cells to collide
    const nx = cellNoise(cx, cy, cz, seed + 41) * 0.04;
    const ny = cellNoise(cx, cy, cz, seed + 53) * 0.03;
    const nz = cellNoise(cx, cy, cz, seed + 67) * 0.04;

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

  function buildChunk(chunkX, chunkZ) {
    const chunkIdx = chunkZ * chunksX + chunkX;
    const oldMesh = chunkMeshes[chunkIdx];
    if (oldMesh) {
      group.remove(oldMesh);
      oldMesh.geometry.dispose();
      chunkMeshes[chunkIdx] = null;
    }

    const xStart = Math.max(1, chunkX * CHUNK_SIZE);
    const zStart = Math.max(1, chunkZ * CHUNK_SIZE);
    const xEnd = Math.min(SIZE_X - 2, (chunkX + 1) * CHUNK_SIZE - 1);
    const zEnd = Math.min(SIZE_Z - 2, (chunkZ + 1) * CHUNK_SIZE - 1);

    const cxMin = xStart - 1;
    const czMin = zStart - 1;
    const spanX = xEnd - cxMin + 1;
    const spanZ = zEnd - czMin + 1;
    const vertCache = new Array(spanX * (SIZE_Y - 1) * spanZ).fill(undefined);

    function getVert(cx, cy, cz) {
      const k = (cy * spanZ + (cz - czMin)) * spanX + (cx - cxMin);
      let v = vertCache[k];
      if (v === undefined) {
        v = computeCellVertex(cx, cy, cz);
        vertCache[k] = v;
      }
      return v;
    }

    const positions = [];
    const colors = [];

    // Split each quad along its SHORTER diagonal for consistent, balanced triangular wrapping
    function pushQuad(v0, v1, v2, v3, gx, gy, gz) {
      if (!v0 || !v1 || !v2 || !v3) return;

      const sVal = scorch[idx(gx, gy, gz)] / 255;
      const elevTint = (gy / SIZE_Y) * 0.07;
      const noiseTint = cellNoise(gx, gy, gz, seed + 89) * 0.03;
      const isBedrock = gy <= 2 || gx <= 2 || gx >= SIZE_X - 3 || gz <= 2 || gz >= SIZE_Z - 3;
      const base = (isBedrock ? 0.18 : 0.28 + elevTint) + noiseTint;
      const charMult = 1 - sVal * 0.68;

      const c1 = Math.max(0.03, Math.min(1, (base + 0.016) * charMult));
      const c2 = Math.max(0.03, Math.min(1, (base - 0.012) * charMult));

      const r1 = c1 * 0.97, g1 = c1 * 0.94, b1 = c1 * 0.90;
      const r2 = c2 * 0.96, g2 = c2 * 0.93, b2 = c2 * 0.90;

      if (distSq3(v0, v2) <= distSq3(v1, v3)) {
        positions.push(...v0, ...v1, ...v2);
        colors.push(r1, g1, b1, r1, g1, b1, r1, g1, b1);

        positions.push(...v0, ...v2, ...v3);
        colors.push(r2, g2, b2, r2, g2, b2, r2, g2, b2);
      } else {
        positions.push(...v0, ...v1, ...v3);
        colors.push(r1, g1, b1, r1, g1, b1, r1, g1, b1);

        positions.push(...v1, ...v2, ...v3);
        colors.push(r2, g2, b2, r2, g2, b2, r2, g2, b2);
      }
    }

    for (let y = 1; y <= SIZE_Y - 2; y++) {
      for (let z = zStart; z <= zEnd; z++) {
        for (let x = xStart; x <= xEnd; x++) {
          const d0 = density[idx(x, y, z)] > 0;

          if (x + 1 < SIZE_X) {
            const dx = density[idx(x + 1, y, z)] > 0;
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
            const dy = density[idx(x, y + 1, z)] > 0;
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
            const dz = density[idx(x, y, z + 1)] > 0;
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

    if (positions.length === 0) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, material);
    group.add(mesh);
    chunkMeshes[chunkIdx] = mesh;
  }

  function rebuildDirtyChunks(dirtySet) {
    for (const cIdx of dirtySet) {
      const cz = Math.floor(cIdx / chunksX);
      const cx = cIdx % chunksX;
      buildChunk(cx, cz);
    }
  }

  function markChunksAround(dirtySet, gx, gz) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = Math.floor((gx + dx) / CHUNK_SIZE);
        const cz = Math.floor((gz + dz) / CHUNK_SIZE);
        if (cx >= 0 && cx < chunksX && cz >= 0 && cz < chunksZ) {
          dirtySet.add(cz * chunksX + cx);
        }
      }
    }
  }

  for (let cz = 0; cz < chunksZ; cz++) {
    for (let cx = 0; cx < chunksX; cx++) {
      buildChunk(cx, cz);
    }
  }

  /**
   * Raycasts for the pickaxe and gathers all solid interior voxels inside a small forward cone
   * around the impact point (targeting 1–4 adjacent voxels cleanly per swing).
   */
  function raycastMineCone(origin, dir, maxDist = 3.5) {
    const step = 0.08;
    for (let t = 0.2; t <= maxDist; t += step) {
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      if (sampleDensity(px, py, pz) > 0) {
        // Center of the small mining cone slightly inside the struck surface
        const coneCenterX = px + dir.x * 0.35;
        const coneCenterY = py + dir.y * 0.35;
        const coneCenterZ = pz + dir.z * 0.35;

        const gx0 = Math.round(worldToGridX(coneCenterX));
        const gy0 = Math.round(worldToGridY(coneCenterY));
        const gz0 = Math.round(worldToGridZ(coneCenterZ));

        const coneRadius = 1.08; // Tight cone covering ~1–4 voxels
        const candidates = [];

        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const cx = gx0 + dx;
              const cy = gy0 + dy;
              const cz = gz0 + dz;
              if (!inInterior(cx, cy, cz)) continue;
              if (density[idx(cx, cy, cz)] <= 0) continue;

              const wx = gridToWorldX(cx);
              const wy = gridToWorldY(cy);
              const wz = gridToWorldZ(cz);

              const distToCenter = Math.hypot(wx - coneCenterX, wy - coneCenterY, wz - coneCenterZ);
              if (distToCenter > coneRadius) continue;

              // Ensure voxel lies inside a forward cone from the player's camera (~32 deg half-angle)
              const vx = wx - origin.x;
              const vy = wy - origin.y;
              const vz = wz - origin.z;
              const vLen = Math.hypot(vx, vy, vz);
              if (vLen > maxDist + 0.95) continue;
              const cosAngle = (vx * dir.x + vy * dir.y + vz * dir.z) / Math.max(0.001, vLen);
              if (cosAngle < 0.78 && distToCenter > 0.72) continue;

              candidates.push({ gx: cx, gy: cy, gz: cz, d: distToCenter });
            }
          }
        }

        if (candidates.length === 0) return null;
        candidates.sort((a, b) => a.d - b.d);

        // Cap to at most 4 voxels per cone swing so mining feels chunky and controlled
        const cells = candidates.slice(0, 4).map((c) => [c.gx, c.gy, c.gz]);
        return {
          cells,
          hitPos: new THREE.Vector3(px, py, pz),
        };
      }
    }
    return null;
  }

  /**
   * Carves a batch of voxels (e.g. from a small pickaxe cone), prunes any tiny floating specks,
   * and rebuilds touched chunks once.
   */
  function mineVoxels(cells) {
    if (!Array.isArray(cells) || cells.length === 0) return [];

    const dirty = new Set();
    const brokenPositions = [];
    let minX = SIZE_X, maxX = 0, minY = SIZE_Y, maxY = 0, minZ = SIZE_Z, maxZ = 0;

    for (const [gx, gy, gz] of cells) {
      if (!inInterior(gx, gy, gz)) continue;
      const i = idx(gx, gy, gz);
      if (density[i] <= 0) continue;

      density[i] = -0.82;
      markChunksAround(dirty, gx, gz);
      brokenPositions.push({
        x: gridToWorldX(gx),
        y: gridToWorldY(gy),
        z: gridToWorldZ(gz),
      });

      if (gx < minX) minX = gx;
      if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
      if (gz < minZ) minZ = gz;
      if (gz > maxZ) maxZ = gz;
    }

    if (brokenPositions.length === 0) return [];

    // Dissolve any tiny isolated hanging specks created by mining
    pruneTinyFloaters(minX - 2, maxX + 2, minY - 2, maxY + 2, minZ - 2, maxZ + 2, dirty);
    rebuildDirtyChunks(dirty);
    return brokenPositions;
  }

  /**
   * Carves a smooth spherical blast crater (Fireball: +50% radius = ~2.78m),
   * scorches the crater rim, dissolves tiny floating specks, and rebuilds touched chunks.
   */
  function carveSphere(wx, wy, wz, radius = 2.78) {
    const minX = Math.max(2, Math.floor(worldToGridX(wx - radius - 1.5)));
    const maxX = Math.min(SIZE_X - 3, Math.ceil(worldToGridX(wx + radius + 1.5)));
    const minY = Math.max(2, Math.floor(worldToGridY(wy - radius - 1.5)));
    const maxY = Math.min(SIZE_Y - 3, Math.ceil(worldToGridY(wy + radius + 1.5)));
    const minZ = Math.max(2, Math.floor(worldToGridZ(wz - radius - 1.5)));
    const maxZ = Math.min(SIZE_Z - 3, Math.ceil(worldToGridZ(wz + radius + 1.5)));

    const dirty = new Set();
    const destroyedPositions = [];
    const scorchRadius = radius + 1.45;

    for (let y = minY; y <= maxY; y++) {
      const cy = gridToWorldY(y);
      for (let z = minZ; z <= maxZ; z++) {
        const cz = gridToWorldZ(z);
        for (let x = minX; x <= maxX; x++) {
          const cx = gridToWorldX(x);
          const dist = Math.hypot(cx - wx, cy - wy, cz - wz);
          const i = idx(x, y, z);

          if (dist < radius + 0.6) {
            const blastVal = Math.max(-1.0, Math.min(1.0, (dist - radius) * 1.3));
            const wasSolid = density[i] > 0;
            if (blastVal < density[i]) {
              density[i] = blastVal;
              markChunksAround(dirty, x, z);
              if (wasSolid && density[i] <= 0) {
                destroyedPositions.push({ x: cx, y: cy, z: cz });
              }
            }
          }

          if (dist <= scorchRadius && density[i] > -0.25) {
            const intensity = Math.round(
              Math.max(0, 1 - Math.max(0, dist - radius * 0.72) / (scorchRadius - radius * 0.72)) * 225
            );
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(235, intensity);
              markChunksAround(dirty, x, z);
            }
          }
        }
      }
    }

    if (wy - scorchRadius <= gridToWorldY(2)) {
      for (let z = minZ; z <= maxZ; z++) {
        const cz = gridToWorldZ(z);
        for (let x = minX; x <= maxX; x++) {
          const cx = gridToWorldX(x);
          const dist = Math.hypot(cx - wx, gridToWorldY(1) - wy, cz - wz);
          if (dist <= scorchRadius) {
            const i = idx(x, 1, z);
            const intensity = Math.round((1 - dist / scorchRadius) * 205);
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(225, intensity);
              markChunksAround(dirty, x, z);
            }
          }
        }
      }
    }

    pruneTinyFloaters(minX - 1, maxX + 1, minY - 1, maxY + 1, minZ - 1, maxZ + 1, dirty);
    rebuildDirtyChunks(dirty);
    return destroyedPositions;
  }

  /**
   * Keeps any world PointLight strictly inside open air away from nearby stone faces.
   */
  const _lightNorm = new THREE.Vector3();
  function pushPointOutOfTerrain(pos, clearance = 0.34) {
    for (let iter = 0; iter < 5; iter++) {
      sampleAirNormal(pos.x, pos.y, pos.z, _lightNorm);
      const d = sampleDensity(
        pos.x - _lightNorm.x * clearance,
        pos.y - _lightNorm.y * clearance,
        pos.z - _lightNorm.z * clearance
      );
      if (d > 0) {
        pos.addScaledVector(_lightNorm, Math.min(0.28, d * 0.45 + 0.03));
      } else {
        break;
      }
    }
    return pos;
  }

  function findFloorY(wx, wz, startY) {
    for (let y = startY; y >= gridToWorldY(1); y -= 0.04) {
      if (sampleDensity(wx, y, wz) > 0) {
        return y + 0.04;
      }
    }
    return gridToWorldY(spawnFloorY);
  }

  const spawnAX = gridToWorldX(centerX - 1.1);
  const spawnBX = gridToWorldX(centerX + 1.1);
  const spawnZ = gridToWorldZ(centerZ);
  const spawnPoints = [
    new THREE.Vector3(spawnAX, findFloorY(spawnAX, spawnZ, gridToWorldY(spawnFloorY + 2.5)), spawnZ),
    new THREE.Vector3(spawnBX, findFloorY(spawnBX, spawnZ, gridToWorldY(spawnFloorY + 2.5)), spawnZ),
  ];

  // --- Smooth, Non-Jittering 65-Degree Slope Capsule Collision ---
  const _n = new THREE.Vector3();
  const _sc = new THREE.Vector3();

  function resolvePlayerCapsule(pos, vel, wasGrounded) {
    let grounded = false;
    let groundNormalY = 1.0;

    // 1. Resolve torso & head walls/ceilings first (purely horizontal/outward push on steep walls)
    const upperSpheres = [
      { yOff: 0.90, r: 0.36 },
      { yOff: 1.36, r: 0.34 },
    ];
    for (let iter = 0; iter < 3; iter++) {
      for (const s of upperSpheres) {
        _sc.set(pos.x, pos.y + s.yOff, pos.z);
        sampleAirNormal(_sc.x, _sc.y, _sc.z, _n);
        const pen = sampleDensity(_sc.x - _n.x * s.r, _sc.y - _n.y * s.r, _sc.z - _n.z * s.r);
        if (pen > 0) {
          const push = Math.min(0.22, pen * 0.50 + 0.004);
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

    // 2. Resolve foot sphere with strict 65-degree walkable vs slip separation!
    // On walkable slopes (normal.y >= cos(65°) ≈ 0.4226), push VERTICALLY UP so the player
    // NEVER slips sideways downhill or jitters on low/medium slopes!
    const footR = 0.36;
    for (let iter = 0; iter < 4; iter++) {
      _sc.set(pos.x, pos.y + footR, pos.z);
      sampleAirNormal(_sc.x, _sc.y, _sc.z, _n);
      const pen = sampleDensity(_sc.x - _n.x * footR, _sc.y - _n.y * footR, _sc.z - _n.z * footR);

      if (pen > 0) {
        const push = Math.min(0.22, pen * 0.50 + 0.004);
        if (_n.y >= WALKABLE_NORMAL_Y) {
          // Walkable ground/slope (<= 65 deg): push strictly upward along +Y (zero downhill slip!)
          pos.y += push / Math.max(0.45, _n.y);
          grounded = true;
          groundNormalY = _n.y;
          if (vel.y < 0) vel.y = 0;
        } else {
          // Steep wall (> 65 deg): slide/slip freely along surface normal
          pos.addScaledVector(_n, push);
          const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
          if (vn < 0) {
            vel.x -= _n.x * vn;
            vel.y -= _n.y * vn;
            vel.z -= _n.z * vn;
          }
        }
      } else {
        break;
      }
    }

    // 3. Smooth sphere-consistent ground-snap when standing or walking down walkable slopes (<= 65 deg)
    if (!grounded && wasGrounded && vel.y <= 0.15) {
      const maxSnap = 0.26;
      const probeCenterY = pos.y + footR - maxSnap;
      sampleAirNormal(pos.x, probeCenterY, pos.z, _n);
      if (_n.y >= WALKABLE_NORMAL_Y) {
        const footAt = (y) => sampleDensity(
          pos.x - _n.x * footR,
          y + footR - _n.y * footR,
          pos.z - _n.z * footR
        );
        if (footAt(pos.y - maxSnap) > 0) {
          let lo = pos.y - maxSnap;
          let hi = pos.y + 0.01;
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

  /**
   * Steps a bouncing/settling torch against the smooth density field with very high friction
   * and slope-sleep support (so torches never jitter on low slopes).
   */
  const _projNorm = new THREE.Vector3();
  function stepTorchProjectile(pos, vel, dt) {
    const radius = 0.24;
    const gravity = 17.5;
    const restitution = 0.05;
    const groundFriction = 32.0;

    vel.y -= gravity * dt;

    const speed = vel.length();
    const steps = Math.max(1, Math.min(6, Math.ceil((speed * dt) / 0.18)));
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
        );

        if (pen > 0) {
          const push = Math.min(0.22, pen * 0.52 + 0.008);
          if (_projNorm.y >= 0.52) {
            // Settle upward on low/medium slopes without slipping sideways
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
    if (shouldSleep) {
      vel.set(0, 0, 0);
    }

    return { grounded, shouldSleep };
  }

  /**
   * Steps a heavy gravity-drop fireball and returns true the instant it contacts terrain.
   */
  function stepFireballProjectile(pos, vel, dt, gravity = 22.0, radius = 0.22) {
    vel.y -= gravity * dt;
    const speed = vel.length();
    const steps = Math.max(1, Math.min(8, Math.ceil((speed * dt) / 0.16)));
    const subDt = dt / steps;

    for (let s = 0; s < steps; s++) {
      pos.addScaledVector(vel, subDt);
      if (sampleDensity(pos.x, pos.y, pos.z) > -0.05) {
        // Pull back slightly to the surface contact point for a crisp blast center
        sampleAirNormal(pos.x, pos.y, pos.z, _projNorm);
        pos.addScaledVector(_projNorm, radius * 0.35);
        return true; // impacted!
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
    resolvePlayerCapsule,
    stepTorchProjectile,
    stepFireballProjectile,
    dispose() {
      for (const m of chunkMeshes) {
        if (m) m.geometry.dispose();
      }
      material.dispose();
    },
  };
}
