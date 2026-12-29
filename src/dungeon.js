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
 * Deterministic 3D integer vertex hash in [-1, 1] for seamless semi-voxel displacement.
 * Shared integer lattice corners guarantee zero cracks across faces and chunk boundaries.
 */
function vertexNoise(ix, iy, iz, salt) {
  let n = Math.imul(ix, 374761393)
    ^ Math.imul(iy, 668265263)
    ^ Math.imul(iz, 2147483647)
    ^ Math.imul(salt, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return ((n >>> 0) / 4294967295) * 2 - 1;
}

// 2x finer voxel resolution compared to initial prototype (was 2.4m x 1.45m)
export const VX = 1.2;
export const VY = 0.85;
export const VZ = 1.2;

const SIZE_X = 36;
const SIZE_Y = 14;
const SIZE_Z = 36;
const CHUNK_SIZE = 8;

/**
 * Generates a 3D destructible low-poly semi-voxel cave with verticality
 * (multi-tier chambers, stepped ramps, ledges, pillars) and chunked mesh updates.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  // 1 = solid stone, 0 = air
  const voxels = new Uint8Array(SIZE_X * SIZE_Y * SIZE_Z).fill(1);
  // 0..255 blast scorch level on surviving stone voxels near explosions
  const scorch = new Uint8Array(SIZE_X * SIZE_Y * SIZE_Z);

  const halfW = (SIZE_X * VX) / 2;
  const halfD = (SIZE_Z * VZ) / 2;

  const idx = (x, y, z) => (y * SIZE_Z + z) * SIZE_X + x;
  const inInterior = (x, y, z) =>
    x >= 1 && x < SIZE_X - 1 &&
    y >= 1 && y < SIZE_Y - 1 &&
    z >= 1 && z < SIZE_Z - 1;

  function isSolid(x, y, z) {
    if (x < 0 || x >= SIZE_X || y < 0 || y >= SIZE_Y || z < 0 || z >= SIZE_Z) {
      return true;
    }
    return voxels[idx(x, y, z)] !== 0;
  }

  function carveColumn(x, z, floorY, heightVoxels) {
    for (let y = floorY; y < floorY + heightVoxels; y++) {
      if (inInterior(x, y, z)) {
        voxels[idx(x, y, z)] = 0;
      }
    }
  }

  function carveRoom(cx, cz, rx, rz, floorY, roomHeight) {
    for (let z = cz - rz; z <= cz + rz; z++) {
      for (let x = cx - rx; x <= cx + rx; x++) {
        if (x < 2 || x >= SIZE_X - 2 || z < 2 || z >= SIZE_Z - 2) continue;
        // Slightly round off corners for a cave-like feel
        const dx = (x - cx) / (rx + 0.45);
        const dz = (z - cz) / (rz + 0.45);
        if (dx * dx + dz * dz > 1.18 && rng() < 0.72) continue;

        const ceilJitter = rng() < 0.3 ? -1 : 0;
        carveColumn(x, z, floorY, Math.max(3, roomHeight + ceilJitter));
      }
    }
  }

  /**
   * Carves a stepped tunnel between two rooms at potentially different floor elevations.
   * Changes elevation gradually (1 voxel step at a time) so players can easily jump up/down.
   */
  function carveSteppedCorridor(r0, r1) {
    const path = [];
    let x = r0.x;
    let z = r0.z;
    const horizFirst = rng() < 0.5;

    const pushStep = () => path.push({ x, z });
    pushStep();

    const walkX = () => {
      while (x !== r1.x) {
        x += x < r1.x ? 1 : -1;
        pushStep();
      }
    };
    const walkZ = () => {
      while (z !== r1.z) {
        z += z < r1.z ? 1 : -1;
        pushStep();
      }
    };

    if (horizFirst) {
      walkX();
      walkZ();
    } else {
      walkZ();
      walkX();
    }

    const total = Math.max(1, path.length - 1);
    for (let i = 0; i < path.length; i++) {
      const t = i / total;
      const curFloor = Math.round(r0.floorY + (r1.floorY - r0.floorY) * t);
      const p = path[i];

      // Carve 2-voxel-wide tunnel with generous 4-voxel headroom for jumping up steps
      for (let oz = 0; oz <= 1; oz++) {
        for (let ox = 0; ox <= 1; ox++) {
          const tx = p.x + ox;
          const tz = p.z + oz;
          if (tx < 2 || tx >= SIZE_X - 2 || tz < 2 || tz >= SIZE_Z - 2) continue;
          carveColumn(tx, tz, curFloor, 4);
        }
      }
    }
  }

  // 1. Central starting chamber at mid-elevation (floorY = 4, ceiling up to y = 10)
  const centerX = Math.floor(SIZE_X / 2);
  const centerZ = Math.floor(SIZE_Z / 2);
  const spawnFloorY = 4;
  carveRoom(centerX, centerZ, 3, 3, spawnFloorY, 6);

  // Add a small climbable 1-voxel stone ledge along one edge of the spawn chamber for immediate verticality
  const ledgeSide = rng() < 0.5 ? -3 : 3;
  for (let d = -2; d <= 2; d++) {
    const lx = centerX + ledgeSide;
    const lz = centerZ + d;
    if (inInterior(lx, spawnFloorY, lz)) {
      voxels[idx(lx, spawnFloorY, lz)] = 1;
    }
  }

  // 2. Carve 6–8 side caverns at varied vertical elevations (lower grottos, mid rooms, upper galleries)
  const rooms = [{ x: centerX, z: centerZ, floorY: spawnFloorY }];
  const elevationPalette = [2, 3, 4, 5, 6, 7];
  const targetRooms = 7 + Math.floor(rng() * 2);

  for (let attempt = 0; attempt < 60 && rooms.length < targetRooms; attempt++) {
    const rx = 2 + Math.floor(rng() * 2); // 5x5 to 7x7 voxels
    const rz = 2 + Math.floor(rng() * 2);
    const x = 3 + rx + Math.floor(rng() * (SIZE_X - 6 - rx * 2));
    const z = 3 + rz + Math.floor(rng() * (SIZE_Z - 6 - rz * 2));

    const tooClose = rooms.some((r) => Math.hypot(r.x - x, r.z - z) < 7.5);
    if (tooClose) continue;

    // Pick diverse elevations (ensure both lower & higher caverns appear!)
    let floorY;
    if (rooms.length === 1) floorY = 6 + Math.floor(rng() * 2); // guaranteed high cavern
    else if (rooms.length === 2) floorY = 2; // guaranteed sunken lower grotto
    else floorY = elevationPalette[Math.floor(rng() * elevationPalette.length)];

    const roomHeight = Math.min(SIZE_Y - 1 - floorY, 4 + Math.floor(rng() * 3));
    carveRoom(x, z, rx, rz, floorY, Math.max(4, roomHeight));

    // Optional interior rock pillar or raised center stepping stone in larger rooms
    if (rx >= 3 && rz >= 3 && rng() < 0.65) {
      if (rng() < 0.5) {
        // Full stone pillar
        for (let y = floorY; y < floorY + roomHeight; y++) {
          if (inInterior(x, y, z)) voxels[idx(x, y, z)] = 1;
        }
      } else {
        // Raised 1-voxel rock platform
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (inInterior(x + dx, floorY, z + dz) && rng() < 0.85) {
              voxels[idx(x + dx, floorY, z + dz)] = 1;
            }
          }
        }
      }
    }

    rooms.push({ x, z, floorY });
  }

  // 3. Connect rooms with stepped corridors + 2 loops
  for (let i = 1; i < rooms.length; i++) {
    // Connect to nearest existing earlier room so tunnels stay crisp and natural
    let best = rooms[0];
    let bestDist = Infinity;
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(rooms[j].x - rooms[i].x, rooms[j].z - rooms[i].z);
      if (d < bestDist) {
        bestDist = d;
        best = rooms[j];
      }
    }
    carveSteppedCorridor(best, rooms[i]);
  }
  for (let i = 0; i < 2 && rooms.length >= 3; i++) {
    const a = rooms[Math.floor(rng() * rooms.length)];
    const b = rooms[Math.floor(rng() * rooms.length)];
    if (a !== b) carveSteppedCorridor(a, b);
  }

  // 4. Organic cave stalactites / rough wall nibbles (keeps spawn area clear)
  for (let z = 3; z < SIZE_Z - 3; z++) {
    for (let x = 3; x < SIZE_X - 3; x++) {
      if (Math.abs(x - centerX) <= 2 && Math.abs(z - centerZ) <= 2) continue;
      // Find ceiling voxel above open space and occasionally hang a 1-voxel stalactite
      for (let y = SIZE_Y - 2; y >= 5; y--) {
        if (voxels[idx(x, y, z)] === 1 && voxels[idx(x, y - 1, z)] === 0 && voxels[idx(x, y - 2, z)] === 0 && voxels[idx(x, y - 3, z)] === 0) {
          if (rng() < 0.055) {
            voxels[idx(x, y - 1, z)] = 1;
          }
          break;
        }
      }
    }
  }

  // Keep spawn area strictly open & flat so both players always spawn cleanly
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      carveColumn(centerX + dx, centerZ + dz, spawnFloorY, 4);
      voxels[idx(centerX + dx, spawnFloorY - 1, centerZ + dz)] = 1;
    }
  }

  // --- Semi-Voxel Chunked Mesh Builder ---
  const group = new THREE.Group();
  group.name = 'CaveVoxelGroup';

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.94,
    metalness: 0.03,
  });

  const chunksX = Math.ceil(SIZE_X / CHUNK_SIZE);
  const chunksZ = Math.ceil(SIZE_Z / CHUNK_SIZE);
  const chunkMeshes = new Array(chunksX * chunksZ).fill(null);

  function getLatticePoint(vx, vy, vz) {
    const baseX = vx * VX - halfW;
    const baseY = vy * VY;
    const baseZ = vz * VZ - halfD;

    // Subtle rock jitter proportional to the finer voxel scale (keeps steps walkable & seams watertight)
    const jx = vertexNoise(vx, vy, vz, seed + 11) * 0.13;
    const jy = vertexNoise(vx, vy, vz, seed + 23) * 0.085;
    const jz = vertexNoise(vx, vy, vz, seed + 37) * 0.13;

    return [baseX + jx, baseY + jy, baseZ + jz];
  }

  function buildChunk(cx, cz) {
    const chunkIdx = cz * chunksX + cx;
    const oldMesh = chunkMeshes[chunkIdx];
    if (oldMesh) {
      group.remove(oldMesh);
      oldMesh.geometry.dispose();
      chunkMeshes[chunkIdx] = null;
    }

    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const x1 = Math.min(SIZE_X, x0 + CHUNK_SIZE);
    const z1 = Math.min(SIZE_Z, z0 + CHUNK_SIZE);

    const positions = [];
    const colors = [];

    function pushQuad(p0, p1, p2, p3, baseTone, shadeDelta, scorchFactor) {
      const charMult = 1 - scorchFactor * 0.68;
      const c1 = Math.max(0.03, Math.min(1, (baseTone + shadeDelta) * charMult));
      const c2 = Math.max(0.03, Math.min(1, (baseTone - shadeDelta * 0.5) * charMult));

      const r1 = c1 * 0.98, g1 = c1 * 0.94, b1 = c1 * 0.90;
      const r2 = c2 * 0.96, g2 = c2 * 0.93, b2 = c2 * 0.90;

      positions.push(...p0, ...p1, ...p2);
      colors.push(r1, g1, b1, r1, g1, b1, r1, g1, b1);

      positions.push(...p0, ...p2, ...p3);
      colors.push(r2, g2, b2, r2, g2, b2, r2, g2, b2);
    }

    for (let y = 0; y < SIZE_Y; y++) {
      for (let z = z0; z < z1; z++) {
        for (let x = x0; x < x1; x++) {
          if (voxels[idx(x, y, z)] === 0) continue;

          const sVal = scorch[idx(x, y, z)] / 255;
          const elevTint = (y / SIZE_Y) * 0.06;
          const blockNoise = vertexNoise(x, y, z, seed + 71) * 0.04;
          const isBedrock = y === 0 || x === 0 || x === SIZE_X - 1 || z === 0 || z === SIZE_Z - 1;
          const base = (isBedrock ? 0.17 : 0.30 + elevTint) + blockNoise;

          // Emit only faces adjacent to air (y/x/z within bounds and air)
          // +Y Top face (floor/ledge surface)
          if (y + 1 < SIZE_Y && voxels[idx(x, y + 1, z)] === 0) {
            pushQuad(
              getLatticePoint(x, y + 1, z),
              getLatticePoint(x, y + 1, z + 1),
              getLatticePoint(x + 1, y + 1, z + 1),
              getLatticePoint(x + 1, y + 1, z),
              base + 0.03,
              0.024,
              sVal
            );
          }

          // -Y Bottom face (ceiling/overhang)
          if (y - 1 >= 0 && voxels[idx(x, y - 1, z)] === 0) {
            pushQuad(
              getLatticePoint(x, y, z),
              getLatticePoint(x + 1, y, z),
              getLatticePoint(x + 1, y, z + 1),
              getLatticePoint(x, y, z + 1),
              base - 0.06,
              0.022,
              sVal
            );
          }

          // +Z South face (normal +Z)
          if (z + 1 < SIZE_Z && voxels[idx(x, y, z + 1)] === 0) {
            pushQuad(
              getLatticePoint(x, y, z + 1),
              getLatticePoint(x + 1, y, z + 1),
              getLatticePoint(x + 1, y + 1, z + 1),
              getLatticePoint(x, y + 1, z + 1),
              base,
              0.028,
              sVal
            );
          }

          // -Z North face (normal -Z)
          if (z - 1 >= 0 && voxels[idx(x, y, z - 1)] === 0) {
            pushQuad(
              getLatticePoint(x + 1, y, z),
              getLatticePoint(x, y, z),
              getLatticePoint(x, y + 1, z),
              getLatticePoint(x + 1, y + 1, z),
              base,
              0.028,
              sVal
            );
          }

          // +X East face (normal +X)
          if (x + 1 < SIZE_X && voxels[idx(x + 1, y, z)] === 0) {
            pushQuad(
              getLatticePoint(x + 1, y, z + 1),
              getLatticePoint(x + 1, y, z),
              getLatticePoint(x + 1, y + 1, z),
              getLatticePoint(x + 1, y + 1, z + 1),
              base - 0.015,
              0.028,
              sVal
            );
          }

          // -X West face (normal -X)
          if (x - 1 >= 0 && voxels[idx(x - 1, y, z)] === 0) {
            pushQuad(
              getLatticePoint(x, y, z),
              getLatticePoint(x, y, z + 1),
              getLatticePoint(x, y + 1, z + 1),
              getLatticePoint(x, y + 1, z),
              base - 0.015,
              0.028,
              sVal
            );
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

  // Initial build of all chunks
  for (let cz = 0; cz < chunksZ; cz++) {
    for (let cx = 0; cx < chunksX; cx++) {
      buildChunk(cx, cz);
    }
  }

  /**
   * Destroys non-bedrock voxels inside a tight spherical radius around (wx, wy, wz),
   * scorches adjacent surviving stone, and rebuilds only the touched chunks.
   */
  function carveSphere(wx, wy, wz, radius = 1.95) {
    const minX = Math.max(1, Math.floor((wx - radius - 1.2 + halfW) / VX));
    const maxX = Math.min(SIZE_X - 2, Math.floor((wx + radius + 1.2 + halfW) / VX));
    const minY = Math.max(1, Math.floor((wy - radius - 1.0) / VY));
    const maxY = Math.min(SIZE_Y - 2, Math.floor((wy + radius + 1.0) / VY));
    const minZ = Math.max(1, Math.floor((wz - radius - 1.2 + halfD) / VZ));
    const maxZ = Math.min(SIZE_Z - 2, Math.floor((wz + radius + 1.2 + halfD) / VZ));

    const dirtyChunks = new Set();
    const destroyedPositions = [];
    const scorchRadius = radius + 1.15;

    function markChunkNeighborhood(gx, gz) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = Math.floor((gx + dx) / CHUNK_SIZE);
          const cz = Math.floor((gz + dz) / CHUNK_SIZE);
          if (cx >= 0 && cx < chunksX && cz >= 0 && cz < chunksZ) {
            dirtyChunks.add(cz * chunksX + cx);
          }
        }
      }
    }

    for (let y = minY; y <= maxY; y++) {
      const cy = (y + 0.5) * VY;
      for (let z = minZ; z <= maxZ; z++) {
        const cz = (z + 0.5) * VZ - halfD;
        for (let x = minX; x <= maxX; x++) {
          const cx = (x + 0.5) * VX - halfW;
          const dist = Math.hypot(cx - wx, cy - wy, cz - wz);
          const i = idx(x, y, z);

          if (dist <= radius) {
            if (voxels[i] !== 0) {
              voxels[i] = 0;
              destroyedPositions.push({ x: cx, y: cy, z: cz });
              markChunkNeighborhood(x, z);
            }
          } else if (dist <= scorchRadius && voxels[i] !== 0) {
            const intensity = Math.round((1 - (dist - radius) / (scorchRadius - radius)) * 210);
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(240, intensity);
              markChunkNeighborhood(x, z);
            }
          }
        }
      }
    }

    // Also scorch bedrock floor directly beneath the blast (without destroying it!)
    if (wy - scorchRadius <= VY) {
      for (let z = minZ; z <= maxZ; z++) {
        const cz = (z + 0.5) * VZ - halfD;
        for (let x = minX; x <= maxX; x++) {
          const cx = (x + 0.5) * VX - halfW;
          const dist = Math.hypot(cx - wx, 0.5 * VY - wy, cz - wz);
          if (dist <= scorchRadius) {
            const i = idx(x, 0, z);
            const intensity = Math.round((1 - dist / scorchRadius) * 200);
            if (intensity > scorch[i]) {
              scorch[i] = Math.min(230, intensity);
              markChunkNeighborhood(x, z);
            }
          }
        }
      }
    }

    for (const cIdx of dirtyChunks) {
      const cz = Math.floor(cIdx / chunksX);
      const cx = cIdx % chunksX;
      buildChunk(cx, cz);
    }

    return destroyedPositions;
  }

  function worldToGridX(wx) { return Math.floor((wx + halfW) / VX); }
  function worldToGridY(wy) { return Math.floor(wy / VY); }
  function worldToGridZ(wz) { return Math.floor((wz + halfD) / VZ); }

  function gridToWorld(gx, gy, gz) {
    return new THREE.Vector3(
      (gx + 0.5) * VX - halfW,
      gy * VY,
      (gz + 0.5) * VZ - halfD
    );
  }

  // Two side-by-side spawn positions inside the central chamber
  const spawnPoints = [
    gridToWorld(centerX - 1, spawnFloorY, centerZ),
    gridToWorld(centerX + 1, spawnFloorY, centerZ),
  ];

  /**
   * 3D cylinder-vs-voxel collision with separate horizontal & vertical resolution.
   */
  function resolvePlayerHorizontal(pos, radius = 0.36, height = 1.62) {
    const minY = worldToGridY(pos.y + 0.12);
    const maxY = worldToGridY(pos.y + height - 0.06);
    const gx = worldToGridX(pos.x);
    const gz = worldToGridZ(pos.z);

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;

        let columnBlocked = false;
        for (let y = minY; y <= maxY; y++) {
          if (isSolid(cx, y, cz)) {
            columnBlocked = true;
            break;
          }
        }
        if (!columnBlocked) continue;

        const minX = cx * VX - halfW - 0.07;
        const maxX = (cx + 1) * VX - halfW + 0.07;
        const minZ = cz * VZ - halfD - 0.07;
        const maxZ = (cz + 1) * VZ - halfD + 0.07;

        const closestX = Math.max(minX, Math.min(pos.x, maxX));
        const closestZ = Math.max(minZ, Math.min(pos.z, maxZ));

        const distX = pos.x - closestX;
        const distZ = pos.z - closestZ;
        const distSq = distX * distX + distZ * distZ;

        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = radius - dist;
            pos.x += (distX / dist) * push;
            pos.z += (distZ / dist) * push;
          } else {
            pos.x += radius;
          }
        }
      }
    }
  }

  function resolvePlayerVertical(pos, velY, radius = 0.32, height = 1.64) {
    let grounded = false;
    let newVelY = velY;

    const minX = worldToGridX(pos.x - radius);
    const maxX = worldToGridX(pos.x + radius);
    const minZ = worldToGridZ(pos.z - radius);
    const maxZ = worldToGridZ(pos.z + radius);

    if (newVelY <= 0) {
      // Check floor beneath feet
      const footLayer = worldToGridY(pos.y - 0.02);
      let highestFloor = -Infinity;
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (isSolid(x, footLayer, z)) {
            const topY = (footLayer + 1) * VY;
            if (topY > highestFloor) highestFloor = topY;
          }
        }
      }
      if (highestFloor > -Infinity && pos.y <= highestFloor + 0.06) {
        pos.y = highestFloor;
        newVelY = 0;
        grounded = true;
      }
    } else {
      // Check ceiling above head
      const headLayer = worldToGridY(pos.y + height);
      let lowestCeil = Infinity;
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (isSolid(x, headLayer, z)) {
            const bottomY = headLayer * VY;
            if (bottomY < lowestCeil) lowestCeil = bottomY;
          }
        }
      }
      if (lowestCeil < Infinity && pos.y + height >= lowestCeil) {
        pos.y = lowestCeil - height - 0.005;
        newVelY = 0;
      }
    }

    return { grounded, velY: newVelY };
  }

  /**
   * Steps a small bouncing projectile (thrown torch or dynamite) through the 3D voxel grid.
   */
  function stepProjectile(pos, vel, dt, radius = 0.14, restitution = 0.36) {
    const gravity = 17.5;
    vel.y -= gravity * dt;

    // Sub-step to prevent fast throws tunneling through thin 1-voxel walls
    const speed = vel.length();
    const steps = Math.max(1, Math.min(6, Math.ceil((speed * dt) / 0.25)));
    const subDt = dt / steps;
    let grounded = false;

    for (let s = 0; s < steps; s++) {
      // X axis
      const nextX = pos.x + vel.x * subDt;
      if (isSolid(worldToGridX(nextX + Math.sign(vel.x) * radius), worldToGridY(pos.y), worldToGridZ(pos.z))) {
        vel.x = -vel.x * restitution;
        vel.z *= 0.85;
      } else {
        pos.x = nextX;
      }

      // Z axis
      const nextZ = pos.z + vel.z * subDt;
      if (isSolid(worldToGridX(pos.x), worldToGridY(pos.y), worldToGridZ(nextZ + Math.sign(vel.z) * radius))) {
        vel.z = -vel.z * restitution;
        vel.x *= 0.85;
      } else {
        pos.z = nextZ;
      }

      // Y axis
      const nextY = pos.y + vel.y * subDt;
      const checkY = vel.y < 0 ? nextY - radius : nextY + radius;
      if (isSolid(worldToGridX(pos.x), worldToGridY(checkY), worldToGridZ(pos.z))) {
        if (vel.y < 0) {
          const floorTop = (worldToGridY(checkY) + 1) * VY + radius;
          pos.y = floorTop;
          if (Math.abs(vel.y) < 1.1) {
            vel.y = 0;
            grounded = true;
          } else {
            vel.y = -vel.y * restitution;
          }
          // Floor rolling friction
          const drag = Math.exp(-8.5 * subDt);
          vel.x *= drag;
          vel.z *= drag;
        } else {
          vel.y = -vel.y * 0.25;
        }
      } else {
        pos.y = nextY;
      }
    }

    // Clamp inside interior safety bounds
    pos.y = Math.max(VY + radius, pos.y);
    return grounded;
  }

  return {
    mesh: group,
    spawnPoints,
    carveSphere,
    resolvePlayerHorizontal,
    resolvePlayerVertical,
    stepProjectile,
    isSolid,
    dispose() {
      for (const m of chunkMeshes) {
        if (m) m.geometry.dispose();
      }
      material.dispose();
    },
  };
}
