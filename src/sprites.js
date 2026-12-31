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
  const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });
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

  // All 5 first-person item overlays built in one unified crisp 200x125 retro pixel-art style!
  const anims = {
    torch: buildTorchOverlayFrames(),
    fireball: buildFireballOverlayFrames(),
    pickaxe: buildPickaxeOverlayFrames(),
    heal: buildHealingTouchOverlayFrames(),
    grapple: buildGrappleHookOverlayFrames(),
  };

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

  let healPlaying = false;
  let healFrame = 0;
  let healTimer = 0;
  const HEAL_FRAME_TIME = 0.085; // 6 frames ≈ 0.51s single non-looping holy cast

  let grappleState = 'idle'; // 'idle' | 'firing' | 'latched' | 'recoil'
  let grappleFrame = 0;
  let grappleTimer = 0;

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

  function triggerHealCast() {
    healPlaying = true;
    healFrame = 1;
    healTimer = 0;
  }

  function setGrappleAnimState(nextState) {
    if (nextState === grappleState) return;
    grappleState = nextState;
    grappleTimer = 0;
    if (nextState === 'firing') grappleFrame = 1;
    else if (nextState === 'latched') grappleFrame = 3;
    else if (nextState === 'recoil') grappleFrame = 4;
    else grappleFrame = 0;
  }

  function resetAnimations() {
    pickPlaying = false;
    pickFrame = 0;
    pickTimer = 0;
    firePlaying = false;
    fireFrame = 0;
    fireTimer = 0;
    healPlaying = false;
    healFrame = 0;
    healTimer = 0;
    grappleState = 'idle';
    grappleFrame = 0;
    grappleTimer = 0;
  }

  function update(dt, {
    activeItem,
    isMining,
    grappleActive = false,
    grappleFiring = false,
    bobOffsetX = 0,
    bobOffsetY = 0,
    equipOffset = 0,
    visible = true,
    lightBrightness = 1.0,
  }) {
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);

    if (!visible || !activeItem || activeItem === 'none') {
      canvasEl.classList.add('hidden');
      return;
    }
    canvasEl.classList.remove('hidden');

    const drawX = Math.round(bobOffsetX);
    const drawY = Math.max(0, Math.round(bobOffsetY + equipOffset));

    // Special mode 1: Carrying a picked-up Furnace in front of the player (two-handed!)
    if (activeItem === 'carrying_furnace') {
      torchTimer += dt;
      canvasEl.style.filter = 'none';
      const fCanvases = getFurnaceCanvases();
      const fIdx = Math.floor(torchTimer * 7.5) % fCanvases.length;
      const src = fCanvases[fIdx];
      const fw = 84;
      const fh = 84;
      const fx = Math.round(100 - fw * 0.5 + drawX * 0.65);
      const fy = Math.round(44 + drawY * 0.75);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(src, fx, fy, fw, fh);

      // Left & right hands gripping the sides of the heavy stone furnace
      pxRect(ctx, fx - 6, fy + 44, 16, 18, '#1a1412');
      pxRect(ctx, fx - 4, fy + 46, 12, 14, '#7d4a28');
      pxRect(ctx, fx - 2, fy + 48, 8, 5, '#b8875c');
      pxRect(ctx, fx - 10, fy + 58, 18, 26, '#3d281c');

      pxRect(ctx, fx + fw - 10, fy + 44, 16, 18, '#1a1412');
      pxRect(ctx, fx + fw - 8, fy + 46, 12, 14, '#7d4a28');
      pxRect(ctx, fx + fw - 6, fy + 48, 8, 5, '#b8875c');
      pxRect(ctx, fx + fw - 8, fy + 58, 18, 26, '#3d281c');
      return;
    }

    const gif = anims[activeItem];
    if (!gif || gif.frames.length === 0) {
      // Generic hotbar item (Raw Iron, Raw Coal, Furnace item, gear, etc.):
      // Hold out the item's exact 2D pixel sprite in front of the player!
      const iconCanvas = getItemIconCanvas(activeItem);
      if (!iconCanvas) return;
      const b = Math.max(0.35, Math.min(1.08, lightBrightness));
      canvasEl.style.filter = activeItem === 'furnace' ? 'none' : `brightness(${b.toFixed(2)})`;
      ctx.imageSmoothingEnabled = false;

      // Forearm & gripping palm holding out the 2D item sprite on the right side
      const hx = 148 + drawX;
      const hy = 92 + drawY;
      pxRect(ctx, hx + 4, hy + 10, 22, 32, '#1a1412');
      pxRect(ctx, hx + 6, hy + 12, 18, 28, '#5a3a24');
      pxRect(ctx, hx - 4, hy - 2, 18, 16, '#1a1412');
      pxRect(ctx, hx - 2, hy, 14, 12, '#cf9d70');
      pxRect(ctx, hx - 1, hy + 1, 10, 4, '#e3b68a');

      // Crisp 2.5x upscaled 2D item sprite held upright in hand
      const iw = 60;
      const ih = 60;
      ctx.drawImage(iconCanvas, Math.round(hx - 28), Math.round(hy - 46), iw, ih);
      return;
    }

    let frameIdx = 0;

    if (activeItem === 'torch') {
      torchTimer += dt;
      const frameDur = gif.delays[0] || 0.1;
      frameIdx = Math.floor(torchTimer / frameDur) % gif.frames.length;
    } else if (activeItem === 'pickaxe') {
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
              pickFrame = 1;
            } else {
              pickPlaying = false;
              pickFrame = 0;
              break;
            }
          }
        }
      }
      frameIdx = Math.min(pickFrame, gif.frames.length - 1);
    } else if (activeItem === 'fireball') {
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
    } else if (activeItem === 'heal') {
      // Healing Touch holds frame 0 when idle, plays ONCE on cast!
      if (healPlaying) {
        healTimer += dt;
        while (healTimer >= HEAL_FRAME_TIME) {
          healTimer -= HEAL_FRAME_TIME;
          healFrame++;
          if (healFrame >= gif.frames.length) {
            healPlaying = false;
            healFrame = 0;
            break;
          }
        }
      }
      frameIdx = Math.min(healFrame, gif.frames.length - 1);
    } else if (activeItem === 'grapple') {
      if (grappleActive) {
        grappleState = 'latched';
        grappleFrame = 3;
      } else if (grappleFiring) {
        grappleState = 'firing';
        grappleTimer += dt;
        grappleFrame = grappleTimer < 0.06 ? 1 : 2;
      } else if (grappleState === 'latched' || grappleState === 'firing') {
        grappleState = 'recoil';
        grappleFrame = 4;
        grappleTimer = 0;
      } else if (grappleState === 'recoil') {
        grappleTimer += dt;
        if (grappleTimer >= 0.11) {
          grappleState = 'idle';
          grappleFrame = 0;
        }
      } else {
        grappleFrame = 0;
      }
      frameIdx = Math.min(grappleFrame, gif.frames.length - 1);
    }

    if (activeItem === 'pickaxe' || activeItem === 'grapple') {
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
    triggerHealCast,
    setGrappleAnimState,
    resetAnimations,
  };
}

/**
 * Procedural 200x125 4-frame Torch overlay in the unified crisp retro pixel-art style.
 * Sturdy wooden handle, riveted iron collar, gloved hand, and lively multi-tone flickering flame.
 */
function buildTorchOverlayFrames() {
  const frames = [];
  const delays = [0.10, 0.10, 0.10, 0.10];

  const drawPoly = (ctx, pts, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  };

  for (let f = 0; f < 4; f++) {
    const c = makePixelCanvas(200, 125, (ctx) => {
      const tx = 158;
      const ty = 56;

      // Wooden torch handle (extending below hand)
      drawPoly(ctx, [[tx - 5, ty], [tx + 6, ty], [tx + 4, ty + 54], [tx - 4, ty + 54]], '#2b160b');
      drawPoly(ctx, [[tx - 4, ty + 1], [tx + 4, ty + 1], [tx + 3, ty + 52], [tx - 3, ty + 52]], '#7a4424');
      pxRect(ctx, tx - 3, ty + 2, 2, 48, '#9e5d34');
      pxRect(ctx, tx + 2, ty + 2, 2, 48, '#572d16');

      // Riveted dark-iron torch sconce collar
      pxRect(ctx, tx - 8, ty - 6, 17, 10, '#1a1c24');
      pxRect(ctx, tx - 7, ty - 5, 15, 8, '#464b59');
      pxRect(ctx, tx - 6, ty - 5, 4, 8, '#6e768a');
      pxRect(ctx, tx - 5, ty - 2, 2, 2, '#9fa8bd');
      pxRect(ctx, tx + 4, ty - 2, 2, 2, '#9fa8bd');
      // Glowing ember coals inside sconce cup
      pxRect(ctx, tx - 6, ty - 8, 13, 3, '#b8291d');
      pxRect(ctx, tx - 4, ty - 9, 9, 2, '#f58426');

      // Animated 4-frame flickering multi-tone pixel flame
      const sway = f === 1 ? -3 : f === 3 ? 3 : 0;
      const tipY = f === 0 ? 11 : f === 2 ? 7 : 9;

      // Outer crimson tongues
      drawPoly(ctx, [
        [tx - 10, ty - 7],
        [tx - 13 + sway * 0.4, ty - 22],
        [tx - 5 + sway * 0.7, ty - 34],
        [tx + sway, tipY],
        [tx + 8 + sway * 0.6, ty - 32],
        [tx + 14 + sway * 0.3, ty - 19],
        [tx + 10, ty - 7],
      ], '#ba2620');

      // Side flame licks alternating per frame
      if (f % 2 === 0) {
        drawPoly(ctx, [[tx - 12, ty - 16], [tx - 18, ty - 28], [tx - 8, ty - 24]], '#cf3224');
        drawPoly(ctx, [[tx + 11, ty - 14], [tx + 17, ty - 25], [tx + 8, ty - 22]], '#cf3224');
      } else {
        drawPoly(ctx, [[tx - 10, ty - 22], [tx - 16, ty - 35], [tx - 5, ty - 28]], '#cf3224');
        drawPoly(ctx, [[tx + 10, ty - 20], [tx + 16, ty - 34], [tx + 6, ty - 27]], '#cf3224');
      }

      // Mid vibrant orange flame body
      drawPoly(ctx, [
        [tx - 7, ty - 8],
        [tx - 9 + sway * 0.4, ty - 20],
        [tx + sway * 0.8, tipY + 9],
        [tx + 9 + sway * 0.4, ty - 19],
        [tx + 7, ty - 8],
      ], '#f27c21');

      // Bright yellow-white hot core
      drawPoly(ctx, [
        [tx - 4, ty - 9],
        [tx - 5 + sway * 0.25, ty - 17],
        [tx + sway * 0.4, ty - 25],
        [tx + 5 + sway * 0.25, ty - 16],
        [tx + 4, ty - 9],
      ], '#ffe45c');
      pxRect(ctx, tx - 2, ty - 15, 5, 6, '#fff8c9');

      // Floating animated hot sparks above the flame
      const sp1X = tx - 6 + ((f * 5) % 13);
      const sp1Y = 6 + ((3 - f) * 3);
      const sp2X = tx + 8 - ((f * 4) % 14);
      const sp2Y = 3 + ((f * 3) % 9);
      pxRect(ctx, sp1X, sp1Y, 2, 2, '#ffcf56');
      pxRect(ctx, sp2X, sp2Y, 2, 2, '#ff9436');

      // Forearm & warm leather cuff + hand gripping the torch handle
      drawPoly(ctx, [[tx + 2, 92], [tx + 20, 92], [tx + 28, 125], [tx + 6, 125]], '#523420');
      drawPoly(ctx, [[tx + 1, 90], [tx + 19, 89], [tx + 21, 96], [tx + 3, 97]], '#7a4f30');
      drawPoly(ctx, [[tx - 8, 76], [tx + 12, 74], [tx + 17, 94], [tx - 4, 95]], '#d6a472');
      // Wrapped fingers gripping shaft
      pxRect(ctx, tx - 7, 77, 15, 3, '#ebb986');
      pxRect(ctx, tx - 7, 82, 14, 2, '#b37f50');
      pxRect(ctx, tx - 6, 86, 14, 2, '#b37f50');
      pxRect(ctx, tx - 5, 90, 12, 2, '#b37f50');
    });
    frames.push(c);
  }

  return { width: 200, height: 125, frames, delays };
}

/**
 * Procedural 200x125 6-frame Fireball Cast overlay in the same crisp style as Healing Touch.
 * Two Wizard hands in starry indigo-purple & gold sleeves conjuring & unleashing a blazing fireball!
 */
