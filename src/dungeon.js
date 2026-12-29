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
 * Deterministic 3D integer hash in [-1, 1] for subtle low-poly stone facet variation.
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

// Finer 3D scalar-field grid (Surface Nets produces smooth, connected low-poly caves)
export const VX = 1.15;
export const VY = 0.90;
export const VZ = 1.15;

const SIZE_X = 38;
const SIZE_Y = 16;
const SIZE_Z = 38;
const CHUNK_SIZE = 8;

// 12 edges of a unit dual cell (pairs of corner indices 0..7)
// Corner index bit layout: bit0 = x, bit1 = y, bit2 = z
const CELL_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7], // X-aligned edges
  [0, 2], [1, 3], [4, 6], [5, 7], // Y-aligned edges
  [0, 4], [1, 5], [2, 6], [3, 7], // Z-aligned edges
];

const CORNER_OFFSETS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];

/**
 * Generates a connected, smooth low-poly semi-voxel cave using 3D Surface Nets
 * over a continuous scalar density field (> 0 solid stone, <= 0 open air),
 * with matching continuous-field collision, single-voxel pickaxe mining, and dynamite carving.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  // Continuous signed density field in [-1, 1]: > 0 solid rock, <= 0 open air
  const density = new Float32Array(SIZE_X * SIZE_Y * SIZE_Z).fill(1.0);
  // 0..255 scorch darkening around explosions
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

  /**
   * Smoothly carves an ellipsoidal cave volume into the density field.
   */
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

          // Keep cavern floors gently walkable while walls & ceilings stay arched
          if (flatFloorY !== null) {
            const floorDist = (flatFloorY - y) * 0.72;
            d = Math.max(d, floorDist);
          }

          const val = Math.max(-1.0, Math.min(1.0, d * 1.45));
          const i = idx(x, y, z);
          if (val < density[i]) {
            density[i] = val;
          }
        }
      }
    }
  }

  /**
   * Adds a smooth low-poly rock feature (pillar, ledge, mound) back into the density field.
   */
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
          if (val > density[i]) {
            density[i] = val;
          }
        }
      }
    }
  }

  /**
   * Carves a smoothly sloped winding cave tunnel connecting two chambers at different elevations.
   */
  function carveSlopedTunnel(r0, r1) {
    const midX = (r0.x + r1.x) * 0.5 + (rng() - 0.5) * 4.5;
    const midZ = (r0.z + r1.z) * 0.5 + (rng() - 0.5) * 4.5;
    const midY = (r0.floorY + r1.floorY) * 0.5;

    const dist = Math.hypot(r1.x - r0.x, r1.z - r0.z);
    const steps = Math.max(10, Math.ceil(dist * 1.6));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      // Quadratic Bezier curve for organic cave bends
      const x = omt * omt * r0.x + 2 * omt * t * midX + t * t * r1.x;
      const z = omt * omt * r0.z + 2 * omt * t * midZ + t * t * r1.z;
      const floorY = omt * omt * r0.floorY + 2 * omt * t * midY + t * t * r1.floorY;

      carveEllipsoid(x, floorY + 1.8, z, 1.85, 2.25, 1.85, floorY);
    }
  }

  // 1. Central starting chamber at mid elevation (floorY = 5.0)
  const centerX = Math.floor(SIZE_X / 2);
  const centerZ = Math.floor(SIZE_Z / 2);
  const spawnFloorY = 5.0;
  carveEllipsoid(centerX, spawnFloorY + 2.5, centerZ, 4.4, 3.6, 4.4, spawnFloorY);

  // Add a smooth climbable rock ledge on one side of spawn chamber for immediate verticality
  const ledgeDir = rng() < 0.5 ? -1 : 1;
  addEllipsoid(centerX + ledgeDir * 3.1, spawnFloorY + 0.55, centerZ, 1.4, 0.95, 2.5);

  // 2. Carve 6–7 multi-elevation side caverns (sunken lower grottos + raised upper galleries)
  const rooms = [{ x: centerX, z: centerZ, floorY: spawnFloorY }];
  const elevationPalette = [2.6, 3.5, 5.0, 6.4, 7.6];
  const targetRooms = 7;

  for (let attempt = 0; attempt < 70 && rooms.length < targetRooms; attempt++) {
    const rx = 2.8 + rng() * 1.6;
    const rz = 2.8 + rng() * 1.6;
    const x = 5 + rng() * (SIZE_X - 10);
    const z = 5 + rng() * (SIZE_Z - 10);

    const tooClose = rooms.some((r) => Math.hypot(r.x - x, r.z - z) < 8.5);
    if (tooClose) continue;

    let floorY;
    if (rooms.length === 1) floorY = 7.4; // guaranteed elevated upper chamber
    else if (rooms.length === 2) floorY = 2.6; // guaranteed lower grotto
    else floorY = elevationPalette[Math.floor(rng() * elevationPalette.length)];

    const ry = 2.8 + rng() * 1.3;
    carveEllipsoid(x, floorY + ry * 0.72, z, rx, ry, rz, floorY);

    // Occasional smooth stone pillar or raised rock shelf inside larger chambers
    if (rx > 3.3 && rz > 3.3 && rng() < 0.65) {
      if (rng() < 0.55) {
        addEllipsoid(x + (rng() - 0.5) * 1.2, floorY + 2.2, z + (rng() - 0.5) * 1.2, 1.05, 3.5, 1.05);
      } else {
        addEllipsoid(x, floorY + 0.45, z, 1.7, 0.9, 1.7);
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

  // 4. Add subtle organic rock undulation (keeps floors comfortable & outer shell solid)
  for (let y = 2; y <= SIZE_Y - 3; y++) {
    for (let z = 2; z <= SIZE_Z - 3; z++) {
      for (let x = 2; x <= SIZE_X - 3; x++) {
        // Keep spawn center clean & flat
        if (Math.hypot(x - centerX, z - centerZ) < 2.6 && Math.abs(y - spawnFloorY) < 2.2) continue;
        const i = idx(x, y, z);
        if (Math.abs(density[i]) < 0.85) {
          const n = cellNoise(x, y, z, seed + 17) * 0.14;
          density[i] = Math.max(-1.0, Math.min(1.0, density[i] + n));
        }
      }
    }
  }

  // 5. Enforce indestructible solid bedrock outer shell (2-voxel border)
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
   * Returns unit normal pointing from solid rock OUT into open air.
   */
  function sampleAirNormal(wx, wy, wz, out = new THREE.Vector3()) {
    const eps = 0.22;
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

  // --- Chunked Surface Nets Mesher ---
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
   * Computes the smooth Surface Nets vertex inside dual cell (cx, cy, cz),
   * or returns null if all 8 corners have the same sign.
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

      const t = va / (va - vb);
      const oa = CORNER_OFFSETS[a];
      const ob = CORNER_OFFSETS[b];
      sx += oa[0] + (ob[0] - oa[0]) * t;
      sy += oa[1] + (ob[1] - oa[1]) * t;
      sz += oa[2] + (ob[2] - oa[2]) * t;
      crossings++;
    }

    if (crossings === 0) return null;

    const inv = 1 / crossings;
    // Tiny deterministic low-poly facet nudge keeps organic stone texture without jagged spikes
    const nx = cellNoise(cx, cy, cz, seed + 41) * 0.045;
    const ny = cellNoise(cx, cy, cz, seed + 53) * 0.035;
    const nz = cellNoise(cx, cy, cz, seed + 67) * 0.045;

    return [
      gridToWorldX(cx + sx * inv) + nx,
      gridToWorldY(cy + sy * inv) + ny,
      gridToWorldZ(cz + sz * inv) + nz,
    ];
  }

  function buildChunk(chunkX, chunkZ) {
    const chunkIdx = chunkZ * chunksX + chunkX;
    const oldMesh = chunkMeshes[chunkIdx];
    if (oldMesh) {
      group.remove(oldMesh);
      oldMesh.geometry.dispose();
      chunkMeshes[chunkIdx] = null;
    }

    // Edge coordinates owned by this chunk
    const xStart = Math.max(1, chunkX * CHUNK_SIZE);
    const zStart = Math.max(1, chunkZ * CHUNK_SIZE);
    const xEnd = Math.min(SIZE_X - 2, (chunkX + 1) * CHUNK_SIZE - 1);
    const zEnd = Math.min(SIZE_Z - 2, (chunkZ + 1) * CHUNK_SIZE - 1);

    // Local cache of dual-cell vertices covering [xStart-1 .. xEnd] x [0 .. SIZE_Y-2] x [zStart-1 .. zEnd]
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

    function pushQuad(v0, v1, v2, v3, gx, gy, gz) {
      if (!v0 || !v1 || !v2 || !v3) return;

      const sVal = scorch[idx(gx, gy, gz)] / 255;
      const elevTint = (gy / SIZE_Y) * 0.07;
      const noiseTint = cellNoise(gx, gy, gz, seed + 89) * 0.032;
      const isBedrock = gy <= 2 || gx <= 2 || gx >= SIZE_X - 3 || gz <= 2 || gz >= SIZE_Z - 3;
      const base = (isBedrock ? 0.18 : 0.28 + elevTint) + noiseTint;
      const charMult = 1 - sVal * 0.68;

      const c1 = Math.max(0.03, Math.min(1, (base + 0.018) * charMult));
      const c2 = Math.max(0.03, Math.min(1, (base - 0.012) * charMult));

      const r1 = c1 * 0.97, g1 = c1 * 0.94, b1 = c1 * 0.90;
      const r2 = c2 * 0.96, g2 = c2 * 0.93, b2 = c2 * 0.90;

      positions.push(...v0, ...v1, ...v2);
      colors.push(r1, g1, b1, r1, g1, b1, r1, g1, b1);

      positions.push(...v0, ...v2, ...v3);
      colors.push(r2, g2, b2, r2, g2, b2, r2, g2, b2);
    }

    for (let y = 1; y <= SIZE_Y - 2; y++) {
      for (let z = zStart; z <= zEnd; z++) {
        for (let x = xStart; x <= xEnd; x++) {
          const d0 = density[idx(x, y, z)] > 0;

          // Edge along +X: (x,y,z) -> (x+1,y,z)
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

          // Edge along +Y: (x,y,z) -> (x,y+1,z)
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

          // Edge along +Z: (x,y,z) -> (x,y,z+1)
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

  // Initial build of all chunks
  for (let cz = 0; cz < chunksZ; cz++) {
    for (let cx = 0; cx < chunksX; cx++) {
      buildChunk(cx, cz);
    }
  }

  /**
   * Breaks a single voxel at integer grid coordinates (gx, gy, gz) with a pickaxe.
   * Respects indestructible bedrock shell. Rebuilds touched chunks smoothly.
   */
  function mineVoxel(gx, gy, gz) {
    if (!inInterior(gx, gy, gz)) return null;
    const i = idx(gx, gy, gz);
    if (density[i] <= 0) return null;

    // Carve this single grid node cleanly into air while keeping smooth connected walls
    density[i] = -0.78;
    const dirty = new Set();
    markChunksAround(dirty, gx, gz);

    // Lightly soften immediate neighbors only slightly if very sharp so cavity connects organically
    const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (const [dx, dy, dz] of dirs) {
      const nx = gx + dx, ny = gy + dy, nz = gz + dz;
      if (!inInterior(nx, ny, nz)) continue;
      const ni = idx(nx, ny, nz);
      if (density[ni] > 0.35) {
        density[ni] = Math.max(0.25, density[ni] - 0.12);
      }
    }

    rebuildDirtyChunks(dirty);
    return {
      x: gridToWorldX(gx),
      y: gridToWorldY(gy),
      z: gridToWorldZ(gz),
    };
  }

  /**
   * Destroys non-bedrock stone in a tight smooth spherical radius (dynamite blast),
   * scorches the surviving crater rim, and rebuilds only touched chunks.
   */
  function carveSphere(wx, wy, wz, radius = 1.85) {
    const minX = Math.max(2, Math.floor(worldToGridX(wx - radius - 1.4)));
    const maxX = Math.min(SIZE_X - 3, Math.ceil(worldToGridX(wx + radius + 1.4)));
    const minY = Math.max(2, Math.floor(worldToGridY(wy - radius - 1.4)));
    const maxY = Math.min(SIZE_Y - 3, Math.ceil(worldToGridY(wy + radius + 1.4)));
    const minZ = Math.max(2, Math.floor(worldToGridZ(wz - radius - 1.4)));
    const maxZ = Math.min(SIZE_Z - 3, Math.ceil(worldToGridZ(wz + radius + 1.4)));

    const dirty = new Set();
    const destroyedPositions = [];
    const scorchRadius = radius + 1.25;

    for (let y = minY; y <= maxY; y++) {
      const cy = gridToWorldY(y);
      for (let z = minZ; z <= maxZ; z++) {
        const cz = gridToWorldZ(z);
        for (let x = minX; x <= maxX; x++) {
          const cx = gridToWorldX(x);
          const dist = Math.hypot(cx - wx, cy - wy, cz - wz);
          const i = idx(x, y, z);

          if (dist < radius + 0.55) {
            // Smooth spherical signed field: negative inside blast sphere, positive outside
            const blastVal = Math.max(-1.0, Math.min(1.0, (dist - radius) * 1.35));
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
            const intensity = Math.round(Math.max(0, 1 - Math.max(0, dist - radius * 0.7) / (scorchRadius - radius * 0.7)) * 220);
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(235, intensity);
              markChunksAround(dirty, x, z);
            }
          }
        }
      }
    }

    // Scorch bedrock floor if blast is close to the bottom without destroying bedrock
    if (wy - scorchRadius <= gridToWorldY(2)) {
      for (let z = minZ; z <= maxZ; z++) {
        const cz = gridToWorldZ(z);
        for (let x = minX; x <= maxX; x++) {
          const cx = gridToWorldX(x);
          const dist = Math.hypot(cx - wx, gridToWorldY(1) - wy, cz - wz);
          if (dist <= scorchRadius) {
            const i = idx(x, 1, z);
            const intensity = Math.round((1 - dist / scorchRadius) * 200);
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(225, intensity);
              markChunksAround(dirty, x, z);
            }
          }
        }
      }
    }

    rebuildDirtyChunks(dirty);
    return destroyedPositions;
  }

  /**
   * Raycasts through the smooth density field to find the exact rock voxel aimed at by the pickaxe.
   */
  function raycastMineTarget(origin, dir, maxDist = 3.2) {
    const step = 0.08;
    for (let t = 0.2; t <= maxDist; t += step) {
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      if (sampleDensity(px, py, pz) > 0) {
        // Nudge slightly into the surface to pick the primary solid grid node
        const gx = Math.round(worldToGridX(px + dir.x * 0.22));
        const gy = Math.round(worldToGridY(py + dir.y * 0.22));
        const gz = Math.round(worldToGridZ(pz + dir.z * 0.22));

        // Find the closest solid interior node around (gx, gy, gz)
        let best = null;
        let bestD = Infinity;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const cx = gx + dx, cy = gy + dy, cz = gz + dz;
              if (!inInterior(cx, cy, cz)) continue;
              if (density[idx(cx, cy, cz)] > 0) {
                const d = Math.hypot(gridToWorldX(cx) - px, gridToWorldY(cy) - py, gridToWorldZ(cz) - pz);
                if (d < bestD) {
                  bestD = d;
                  best = { gx: cx, gy: cy, gz: cz, hitPos: new THREE.Vector3(px, py, pz) };
                }
              }
            }
          }
        }
        return best;
      }
    }
    return null;
  }

  /**
   * Keeps any dynamic light source safely inside open air (prevents light clipping into terrain).
   */
  const _lightNorm = new THREE.Vector3();
  function pushPointOutOfTerrain(pos, clearance = 0.26) {
    for (let iter = 0; iter < 4; iter++) {
      sampleAirNormal(pos.x, pos.y, pos.z, _lightNorm);
      const probeX = pos.x - _lightNorm.x * clearance;
      const probeY = pos.y - _lightNorm.y * clearance;
      const probeZ = pos.z - _lightNorm.z * clearance;
      const d = sampleDensity(probeX, probeY, probeZ);
      if (d > 0) {
        const push = Math.min(0.28, d * 0.42 + 0.03);
        pos.addScaledVector(_lightNorm, push);
      } else {
        break;
      }
    }
    return pos;
  }

  /**
   * Finds the exact floor height under (wx, wz) near startY so spawns land cleanly on the surface.
   */
  function findFloorY(wx, wz, startY) {
    for (let y = startY; y >= gridToWorldY(1); y -= 0.05) {
      if (sampleDensity(wx, y, wz) > 0) {
        return y + 0.05;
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

  // --- Smooth Capsule-vs-Density-Field Player Collision ---
  const _n = new THREE.Vector3();
  const _sphereCenter = new THREE.Vector3();

  function resolvePlayerCapsule(pos, vel, wasGrounded) {
    let grounded = false;

    // 3 spheres representing player feet, torso, and head
    const spheres = [
      { yOff: 0.36, r: 0.36 },
      { yOff: 0.90, r: 0.36 },
      { yOff: 1.36, r: 0.34 },
    ];

    // 4 relaxation iterations keep curved walls, ramps, and narrow tunnels rock-solid
    for (let iter = 0; iter < 4; iter++) {
      for (const s of spheres) {
        _sphereCenter.set(pos.x, pos.y + s.yOff, pos.z);
        sampleAirNormal(_sphereCenter.x, _sphereCenter.y, _sphereCenter.z, _n);

        // Check surface penetration at the point on the sphere closest to rock
        const surfX = _sphereCenter.x - _n.x * s.r;
        const surfY = _sphereCenter.y - _n.y * s.r;
        const surfZ = _sphereCenter.z - _n.z * s.r;
        const pen = sampleDensity(surfX, surfY, surfZ);

        if (pen > 0) {
          // Convert density into conservative world-space push distance
          const push = Math.min(0.24, pen * 0.55 + 0.008);
          pos.addScaledVector(_n, push);

          // Remove velocity heading into the surface
          const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
          if (vn < 0) {
            if (_n.y > 0.62) {
              // Walkable floor or smooth slope: zero downward velocity without sliding sideways
              grounded = true;
              if (vel.y < 0) vel.y = 0;
            } else {
              // Steep wall or ceiling: slide cleanly along surface tangent
              vel.x -= _n.x * vn;
              vel.y -= _n.y * vn;
              vel.z -= _n.z * vn;
            }
          } else if (_n.y > 0.62) {
            grounded = true;
          }
        }
      }
    }

    // Gentle ground-snap when walking down smooth ramps (prevents hopping while walking downhill)
    if (!grounded && wasGrounded && vel.y <= 0.1) {
      const probeY = pos.y - 0.14;
      if (sampleDensity(pos.x, probeY, pos.z) > 0) {
        sampleAirNormal(pos.x, probeY, pos.z, _n);
        if (_n.y > 0.62) {
          // Binary refine exact surface contact
          let lo = probeY;
          let hi = pos.y + 0.05;
          for (let k = 0; k < 5; k++) {
            const mid = (lo + hi) * 0.5;
            if (sampleDensity(pos.x, mid, pos.z) > 0) lo = mid;
            else hi = mid;
          }
          pos.y = hi;
          vel.y = 0;
          grounded = true;
        }
      }
    }

    return grounded;
  }

  /**
   * Steps a bouncing projectile (torch or dynamite) against the smooth density field.
   * Supports low-roll torches (high ground damping + stop threshold) and bouncy dynamite.
   */
  const _projNorm = new THREE.Vector3();
  function stepProjectile(pos, vel, dt, {
    radius = 0.18,
    restitution = 0.25,
    groundFriction = 10.0,
    stopSpeed = 0.15,
    gravity = 17.5,
  } = {}) {
    vel.y -= gravity * dt;

    const speed = vel.length();
    const steps = Math.max(1, Math.min(6, Math.ceil((speed * dt) / 0.18)));
    const subDt = dt / steps;
    let grounded = false;

    for (let s = 0; s < steps; s++) {
      pos.addScaledVector(vel, subDt);

      // Resolve against smooth surface normal
      for (let iter = 0; iter < 3; iter++) {
        sampleAirNormal(pos.x, pos.y, pos.z, _projNorm);
        const surfX = pos.x - _projNorm.x * radius;
        const surfY = pos.y - _projNorm.y * radius;
        const surfZ = pos.z - _projNorm.z * radius;
        const pen = sampleDensity(surfX, surfY, surfZ);

        if (pen > 0) {
          const push = Math.min(0.22, pen * 0.52 + 0.01);
          pos.addScaledVector(_projNorm, push);

          const vn = vel.x * _projNorm.x + vel.y * _projNorm.y + vel.z * _projNorm.z;
          if (vn < 0) {
            if (_projNorm.y > 0.6 && Math.abs(vn) < 1.6) {
              // Settle onto floor instead of micro-bouncing
              vel.x -= _projNorm.x * vn;
              vel.y -= _projNorm.y * vn;
              vel.z -= _projNorm.z * vn;
              grounded = true;
            } else {
              // Reflect along surface normal
              vel.x -= (1 + restitution) * vn * _projNorm.x;
              vel.y -= (1 + restitution) * vn * _projNorm.y;
              vel.z -= (1 + restitution) * vn * _projNorm.z;
            }
          }

          if (_projNorm.y > 0.6) {
            grounded = true;
            const drag = Math.exp(-groundFriction * subDt);
            vel.x *= drag;
            vel.z *= drag;
          }
        } else {
          break;
        }
      }
    }

    // Crisp stop threshold so torches don't creep or roll endlessly down mild slopes
    if (grounded) {
      const hSpeed = Math.hypot(vel.x, vel.z);
      if (hSpeed < stopSpeed) {
        vel.x = 0;
        vel.z = 0;
      }
      if (Math.abs(vel.y) < 0.25) vel.y = 0;
    }

    return grounded;
  }

  return {
    mesh: group,
    spawnPoints,
    mineVoxel,
    carveSphere,
    raycastMineTarget,
    sampleDensity,
    sampleAirNormal,
    pushPointOutOfTerrain,
    resolvePlayerCapsule,
    stepProjectile,
    dispose() {
      for (const m of chunkMeshes) {
        if (m) m.geometry.dispose();
      }
      material.dispose();
    },
  };
}
