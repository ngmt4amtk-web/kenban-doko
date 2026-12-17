import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSound} from '../docs/js/sound.mjs';

function harness(t) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const contexts = [];
  const events = [];

  class FakeAudioContext {
    constructor() {
      this.currentTime = 10;
      this.state = 'running';
      this.sampleRate = 44100;
      this.destination = {};
      this.sources = [];
      contexts.push(this);
    }

    createBuffer(channels, length, sampleRate) {
      assert.equal(channels, 1);
      const samples = new Float32Array(length);
      return {
        duration: length / sampleRate,
        getChannelData: () => samples
      };
    }

    createBufferSource() {
      const destination = this.destination;
      const source = {
        starts: [],
        stops: [],
        connect(output) { assert.equal(output, destination); },
        disconnect() {},
        start(...args) {
          this.starts.push(args);
          events.push('start');
        },
        stop(...args) {
          this.stops.push(args);
          events.push('stop');
        }
      };
      this.sources.push(source);
      return source;
    }
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {AudioContext: FakeAudioContext}
  });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return {sound: createSound(), contexts, events};
}

test('戻るときは重なって鳴っている効果音をすべて止める', t => {
  const {sound, contexts} = harness(t);
  sound.effect(true);
  sound.effect(false);
  sound.finish();
  const sources = contexts[0].sources;
  assert.equal(sources.length, 3);
  assert.ok(sources.every(source => source.starts.length === 1));
  sound.stop();
  assert.ok(sources.every(source => source.stops.length === 2));
  assert.ok(sources.every(source => source.stops[1].length === 0));
});

test('正解と誤答は1回だけ鳴り、停止までの秒数を同期で知らせる', t => {
  const {sound, contexts, events} = harness(t);
  for (const {ok, combo, limit} of [
    {ok: true, combo: 1, limit: 0.22},
    {ok: true, combo: 3, limit: 0.22},
    {ok: true, combo: 5, limit: 0.22},
    {ok: true, combo: 10, limit: 0.22},
    {ok: true, combo: 25, limit: 0.22},
    {ok: false, combo: 5, limit: 0.09}
  ]) {
    const durations = [];
    const previousCount = contexts[0]?.sources.length ?? 0;
    sound.effect(ok, {combo, onPlay(duration) {
      durations.push(duration);
      events.push('onPlay');
    }});
    const audio = contexts[0];
    assert.equal(audio.sources.length, previousCount + 1);
    const source = audio.sources.at(-1);
    const {duration} = source.buffer;
    assert.ok(duration > 0 && duration <= limit);
    assert.deepEqual(durations, [duration]);
    assert.deepEqual(source.starts, [[10]]);
    assert.deepEqual(source.stops, [[10 + duration]]);
    assert.deepEqual(events.slice(-3), ['start', 'stop', 'onPlay']);
  }
});

test('正解音は高く澄み、誤答音は低く控えめに鳴る', t => {
  const {sound, contexts} = harness(t);
  const measure = ok => {
    sound.effect(ok);
    const {sampleRate, sources} = contexts[0];
    const samples = sources.at(-1).buffer.getChannelData(0);
    const attackFrames = Math.floor(sampleRate * 0.03);
    let energy = 0;
    let differenceEnergy = 0;
    let peak = 0;
    for (let i = 1; i < attackFrames; i++) {
      energy += samples[i] ** 2;
      differenceEnergy += (samples[i] - samples[i - 1]) ** 2;
      peak = Math.max(peak, Math.abs(samples[i]));
    }
    // 高い音ほど、隣り合うサンプルの変化が大きい。
    return {peak, brightness: differenceEnergy / energy};
  };
  const correct = measure(true);
  const miss = measure(false);
  assert.ok(correct.brightness > miss.brightness * 3);
  assert.ok(correct.peak > 0.15 && correct.peak < 0.45);
  assert.ok(miss.peak > 0.1 && miss.peak < correct.peak);
});

test('連続正解で効果音が変わり、節目の正解は直前より長く弾ける', t => {
  const {sound, contexts} = harness(t);
  const duration = combo => {
    sound.effect(true, {combo});
    const {buffer} = contexts[0].sources.at(-1);
    const samples = buffer.getChannelData(0);
    assert.ok(samples.some(sample => Math.abs(sample) > 0.1));
    assert.ok(samples.every(sample => Math.abs(sample) <= 1));
    return buffer.duration;
  };
  assert.ok(duration(2) > duration(1));
  assert.ok(duration(6) > duration(4));
  assert.ok(duration(3) > duration(4));
  assert.ok(duration(5) > duration(6));
  assert.ok(duration(10) > duration(11));
  assert.ok(duration(15) > duration(16));
  assert.ok(duration(5) > duration(3));
  assert.ok(duration(10) > duration(5));
});

test('終了音は1回だけ鳴って0.65秒以内に止まり、パーフェクトだと長く鳴る', t => {
  const {sound, contexts} = harness(t);
  sound.finish({perfect: false});
  sound.finish({perfect: true});
  const {sources} = contexts[0];
  assert.equal(sources.length, 2);
  assert.ok(sources[1].buffer.duration > sources[0].buffer.duration);
  for (const source of sources) {
    assert.ok(source.buffer.duration > 0 && source.buffer.duration <= 0.65);
    assert.deepEqual(source.starts, [[10]]);
    assert.deepEqual(source.stops, [[10 + source.buffer.duration]]);
  }
});

test('再生に失敗してもゲームを続け、鳴らなかった効果音の秒数は知らせない', t => {
  const {sound} = harness(t);
  const onPlay = t.mock.fn();
  const FakeAudioContext = window.AudioContext;
  delete window.AudioContext;
  assert.doesNotThrow(() => sound.effect(true, {onPlay}));
  assert.doesNotThrow(() => sound.finish());
  window.AudioContext = class extends FakeAudioContext {
    constructor() { throw new Error('unavailable'); }
  };
  assert.doesNotThrow(() => sound.init());
  assert.doesNotThrow(() => sound.effect(false, {onPlay}));
  window.AudioContext = class extends FakeAudioContext {
    createBufferSource() {
      const source = super.createBufferSource();
      source.start = () => { throw new Error('unavailable'); };
      return source;
    }
  };
  assert.doesNotThrow(() => sound.effect(true, {onPlay}));
  assert.doesNotThrow(() => sound.finish({perfect: true}));
  assert.equal(onPlay.mock.callCount(), 0);
});
