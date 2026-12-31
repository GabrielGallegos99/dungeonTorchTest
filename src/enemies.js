import * as THREE from 'three';
import {
  getGreenSlimeTextures,
  getSlimeCorpseTexture,
  getSlimeSpawnerTextures,
  attachSpriteOutline,
  applyDynamicSpriteLighting,
  computeSpriteFacing4,
} from './sprites.js?v=10';

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

// Slime FSM States (synced compactly as 0 / 1 / 2 over network)
export const SLIME_STATE_CRAWL = 0;
export const SLIME_STATE_PREPARE = 1;
export const SLIME_STATE_JUMP = 2;

// 3D Collision shape strictly matched to the 2D Green Slime sprite dimensions (~0.90m x 0.78m)
export const SLIME_RADIUS = 0.34;
export const SLIME_HEIGHT = 0.58;
export const SLIME_MAX_HP = 15;

const SPAWN_INTERVAL = 10.0; // Spawns a green slime every 10 seconds
const INITIAL_SPAWN_DELAY = 2.0; // First slime pops out 2s after cave loads
const MAX_SLIMES = 10;
const CORPSE_FADE_DURATION = 4.5; // Seconds for green mush corpse to fade to 0 opacity & delete itself

const SLIME_GRAVITY = 14.8;
const CRAWL_BASE_SPEED = 1.65;
const PREPARE_DURATION = 0.42;
const MAX_REPATHS_PER_FRAME = 2;

const _lightProbe = new THREE.Vector3();

/**
 * Manages the Bottom Mega-Cavern Arena Slime Spawner & all active Green Slime enemies.
 *
 * Architecture (per ENEMY_AI_ARCHITECTURE_REFERENCE.md):
 *  - Host-Authoritative Simulation: Host ticks spawner, budgeted 3D Surface-Voxel A* pathfinding,
 *    FSM state transitions (CRAWL -> PREPARE_JUMP -> JUMP), and 3D collision physics.
 *  - Remote Clients smoothly interpolate synced positions & immediately mirror state animations.
 *  - All visuals are strictly 2D camera-facing DOOM-style pixel sprites (ZERO 3D geometry!).
 */
