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
 * Fast seeded PRNG (Mulberry32) so both players generate the exact same cave.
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
 * Using integer lattice coordinates ensures adjacent faces share the exact same jittered vertex
 * so there are zero cracks or gaps.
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

export const CELL_SIZE = 2.4;
export const LAYER_HEIGHT = 1.45;
export const WALL_LAYERS = 3; // 3 voxel tiers tall (~4.35m ceiling)

/**
 * Generates a small low-poly semi-voxel cave/dungeon playtesting area.
 * Returns { mesh, grid, width, height, cellSize, spawnPoints, resolveCollision }.
 */
export function generateCave(seedString) {
  const seed = hashString(seedString);
  const rng = createRng(seed);

  const width = 23;
  const height = 23;
  // 1 = solid stone wall, 0 = walkable floor
  const grid = new Uint8Array(width * height).fill(1);
  // Ceiling tier height per open cell (2 or 3 layers) for organic cave variation
  const ceilLayers = new Uint8Array(width * height).fill(WALL_LAYERS);

  const idx = (x, z) => z * width + x;
  const inBounds = (x, z) => x >= 1 && x < width - 1 && z >= 1 && z < height - 1;

  function carveRect(cx, cz, rx, rz) {
    for (let z = cz - rz; z <= cz + rz; z++) {
      for (let x = cx - rx; x <= cx + rx; x++) {
        if (inBounds(x, z)) {
          grid[idx(x, z)] = 0;
        }
      }
    }
  }

  function carveCorridor(x0, z0, x1, z1) {
    let x = x0;
    let z = z0;
    const horizFirst = rng() < 0.5;

    const stepX = () => {
      while (x !== x1) {
        if (inBounds(x, z)) grid[idx(x, z)] = 0;
        // Occasional 2-wide cave widening
        if (rng() < 0.35 && inBounds(x, z + 1)) grid[idx(x, z + 1)] = 0;
        x += x < x1 ? 1 : -1;
      }
    };
    const stepZ = () => {
      while (z !== z1) {
        if (inBounds(x, z)) grid[idx(x, z)] = 0;
        if (rng() < 0.35 && inBounds(x + 1, z)) grid[idx(x + 1, z)] = 0;
        z += z < z1 ? 1 : -1;
      }
    };

    if (horizFirst) {
      stepX();
      stepZ();
    } else {
      stepZ();
      stepX();
    }
    if (inBounds(x, z)) grid[idx(x, z)] = 0;
  }

  // 1. Guaranteed starting chamber in the center
  const centerX = Math.floor(width / 2);
  const centerZ = Math.floor(height / 2);
  carveRect(centerX, centerZ, 2, 2);

  // 2. Carve 5–7 small dungeon/cave rooms around the playtesting area
  const rooms = [{ x: centerX, z: centerZ }];
  const roomCount = 5 + Math.floor(rng() * 3);

  for (let i = 0; i < roomCount * 4 && rooms.length < roomCount + 1; i++) {
    const rx = 1 + Math.floor(rng() * 2); // half-width 1..2 (3x3 to 5x5)
    const rz = 1 + Math.floor(rng() * 2);
    const x = 2 + rx + Math.floor(rng() * (width - 4 - rx * 2));
    const z = 2 + rz + Math.floor(rng() * (height - 4 - rz * 2));

    // Keep rooms reasonably spaced
    const tooClose = rooms.some((r) => Math.hypot(r.x - x, r.z - z) < 4.5);
    if (tooClose) continue;

    carveRect(x, z, rx, rz);
    rooms.push({ x, z });
  }

  // 3. Connect each room to the previous room + add 2 extra loops so exploration wraps around
  for (let i = 1; i < rooms.length; i++) {
    carveCorridor(rooms[i - 1].x, rooms[i - 1].z, rooms[i].x, rooms[i].z);
  }
  for (let i = 0; i < 2 && rooms.length >= 3; i++) {
    const a = rooms[Math.floor(rng() * rooms.length)];
    const b = rooms[Math.floor(rng() * rooms.length)];
    if (a !== b) carveCorridor(a.x, a.z, b.x, b.z);
  }

  // 4. Organic cave erosion: nibble a few wall cells bordering open space (keeps outer border solid)
  const snapshot = Uint8Array.from(grid);
  for (let z = 2; z < height - 2; z++) {
    for (let x = 2; x < width - 2; x++) {
      if (snapshot[idx(x, z)] === 1) {
        let openNeighbors = 0;
        if (snapshot[idx(x + 1, z)] === 0) openNeighbors++;
        if (snapshot[idx(x - 1, z)] === 0) openNeighbors++;
        if (snapshot[idx(x, z + 1)] === 0) openNeighbors++;
        if (snapshot[idx(x, z - 1)] === 0) openNeighbors++;
        if (openNeighbors >= 3 && rng() < 0.45) {
          grid[idx(x, z)] = 0;
        }
      }
    }
  }

  // 5. Add 1–3 interior rock pillars in larger open spaces (never in the center spawn 3x3)
  for (let z = 3; z < height - 3; z++) {
    for (let x = 3; x < width - 3; x++) {
      if (Math.abs(x - centerX) <= 2 && Math.abs(z - centerZ) <= 2) continue;
      if (grid[idx(x, z)] !== 0) continue;
      // Only place pillar if all 8 surrounding cells are open
      let allOpen = true;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (grid[idx(x + dx, z + dz)] !== 0) {
            allOpen = false;
            break;
          }
        }
      }
      if (allOpen && rng() < 0.28) {
        grid[idx(x, z)] = 1;
      }
    }
  }

  // 6. Assign subtle ceiling height variation (mostly 3 layers, occasional 2-layer low overhangs)
  for (let z = 1; z < height - 1; z++) {
    for (let x = 1; x < width - 1; x++) {
      if (grid[idx(x, z)] === 0) {
        const isSpawn = Math.abs(x - centerX) <= 1 && Math.abs(z - centerZ) <= 1;
        ceilLayers[idx(x, z)] = !isSpawn && rng() < 0.25 ? 2 : WALL_LAYERS;
      }
    }
  }

  // 7. Build merged low-poly semi-voxel geometry (culled faces + welded vertex jitter)
  const positions = [];
  const colors = [];

  const halfW = (width * CELL_SIZE) / 2;
  const halfH = (height * CELL_SIZE) / 2;

  function gridToWorld(gx, gz) {
    return {
      x: gx * CELL_SIZE - halfW,
      z: gz * CELL_SIZE - halfH,
    };
  }

  // Welded 3D lattice point with deterministic low-poly semi-voxel rock jitter
  function getLatticePoint(vx, vy, vz) {
    const baseX = vx * CELL_SIZE - halfW;
    const baseY = vy * LAYER_HEIGHT;
    const baseZ = vz * CELL_SIZE - halfH;

    // Keep floor flatter so walking feels grounded; walls & ceiling get rockier facets
    const horizJitter = vy === 0 ? 0.14 : 0.24;
    const vertJitter = vy === 0 ? 0.05 : 0.16;

    const jx = vertexNoise(vx, vy, vz, seed + 11) * horizJitter;
    const jy = vertexNoise(vx, vy, vz, seed + 23) * vertJitter;
    const jz = vertexNoise(vx, vy, vz, seed + 37) * horizJitter;

    return [baseX + jx, baseY + jy, baseZ + jz];
  }

  function pushQuad(p0, p1, p2, p3, baseColor, shadeJitter) {
    // Two triangles with slightly different face tint for crisp low-poly look
    const c1 = Math.max(0.05, Math.min(1, baseColor + shadeJitter));
    const c2 = Math.max(0.05, Math.min(1, baseColor - shadeJitter * 0.5));

    // Slight cool/warm stone tint (dark slate grey-brown)
    const r1 = c1 * 0.98, g1 = c1 * 0.95, b1 = c1 * 0.91;
    const r2 = c2 * 0.96, g2 = c2 * 0.94, b2 = c2 * 0.92;

    positions.push(...p0, ...p1, ...p2);
    colors.push(r1, g1, b1, r1, g1, b1, r1, g1, b1);

    positions.push(...p0, ...p2, ...p3);
    colors.push(r2, g2, b2, r2, g2, b2, r2, g2, b2);
  }

  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      if (grid[idx(x, z)] !== 0) continue;

      const cLayers = ceilLayers[idx(x, z)];
      const tileTint = vertexNoise(x, 0, z, seed + 99) * 0.045;

      // Floor quad (y = 0, facing +Y)
      {
        const p0 = getLatticePoint(x, 0, z);
        const p1 = getLatticePoint(x, 0, z + 1);
        const p2 = getLatticePoint(x + 1, 0, z + 1);
        const p3 = getLatticePoint(x + 1, 0, z);
        pushQuad(p0, p1, p2, p3, 0.29 + tileTint, 0.025);
      }

      // Ceiling quad (y = cLayers, facing -Y)
      {
        const p0 = getLatticePoint(x, cLayers, z);
        const p1 = getLatticePoint(x + 1, cLayers, z);
        const p2 = getLatticePoint(x + 1, cLayers, z + 1);
        const p3 = getLatticePoint(x, cLayers, z + 1);
        pushQuad(p0, p1, p2, p3, 0.21 + tileTint, 0.025);
      }

      // Check 4 cardinal neighbors for walls (or ceiling step-downs)
      const neighbors = [
        // North (-Z): wall at z, facing +Z
        {
          nx: x, nz: z - 1,
          quad: (y) => [
            getLatticePoint(x, y, z),
            getLatticePoint(x + 1, y, z),
            getLatticePoint(x + 1, y + 1, z),
            getLatticePoint(x, y + 1, z),
          ],
        },
        // South (+Z): wall at z + 1, facing -Z
        {
          nx: x, nz: z + 1,
          quad: (y) => [
            getLatticePoint(x + 1, y, z + 1),
            getLatticePoint(x, y, z + 1),
            getLatticePoint(x, y + 1, z + 1),
            getLatticePoint(x + 1, y + 1, z + 1),
          ],
        },
        // West (-X): wall at x, facing +X
        {
          nx: x - 1, nz: z,
          quad: (y) => [
            getLatticePoint(x, y, z + 1),
            getLatticePoint(x, y, z),
            getLatticePoint(x, y + 1, z),
            getLatticePoint(x, y + 1, z + 1),
          ],
        },
        // East (+X): wall at x + 1, facing -X
        {
          nx: x + 1, nz: z,
          quad: (y) => [
            getLatticePoint(x + 1, y, z),
            getLatticePoint(x + 1, y, z + 1),
            getLatticePoint(x + 1, y + 1, z + 1),
            getLatticePoint(x + 1, y + 1, z),
          ],
        },
      ];

      for (const n of neighbors) {
        const isSolid =
          n.nx < 0 || n.nx >= width || n.nz < 0 || n.nz >= height
            ? true
            : grid[idx(n.nx, n.nz)] === 1;

        if (isSolid) {
          for (let y = 0; y < cLayers; y++) {
            const [p0, p1, p2, p3] = n.quad(y);
            const wallTone = 0.34 - y * 0.03 + vertexNoise(x + n.nx, y, z + n.nz, seed + 55) * 0.04;
            pushQuad(p0, p1, p2, p3, wallTone, 0.03);
          }
        } else {
          // If neighboring open cell has a lower ceiling, cap the vertical overhang step
          const neighborCeil = ceilLayers[idx(n.nx, n.nz)];
          if (neighborCeil < cLayers) {
            for (let y = neighborCeil; y < cLayers; y++) {
              const [p0, p1, p2, p3] = n.quad(y);
              pushQuad(p0, p1, p2, p3, 0.25 + tileTint, 0.025);
            }
          }
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CaveMesh';

  // Two side-by-side spawn positions inside the center chamber
  const spawnA = gridToWorld(centerX + 0.25, centerZ + 0.5);
  const spawnB = gridToWorld(centerX + 0.95, centerZ + 0.5);
  const spawnPoints = [
    new THREE.Vector3(spawnA.x, 0, spawnA.z),
    new THREE.Vector3(spawnB.x, 0, spawnB.z),
  ];

  // Circle-vs-grid-AABB sliding collision (keeps players smoothly off jittered walls)
  function resolveCollision(pos, radius = 0.48) {
    const gx = Math.floor((pos.x + halfW) / CELL_SIZE);
    const gz = Math.floor((pos.z + halfH) / CELL_SIZE);

    // Check 3x3 surrounding cells
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        const solid =
          cx < 0 || cx >= width || cz < 0 || cz >= height || grid[idx(cx, cz)] === 1;
        if (!solid) continue;

        // Slightly inset AABB margin accounts for inward rock vertex jitter
        const minX = cx * CELL_SIZE - halfW - 0.16;
        const maxX = (cx + 1) * CELL_SIZE - halfW + 0.16;
        const minZ = cz * CELL_SIZE - halfH - 0.16;
        const maxZ = (cz + 1) * CELL_SIZE - halfH + 0.16;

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
            // Fallback if centered inside a wall cell
            pos.x += radius;
          }
        }
      }
    }
  }

  return {
    mesh,
    grid,
    width,
    height,
    cellSize: CELL_SIZE,
    spawnPoints,
    resolveCollision,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
