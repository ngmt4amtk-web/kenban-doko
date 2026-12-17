// One isolated answer note. Loading a sample never schedules playback.
const FILES = ['Fs3', 'A3', 'C4', 'Ds4', 'Fs4', 'A4', 'C5', 'Ds5', 'Fs5'];
const DURATION = 0.4;

export function sampleFor(midi) {
  const index = Math.round((midi - 54) / 3);
  return {file: FILES[index], rate: 2 ** ((midi - (54 + index * 3)) / 12)};
}

export function createPianoGuide() {
  const buffers = new Map();
  const loading = new Map();
  let playing = null;

  async function prepare(audio, midi) {
    const {file} = sampleFor(midi);
    if (!audio || !file || buffers.has(file) || loading.has(file)) return;
    const request = new AbortController();
    loading.set(file, request);
    try {
      const response = await fetch(`sound/${file}.mp3`, {signal: request.signal});
      if (!response.ok) return;
      const full = await audio.decodeAudioData(await response.arrayBuffer());
      if (request.signal.aborted) return;
      // Keep the attack only, not the 12–16 second recording of each key.
      const frames = Math.min(full.length, Math.ceil(full.sampleRate * 0.5));
      const short = audio.createBuffer(full.numberOfChannels, frames, full.sampleRate);
      for (let channel = 0; channel < short.numberOfChannels; channel++) {
        short.getChannelData(channel).set(full.getChannelData(channel).subarray(0, frames));
      }
      buffers.set(file, short);
    } catch {
      // A cold cache or a failed request can still use the single reference tone.
    } finally {
      if (loading.get(file) === request) loading.delete(file);
    }
  }

  function play(audio, midi) {
    if (audio?.state !== 'running') return 0;
    const {file, rate} = sampleFor(midi);
    if (!file) return 0;
    try {
      const buffer = buffers.get(file);
      const source = buffer ? audio.createBufferSource() : audio.createOscillator();
      if (buffer) {
        source.buffer = buffer;
        source.playbackRate.value = rate;
      } else {
        // No late retry. Give the exact pitch now instead of blocking the next attempt.
        source.frequency.value = 440 * 2 ** ((midi - 69) / 12);
      }
      const gain = audio.createGain();
      const now = audio.currentTime;
      const peak = buffer ? 0.88 : 0.13;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.006);
      gain.gain.setValueAtTime(peak, now + 0.17);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + DURATION);
      source.connect(gain).connect(audio.destination);
      source.onended = () => {
        if (playing === source) playing = null;
        source.disconnect();
        gain.disconnect();
      };
      playing?.stop();
      source.start(now);
      source.stop(now + DURATION);
      playing = source;
      return DURATION;
    } catch {
      return 0;
    }
  }

  function stop() {
    for (const request of loading.values()) request.abort();
    loading.clear();
    try { playing?.stop(); } catch { /* The note has already ended. */ }
    playing = null;
  }

  return {prepare, play, stop};
}
