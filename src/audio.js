import { MAT_DIRT, MAT_STONE, MAT_IRON, MAT_METAL_SHEET, MAT_COAL } from './dungeon.js?v=8';

/**
 * Lightweight procedural Web Audio sound synthesizer.
 * All sounds are intentionally short, subtle, and quiet (zero external audio files).
 */
export function createSoundEngine() {
  let ctx = null;
  let masterGain = null;
  let noiseBuffer = null;
  let chestOpenBuffer = null;
  let chestCloseBuffer = null;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.28; // Quiet, comfortable overall level
      masterGain.connect(ctx.destination);

      // Pre-generate 1 second of reusable white noise buffer
      const length = ctx.sampleRate;
      noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => { });
    }
    return ctx;
  }

  // Unlock audio cleanly on first user gesture
  function unlock() {
    ensureContext();
  }
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });

  function randPitch(spread = 0.09) {
    return 1 + (Math.random() * 2 - 1) * spread;
  }

  function distGain(distance = 0, maxDist = 26) {
    if (distance <= 1) return 1;
    if (distance >= maxDist) return 0;
    const t = 1 - distance / maxDist;
    return t * t;
  }

  function playNoiseBurst({
    duration = 0.08,
    filterType = 'bandpass',
    freqStart = 800,
    freqEnd = 400,
    q = 1.2,
    gain = 0.3,
    delay = 0,
  }) {
    const c = ensureContext();
    if (!c || !noiseBuffer || gain <= 0.002) return;

    const now = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const offset = Math.random() * 0.5;

    const filter = c.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(40, freqStart), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + Math.min(0.008, duration * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);

    src.start(now, offset, duration + 0.02);
    src.stop(now + duration + 0.02);
  }

  function playTone({
    type = 'sine',
    freqStart = 200,
    freqEnd = 100,
    duration = 0.1,
    gain = 0.25,
    delay = 0,
  }) {
    const c = ensureContext();
    if (!c || gain <= 0.002) return;

    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(25, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, freqEnd), now + duration);

    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + Math.min(0.006, duration * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(g);
    g.connect(masterGain);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /**
   * Subtle short footstep tailored slightly to the terrain material underfoot.
   */
  function playFootstep(mat = MAT_STONE) {
    const p = randPitch(0.11);
    if (mat === MAT_DIRT) {
      playNoiseBurst({ duration: 0.055, filterType: 'bandpass', freqStart: 420 * p, freqEnd: 240 * p, q: 1.0, gain: 0.16 });
      playTone({ type: 'sine', freqStart: 95 * p, freqEnd: 55 * p, duration: 0.045, gain: 0.12 });
    } else if (mat === MAT_IRON || mat === MAT_METAL_SHEET) {
      playTone({ type: 'triangle', freqStart: 740 * p, freqEnd: 520 * p, duration: 0.045, gain: 0.08 });
      playNoiseBurst({ duration: 0.04, filterType: 'highpass', freqStart: 1200 * p, freqEnd: 900 * p, q: 1.5, gain: 0.09 });
    } else {
      if (mat === MAT_COAL) {
      if (broke) {
        // Brittle charcoal crunch/shatter on break
        playNoiseBurst({ duration: 0.14, filterType: 'bandpass', freqStart: 1320 * p, freqEnd: 460 * p, q: 1.3, gain: 0.34 * atten });
        playTone({ type: 'triangle', freqStart: 210 * p, freqEnd: 82 * p, duration: 0.095, gain: 0.22 * atten });
        playNoiseBurst({ duration: 0.07, filterType: 'highpass', freqStart: 1700 * p, freqEnd: 950 * p, q: 1.4, gain: 0.14 * atten, delay: 0.025 });
      } else {
        // Dry brittle coal chip on hit
        playNoiseBurst({ duration: 0.055, filterType: 'bandpass', freqStart: 1720 * p, freqEnd: 980 * p, q: 2.1, gain: 0.25 * atten });
        playTone({ type: 'triangle', freqStart: 510 * p, freqEnd: 290 * p, duration: 0.048, gain: 0.14 * atten });
      }
      return;
    }

    // Stone / Bedrock
      playNoiseBurst({ duration: 0.048, filterType: 'bandpass', freqStart: 920 * p, freqEnd: 520 * p, q: 1.4, gain: 0.14 });
      playTone({ type: 'sine', freqStart: 125 * p, freqEnd: 72 * p, duration: 0.042, gain: 0.11 });
    }
  }

  /**
   * Short, quiet jump push-off sound.
   */
  function playJump() {
    const p = randPitch(0.06);
    playTone({ type: 'sine', freqStart: 125 * p, freqEnd: 230 * p, duration: 0.085, gain: 0.14 });
    playNoiseBurst({ duration: 0.075, filterType: 'bandpass', freqStart: 360 * p, freqEnd: 680 * p, q: 0.9, gain: 0.09 });
  }

  /**
   * Material hit & break sounds.
   * Note: Dirt ONLY has one sound (breaks immediately on 1st hit).
   */
  function playMaterialInteraction(mat, broke, distance = 0) {
    const atten = distGain(distance, 18);
    if (atten <= 0.02) return;
    const p = randPitch(0.1);

    if (mat === MAT_DIRT) {
      // Dirt: single soft earthy break/scoop sound
      playNoiseBurst({ duration: 0.105, filterType: 'bandpass', freqStart: 520 * p, freqEnd: 220 * p, q: 0.9, gain: 0.34 * atten });
      playTone({ type: 'sine', freqStart: 120 * p, freqEnd: 58 * p, duration: 0.08, gain: 0.22 * atten });
      return;
    }

    if (mat === MAT_IRON || mat === MAT_METAL_SHEET) {
      if (broke) {
        // Metallic shatter/clank on break
        playTone({ type: 'triangle', freqStart: 920 * p, freqEnd: 580 * p, duration: 0.15, gain: 0.22 * atten });
        playTone({ type: 'sine', freqStart: 1480 * p, freqEnd: 1120 * p, duration: 0.13, gain: 0.14 * atten });
        playNoiseBurst({ duration: 0.12, filterType: 'bandpass', freqStart: 1800 * p, freqEnd: 600 * p, q: 1.6, gain: 0.24 * atten });
        playTone({ type: 'sine', freqStart: 170 * p, freqEnd: 75 * p, duration: 0.11, gain: 0.24 * atten });
      } else {
        // Short crisp metallic clink on hit
        playTone({ type: 'triangle', freqStart: 1120 * p, freqEnd: 1040 * p, duration: 0.095, gain: 0.18 * atten });
        playTone({ type: 'sine', freqStart: 1740 * p, freqEnd: 1620 * p, duration: 0.075, gain: 0.11 * atten });
        playNoiseBurst({ duration: 0.04, filterType: 'highpass', freqStart: 2400 * p, freqEnd: 1800 * p, q: 1.2, gain: 0.12 * atten });
      }
      return;
    }

    if (mat === MAT_COAL) {
      if (broke) {
        // Brittle charcoal crunch/shatter on break
        playNoiseBurst({ duration: 0.14, filterType: 'bandpass', freqStart: 1320 * p, freqEnd: 460 * p, q: 1.3, gain: 0.34 * atten });
        playTone({ type: 'triangle', freqStart: 210 * p, freqEnd: 82 * p, duration: 0.095, gain: 0.22 * atten });
        playNoiseBurst({ duration: 0.07, filterType: 'highpass', freqStart: 1700 * p, freqEnd: 950 * p, q: 1.4, gain: 0.14 * atten, delay: 0.025 });
      } else {
        // Dry brittle coal chip on hit
        playNoiseBurst({ duration: 0.055, filterType: 'bandpass', freqStart: 1720 * p, freqEnd: 980 * p, q: 2.1, gain: 0.25 * atten });
        playTone({ type: 'triangle', freqStart: 510 * p, freqEnd: 290 * p, duration: 0.048, gain: 0.14 * atten });
      }
      return;
    }

    // Stone
    if (broke) {
      // Short dry rocky crumble on break
      playNoiseBurst({ duration: 0.15, filterType: 'bandpass', freqStart: 1050 * p, freqEnd: 380 * p, q: 1.1, gain: 0.36 * atten });
      playTone({ type: 'triangle', freqStart: 165 * p, freqEnd: 68 * p, duration: 0.11, gain: 0.26 * atten });
      playNoiseBurst({ duration: 0.08, filterType: 'bandpass', freqStart: 1600 * p, freqEnd: 800 * p, q: 1.6, gain: 0.16 * atten, delay: 0.03 });
    } else {
      // Short crisp rocky clack on 1st hit
      playNoiseBurst({ duration: 0.065, filterType: 'bandpass', freqStart: 1550 * p, freqEnd: 920 * p, q: 2.0, gain: 0.28 * atten });
      playTone({ type: 'triangle', freqStart: 420 * p, freqEnd: 240 * p, duration: 0.055, gain: 0.16 * atten });
    }
  }

  /**
   * Short warm Fireball Spell cast whoosh.
   */
  function playFireballShoot(distance = 0) {
    const atten = distGain(distance, 24);
    if (atten <= 0.02) return;
    const p = randPitch(0.08);
    playNoiseBurst({ duration: 0.16, filterType: 'bandpass', freqStart: 880 * p, freqEnd: 260 * p, q: 1.1, gain: 0.32 * atten });
    playTone({ type: 'sine', freqStart: 195 * p, freqEnd: 82 * p, duration: 0.13, gain: 0.20 * atten });
  }

  /**
   * Short, controlled cave fireball explosion whump + crackle.
   */
  function playFireballExplosion(distance = 0) {
    const atten = distGain(distance, 42);
    if (atten <= 0.02) return;
    const p = randPitch(0.07);
    playTone({ type: 'sine', freqStart: 112 * p, freqEnd: 34 * p, duration: 0.34, gain: 0.50 * atten });
    playNoiseBurst({ duration: 0.36, filterType: 'lowpass', freqStart: 620 * p, freqEnd: 130 * p, q: 0.8, gain: 0.44 * atten });
    playNoiseBurst({ duration: 0.14, filterType: 'bandpass', freqStart: 1100 * p, freqEnd: 420 * p, q: 1.2, gain: 0.20 * atten, delay: 0.02 });
  }

  /**
   * Short dull impact thud on taking fall damage.
   */
  function playFallDamage() {
    const p = randPitch(0.06);
    playTone({ type: 'sine', freqStart: 118 * p, freqEnd: 44 * p, duration: 0.15, gain: 0.44 });
    playNoiseBurst({ duration: 0.11, filterType: 'lowpass', freqStart: 420 * p, freqEnd: 150 * p, q: 1.0, gain: 0.30 });
  }

  /**
   * Short subtle sting/thump on taking generic/fireball damage.
   */
  function playGenericDamage() {
    const p = randPitch(0.06);
    playTone({ type: 'triangle', freqStart: 230 * p, freqEnd: 105 * p, duration: 0.12, gain: 0.34 });
    playNoiseBurst({ duration: 0.08, filterType: 'bandpass', freqStart: 780 * p, freqEnd: 320 * p, q: 1.4, gain: 0.22 });
  }

  /**
   * Short gentle ascending golden chime for Holy Paladin's Healing Touch.
   */
  function playHeal(dist = 0) {
    const atten = distanceAtten(dist, 20);
    if (atten <= 0.02) return;
    const p = randPitch(0.03);
    playTone({ type: 'sine', freqStart: 520 * p, freqEnd: 660 * p, duration: 0.14, gain: 0.22 * atten });
    playTone({ type: 'triangle', freqStart: 780 * p, freqEnd: 1040 * p, duration: 0.20, gain: 0.15 * atten, delay: 0.05 });
  }

  /**
   * Crisp whip-zip snap when Royal Hunter fires the Grappling Hook.
   */
  function playGrappleShoot(dist = 0) {
    const atten = distanceAtten(dist, 26);
    if (atten <= 0.02) return;
    const p = randPitch(0.07);
    playNoiseBurst({ duration: 0.09, filterType: 'bandpass', freqStart: 1900 * p, freqEnd: 950 * p, q: 1.5, gain: 0.22 * atten });
    playTone({ type: 'triangle', freqStart: 420 * p, freqEnd: 880 * p, duration: 0.08, gain: 0.18 * atten });
  }

  /**
   * Sharp metallic piton clink when Grappling Hook latches into terrain.
   */
  function playGrappleLatch(dist = 0) {
    const atten = distanceAtten(dist, 28);
    if (atten <= 0.02) return;
    const p = randPitch(0.06);
    playTone({ type: 'triangle', freqStart: 1480 * p, freqEnd: 960 * p, duration: 0.08, gain: 0.24 * atten });
    playNoiseBurst({ duration: 0.045, filterType: 'highpass', freqStart: 2200 * p, freqEnd: 1400 * p, q: 1.2, gain: 0.16 * atten });
  }

  function getChestBuffers(ac) {
    if (chestOpenBuffer && chestCloseBuffer) {
      return { open: chestOpenBuffer, close: chestCloseBuffer };
    }
    const sr = ac.sampleRate;
    const dur = 0.36;
    const len = Math.floor(sr * dur);
    const openBuf = ac.createBuffer(1, len, sr);
    const closeBuf = ac.createBuffer(1, len, sr);
    const data = openBuf.getChannelData(0);
    const rev = closeBuf.getChannelData(0);

    // Procedural stick-slip creaky wooden hinge + subtle latch click
    let phase1 = 0;
    let phase2 = 0;
    let phase3 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;

      const latch = t < 0.028
        ? Math.sin(t * 2 * Math.PI * 195) * Math.exp(-t * 95) * 0.55
        : 0;

      const creakEnv = Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.04) / 0.90)));
      const slipRate = 18 + 22 * Math.sin(u * Math.PI * 1.4) + 9 * Math.sin(u * 29);
      const slipPulse = 0.52 + 0.48 * Math.pow(Math.max(0, Math.sin(t * 2 * Math.PI * slipRate)), 2);

      const f1 = 155 + u * 135 + Math.sin(u * 14) * 28;
      const f2 = f1 * 2.04;
      const f3 = f1 * 3.12;
      phase1 += (2 * Math.PI * f1) / sr;
      phase2 += (2 * Math.PI * f2) / sr;
      phase3 += (2 * Math.PI * f3) / sr;

      const woodHarm = (
        Math.sin(phase1) * 0.46 +
        Math.sin(phase2) * 0.30 +
        Math.sin(phase3) * 0.16
      );
      const grain = (Math.random() * 2 - 1) * 0.09;

      const sample = latch + (woodHarm + grain) * creakEnv * slipPulse * 0.62;
      data[i] = Math.max(-0.95, Math.min(0.95, sample));
    }

    // Exact sample-reversed audio buffer when closing the wooden chest!
    for (let i = 0; i < len; i++) {
      rev[i] = data[len - 1 - i];
    }

    chestOpenBuffer = openBuf;
    chestCloseBuffer = closeBuf;
    return { open: openBuf, close: closeBuf };
  }

  function playChestBuffer(isClose) {
    const ac = ensureContext();
    if (!ac) return;
    const bufs = getChestBuffers(ac);
    const src = ac.createBufferSource();
    src.buffer = isClose ? bufs.close : bufs.open;
    src.playbackRate.value = randPitch(0.03);

    const filter = ac.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = isClose ? 540 : 620;
    filter.Q.value = 0.85;

    const g = ac.createGain();
    g.gain.value = 0.78;

    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);
    src.start(ac.currentTime);
  }

  function playChestOpen() {
    playChestBuffer(false);
  }

  function playChestClose() {
    playChestBuffer(true);
  }

  /**
   * Short crisp bubbly pop SFX when picking up an item off the ground.
   */
  function playItemPop() {
    const p = randPitch(0.07);
    playTone({ type: 'sine', freqStart: 360 * p, freqEnd: 820 * p, duration: 0.068, gain: 0.30 });
    playTone({ type: 'triangle', freqStart: 540 * p, freqEnd: 1120 * p, duration: 0.055, gain: 0.14, delay: 0.015 });
  }

  return {
    playFootstep,
    playJump,
    playMaterialInteraction,
    playFireballShoot,
    playFireballExplosion,
    playFallDamage,
    playGenericDamage,
    playHeal,
    playGrappleShoot,
    playGrappleLatch,
    playChestOpen,
    playChestClose,
    playItemPop,
  };
}
