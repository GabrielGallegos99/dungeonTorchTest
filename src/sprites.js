import * as THREE from 'three';

// ============================================================================
// 1. PURE-JS GIF89a FRAME DECODER (Works in 100% of browsers, zero deps!)
//    Preserves exact Aseprite frames, transparency, disposal methods, & timing.
// ============================================================================

function decodeLZW(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);
  const out = new Uint8Array(pixelCount);

  for (let i = 0; i < clearCode; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }

  let bitPos = 0;
  const totalBits = data.length * 8;
  function readCode(size) {
    if (bitPos + size > totalBits) return eoiCode;
    let code = 0;
    for (let i = 0; i < size; i++) {
      const byteIdx = (bitPos + i) >> 3;
      const bitIdx = (bitPos + i) & 7;
      if ((data[byteIdx] >> bitIdx) & 1) {
        code |= 1 << i;
      }
    }
    bitPos += size;
    return code;
  }

  let outPos = 0;
  let prevCode = -1;
  let firstChar = 0;

  while (outPos < pixelCount) {
    const code = readCode(codeSize);
    if (code === eoiCode) break;

    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      prevCode = -1;
      continue;
    }

    let cur = code;
    let stackTop = 0;

    if (cur >= nextCode) {
      if (prevCode === -1) break;
      stack[stackTop++] = firstChar;
      cur = prevCode;
    }

    while (cur >= clearCode) {
      stack[stackTop++] = suffix[cur];
      cur = prefix[cur];
      if (stackTop >= 4096) break;
    }
    firstChar = suffix[cur];
    stack[stackTop++] = firstChar;

    while (stackTop > 0 && outPos < pixelCount) {
      out[outPos++] = stack[--stackTop];
    }

    if (prevCode !== -1 && nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode === (1 << codeSize) && codeSize < 12) {
        codeSize++;
      }
    }
    prevCode = code;
  }

  return out;
}

export function decodeGifBytes(buffer) {
  const bytes = new Uint8Array(buffer);
  let pos = 0;

  const sig = String.fromCharCode(...bytes.slice(0, 6));
  if (sig !== 'GIF89a' && sig !== 'GIF87a') {
    throw new Error(`Unsupported GIF signature: ${sig}`);
  }
  pos = 6;

  const width = bytes[pos] | (bytes[pos + 1] << 8);
  const height = bytes[pos + 2] | (bytes[pos + 3] << 8);
  const packed = bytes[pos + 4];
  pos += 7; // width(2) + height(2) + packed(1) + bgIndex(1) + aspect(1)

  let globalCT = null;
  if (packed & 0x80) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    globalCT = bytes.slice(pos, pos + gctSize);
    pos += gctSize;
  }

  function readSubBlocks() {
    const chunks = [];
    let total = 0;
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      chunks.push(bytes.subarray(pos, pos + len));
      total += len;
      pos += len;
    }
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.length;
    }
    return merged;
  }

  // Composition buffer for proper GIF disposal handling
  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d');
  compCtx.imageSmoothingEnabled = false;

  const frames = [];
  const delays = [];

  let gceDelayMs = 100;
  let gceDisposal = 0;
  let gceHasTrans = false;
  let gceTransIndex = 0;

  while (pos < bytes.length) {
    const blockId = bytes[pos++];
    if (blockId === 0x3b) break; // Trailer

    if (blockId === 0x21) {
      // Extension block
      const label = bytes[pos++];
      if (label === 0xf9) {
        // Graphic Control Extension
        const blockSize = bytes[pos++];
        const gcePacked = bytes[pos];
        gceDisposal = (gcePacked >> 2) & 0x07;
        gceHasTrans = (gcePacked & 0x01) !== 0;
        const delayCs = bytes[pos + 1] | (bytes[pos + 2] << 8);
        gceDelayMs = delayCs > 0 ? delayCs * 10 : 100;
        gceTransIndex = bytes[pos + 3];
        pos += blockSize;
        if (bytes[pos] === 0) pos++;
      } else {
        readSubBlocks();
      }
      continue;
    }

    if (blockId === 0x2c) {
      // Image Descriptor
      const left = bytes[pos] | (bytes[pos + 1] << 8);
      const top = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const fw = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const fh = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      const interlaced = (imgPacked & 0x40) !== 0;
      let ct = globalCT;
      if (imgPacked & 0x80) {
        const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
        ct = bytes.slice(pos, pos + lctSize);
        pos += lctSize;
      }

      const minCodeSize = bytes[pos++];
      const lzwBytes = readSubBlocks();
      const indices = decodeLZW(minCodeSize, lzwBytes, fw * fh);

      // Save state if disposal === 3 (restore previous)
      const prevImageData = gceDisposal === 3
        ? compCtx.getImageData(0, 0, width, height)
        : null;

      // Paint frame pixels onto composition buffer
      const imgData = compCtx.getImageData(left, top, fw, fh);
      const px = imgData.data;

      const rowOrder = [];
      if (!interlaced) {
        for (let r = 0; r < fh; r++) rowOrder.push(r);
      } else {
        const starts = [0, 4, 2, 1];
        const steps = [8, 8, 4, 2];
        for (let p = 0; p < 4; p++) {
          for (let r = starts[p]; r < fh; r += steps[p]) rowOrder.push(r);
        }
      }

      for (let srcRow = 0; srcRow < fh; srcRow++) {
        const dstRow = rowOrder[srcRow];
        for (let col = 0; col < fw; col++) {
          const ci = indices[srcRow * fw + col];
          if (gceHasTrans && ci === gceTransIndex) continue;
          const dstOff = (dstRow * fw + col) * 4;
          const ctOff = ci * 3;
          px[dstOff] = ct[ctOff];
          px[dstOff + 1] = ct[ctOff + 1];
          px[dstOff + 2] = ct[ctOff + 2];
          px[dstOff + 3] = 255;
        }
      }
      compCtx.putImageData(imgData, left, top);

      // Snapshot completed frame
      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = width;
      frameCanvas.height = height;
      const fCtx = frameCanvas.getContext('2d');
      fCtx.imageSmoothingEnabled = false;
      fCtx.drawImage(compCanvas, 0, 0);
      frames.push(frameCanvas);
      delays.push(gceDelayMs / 1000);

      // Apply disposal for next frame
      if (gceDisposal === 2) {
        compCtx.clearRect(left, top, fw, fh);
      } else if (gceDisposal === 3 && prevImageData) {
        compCtx.putImageData(prevImageData, 0, 0);
      }

      // Reset GCE defaults
      gceDelayMs = 100;
      gceDisposal = 0;
      gceHasTrans = false;
      gceTransIndex = 0;
    }
  }

  return { width, height, frames, delays };
}

