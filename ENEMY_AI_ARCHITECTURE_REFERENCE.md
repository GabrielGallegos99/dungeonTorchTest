# Browser 3D Voxel Co-op Enemy AI, Pathfinding & Optimization Reference

> A practical engineering reference tailored to **Torchlight**'s exact architecture: a zero-build **Three.js** browser game with a **destructible 3D Surface Nets voxel world** (`124 × 74 × 124`, vertical multi-tier caverns & bridges), **2D DOOM-style camera-facing pixel sprites**, and **4-player Host-Authoritative P2P/MQTT multiplayer** (plus clean scalability to a dedicated WebSocket/WebRTC server).

---

## 1. Architectural Constraints of Our Stack

Before picking an AI technique, enemy systems must respect the 4 realities of this engine:

| Layer | Torchlight Implementation | Implication for Enemy AI |
|---|---|---|
| **Terrain & World** | Scalar 3D density field (`Float32Array` `124×74×124`, `VX=0.72, VY=0.64, VZ=0.72`) with live Pickaxe mining & Fireball cratering + smoothed `collisionDensity` net + 3D POI Chests. | **Static NavMeshes break immediately** when players blast walls, carve staircases, or punch holes in bridges. Navigation MUST query the live voxel field directly (or rebuild cheaply per dirty chunk). |
| **Visuals** | 2D pixel-art `THREE.Sprite` billboards rotated client-side to face each camera flat, shaded dynamically by 3D `PointLight`s. | Visual orientation is purely client-side; **all hitboxes, movement, ledges, and pathfinding remain strictly 3D**, scaled to each sprite's dimensions (`radius`, `height`). |
| **Runtime** | Single-threaded browser JavaScript (zero build step, ES modules). | **Zero-GC hot loops** (pre-allocated `TypedArray`s, no `new THREE.Vector3()` per tick) and **per-frame CPU budgets** are mandatory to keep 60 FPS steady. |
| **Networking** | 4-player serverless Trystero WebRTC P2P + WSS MQTT relay fallback (no persistent backend server). | **Listen-Host Authority:** One deterministic peer (lowest active peer ID) simulates spawners, AI, pathfinding, and enemy physics, broadcasting compact snapshots (~10–15 Hz). Remote clients interpolate positions and animate sprites locally. |

---

## 2. The Enemy Behavior Spectrum (Simple → Advanced)

### Tier A: Straight-Line Pursuit ("Zombie Seek")
The simplest possible AI: compute `dir = normalize(targetPos - enemyPos)` and accelerate toward the player.
- **Pros:** O(1) cost, trivial to implement, works nicely in wide flat arenas with clear sightlines.
- **Cons:** Immediately gets permanently wedged behind pillars, cave bends, stair landings, balcony ledges, or chests.
- **Best Use:** **Short-range Line-of-Sight (LOS) fast path** — when an enemy is within ~6m of a player with unobstructed walkable terrain, skip pathfinding and use direct steering for crisp responsiveness.

### Tier B: Context Steering & Soft Separation (Boids)
Evaluate 8–16 radial directions around the enemy: score each direction positively toward the goal/waypoint and negatively away from walls, cliffs, and nearby allies.
- **Pros:** Prevents enemies from stacking into a single overlapping 2D sprite (critical for DOOM-style billboards, where overlapping sprites flicker and hide enemy count!).
- **Cons:** Still fails at U-shaped obstacles, multi-tier tunnels, and winding cave passages without a high-level pathfinder.
- **Best Use:** Always layer **ally soft-separation** (`r_sep ≈ 1.8 × radius`) on top of whatever pathfinder you use.

### Tier C: Finite State Machines (FSM) — *Ideal Default for Retro Action Enemies*
Every enemy lives in one explicit state at a time with clear entry, tick, and transition rules:

```
   ┌──────────────────────────────────────────────────────────┐
   │                                                          ▼
[IDLE] ──(player detected)──► [CRAWL / CHASE] ──(ledge / in leap range)──► [PREPARE_JUMP]
                                    ▲                                            │
                                    │                                     (telegraph done)
                                    │                                            ▼
                               (landed) ◄──────────────────────────────────── [JUMP]
```

- **Why FSMs shine with 2D sprites:** Every state maps 1-to-1 to a distinct short pixel animation (`crawl`, `crouch/coil`, `airborne stretch`), giving players unmistakable **telegraphs** before an enemy leaps or attacks!
- **Rule of Thumb:** Keep enemy states to 3–6 clean states. Once states exceed ~7 or share duplicated sub-transitions (e.g., "chase while guarding" + "chase while enraged"), graduate to HFSM or Behavior Trees.

