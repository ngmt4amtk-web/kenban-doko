const MISS = [
  {at: 0, length: 0.105, volume: 0.23, fromHz: 420, toHz: 95, noise: 0.83}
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
  const bursts = [
    {at: 0, length: 0.075 + strength * 0.001, volume: 0.38 + strength * 0.005,
      fromHz: 940 + strength * 29, toHz: 180, noise: 0.38},
    {at: 0.016, length: 0.065 + strength * 0.0015, volume: 0.19 + strength * 0.005,
      fromHz: 730, toHz: 2580 + strength * 80, noise: 0.46}
  ];
  if (accent) bursts.push(
    {at: 0.041, length: 0.073 + accent * 0.009, volume: 0.13 + accent * 0.035,
      fromHz: 2580, toHz: 6150, noise: 0.48},
    {at: 0.082 + accent * 0.004, length: 0.077 + accent * 0.01, volume: 0.1 + accent * 0.035,
      fromHz: 5700, toHz: 1300, noise: 0.68}
  );
  return bursts;
}

function mixBurst(samples, sampleRate, {at, length, volume, fromHz, toHz, noise}) {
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
    const attack = Math.min(1, frame / (sampleRate * 0.003));
    const decay = (1 - frame / frames) ** 2;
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
        // 短い周波数の変化とノイズの粒を、ひとつの効果音に重ねる。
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
