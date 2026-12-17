const MISS = [
  {at: 0, length: 0.084, volume: 0.19, fromHz: 515, toHz: 385,
    noise: 0.12, attackTime: 0.002, falloff: 5},
  {at: 0, length: 0.026, volume: 0.075, fromHz: 965, toHz: 680,
    noise: 0.28, attackTime: 0.001, falloff: 4}
];

const FINISH = [
  {at: 0, length: 0.11, volume: 0.38, fromHz: 640, toHz: 100, noise: 0.42},
  {at: 0.044, length: 0.20, volume: 0.27, fromHz: 940, toHz: 4800, noise: 0.72},
  {at: 0.133, length: 0.17, volume: 0.25, fromHz: 5700, toHz: 1150, noise: 0.66},
  {at: 0.23, length: 0.23, volume: 0.16, fromHz: 3200, toHz: 790, noise: 0.9}
];

const PERFECT = [
  ...FINISH,
  {at: 0.18, length: 0.17, volume: 0.36, fromHz: 270, toHz: 88, noise: 0.56},
  {at: 0.245, length: 0.23, volume: 0.32, fromHz: 3250, toHz: 7300, noise: 0.66},
  {at: 0.32, length: 0.185, volume: 0.28, fromHz: 7000, toHz: 2400, noise: 0.68},
  {at: 0.398, length: 0.23, volume: 0.22, fromHz: 4700, toHz: 670, noise: 0.91}
];

function correctBursts(strength, accent) {
  // ひとつの打音に、ガラスの高い響きを重ねる。節目ではその余韻を伸ばす。
  const bursts = [
    {at: 0, length: 0.026, volume: 0.092, fromHz: 1050, toHz: 620,
      noise: 0.29, attackTime: 0.001, falloff: 4},
    {at: 0, length: 0.08 + strength * 0.001 + accent * 0.023, volume: 0.22 + strength * 0.001,
      fromHz: 1750 + strength * 10, toHz: 1540 + strength * 9,
      noise: 0.045, attackTime: 0.0018, falloff: 3},
    {at: 0, length: 0.048 + strength * 0.001 + accent * 0.043, volume: 0.085 + accent * 0.018,
      fromHz: 2870 + strength * 26, toHz: 2550 + strength * 19,
      noise: 0.055, attackTime: 0.0015, falloff: 3.4}
  ];
  if (accent) bursts.push(
    {at: 0, length: 0.052 + accent * 0.047, volume: 0.027 + accent * 0.012,
      fromHz: 4670, toHz: 3950, noise: 0.08, attackTime: 0.003, falloff: 3.8}
  );
  return bursts;
}

function mixBurst(samples, sampleRate, {
  at, length, volume, fromHz, toHz, noise, attackTime = 0.003, falloff = 2
}) {
  const first = Math.floor(at * sampleRate);
  const frames = Math.min(Math.floor(length * sampleRate), samples.length - first);
  const sweep = (toHz / fromHz) ** (1 / frames);
  const brightness = Math.min(0.9, Math.max(fromHz, toHz) / 6000);
  let phase = 0;
  let frequency = fromHz;
  let softNoise = 0;
  for (let frame = 0; frame < frames; frame++) {
    const whiteNoise = 2 * Math.random() - 1;
    softNoise += (whiteNoise - softNoise) * 0.12;
    const hiss = softNoise + (whiteNoise - softNoise) * brightness;
    const wave = (1 - noise) * Math.sin(phase) + noise * hiss;
    const attack = Math.min(1, frame / (sampleRate * attackTime));
    const decay = (1 - frame / frames) ** falloff;
    samples[first + frame] += wave * volume * attack * decay;
    phase += 2 * Math.PI * frequency / sampleRate;
    frequency *= sweep;
  }
}

export function audioSession(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch {
    // 対応しないブラウザでは通常の WebAudio を使う。
  }
}

export function createSound() {
  let audio;
  const effects = new Map();
  const playing = new Set();

  function init() {
    try {
      const Audio = globalThis.window?.AudioContext || globalThis.window?.webkitAudioContext;
      if (!audio && Audio) audio = new Audio();
      if (audio?.state === 'suspended') audio.resume().catch(() => {});
      return audio;
    } catch {
      // オーディオ機能が使えない環境でもゲームを続ける。
    }
  }

  function track(source, duration) {
    const disconnect = () => {
      playing.delete(source);
      source.disconnect();
    };
    source.onended = disconnect;
    try {
      source.connect(audio.destination);
      const start = audio.currentTime;
      source.start(start);
      source.stop(start + duration);
      playing.add(source);
    } catch (error) {
      disconnect();
      throw error;
    }
  }

  function playEffect(key, makeBursts, onPlay) {
    init();
    if (audio?.state !== 'running') return;
    try {
      let buffer = effects.get(key);
      if (!buffer) {
        const bursts = makeBursts();
        const duration = Math.max(...bursts.map(burst => burst.at + burst.length));
        const sampleRate = audio.sampleRate;
        buffer = audio.createBuffer(1, Math.floor(duration * sampleRate), sampleRate);
        const samples = buffer.getChannelData(0);
        // それぞれの響きをひとつの効果音に重ねる。
        for (const burst of bursts) mixBurst(samples, sampleRate, burst);
        effects.set(key, buffer);
      }
      const source = audio.createBufferSource();
      source.buffer = buffer;
      track(source, buffer.duration);
      onPlay?.(buffer.duration);
    } catch {
      // 効果音を再生できない場合は無音で続ける。
    }
  }

  function effect(ok, {combo = 1, onPlay} = {}) {
    if (!ok) {
      playEffect('miss', () => MISS, onPlay);
      return;
    }
    const streak = Number.isFinite(combo) ? Math.max(1, Math.floor(combo)) : 1;
    const strength = Math.min(streak - 1, 24);
    let accent = 0;
    if (streak === 3) accent = 1;
    if (streak === 5) accent = 2;
    if (streak >= 10 && streak % 5 === 0) accent = 3;
    playEffect(`${strength}:${accent}`, () => correctBursts(strength, accent), onPlay);
  }

  function finish({perfect = false} = {}) {
    playEffect(perfect ? 'perfect' : 'finish', () => perfect ? PERFECT : FINISH);
  }

  function stop() {
    playing.forEach(source => {
      try { source.stop(); } catch { /* 終了済みの音 */ }
    });
    playing.clear();
  }

  return {init, effect, finish, stop};
}