### Tier D: Hierarchical FSMs (HFSM) & Behavior Trees (BT)
- **HFSM:** Group related states under parent super-states (e.g., `COMBAT` parent owns `FLANK`, `PREPARE_JUMP`, `JUMP`, `RECOVER`, and handles shared `ON_DAMAGE` / `LOST_TARGET` exits once).
- **Behavior Trees:** Tree of composable nodes (`Selector`, `Sequence`, `Decorator`, `Leaf Action`) ticked from root down at ~5–10 Hz.
  - **Best For:** Advanced enemies with varied toolkits (ranged casters maintaining optimal distance, enemies fleeing at low HP, squad flanking, investigating thrown torches/sounds).
  - **Caution in JS:** Avoid deep recursive allocations; store BT blackboard state in flat per-enemy objects and tick BTs at 5–10 Hz (never 60 Hz).

### Tier E: Utility AI (Score-Based Decisions)
Instead of rigid `if/else` thresholds, every candidate action computes a normalized score `0..1` using response curves (distance to player, darkness level, ally count, ledge height, cooldown readiness) and picks the highest score (with slight hysteresis so it doesn't thrash).
- **Best For:** Bosses, pack ambushers, or creatures that react organically to light (e.g., cave stalkers that prefer dark areas and recoil from thrown torches!).

---

## 3. Effective 3D Pathfinding in Destructible Voxel Worlds

### Why Traditional NavMeshes Are a Trap Here
Standard 3D games bake static polygon NavMeshes (Recast/Detour). In Torchlight:
1. Players continuously carve arbitrary holes with Pickaxes and Fireballs (`carveSphere`, `mineVoxels`).
2. Voxels form smooth organic 3D caves with overhanging stalactites, bridges, stairs, and 4 stacked vertical tiers.
Re-voxelizing and re-triangulating a Recast NavMesh in browser JS on every fireball blast causes severe frame spikes.

### Solution 1: Direct Surface-Voxel 3D A\* (Best for 1–25 Active Enemies)
Our `dungeon.js` **already maintains a continuous 3D `collisionDensity` grid (`124 × 74 × 124`)** updated immediately on every pickaxe swing and fireball explosion!
Instead of maintaining a separate navmesh, we run 3D A\* **directly on walkable surface voxels** of `collisionDensity`:

1. **Standable Cell Test (`isWalkableCell(gx, gy, gz, clearanceY)`):**
   - Cell `(gx, gy, gz)` is open air (`collisionDensity <= 0`) and not blocked by a 3D chest collider.
   - Headroom cell(s) up to `clearanceY` (e.g., `1` voxel for a short Slime, `2` voxels for a tall Humanoid) are also open air.
   - Support cell `(gx, gy - 1, gz)` is solid (`collisionDensity > 0`) **and** its surface normal meets walkable slope (`normalY >= WALKABLE_NORMAL_Y`, ≤65°).
2. **Verticality-Aware Neighbor Expansion (8 Horizontal Directions × Vertical Transitions):**
   From walkable cell `(x, y, z)`, for each of the 8 horizontal neighbor offsets `(dx, dz)`:
   - **Flat move (`dy = 0`):** Standard walk/crawl (`cost = 1.0` cardinal, `1.414` diagonal; prevent diagonal corner-cutting through solid walls).
   - **Step-up (`dy = +1`):** Smooth climb up slopes/stairs (`cost = 1.35`).
   - **Jump-up (`dy = +2`, for jumping enemies like Slimes):** Leap onto dais, ledges, or balconies (`cost = 2.2`, flagged as a `jumpLink` so the enemy FSM immediately triggers `PREPARE_JUMP → JUMP`!).
   - **Safe drop-down (`dy = -1 .. -4`):** Scan downward up to 4 voxels for a standable floor below an air column (`cost = 1.15 + drop * 0.25`).
3. **3D Octile / Euclidean Heuristic:**
   $$h(a, b) = \sqrt{((a_x - b_x) \cdot V_X)^2 + ((a_y - b_y) \cdot V_Y)^2 + ((a_z - b_z) \cdot V_Z)^2}$$
   Slightly weighted (`1.15×` weighted A\*) cuts node expansions by **50–70%** in open caverns while keeping paths nearly optimal!
4. **Automatic Destructible Terrain Awareness:**
   Because A\* reads `collisionDensity` directly, the moment a player blasts a hole through a stone wall or digs a trench, the next periodic repath (`0.7–1.2s`) **automatically routes enemies right through the brand-new hole** with zero navmesh baking!

### Solution 2: 3D Flow Fields / Dijkstra Maps (Best for Hordes of 30–200+ Enemies)
When dozens of enemies all chase the same 1–4 players:
- Run **one** bounded reverse-BFS/Dijkstra expansion outward from each alive player's voxel cell (capped at e.g. `25m` radius).
- Store a single `Int8Array` direction index per visited voxel.
- Every enemy looks up its next movement vector in **O(1)** time per frame!
- **Hybrid Sweet Spot:** Use **Direct Surface-Voxel 3D A\*** now (ideal for 1–25 enemies with distinct capabilities like jumpers vs. crawlers), and layer a **bounded Flow Field** later if we introduce massive swarm waves (30+ identical enemies).

### Path Post-Processing: Waypoint Thinning & Stuck Recovery
- **Skip redundant collinear waypoints** and advance to the next waypoint once within `0.65m` horizontally (and vertical tolerance).
- **Partial Best-Node Fallback:** If a player is in a completely unreachable tier or outside the A\* expansion budget (`~450–650` nodes), return the path to the **closest reached node** (lowest heuristic `h`) instead of failing completely—so enemies reliably climb as close as possible (e.g., to the base of a ledge or edge of a balcony) rather than freezing!
- **Stuck Watchdog:** If an enemy moves less than `0.15m` over `0.8s` while crawling, trigger a short recovery jump or immediate repath with jitter.

---

## 4. Enemy 3D Collision Shapes (Decoupled from 2D Sprites)

Even though every enemy renders as a flat 2D `THREE.Sprite`, its physical body is a **3D capsule/sphere** sized tightly to the sprite:

| Archetype | Sprite Scale (W × H) | 3D Collider (`radius`, `height`) | Headroom Voxels | Max Jump Reach |
|---|---|---|---|---|
| **Green Slime** | `0.90m × 0.78m` | `r = 0.34m`, `h = 0.58m` | 1 voxel (`0.64m`) | ~1.8m vertical (2–3 voxels) |
| **Goblin / Kobold** | `0.95m × 1.25m` | `r = 0.34m`, `h = 1.15m` | 2 voxels (`1.28m`) | ~1.2m vertical |
| **Skeleton / Cultist** | `1.15m × 1.75m` | `r = 0.38m`, `h = 1.65m` | 3 voxels (`1.92m`) | ~1.2m vertical |
| **Cave Ogre / Golem** | `1.80m × 2.35m` | `r = 0.65m`, `h = 2.20m` | 4 voxels (`2.56m`) | Step-up only |

### Generalized Terrain Collision (`resolveEntityCapsule`)
Reuse the exact same ghost-free, lip-free `collisionDensity` solver proven on the player:
- For **short enemies** (`height <= 2 * radius`, like Slimes): a **single bottom-centered 3D sphere** (`yOff = radius`, `r = radius`) resolves slopes, walls, ceilings, floor snapping, and POI chests cleanly in 1/3 the CPU cost of a tall 3-sphere human capsule!
- For **tall enemies** (`height > 2 * radius`): stack 2–3 spheres from `yOff = radius` up to `yOff = height - radius`.
- **Sub-stepped Integration:** When an enemy jumps fast (`speed * dt > 0.14m`), sub-step motion identically to the player so jumping slimes never clip through thin walls or metal decks.
- **Entity-vs-Entity & Entity-vs-Player Separation:**
  - Soft radial push between overlapping enemies keeps sprites readable in groups.
  - Solid capsule separation against players lets enemies physically bump/block players without clipping inside the camera.

---

## 5. Browser Performance & Optimization Playbook

| Optimization | Technique | Impact |
|---|---|---|
| **Zero-GC A\* Buffers** | Pre-allocate module-level `Int32Array` (`parent`, `visitedGen`, `heapIdx`), `Float32Array` (`gScore`, `fScore`) once at cave creation. Increment a `genId++` integer per query instead of `.fill(0)` across 1.13M cells! | **O(1) reset**, zero GC pauses, <0.4ms per A\* query. |
| **Time-Sliced Repath Queue** | Never repath all enemies on the same frame! Assign staggered repath intervals (`0.75s + rand * 0.4s`) and allow at most **2 A\* searches per animation frame** via a round-robin queue. | Flat 60 FPS even with 12–20 active enemies. |
| **Node Expansion Budget** | Cap each A\* call at `550` node expansions (returning best partial path if hit). | Hard worst-case frame cap (<0.8ms/frame). |
| **Distance-Based AI LOD** | `< 28m` from nearest player: full 60 Hz physics + FSM + pathfinding. `28m–55m`: 15 Hz simplified stepping. `> 55m`: 4 Hz dormant idle until a player descends closer. | Huge CPU savings across our 4-tier vertical dungeon! |
| **Shared Sprite Textures** | Pre-bake each enemy animation frame once into cached `THREE.CanvasTexture`s (`NearestFilter`). Reuse textures across all slimes; dispose only per-sprite `SpriteMaterial` on despawn. | Minimal VRAM & zero texture upload churn. |
| **Web Workers (Future Scale)** | If enemy count grows beyond ~40 simultaneous pathfinders or large Flow Fields are added, mirror `collisionDensity` to a Web Worker and pass waypoint arrays back asynchronously. | Keeps main render thread 100% unblocked. |

---

## 6. Multiplayer Authority & Sync Architecture

Our game runs over serverless **WebRTC P2P + WSS MQTT Relay** (and may later use a dedicated Node/Go/Rust WebSocket server). The exact same architecture works for **both**:

### Listen-Host Authority (Current Co-op) → Dedicated Server (Future)
1. **Deterministic Host Election:** Sort `[selfId, ...connectedPeerIds]` lexicographically; the lowest ID is the **Simulation Host**. (If moving to a dedicated server later, the server simply assumes this exact role with zero client changes!)
2. **Host Responsibilities:**
   - Runs spawner timers (e.g., Bottom Arena Slime Spawner every `10s`, up to `MAX_SLIMES`).
   - Picks nearest alive player across **all connected players** (`localPlayer` + `remotePlayers`) as each enemy's target.
   - Executes A\* pathfinding, FSM transitions, and 3D physics.
   - Broadcasts one compact batched `enemy_sync` packet at **12 Hz**:
     ```js
     // Flat packed array per enemy: [idNum, x100, y100, z100, stateCode, animPhase100]
     { kind: 'enemy_sync', seq: 42, e: [1, 215, 312, -140, 1, 45, ...] }
     ```
     12 slimes × 6 small integers ≈ **~220 bytes/packet** (~2.6 KB/s — effortless over both WebRTC and MQTT!).
3. **Client Responsibilities:**
   - Receives `enemy_sync`, creates/removes enemy sprite instances automatically as IDs appear/disappear.
   - Smoothly interpolates 3D position (`exp(-14 * dt)`) and snaps state transitions immediately so `PREPARE_JUMP` crouches and `JUMP` arcs feel crisp and responsive!
   - Computes DOOM-style camera billboarding + dynamic 360° torchlight shading locally.
   - Runs local player-vs-enemy 3D collision against the interpolated enemy positions so bumping a slime feels instant with zero latency.
4. **Seamless Host Failover:**
   - Because every client tracks the latest synced enemy list (`id`, `pos`, `state`), if the current Host disconnects, the next lowest peer ID promotes itself to Host and seamlessly resumes spawner timers + AI from the exact last synced positions!

---

## 7. Implementation Blueprint: Bottom Arena Green Slime Spawner

Applying every principle above to our first enemy prototype:

1. **Spawner Location:** Grounded on the floor of the **Tier 3 Bottom Mega-Cavern Arena** (`dungeon.js` exports `slimeSpawnerPos`), visually marked by a bubbling 2D pixel-art green ooze spawner rune sprite + soft green `PointLight`.
2. **Spawn Cadence:** Spawns 1 Green Slime every **10.0 seconds** (with an initial slime spawned shortly after entering the cave or when first reaching the Arena, capped at `10` active slimes for steady performance).
3. **3D Collision Shape:** Sphere/capsule `radius = 0.34m`, `height = 0.58m`, solved directly on `collisionDensity` + POI chests + soft slime-to-slime separation + solid player collision.
4. **Pathfinding:** Direct Surface-Voxel 3D A\* on `collisionDensity` with step-up (`+1`), slime jump-up (`+2`), and drop-down (`-1..-4`), zero-GC TypedArray buffers, and budgeted repathing (max 2 queries/frame).
5. **State Machine & 2D Sprite Animations:**
   - `CRAWL` (0): 4-frame rhythmic squishing inchworm crawl animation following A\* waypoints with pulsing forward speed.
   - `PREPARE_JUMP` (1): 3-frame coiled/flattened squash wind-up (`0.42s`) when facing a higher ledge/waypoint or within leap distance of the player.
   - `JUMP` (2): 3-frame airborne vertical-stretch leap animation with parabolic 3D impulse and sub-stepped collision, returning smoothly to `CRAWL` upon landing.
