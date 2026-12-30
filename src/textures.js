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
 * Builds the raw 256x256 Dirt canvas (earthy brown grains + patches + sparse grass).
 * Reused by Coal (desaturated to greyscale and heavily darkened).
 */
function buildDirtCanvas(seed = 104729) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = makeRng(seed);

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
  return canvas;
}

/**
 * Dirt: earthy brown base filled with multi-tone brown grains + sparse little grass bits.
 */
function createDirtTexture() {
  return finalizeTexture(buildDirtCanvas(104729));
}

/**
 * Coal: reuses the exact Dirt texture with all color saturation removed
 * (pure greyscale preserving grain differences) and heavily darkened.
 */
function createCoalTexture() {
  const canvas = buildDirtCanvas(104729);
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    // Pure desaturated luminance keeping the dirt texture's greyscale differences
    const luma = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // Preserve grain contrast while darkening heavily into deep charcoal-black coal
    const contrasted = 90 + (luma - 90) * 1.45;
    const dark = Math.max(6, Math.min(72, Math.round(contrasted * 0.28)));
    d[i] = dark;
    d[i + 1] = dark;
    d[i + 2] = dark;
  }
  ctx.putImageData(img, 0, 0);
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
 * Iron: flowing brushed waves of metallic silver and pewter grey (no blue).
 */
function createIronTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * tau;

      const warp = Math.sin(nx * 2 + ny) * 0.75 + Math.cos(ny * 3 - nx) * 0.45;
      const wave1 = Math.sin((nx * 2 + ny * 3) + warp * 2.1);
      const wave2 = Math.sin((nx * 4 - ny * 2) - warp * 1.4) * 0.45;
      const t = Math.max(0, Math.min(1, 0.5 + (wave1 * 0.65 + wave2 * 0.35) * 0.5));

      // Blend smoothly between dark iron grey (#767a80) and brushed silver (#cfd4da)
      const r = Math.round(118 + (207 - 118) * t);
      const g = Math.round(122 + (212 - 122) * t);
      const b = Math.round(128 + (218 - 128) * t);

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
 * Soft neutral silver/grey environment CubeTexture for brushed metallic Iron sheen.
 */
function createIronEnvMap() {
  const size = 64;
  const faces = [];

  for (let f = 0; f < 6; f++) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0.0, '#2a2c30');
    grad.addColorStop(0.40, '#6c7076');
    grad.addColorStop(0.55, '#b8bdc4');
    grad.addColorStop(0.75, '#54585e');
    grad.addColorStop(1.0, '#242629');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = 'rgba(215, 220, 226, 0.28)';
    ctx.fillRect(0, Math.floor(size * 0.28), size, 8);

    faces.push(c);
  }

  const cubeTex = new THREE.CubeTexture(faces);
  cubeTex.colorSpace = THREE.SRGBColorSpace;
  cubeTex.needsUpdate = true;
  return cubeTex;
}

/**
 * Metal Sheet (platforms): brushed industrial silver-grey metal plating with subtle seams & rivets.
 */
function createMetalSheetTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Brushed metallic base
  ctx.fillStyle = '#9aa0a8';
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal brushed streaks
  for (let y = 0; y < size; y += 2) {
    const shade = 148 + Math.round(Math.sin(y * 0.37) * 9 + Math.cos(y * 1.1) * 5);
    ctx.fillStyle = `rgb(${shade},${shade + 2},${shade + 5})`;
    ctx.fillRect(0, y, size, 2);
  }

  // Welded sheet panel grid (2x2 plates per tile)
  const half = size / 2;
  ctx.strokeStyle = '#5d626a';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  ctx.beginPath();
  ctx.moveTo(half, 0);
  ctx.lineTo(half, size);
  ctx.moveTo(0, half);
  ctx.lineTo(size, half);
  ctx.stroke();

  // Subtle bright beveled inner highlight next to seams
  ctx.strokeStyle = 'rgba(220, 226, 232, 0.38)';
  ctx.lineWidth = 2;
  ctx.strokeRect(5, 5, half - 10, half - 10);
  ctx.strokeRect(half + 5, 5, half - 10, half - 10);
  ctx.strokeRect(5, half + 5, half - 10, half - 10);
  ctx.strokeRect(half + 5, half + 5, half - 10, half - 10);

  // Corner rivets on each plate
  const offsets = [14, half - 14, half + 14, size - 14];
  for (const rx of offsets) {
    for (const ry of offsets) {
      ctx.fillStyle = '#595e66';
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cdd3da';
      ctx.beginPath();
      ctx.arc(rx - 1, ry - 1, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return finalizeTexture(canvas);
}

/**
 * Creates all 6 terrain materials (Bedrock, Dirt, Stone, Iron, Metal Sheet, Coal) + dispose helper.
 */
export function createTerrainMaterials() {
  const dirtTex = createDirtTexture();
  const stoneTex = createStoneTexture();
  const ironTex = createIronTexture();
  const metalSheetTex = createMetalSheetTexture();
  const coalTex = createCoalTexture();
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

  // Dull-shiny metallic silver/grey Iron
  const iron = new THREE.MeshPhysicalMaterial({
    map: ironTex,
    vertexColors: true,
    flatShading: true,
    metalness: 0.62,
    roughness: 0.34,
    clearcoat: 0.25,
    clearcoatRoughness: 0.32,
    reflectivity: 0.65,
    specularIntensity: 0.75,
    specularColor: new THREE.Color(0xd8dce0),
    envMap: ironEnvMap,
    envMapIntensity: 0.42,
  });

  // Riveted industrial Metal Sheet (same Iron hardness, 1-voxel-at-a-time breaking)
  const metalSheet = new THREE.MeshPhysicalMaterial({
    map: metalSheetTex,
    vertexColors: true,
    flatShading: true,
    metalness: 0.68,
    roughness: 0.30,
    clearcoat: 0.28,
    clearcoatRoughness: 0.28,
    reflectivity: 0.7,
    specularIntensity: 0.8,
    specularColor: new THREE.Color(0xdbe0e6),
    envMap: ironEnvMap,
    envMapIntensity: 0.46,
  });

  // Dark desaturated Coal ore (3 pickaxe hits, explosion-immune)
  const coal = new THREE.MeshStandardMaterial({
    map: coalTex,
    vertexColors: true,
    flatShading: true,
    roughness: 0.91,
    metalness: 0.08,
  });

  return {
    byId: [bedrock, dirt, stone, iron, metalSheet, coal],
    dispose() {
      dirtTex.dispose();
      stoneTex.dispose();
      ironTex.dispose();
      metalSheetTex.dispose();
      coalTex.dispose();
      ironEnvMap.dispose();
      bedrock.dispose();
      dirt.dispose();
      stone.dispose();
      iron.dispose();
      metalSheet.dispose();
      coal.dispose();
    },
  };
}