export async function loadGifAnimation(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch GIF ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  return decodeGifBytes(buf);
}

// ============================================================================
// 2. CLIENT-SIDE FIRST-PERSON SPRITE OVERLAY (Aseprite GIFs in front of camera)
// ============================================================================

export function createViewmodelOverlay(canvasEl) {
  const ctx = canvasEl.getContext('2d');
  canvasEl.width = 200;
  canvasEl.height = 125;
  ctx.imageSmoothingEnabled = false;

  const anims = {
    torch: null,
    staff: null,
    pickaxe: null,
  };

  // Load the 3 user Aseprite GIFs directly from sprites/Aesprite Examples/
  const urls = {
    torch: './sprites/Aesprite%20Examples/Torch%20Holding%20example.gif',
    staff: './sprites/Aesprite%20Examples/fireballexample.gif',
    pickaxe: './sprites/Aesprite%20Examples/PickaxeExample.gif',
  };

  for (const [key, url] of Object.entries(urls)) {
    loadGifAnimation(url)
      .then((gif) => {
        anims[key] = gif;
        if (gif.width && gif.height) {
          canvasEl.width = gif.width;
          canvasEl.height = gif.height;
          ctx.imageSmoothingEnabled = false;
        }
      })
      .catch((err) => {
        console.warn(`[Sprites] Could not load ${key} GIF:`, err);
      });
  }

  // Per-item animation state
  let torchTimer = 0;

  let pickPlaying = false;
  let pickFrame = 0;
  let pickTimer = 0;
  const PICK_FRAME_TIME = 0.062; // 5 frames ≈ 0.31s matching pickaxe swing cadence

  let firePlaying = false;
  let fireFrame = 0;
  let fireTimer = 0;
  const FIRE_FRAME_TIME = 0.082; // 6 frames ≈ 0.49s single non-looping cast

  function triggerFireballCast() {
    firePlaying = true;
    fireFrame = 1; // Advance immediately off idle frame 0
    fireTimer = 0;
  }

  function triggerPickaxeSwing() {
    if (!pickPlaying) {
      pickPlaying = true;
      pickFrame = 1;
      pickTimer = 0;
    }
  }

  function resetAnimations() {
    pickPlaying = false;
    pickFrame = 0;
    pickTimer = 0;
    firePlaying = false;
    fireFrame = 0;
    fireTimer = 0;
  }

  function update(dt, { activeItem, isMining, bobOffsetX = 0, bobOffsetY = 0, equipOffset = 0, visible = true, lightBrightness = 1.0 }) {
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);

    if (!visible || !activeItem || activeItem === 'none') {
      canvasEl.classList.add('hidden');
      return;
    }
    canvasEl.classList.remove('hidden');

    const gif = anims[activeItem];
    if (!gif || gif.frames.length === 0) return;

    let frameIdx = 0;

    if (activeItem === 'torch') {
      // Torch loops continuously while held
      torchTimer += dt;
      const frameDur = gif.delays[0] || 0.1;
      frameIdx = Math.floor(torchTimer / frameDur) % gif.frames.length;
    } else if (activeItem === 'pickaxe') {
      // Pickaxe holds beginning frame (0) when idle, plays frames when mining!
      if (isMining && !pickPlaying) {
        pickPlaying = true;
        pickFrame = 1;
        pickTimer = 0;
      }
      if (pickPlaying) {
        pickTimer += dt;
        while (pickTimer >= PICK_FRAME_TIME) {
          pickTimer -= PICK_FRAME_TIME;
          pickFrame++;
          if (pickFrame >= gif.frames.length) {
            if (isMining) {
              pickFrame = 1; // Seamless continuous chop while holding LMB
            } else {
              pickPlaying = false;
              pickFrame = 0;
              break;
            }
          }
        }
      }
      frameIdx = Math.min(pickFrame, gif.frames.length - 1);
    } else if (activeItem === 'staff') {
      // Fireball holds beginning frame (0) when idle, plays ONCE on cast (no looping!)
      if (firePlaying) {
        fireTimer += dt;
        while (fireTimer >= FIRE_FRAME_TIME) {
          fireTimer -= FIRE_FRAME_TIME;
          fireFrame++;
          if (fireFrame >= gif.frames.length) {
            firePlaying = false;
            fireFrame = 0;
            break;
          }
        }
      }
      frameIdx = Math.min(fireFrame, gif.frames.length - 1);
    }

    // Only push slightly downward on bob/equip so wrists stay firmly grounded at the screen bottom!
    const drawX = Math.round(bobOffsetX);
    const drawY = Math.max(0, Math.round(bobOffsetY + equipOffset));

    // Self-lit items (torch / fireball cast) stay bright; pickaxe subtly dims in darkness
    if (activeItem === 'pickaxe') {
      const b = Math.max(0.32, Math.min(1.08, lightBrightness));
      canvasEl.style.filter = `brightness(${b.toFixed(2)})`;
    } else {
      canvasEl.style.filter = 'none';
    }

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(gif.frames[frameIdx], drawX, drawY);
  }

  return {
    update,
    triggerFireballCast,
    triggerPickaxeSwing,
    resetAnimations,
  };
}