function buildFireballOverlayFrames() {
  const frames = [];
  const delays = [0.085, 0.085, 0.085, 0.085, 0.085, 0.085];

  const drawPoly = (ctx, pts, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  };

  const drawWizardHand = (ctx, side, spread, open) => {
    const cx = 100 + side * (22 + spread);
    const arm = (x, y) => [100 + side * (x + spread), y];

    // Indigo-purple Wizard robe sleeve + golden arcane trim cuff
    drawPoly(ctx, [arm(10, 125), arm(40, 125), arm(35, 102), arm(14, 104)], '#3b337a');
    drawPoly(ctx, [arm(14, 125), arm(24, 125), arm(22, 104), arm(14, 104)], '#5a50ad');
    drawPoly(ctx, [arm(14, 104), arm(35, 102), arm(33, 97), arm(15, 99)], '#e0b341');

    if (!open) {
      // Cupped conjuring hands (frames 0..3)
      drawPoly(ctx, [arm(11, 103), arm(29, 101), arm(27, 84), arm(10, 86), arm(5, 94)], '#d8a97c');
      drawPoly(ctx, [arm(11, 86), arm(24, 83), arm(18, 79), arm(8, 83)], '#bf8f63');
      pxRect(ctx, cx - 2, 87, 5, 2, '#edc49c');
    } else {
      // Splayed casting hands thrusting forward (frames 4..5)
      drawPoly(ctx, [arm(10, 104), arm(30, 104), arm(32, 86), arm(14, 88)], '#d8a97c');
      drawPoly(ctx, [arm(12, 88), arm(15, 70), arm(18, 71), arm(17, 88)], '#d8a97c');
      drawPoly(ctx, [arm(19, 87), arm(23, 68), arm(26, 70), arm(24, 87)], '#d8a97c');
      drawPoly(ctx, [arm(26, 88), arm(32, 74), arm(35, 76), arm(30, 89)], '#bf8f63');
      pxRect(ctx, cx, 100, 4, 2, '#ffcf8a');
    }
  };

  for (let f = 0; f < 6; f++) {
    const c = makePixelCanvas(200, 125, (ctx) => {
      const open = f >= 4;
      const spread = f === 0 ? 0 : f === 1 ? 1 : f === 2 ? 2 : f === 3 ? 4 : f === 4 ? 11 : 17;
      drawWizardHand(ctx, -1, spread, open);
      drawWizardHand(ctx, 1, spread, open);

      const gx = 100;
      const gy = f >= 4 ? 83 : 91;

      if (f === 0) {
        // Idle tiny crackling ember spark between cupped wizard hands
        pxRect(ctx, gx - 1, gy - 1, 2, 2, '#ff9d3b');
      } else if (f >= 1 && f <= 3) {
        // Swelling fiery orb conjuring between hands
        const r = f * 3.4;
        for (let y = Math.floor(gy - r - 3); y <= Math.ceil(gy + r + 3); y++) {
          for (let x = Math.floor(gx - r - 3); x <= Math.ceil(gx + r + 3); x++) {
            const dx = x - gx;
            const dy = y - gy;
            const d = Math.hypot(dx, dy);
            const wob = Math.sin(Math.atan2(dy, dx) * 5 + f * 1.7) * 1.4;
            if (d <= r + 1.6 + wob) {
              ctx.fillStyle = d <= r * 0.38 ? '#fff8c7' : d <= r * 0.72 ? '#ffbe38' : d <= r * 1.0 ? '#f0621a' : '#a81e18';
              ctx.fillRect(x, y, 1, 1);
            }
          }
        }
      } else if (f === 4) {
        // Explosive fireball release burst!
        for (let y = gy - 17; y <= gy + 17; y++) {
          for (let x = gx - 17; x <= gx + 17; x++) {
            const dx = x - gx;
            const dy = y - gy;
            const d = Math.hypot(dx, dy);
            const wob = Math.sin(Math.atan2(dy, dx) * 6) * 2.2;
            if (d <= 12.5 + wob) {
              ctx.fillStyle = d <= 4.2 ? '#fffad1' : d <= 7.8 ? '#ffcf45' : d <= 11 ? '#f2651b' : '#a61b17';
              ctx.fillRect(x, y, 1, 1);
            }
          }
        }
        // Flying hot ember sparks
        const sparks = [[82, 74], [116, 72], [86, 94], [114, 92], [100, 64]];
        for (const [sx, sy] of sparks) pxRect(ctx, sx, sy, 3, 3, '#ffaa36');
      } else {
        // Residual cooling cinders drifting from splayed hands
        const pts = [[88, 78], [112, 75], [96, 68], [105, 86], [93, 91], [102, 75]];
        for (const [sx, sy] of pts) pxRect(ctx, sx, sy, 2, 2, '#ff8f2e');
      }
    });
    frames.push(c);
  }

  return { width: 200, height: 125, frames, delays };
}

/**
 * Procedural 200x125 5-frame Minecraft-style Forward-Depth Pickaxe Swing overlay!
 * Projects 3D pickaxe geometry with real perspective foreshortening so the swing plunges
 * FORWARD into depth in front of the player (instead of slapping sideways to the left).
 *   0: Idle 3/4 forward pose  1: Lift wind-up  2: Forward plunge  3: Deep impact strike  4: Pull-back
 */
