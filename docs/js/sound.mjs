const SAMPLES = [
  [45, 'A2'], [48, 'C3'], [51, 'Ds3'], [54, 'Fs3'],
  [57, 'A3'], [60, 'C4'], [63, 'Ds4'], [66, 'Fs4'],
  [69, 'A4'], [72, 'C5'], [75, 'Ds5'], [78, 'Fs5'],
  [81, 'A5'], [84, 'C6']
];

export function audioSession(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch {
    // 対応しないブラウザでは通常の WebAudio を使う。
  }
}

export function createSound() {
  let audio;
  let generation = 0;
  const buffers = new Map();
  const playing = new Set();
  const loading = new Set();

  function init() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!audio && Audio) audio = new Audio();
    if (audio?.state === 'suspended') audio.resume().catch(() => {});
  }

  function track(source, gain, duration) {
    source.connect(gain).connect(audio.destination);
    playing.add(source);
    source.onended = () => {
      playing.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    source.start();
    source.stop(audio.currentTime + duration);
  }

  async function piano(midi, {short = false, valid = () => true, onPlay = () => {}} = {}) {
    init();
    if (!audio) return;
    const token = generation;
    const [base, file] = SAMPLES.reduce((a, b) =>
      Math.abs(b[0] - midi) < Math.abs(a[0] - midi) ? b : a
    );
    try {
      let buffer = buffers.get(file);
      if (!buffer) {
        const controller = new AbortController();
        loading.add(controller);
        try {
          const response = await fetch(`sound/${file}.mp3`, {signal: controller.signal});
          if (!response.ok) throw new Error('sample');
          buffer = await audio.decodeAudioData(await response.arrayBuffer());
          if (token !== generation || !valid()) return;
          buffers.set(file, buffer);
        } finally {
          loading.delete(controller);
        }
      }
      if (token !== generation || !valid()) return;
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = buffer;
      source.playbackRate.value = 2 ** ((midi - base) / 12);
      const duration = short ? 0.6 : Math.min(4, buffer.duration / source.playbackRate.value);
      gain.gain.setValueAtTime(0.55, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration);
      onPlay(duration);
      track(source, gain, duration);
    } catch {
      // 離脱時の中断と、音源が取得できない場合は無音で続ける。
    }
  }

  function effect(ok, {onPlay = () => {}} = {}) {
    init();
    if (!audio) return;
    const frequencies = ok ? [660, 880] : [180];
    onPlay(0.3);
    frequencies.forEach((frequency, index) => {
      const source = audio.createOscillator();
      const gain = audio.createGain();
      source.type = ok ? 'sine' : 'triangle';
      source.frequency.value = frequency;
      gain.gain.setValueAtTime(0, audio.currentTime);
      gain.gain.setValueAtTime(0.09, audio.currentTime + index * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + index * 0.12 + 0.16);
      track(source, gain, 0.3);
    });
  }

  function stop() {
    generation++;
    loading.forEach(controller => controller.abort());
    loading.clear();
    playing.forEach(source => {
      try { source.stop(); } catch { /* 終了済みの音 */ }
    });
    playing.clear();
  }

  return {init, piano, effect, stop};
}