// ============================================================================
// 3. PIXEL-ART TEXTURE HELPER (Nearest-Neighbor Crisp CanvasTexture)
// ============================================================================

function makePixelCanvas(w, h, drawFn) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  drawFn(ctx, w, h);
  return c;
}

function canvasToSpriteTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function pxRect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

// ============================================================================
// 4. PIXEL-ART WORLD SPRITES (Shared cached textures for zero duplication!)
// ============================================================================

export const SPRITE_DIRECTIONS_4 = ['front', 'right', 'back', 'left'];

/**
 * Computes which of the 4 horizontal cardinal directions ('front' | 'right' | 'back' | 'left')
 * an entity is facing RELATIVE to the viewing client's camera position.
 * Uses only horizontal (XZ) orientation, matching player.js forward = (-sin(yaw), -cos(yaw)).
 */
export function computeSpriteFacing4(entityPos, entityYaw, cameraPos) {
  if (!cameraPos) return 'front';
  const dx = cameraPos.x - entityPos.x;
  const dz = cameraPos.z - entityPos.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return 'front';
  const tx = dx / len;
  const tz = dz / len;

  const fx = -Math.sin(entityYaw);
  const fz = -Math.cos(entityYaw);

  // dotFront > 0 => facing viewer; dotRight > 0 => facing viewer's screen-right
  const dotFront = fx * tx + fz * tz;
  const dotRight = fx * tz - fz * tx;

  if (Math.abs(dotFront) >= Math.abs(dotRight)) {
    return dotFront >= 0 ? 'front' : 'back';
  }
  return dotRight >= 0 ? 'right' : 'left';
}

let _worldTorchFrames = null;
let _fireballFrames = null;
let _chestTexture = null;
let _explosionFrames = null;
let _slimeFrames = null;
let _spawnerFrames = null;
let _chipTextures = new Map();
let _playerTextures = new Map();

/**
 * 4-frame animated 2D world torch sprite matching Torch Holding example.gif colors.
 */
export function getWorldTorchTextures() {
  if (_worldTorchFrames) return _worldTorchFrames;
  _worldTorchFrames = [0, 1, 2, 3].map((frame) => {
    const c = makePixelCanvas(24, 40, (ctx) => {
      // Wooden handle with dark outline & warm highlights
      pxRect(ctx, 9, 17, 6, 20, '#2a160c');
      pxRect(ctx, 10, 18, 4, 18, '#7a4427');
      pxRect(ctx, 10, 18, 1, 18, '#9b5c36');
      pxRect(ctx, 13, 18, 1, 18, '#5a3019');

      // Iron collar wrap at top of handle
      pxRect(ctx, 8, 15, 8, 4, '#1b1d24');
      pxRect(ctx, 9, 16, 6, 2, '#4a4e5c');
      pxRect(ctx, 10, 16, 2, 1, '#787e91');

      // Animated pixel flame (4 flicker phases)
      const sway = frame === 1 ? -1 : frame === 3 ? 1 : 0;
      const tipH = frame === 0 ? 4 : frame === 2 ? 2 : 3;

      // Outer crimson flame tongues
      pxRect(ctx, 7, 10, 10, 6, '#b82925');
      pxRect(ctx, 8 + sway, 6, 8, 5, '#b82925');
      pxRect(ctx, 10 + sway, tipH, 4, 4, '#b82925');
      if (frame % 2 === 0) {
        pxRect(ctx, 6, 8, 2, 3, '#b82925');
        pxRect(ctx, 16, 7, 2, 3, '#b82925');
      } else {
        pxRect(ctx, 7, 6, 2, 3, '#b82925');
        pxRect(ctx, 15, 9, 2, 3, '#b82925');
      }

      // Mid orange flame body
      pxRect(ctx, 9, 11, 6, 4, '#ef7d22');
      pxRect(ctx, 10 + sway, 8, 4, 4, '#ef7d22');

      // Bright yellow hot core
      pxRect(ctx, 10, 12, 4, 3, '#ffe84d');
      pxRect(ctx, 11, 11, 2, 2, '#fff9c4');

      // Floating spark pixel above flame
      const sparkX = 11 + (frame === 1 ? -3 : frame === 2 ? 3 : frame === 3 ? -1 : 2);
      const sparkY = 1 + (frame % 2) * 2;
      pxRect(ctx, sparkX, sparkY, 2, 2, '#ffb347');
    });
    return canvasToSpriteTexture(c);
  });
  return _worldTorchFrames;
}

/**
 * 4-frame animated 2D flying fireball sprite matching fireballexample.gif colors.
 */
