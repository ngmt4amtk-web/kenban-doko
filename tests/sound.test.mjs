import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSound} from '../docs/js/sound.mjs';

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

function harness(t, {fetchResponse, decode} = {}) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const contexts = [];
  const requests = [];
  const events = [];

  class FakeAudioContext {
    constructor() {
      this.currentTime = 10;
      this.state = 'running';
      this.destination = {};
      this.sources = [];
      this.gains = [];
      contexts.push(this);
    }

    async decodeAudioData(data) {
      return decode ? decode(data) : {duration: 16};
    }

    createGain() {
      const automation = [];
      const gain = {
        automation,
        gain: {
          setValueAtTime(value, at) {
            automation.push({kind: 'set', value, at});
          },
          exponentialRampToValueAtTime(value, at) {
            automation.push({kind: 'fade', value, at});
          }
        },
        connect(destination) { return destination; },
        disconnect() {}
      };
      this.gains.push(gain);
      return gain;
    }

    makeSource(kind) {
      const source = {
        kind,
        playbackRate: {value: 1},
        frequency: {value: 0},
        starts: [],
        stops: [],
        connect(gain) { return gain; },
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

    createBufferSource() { return this.makeSource('piano'); }
    createOscillator() { return this.makeSource('effect'); }
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {AudioContext: FakeAudioContext}
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({url, signal: options.signal});
    return fetchResponse || {
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8)
    };
  });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return {sound: createSound(), contexts, requests, events};
}

test('マイク用ピアノは開始を知らせ、0.6秒でフェードして必ず停止する', async t => {
  const {sound, contexts, requests, events} = harness(t);
  const durations = [];
  await sound.piano(60, {
    short: true,
    onPlay(duration) {
      durations.push(duration);
      events.push('onPlay');
    }
  });
  const audio = contexts[0];
  assert.equal(requests[0].url, 'sound/C4.mp3');
  assert.deepEqual(durations, [0.6]);
  assert.deepEqual(events, ['onPlay', 'start', 'stop']);
  assert.deepEqual(audio.sources[0].stops, [[10.6]]);
  assert.deepEqual(audio.gains[0].automation, [
    {kind: 'set', value: 0.55, at: 10},
    {kind: 'fade', value: 0.001, at: 10.6}
  ]);
});

test('停止後にfetchが遅れて完了しても、古いゲームの音を開始しない', async t => {
  const response = deferred();
  const {sound, contexts, requests} = harness(t, {fetchResponse: response.promise});
  let played = false;
  const pending = sound.piano(60, {short: true, onPlay: () => { played = true; }});
  sound.stop();
  assert.equal(requests[0].signal.aborted, true);
  // Abortに間に合わず成功応答が届く場合も、世代番号で再生を拒否する。
  response.resolve({ok: true, arrayBuffer: async () => new ArrayBuffer(8)});
  await pending;
  assert.equal(contexts[0].sources.length, 0);
  assert.equal(played, false);
});

test('停止後にdecodeが遅れて完了しても、古いゲームの音を開始しない', async t => {
  const decoding = deferred();
  const entered = deferred();
  const {sound, contexts} = harness(t, {
    decode() {
      entered.resolve();
      return decoding.promise;
    }
  });
  const pending = sound.piano(60, {short: true});
  await entered.promise;
  sound.stop();
  decoding.resolve({duration: 16});
  await pending;
  assert.equal(contexts[0].sources.length, 0);
});

test('戻る時のstopは、重なって鳴っているピアノと効果音をすべて止める', async t => {
  const {sound, contexts} = harness(t);
  await sound.piano(60, {short: true});
  await sound.piano(62, {short: true});
  sound.effect(true);
  const sources = contexts[0].sources;
  assert.equal(sources.length, 4);
  assert.ok(sources.every(source => source.starts.length === 1));
  sound.stop();
  assert.ok(sources.every(source => source.stops.length === 2));
  assert.ok(sources.every(source => source.stops[1].length === 0));
});

test('正解・まちがいの効果音は0.3秒を知らせ、全発振器を0.3秒で止める', t => {
  const {sound, contexts} = harness(t);
  const durations = [];
  sound.effect(true, {onPlay: duration => durations.push(duration)});
  sound.effect(false, {onPlay: duration => durations.push(duration)});
  assert.deepEqual(durations, [0.3, 0.3]);
  const audio = contexts[0];
  assert.equal(audio.sources.length, 3);
  assert.deepEqual(audio.sources.map(source => source.frequency.value), [660, 880, 180]);
  assert.ok(audio.sources.every(source => source.starts.length === 1));
  assert.ok(audio.sources.every(source => source.stops.length === 1));
  assert.ok(audio.sources.every(source => source.stops[0][0] === 10.3));
  assert.ok(audio.gains.every(gain => gain.automation.at(-1).at <= 10.3));
});
