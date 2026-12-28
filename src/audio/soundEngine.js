// Procedural driving soundscape + FM 97.4 (streamed local audio).

const CHUNK_LENGTH = 40;
const WHEELBASE_M = 1.48;
const UPSHIFT_KMH = [42, 78, 115, 152, 188];
const DOWNSHIFT_KMH = [38, 73, 109, 145, 180];
// [minSpeed, maxSpeed, rpmFloor, rpmCeil] per gear 1..6 and OD
const GEAR_CURVE = [
  [0, 42, 0.12, 0.94],
  [38, 78, 0.38, 0.95],
  [73, 115, 0.43, 0.96],
  [109, 152, 0.47, 0.96],
  [145, 188, 0.51, 0.97],
  [180, 220, 0.55, 1.0],
  [220, 350, 0.72, 1.0]
];

const EMPTY_WEATHER = Object.freeze({
  rain: 0,
  wet: 0,
  wind: 0.05,
  snow: 0,
  thunder: 0
});

// Warm pentatonic frequencies for near-miss combo chimes (C5..E6)
const CHIME_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeWarmShaperCurve(drive = 2.4) {
  const n = 2048;
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

function createSeamlessNoiseBuffer(ctx, kind, seconds = 3, seed = 101) {
  const sr = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(sr * seconds));
  const fade = Math.min(Math.floor(sr * 0.08), Math.floor(length * 0.1));
  const total = length + fade;
  const raw = new Float32Array(total);
  const rng = makeRng(seed);

  if (kind === 'white') {
    for (let i = 0; i < total; i++) raw[i] = rng() * 2 - 1;
  } else if (kind === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < total; i++) {
      const w = rng() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    let last = 0;
    for (let i = 0; i < total; i++) {
      const w = rng() * 2 - 1;
      last = (last + 0.024 * w) / 1.024;
      raw[i] = last * 3.2;
    }
  }

  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);
  let peak = 0.001;
  for (let i = 0; i < length; i++) {
    let sample = raw[i];
    if (i < fade) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
      sample = raw[i] * w + raw[length + i] * (1 - w);
    }
    out[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }
  const gain = 0.86 / peak;
  for (let i = 0; i < length; i++) out[i] *= gain;
  return buffer;
}

function createBarrierImpulseResponse(ctx) {
  const sr = ctx.sampleRate;
  const duration = 0.68;
  const length = Math.max(1024, Math.floor(sr * duration));
  const ir = ctx.createBuffer(2, length, sr);
  const rng = makeRng(8087);

  // Early discrete reflections from parallel viaduct sound barriers
  const earlyL = [[0.011, 0.42], [0.022, 0.31], [0.035, 0.22], [0.051, 0.15]];
  const earlyR = [[0.013, 0.40], [0.025, 0.29], [0.039, 0.20], [0.056, 0.14]];

  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const white = rng() * 2 - 1;
      lp = lp * 0.62 + white * 0.38;
      const env = Math.exp(-t * 7.2) * (1 - Math.exp(-t * 85));
      data[i] = lp * env * 0.28;
    }
    const taps = ch === 0 ? earlyL : earlyR;
    for (let k = 0; k < taps.length; k++) {
      const idx = Math.floor(taps[k][0] * sr);
      if (idx > 0 && idx < length) data[idx] += taps[k][1];
    }
  }
  return ir;
}

function makePanner(ctx, panValue) {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(panValue, -1, 1);
    return p;
  }
  return ctx.createGain();
}