export function getFireballTextures() {
  if (_fireballFrames) return _fireballFrames;
  _fireballFrames = [0, 1, 2, 3].map((frame) => {
    const c = makePixelCanvas(28, 28, (ctx) => {
      const cx = 14, cy = 14;
      // Jagged outer crimson aura
      for (let y = 2; y < 26; y++) {
        for (let x = 2; x < 26; x++) {
          const dx = x - cx + 0.5;
          const dy = y - cy + 0.5;
          const ang = Math.atan2(dy, dx);
          const dist = Math.hypot(dx, dy);
          const wobble = Math.sin(ang * 5 + frame * 1.6) * 1.7 + Math.cos(ang * 3 - frame * 2.1) * 1.2;
          if (dist < 10.2 + wobble) {
            ctx.fillStyle = '#a81e1b';
            ctx.fillRect(x, y, 1, 1);
          }
          if (dist < 7.8 + wobble * 0.65) {
            ctx.fillStyle = '#eb6b1c';
            ctx.fillRect(x, y, 1, 1);
          }
          if (dist < 5.0 + wobble * 0.35) {
            ctx.fillStyle = '#ffcb3d';
            ctx.fillRect(x, y, 1, 1);
          }
          if (dist < 2.6) {
            ctx.fillStyle = '#fff6c4';
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
      // Orbiting hot spark pixels
      const a0 = frame * (Math.PI / 2);
      for (let s = 0; s < 3; s++) {
        const a = a0 + s * 2.1;
        pxRect(ctx, cx + Math.cos(a) * 11, cy + Math.sin(a) * 11, 2, 2, '#ffa834');
      }
    });
    return canvasToSpriteTexture(c);
  });
  return _fireballFrames;
}

/**
 * Hand-crafted pixel-art CLOSED ISOMETRIC CHEST sprite (36x36) with oak planks,
 * bevelled lid, heavy iron bands, brass lock clasp, crisp dark outline, & shadow.
 */
export function getClosedChestTexture() {
  if (_chestTexture) return _chestTexture;
  const c = makePixelCanvas(36, 36, (ctx) => {
    // Helper: draw filled pixel polygon in retro crisp coordinates
    const fillPoly = (pts, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.fill();
    };

    // Subtle dark pixel contact shadow beneath chest base
    fillPoly([[3, 27], [17, 34], [33, 26], [19, 20]], 'rgba(8, 6, 10, 0.55)');

    // Isometric vertices (3/4 closed chest):
    // Left corner: (4, 15..25), Front center corner: (18, 22..32), Right corner: (32, 15..25), Back top: (18, 7)
    // 1. Thick crisp dark retro silhouette outline
    fillPoly(
      [[3, 14], [18, 6], [33, 14], [33, 26], [18, 33], [3, 26]],
      '#150f14'
    );

    // 2. Left-Front Face (base wood — warm sunlit oak)
    fillPoly([[4, 16], [18, 23], [18, 32], [4, 25]], '#8b542b');
    // Wood plank horizontal shadow lines on left-front face
    for (let t = 0; t <= 12; t++) {
      pxRect(ctx, 5 + t, 19 + Math.floor(t * 0.5), 1, 1, '#5e3418');
      pxRect(ctx, 5 + t, 23 + Math.floor(t * 0.5), 1, 1, '#5e3418');
    }

    // 3. Right-Front Side Face (deeper shaded oak)
    fillPoly([[18, 23], [32, 16], [32, 25], [18, 32]], '#61381b');
    for (let t = 0; t <= 12; t++) {
      pxRect(ctx, 19 + t, 26 - Math.floor(t * 0.5), 1, 1, '#442410');
      pxRect(ctx, 19 + t, 29 - Math.floor(t * 0.5), 1, 1, '#442410');
    }

    // 4. Arched Isometric Closed Lid Top (brightest warm oak)
    fillPoly([[4, 15], [18, 7], [32, 15], [18, 22]], '#ab6b38');
    // Curved lid highlight ridge running back-left to front-right
    fillPoly([[7, 13], [18, 8], [29, 13], [18, 18]], '#c27f44');
    // Subtle lid plank grooves
    for (let t = 0; t <= 12; t++) {
      pxRect(ctx, 8 + t, 12 + Math.floor(t * 0.5), 1, 1, '#7d4a24');
      pxRect(ctx, 12 + t, 10 + Math.floor(t * 0.5), 1, 1, '#7d4a24');
    }

    // 5. Heavy Dark Iron Trim & Straps wrapping over the lid & corners
    // Lid seam band (separates closed lid from chest base)
    for (let t = 0; t <= 14; t++) {
      pxRect(ctx, 4 + t, 15 + Math.floor(t * 0.5), 1, 2, '#2d313a');
      pxRect(ctx, 18 + t, 22 - Math.floor(t * 0.5), 1, 2, '#22252d');
    }
    // Vertical iron corner brackets (left, center-front, right)
    pxRect(ctx, 4, 15, 2, 11, '#3a3f4a');
    pxRect(ctx, 17, 22, 2, 10, '#2e323c');
    pxRect(ctx, 30, 15, 2, 11, '#262932');

    // Two iron bands wrapping across the closed lid & down the left-front face
    for (const bx of [8, 13]) {
      const yOff = Math.floor((bx - 4) * 0.5);
      // Down left-front face
      pxRect(ctx, bx, 15 + yOff, 2, 10, '#3e4452');
      pxRect(ctx, bx, 15 + yOff, 1, 10, '#5a6274');
      // Over lid top toward back-right
      for (let s = 0; s <= 12; s++) {
        pxRect(ctx, bx + s, 14 + yOff - Math.floor(s * 0.5), 2, 1, '#4c5363');
      }
    }

    // Iron rivets (tiny bright steel glints on corners & bands)
    pxRect(ctx, 5, 18, 1, 1, '#8c96ab');
    pxRect(ctx, 5, 23, 1, 1, '#8c96ab');
    pxRect(ctx, 18, 25, 1, 1, '#8c96ab');
    pxRect(ctx, 18, 30, 1, 1, '#8c96ab');
    pxRect(ctx, 30, 18, 1, 1, '#6a7282');

    // 6. Ornate Gold/Brass Front Clasp & Keyhole (centered on left-front isometric face)
    pxRect(ctx, 9, 18, 4, 5, '#1c140a');
    pxRect(ctx, 10, 19, 3, 4, '#d9a432');
    pxRect(ctx, 10, 19, 2, 1, '#ffe07d');
    pxRect(ctx, 11, 21, 1, 2, '#24180c'); // Keyhole slit
  });
  _chestTexture = canvasToSpriteTexture(c);
  return _chestTexture;
}

/**
 * Pixel-art animated explosion burst frames (4 frames, 20x20).
 */
export function getExplosionSpriteTextures() {
  if (_explosionFrames) return _explosionFrames;
  _explosionFrames = [0, 1, 2, 3].map((frame) => {
    const c = makePixelCanvas(20, 20, (ctx) => {
      const cx = 10, cy = 10;
      const maxR = 4.5 + frame * 1.6;
      for (let y = 0; y < 20; y++) {
        for (let x = 0; x < 20; x++) {
          const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
          const n = Math.sin(x * 1.9 + frame * 2.1) * Math.cos(y * 1.7 - frame) * 1.5;
          if (d + n > maxR) continue;
          if (frame === 0) {
            ctx.fillStyle = d < 3 ? '#fff7c2' : '#ff9929';
          } else if (frame === 1) {
            ctx.fillStyle = d < 2.5 ? '#ffe86b' : d < 5 ? '#ff6a1c' : '#a82218';
          } else if (frame === 2) {
            ctx.fillStyle = d < 3 ? '#ff7d24' : d < 6 ? '#992218' : '#3a2c2b';
          } else {
            ctx.fillStyle = d < 4 ? '#523c37' : '#2a2426';
          }
          ctx.fillRect(x, y, 1, 1);
        }
      }
    });
    return canvasToSpriteTexture(c);
  });
  return _explosionFrames;
}

/**
 * Pixel-art material chip texture cached by hex color (8x8 jagged rock/spark pixel chunk).
 */
export function getChipSpriteTexture(colorHex) {
  if (_chipTextures.has(colorHex)) return _chipTextures.get(colorHex);
  const col = new THREE.Color(colorHex);
  const light = col.clone().offsetHSL(0, 0, 0.14).getStyle();
  const base = col.getStyle();
  const dark = col.clone().offsetHSL(0, 0, -0.18).getStyle();

  const c = makePixelCanvas(8, 8, (ctx) => {
    pxRect(ctx, 2, 1, 4, 6, dark);
    pxRect(ctx, 1, 2, 6, 4, dark);
    pxRect(ctx, 2, 2, 4, 4, base);
    pxRect(ctx, 2, 2, 2, 2, light);
  });
  const tex = canvasToSpriteTexture(c);
  _chipTextures.set(colorHex, tex);
  return tex;
}

/**
 * Pixel-art DOOM-style 4-directional hooded co-op explorer sprites.
 * Poses:      'idle', 'walk0', 'walk1', 'dead'
 * Items:      't' (torch), 'f' (fireball), 'p' (pickaxe), 'n' (none)
 * Directions: 'front', 'right', 'back', 'left' (all relative to viewing client)
 */
export function getRemotePlayerTexture(cloakColor, pose = 'idle', heldItem = 't', animTick = 0, facing = 'front') {
  const flamePhase = (heldItem === 't' || heldItem === 'f') ? (animTick & 1) : 0;
  const dir = pose === 'dead' ? 'front' : (facing || 'front');
  const key = `${cloakColor}_${pose}_${heldItem}_${flamePhase}_${dir}`;
  if (_playerTextures.has(key)) return _playerTextures.get(key);

  const baseCol = new THREE.Color(cloakColor);
  const cloakHi = baseCol.clone().offsetHSL(0, 0, 0.12).getStyle();
  const cloakMid = baseCol.getStyle();
  const cloakDark = baseCol.clone().offsetHSL(0, 0, -0.16).getStyle();

  function drawHeldItemAt(ctx, ix, iy, mirrorX = false) {
    const s = mirrorX ? -1 : 1;
    if (heldItem === 't') {
      pxRect(ctx, ix, iy + 5, 3, 12, '#6e3d21');
      pxRect(ctx, ix - 1, iy + 4, 5, 2, '#3a3d48');
      pxRect(ctx, ix - 2 + (flamePhase ? s : 0), iy - 2, 6, 6, '#c42b24');
      pxRect(ctx, ix - 1, iy, 4, 4, '#f58426');
      pxRect(ctx, ix, iy + 1, 2, 2, '#fff078');
    } else if (heldItem === 'f') {
      pxRect(ctx, ix - 2, iy + 8, 6, 6, '#b8241d');
      pxRect(ctx, ix - 1 + (flamePhase ? s : 0), iy + 9, 4, 4, '#ff8c24');
      pxRect(ctx, ix, iy + 10, 2, 2, '#fff394');
    } else if (heldItem === 'p') {
      pxRect(ctx, ix, iy + 4, 3, 15, '#6e3d21');
      pxRect(ctx, ix - 4, iy + 1, 10, 3, '#7b8291');
      pxRect(ctx, ix - 5, iy + 3, 3, 2, '#5a606e');
      pxRect(ctx, ix + 4, iy + 3, 3, 2, '#5a606e');
    }
  }

  const c = makePixelCanvas(32, 48, (ctx) => {
    if (pose === 'dead') {
      // Fallen cloaked explorer lying horizontally on cave floor
      pxRect(ctx, 3, 35, 26, 9, '#121015');
      pxRect(ctx, 5, 36, 18, 7, cloakDark);
      pxRect(ctx, 6, 37, 15, 4, cloakMid);
      pxRect(ctx, 21, 36, 7, 7, '#a8927c');
      pxRect(ctx, 23, 38, 4, 2, '#1d1f28');
      return;
    }

    const step = pose === 'walk0' ? -1 : pose === 'walk1' ? 1 : 0;
    const bob = pose === 'idle' ? 0 : -1;

    // Ground shadow
    pxRect(ctx, 8, 44, 16, 3, 'rgba(6, 6, 10, 0.5)');

    if (dir === 'front' || dir === 'back') {
      // Boots & legs
      pxRect(ctx, 10, 35 + (step < 0 ? -1 : 0), 5, 10, '#16141a');
      pxRect(ctx, 11, 36 + (step < 0 ? -1 : 0), 3, 8, '#382a22');
      pxRect(ctx, 17, 35 + (step > 0 ? -1 : 0), 5, 10, '#16141a');
      pxRect(ctx, 18, 36 + (step > 0 ? -1 : 0), 3, 8, '#382a22');

      if (dir === 'back' && heldItem !== 'n') {
        // When facing away, draw held item extending subtly out on their right (viewer's right) behind shoulder
        drawHeldItemAt(ctx, 25, 11 + bob, false);
      }

      // Cloaked torso
      pxRect(ctx, 7, 16 + bob, 18, 21, '#121016');
      pxRect(ctx, 8, 17 + bob, 16, 19, cloakMid);
      pxRect(ctx, 8, 17 + bob, 4, 18, cloakHi);
      pxRect(ctx, 19, 17 + bob, 5, 18, cloakDark);

      if (dir === 'front') {
        // Front belt & brass buckle
        pxRect(ctx, 8, 28 + bob, 16, 3, '#3b2516');
        pxRect(ctx, 14, 28 + bob, 4, 3, '#c89c3b');
      } else {
        // Back cloak drape seam & plain rear belt strap (no buckle, clear back silhouette!)
        pxRect(ctx, 15, 18 + bob, 2, 18, cloakDark);
        pxRect(ctx, 8, 28 + bob, 16, 2, '#2d1c10');
        // Back shoulder cape trim
        pxRect(ctx, 9, 17 + bob, 14, 4, cloakDark);
        pxRect(ctx, 10, 17 + bob, 12, 2, cloakHi);
      }

      // Hood & head
      pxRect(ctx, 9, 4 + bob, 14, 14, '#121016');
      pxRect(ctx, 10, 5 + bob, 12, 12, cloakMid);
      pxRect(ctx, 10, 5 + bob, 4, 10, cloakHi);

      if (dir === 'front') {
        // Face & glowing visor eyes staring toward viewer
        pxRect(ctx, 12, 9 + bob, 8, 6, '#bda58c');
        pxRect(ctx, 13, 10 + bob, 6, 2, '#1d2029');
        pxRect(ctx, 14, 10 + bob, 1, 1, '#f4d9a6');
        pxRect(ctx, 17, 10 + bob, 1, 1, '#f4d9a6');
        // Right-hand held item in front (viewer's left side corresponds to entity's right hand!)
        if (heldItem !== 'n') {
          drawHeldItemAt(ctx, 4, 10 + bob, true);
        }
      } else {
        // Full back of hood (no face, pointed back fold & shadow crease!)
        pxRect(ctx, 15, 6 + bob, 2, 10, cloakDark);
        pxRect(ctx, 11, 14 + bob, 10, 3, cloakDark);
      }
    } else {
      // Side profiles: 'right' (looking toward viewer's right) or 'left' (looking toward viewer's left)
      const isLeft = dir === 'left';
      if (isLeft) {
        ctx.save();
        ctx.translate(32, 0);
        ctx.scale(-1, 1);
      }

      // Side-profile striding legs (front foot steps right, back foot trails left)
      const frontLegX = 15 + step * 3;
      const backLegX = 12 - step * 3;
      pxRect(ctx, backLegX, 35, 5, 10, '#16141a');
      pxRect(ctx, backLegX + 1, 36, 3, 8, '#2b2019');
      pxRect(ctx, frontLegX, 35, 5, 10, '#16141a');
      pxRect(ctx, frontLegX + 1, 36, 3, 8, '#423228');

      // Side-profile cloaked torso (trailing cloak slightly toward back/left)
      pxRect(ctx, 8, 16 + bob, 14, 21, '#121016');
      pxRect(ctx, 9, 17 + bob, 12, 19, cloakMid);
      pxRect(ctx, 9, 17 + bob, 4, 18, cloakDark);
      pxRect(ctx, 17, 17 + bob, 4, 18, cloakHi);
      // Side belt & buckle peeking on the front (right) edge
      pxRect(ctx, 9, 28 + bob, 12, 3, '#3b2516');
      pxRect(ctx, 19, 28 + bob, 2, 3, '#c89c3b');

      // Side-profile hood facing RIGHT (hood tail at back-left, face opening on right edge!)
      pxRect(ctx, 8, 4 + bob, 14, 14, '#121016');
      pxRect(ctx, 9, 5 + bob, 12, 12, cloakMid);
      pxRect(ctx, 9, 5 + bob, 4, 10, cloakDark);
      pxRect(ctx, 15, 5 + bob, 5, 4, cloakHi);
      // Profile face & single bright eye looking RIGHT
      pxRect(ctx, 16, 9 + bob, 5, 6, '#bda58c');
      pxRect(ctx, 18, 10 + bob, 3, 2, '#1d2029');
      pxRect(ctx, 19, 10 + bob, 1, 1, '#f4d9a6');

      // Extended arm & held item reaching forward toward the RIGHT!
      pxRect(ctx, 17, 20 + bob, 7, 4, '#121016');
      pxRect(ctx, 17, 21 + bob, 6, 2, cloakHi);
      if (heldItem !== 'n') {
        drawHeldItemAt(ctx, 24, 10 + bob, false);
      }

      if (isLeft) {
        ctx.restore();
      }
    }
  });

  const tex = canvasToSpriteTexture(c);
  _playerTextures.set(key, tex);
  return tex;
}

/**
 * Pixel-art 4-Directional Green Slime 2D sprite animation sets (32x32, crisp retro outline & jelly sheen):
 *  - Each direction ('front', 'right', 'back', 'left') has:
 *      - crawl:   4 frames (inching squish-and-glide)
 *      - prepare: 3 frames (coiling flat squash telegraph before leaping)
 *      - jump:    3 frames (ascent stretch, apex hover, descent brace)
 */
export function getGreenSlimeTextures() {
  if (_slimeFrames) return _slimeFrames;

  function drawSlimeFrame(rx, ry, cy, facing, opts = {}) {
    const {
      eyeSquint = false,
      brightCore = false,
      trailDrop = false,
      jitterX = 0,
      shadowScale = 1.0,
    } = opts;

    const c = makePixelCanvas(32, 32, (ctx) => {
      const isLeft = facing === 'left';
      if (isLeft) {
        ctx.save();
        ctx.translate(32, 0);
        ctx.scale(-1, 1);
      }

      const sideLean = (facing === 'right' || facing === 'left') ? 1.2 : 0;
      const cx = 16 + jitterX + sideLean;

      // Ground contact shadow (shrinks when airborne)
      if (shadowScale > 0.1) {
        const sw = Math.round(rx * 1.65 * shadowScale);
        pxRect(ctx, cx - sw * 0.5, 28, sw, 2, 'rgba(6, 12, 8, 0.52)');
      }

      // Draw organic jelly dome with 1px dark retro outline + 4-tone emerald shading
      for (let y = 1; y < 31; y++) {
        for (let x = 1; x < 31; x++) {
          const dx = (x - cx + 0.5) / rx;
          const dyRaw = y - cy + 0.5;
          const effRy = dyRaw > 0 ? ry * 0.62 : ry;
          const dy = dyRaw / effRy;
          const dist = Math.hypot(dx, dy);

          if (dist > 1.08) continue;

          if (dist > 0.92) {
            ctx.fillStyle = '#0c2411'; // Crisp dark emerald outline
          } else if (dyRaw > effRy * 0.25) {
            ctx.fillStyle = '#1b7a2c'; // Shaded dense jelly base
          } else if (facing === 'back' && dy < -0.15 && dist < 0.78) {
            ctx.fillStyle = brightCore ? '#9bff8f' : '#3fc750'; // Back dome sheen
          } else if (dx < -0.10 && dy < -0.18 && dist < 0.72) {
            ctx.fillStyle = brightCore ? '#d4ffba' : '#8cff84'; // Glossy specular dome highlight
          } else if (brightCore && dist < 0.55) {
            ctx.fillStyle = '#7bf56e'; // Charged glowing core while coiling to jump
          } else if (dy < -0.05) {
            ctx.fillStyle = '#4ad457'; // Bright upper emerald jelly
          } else {
            ctx.fillStyle = '#2db042'; // Rich mid green slime body
          }
          ctx.fillRect(x, y, 1, 1);
        }
      }

      // Specular gleam pixel dot on upper dome
      pxRect(ctx, cx - rx * 0.44, cy - ry * 0.55, 2, 2, '#dcffd1');

      const eyeY = Math.round(cy - ry * 0.14);
      const eyeH = eyeSquint ? 2 : 3;

      if (facing === 'front') {
        // Both eyes centered symmetrically facing straight at the player
        const eyeSep = Math.max(3, Math.round(rx * 0.34));
        pxRect(ctx, cx - eyeSep - 1, eyeY, 2, eyeH, '#09170c');
        pxRect(ctx, cx + eyeSep - 1, eyeY, 2, eyeH, '#09170c');
        pxRect(ctx, cx - eyeSep - 1, eyeY, 1, 1, '#e8ffe4');
        pxRect(ctx, cx + eyeSep - 1, eyeY, 1, 1, '#e8ffe4');
      } else if (facing === 'right' || facing === 'left') {
        // Side-profile eyes shifted decisively toward the facing direction (right before mirror!)
        const leadEyeX = Math.round(cx + rx * 0.44);
        const trailEyeX = Math.round(cx + rx * 0.08);
        pxRect(ctx, trailEyeX, eyeY, 2, eyeH, '#09170c');
        pxRect(ctx, trailEyeX + 1, eyeY, 1, 1, '#e8ffe4');
        pxRect(ctx, leadEyeX, eyeY, 2, eyeH, '#09170c');
        pxRect(ctx, leadEyeX + 1, eyeY, 1, 1, '#e8ffe4');
      } else {
        // 'back': NO eyes! Show translucent inner back ridge & glowing trapped ooze bubbles
        pxRect(ctx, cx - 3, cy - ry * 0.25, 2, 2, '#1f8a33');
        pxRect(ctx, cx + 2, cy - ry * 0.10, 2, 2, '#1f8a33');
        pxRect(ctx, cx - 1, cy - ry * 0.45, 2, 1, '#a6ff9e');
      }

      // Trailing ooze droplets (for side profiles, trail behind the slime on its rear edge!)
      if (trailDrop) {
        if (facing === 'right' || facing === 'left') {
          pxRect(ctx, cx - rx - 2, Math.min(28, cy + ry * 0.35), 2, 2, '#2db042');
          pxRect(ctx, cx - rx - 4, Math.min(29, cy + ry * 0.55), 2, 2, '#4ad457');
        } else {
          pxRect(ctx, cx - 4, Math.min(29, cy + ry * 0.75), 2, 2, '#2db042');
          pxRect(ctx, cx + 3, Math.min(30, cy + ry * 0.85), 2, 2, '#4ad457');
        }
      }

      if (isLeft) {
        ctx.restore();
      }
    });

    return canvasToSpriteTexture(c);
  }

  _slimeFrames = {};
  for (const dir of SPRITE_DIRECTIONS_4) {
    _slimeFrames[dir] = {
      crawl: [
        drawSlimeFrame(10.0, 9.2, 23.0, dir, { shadowScale: 1.0 }),
        drawSlimeFrame(11.6, 7.6, 24.0, dir, { shadowScale: 1.1, trailDrop: true }),
        drawSlimeFrame(8.8, 10.6, 22.0, dir, { shadowScale: 0.92 }),
        drawSlimeFrame(10.6, 8.6, 23.4, dir, { shadowScale: 1.02 }),
      ],
      prepare: [
        drawSlimeFrame(11.4, 7.6, 24.0, dir, { eyeSquint: true, shadowScale: 1.1 }),
        drawSlimeFrame(12.6, 6.2, 25.0, dir, { eyeSquint: true, brightCore: true, jitterX: -1, shadowScale: 1.18 }),
        drawSlimeFrame(13.4, 5.2, 25.8, dir, { eyeSquint: true, brightCore: true, jitterX: 1, shadowScale: 1.24 }),
      ],
      jump: [
        drawSlimeFrame(7.8, 12.6, 16.5, dir, { trailDrop: true, brightCore: true, shadowScale: 0.45 }),
        drawSlimeFrame(9.4, 9.8, 15.0, dir, { shadowScale: 0.35 }),
        drawSlimeFrame(11.2, 8.2, 19.0, dir, { eyeSquint: true, shadowScale: 0.65 }),
      ],
    };
  }

  return _slimeFrames;
}

/**
 * 4-frame animated 2D Slime Spawner sprite (ancient mossy stone ooze pool / summoning rune).
 */
export function getSlimeSpawnerTextures() {
  if (_spawnerFrames) return _spawnerFrames;
  _spawnerFrames = [0, 1, 2, 3].map((frame) => {
    const c = makePixelCanvas(36, 36, (ctx) => {
      // Dark stone pedestal ring base (isometric basin)
      pxRect(ctx, 4, 24, 28, 7, '#16181e');
      pxRect(ctx, 6, 23, 24, 7, '#454a54');
      pxRect(ctx, 8, 24, 20, 4, '#626875');
      // Carved stone rune prongs on left & right sides
      pxRect(ctx, 5, 16, 4, 10, '#2a2e36');
      pxRect(ctx, 6, 17, 2, 8, '#5a606e');
      pxRect(ctx, 27, 16, 4, 10, '#2a2e36');
      pxRect(ctx, 28, 17, 2, 8, '#5a606e');

      // Bubbling glowing green ooze pool inside the basin
      pxRect(ctx, 8, 21, 20, 5, '#19752a');
      pxRect(ctx, 10, 20, 16, 5, '#39c94e');
      pxRect(ctx, 12, 21, 12, 3, '#8cff84');

      // Animated rising green ooze bubbles & glow wisps
      const b1Y = 17 - ((frame * 3) % 10);
      const b2Y = 15 - (((frame + 2) * 3) % 10);
      const b3Y = 19 - (((frame + 1) * 2) % 8);

      pxRect(ctx, 12, b1Y, 4, 4, '#1b7a2c');
      pxRect(ctx, 13, b1Y + 1, 2, 2, '#9bff8f');

      pxRect(ctx, 20, b2Y, 3, 3, '#2db042');
      pxRect(ctx, 21, b2Y, 1, 1, '#dcffd1');

      pxRect(ctx, 16, b3Y, 4, 3, '#4ad457');
      pxRect(ctx, 17, b3Y, 2, 1, '#d4ffba');

      // Glowing green rune accents on the stone prongs
      const glow = frame % 2 === 0 ? '#8cff84' : '#39c94e';
      pxRect(ctx, 6, 19, 2, 2, glow);
      pxRect(ctx, 28, 19, 2, 2, glow);
    });
    return canvasToSpriteTexture(c);
  });
  return _spawnerFrames;
}

// ============================================================================
// 5. DYNAMIC 360° DOOM-STYLE LIGHTING FOR NON-EMISSIVE WORLD SPRITES
// ============================================================================

/**
 * Computes warm dynamic light tint at a 3D world position from all active point lights
 * so 2D sprites (Chests, Remote Players, Rock Chips) darken realistically in dark caves
 * and light up warmly whenever a player or thrown torch illuminates them!
 */
export function applyDynamicSpriteLighting(material, worldPos, lightSources) {
  // Base dim cavern ambient matching HemisphereLight in main.js
  let r = 0.12;
  let g = 0.13;
  let b = 0.16;

  for (let i = 0; i < lightSources.length; i++) {
    const L = lightSources[i];
    const dx = worldPos.x - L.x;
    const dy = worldPos.y - L.y;
    const dz = worldPos.z - L.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    const maxD = L.distance;
    if (distSq >= maxD * maxD) continue;

    const dist = Math.sqrt(distSq);
    const falloff = Math.max(0, 1 - dist / maxD);
    // Smooth inverse-ish warmth curve matching the slow-tapering 46m torch
    const atten = (L.intensity * 0.14) * Math.pow(falloff, L.decay || 1.25) / (1 + dist * 0.22);

    r += L.r * atten;
    g += L.g * atten;
    b += L.b * atten;
  }

  material.color.setRGB(
    Math.min(1.18, r),
    Math.min(1.12, g),
    Math.min(1.08, b)
  );
}