function buildPickaxeOverlayFrames() {
  const frames = [];
  const delays = [0.062, 0.062, 0.062, 0.062, 0.062];

  const drawPoly = (ctx, pts, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(Math.round(pts[0][0]), Math.round(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(Math.round(pts[i][0]), Math.round(pts[i][1]));
    }
    ctx.closePath();
    ctx.fill();
  };

  // True 3D-to-2D perspective helper (camera at origin looking down -Z; +X right, +Y up)
  function project3D(pt, rig) {
    let [x, y, z] = pt;
    // Rotate pitch forward around X (positive pitch tips the pickaxe head FORWARD away from camera!)
    const cp = Math.cos(rig.pitch), sp = Math.sin(rig.pitch);
    const y1 = y * cp - z * sp;
    const z1 = y * sp + z * cp;
    // Rotate yaw around Y (align blade pointing straight ahead into depth!)
    const cy = Math.cos(rig.yaw), sy = Math.sin(rig.yaw);
    const x2 = x * cy + z1 * sy;
    const z2 = -x * sy + z1 * cy;
    // Subtle roll around Z
    const cr = Math.cos(rig.roll), sr = Math.sin(rig.roll);
    const x3 = x2 * cr - y1 * sr + rig.tx;
    const y3 = x2 * sr + y1 * cr + rig.ty;
    const z3 = z2 + rig.tz; // depth in front of camera (> 0)

    const fov = 148;
    const invZ = fov / Math.max(0.35, z3);
    return [100 + x3 * invZ, 62 - y3 * invZ, z3];
  }

  // Draw a thick 3D projected quad strip between two 3D points with screen-space half-width
  function drawBeam3D(ctx, a3, b3, wA, wB, color, rig) {
    const a = project3D(a3, rig);
    const b = project3D(b3, rig);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const rA = (wA * 148) / Math.max(0.35, a[2]);
    const rB = (wB * 148) / Math.max(0.35, b[2]);
    drawPoly(ctx, [
      [a[0] + nx * rA, a[1] + ny * rA],
      [b[0] + nx * rB, b[1] + ny * rB],
      [b[0] - nx * rB, b[1] - ny * rB],
      [a[0] - nx * rA, a[1] - ny * rA],
    ], color);
  }

  // 5 Minecraft-like forward-depth swing keyframes (strictly framed inside 200x125 so zero clipping!):
  const rigs = [
    // 0: Idle (3/4 view at bottom-right, blade aligned forward into depth)
    { tx: 0.56, ty: -0.44, tz: 1.66, pitch:  0.18, yaw: -0.26, roll:  0.08 },
    // 1: Lift & pull slightly closer to wind up before chopping forward (fully inside frame!)
    { tx: 0.54, ty: -0.26, tz: 1.60, pitch: -0.18, yaw: -0.20, roll:  0.03 },
    // 2: Mid forward chop plunging toward crosshair depth!
    { tx: 0.44, ty: -0.34, tz: 1.82, pitch:  0.72, yaw: -0.14, roll:  0.20 },
    // 3: Deep forward impact thrust straight into the block ahead!
    { tx: 0.34, ty: -0.50, tz: 2.04, pitch:  1.18, yaw: -0.06, roll:  0.24 },
    // 4: Recoil pull-back returning smoothly to idle
    { tx: 0.48, ty: -0.52, tz: 1.76, pitch:  0.58, yaw: -0.20, roll:  0.16 },
  ];

  for (let f = 0; f < 5; f++) {
    const rig = rigs[f];
    const c = makePixelCanvas(200, 125, (ctx) => {
      // Pickaxe local 3D coordinates (grip at origin, shaft up +Y, forward mining spike along +Z away from camera!)
      const shaftBot = [0, -0.32, 0];
      const shaftTop = [0,  0.64, 0];
      const hubPos   = [0,  0.60, 0];

      // Back chisel spike (pointing slightly back-down toward -Z)
      const backMid  = [0,  0.54, -0.22];
      const backTip  = [0,  0.38, -0.38];

      // Front primary mining blade (curved arch plunging FORWARD along +Z into the rock!)
      const fwdMid1  = [0,  0.59,  0.24];
      const fwdMid2  = [0,  0.46,  0.46];
      const fwdTip   = [0,  0.26,  0.56];

      // 1. Sturdy oak handle (dark outline + warm oak + highlight)
      drawBeam3D(ctx, shaftBot, shaftTop, 0.068, 0.062, '#241209', rig);
      drawBeam3D(ctx, shaftBot, shaftTop, 0.050, 0.044, '#7a4626', rig);
      drawBeam3D(ctx, [0.015, -0.30, 0], [0.015, 0.62, 0], 0.022, 0.020, '#a3643a', rig);

      // 2. Back chisel spike (drawn behind hub)
      drawBeam3D(ctx, hubPos, backMid, 0.072, 0.056, '#161920', rig);
      drawBeam3D(ctx, backMid, backTip, 0.056, 0.014, '#161920', rig);
      drawBeam3D(ctx, hubPos, backMid, 0.052, 0.038, '#6c7585', rig);
      drawBeam3D(ctx, backMid, backTip, 0.038, 0.008, '#858fa1', rig);

      // 3. Forward curved forged-steel mining blade (plunges forward into depth!)
      drawBeam3D(ctx, hubPos, fwdMid1, 0.082, 0.070, '#161920', rig);
      drawBeam3D(ctx, fwdMid1, fwdMid2, 0.070, 0.052, '#161920', rig);
      drawBeam3D(ctx, fwdMid2, fwdTip, 0.052, 0.014, '#161920', rig);

      drawBeam3D(ctx, hubPos, fwdMid1, 0.060, 0.052, '#8b95a8', rig);
      drawBeam3D(ctx, fwdMid1, fwdMid2, 0.052, 0.036, '#9ca7ba', rig);
      drawBeam3D(ctx, fwdMid2, fwdTip, 0.036, 0.009, '#b8c3d9', rig);

      // Crisp metallic top bevel edge highlight
      drawBeam3D(ctx, [0, 0.64, 0.03], [0, 0.62, 0.25], 0.022, 0.018, '#dbe5f5', rig);
      drawBeam3D(ctx, [0, 0.62, 0.25], [0, 0.49, 0.47], 0.018, 0.012, '#eef4ff', rig);

      // 4. Iron hub collar + Dwarven brass band
      const hubP = project3D(hubPos, rig);
      const hr = Math.max(4, Math.round((0.092 * 148) / Math.max(0.35, hubP[2])));
      pxRect(ctx, hubP[0] - hr, hubP[1] - hr, hr * 2, hr * 2, '#181b22');
      pxRect(ctx, hubP[0] - hr + 1, hubP[1] - hr + 1, hr * 2 - 2, hr * 2 - 2, '#5a6270');
      pxRect(ctx, hubP[0] - hr + 2, hubP[1] - 2, hr * 2 - 4, 4, '#d9a432');

      // Impact glint right at the forward-plunging blade tip on strike frames (2 & 3)!
      if (f === 3) {
        const tipP = project3D(fwdTip, rig);
        pxRect(ctx, tipP[0] - 6, tipP[1] - 1, 13, 2, '#fff7cc');
        pxRect(ctx, tipP[0] - 1, tipP[1] - 6, 2, 13, '#fff7cc');
        pxRect(ctx, tipP[0] - 3, tipP[1] - 3, 6, 6, '#ffe073');
      }

      // 5. Forearm & rugged brown-and-brass Dwarven Blastminer cuff + fist gripping the handle
      const handP = project3D([0, -0.02, 0], rig);
      const hx = Math.round(handP[0]);
      const hy = Math.round(handP[1]);
      const hs = Math.max(0.76, Math.min(1.12, 1.52 / rig.tz));

      drawPoly(ctx, [
        [hx - 2 * hs, hy + 10 * hs],
        [hx + 16 * hs, hy + 8 * hs],
        [hx + 34, 126],
        [hx + 8, 126],
      ], '#5e361c');
      drawPoly(ctx, [
        [hx - 1 * hs, hy + 9 * hs],
        [hx + 16 * hs, hy + 7 * hs],
        [hx + 18 * hs, hy + 13 * hs],
        [hx + 1 * hs, hy + 15 * hs],
      ], '#d9a432');
      drawPoly(ctx, [
        [hx - 10 * hs, hy - 5 * hs],
        [hx + 10 * hs, hy - 6 * hs],
        [hx + 13 * hs, hy + 11 * hs],
        [hx - 7 * hs, hy + 12 * hs],
      ], '#d6a472');
      pxRect(ctx, hx - 8 * hs, hy - 3 * hs, 14 * hs, 3 * hs, '#e8bc8e');
      pxRect(ctx, hx - 7 * hs, hy + 2 * hs, 12 * hs, 2 * hs, '#b38052');
    });
    frames.push(c);
  }

  return { width: 200, height: 125, frames, delays };
}

/**
 * Procedural 200x125 6-frame Healing Touch overlay matching fireballexample.gif composition.
 * Two silver-and-gold paladin gauntleted hands at bottom-center conjuring radiant golden light.
 */
function buildHealingTouchOverlayFrames() {
  const frames = [];
  const delays = [0.09, 0.09, 0.09, 0.09, 0.09, 0.09];

  const drawPoly = (ctx, pts, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  };

  const drawGauntletHand = (ctx, side, spread, open) => {
    // side: -1 (left), +1 (right)
    const cx = 100 + side * (22 + spread);
    const baseY = 125;
    const arm = (x, y) => [100 + side * (x + spread), y];

    // Silver-white armor sleeve + golden trim cuff
    drawPoly(ctx, [arm(10, 125), arm(38, 125), arm(34, 102), arm(14, 104)], '#c5ccd6');
    drawPoly(ctx, [arm(14, 104), arm(34, 102), arm(32, 97), arm(15, 99)], '#e0b341');

    if (!open) {
      // Cupped paladin hand (frames 0..3)
      drawPoly(ctx, [arm(11, 103), arm(29, 101), arm(27, 84), arm(10, 86), arm(5, 94)], '#d8b088');
      drawPoly(ctx, [arm(11, 86), arm(24, 83), arm(18, 79), arm(8, 83)], '#c2976e');
      // Knuckle highlights
      pxRect(ctx, cx - 2, 87, 5, 2, '#ebd0ae');
    } else {
      // Open splayed casting hand (frames 4..5)
      drawPoly(ctx, [arm(10, 104), arm(30, 104), arm(32, 86), arm(14, 88)], '#d8b088');
      // Splayed fingers reaching upward
      drawPoly(ctx, [arm(12, 88), arm(15, 70), arm(18, 71), arm(17, 88)], '#d8b088');
      drawPoly(ctx, [arm(19, 87), arm(23, 68), arm(26, 70), arm(24, 87)], '#d8b088');
      drawPoly(ctx, [arm(26, 88), arm(32, 74), arm(35, 76), arm(30, 89)], '#c2976e');
      pxRect(ctx, cx, baseY - 24, 4, 2, '#fff0c4');
    }
  };

  for (let f = 0; f < 6; f++) {
    const c = makePixelCanvas(200, 125, (ctx) => {
      const open = f >= 4;
      const spread = f === 0 ? 0 : f === 1 ? 1 : f === 2 ? 2 : f === 3 ? 3 : f === 4 ? 10 : 16;
      drawGauntletHand(ctx, -1, spread, open);
      drawGauntletHand(ctx, 1, spread, open);

      // Radiant emerald GREEN healing orb & cross rays between hands
      const gx = 100;
      const gy = f >= 4 ? 84 : 91;
      if (f === 0) {
        // Subtle idle emerald healing mote
        pxRect(ctx, gx - 1, gy - 1, 2, 2, '#6bff95');
      } else if (f >= 1 && f <= 3) {
        const r = f * 3.2;
        for (let y = Math.floor(gy - r - 2); y <= Math.ceil(gy + r + 2); y++) {
          for (let x = Math.floor(gx - r - 2); x <= Math.ceil(gx + r + 2); x++) {
            const d = Math.hypot(x - gx, y - gy);
            if (d <= r + 1.5) {
              ctx.fillStyle = d <= r * 0.45 ? '#eaffef' : d <= r * 0.85 ? '#6bff95' : '#22c55e';
              ctx.fillRect(x, y, 1, 1);
            }
          }
        }
        // 4-point green healing cross flare
        const ray = Math.round(r * 1.9);
        pxRect(ctx, gx - ray, gy - 1, ray * 2, 2, '#a3ffb9');
        pxRect(ctx, gx - 1, gy - ray, 2, ray * 2, '#a3ffb9');
      } else if (f === 4) {
        // Brilliant outward emerald green healing pulse!
        for (let y = gy - 16; y <= gy + 16; y++) {
          for (let x = gx - 16; x <= gx + 16; x++) {
            const d = Math.hypot(x - gx, y - gy);
            if (d <= 12) {
              ctx.fillStyle = d <= 4 ? '#f2fff5' : d <= 8 ? '#7dff9e' : '#22c55e';
              ctx.fillRect(x, y, 1, 1);
            }
          }
        }
        pxRect(ctx, gx - 24, gy - 1, 48, 2, '#c4ffd2');
        pxRect(ctx, gx - 1, gy - 22, 2, 44, '#c4ffd2');
        pxRect(ctx, gx - 14, gy - 12, 3, 3, '#7dff9e');
        pxRect(ctx, gx + 12, gy - 10, 3, 3, '#7dff9e');
        pxRect(ctx, gx - 11, gy + 11, 2, 2, '#34d369');
        pxRect(ctx, gx + 10, gy + 12, 2, 2, '#34d369');
      } else {
        // Lingering soft green healing sparkles
        const pts = [[88, 78], [112, 76], [96, 68], [106, 86], [92, 92], [102, 74]];
        for (const [sx, sy] of pts) {
          pxRect(ctx, sx, sy, 2, 2, '#7dff9e');
        }
      }
    });
    frames.push(c);
  }

  return { width: 200, height: 125, frames, delays };
}

/**
 * Procedural 200x125 5-frame Grappling Hook overlay (NO 2D rope drawn in sprite—world 3D rope handles it!).
 * Right hand in forest-green & leather hunter cuff gripping a 3-prong iron grappling claw.
 *   0: Idle held claw   1: Wind-up   2: Fire release   3: Latched clenched grip   4: Recoil
 */
function buildGrappleHookOverlayFrames() {
  const frames = [];
  const delays = [0.08, 0.08, 0.08, 0.08, 0.08];

  const drawPoly = (ctx, pts, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  };

  for (let f = 0; f < 5; f++) {
    const c = makePixelCanvas(200, 125, (ctx) => {
      const hx = f === 0 ? 156 : f === 1 ? 166 : f === 2 ? 148 : f === 3 ? 146 : 162;
      const hy = f === 0 ? 86 : f === 1 ? 92 : f === 2 ? 80 : f === 3 ? 88 : 94;

      // Draw iron 3-prong grappling hook claw ONLY when held (idle, wind-up, or recoil).
      // While firing/latched (frames 2 & 3), the real 2D world hook & 3D world rope render cleanly!
      if (f === 0 || f === 1 || f === 4) {
        const ox = hx - 4;
        const oy = hy - 22;
        drawPoly(ctx, [[ox - 2, oy + 26], [ox + 4, oy + 26], [ox + 2, oy - 4], [ox - 4, oy - 4]], '#6a7280');
        pxRect(ctx, ox - 4, oy + 2, 8, 4, '#d9a432');
        drawPoly(ctx, [[ox - 3, oy - 2], [ox - 20, oy - 8], [ox - 26, oy + 4], [ox - 19, oy + 2], [ox - 14, oy - 2], [ox - 3, oy + 3]], '#8c96a8');
        drawPoly(ctx, [[ox - 20, oy - 8], [ox - 26, oy + 4], [ox - 22, oy + 3]], '#cfd8e6');
        drawPoly(ctx, [[ox + 3, oy - 2], [ox + 18, oy - 10], [ox + 24, oy + 2], [ox + 18, oy + 1], [ox + 13, oy - 4], [ox + 3, oy + 3]], '#768091');
        drawPoly(ctx, [[ox - 3, oy - 4], [ox - 1, oy - 20], [ox + 3, oy - 4]], '#a8b2c4');
        // Coiled spare rope loops hanging beside wrist when un-fired
        pxRect(ctx, hx + 6, hy + 4, 8, 3, '#8c6238');
        pxRect(ctx, hx + 7, hy + 8, 8, 3, '#734d28');
      } else if (f === 2) {
        // Subtle brass launch spark burst at fist when releasing claw
        pxRect(ctx, hx - 12, hy - 12, 4, 4, '#ffe885');
        pxRect(ctx, hx - 6, hy - 16, 3, 3, '#f5b842');
      }

      // Forearm & forest-green/gold Royal Hunter cuff extending off bottom-right
      drawPoly(ctx, [[hx - 2, hy + 12], [hx + 16, hy + 10], [hx + 26, 125], [hx + 4, 125]], '#2d5c3b');
      drawPoly(ctx, [[hx - 1, hy + 11], [hx + 16, hy + 9], [hx + 17, hy + 15], [hx, hy + 17]], '#c99c38');
      // Gripping hand / fist (bracing tightly when latched in frame 3)
      drawPoly(ctx, [[hx - 10, hy - 4], [hx + 10, hy - 6], [hx + 14, hy + 12], [hx - 6, hy + 14]], '#d6a472');
      pxRect(ctx, hx - 8, hy - 2, 14, 3, '#e8bc8e');
      pxRect(ctx, hx - 7, hy + 3, 12, 2, '#b38052');
      if (f === 3) {
        pxRect(ctx, hx - 6, hy + 7, 11, 2, '#9e6b40');
      }
    });
    frames.push(c);
  }

  return { width: 200, height: 125, frames, delays };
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
let _furnaceCanvases = null;
let _furnaceTextures = null;
let _grappleHookTexture = null;
let _healSparkTexture = null;
let _explosionFrames = null;
let _slimeFrames = null;
let _slimeCorpseTexture = null;
let _spawnerFrames = null;
let _chipTextures = new Map();
let _playerTextures = new Map();
let _itemIconCanvases = new Map();
let _itemIconDataUrls = new Map();
let _itemSpriteTextures = new Map();
const _outlineRingCache = new WeakMap();

/**
 * Generates and caches a crisp 1px pure-white outline-ring CanvasTexture for ANY 2D pixel sprite!
 * Used identically for RMB-targeted living entities (players, slimes) AND in-range interactables
 * (torches, chests, furnaces). Zero per-frame cost once cached per animation frame!
 */
export function getOutlineRingTexture(baseTexture) {
  if (!baseTexture || !baseTexture.image) return null;
  const cached = _outlineRingCache.get(baseTexture);
  if (cached) return cached;

  const src = baseTexture.image;
  const w = src.width || 0;
  const h = src.height || 0;
  if (w === 0 || h === 0) return null;

  const srcCtx = src.getContext('2d', { willReadFrequently: true });
  const srcData = srcCtx.getImageData(0, 0, w, h).data;

  const ow = w + 2;
  const oh = h + 2;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = ow;
  outCanvas.height = oh;
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(ow, oh);
  const od = outImg.data;

  const isOpaque = (sx, sy) => {
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
    return srcData[(sy * w + sx) * 4 + 3] >= 48;
  };

  for (let oy = 0; oy < oh; oy++) {
    const sy = oy - 1;
    for (let ox = 0; ox < ow; ox++) {
      const sx = ox - 1;
      if (isOpaque(sx, sy)) continue;
      // 8-neighbor check gives a clean, unmistakable retro white border around the sprite
      if (
        isOpaque(sx - 1, sy) || isOpaque(sx + 1, sy) ||
        isOpaque(sx, sy - 1) || isOpaque(sx, sy + 1) ||
        isOpaque(sx - 1, sy - 1) || isOpaque(sx + 1, sy - 1) ||
        isOpaque(sx - 1, sy + 1) || isOpaque(sx + 1, sy + 1)
      ) {
        const idx = (oy * ow + ox) * 4;
        od[idx] = 255;
        od[idx + 1] = 255;
        od[idx + 2] = 255;
        od[idx + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  const tex = canvasToSpriteTexture(outCanvas);
  tex.userData = { scaleX: ow / w, scaleY: oh / h };
  _outlineRingCache.set(baseTexture, tex);
  return tex;
}

/**
 * Attaches a crisp unlit pure-white outline overlay sprite to any 2D THREE.Sprite.
 * Call sync(visible) each frame to automatically track animation frames, scale, center, & rotation.
 */
export function attachSpriteOutline(parentGroup, targetSprite) {
  const mat = new THREE.SpriteMaterial({
    map: getOutlineRingTexture(targetSprite.material.map),
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.1,
    fog: false,
    depthWrite: false,
  });
  const outlineSprite = new THREE.Sprite(mat);
  outlineSprite.visible = false;
  outlineSprite.renderOrder = 3;
  parentGroup.add(outlineSprite);

  function sync(active) {
    outlineSprite.visible = Boolean(active) && targetSprite.visible;
    if (!outlineSprite.visible) return;
    const ringTex = getOutlineRingTexture(targetSprite.material.map);
    if (ringTex && mat.map !== ringTex) {
      mat.map = ringTex;
      mat.needsUpdate = true;
    }
    const sx = ringTex?.userData?.scaleX || 1.06;
    const sy = ringTex?.userData?.scaleY || 1.06;
    outlineSprite.position.copy(targetSprite.position);
    outlineSprite.center.copy(targetSprite.center);
    outlineSprite.scale.set(targetSprite.scale.x * sx, targetSprite.scale.y * sy, 1);
    mat.rotation = targetSprite.material.rotation || 0;
  }

  function dispose() {
    parentGroup.remove(outlineSprite);
    mat.dispose();
  }

  return { sprite: outlineSprite, sync, dispose };
}

/**
 * Shared 24x24 pixel-art Item Sprites used IDENTICALLY both inside Inventory/Chest UI
 * and as 2D world billboard sprites when dropped or mined!
 */
function buildItemIconCanvas(templateId) {
  return makePixelCanvas(24, 24, (ctx) => {
    if (templateId === 'raw_iron') {
      // Rough jagged chunk of dirty raw iron ore (metallic grey veins + earthy dirt clumps + dull steel glints)
      const drawPoly = (pts, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fill();
      };
      // Crisp dark rugged outer silhouette
      drawPoly([[4, 15], [5, 8], [10, 4], [17, 5], [21, 10], [20, 17], [15, 21], [7, 20]], '#161414');
      // Base rough ironstone body
      drawPoly([[5, 15], [6, 9], [11, 5], [16, 6], [20, 11], [19, 16], [14, 20], [8, 19]], '#5e626b');
      // Darker shadowed iron facet on bottom-right
      drawPoly([[12, 12], [20, 11], [19, 16], [14, 20], [9, 19]], '#3e414a');
      // Rough earthy brown dirt clods crusted onto the raw ore chunk!
      pxRect(ctx, 6, 14, 5, 4, '#5e4028');
      pxRect(ctx, 7, 15, 3, 2, '#7a5436');
      pxRect(ctx, 14, 7, 4, 4, '#543822');
      pxRect(ctx, 15, 8, 2, 2, '#734f32');
      pxRect(ctx, 13, 16, 4, 3, '#4a311e');
      pxRect(ctx, 10, 11, 3, 2, '#5c3f28');
      // Exposed dull-silver metallic iron ridges & specular glints
      drawPoly([[7, 10], [11, 6], [14, 8], [12, 12], [8, 12]], '#949ca8');
      pxRect(ctx, 9, 7, 3, 2, '#cfd6e0');
      pxRect(ctx, 8, 9, 2, 2, '#b6bfcc');
      pxRect(ctx, 15, 12, 3, 2, '#8b94a3');
      pxRect(ctx, 16, 12, 1, 1, '#dce3ed');
      pxRect(ctx, 10, 16, 2, 2, '#9aa3b2');
      // Crevice crack lines
      pxRect(ctx, 12, 9, 1, 4, '#25272e');
      pxRect(ctx, 13, 13, 2, 1, '#25272e');
      return;
    }

    if (templateId === 'raw_coal') {
      // Jagged matte chunk of dark raw coal (pure desaturated greyscale charcoal facets)
      const drawPoly = (pts, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fill();
      };
      drawPoly([[4, 14], [6, 7], [12, 4], [19, 6], [21, 13], [18, 19], [11, 21], [5, 18]], '#080808');
      drawPoly([[5, 14], [7, 8], [12, 5], [18, 7], [20, 13], [17, 18], [11, 20], [6, 17]], '#262626');
      drawPoly([[11, 12], [20, 13], [17, 18], [11, 20], [6, 17]], '#141414');
      // Sharp faceted anthracite coal planes
      drawPoly([[7, 9], [12, 6], [16, 8], [12, 12], [8, 12]], '#3d3d3d');
      pxRect(ctx, 9, 7, 3, 2, '#5a5a5a');
      pxRect(ctx, 10, 7, 1, 1, '#787878');
      pxRect(ctx, 15, 11, 3, 2, '#343434');
      pxRect(ctx, 7, 14, 4, 3, '#1d1d1d');
      pxRect(ctx, 13, 15, 3, 2, '#2e2e2e');
      pxRect(ctx, 12, 9, 1, 4, '#0c0c0c');
      return;
    }

    if (templateId === 'furnace') {
      // Mini 24x24 isometric Terraria/Minecraft-inspired stone Furnace icon with glowing firebox
      const fSrc = getFurnaceCanvases()[0];
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(fSrc, 0, 0, fSrc.width, fSrc.height, 0, 0, 24, 24);
      return;
    }

    if (templateId === 'torch') {
      // Crisp 24x24 pixel Torch icon (wooden shaft + iron collar + warm flame)
      pxRect(ctx, 9, 12, 6, 10, '#241209');
      pxRect(ctx, 10, 13, 4, 8, '#7a4427');
      pxRect(ctx, 10, 13, 1, 8, '#9e5d38');
      pxRect(ctx, 8, 10, 8, 3, '#1d2028');
      pxRect(ctx, 9, 11, 6, 1, '#687082');
      pxRect(ctx, 8, 5, 8, 6, '#bd2924');
      pxRect(ctx, 10, 2, 4, 4, '#bd2924');
      pxRect(ctx, 9, 6, 6, 4, '#f07e22');
      pxRect(ctx, 10, 7, 4, 3, '#ffe44d');
      pxRect(ctx, 11, 8, 2, 2, '#fff9cc');
      return;
    }

    if (templateId === 'pickaxe') {
      // Crisp 24x24 diagonal Mining Pickaxe icon
      for (let i = 0; i < 13; i++) {
        pxRect(ctx, 4 + i, 19 - i, 3, 3, '#26140a');
        pxRect(ctx, 5 + i, 19 - i, 2, 2, '#7d4a28');
      }
      // Curved forged steel pick head
      pxRect(ctx, 8, 3, 10, 3, '#161922');
      pxRect(ctx, 15, 5, 5, 9, '#161922');
      pxRect(ctx, 9, 4, 8, 2, '#8b95a8');
      pxRect(ctx, 10, 4, 5, 1, '#cfd8e8');
      pxRect(ctx, 16, 6, 3, 7, '#758094');
      pxRect(ctx, 17, 7, 1, 5, '#b8c3d9');
      pxRect(ctx, 14, 5, 4, 4, '#4b5261');
      return;
    }

    if (templateId === 'fireball') {
      // Crisp 24x24 blazing Fireball Spell icon
      for (let y = 3; y < 21; y++) {
        for (let x = 3; x < 21; x++) {
          const d = Math.hypot(x - 11.5, y - 11.5);
          if (d < 8.5) {
            ctx.fillStyle = d < 3.0 ? '#fff6c4' : d < 5.2 ? '#ffcb3d' : d < 7.0 ? '#eb6b1c' : '#a81e1b';
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
      pxRect(ctx, 4, 4, 2, 2, '#ff9436');
      pxRect(ctx, 18, 5, 2, 2, '#ffcb3d');
      pxRect(ctx, 17, 18, 2, 2, '#eb6b1c');
      return;
    }

    if (templateId === 'heal') {
      // Crisp 24x24 radiant golden Healing Touch cross & halo
      pxRect(ctx, 9, 3, 6, 18, '#6e4d12');
      pxRect(ctx, 3, 9, 18, 6, '#6e4d12');
      pxRect(ctx, 10, 4, 4, 16, '#f0be3e');
      pxRect(ctx, 4, 10, 16, 4, '#f0be3e');
      pxRect(ctx, 11, 5, 2, 14, '#fff7cc');
      pxRect(ctx, 5, 11, 14, 2, '#fff7cc');
      pxRect(ctx, 5, 5, 2, 2, '#ffe885');
      pxRect(ctx, 17, 5, 2, 2, '#ffe885');
      pxRect(ctx, 5, 17, 2, 2, '#ffe885');
      pxRect(ctx, 17, 17, 2, 2, '#ffe885');
      return;
    }

    if (templateId === 'grapple') {
      // Crisp 24x24 steel 3-prong Grappling Hook icon
      pxRect(ctx, 10, 3, 4, 16, '#14171f');
      pxRect(ctx, 4, 6, 16, 4, '#14171f');
      pxRect(ctx, 3, 8, 4, 6, '#14171f');
      pxRect(ctx, 17, 8, 4, 6, '#14171f');
      pxRect(ctx, 11, 4, 2, 14, '#9aa5ba');
      pxRect(ctx, 5, 7, 14, 2, '#bcc7db');
      pxRect(ctx, 4, 9, 2, 4, '#dce4f2');
      pxRect(ctx, 18, 9, 2, 4, '#7d889c');
      pxRect(ctx, 9, 16, 6, 5, '#d9a432');
      pxRect(ctx, 11, 18, 2, 2, '#fff2a8');
      return;
    }

    // Fallback clean pixel-art icons for equipment templates
    const colors = {
      iron_helm:    ['#222630', '#7c8699', '#bcc6d9'],
      leather_vest: ['#26160c', '#7a4926', '#a86b3d'],
      miner_gloves: ['#24150c', '#6e4526', '#9e683b'],
      rope_belt:    ['#24150c', '#694020', '#d9a432'],
      cavern_boots: ['#1c130d', '#573a25', '#855a3b'],
      ember_ring:   ['#2b1208', '#d96e26', '#ffe078'],
      vital_amulet: ['#2b1e08', '#d9a432', '#fff099'],
      glow_trinket: ['#0d2415', '#3bc462', '#a8ffbf'],
    };
    const [dark, mid, hi] = colors[templateId] || ['#1c1c24', '#858b99', '#cfd6e6'];
    pxRect(ctx, 4, 4, 16, 16, dark);
    pxRect(ctx, 6, 6, 12, 12, mid);
    pxRect(ctx, 6, 6, 5, 5, hi);
  });
}

export function getItemIconCanvas(templateId) {
  let c = _itemIconCanvases.get(templateId);
  if (!c) {
    c = buildItemIconCanvas(templateId);
    _itemIconCanvases.set(templateId, c);
  }
  return c;
}

export function getItemIconDataUrl(templateId) {
  if (_itemIconDataUrls.has(templateId)) return _itemIconDataUrls.get(templateId);
  const c = getItemIconCanvas(templateId);
  const url = c.toDataURL();
  _itemIconDataUrls.set(templateId, url);
  return url;
}

export function getItemSpriteTexture(templateId) {
  if (_itemSpriteTextures.has(templateId)) return _itemSpriteTextures.get(templateId);
  const c = getItemIconCanvas(templateId);
  const tex = canvasToSpriteTexture(c);
  _itemSpriteTextures.set(templateId, tex);
  return tex;
}

/**
 * 2D Pixel-art fired Grappling Hook claw sprite (20x20) for world billboard rendering.
 */
export function getGrappleHookTexture() {
  if (_grappleHookTexture) return _grappleHookTexture;
  const c = makePixelCanvas(20, 20, (ctx) => {
    // Dark steel outline
    pxRect(ctx, 8, 2, 4, 15, '#14171f');
    pxRect(ctx, 3, 5, 14, 4, '#14171f');
    pxRect(ctx, 2, 7, 4, 5, '#14171f');
    pxRect(ctx, 14, 7, 4, 5, '#14171f');
    // Steel center shaft & prongs
    pxRect(ctx, 9, 3, 2, 13, '#98a3b8');
    pxRect(ctx, 4, 6, 12, 2, '#b8c3d9');
    pxRect(ctx, 3, 8, 2, 3, '#cfd8e8');
    pxRect(ctx, 15, 8, 2, 3, '#808b9e');
    // Brass eye ring at tail where rope attaches
    pxRect(ctx, 8, 14, 4, 4, '#d9a432');
    pxRect(ctx, 9, 15, 2, 2, '#fff0a8');
  });
  _grappleHookTexture = canvasToSpriteTexture(c);
  return _grappleHookTexture;
}

/**
 * 2D Pixel-art emerald GREEN healing cross/sparkle sprite (12x12) for Paladin Healing Touch particles.
 */
export function getHealSparkTexture() {
  if (_healSparkTexture) return _healSparkTexture;
  const c = makePixelCanvas(12, 12, (ctx) => {
    pxRect(ctx, 5, 1, 2, 10, '#22c55e');
    pxRect(ctx, 1, 5, 10, 2, '#22c55e');
    pxRect(ctx, 4, 4, 4, 4, '#6bff95');
    pxRect(ctx, 5, 5, 2, 2, '#e6ffec');
  });
  _healSparkTexture = canvasToSpriteTexture(c);
  return _healSparkTexture;
}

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
 * 2-frame animated pixel-art ISOMETRIC STONE FURNACE canvases (44x44).
 * Styled to match the isometric chest perspective while drawing inspiration from
 * Terraria (stacked cobblestone forge + arched glowing firebox + stone chimney flue)
 * and Minecraft (heavy cut-stone furnace masonry + dark iron grate + blazing embers).
 */
export function getFurnaceCanvases() {
  if (_furnaceCanvases) return _furnaceCanvases;
  _furnaceCanvases = [0, 1].map((frame) =>
    makePixelCanvas(44, 44, (ctx) => {
      const fillPoly = (pts, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fill();
      };

      // Ground contact shadow beneath isometric furnace base
      fillPoly([[3, 33], [22, 42], [41, 32], [22, 24]], 'rgba(6, 5, 8, 0.58)');

      // 1. Thick crisp dark retro silhouette outline (main isometric masonry body)
      fillPoly(
        [[4, 15], [22, 6], [40, 15], [40, 32], [22, 41], [4, 32]],
        '#141318'
      );

      // 2. Left-Front Masonry Face (lit warm-grey stone)
      fillPoly([[5, 16], [22, 24], [22, 39], [5, 31]], '#6f747f');
      // Subtle cobblestone mortar courses on left-front face
      for (let t = 0; t <= 16; t++) {
        const yOff = Math.floor(t * 0.47);
        pxRect(ctx, 5 + t, 20 + yOff, 1, 1, '#444852');
        pxRect(ctx, 5 + t, 26 + yOff, 1, 1, '#444852');
        pxRect(ctx, 5 + t, 31 + yOff, 1, 1, '#3b3e47');
      }
      // Brick vertical joints & stone tone variation
      pxRect(ctx, 9, 18, 1, 4, '#444852');
      pxRect(ctx, 16, 21, 1, 5, '#444852');
      pxRect(ctx, 11, 23, 5, 3, '#7f8591');
      pxRect(ctx, 6, 27, 4, 3, '#5d626e');

      // 3. Right-Front Side Masonry Face (deeper shaded grey stone)
      fillPoly([[22, 24], [39, 16], [39, 31], [22, 39]], '#4e525c');
      for (let t = 0; t <= 16; t++) {
        const yOff = Math.floor(t * 0.47);
        pxRect(ctx, 22 + t, 28 - yOff, 1, 1, '#343740');
        pxRect(ctx, 22 + t, 34 - yOff, 1, 1, '#2b2e36');
      }
      pxRect(ctx, 28, 22, 1, 5, '#343740');
      pxRect(ctx, 34, 24, 1, 5, '#343740');
      pxRect(ctx, 24, 26, 4, 3, '#5c616d');
      pxRect(ctx, 30, 29, 5, 3, '#3f434d');

      // 4. Flat Isometric Stone Slab Top Deck (brightest cool stone)
      fillPoly([[5, 15], [22, 7], [39, 15], [22, 23]], '#8c929e');
      fillPoly([[9, 15], [22, 9], [35, 15], [22, 21]], '#7c828f');
      // Corner iron banding straps reinforcing the furnace shell
      pxRect(ctx, 5, 16, 2, 16, '#2f333d');
      pxRect(ctx, 21, 23, 2, 17, '#272b33');
      pxRect(ctx, 37, 16, 2, 16, '#22252c');

      // 5. Terraria-style Raised Stone Chimney Flue rising from back-top corner!
      fillPoly([[16, 9], [22, 6], [28, 9], [28, 15], [22, 18], [16, 15]], '#141318');
      fillPoly([[17, 10], [22, 12], [22, 17], [17, 15]], '#6a6f7a');
      fillPoly([[22, 12], [27, 10], [27, 15], [22, 17]], '#494d57');
      fillPoly([[17, 9], [22, 7], [27, 9], [22, 11]], '#2b2d33');
      // Dark soot chimney opening + tiny rising warm ember spark
      fillPoly([[19, 9], [22, 8], [25, 9], [22, 10]], '#121014');
      pxRect(ctx, frame === 0 ? 21 : 23, frame === 0 ? 4 : 3, 2, 2, '#ff9436');
      pxRect(ctx, frame === 0 ? 23 : 20, frame === 0 ? 2 : 5, 1, 1, '#787e8a');

      // 6. Recessed Arched Firebox & Smelting Hearth on Left-Front Face (glowing like a fireball!)
      // Thick dark stone arch frame
      fillPoly([[8, 22], [19, 27], [19, 36], [8, 31]], '#1a1518');
      // Glowing deep crimson-orange fire cavity
      fillPoly([[9, 24], [18, 28], [18, 35], [9, 31]], '#a62119');
      // Roaring animated orange & bright yellow flames + glowing coal bed
      if (frame === 0) {
        fillPoly([[10, 26], [17, 29], [17, 34], [10, 31]], '#eb681a');
        pxRect(ctx, 11, 28, 5, 4, '#ffbf36');
        pxRect(ctx, 12, 29, 3, 2, '#fff5bd');
        pxRect(ctx, 10, 25, 2, 2, '#ff8e2b');
      } else {
        fillPoly([[10, 25], [17, 29], [17, 34], [10, 31]], '#f57620');
        pxRect(ctx, 11, 27, 5, 5, '#ffd245');
        pxRect(ctx, 13, 29, 3, 2, '#fff9d6');
        pxRect(ctx, 15, 27, 2, 2, '#ff9933');
      }
      // Dark iron hearth grate bars silhouetted across the glowing furnace mouth
      pxRect(ctx, 12, 24, 1, 9, '#231e24');
      pxRect(ctx, 15, 26, 1, 9, '#231e24');
      // Glowing hot stone hearth lip directly below firebox
      for (let t = 0; t <= 10; t++) {
        pxRect(ctx, 8 + t, 31 + Math.floor(t * 0.45), 1, 1, frame === 0 ? '#a85328' : '#bf602c');
      }

      // 7. Upper Smelting Vent Slit above firebox (Minecraft furnace detail!)
      for (let t = 0; t <= 8; t++) {
        pxRect(ctx, 9 + t, 20 + Math.floor(t * 0.45), 1, 2, '#22242b');
      }
      pxRect(ctx, 12, 22, 3, 1, frame === 0 ? '#ff8424' : '#ffad3b');
    })
  );
  return _furnaceCanvases;
}

export function getFurnaceTextures() {
  if (_furnaceTextures) return _furnaceTextures;
  _furnaceTextures = getFurnaceCanvases().map((c) => canvasToSpriteTexture(c));
  return _furnaceTextures;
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
 * Pixel-art DOOM-style 4-directional player sprites with distinct class art:
 *  - 'dwarf'   (Dwarven Blastminer): stocky build, iron mining helmet, big ginger beard
 *  - 'wizard'  (The Wizard): tall pointed indigo wizard hat, starry robes, silver beard
 *  - 'paladin' (Holy Paladin): towering gleaming silver plate armor, gold pauldrons, crested helm, gold cross tabard
 *  - 'hunter'  (Royal Hunter): forest-green ranger cloak & hood, gold plume feather, leather bandolier
 *
 * Poses:      'idle', 'walk0', 'walk1', 'dead'
 * Items:      't' (torch), 'f' (fireball), 'p' (pickaxe), 'h' (healing touch), 'g' (grapple), 'n' (none)
 * Directions: 'front', 'right', 'back', 'left' (all relative to viewing client)
 */
function drawClassPlayerCanvas(classId, pose = 'idle', heldItem = 't', animTick = 0, facing = 'front') {
  const cls = classId || 'wizard';
  const flamePhase = (heldItem === 't' || heldItem === 'f' || heldItem === 'h') ? (animTick & 1) : 0;
  const dir = pose === 'dead' ? 'front' : (facing || 'front');

  const palettes = {
    dwarf:   { hi: '#b56c3b', mid: '#8a4a24', dark: '#592d14', trim: '#d9a432', skin: '#d8ab82' },
    wizard:  { hi: '#6258b5', mid: '#3b337a', dark: '#221c4d', trim: '#e6c24c', skin: '#d4b89c' },
    paladin: { hi: '#eef3fa', mid: '#bcc5d4', dark: '#778091', trim: '#f0c446', skin: '#d9b896' },
    hunter:  { hi: '#4b8f5a', mid: '#2d613b', dark: '#1b3d24', trim: '#deb240', skin: '#d4ad88' },
  };
  const pal = palettes[cls] || palettes.wizard;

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
    } else if (heldItem === 'h') {
      // Glowing golden Healing Touch halo & cross
      pxRect(ctx, ix - 2, iy + 7, 6, 6, '#e0a92b');
      pxRect(ctx, ix - 1 + (flamePhase ? s : 0), iy + 8, 4, 4, '#fff194');
      pxRect(ctx, ix, iy + 6, 2, 8, '#ffffff');
      pxRect(ctx, ix - 3, iy + 9, 8, 2, '#ffffff');
    } else if (heldItem === 'g') {
      // 3-prong iron grappling claw
      pxRect(ctx, ix, iy + 6, 2, 10, '#6a7280');
      pxRect(ctx, ix - 3, iy + 4, 8, 2, '#b0bad0');
      pxRect(ctx, ix - 4, iy + 6, 2, 3, '#cfd8e8');
      pxRect(ctx, ix + 4, iy + 6, 2, 3, '#8892a6');
      pxRect(ctx, ix - 1, iy + 14, 4, 2, '#d9a432');
    }
  }

  return makePixelCanvas(32, 48, (ctx) => {
    if (pose === 'dead') {
      pxRect(ctx, 3, 35, 26, 9, '#121015');
      pxRect(ctx, 5, 36, 18, 7, pal.dark);
      pxRect(ctx, 6, 37, 15, 4, pal.mid);
      pxRect(ctx, 21, 36, 7, 7, pal.skin);
      pxRect(ctx, 23, 38, 4, 2, '#1d1f28');
      return;
    }

    const step = pose === 'walk0' ? -1 : pose === 'walk1' ? 1 : 0;
    const bob = pose === 'idle' ? 0 : -1;
    const isDwarf = cls === 'dwarf';
    const isWizard = cls === 'wizard';
    const isPaladin = cls === 'paladin';
    const isHunter = cls === 'hunter';

    // Ground shadow
    pxRect(ctx, isDwarf ? 6 : 8, 44, isDwarf ? 20 : 16, 3, 'rgba(6, 6, 10, 0.5)');

    if (dir === 'front' || dir === 'back') {
      // Boots & legs
      const legY = isDwarf ? 37 : 35;
      const legH = isDwarf ? 8 : 10;
      const bootCol = isPaladin ? '#9ea7b8' : '#3b2b22';
      pxRect(ctx, 9, legY + (step < 0 ? -1 : 0), 6, legH, '#16141a');
      pxRect(ctx, 10, legY + 1 + (step < 0 ? -1 : 0), 4, legH - 2, bootCol);
      pxRect(ctx, 17, legY + (step > 0 ? -1 : 0), 6, legH, '#16141a');
      pxRect(ctx, 18, legY + 1 + (step > 0 ? -1 : 0), 4, legH - 2, bootCol);

      if (dir === 'back' && heldItem !== 'n') {
        drawHeldItemAt(ctx, 25, (isDwarf ? 16 : 11) + bob, false);
      }

      // Torso (wider/stouter for Dwarf, armored broad shoulders for Paladin, long robes for Wizard)
      const torsoX = isDwarf ? 5 : isPaladin ? 6 : 7;
      const torsoW = isDwarf ? 22 : isPaladin ? 20 : 18;
      const torsoY = (isDwarf ? 20 : 16) + bob;
      const torsoH = isDwarf ? 19 : isWizard ? 24 : 21;

      pxRect(ctx, torsoX, torsoY, torsoW, torsoH, '#121016');
      pxRect(ctx, torsoX + 1, torsoY + 1, torsoW - 2, torsoH - 2, pal.mid);
      pxRect(ctx, torsoX + 1, torsoY + 1, 4, torsoH - 3, pal.hi);
      pxRect(ctx, torsoX + torsoW - 5, torsoY + 1, 4, torsoH - 3, pal.dark);

      if (isPaladin) {
        // Golden pauldrons on both shoulders
        pxRect(ctx, 4, torsoY, 5, 6, '#141218');
        pxRect(ctx, 5, torsoY + 1, 3, 4, pal.trim);
        pxRect(ctx, 23, torsoY, 5, 6, '#141218');
        pxRect(ctx, 24, torsoY + 1, 3, 4, pal.trim);
        if (dir === 'front') {
          // Radiant golden cross emblem on breastplate/tabard
          pxRect(ctx, 15, torsoY + 3, 2, 12, pal.trim);
          pxRect(ctx, 12, torsoY + 6, 8, 2, pal.trim);
        } else {
          // Flowing white-and-gold paladin back cape
          pxRect(ctx, 8, torsoY + 1, 16, torsoH - 1, '#e8ecf2');
          pxRect(ctx, 8, torsoY + 1, 2, torsoH - 1, pal.trim);
          pxRect(ctx, 22, torsoY + 1, 2, torsoH - 1, pal.trim);
        }
      } else if (isWizard) {
        // Mystic starry hem & gold arcane sash
        pxRect(ctx, torsoX + 1, torsoY + torsoH - 4, torsoW - 2, 2, pal.trim);
        if (dir === 'front') {
          pxRect(ctx, 14, torsoY + 2, 4, torsoH - 5, pal.hi);
          pxRect(ctx, 15, torsoY + 4, 2, 2, '#fff099');
          pxRect(ctx, 15, torsoY + 10, 2, 2, '#fff099');
        } else {
          pxRect(ctx, 15, torsoY + 2, 2, torsoH - 6, pal.dark);
          pxRect(ctx, 11, torsoY + 7, 2, 2, '#ffe678');
          pxRect(ctx, 19, torsoY + 12, 2, 2, '#ffe678');
        }
      } else if (isHunter) {
        if (dir === 'front') {
          // Diagonal leather ranger bandolier + gold clasp
          for (let k = 0; k < 12; k++) {
            pxRect(ctx, 9 + k, torsoY + 2 + k, 3, 2, '#59361e');
          }
          pxRect(ctx, 14, torsoY + 12, 4, 3, pal.trim);
        } else {
          // Green hunter cloak back with golden hem trim & quiver hint
          pxRect(ctx, 15, torsoY + 2, 2, torsoH - 4, pal.dark);
          pxRect(ctx, 8, torsoY + torsoH - 3, 16, 2, pal.trim);
          pxRect(ctx, 19, torsoY + 2, 3, 8, '#6e4223');
        }
      } else if (isDwarf) {
        // Heavy mining belt + brass buckle
        pxRect(ctx, torsoX + 1, torsoY + 11, torsoW - 2, 3, '#382214');
        if (dir === 'front') {
          pxRect(ctx, 13, torsoY + 10, 6, 5, pal.trim);
        } else {
          pxRect(ctx, 15, torsoY + 2, 2, 9, pal.dark);
        }
      }

      // Head & Class Headgear!
      const headY = (isDwarf ? 9 : 5) + bob;
      if (isWizard) {
        // Tall pointed wizard hat!
        pxRect(ctx, 14, 0 + bob, 4, 3, '#121016');
        pxRect(ctx, 12, 2 + bob, 8, 4, pal.mid);
        pxRect(ctx, 10, 5 + bob, 12, 4, pal.mid);
        pxRect(ctx, 10, 7 + bob, 12, 2, pal.trim);
        pxRect(ctx, 6, 9 + bob, 20, 3, '#121016');
        pxRect(ctx, 7, 9 + bob, 18, 2, pal.hi);
        // Face under hat brim
        pxRect(ctx, 10, 12 + bob, 12, 6, '#121016');
        if (dir === 'front') {
          pxRect(ctx, 11, 12 + bob, 10, 5, pal.skin);
          pxRect(ctx, 13, 13 + bob, 2, 2, '#1a1e2e');
          pxRect(ctx, 17, 13 + bob, 2, 2, '#1a1e2e');
          // Flowing silver wizard beard
          pxRect(ctx, 12, 16 + bob, 8, 6, '#dce2ed');
          pxRect(ctx, 14, 21 + bob, 4, 3, '#b8c1d1');
        } else {
          pxRect(ctx, 11, 12 + bob, 10, 5, pal.dark);
        }
      } else if (isPaladin) {
        // Towering crested silver-and-gold Paladin helm!
        pxRect(ctx, 14, 0 + bob, 4, 5, pal.trim); // Golden crest plume
        pxRect(ctx, 9, 4 + bob, 14, 13, '#121016');
        pxRect(ctx, 10, 5 + bob, 12, 11, pal.hi);
        pxRect(ctx, 18, 5 + bob, 4, 11, pal.dark);
        if (dir === 'front') {
          // Iconic T-visor slit + golden brow trim
          pxRect(ctx, 10, 7 + bob, 12, 2, pal.trim);
          pxRect(ctx, 12, 10 + bob, 8, 2, '#171b24');
          pxRect(ctx, 15, 11 + bob, 2, 4, '#171b24');
          pxRect(ctx, 13, 10 + bob, 1, 1, '#ffe885');
          pxRect(ctx, 18, 10 + bob, 1, 1, '#ffe885');
        } else {
          pxRect(ctx, 15, 5 + bob, 2, 10, pal.trim);
        }
      } else if (isDwarf) {
        // Iron mining helmet + glowing brass headlamp band + massive braided ginger beard!
        pxRect(ctx, 8, headY, 16, 12, '#121016');
        pxRect(ctx, 9, headY + 1, 14, 6, '#6e7685');
        pxRect(ctx, 10, headY + 1, 6, 4, '#9ea8ba');
        pxRect(ctx, 8, headY + 5, 16, 2, '#444a57');
        if (dir === 'front') {
          pxRect(ctx, 14, headY + 2, 4, 3, '#ffe073'); // Brass miner's brow emblem
          pxRect(ctx, 10, headY + 7, 12, 5, pal.skin);
          pxRect(ctx, 12, headY + 8, 2, 2, '#1c1814');
          pxRect(ctx, 18, headY + 8, 2, 2, '#1c1814');
          // Glorious big bushy copper/ginger dwarf beard!
          pxRect(ctx, 8, headY + 10, 16, 9, '#b84c1c');
          pxRect(ctx, 10, headY + 11, 12, 8, '#d96526');
          pxRect(ctx, 12, headY + 17, 8, 4, '#b84c1c');
          pxRect(ctx, 14, headY + 19, 4, 2, pal.trim); // Beard clasp!
        } else {
          pxRect(ctx, 9, headY + 7, 14, 5, '#8c3b16'); // Back of ginger hair under helmet
        }
      } else {
        // Royal Hunter: forest-green hood + jaunty red/gold plume feather
        pxRect(ctx, 20, 1 + bob, 4, 6, '#d9483b'); // Royal feather plume
        pxRect(ctx, 21, 2 + bob, 2, 4, pal.trim);
        pxRect(ctx, 9, 4 + bob, 14, 13, '#121016');
        pxRect(ctx, 10, 5 + bob, 12, 11, pal.mid);
        pxRect(ctx, 10, 5 + bob, 4, 10, pal.hi);
        if (dir === 'front') {
          pxRect(ctx, 12, 9 + bob, 8, 6, pal.skin);
          pxRect(ctx, 13, 10 + bob, 6, 2, '#1d2029');
          pxRect(ctx, 14, 10 + bob, 1, 1, '#f4d9a6');
          pxRect(ctx, 17, 10 + bob, 1, 1, '#f4d9a6');
        } else {
          pxRect(ctx, 15, 6 + bob, 2, 9, pal.dark);
          pxRect(ctx, 11, 14 + bob, 10, 3, pal.trim);
        }
      }

      if (dir === 'front' && heldItem !== 'n') {
        drawHeldItemAt(ctx, 4, (isDwarf ? 15 : 10) + bob, true);
      }
    } else {
      // Side profiles: 'right' or 'left' (mirrored cleanly!)
      const isLeft = dir === 'left';
      if (isLeft) {
        ctx.save();
        ctx.translate(32, 0);
        ctx.scale(-1, 1);
      }

      const legY = isDwarf ? 37 : 35;
      const legH = isDwarf ? 8 : 10;
      const bootCol = isPaladin ? '#9ea7b8' : '#3b2b22';
      const frontLegX = 15 + step * 3;
      const backLegX = 11 - step * 3;
      pxRect(ctx, backLegX, legY, 5, legH, '#16141a');
      pxRect(ctx, backLegX + 1, legY + 1, 3, legH - 2, '#261c16');
      pxRect(ctx, frontLegX, legY, 5, legH, '#16141a');
      pxRect(ctx, frontLegX + 1, legY + 1, 3, legH - 2, bootCol);

      // Side torso
      const torsoY = (isDwarf ? 20 : 16) + bob;
      const torsoH = isDwarf ? 19 : isWizard ? 24 : 21;
      pxRect(ctx, 7, torsoY, 15, torsoH, '#121016');
      pxRect(ctx, 8, torsoY + 1, 13, torsoH - 2, pal.mid);
      pxRect(ctx, 8, torsoY + 1, 4, torsoH - 3, pal.dark);
      pxRect(ctx, 17, torsoY + 1, 4, torsoH - 3, pal.hi);
      if (isPaladin) {
        // Back cape & gold shoulder pauldron
        pxRect(ctx, 6, torsoY + 2, 4, torsoH - 3, '#e8ecf2');
        pxRect(ctx, 11, torsoY + 1, 7, 5, pal.trim);
      } else {
        pxRect(ctx, 8, torsoY + 11, 13, 3, '#3b2516');
        pxRect(ctx, 18, torsoY + 11, 3, 3, pal.trim);
      }

      // Side-profile class headgear facing RIGHT!
      const headY = (isDwarf ? 9 : 5) + bob;
      if (isWizard) {
        pxRect(ctx, 10, 0 + bob, 4, 3, '#121016');
        pxRect(ctx, 9, 2 + bob, 8, 5, pal.mid);
        pxRect(ctx, 8, 6 + bob, 11, 3, pal.mid);
        pxRect(ctx, 8, 7 + bob, 11, 2, pal.trim);
        pxRect(ctx, 6, 9 + bob, 19, 3, '#121016');
        pxRect(ctx, 7, 9 + bob, 17, 2, pal.hi);
        pxRect(ctx, 10, 12 + bob, 11, 6, '#121016');
        pxRect(ctx, 15, 12 + bob, 5, 5, pal.skin);
        pxRect(ctx, 18, 13 + bob, 2, 2, '#1a1e2e');
        pxRect(ctx, 16, 16 + bob, 6, 6, '#dce2ed'); // Silver beard jutting right
      } else if (isPaladin) {
        pxRect(ctx, 10, 0 + bob, 7, 4, pal.trim);
        pxRect(ctx, 8, 4 + bob, 14, 13, '#121016');
        pxRect(ctx, 9, 5 + bob, 12, 11, pal.hi);
        pxRect(ctx, 9, 5 + bob, 4, 11, pal.dark);
        pxRect(ctx, 16, 9 + bob, 5, 2, '#171b24');
        pxRect(ctx, 19, 9 + bob, 1, 1, '#ffe885');
      } else if (isDwarf) {
        pxRect(ctx, 8, headY, 14, 12, '#121016');
        pxRect(ctx, 9, headY + 1, 12, 6, '#7a8394');
        pxRect(ctx, 18, headY + 2, 3, 3, '#ffe073');
        pxRect(ctx, 15, headY + 7, 6, 4, pal.skin);
        pxRect(ctx, 19, headY + 8, 2, 2, '#1c1814');
        pxRect(ctx, 15, headY + 10, 8, 9, '#d96526'); // Big ginger profile beard jutting right!
        pxRect(ctx, 17, headY + 17, 5, 3, '#b84c1c');
      } else {
        // Royal Hunter side profile + plume
        pxRect(ctx, 8, 1 + bob, 5, 5, '#d9483b');
        pxRect(ctx, 9, 2 + bob, 3, 3, pal.trim);
        pxRect(ctx, 8, 4 + bob, 14, 13, '#121016');
        pxRect(ctx, 9, 5 + bob, 12, 11, pal.mid);
        pxRect(ctx, 16, 9 + bob, 5, 6, pal.skin);
        pxRect(ctx, 18, 10 + bob, 3, 2, '#1d2029');
        pxRect(ctx, 19, 10 + bob, 1, 1, '#f4d9a6');
      }

      // Extended arm & held item reaching forward RIGHT
      pxRect(ctx, 16, torsoY + 4, 8, 4, '#121016');
      pxRect(ctx, 16, torsoY + 5, 7, 2, pal.hi);
      if (heldItem !== 'n') {
        drawHeldItemAt(ctx, 24, (isDwarf ? 15 : 10) + bob, false);
      }

      if (isLeft) {
        ctx.restore();
      }
    }
  });
}

export function getClassPlayerTexture(classId, pose = 'idle', heldItem = 't', animTick = 0, facing = 'front') {
  const flamePhase = (heldItem === 't' || heldItem === 'f' || heldItem === 'h') ? (animTick & 1) : 0;
  const dir = pose === 'dead' ? 'front' : (facing || 'front');
  const key = `${classId || 'wizard'}_${pose}_${heldItem}_${flamePhase}_${dir}`;
  if (_playerTextures.has(key)) return _playerTextures.get(key);
  const c = drawClassPlayerCanvas(classId, pose, heldItem, animTick, facing);
  const tex = canvasToSpriteTexture(c);
  _playerTextures.set(key, tex);
  return tex;
}

/**
 * Renders a crisp front-facing pixel portrait of a class directly into a UI <canvas>.
 */
export function renderClassPortrait(canvasEl, classId, heldItem = 't') {
  if (!canvasEl) return;
  const src = drawClassPlayerCanvas(classId, 'idle', heldItem, 0, 'front');
  canvasEl.width = src.width;
  canvasEl.height = src.height;
  const ctx = canvasEl.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  ctx.drawImage(src, 0, 0);
}

/**
 * Renders a moody, high-detail Dark Fantasy pixel-art bust portrait (96x120)
 * for the [F] Character Sheet with torchlit chiaroscuro & gothic stone arch framing.
 */
export function renderDarkFantasyPortrait(canvasEl, classId) {
  if (!canvasEl) return;
  const W = 96;
  const H = 120;
  canvasEl.width = W;
  canvasEl.height = H;
  const ctx = canvasEl.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const cls = classId || 'dwarf';

  const drawPoly = (pts, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(Math.round(pts[0][0]), Math.round(pts[0][1]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(Math.round(pts[i][0]), Math.round(pts[i][1]));
    ctx.closePath();
    ctx.fill();
  };

  // 1. Moody subterranean dark-fantasy backdrop + subtle radial torch aura
  const auraColors = {
    dwarf:   ['#3a1d0d', '#1c0f0a', '#09070a'],
    wizard:  ['#2a1840', '#160d24', '#08060d'],
    paladin: ['#3b3015', '#1b170e', '#09080c'],
    hunter:  ['#132b1c', '#0b1812', '#060a09'],
  };
  const [cInner, cMid, cOuter] = auraColors[cls] || auraColors.dwarf;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot((x - 48) / 42, (y - 54) / 52);
      // Bayer-style retro pixel dithering between moody dark fantasy tones
      const dither = ((x & 1) ^ (y & 1)) * 0.08;
      if (d + dither < 0.56) ctx.fillStyle = cInner;
      else if (d + dither < 0.94) ctx.fillStyle = cMid;
      else ctx.fillStyle = cOuter;
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Subtle carved stone dungeon arch silhouettes in background
  for (let y = 4; y < H - 4; y++) {
    for (let x = 4; x < W - 4; x++) {
      const archDist = Math.hypot((x - 48) / 40, Math.min(0, y - 46) / 40);
      if (x < 9 || x > W - 10 || (y < 46 && archDist > 0.95)) {
        const brick = ((Math.floor(y / 8) + Math.floor(x / 12)) % 2 === 0) ? '#1c1b22' : '#141319';
        ctx.fillStyle = brick;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // 2. Class-specific Dark Fantasy Character Bust Portrait
  if (cls === 'dwarf') {
    // Pickaxe head & shaft peeking behind right shoulder
    drawPoly([[62, 66], [84, 34], [88, 38], [67, 70]], '#5e361c');
    drawPoly([[72, 26], [87, 35], [91, 50], [84, 46], [80, 38], [69, 32]], '#757f91');
    drawPoly([[74, 27], [86, 35], [89, 44], [84, 39]], '#b8c3d6');

    // Broad stocky shoulders & riveted leather-and-iron mining harness
    drawPoly([[10, 118], [16, 82], [80, 82], [86, 118]], '#140c0a');
    drawPoly([[13, 118], [18, 84], [78, 84], [83, 118]], '#5e331b');
    drawPoly([[14, 118], [19, 86], [36, 86], [34, 118]], '#854a28'); // Warm left torchlight
    // Iron shoulder rivets & strap
    drawPoly([[15, 84], [30, 84], [28, 98], [13, 98]], '#474d59');
    drawPoly([[66, 84], [81, 84], [83, 98], [68, 98]], '#323640');
    pxRect(ctx, 18, 88, 3, 3, '#98a3b8');
    pxRect(ctx, 74, 88, 3, 3, '#6e7687');
    drawPoly([[26, 84], [34, 84], [48, 118], [38, 118]], '#3b2010');
    pxRect(ctx, 35, 102, 7, 6, '#d9a432'); // Brass harness buckle

    // Rugged soot-smudged dwarf face & thick nose
    pxRect(ctx, 28, 46, 40, 28, '#170f0c');
    pxRect(ctx, 30, 48, 36, 24, '#c28d64');
    pxRect(ctx, 30, 48, 16, 22, '#deaa7e'); // Torchlit cheek
    pxRect(ctx, 56, 48, 10, 22, '#8c5e3e'); // Shadowed cheek
    // Thick furrowed ginger brows & intense eyes
    pxRect(ctx, 33, 52, 12, 4, '#b84918');
    pxRect(ctx, 51, 52, 12, 4, '#8f3610');
    pxRect(ctx, 35, 56, 7, 3, '#17110e');
    pxRect(ctx, 53, 56, 7, 3, '#17110e');
    pxRect(ctx, 37, 56, 2, 2, '#ffd88a'); // Fiery torch reflection in eyes
    pxRect(ctx, 55, 56, 2, 2, '#e6b86a');
    // Broad bulbous dwarf nose
    pxRect(ctx, 44, 56, 8, 9, '#d6976c');
    pxRect(ctx, 45, 57, 4, 5, '#edb58a');
    pxRect(ctx, 44, 64, 8, 2, '#96613e');

    // Riveted Iron Mining Helmet + Glowing Brass Headlamp Jewel!
    drawPoly([[22, 49], [25, 24], [48, 16], [71, 24], [74, 49]], '#14161c');
    drawPoly([[24, 48], [27, 26], [48, 18], [69, 26], [72, 48]], '#525a69');
    drawPoly([[26, 46], [29, 27], [46, 20], [48, 46]], '#7c8699'); // Lit steel left dome
    pxRect(ctx, 22, 44, 52, 6, '#2d313b'); // Heavy brow rim
    pxRect(ctx, 24, 45, 24, 3, '#636c7d');
    // Brass headlamp housing + warm glowing amber candle lens
    pxRect(ctx, 41, 28, 14, 15, '#2b1e0a');
    pxRect(ctx, 42, 29, 12, 13, '#c9932c');
    pxRect(ctx, 44, 31, 8, 9, '#ffdf6b');
    pxRect(ctx, 46, 33, 4, 5, '#fff9d6');

    // Glorious Massive Braided Ginger/Copper Beard with Gold Rings!
    drawPoly([[22, 64], [74, 64], [76, 94], [64, 114], [48, 118], [32, 114], [20, 94]], '#6e280c');
    drawPoly([[25, 65], [71, 65], [72, 92], [60, 110], [48, 115], [35, 110], [24, 92]], '#ba4b1a');
    // Lit left beard waves & mustache
    drawPoly([[26, 66], [48, 66], [48, 112], [35, 108], [25, 90]], '#e06928');
    pxRect(ctx, 32, 65, 32, 7, '#f07c35'); // Thick sweeping mustache
    pxRect(ctx, 34, 69, 28, 3, '#9c3a12');
    // Twin braided beard tails with gleaming gold clasp rings
    pxRect(ctx, 34, 96, 8, 4, '#f0c446');
    pxRect(ctx, 54, 96, 8, 4, '#c4962b');
    pxRect(ctx, 44, 104, 8, 4, '#f0c446');
  } else if (cls === 'wizard') {
    // Rising crimson-gold arcane embers in dark background
    const sparks = [[18, 36], [78, 30], [22, 74], [74, 68], [66, 22], [28, 26]];
    for (const [sx, sy] of sparks) {
      pxRect(ctx, sx, sy, 2, 2, '#ff9436');
      pxRect(ctx, sx, sy - 1, 1, 1, '#ffe678');
    }

    // High-collared starry indigo arcane robe bust
    drawPoly([[10, 118], [20, 74], [76, 74], [86, 118]], '#100c1f');
    drawPoly([[13, 118], [22, 76], [74, 76], [83, 118]], '#2e2663');
    drawPoly([[15, 118], [24, 78], [46, 78], [42, 118]], '#4c4196'); // Lit left fold
    // High arcane mantle collar + golden embroidery
    drawPoly([[20, 76], [28, 56], [40, 72], [56, 72], [68, 56], [76, 76]], '#3c327d');
    drawPoly([[22, 74], [29, 59], [38, 72]], '#d9b03b');
    drawPoly([[74, 74], [67, 59], [58, 72]], '#9e7c24');
    // Glowing golden rune trim down center robe
    pxRect(ctx, 45, 84, 6, 34, '#1b153d');
    pxRect(ctx, 47, 88, 2, 4, '#ffe678');
    pxRect(ctx, 47, 98, 2, 4, '#ffe678');
    pxRect(ctx, 47, 108, 2, 4, '#ffe678');

    // Deeply shadowed face beneath wide wizard hat brim with glowing amber eyes!
    pxRect(ctx, 30, 44, 36, 28, '#0c0814');
    pxRect(ctx, 34, 48, 28, 18, '#21182b');
    // Piercing glowing fiery-amber wizard eyes!
    pxRect(ctx, 37, 53, 6, 3, '#f26a1b');
    pxRect(ctx, 53, 53, 6, 3, '#f26a1b');
    pxRect(ctx, 39, 53, 3, 2, '#fff099');
    pxRect(ctx, 55, 53, 3, 2, '#fff099');

    // Long flowing silver-white wizard beard catching warm firelight!
    drawPoly([[30, 62], [66, 62], [62, 92], [48, 110], [34, 92]], '#7d8699');
    drawPoly([[33, 63], [63, 63], [58, 90], [48, 106], [38, 90]], '#c8d1e0');
    drawPoly([[34, 64], [48, 64], [48, 104], [38, 88]], '#eef3fa');
    pxRect(ctx, 36, 62, 24, 5, '#ffffff');

    // Tall Crooked Pointed Midnight-Indigo Wizard Hat!
    drawPoly([[10, 46], [48, 36], [86, 46], [82, 52], [48, 46], [14, 52]], '#120d24');
    drawPoly([[13, 46], [48, 38], [83, 46], [78, 50], [48, 44], [18, 50]], '#3b327a');
    drawPoly([[26, 42], [38, 16], [56, 8], [72, 16], [62, 22], [68, 42]], '#120d24');
    drawPoly([[28, 41], [40, 18], [56, 10], [68, 16], [58, 22], [66, 41]], '#352c70');
    drawPoly([[29, 40], [41, 19], [54, 12], [48, 40]], '#5649ab');
    // Golden arcane hat band + star sigil
    drawPoly([[28, 37], [67, 37], [68, 42], [27, 42]], '#e0b53f');
    pxRect(ctx, 46, 36, 4, 7, '#fff29e');
  } else if (cls === 'paladin') {
    // Subtle golden radiant halo ring behind the Paladin's helmet!
    for (let a = 0; a < 48; a++) {
      const ang = (a / 48) * Math.PI * 2;
      const hx = Math.round(48 + Math.cos(ang) * 29);
      const hy = Math.round(44 + Math.sin(ang) * 29);
      if (hy < 78) pxRect(ctx, hx, hy, 2, 2, a % 2 === 0 ? '#d9a734' : '#8c691c');
    }

    // Towering Broad Armored Shoulders, Golden Pauldrons, & White Cross Surcoat
    drawPoly([[6, 118], [14, 74], [82, 74], [90, 118]], '#161820');
    // Gleaming curved golden shoulder pauldrons
    drawPoly([[8, 96], [14, 72], [34, 74], [32, 96]], '#c99324');
    drawPoly([[10, 94], [16, 74], [32, 76], [28, 92]], '#f2c84b');
    drawPoly([[88, 96], [82, 72], [62, 74], [64, 96]], '#8c6416');
    drawPoly([[85, 94], [80, 75], [64, 76], [67, 92]], '#c99324');

    // Polished steel gorget & white-and-gold Paladin tabard
    drawPoly([[24, 118], [26, 78], [70, 78], [72, 118]], '#cfd6e3');
    drawPoly([[26, 118], [28, 80], [48, 80], [48, 118]], '#edf2fa');
    // Bold golden cross emblem across chestplate
    pxRect(ctx, 44, 82, 8, 34, '#e6b83e');
    pxRect(ctx, 32, 92, 32, 7, '#e6b83e');
    pxRect(ctx, 45, 83, 4, 32, '#fff099');
    pxRect(ctx, 33, 93, 30, 3, '#fff099');

    // Gleaming Silver Crested Greathelm!
    // Tall golden wing-crest plume atop helm
    drawPoly([[44, 6], [52, 6], [58, 22], [38, 22]], '#d9a432');
    drawPoly([[45, 8], [50, 8], [52, 22], [41, 22]], '#ffe678');
    // Steel helm body with strong chiaroscuro left-highlight / right-shadow
    drawPoly([[26, 68], [25, 28], [38, 18], [58, 18], [71, 28], [70, 68], [48, 78]], '#161922');
    drawPoly([[28, 66], [27, 30], [39, 20], [57, 20], [69, 30], [68, 66], [48, 75]], '#aeb8c9');
    drawPoly([[29, 65], [28, 31], [39, 21], [48, 21], [48, 74]], '#e4ebf5');
    drawPoly([[56, 21], [68, 31], [67, 65], [48, 74]], '#6e778a');
    // Golden brow crown trim & iconic shadowed T-visor with faint holy eye-glint!
    pxRect(ctx, 27, 34, 42, 4, '#f0c446');
    pxRect(ctx, 32, 42, 32, 7, '#11141c');
    pxRect(ctx, 44, 44, 8, 24, '#11141c');
    pxRect(ctx, 36, 44, 4, 2, '#fff099'); // Calm holy eye gleam inside visor
    pxRect(ctx, 56, 44, 4, 2, '#d9b85b');
    // Breather slits on steel cheekplates
    for (let s = 0; s < 3; s++) {
      pxRect(ctx, 33, 54 + s * 4, 7, 2, '#2d3340');
      pxRect(ctx, 56, 54 + s * 4, 7, 2, '#2d3340');
    }
  } else {
    // Royal Hunter: Forest-green hooded cloak, royal gold embroidery, sweeping red-gold plume, bandolier!
    // Sweeping crimson & gold cap feather plume rising on upper right
    drawPoly([[56, 26], [74, 8], [84, 14], [78, 26], [62, 34]], '#9e2620');
    drawPoly([[58, 25], [74, 10], [80, 15], [64, 30]], '#d9483b');
    drawPoly([[63, 21], [75, 11], [77, 14], [65, 25]], '#f0c446');

    // Deep forest-green draped ranger cloak & shoulders
    drawPoly([[10, 118], [18, 74], [78, 74], [86, 118]], '#0d1a12');
    drawPoly([[13, 118], [20, 76], [76, 76], [83, 118]], '#244d30');
    drawPoly([[15, 118], [22, 78], [46, 78], [44, 118]], '#3c784c'); // Lit left cloak folds
    // Royal gold cloak lapel trim & clasp
    drawPoly([[32, 76], [48, 92], [64, 76], [60, 76], [48, 88], [36, 76]], '#deb240');
    pxRect(ctx, 45, 87, 6, 6, '#f5cc51');

    // Diagonal leather bandolier + brass grapple clasp across chest
    drawPoly([[20, 82], [29, 79], [72, 118], [60, 118]], '#4a2b16');
    drawPoly([[22, 82], [27, 80], [66, 118], [61, 118]], '#6e4324');
    pxRect(ctx, 38, 94, 7, 7, '#d9a432');
    // Steel grappling claw hanging on right shoulder strap
    pxRect(ctx, 68, 76, 10, 3, '#98a3b8');
    pxRect(ctx, 72, 72, 3, 11, '#758094');

    // Deep Pointed Forest-Green Ranger Hood framing a half-shadowed keen face
    drawPoly([[20, 74], [22, 26], [48, 12], [74, 26], [76, 74]], '#0d1a12');
    drawPoly([[23, 72], [25, 28], [48, 15], [71, 28], [73, 72]], '#275434');
    drawPoly([[24, 70], [26, 29], [48, 16], [48, 70]], '#407f50'); // Lit left hood fold
    // Gold embroidery rim tracing the inner hood opening
    drawPoly([[29, 68], [31, 34], [48, 26], [65, 34], [67, 68], [63, 68], [62, 37], [48, 30], [34, 37], [33, 68]], '#deb240');

    // Half-shadowed keen hunter face inside the hood!
    drawPoly([[34, 68], [34, 37], [48, 31], [62, 37], [62, 68], [48, 74]], '#161214');
    drawPoly([[35, 66], [36, 42], [60, 42], [61, 66], [48, 72]], '#c99c74');
    drawPoly([[35, 66], [36, 42], [48, 42], [48, 72]], '#e0b489'); // Lit left side of face
    drawPoly([[48, 42], [60, 42], [61, 66], [48, 72]], '#8c6345'); // Deep moody right shadow
    // Dark shadow cast by hood brow over sharp eyes
    pxRect(ctx, 35, 41, 26, 7, '#211819');
    pxRect(ctx, 37, 48, 7, 3, '#171316');
    pxRect(ctx, 52, 48, 7, 3, '#171316');
    pxRect(ctx, 39, 48, 2, 2, '#b8ffd0'); // Keen emerald-lit eye glint
    pxRect(ctx, 54, 48, 2, 2, '#85cc9c');
    // Nose bridge & determined mouth + subtle cheek scar
    pxRect(ctx, 47, 49, 2, 8, '#a67754');
    pxRect(ctx, 43, 61, 10, 2, '#6b4430');
    pxRect(ctx, 38, 54, 4, 2, '#a86552');
  }

  // 3. Ornate Dark-Fantasy Iron & Brass Pixel Portrait Frame
  pxRect(ctx, 0, 0, W, 3, '#121117');
  pxRect(ctx, 0, H - 3, W, 3, '#121117');
  pxRect(ctx, 0, 0, 3, H, '#121117');
  pxRect(ctx, W - 3, 0, 3, H, '#121117');

  pxRect(ctx, 2, 2, W - 4, 2, '#5c5866');
  pxRect(ctx, 2, H - 4, W - 4, 2, '#3a3742');
  pxRect(ctx, 2, 2, 2, H - 4, '#5c5866');
  pxRect(ctx, W - 4, 2, 2, H - 4, '#3a3742');

  // Brass corner flourishes with bright studs
  const corners = [[2, 2], [W - 9, 2], [2, H - 9], [W - 9, H - 9]];
  for (const [cx, cy] of corners) {
    pxRect(ctx, cx, cy, 7, 7, '#a87d28');
    pxRect(ctx, cx + 1, cy + 1, 5, 5, '#e0b341');
    pxRect(ctx, cx + 2, cy + 2, 2, 2, '#fff0a3');
  }
}

// Backwards-compatible alias
export function getRemotePlayerTexture(cloakColor, pose = 'idle', heldItem = 't', animTick = 0, facing = 'front') {
  return getClassPlayerTexture('wizard', pose, heldItem, animTick, facing);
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
 * 2D Pixel-art Green Slime Mush Corpse sprite (32x32):
 * A splattered emerald-green jelly puddle with glossy sheen & scattered ooze droplets
 * that slowly fades out when a slime dies.
 */
export function getSlimeCorpseTexture() {
  if (_slimeCorpseTexture) return _slimeCorpseTexture;
  const c = makePixelCanvas(32, 32, (ctx) => {
    // Splattered flat green ooze puddle near bottom of sprite
    for (let y = 16; y < 31; y++) {
      for (let x = 2; x < 30; x++) {
        const dx = (x - 16) / 13.0;
        const dy = (y - 25.5) / 4.2;
        const wobble = Math.sin(x * 0.75) * 0.14 + Math.cos(y * 1.3 + x * 0.4) * 0.10;
        const d = Math.hypot(dx, dy) + wobble;
        if (d > 1.02) continue;
        if (d > 0.86) {
          ctx.fillStyle = '#0f2e15';
        } else if (dy > 0.28) {
          ctx.fillStyle = '#186b27';
        } else if (dx < -0.1 && dy < -0.1 && d < 0.70) {
          ctx.fillStyle = '#82f57c';
        } else if (dy < 0.0) {
          ctx.fillStyle = '#40c750';
        } else {
          ctx.fillStyle = '#259939';
        }
        ctx.fillRect(x, y, 1, 1);
      }
    }
    // Small melted lumps & splatter droplets around the mush puddle
    pxRect(ctx, 11, 21, 5, 3, '#2db042');
    pxRect(ctx, 12, 21, 2, 2, '#9bff8f');
    pxRect(ctx, 18, 22, 4, 2, '#3bc74c');
    pxRect(ctx, 2, 26, 2, 2, '#259939');
    pxRect(ctx, 28, 25, 2, 2, '#2db042');
    pxRect(ctx, 7, 19, 2, 2, '#4ad457');
    pxRect(ctx, 24, 20, 2, 2, '#259939');
    // Tiny faded dizzy/melted eye specks suspended in the slime mush
    pxRect(ctx, 10, 25, 2, 1, '#091a0d');
    pxRect(ctx, 20, 26, 2, 1, '#091a0d');
  });
  _slimeCorpseTexture = canvasToSpriteTexture(c);
  return _slimeCorpseTexture;
}

/**
 * Renders a moody dark-fantasy pixel portrait of a Green Slime (96x120)
 * for the mirrored WoW-style Target Unit Frame!
 */
export function renderSlimePortrait(canvasEl) {
  if (!canvasEl) return;
  const W = 96;
  const H = 120;
  canvasEl.width = W;
  canvasEl.height = H;
  const ctx = canvasEl.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  // Dark mossy dungeon aura background
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot((x - 48) / 42, (y - 62) / 50);
      const dither = ((x & 1) ^ (y & 1)) * 0.08;
      if (d + dither < 0.58) ctx.fillStyle = '#14361c';
      else if (d + dither < 0.96) ctx.fillStyle = '#0c1f11';
      else ctx.fillStyle = '#060a08';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Large emerald jelly dome bust
  const cx = 48;
  const cy = 78;
  const rx = 31;
  const ry = 30;
  for (let y = 30; y < 112; y++) {
    for (let x = 10; x < 86; x++) {
      const dx = (x - cx) / rx;
      const dyRaw = y - cy;
      const effRy = dyRaw > 0 ? ry * 0.65 : ry;
      const dy = dyRaw / effRy;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.06) continue;
      if (dist > 0.93) ctx.fillStyle = '#0a210f';
      else if (dyRaw > effRy * 0.25) ctx.fillStyle = '#1b7a2c';
      else if (dx < -0.10 && dy < -0.18 && dist < 0.72) ctx.fillStyle = '#8cff84';
      else if (dy < -0.05) ctx.fillStyle = '#4ad457';
      else ctx.fillStyle = '#2db042';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Glossy specular shine & dark slime eyes
  pxRect(ctx, 30, 56, 7, 6, '#dcffd1');
  pxRect(ctx, 33, 70, 7, 10, '#08140b');
  pxRect(ctx, 56, 70, 7, 10, '#08140b');
  pxRect(ctx, 34, 71, 3, 3, '#e8ffe4');
  pxRect(ctx, 57, 71, 3, 3, '#e8ffe4');
  // Floating slime bubbles
  pxRect(ctx, 20, 40, 5, 5, '#4ad457');
  pxRect(ctx, 21, 41, 2, 2, '#d4ffba');
  pxRect(ctx, 72, 46, 4, 4, '#2db042');

  // Matching ornate dark-fantasy frame
  pxRect(ctx, 0, 0, W, 3, '#121117');
  pxRect(ctx, 0, H - 3, W, 3, '#121117');
  pxRect(ctx, 0, 0, 3, H, '#121117');
  pxRect(ctx, W - 3, 0, 3, H, '#121117');
  pxRect(ctx, 2, 2, W - 4, 2, '#5c5866');
  pxRect(ctx, 2, H - 4, W - 4, 2, '#3a3742');
  pxRect(ctx, 2, 2, 2, H - 4, '#5c5866');
  pxRect(ctx, W - 4, 2, 2, H - 4, '#3a3742');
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