export function createSoundEngine(radio) {
  const AudioCtx =
    typeof globalThis !== 'undefined'
      ? globalThis.AudioContext || globalThis.webkitAudioContext || null
      : null;

  let ctx = null;
  let audioUnlocked = false;
  let audioMuted = false;
  let radioActive = false, radioPreview = false, tabHidden = false;
  let paused = false;
  let disposed = false;

  // Live mechanical state
  let gear = 1;
  let rpmNorm = 0.12;
  let prevSpeedKmh = 0;
  let prevThrottle = 0;
  let shiftDipTimer = 0;
  let burbleCooldown = 0;
  let simClock = 0;
  let jointInit = false;
  let lastDistanceS = 0;
  let lastShelter = 0;
  let lastJointIndex = 0;
  let nearMissSide = 1;
  let radioDuckUntil = 0;

  // Reusable DSP node references (allocated once in initGraph)
  let masterGain = null;
  let compressor = null;
  let dryBus = null;
  let reverbSend = null;
  let reverbWet = null;
  let convolver = null;
  let engineBus = null;
  let oscFund = null;
  let oscHarm = null;
  let oscSub = null;
  let engineLp = null;
  let engineFormant1 = null;
  let engineFormant2 = null;
  let engineGain = null;
  let intakeFilter = null;
  let intakeGain = null;
  let windFilter = null;
  let windGain = null;
  let turbo = null, turboGain = null, ramFilter = null, ramGain = null;
  const dodgeVoices = [];
  const checkpointVoices = [];
  let burnBus, furnace, jet, vent, ignitionBass, ignitionFlare, ventRelease;
  let whip, slingBody, slingAir, splash;
  let rampAir, rampTone, titanAir, titanSub, shutterSnap, shutterPing, landThump, vaultChime;
  let patrolOsc = null, patrolFilter = null, patrolGain = null;
  let rainFilter = null;
  let rainGain = null;
  let sprayFilter = null;
  let sprayGain = null;
  let gustFilter = null;
  let gustGain = null;
  let snowFilter = null;
  let snowGain = null;
  let radioDuckGain = null;
  let radioMasterGain = null;
  let radioVolGain, radioAnalyser, mediaSource;
  const spectrum = new Uint8Array(32);
  const unsubscribeRadio = radio.subscribe(syncRadioGain);

  let whiteBuf = null;
  let pinkBuf = null;
  let brownBuf = null;
  const loopingSources = [];

  function syncMasterGain() {
    if (!ctx || !masterGain || disposed) return;
    const now = ctx.currentTime;
    const target = audioMuted || paused || tabHidden || !audioUnlocked ? 0 : 0.78;
    masterGain.gain.setTargetAtTime(target, now, 0.03);
  }

  function syncRadioGain() {
    if (!ctx || !radioMasterGain || disposed) return;
    const now = ctx.currentTime;
    const allowed = audioUnlocked && !audioMuted && !tabHidden && (!paused || radioPreview);
    radioActive = radio.enabled && allowed;
    radioVolGain.gain.setTargetAtTime(radio.volume, now, .02);
    radioMasterGain.gain.setTargetAtTime(radioActive ? .28 : 0, now, .03);
    radio.setAllowed(allowed);
  }

  function makeLoop(buffer, dest) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(dest);
    src.start();
    loopingSources.push(src);
    return src;
  }

  // A filtered loop can act as either a continuous bed or a retriggerable transient.
  function loopVoice(buffer, type, hz, q, bus = burnBus) {
    const level = ctx.createGain();
    level.gain.value = 0;
    level.connect(bus);
    const source = buffer ? ctx.createBiquadFilter() : ctx.createOscillator();
    source.type = type;
    source.frequency.value = hz;
    source.connect(level);
    if (buffer) {
      source.Q.value = q;
      makeLoop(buffer, source);
    } else {
      source.start();
      loopingSources.push(source);
    }
    return { hz: source.frequency, gain: level.gain };
  }

  function initGraph() {
    if (ctx || !AudioCtx || disposed) return;
    ctx = new AudioCtx();

    whiteBuf = createSeamlessNoiseBuffer(ctx, 'white', 3, 131);
    pinkBuf = createSeamlessNoiseBuffer(ctx, 'pink', 3, 257);
    brownBuf = createSeamlessNoiseBuffer(ctx, 'brown', 3, 521);

    // Master output bus with soft limiter
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -8;
    compressor.knee.value = 14;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.14;
    compressor.connect(ctx.destination);

    masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(compressor);

    dryBus = ctx.createGain();
    dryBus.gain.value = 1;
    dryBus.connect(masterGain);

    // Procedural spatial reverb for curved acoustic barrier segments
    reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.85;
    convolver = ctx.createConvolver();
    convolver.buffer = createBarrierImpulseResponse(ctx);
    reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.06;
    reverbSend.connect(convolver);
    convolver.connect(reverbWet);
    reverbWet.connect(masterGain);

    // 1. Emerald Ghostfire 6-gear motorcycle synth
    engineBus = ctx.createGain();
    engineBus.gain.value = 1;
    engineBus.connect(dryBus);
    engineBus.connect(reverbSend);

    const oscMix = ctx.createGain();
    oscMix.gain.value = 0.5;

    const fundGain = ctx.createGain();
    fundGain.gain.value = 0.62;
    oscFund = ctx.createOscillator();
    oscFund.type = 'triangle';
    oscFund.frequency.value = 72;
    oscFund.connect(fundGain);
    fundGain.connect(oscMix);

    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.28;
    oscHarm = ctx.createOscillator();
    oscHarm.type = 'sine';
    oscHarm.frequency.value = 144;
    oscHarm.connect(harmGain);
    harmGain.connect(oscMix);

    const subGain = ctx.createGain();
    subGain.gain.value = 0.34;
    oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 36.2;
    oscSub.connect(subGain);
    subGain.connect(oscMix);

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeWarmShaperCurve(2.35);
    shaper.oversample = '2x';
    oscMix.connect(shaper);

    engineFormant1 = ctx.createBiquadFilter();
    engineFormant1.type = 'peaking';
    engineFormant1.frequency.value = 420;
    engineFormant1.Q.value = 2.0;
    engineFormant1.gain.value = 4.2;

    engineFormant2 = ctx.createBiquadFilter();
    engineFormant2.type = 'peaking';
    engineFormant2.frequency.value = 1050;
    engineFormant2.Q.value = 2.4;
    engineFormant2.gain.value = 2.6;

    engineLp = ctx.createBiquadFilter();
    engineLp.type = 'lowpass';
    engineLp.frequency.value = 640;
    engineLp.Q.value = 1.15;

    engineGain = ctx.createGain();
    engineGain.gain.value = 0.14;

    shaper.connect(engineFormant1);
    engineFormant1.connect(engineFormant2);
    engineFormant2.connect(engineLp);
    engineLp.connect(engineGain);
    engineGain.connect(engineBus);

    // Pink-noise intake & exhaust air breathing
    intakeFilter = ctx.createBiquadFilter();
    intakeFilter.type = 'bandpass';
    intakeFilter.frequency.value = 620;
    intakeFilter.Q.value = 1.25;
    intakeGain = ctx.createGain();
    intakeGain.gain.value = 0.015;
    intakeFilter.connect(intakeGain);
    intakeGain.connect(engineBus);
    makeLoop(pinkBuf, intakeFilter);

    oscFund.start();
    oscHarm.start();
    oscSub.start();
    loopingSources.push(oscFund, oscHarm, oscSub);

    // Continuous turbine and low shearing air; both fade out below OD.
    turbo = ctx.createOscillator();
    turbo.type = 'sine';
    turboGain = ctx.createGain();
    turboGain.gain.value = 0;
    turbo.connect(turboGain);
    turboGain.connect(engineBus);
    turbo.start(); loopingSources.push(turbo);
    ramFilter = ctx.createBiquadFilter();
    ramFilter.type = 'lowpass';
    ramFilter.Q.value = 2.2;
    ramGain = ctx.createGain();
    ramGain.gain.value = 0;
    ramFilter.connect(ramGain);
    ramGain.connect(dryBus);
    makeLoop(brownBuf, ramFilter);

    burnBus = ctx.createGain();
    burnBus.gain.value = 0;
    burnBus.connect(dryBus);
    furnace = loopVoice(brownBuf, 'lowpass', 122, 2.5);
    jet = loopVoice(pinkBuf, 'bandpass', 1550, .95);
    vent = loopVoice(whiteBuf, 'highpass', 3800, .8);
    ignitionBass = loopVoice(null, 'sine', 110);
    ignitionFlare = loopVoice(pinkBuf, 'bandpass', 840, .7);
    ventRelease = loopVoice(whiteBuf, 'bandpass', 4100, 1.2);

    // Independent of the overload gate; retrigger envelopes without creating nodes.
    whip = loopVoice(whiteBuf, 'bandpass', 4800, 1.55, dryBus);
    slingBody = loopVoice(null, 'triangle', 350, 0, dryBus);
    slingAir = loopVoice(null, 'sine', 700, 0, dryBus);
    splash = loopVoice(whiteBuf, 'bandpass', 1350, .65, dryBus);
    rampAir = loopVoice(pinkBuf, 'bandpass', 720, 1.15, dryBus);
    rampTone = loopVoice(null, 'triangle', 190, 0, dryBus);
    titanAir = loopVoice(pinkBuf, 'bandpass', 420, .85, dryBus);
    titanSub = loopVoice(null, 'sine', 92, 0, dryBus);
    shutterSnap = loopVoice(whiteBuf, 'highpass', 2400, 1.2, dryBus);
    shutterPing = loopVoice(null, 'sine', 3400, 0, dryBus);
    landThump = loopVoice(null, 'sine', 115, 0, dryBus);
    vaultChime = loopVoice(null, 'triangle', 660, 0, dryBus);

    // Preallocated filtered patrol siren (zero-GC, warm horn timbre, spatialized into reverb).
    patrolOsc = ctx.createOscillator();
    patrolOsc.type = 'triangle';
    patrolOsc.frequency.value = 660;
    patrolFilter = ctx.createBiquadFilter();
    patrolFilter.type = 'bandpass';
    patrolFilter.frequency.value = 1020;
    patrolFilter.Q.value = 2.1;
    patrolGain = ctx.createGain();
    patrolGain.gain.value = 0;
    patrolOsc.connect(patrolFilter);
    patrolFilter.connect(patrolGain);
    patrolGain.connect(dryBus);
    patrolGain.connect(reverbSend);
    patrolOsc.start();
    loopingSources.push(patrolOsc);

    // Two bell partials, a sub drop, three chord tones and a compressor sweep.
    for (let i = 0; i < 7; i++) {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = i === 1 || i === 3 ? 'triangle' : 'sine';
      g.gain.value = 0;
      osc.connect(g); g.connect(dryBus);
      if (i !== 2) g.connect(reverbSend);
      osc.start(); loopingSources.push(osc);
      dodgeVoices.push({ hz: osc.frequency, gain: g.gain });
    }

    // Reusable 3-note arcade arpeggio + dispatch bell shimmer voices for Express checkpoints (zero-GC).
    for (let i = 0; i < 4; i++) {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = i === 3 ? 'sine' : 'triangle';
      g.gain.value = 0;
      osc.connect(g); g.connect(dryBus); g.connect(reverbSend);
      osc.start(); loopingSources.push(osc);
      checkpointVoices.push({ hz: osc.frequency, gain: g.gain });
    }

    // 2. 6-weather ambient noise beds (all zero-alloc continuous loops)
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 360;
    windFilter.Q.value = 0.72;
    windGain = ctx.createGain();
    windGain.gain.value = 0.02;
    windFilter.connect(windGain);
    windGain.connect(dryBus);
    makeLoop(pinkBuf, windFilter);

    rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.value = 1950;
    rainFilter.Q.value = 0.65;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainFilter.connect(rainGain);
    rainGain.connect(dryBus);
    makeLoop(whiteBuf, rainFilter);

    sprayFilter = ctx.createBiquadFilter();
    sprayFilter.type = 'bandpass';
    sprayFilter.frequency.value = 1250;
    sprayFilter.Q.value = 1.1;
    sprayGain = ctx.createGain();
    sprayGain.gain.value = 0;
    sprayFilter.connect(sprayGain);
    sprayGain.connect(dryBus);
    sprayGain.connect(reverbSend);
    makeLoop(pinkBuf, sprayFilter);

    gustFilter = ctx.createBiquadFilter();
    gustFilter.type = 'bandpass';
    gustFilter.frequency.value = 460;
    gustFilter.Q.value = 5.4;
    gustGain = ctx.createGain();
    gustGain.gain.value = 0;
    gustFilter.connect(gustGain);
    gustGain.connect(dryBus);
    makeLoop(pinkBuf, gustFilter);

    snowFilter = ctx.createBiquadFilter();
    snowFilter.type = 'lowpass';
    snowFilter.frequency.value = 310;
    snowFilter.Q.value = 0.9;
    snowGain = ctx.createGain();
    snowGain.gain.value = 0;
    snowFilter.connect(snowGain);
    snowGain.connect(dryBus);
    makeLoop(brownBuf, snowFilter);

    radioDuckGain = ctx.createGain();
    radioDuckGain.gain.value = 1;
    radioMasterGain = ctx.createGain();
    radioMasterGain.gain.value = 0;
    radioVolGain = ctx.createGain();
    radioVolGain.gain.value = radio.volume;
    radioAnalyser = ctx.createAnalyser();
    radioAnalyser.fftSize = 64;
    mediaSource = ctx.createMediaElementSource(radio.audio);

    mediaSource.connect(radioDuckGain);
    radioDuckGain.connect(radioVolGain);
    radioVolGain.connect(radioAnalyser);
    radioAnalyser.connect(radioMasterGain);
    radioMasterGain.connect(compressor);

    ctx.onstatechange = () => {
      if (!ctx || disposed) return;
      audioUnlocked = ctx.state === 'running';
      syncMasterGain();
      syncRadioGain();
    };
    if (ctx.state === 'running') {
      audioUnlocked = true;
      syncMasterGain();
      syncRadioGain();
    }
  }

  function unlock() {
    if (disposed || !AudioCtx) return false;
    const blockedByAutoplay =
      typeof navigator !== 'undefined' &&
      navigator.userActivation &&
      !navigator.userActivation.isActive;
    if (blockedByAutoplay && !ctx) return false;
    if (!ctx) initGraph();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      if (!blockedByAutoplay) {
        ctx.resume().then(() => {
          if (!ctx || disposed) return;
          audioUnlocked = ctx.state === 'running';
          syncMasterGain();
          syncRadioGain();
        }).catch(() => {});
      }
    } else if (ctx.state === 'running') {
      audioUnlocked = true;
      syncMasterGain();
      syncRadioGain();
    }
    return audioUnlocked;
  }

  function canEmit() {
    return !!(ctx && audioUnlocked && !audioMuted && !paused && !tabHidden && !disposed);
  }

  function triggerWheelThump(atTime, isRear, intensity) {
    if (!ctx || !dryBus) return;
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    const startHz = isRear ? 64 : 74;
    const endHz = isRear ? 38 : 44;
    osc.frequency.setValueAtTime(startHz, atTime);
    osc.frequency.exponentialRampToValueAtTime(endHz, atTime + 0.068);
    oscGain.gain.setValueAtTime(0.0001, atTime);
    oscGain.gain.linearRampToValueAtTime(0.18 * intensity, atTime + 0.004);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, atTime + 0.078);
    osc.connect(oscGain);
    oscGain.connect(dryBus);
    oscGain.connect(reverbSend);
    osc.start(atTime);
    osc.stop(atTime + 0.085);

    // Subtle rubber/metal seam slap
    const noise = ctx.createBufferSource();
    noise.buffer = brownBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isRear ? 155 : 190, atTime);
    bp.Q.value = 1.6;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, atTime);
    nGain.gain.linearRampToValueAtTime(0.11 * intensity, atTime + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.0001, atTime + 0.042);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(dryBus);
    nGain.connect(reverbSend);
    noise.start(atTime, (simClock * 0.73) % 2.2, 0.05);
  }

  function triggerDecelBurble() {
    if (!canEmit()) return;
    const now = ctx.currentTime + 0.004;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const base = 86 + ((simClock * 37) % 22);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.058);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.075, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    osc.connect(g);
    g.connect(engineBus);
    osc.start(now);
    osc.stop(now + 0.072);
  }

  function updateGearAndRpm(speedKmh, throttle, braking, crashing) {
    if (crashing) {
      gear = 1;
      rpmNorm = 0;
      return;
    }
    const prevGear = gear;
    if (speedKmh > 220) gear = 7;
    else if (gear === 7) gear = 6;
    while (gear < 6 && speedKmh >= UPSHIFT_KMH[gear - 1]) gear++;
    while (gear > 1 && speedKmh < DOWNSHIFT_KMH[gear - 2]) gear--;
    if (gear > prevGear) shiftDipTimer = 0.055;

    const curve = GEAR_CURVE[gear - 1];
    const ratio = clamp((speedKmh - curve[0]) / (curve[1] - curve[0]), 0, 1);
    const loadBias = throttle > 0.5 ? 0.025 : braking > 0.5 ? -0.02 : 0;
    rpmNorm = clamp(curve[2] + (curve[3] - curve[2]) * ratio + loadBias, 0, 1);
  }

  // Zero per-frame heap allocation in steady update()
  function update(dt, state) {
    if (disposed) return;
    const safeDt = dt > 0 && Number.isFinite(dt) ? (dt < 0.25 ? dt : 0.25) : 0;
    simClock += safeDt;

    const s = state || null;
    const rawSpeed = s && Number.isFinite(s.speedKmh) ? s.speedKmh : 0;
    const speedKmh = clamp(rawSpeed, 0, 1200);
    const airborne = !!(s && s.airborne);
    const throttle = s && s.throttle ? 1 : 0;
    const braking = s && s.braking ? 1 : 0;
    const crashing = !!(s && s.crashing);
    const sectionTheme = s && s.sectionTheme ? s.sectionTheme : 'open';
    lastShelter = Number.isFinite(s?.shelter) ? clamp(s.shelter, 0, 1) : 0;
    const w = (s && s.weather) || EMPTY_WEATHER;
    const distanceS = s && Number.isFinite(s.distanceS) ? s.distanceS : lastDistanceS;

    updateGearAndRpm(speedKmh, throttle, braking, crashing);
    if (shiftDipTimer > 0) shiftDipTimer = shiftDipTimer > safeDt ? shiftDipTimer - safeDt : 0;
    if (burbleCooldown > 0) burbleCooldown = burbleCooldown > safeDt ? burbleCooldown - safeDt : 0;

    // 40m viaduct expansion joint tracking
    const currJoint = Math.floor(distanceS / CHUNK_LENGTH);
    if (!jointInit) {
      jointInit = true;
      lastJointIndex = currJoint;
      lastDistanceS = distanceS;
    } else {
      const deltaS = distanceS - lastDistanceS;
      if (deltaS > 0 && deltaS < 25 && currJoint > lastJointIndex) {
        if (!crashing && speedKmh > 15 && canEmit()) {
          const t0 = ctx.currentTime + 0.004;
          const speedMps = speedKmh / 3.6;
          const rearDelay = clamp(WHEELBASE_M / speedMps, 0.018, 0.42);
          const intensity = 0.36 + 0.64 * clamp(speedKmh / 190, 0, 1);
          triggerWheelThump(t0, false, intensity);
          triggerWheelThump(t0 + rearDelay, true, intensity * 0.92);
        }
      }
      lastJointIndex = currJoint;
      lastDistanceS = distanceS;
    }

    // High-speed throttle lift-off / braking exhaust decel burble
    const decelLift = prevThrottle > 0.5 && throttle < 0.5 && speedKmh > 95;
    const decelBrake = braking > 0.5 && speedKmh > 95 && speedKmh < prevSpeedKmh - 0.1;
    if (!crashing && burbleCooldown <= 0 && (decelLift || decelBrake)) {
      const gate = Math.sin(simClock * 17.3 + distanceS * 0.13);
      if (decelLift || gate > 0.52) {
        triggerDecelBurble();
        burbleCooldown = 0.24 + (0.28 * (0.5 + 0.5 * Math.cos(simClock * 9.1)));
      }
    }
    prevSpeedKmh = speedKmh;
    prevThrottle = throttle;

    if (!ctx) return;

    const now = ctx.currentTime;
    const speedNorm = Math.min(1, speedKmh / 220);
    const od = crashing ? 0 : clamp((rawSpeed - 220) / 130, 0, 1);
    const extra = 1 - Math.exp(-Math.max(0, speedKmh - 350) / 310);
    const burn = !paused && !crashing && s?.overload ? 1 : 0;
    const thrust = !paused && !crashing && !burn && s?.overloadThrust ? 1 : 0;
    const extreme = burn && s.overloadExtreme ? 1 : 0;
    const release = (burn || thrust) && s.overloadBraking ? 1 : 0;
    burnBus.gain.setTargetAtTime(burn || thrust ? 1 : 0, now, (burn || thrust) ? .008 : .025);
    furnace.hz.setTargetAtTime(105 + extreme * 53 + throttle * 27, now, .045);
    furnace.gain.setTargetAtTime(burn * .32 + extreme * .11, now, .025);
    jet.hz.setTargetAtTime(1100 + speedNorm * 680 + extreme * 830 + extra * 280 + thrust * 320, now, .045);
    jet.gain.setTargetAtTime(burn * .28 + extreme * .12 + thrust * .13 - release * (burn ? .17 : .06), now, .025);
    vent.gain.setTargetAtTime(release * (burn ? .095 : .065), now, .02);
    turbo.frequency.setTargetAtTime(840 + od * (870 + 165 * throttle) + 28 * rpmNorm + 320 * extra, now, .085);
    turboGain.gain.setTargetAtTime(od * (.018 + .009 * throttle), now, .065);
    ramFilter.frequency.setTargetAtTime(160 + od * 360, now, .08);
    ramGain.gain.setTargetAtTime(.24 * od, now, .09);

    // 1. Update motorcycle oscillators & exhaust formants
    const idlePulse = speedKmh < 3 ? Math.sin(simClock * 22) * 1.4 : 0;
    const fundHz = 54 + rpmNorm * 166 + idlePulse;
    oscFund.frequency.setTargetAtTime(fundHz * (airborne ? .965 : 1), now, 0.042);
    oscHarm.frequency.setTargetAtTime(fundHz * 2.0, now, 0.042);
    oscSub.frequency.setTargetAtTime(fundHz * 0.502, now, 0.045);

    engineFormant1.frequency.setTargetAtTime(340 + rpmNorm * 340, now, 0.06);
    engineFormant2.frequency.setTargetAtTime(920 + rpmNorm * 720, now, 0.06);
    engineLp.frequency.setTargetAtTime(280 + rpmNorm * 1850 + throttle * 420, now, 0.05);

    const shiftCut = shiftDipTimer > 0 ? 0.58 : 1.0;
    const targetEngineGain = crashing
      ? 0.0
      : (0.095 + rpmNorm * 0.115 + throttle * 0.038 + speedNorm * 0.03) * shiftCut;
    engineGain.gain.setTargetAtTime(targetEngineGain, now, crashing ? 0.1 : 0.045);

    intakeFilter.frequency.setTargetAtTime(420 + rpmNorm * 1420, now, 0.06);
    intakeGain.gain.setTargetAtTime(
      crashing ? 0 : 0.012 + rpmNorm * 0.055 + throttle * 0.032,
      now,
      0.06
    );

    // 2. Smooth the change of acoustic space independently of frame rate.
    const targetWet =
      sectionTheme === 'bayTunnel' ? 0.68 : sectionTheme === 'spiralRamp' ? 0.30 :
      sectionTheme === 'barrier' ? 0.42 : sectionTheme === 'cableBridge' ? 0.12 : 0.06;
    reverbWet.gain.setTargetAtTime(targetWet, now, 0.24);

    // 3. Weather ambience & patrol siren modulation (zero alloc)
    const exposure = 1 - 0.75 * lastShelter;
    const patrol = clamp(Number(s?.patrolProximity) || 0, 0, 1);
    const patrolRel = clamp(Number(s?.patrolRelSpeed) || 0, -180, 180);
    if (patrolGain && patrolOsc && ctx) {
      if (patrol > .02 && !crashing && canEmit()) {
        const twoTone = Math.sin(simClock * 6.8) >= 0 ? 790 : 620;
        const sirenHz = clamp(twoTone + patrolRel * .16, 480, 980);
        patrolOsc.frequency.setTargetAtTime(sirenHz, now, .042);
        patrolFilter.frequency.setTargetAtTime(920 + patrol * 420, now, .06);
        patrolGain.gain.setTargetAtTime(patrol * patrol * .045 * exposure, now, .10);
      } else {
        patrolGain.gain.setTargetAtTime(0, now, .14);
      }
    }
    const windVal = clamp(w.wind || 0, 0, 1);
    const rainVal = clamp(w.rain || 0, 0, 1);
    const wetVal = clamp(w.wet || 0, 0, 1);
    const snowVal = clamp(w.snow || 0, 0, 1);
    const thunderVal = clamp(w.thunder || 0, 0, 1);
    const gustVal = Math.max(thunderVal, snowVal * windVal);
    const draft = clamp(s?.draftCharge || 0, 0, 1);
    const crosswind = clamp(s?.crosswindStrength || 0, 0, 1);
    const gust = 0.5 + 0.5 * Math.sin(simClock * 0.72 + Math.sin(simClock * 0.27));

    const windIntensity = clamp(speedNorm * 0.78 + windVal * 0.52, 0, 1.25);
    windFilter.frequency.setTargetAtTime(
      (230 + speedNorm * 780 + windVal * 320 + gust * 110 + draft * 650) * exposure,
      now,
      0.12
    );
    windFilter.Q.setTargetAtTime(.72 + draft * 1.35, now, .09);
    windGain.gain.setTargetAtTime((0.018 + windIntensity * 0.135 + draft * .026) * exposure, now, 0.12);

    const downpour = thunderVal * (0.76 + 0.24 * gust);
    rainFilter.frequency.setTargetAtTime((1450 + rainVal * 780 + windVal * 380 + downpour * 2450) * exposure, now, 0.14);
    rainGain.gain.setTargetAtTime(rainVal * (0.083 + windVal * 0.04 + downpour * 0.055) * exposure, now, 0.14);

    const sprayAmount = crashing ? 0 : wetVal * clamp(speedKmh / 150, 0, 1.15);
    sprayFilter.frequency.setTargetAtTime(860 + speedNorm * 1240, now, 0.1);
    sprayGain.gain.setTargetAtTime(sprayAmount * 0.115 * exposure, now, 0.1);

    gustFilter.frequency.setTargetAtTime(340 + gust * (310 + 250 * thunderVal) + speedNorm * 140, now, 0.18);
    gustGain.gain.setTargetAtTime((gustVal * (0.062 + gust * (0.068 + thunderVal * 0.05)) + .055 * crosswind) * exposure, now, 0.16);

    snowFilter.frequency.setTargetAtTime(370 + windVal * 350 + gust * 440 + speedNorm * 190, now, 0.18);
    snowGain.gain.setTargetAtTime(snowVal * (0.093 + gust * 0.057) * exposure, now, 0.16);

  }

  function playShutter() {
    if (!canEmit() || !shutterSnap) return;
    const at = ctx.currentTime + .004;
    // Crisp mechanical shutter snap + subtle camera flash capacitor chime (zero-GC).
    sweep(shutterSnap, at, 3600, 1450, .28, .003, .032);
    sweep(shutterPing, at + .018, 2950, 4200, .036, .005, .095);
  }
  function playTitanWhoosh() {
    if (!canEmit() || !titanAir) return;
    const at = ctx.currentTime + .004;
    // Deep double-decker aerodynamic pressure wall + low air rush (dedicated dryBus voices).
    sweep(titanSub, at, 88, 30, .28, .016, .42);
    sweep(titanAir, at, 220, 740, .26, .032, .36);
  }
  function playRampLaunch() {
    if (!canEmit() || !rampAir) return;
    const at = ctx.currentTime + .004;
    // Tactile spring lift + upward aerodynamic burst routed through dryBus (works outside Overload!).
    sweep(rampTone, at, 175, 680, .14, .012, .22);
    sweep(rampAir, at, 480, 2100, .30, .018, .30);
  }
  function playJumpLand(vaults = 0) {
    if (!canEmit() || !landThump) return;
    const at = ctx.currentTime + .004;
    sweep(landThump, at, 118, 36, .28, .006, .24);
    if (vaults > 0 && vaultChime) {
      const root = 587.33 * Math.pow(1.12246, Math.min(vaults - 1, 4));
      sweep(vaultChime, at + .02, root, root * 1.498, .085, .008, .22);
    }
  }

  // Audio time keeps advancing while driving is frozen for a player preview.
  function tickRadio() {
    if (!ctx || disposed) return spectrum;
    const now = ctx.currentTime;
    if (radioDuckUntil && now >= radioDuckUntil) {
      radioDuckGain.gain.setTargetAtTime(1.0, now, 0.28);
      radioDuckUntil = 0;
    }

    if (radioActive && radio.volume > 0 && !radio.audio.paused) {
      radioAnalyser.getByteFrequencyData(spectrum);
    } else {
      for (let i = 0; i < spectrum.length; i++) spectrum[i] *= .8;
    }
    return spectrum;
  }

  function playThunder(zone = 1) {
    if (!canEmit()) return;
    const now = ctx.currentTime + 0.01;
    const z = clamp(Math.trunc(zone), 0, 2);
    const panVal = (z - 1) * 0.65;
    const pan = makePanner(ctx, panVal);
    const exposure = 1 - .75 * lastShelter;
    const roof = ctx.createBiquadFilter(), level = ctx.createGain();
    roof.type = 'lowpass';
    roof.frequency.value = 16000 * exposure * exposure;
    level.gain.value = exposure;
    pan.connect(roof); roof.connect(level); level.connect(masterGain);

    // Phase 1: Sharp electric crack (primary + secondary fork)
    const crack = ctx.createBufferSource();
    crack.buffer = whiteBuf;
    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(1600, now);
    crackFilter.frequency.exponentialRampToValueAtTime(360, now + 0.34);
    crackFilter.Q.value = 0.85;
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.0001, now);
    crackGain.gain.linearRampToValueAtTime(0.46, now + 0.008);
    crackGain.gain.exponentialRampToValueAtTime(0.05, now + 0.14);
    crackGain.gain.linearRampToValueAtTime(0.28, now + 0.185);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    crack.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(pan);
    crack.start(now, (simClock * 0.47) % 2.1, 0.45);

    // Phase 2: Deep rolling sky rumble
    const rumble = ctx.createBufferSource();
    rumble.buffer = brownBuf;
    rumble.loop = true;
    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.setValueAtTime(175, now + 0.04);
    rumbleLp.frequency.exponentialRampToValueAtTime(54, now + 3.1);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.0001, now + 0.03);
    rumbleGain.gain.linearRampToValueAtTime(0.56, now + 0.18);
    rumbleGain.gain.linearRampToValueAtTime(0.32, now + 0.85);
    rumbleGain.gain.linearRampToValueAtTime(0.42, now + 1.35);
    rumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.25);
    rumble.connect(rumbleLp);
    rumbleLp.connect(rumbleGain);
    rumbleGain.connect(pan);
    rumble.start(now + 0.03, (simClock * 0.31) % 2.0, 3.3);

    // Sub-bass body
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(56, now + 0.04);
    sub.frequency.exponentialRampToValueAtTime(31, now + 2.4);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now + 0.04);
    subGain.gain.linearRampToValueAtTime(0.24, now + 0.14);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.5);
    sub.connect(subGain);
    subGain.connect(pan);
    sub.start(now + 0.04);
    sub.stop(now + 2.55);
  }

  function playSlingshot() {
    if (!canEmit()) return;
    const at = ctx.currentTime + .004;
    sweep(whip, at, 4800, 570, .41, .012, .19);
    sweep(slingBody, at, 350, 910, .066, .054, .22);
    sweep(slingAir, at, 700, 1820, .033, .067, .22);
  }

  function playPuddleSplash() {
    if (!canEmit()) return;
    sweep(splash, ctx.currentTime + .004, 1350, 5700, .34, .016, .18);
  }

  function playOverloadThrust() {
    if (!canEmit()) return;
    const at = ctx.currentTime + .004;
    burnBus.gain.setTargetAtTime(1, ctx.currentTime, .005);
    sweep(ignitionFlare, at, 2800, 720, .34, .016, .28);
  }

  function playOverloadIgnite(extreme) {
    if (!canEmit()) return;
    const at = ctx.currentTime + .004;
    burnBus.gain.setTargetAtTime(1, ctx.currentTime, .005);
    sweep(ignitionBass, at, extreme ? 155 : 112, 30, extreme ? .46 : .35, .008, .3);
    sweep(ignitionFlare, at, extreme ? 4600 : 3150, 380, .76, .02, .42);
  }

  function playOverloadBrake() {
    if (!canEmit()) return;
    sweep(ventRelease, ctx.currentTime + .004, 6200, 950, .37, .012, .36);
  }

  function sweep(voice, at, from, to, peak, attack, duration) {
    const { hz, gain } = voice;
    hz.cancelScheduledValues(at);
    hz.setValueAtTime(from, at);
    hz.exponentialRampToValueAtTime(to, at + duration);
    gain.cancelScheduledValues(at);
    gain.setValueAtTime(.0001, at);
    gain.linearRampToValueAtTime(peak, at + attack);
    gain.exponentialRampToValueAtTime(.0001, at + duration);
    gain.linearRampToValueAtTime(0, at + duration + .005);
  }

  function playDodge(tier = 'safe') {
    if (!canEmit()) return;
    const at = ctx.currentTime + .004, root = tier === 'close' ? 880 : 659.25;
    sweep(dodgeVoices[0], at, root, root * 1.03, .10, .006, .23);
    sweep(dodgeVoices[1], at + .043, root * 1.5, root * 1.53, .055, .005, .18);
  }

  function playCheckpoint(stars = 5) {
    if (!canEmit() || checkpointVoices.length < 4) return;
    const s = clamp(Math.round(Number(stars) || 3), 3, 5);
    const at = ctx.currentTime + .004;
    const root = s >= 5 ? 659.25 : s === 4 ? 587.33 : 523.25;
    const third = root * 1.2599;
    const fifth = root * 1.4983;
    const bell = root * (s >= 5 ? 3.0 : 2.0);
    sweep(checkpointVoices[0], at, root, root * 1.008, .13, .008, .24);
    sweep(checkpointVoices[1], at + .072, third, third * 1.008, .135, .008, .28);
    sweep(checkpointVoices[2], at + .144, fifth, fifth * 1.012, .145, .01, .42);
    sweep(checkpointVoices[3], at + .20, bell, bell * (s >= 5 ? 1.02 : 1.005), s >= 5 ? .095 : .065, .006, s >= 5 ? .56 : .38);
  }

  function playBeatSync(streak = 1) {
    if (!canEmit()) return;
    const now = ctx.currentTime + .004;
    const idx = clamp((Math.trunc(streak) || 1) - 1, 0, CHIME_SCALE.length - 1);
    const root = CHIME_SCALE[idx], fifth = root * 1.4983;
    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      const start = now + i * .012;
      osc.type = i ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(i ? fifth : root, start);
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.linearRampToValueAtTime(i ? .035 : .052, start + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, start + .14);
      osc.connect(gain); gain.connect(dryBus);
      osc.start(start); osc.stop(start + .15);
    }
  }

  function playExtremeDodge(stacks = 0) {
    if (!canEmit()) return;
    const at = ctx.currentTime + .004, od = clamp(stacks, 0, 13) / 13;
    const root = 440 * (1 + .5 * od);
    sweep(dodgeVoices[2], at, 103, 18, .34, .006, .31);
    sweep(dodgeVoices[3], at + .012, root, root * 1.10, .105, .012, .46);
    sweep(dodgeVoices[4], at + .049, root * 1.25, root * 1.375, .082, .01, .43);
    sweep(dodgeVoices[5], at + .083, root * 1.5, root * 1.65, .072, .009, .52);
    sweep(dodgeVoices[6], at, 360, 1930 + od * 680, .048, .13, .40);
  }

  function playNearMiss(relSpeedKmh = 60, combo = 1) {
    if (!canEmit()) return;
    const now = ctx.currentTime + 0.004;
    const intensity = clamp((Number(relSpeedKmh) || 50) / 110, 0.35, 1.25);
    nearMissSide = -nearMissSide;

    // 1. Stereo Doppler bandpass whoosh
    const src = ctx.createBufferSource();
    src.buffer = pinkBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1250 + intensity * 850, now);
    bp.frequency.exponentialRampToValueAtTime(210, now + 0.32);
    bp.Q.value = 1.9;
    const pan = makePanner(ctx, nearMissSide * 0.55);
    if (pan.pan) {
      pan.pan.setValueAtTime(nearMissSide * 0.55, now);
      pan.pan.linearRampToValueAtTime(-nearMissSide * 0.45, now + 0.32);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.26 * intensity, now + 0.055);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    pan.connect(dryBus);
    pan.connect(reverbSend);
    src.start(now, (simClock * 0.89) % 2.1, 0.36);

    // 2. Clean pentatonic combo chord ping
    const idx = clamp((Math.trunc(combo) || 1) - 1, 0, CHIME_SCALE.length - 1);
    const root = CHIME_SCALE[idx];
    const fifth = root * 1.4983;
    const chimePan = makePanner(ctx, nearMissSide * 0.2);
    chimePan.connect(dryBus);

    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator();
      const cg = ctx.createGain();
      const start = now + i * 0.032;
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(i === 0 ? root : fifth, start);
      cg.gain.setValueAtTime(0.0001, start);
      cg.gain.linearRampToValueAtTime(i === 0 ? 0.12 : 0.065, start + 0.012);
      cg.gain.exponentialRampToValueAtTime(0.0001, start + 0.38);
      osc.connect(cg);
      cg.connect(chimePan);
      osc.start(start);
      osc.stop(start + 0.4);
    }
  }

  function playLaneChange(dir = 1) {
    if (!canEmit()) return;
    const now = ctx.currentTime + 0.003;
    const side = dir < 0 ? -0.36 : 0.36;
    const src = ctx.createBufferSource();
    src.buffer = pinkBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(480, now);
    bp.frequency.exponentialRampToValueAtTime(980, now + 0.13);
    bp.Q.value = 1.5;
    const pan = makePanner(ctx, side);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    pan.connect(dryBus);
    src.start(now, (simClock * 1.13) % 2.4, 0.16);
  }

  function playExplosion() {
    if (!canEmit()) return;
    const now = ctx.currentTime + 0.004;

    // Duck radio immediately so crash impact hits cleanly
    if (radioDuckGain) {
      radioDuckGain.gain.setTargetAtTime(0.14, now, 0.02);
      radioDuckUntil = now + 2.05;
    }

    // 1. Sub-bass chest punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.58);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.62, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    sub.connect(subGain);
    subGain.connect(dryBus);
    sub.start(now);
    sub.stop(now + 0.76);

    // 2. Fireball roar (brown noise lowpass sweep)
    const roar = ctx.createBufferSource();
    roar.buffer = brownBuf;
    const roarLp = ctx.createBiquadFilter();
    roarLp.type = 'lowpass';
    roarLp.frequency.setValueAtTime(760, now);
    roarLp.frequency.exponentialRampToValueAtTime(95, now + 1.28);
    const roarGain = ctx.createGain();
    roarGain.gain.setValueAtTime(0.0001, now);
    roarGain.gain.linearRampToValueAtTime(0.54, now + 0.015);
    roarGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.32);
    roar.connect(roarLp);
    roarLp.connect(roarGain);
    roarGain.connect(dryBus);
    roarGain.connect(reverbSend);
    roar.start(now, 0.1, 1.38);

    // 3. Metallic/asphalt debris scatter
    const debris = ctx.createBufferSource();
    debris.buffer = whiteBuf;
    const debrisBp = ctx.createBiquadFilter();
    debrisBp.type = 'bandpass';
    debrisBp.frequency.setValueAtTime(1850, now);
    debrisBp.frequency.exponentialRampToValueAtTime(520, now + 0.65);
    debrisBp.Q.value = 1.05;
    const debrisGain = ctx.createGain();
    debrisGain.gain.setValueAtTime(0.0001, now);
    debrisGain.gain.linearRampToValueAtTime(0.28, now + 0.012);
    debrisGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
    debris.connect(debrisBp);
    debrisBp.connect(debrisGain);
    debrisGain.connect(dryBus);
    debrisGain.connect(reverbSend);
    debris.start(now, 0.25, 0.72);
  }

  function setMuted(muted) {
    audioMuted = !!muted;
    syncMasterGain();
    syncRadioGain();
  }

  function isMuted() {
    return audioMuted;
  }

  function setPaused(value, preview = false, hidden = false) {
    paused = !!value;
    radioPreview = preview;
    tabHidden = hidden;
    if (paused && ctx && !disposed) {
      if (burnBus) burnBus.gain.setTargetAtTime(0, ctx.currentTime, .015);
      if (patrolGain) patrolGain.gain.setTargetAtTime(0, ctx.currentTime, .02);
    }
    syncMasterGain();
    syncRadioGain();
  }

  function getState(out = {}) {
    out.audioUnlocked = audioUnlocked;
    out.audioMuted = audioMuted;
    out.radioEnabled = radio.enabled;
    out.radioPreview = radioPreview;
    out.radioVolume = radio.volume;
    out.gear = gear;
    out.rpmNorm = rpmNorm;
    return out;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    audioUnlocked = false;
    unsubscribeRadio();
    radio.setAllowed(false);
    for (const node of [mediaSource, radioDuckGain, radioVolGain, radioAnalyser, radioMasterGain]) node?.disconnect();
    for (let i = 0; i < loopingSources.length; i++) {
      try {
        loopingSources[i].stop();
      } catch {
        // Ignore already-stopped nodes during teardown
      }
    }
    loopingSources.length = 0;
    dodgeVoices.length = 0;
    checkpointVoices.length = 0;
    whip = slingBody = slingAir = splash = null;
    rampAir = rampTone = titanAir = titanSub = shutterSnap = shutterPing = landThump = vaultChime = null;
    patrolOsc = patrolFilter = patrolGain = null;
    burnBus = null;
    if (masterGain) {
      try {
        masterGain.disconnect();
      } catch {}
    }
    if (ctx) {
      const closing = ctx;
      closing.onstatechange = null;
      ctx = null;
      try {
        const p = closing.close();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    }
  }

  return {
    unlock,
    setMuted,
    isMuted,
    tickRadio,
    setPaused,
    update,
    playThunder,
    playShutter, playTitanWhoosh, playRampLaunch, playJumpLand,
    playSlingshot, playPuddleSplash,
    playDodge,
    playCheckpoint,
    playExtremeDodge,
    playOverloadIgnite, playOverloadThrust, playOverloadBrake,
    playNearMiss,
    playBeatSync,
    playLaneChange,
    playExplosion,
    getState,
    dispose
  };
}
