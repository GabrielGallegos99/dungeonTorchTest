import * as THREE from 'three';

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finalizeTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dirt: earthy brown base filled with multi-tone brown grains + sparse little grass bits.
 */
function createDirtTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = makeRng(104729);

  // Base warm brown
  ctx.fillStyle = '#6f4c31';
  ctx.fillRect(0, 0, size, size);

  // Subtle larger earthy patches (tiled seamlessly via 3x3 wrap)
  const patchColors = ['#5c3d25', '#7c5638', '#64442b', '#875f3f', '#4e331e'];
  for (let i = 0; i < 140; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 6 + rng() * 14;
    ctx.fillStyle = patchColors[Math.floor(rng() * patchColors.length)];
    ctx.globalAlpha = 0.25 + rng() * 0.22;
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Fine multi-brown dirt grains
  const grainColors = ['#3d2616', '#563822', '#8c6443', '#9d7451', '#4a301d', '#785234'];
  ctx.globalAlpha = 0.85;
  for (let i = 0; i < 2400; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const w = 1 + Math.floor(rng() * 3);
    const h = 1 + Math.floor(rng() * 3);
    ctx.fillStyle = grainColors[Math.floor(rng() * grainColors.length)];
    ctx.fillRect(x, y, w, h);
  }

  // Sparse pieces of muted mossy grass blades
  const grassColors = ['#4d6e35', '#5e823f', '#3d5a29'];
  ctx.globalAlpha = 0.92;
  for (let i = 0; i < 34; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const blades = 2 + Math.floor(rng() * 2);
    for (let b = 0; b < blades; b++) {
      const ang = -Math.PI * 0.5 + (rng() - 0.5) * 1.3;
      const len = 5 + rng() * 6;
      ctx.strokeStyle = grassColors[Math.floor(rng() * grassColors.length)];
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x + (b - 1) * 2, y);
      ctx.lineTo(x + (b - 1) * 2 + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
  return finalizeTexture(canvas);
}

/**
 * Stone: very clean, low-variation cohesive grey (looks almost like one smooth color).
 */
function createStoneTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = makeRng(229937);

  ctx.fillStyle = '#6f737a';
  ctx.fillRect(0, 0, size, size);

  // Ultra-subtle narrow-band grey grain so it looks almost uniform
  const greys = ['#6b6f76', '#73777e', '#6d7178', '#757980'];
  ctx.globalAlpha = 0.45;
  for (let i = 0; i < 900; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const s = 2 + Math.floor(rng() * 4);
    ctx.fillStyle = greys[Math.floor(rng() * greys.length)];
    ctx.fillRect(x, y, s, s);
  }

  ctx.globalAlpha = 1;
  return finalizeTexture(canvas);
}

/**
 * Iron: sleek flowing waves of light icy blue and bright silver.
 */
function createIronTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Seamless periodic waves (integer multiples of 2*PI over [0, size])
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * tau;

      // Flowing layered silver & light-blue metallic waves
      const warp = Math.sin(nx * 2 + ny) * 0.75 + Math.cos(ny * 3 - nx) * 0.45;
      const wave1 = Math.sin((nx * 2 + ny * 3) + warp * 2.1);
      const wave2 = Math.sin((nx * 4 - ny * 2) - warp * 1.4) * 0.45;
      const t = Math.max(0, Math.min(1, 0.5 + (wave1 * 0.65 + wave2 * 0.35) * 0.5));

      // Blend smoothly between vivid light blue (#79bdf7) and bright polished silver (#e6eff8)
      const r = Math.round(121 + (232 - 121) * t);
      const g = Math.round(189 + (240 - 189) * t);
      const b = Math.round(247 + (249 - 247) * t);

      const p = (y * size + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas);
}

/**
 * Procedural mirror-like environment CubeTexture for shiny Iron reflections in a dark cave.
 */
function createIronEnvMap() {
  const size = 64;
  const faces = [];

  for (let f = 0; f < 6; f++) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');

    // Deep glossy steel-blue ambient base with crisp bright silver specular reflection bands
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0.0, '#1e2c3d');
    grad.addColorStop(0.35, '#5f87b0');
    grad.addColorStop(0.50, '#d8ecff');
    grad.addColorStop(0.65, '#46688c');
    grad.addColorStop(1.0, '#182230');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Extra specular sheen highlight stripe for mirror-like glints when turning or holding a torch
    ctx.fillStyle = 'rgba(235, 248, 255, 0.55)';
    ctx.fillRect(0, Math.floor(size * 0.22), size, 5);
    ctx.fillStyle = 'rgba(160, 212, 255, 0.35)';
    ctx.fillRect(0, Math.floor(size * 0.72), size, 4);

    faces.push(c);
  }

  const cubeTex = new THREE.CubeTexture(faces);
  cubeTex.colorSpace = THREE.SRGBColorSpace;
  cubeTex.needsUpdate = true;
  return cubeTex;
}

/**
 * Creates all 4 terrain materials (Bedrock, Dirt, Stone, Shiny Mirror Iron) + dispose helper.
 */
export function createTerrainMaterials() {
  const dirtTex = createDirtTexture();
  const stoneTex = createStoneTexture();
  const ironTex = createIronTexture();
  const ironEnvMap = createIronEnvMap();

  const bedrock = new THREE.MeshStandardMaterial({
    color: 0x202126,
    vertexColors: true,
    flatShading: true,
    roughness: 0.96,
    metalness: 0.02,
  });

  const dirt = new THREE.MeshStandardMaterial({
    map: dirtTex,
    vertexColors: true,
    flatShading: true,
    roughness: 0.97,
    metalness: 0.0,
  });

  const stone = new THREE.MeshStandardMaterial({
    map: stoneTex,
    vertexColors: true,
    flatShading: true,
    roughness: 0.90,
    metalness: 0.03,
  });

  // Definitive mirror-like shiny Iron: crisp torch specular glare + subtle silver-blue mirror reflections
  const iron = new THREE.MeshPhysicalMaterial({
    map: ironTex,
    vertexColors: true,
    flatShading: true,
    metalness: 0.58,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    reflectivity: 1.0,
    specularIntensity: 1.0,
    specularColor: new THREE.Color(0xdcf0ff),
    envMap: ironEnvMap,
    envMapIntensity: 0.58,
  });

  return {
    byId: [bedrock, dirt, stone, iron],
    dispose() {
      dirtTex.dispose();
      stoneTex.dispose();
      ironTex.dispose();
      ironEnvMap.dispose();
      bedrock.dispose();
      dirt.dispose();
      stone.dispose();
      iron.dispose();
    },
  };
}