export function createEnemyManager(scene) {
  const slimeTextures = getGreenSlimeTextures();
  const slimeCorpseTex = getSlimeCorpseTexture();
  const spawnerTextures = getSlimeSpawnerTextures();

  const slimes = new Map(); // idNum -> slime instance
  const corpses = []; // { sprite, mat, pos, opacity } dissolving green slime mush puddles
  let targetedSlimeId = null;
  let nextSlimeId = 1;
  let syncSeq = 0;
  let lastAppliedHostId = null;
  let lastAppliedSeq = -1;

  // Spawner state
  let spawnerPos = null;
  let spawnerSprite = null;
  let spawnerMat = null;
  let spawnerLight = null;
  let spawnTimer = INITIAL_SPAWN_DELAY;

  function drawFloatingHpBar(canvas, hp, maxHp) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0e0c12';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#2b2429';
    ctx.fillRect(1, 1, w - 2, h - 2);
    const pct = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    const fillW = Math.round((w - 2) * pct);
    if (fillW > 0) {
      const hue = pct >= 0.5 ? 32 + ((pct - 0.5) / 0.5) * 95 : 4 + (pct / 0.5) * 28;
      ctx.fillStyle = `hsl(${Math.round(hue)}, 78%, 50%)`;
      ctx.fillRect(1, 1, fillW, h - 2);
    }
  }

  function disposeSlime(s) {
    s.outline.dispose();
    scene.remove(s.root);
    s.mat.dispose();
    s.hpBarMat.dispose();
    s.hpBarTex.dispose();
  }

  function spawnSlimeCorpse(x, y, z) {
    const mat = new THREE.SpriteMaterial({
      map: slimeCorpseTex,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.center.set(0.5, 0.08);
    sprite.scale.set(1.02, 0.72, 1);
    sprite.position.set(x, y, z);
    scene.add(sprite);
    corpses.push({
      sprite,
      mat,
      pos: new THREE.Vector3(x, y, z),
      opacity: 1.0,
    });
  }

  function clear() {
    for (const s of slimes.values()) {
      disposeSlime(s);
    }
    slimes.clear();
    for (const c of corpses) {
      scene.remove(c.sprite);
      c.mat.dispose();
    }
    corpses.length = 0;
    targetedSlimeId = null;
    nextSlimeId = 1;
    syncSeq = 0;
    lastAppliedHostId = null;
    lastAppliedSeq = -1;

    if (spawnerSprite) {
      scene.remove(spawnerSprite);
      spawnerSprite = null;
    }
    if (spawnerMat) {
      spawnerMat.dispose();
      spawnerMat = null;
    }
    if (spawnerLight) {
      scene.remove(spawnerLight);
      spawnerLight = null;
    }
    spawnerPos = null;
    spawnTimer = INITIAL_SPAWN_DELAY;
  }

  function setupSpawner(pos) {
    clear();
    if (!pos) return;
    spawnerPos = pos.clone();

    spawnerMat = new THREE.SpriteMaterial({
      map: spawnerTextures[0],
      transparent: true,
      alphaTest: 0.12,
      fog: true,
    });
    spawnerSprite = new THREE.Sprite(spawnerMat);
    spawnerSprite.center.set(0.5, 0.08);
    spawnerSprite.scale.set(1.55, 1.55, 1);
    spawnerSprite.position.copy(spawnerPos);
    scene.add(spawnerSprite);

    // Subtle pulsing emerald glow marking the Slime Spawner in the Bottom Mega-Cavern Arena
    spawnerLight = new THREE.PointLight(0x4eff72, 4.2, 12, 1.45);
    spawnerLight.position.set(spawnerPos.x, spawnerPos.y + 0.65, spawnerPos.z);
    scene.add(spawnerLight);

    spawnTimer = INITIAL_SPAWN_DELAY;
  }

  function createSlimeEntity(id, x, y, z, initialHp = SLIME_MAX_HP) {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    scene.add(root);

    const mat = new THREE.SpriteMaterial({
      map: slimeTextures.front.crawl[0],
      transparent: true,
      alphaTest: 0.12,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    // Anchor bottom flush on the ground; sprite scale matches 3D collider (r=0.34, h=0.58)
    sprite.center.set(0.5, 0.06);
    sprite.scale.set(0.92, 0.84, 1);
    root.add(sprite);

    const outline = attachSpriteOutline(root, sprite);

    // Compact floating HP bar right above the slime (HIDDEN until damaged!)
    const hpBarCanvas = document.createElement('canvas');
    hpBarCanvas.width = 32;
    hpBarCanvas.height = 6;
    drawFloatingHpBar(hpBarCanvas, initialHp, SLIME_MAX_HP);
    const hpBarTex = new THREE.CanvasTexture(hpBarCanvas);
    hpBarTex.colorSpace = THREE.SRGBColorSpace;
    hpBarTex.magFilter = THREE.NearestFilter;
    hpBarTex.minFilter = THREE.NearestFilter;
    hpBarTex.generateMipmaps = false;
    const hpBarMat = new THREE.SpriteMaterial({
      map: hpBarTex,
      transparent: true,
      fog: false,
      depthWrite: false,
    });
    const hpBarSprite = new THREE.Sprite(hpBarMat);
    hpBarSprite.position.set(0, 0.96, 0);
    hpBarSprite.scale.set(0.68, 0.13, 1);
    hpBarSprite.renderOrder = 4;
    hpBarSprite.visible = initialHp < SLIME_MAX_HP && initialHp > 0;
    root.add(hpBarSprite);

    const entity = {
      id,
      root,
      pos: new THREE.Vector3(x, y, z),
      targetPos: new THREE.Vector3(x, y, z),
      vel: new THREE.Vector3(0, 0, 0),
      yaw: 0,
      targetYaw: 0,
      hp: initialHp,
      maxHp: SLIME_MAX_HP,
      lastDrawnHp: initialHp,
      sprite,
      mat,
      outline,
      hpBarCanvas,
      hpBarTex,
      hpBarMat,
      hpBarSprite,
      radius: SLIME_RADIUS,
      height: SLIME_HEIGHT,
      grounded: true,
      state: SLIME_STATE_CRAWL,
      stateTimer: 0,
      animTime: Math.random() * 4.0,
      animParam: 0, // Synced normalized animation phase or vertical velocity hint
      jumpCooldown: 1.0 + Math.random() * 0.8,
      jumpDirX: 0,
      jumpDirZ: 1,
      jumpNeedHigh: false,
      path: null,
      pathIndex: 0,
      repathTimer: Math.random() * 0.35,
      stuckTimer: 0,
      lastCheckPos: new THREE.Vector3(x, y, z),
      sinceLastNet: 0,
    };
    slimes.set(id, entity);
    return entity;
  }

  function spawnSlimeAtSpawner() {
    if (!spawnerPos || slimes.size >= MAX_SLIMES) return;
    const angle = Math.random() * Math.PI * 2;
    const r = 0.55 + Math.random() * 0.45;
    const sx = spawnerPos.x + Math.cos(angle) * r;
    const sy = spawnerPos.y + 0.15;
    const sz = spawnerPos.z + Math.sin(angle) * r;
    const s = createSlimeEntity(nextSlimeId++, sx, sy, sz);
    // Cute little pop-out hop when emerging from the spawner!
    const vx = Math.cos(angle) * 2.1;
    const vz = Math.sin(angle) * 2.1;
    s.vel.set(vx, 3.8, vz);
    s.yaw = Math.atan2(-vx, -vz);
    s.targetYaw = s.yaw;
    s.grounded = false;
    s.state = SLIME_STATE_JUMP;
    s.stateTimer = 0;
  }

  function findNearestTarget(pos, players) {
    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p || p.dead) continue;
      const dx = p.x - pos.x;
      const dy = p.y - pos.y;
      const dz = p.z - pos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = p;
      }
    }
    return best ? { player: best, dist: Math.sqrt(bestDistSq) } : null;
  }

  function updateSlimeVisual(s, dt, lightSources, cameraPos) {
    s.animTime += dt;
    const facing = computeSpriteFacing4(s.pos, s.yaw, cameraPos);
    const dirSet = slimeTextures[facing] || slimeTextures.front;
    let tex = dirSet.crawl[0];

    if (s.state === SLIME_STATE_CRAWL) {
      const frames = dirSet.crawl;
      const fi = Math.floor(s.animTime * 6.5) % frames.length;
      tex = frames[fi];
    } else if (s.state === SLIME_STATE_PREPARE) {
      const frames = dirSet.prepare;
      const progress = Math.min(0.999, s.animParam);
      const fi = Math.floor(progress * frames.length);
      tex = frames[fi];
    } else if (s.state === SLIME_STATE_JUMP) {
      const frames = dirSet.jump;
      // animParam encodes jump phase: 0 = ascending, 1 = apex, 2 = descending
      const fi = s.animParam < 0.35 ? 0 : s.animParam < 0.7 ? 1 : 2;
      tex = frames[fi];
    }

    if (s.mat.map !== tex) {
      s.mat.map = tex;
      s.mat.needsUpdate = true;
    }

    s.root.position.copy(s.pos);

    // Update small floating HP bar (ONLY visible once damaged!)
    if (s.hp !== s.lastDrawnHp) {
      s.lastDrawnHp = s.hp;
      drawFloatingHpBar(s.hpBarCanvas, s.hp, s.maxHp);
      s.hpBarTex.needsUpdate = true;
    }
    s.hpBarSprite.visible = s.hp > 0 && s.hp < s.maxHp;

    // Sync crisp white target outline when this slime is RMB-targeted
    s.outline.sync(targetedSlimeId === s.id);

    // Dynamic 360° torchlight shading + soft emerald bioluminescent floor so slimes stay readable in dark caves
    _lightProbe.set(s.pos.x, s.pos.y + 0.38, s.pos.z);
    applyDynamicSpriteLighting(s.mat, _lightProbe, lightSources);
    s.mat.color.r = Math.min(1.18, s.mat.color.r + 0.04);
    s.mat.color.g = Math.min(1.22, s.mat.color.g + 0.14);
    s.mat.color.b = Math.min(1.12, s.mat.color.b + 0.04);
  }

  /**
   * Main per-frame update.
   * - isAuthority === true  (Solo or Host): runs spawner, A* pathfinding, FSM, & 3D physics.
   * - isAuthority === false (Remote Guest): smoothly interpolates synced positions & animates sprites.
   */
  function update(dt, elapsed, { cave, players, isAuthority, lightSources, cameraPos = null }) {
    // 1. Animate 2D Slime Spawner billboard & pulsing green glow
    if (spawnerSprite && spawnerMat && spawnerLight) {
      const fi = Math.floor(elapsed * 5.0) % spawnerTextures.length;
      if (spawnerMat.map !== spawnerTextures[fi]) {
        spawnerMat.map = spawnerTextures[fi];
        spawnerMat.needsUpdate = true;
      }
      spawnerLight.intensity = 3.8 + Math.sin(elapsed * 4.2) * 0.9;
    }

    // 1b. Slowly dissolve dead Green Slime mush corpses & delete once opacity reaches 0
    for (let i = corpses.length - 1; i >= 0; i--) {
      const c = corpses[i];
      c.opacity -= dt / CORPSE_FADE_DURATION;
      if (c.opacity <= 0) {
        scene.remove(c.sprite);
        c.mat.dispose();
        corpses.splice(i, 1);
        continue;
      }
      c.mat.opacity = c.opacity;
      if (lightSources) {
        _lightProbe.set(c.pos.x, c.pos.y + 0.25, c.pos.z);
        applyDynamicSpriteLighting(c.mat, _lightProbe, lightSources);
        c.mat.color.g = Math.min(1.2, c.mat.color.g + 0.12);
      }
    }

    if (!cave) return;

    if (isAuthority) {
      // 2. Host Spawner Timer (spawns a green slime every 10 seconds!)
      if (spawnerPos) {
        spawnTimer -= dt;
        if (spawnTimer <= 0) {
          spawnTimer = SPAWN_INTERVAL;
          spawnSlimeAtSpawner();
        }
      }

      let repathsThisFrame = 0;
      const slimeArr = Array.from(slimes.values());

      // 3. Soft slime-to-slime 3D separation so sprites fan out cleanly instead of stacking
      for (let i = 0; i < slimeArr.length; i++) {
        const a = slimeArr[i];
        for (let j = i + 1; j < slimeArr.length; j++) {
          const b = slimeArr[j];
          const dx = a.pos.x - b.pos.x;
          const dy = a.pos.y - b.pos.y;
          const dz = a.pos.z - b.pos.z;
          if (Math.abs(dy) > 0.75) continue;
          const minSep = SLIME_RADIUS * 2.15;
          const d2 = dx * dx + dz * dz;
          if (d2 > 1e-5 && d2 < minSep * minSep) {
            const d = Math.sqrt(d2);
            const push = (minSep - d) * 3.5 * dt;
            const nx = dx / d;
            const nz = dz / d;
            a.vel.x += nx * push;
            a.vel.z += nz * push;
            b.vel.x -= nx * push;
            b.vel.z -= nz * push;
          }
        }
      }

      // 4. Per-slime AI State Machine + Budgeted Voxel A* Pathfinding + 3D Physics
      for (let i = 0; i < slimeArr.length; i++) {
        const s = slimeArr[i];
        s.stateTimer += dt;
        if (s.jumpCooldown > 0) s.jumpCooldown = Math.max(0, s.jumpCooldown - dt);

        const nearest = findNearestTarget(s.pos, players);
        const target = nearest ? nearest.player : null;
        const distToTarget = nearest ? nearest.dist : 999;

        // Distance-based LOD: if very far (> 75m), idle gently until a player descends closer
        const isActiveRange = target && distToTarget < 75;

        // Budgeted periodic A* repath (max 2 queries per frame across all slimes!)
        s.repathTimer -= dt;
        if (isActiveRange && s.grounded && s.state === SLIME_STATE_CRAWL && s.repathTimer <= 0 && repathsThisFrame < MAX_REPATHS_PER_FRAME) {
          repathsThisFrame++;
          s.repathTimer = 0.75 + Math.random() * 0.45;
          if (distToTarget > 2.2) {
            const p = cave.findVoxelPath(s.pos, target, {
              clearanceY: 1,
              maxJumpUp: 2,
              maxDropDown: 4,
              maxExpansions: 550,
            });
            if (p && p.length > 0) {
              s.path = p;
              s.pathIndex = 0;
            }
          } else {
            s.path = null;
          }
        }

        // Advance along A* waypoints
        let moveGoalX = target ? target.x : s.pos.x;
        let moveGoalY = target ? target.y : s.pos.y;
        let moveGoalZ = target ? target.z : s.pos.z;
        let waypointNeedsJump = false;

        if (s.path && s.pathIndex < s.path.length) {
          while (s.pathIndex < s.path.length) {
            const wp = s.path[s.pathIndex];
            const hDist = Math.hypot(wp.x - s.pos.x, wp.z - s.pos.z);
            const vDist = Math.abs(wp.y - s.pos.y);
            if (hDist < 0.65 && vDist < 0.85) {
              s.pathIndex++;
            } else {
              break;
            }
          }
          if (s.pathIndex < s.path.length) {
            const wp = s.path[s.pathIndex];
            moveGoalX = wp.x;
            moveGoalY = wp.y;
            moveGoalZ = wp.z;
            waypointNeedsJump = Boolean(wp.jump) || (wp.y - s.pos.y > 0.34);
          } else {
            s.path = null;
          }
        }

        const dirX = moveGoalX - s.pos.x;
        const dirZ = moveGoalZ - s.pos.z;
        const horizDist = Math.hypot(dirX, dirZ);
        const nx = horizDist > 1e-3 ? dirX / horizDist : 0;
        const nz = horizDist > 1e-3 ? dirZ / horizDist : 0;

        // --- FSM STATE TRANSITIONS & LOCOMOTION ---
        if (s.state === SLIME_STATE_CRAWL) {
          s.animParam = 0;

          if (isActiveRange && distToTarget > 0.82) {
            // Rhythmic inchworm crawl speed synchronized with the 4-frame crawl animation
            const crawlPulse = 0.62 + 0.58 * Math.pow(Math.sin(s.animTime * 4.8), 2);
            const desiredSpeed = CRAWL_BASE_SPEED * crawlPulse;
            const steerAlpha = 1 - Math.exp(-7.5 * dt);
            s.vel.x += (nx * desiredSpeed - s.vel.x) * steerAlpha;
            s.vel.z += (nz * desiredSpeed - s.vel.z) * steerAlpha;

            // Stuck watchdog: if crawling doesn't progress for 0.8s, hop over whatever lip is blocking
            s.stuckTimer += dt;
            if (s.stuckTimer >= 0.8) {
              const moved = s.pos.distanceTo(s.lastCheckPos);
              s.lastCheckPos.copy(s.pos);
              s.stuckTimer = 0;
              if (moved < 0.16 && s.grounded) {
                s.state = SLIME_STATE_PREPARE;
                s.stateTimer = 0;
                s.jumpDirX = nx;
                s.jumpDirZ = nz;
                s.jumpNeedHigh = true;
              }
            }

            // Decide whether to coil up and PREPARE_JUMP!
            const shouldLedgeJump = s.grounded && waypointNeedsJump && horizDist < 2.2;
            const shouldPounceJump =
              s.grounded &&
              s.jumpCooldown <= 0 &&
              distToTarget >= 1.6 &&
              distToTarget <= 8.5 &&
              s.stateTimer > 0.55;

            if (shouldLedgeJump || shouldPounceJump) {
              s.state = SLIME_STATE_PREPARE;
              s.stateTimer = 0;
              s.jumpDirX = nx;
              s.jumpDirZ = nz;
              s.jumpNeedHigh = shouldLedgeJump || (moveGoalY - s.pos.y > 0.45);
            }
          } else {
            // Already reached player or idle: slow down cleanly
            const damp = Math.exp(-9 * dt);
            s.vel.x *= damp;
            s.vel.z *= damp;
          }
        } else if (s.state === SLIME_STATE_PREPARE) {
          // Stop sliding and coil flat before spring-launching!
          const damp = Math.exp(-14 * dt);
          s.vel.x *= damp;
          s.vel.z *= damp;
          s.animParam = Math.min(1, s.stateTimer / PREPARE_DURATION);

          // Keep tracking aim slightly during early coil
          if (horizDist > 0.1 && s.stateTimer < PREPARE_DURATION * 0.7) {
            s.jumpDirX = nx;
            s.jumpDirZ = nz;
          }

          if (s.stateTimer >= PREPARE_DURATION) {
            const leapUp = s.jumpNeedHigh ? 7.6 : 6.1;
            const leapFwd = s.jumpNeedHigh ? 4.4 : 5.6;
            s.vel.set(s.jumpDirX * leapFwd, leapUp, s.jumpDirZ * leapFwd);
            s.grounded = false;
            s.state = SLIME_STATE_JUMP;
            s.stateTimer = 0;
            s.animParam = 0;
          }
        } else if (s.state === SLIME_STATE_JUMP) {
          // Encode vertical arc phase for crisp 3-frame jump animation (0=up, 0.5=apex, 1=down)
          s.animParam = s.vel.y > 1.8 ? 0.15 : s.vel.y >= -1.8 ? 0.52 : 0.90;

          // Subtle mid-air homing nudge toward waypoint
          if (isActiveRange && horizDist > 0.5) {
            s.vel.x += nx * 1.4 * dt;
            s.vel.z += nz * 1.4 * dt;
          }
        }

        // --- 3D SUB-STEPPED PHYSICS & COLLISION (Scaled to Slime Sprite!) ---
        const wasGrounded = s.grounded;
        if (!s.grounded) {
          s.vel.y -= SLIME_GRAVITY * dt;
        } else {
          s.vel.y = Math.min(0, s.vel.y);
        }

        const moveDist = s.vel.length() * dt;
        const subSteps = Math.max(1, Math.min(6, Math.ceil(moveDist / 0.14)));
        const subDt = dt / subSteps;
        let stepGrounded = wasGrounded;
        let hitWallAny = false;

        for (let st = 0; st < subSteps; st++) {
          s.pos.addScaledVector(s.vel, subDt);
          const res = cave.resolveEntityCapsule(s.pos, s.vel, stepGrounded, s.radius, s.height);
          s.grounded = res.grounded;
          stepGrounded = res.grounded;
          if (res.hitWall) hitWallAny = true;
        }

        // If crawling slime bumped a step/chest/wall, immediately prepare a jump over it!
        if (s.state === SLIME_STATE_CRAWL && hitWallAny && s.grounded && isActiveRange && distToTarget > 1.0 && s.stateTimer > 0.35) {
          s.state = SLIME_STATE_PREPARE;
          s.stateTimer = 0;
          s.jumpDirX = nx;
          s.jumpDirZ = nz;
          s.jumpNeedHigh = true;
        }

        // Transition JUMP -> CRAWL smoothly upon landing
        if (s.state === SLIME_STATE_JUMP && s.grounded && s.stateTimer > 0.14) {
          s.state = SLIME_STATE_CRAWL;
          s.stateTimer = 0;
          s.jumpCooldown = 1.4 + Math.random() * 1.1;
          s.vel.x *= 0.35;
          s.vel.z *= 0.35;
        }

        // Smoothly orient slime's horizontal facing yaw toward its aim / movement direction
        let desiredYaw = s.yaw;
        if (s.state === SLIME_STATE_PREPARE) {
          if (Math.hypot(s.jumpDirX, s.jumpDirZ) > 0.1) {
            desiredYaw = Math.atan2(-s.jumpDirX, -s.jumpDirZ);
          }
        } else if (Math.hypot(s.vel.x, s.vel.z) > 0.25) {
          desiredYaw = Math.atan2(-s.vel.x, -s.vel.z);
        } else if (horizDist > 0.15) {
          desiredYaw = Math.atan2(-nx, -nz);
        }
        s.yaw = lerpAngle(s.yaw, desiredYaw, 1 - Math.exp(-10 * dt));
        s.targetYaw = s.yaw;

        s.targetPos.copy(s.pos);
        updateSlimeVisual(s, dt, lightSources, cameraPos);
      }
    } else {
      // Remote Client Mode: strictly mirror the authoritative Host/Server state!
      // Gentle bounded velocity prediction between 10-15 Hz snapshots + crisp interpolation.
      const posAlpha = 1 - Math.exp(-18 * dt);
      const yawAlpha = 1 - Math.exp(-16 * dt);
      for (const s of slimes.values()) {
        s.sinceLastNet += dt;
        if (s.sinceLastNet < 0.14) {
          s.targetPos.x += s.vel.x * dt;
          s.targetPos.y += s.vel.y * dt;
          s.targetPos.z += s.vel.z * dt;
          if (s.state === SLIME_STATE_JUMP) {
            s.vel.y -= SLIME_GRAVITY * dt;
          }
        }
        s.pos.lerp(s.targetPos, posAlpha);
        s.yaw = lerpAngle(s.yaw, s.targetYaw, yawAlpha);
        if (s.state === SLIME_STATE_PREPARE) {
          s.animParam = Math.min(1, s.animParam + dt / PREPARE_DURATION);
        }
        updateSlimeVisual(s, dt, lightSources, cameraPos);
      }
    }
  }

  /**
   * Solid 3D collision between the local player capsule (scaled to player class!) and every active slime.
   */
  function resolvePlayerVsEnemies(playerPos, playerVel, playerR = 0.38, playerH = 1.68) {
    for (const s of slimes.values()) {
      const dx = playerPos.x - s.pos.x;
      const dz = playerPos.z - s.pos.z;
      const minDist = playerR + s.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minDist * minDist) continue;

      const topY = s.pos.y + s.height;
      if (playerPos.y >= topY - 0.18 && playerPos.y <= topY + 0.12 && playerVel.y <= 0.1) {
        // Light springy bounce off top of a slime!
        playerPos.y = topY + 0.02;
        playerVel.y = Math.max(playerVel.y, 4.4);
      } else if (playerPos.y < topY - 0.14 && playerPos.y + playerH > s.pos.y) {
        const d = Math.sqrt(d2);
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const push = (minDist - d) * 0.65;
        playerPos.x += nx * push;
        playerPos.z += nz * push;
        const vn = playerVel.x * nx + playerVel.z * nz;
        if (vn < 0) {
          playerVel.x -= nx * vn * 0.7;
          playerVel.z -= nz * vn * 0.7;
        }
      }
    }
  }

  /**
   * Fireball-only explosion damage + knockback on all nearby slimes (run on Authority).
   * Returns list of killed slimes `{ id, x, y, z }` so Host broadcasts corpse spawns to all clients!
   */
  function applyFireballExplosion(bx, by, bz, blastRadius = 4.6) {
    const deaths = [];
    for (const [id, s] of Array.from(slimes.entries())) {
      const dx = s.pos.x - bx;
      const dy = (s.pos.y + s.height * 0.5) - by;
      const dz = s.pos.z - bz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= blastRadius) continue;

      const falloff = Math.max(0, 1 - dist / blastRadius);
      // Fireball damage (6 to 12 HP -> reveals floating HP bar on first hit, kills on follow-up!)
      const dmg = Math.max(5, Math.round(5 + falloff * 7));
      s.hp = Math.max(0, s.hp - dmg);

      if (s.hp <= 0) {
        const deathPos = { id, x: s.pos.x, y: s.pos.y, z: s.pos.z };
        spawnSlimeCorpse(deathPos.x, deathPos.y, deathPos.z);
        disposeSlime(s);
        slimes.delete(id);
        if (targetedSlimeId === id) targetedSlimeId = null;
        deaths.push(deathPos);
      } else {
        // Real 3D explosion knockback launching the slime outward & upward!
        const invD = dist > 0.05 ? 1 / dist : 0;
        const nx = dist > 0.05 ? dx * invD : (Math.random() - 0.5);
        const nz = dist > 0.05 ? dz * invD : (Math.random() - 0.5);
        const hLen = Math.hypot(nx, nz) || 1;
        const horizKick = (4.2 + 5.8 * falloff);
        const vertKick = (3.8 + 4.0 * falloff);
        s.vel.x += (nx / hLen) * horizKick;
        s.vel.z += (nz / hLen) * horizKick;
        s.vel.y = Math.max(s.vel.y + vertKick * 0.6, vertKick);
        s.grounded = false;
        s.state = SLIME_STATE_JUMP;
        s.stateTimer = 0;
        s.path = null;
      }
    }
    return deaths;
  }

  /**
   * Raycast living slimes for Right-Click entity targeting!
   */
  function raycastSlime(origin, dir, maxRange = 28) {
    let bestId = null;
    let bestT = maxRange;
    for (const s of slimes.values()) {
      const cx = s.pos.x;
      const cy = s.pos.y + s.height * 0.55;
      const cz = s.pos.z;
      const ox = cx - origin.x;
      const oy = cy - origin.y;
      const oz = cz - origin.z;
      const t = ox * dir.x + oy * dir.y + oz * dir.z;
      if (t < 0.2 || t > bestT) continue;
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      const d = Math.hypot(px - cx, py - cy, pz - cz);
      if (d <= s.radius + 0.34 && t < bestT) {
        bestT = t;
        bestId = s.id;
      }
    }
    return bestId !== null ? { id: bestId, dist: bestT } : null;
  }

  function getSlimeInfo(id) {
    const s = slimes.get(id);
    if (!s || s.hp <= 0) return null;
    return {
      id: s.id,
      name: 'Green Slime',
      hp: s.hp,
      maxHp: s.maxHp,
      x: s.pos.x,
      y: s.pos.y,
      z: s.pos.z,
      dead: false,
    };
  }

  function setTargetedSlime(id) {
    targetedSlimeId = id;
  }

  /**
   * Authoritative Host/Server snapshot broadcast on dedicated enemy channel:
   * 11 compact ints per slime: [id, x100, y100, z100, vx10, vy10, vz10, state, animParam100, yaw100, hp]
   */
  function getSyncSnapshot() {
    const packed = [];
    for (const s of slimes.values()) {
      packed.push(
        s.id,
        Math.round(s.pos.x * 100),
        Math.round(s.pos.y * 100),
        Math.round(s.pos.z * 100),
        Math.round(s.vel.x * 10),
        Math.round(s.vel.y * 10),
        Math.round(s.vel.z * 10),
        s.state,
        Math.round(s.animParam * 100),
        Math.round(s.yaw * 100),
        Math.round(s.hp)
      );
    }
    return { seq: ++syncSeq, e: packed };
  }

  function applySyncSnapshot(packed, seq = 0, hostId = '') {
    if (!Array.isArray(packed)) return;
    if (hostId && hostId === lastAppliedHostId && seq > 0 && seq <= lastAppliedSeq) {
      return; // Ignore out-of-order stale snapshot
    }
    if (hostId) lastAppliedHostId = hostId;
    if (seq > 0) lastAppliedSeq = seq;

    const seen = new Set();
    let maxId = nextSlimeId - 1;

    for (let k = 0; k + 10 < packed.length; k += 11) {
      const id = packed[k];
      const x = packed[k + 1] / 100;
      const y = packed[k + 2] / 100;
      const z = packed[k + 3] / 100;
      const vx = packed[k + 4] / 10;
      const vy = packed[k + 5] / 10;
      const vz = packed[k + 6] / 10;
      const state = packed[k + 7];
      const animParam = packed[k + 8] / 100;
      const yaw = packed[k + 9] / 100;
      const hp = Math.max(0, Math.min(SLIME_MAX_HP, packed[k + 10]));

      seen.add(id);
      if (id > maxId) maxId = id;

      let s = slimes.get(id);
      const isNew = !s;
      if (!s) {
        s = createSlimeEntity(id, x, y, z, hp);
        s.yaw = yaw;
      }
      s.hp = hp;
      s.targetPos.set(x, y, z);
      s.vel.set(vx, vy, vz);
      s.targetYaw = yaw;
      s.sinceLastNet = 0;
      if (isNew || s.pos.distanceToSquared(s.targetPos) > 12.25) {
        s.pos.copy(s.targetPos);
        s.yaw = yaw;
      }
      if (s.state !== state) {
        s.state = state;
        s.stateTimer = 0;
      }
      s.animParam = animParam;
    }

    nextSlimeId = Math.max(nextSlimeId, maxId + 1);

    for (const [id, s] of slimes.entries()) {
      if (!seen.has(id)) {
        disposeSlime(s);
        slimes.delete(id);
        if (targetedSlimeId === id) targetedSlimeId = null;
      }
    }
  }

  function getSpawnerLightInfo() {
    if (!spawnerLight) return null;
    return {
      x: spawnerLight.position.x,
      y: spawnerLight.position.y,
      z: spawnerLight.position.z,
      intensity: spawnerLight.intensity,
      distance: 12,
      decay: 1.45,
      r: 0.35,
      g: 1.0,
      b: 0.45,
    };
  }

  return {
    setupSpawner,
    clear,
    update,
    resolvePlayerVsEnemies,
    applyFireballExplosion,
    spawnSlimeCorpse,
    raycastSlime,
    getSlimeInfo,
    setTargetedSlime,
    getSyncSnapshot,
    applySyncSnapshot,
    getSpawnerLightInfo,
    getCount: () => slimes.size,
  };
}
