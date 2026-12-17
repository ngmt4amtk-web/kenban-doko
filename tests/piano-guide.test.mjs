import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createPianoGuide, sampleFor} from '../docs/js/piano-guide.mjs';
import {LEVELS} from '../docs/js/logic.mjs';

test('全レベルのお手本を実在する最寄りの単音から正しい高さで鳴らす', () => {
  const keys = new Set(LEVELS.flatMap(level => level.notes));
  assert.equal(keys.size, 21);
  for (const midi of keys) {
    const {file, rate} = sampleFor(midi);
    assert.ok(existsSync(new URL(`../docs/sound/${file}.mp3`, import.meta.url)));
    const [, name, octave] = /^(C|Ds|Fs|A)([345])$/.exec(file);
    const base = 12 * (Number(octave) + 1) + {C: 0, Ds: 3, Fs: 6, A: 9}[name];
    assert.ok(Math.abs(midi - base) <= 1);
    assert.ok(Math.abs(base + 12 * Math.log2(rate) - midi) < 1e-6);
  }
});

function fakeAudio() {
  const sources = [];
  function source() {
    const node = {
      playbackRate: {}, frequency: {}, starts: [], stops: [],
      start(t) { this.starts.push(t); },
      stop(t) { this.stops.push(t); },
      connect(output) { return output; },
      disconnect() {}
    };
    sources.push(node);
    return node;
  }
  function buffer(numberOfChannels, length, sampleRate) {
    const data = Array.from({length: numberOfChannels}, () => new Float32Array(length));
    return {numberOfChannels, length, sampleRate, getChannelData: i => data[i]};
  }
  return {
    state: 'running', currentTime: 2, sources,
    createBuffer: buffer, createBufferSource: source, createOscillator: source,
    async decodeAudioData() { return buffer(2, 48000, 48000); },
    createGain: () => ({
      gain: {setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}},
      connect() {}, disconnect() {}
    })
  };
}

test('準備だけでは鳴らず、半音ずらした単音を一度だけ再生し、戻れば止まる', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => ({ok: true, arrayBuffer: async () => new ArrayBuffer(1)}));
  const guide = createPianoGuide();
  const audio = fakeAudio();
  await guide.prepare(audio, 60);
  await guide.prepare(audio, 61);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(audio.sources.length, 0);
  const duration = guide.play(audio, 61);
  assert.equal(audio.sources.length, 1);
  const [s] = audio.sources;
  assert.equal(s.buffer.length, 24000);
  assert.equal(s.playbackRate.value, 2 ** (1 / 12));
  assert.deepEqual(s.starts, [2]);
  assert.deepEqual(s.stops, [2 + duration]);
  guide.stop();
  assert.deepEqual(s.stops, [2 + duration, undefined]);
});

test('読み込みが遅い場合も指定の音高だけを鳴らし、終了後に再生しない', async t => {
  let release;
  let signal;
  t.mock.method(globalThis, 'fetch', (_, options) => {
    signal = options.signal;
    return new Promise(resolve => { release = resolve; });
  });
  const guide = createPianoGuide();
  const audio = fakeAudio();
  const pending = guide.prepare(audio, 57);
  assert.ok(guide.play(audio, 57) > 0);
  assert.equal(audio.sources[0].frequency.value, 220);
  guide.stop();
  assert.equal(signal.aborted, true);
  release({ok: true, arrayBuffer: async () => new ArrayBuffer(1)});
  await pending;
  assert.equal(audio.sources.length, 1);
  audio.state = 'suspended';
  assert.equal(guide.play(audio, 57), 0);
});
