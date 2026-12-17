import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMicJudge, detectPiano, pianoSettings} from '../docs/js/mic-judge.mjs';
import {judge} from '../docs/js/logic.mjs';

const frequency = midi => 440 * 2 ** ((midi - 69) / 12);
const sound = (midi = 60, rms = 0.1) => ({f: frequency(midi), conf: 1, rms});
const silence = {f: -1, conf: 0, rms: 0};

function frames(machine, from, to, detection = sound()) {
  const accepted = [];
  for (let now = from; now <= to; now += 20) {
    const result = machine.feed(now, detection);
    if (result) accepted.push({at: now, ...result});
  }
  return accepted;
}

test('安定した音を120ms後に一度受け付ける', () => {
  const machine = createMicJudge();
  assert.deepEqual(frames(machine, 0, 100), []);
  assert.equal(machine.feed(120, sound()).midi, 60);
});

test('持続する余韻を3秒以内に再受付しない', () => {
  const machine = createMicJudge();
  assert.equal(frames(machine, 0, 2800).length, 1);
});

test('一瞬の検出落ちで同じ余韻を再受付しない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  machine.feed(220, silence);
  assert.deepEqual(frames(machine, 240, 1200), []);
});

test('±50セントの範囲も同じ余韻として扱う', () => {
  for (const cents of [-49, 49]) {
    const machine = createMicJudge();
    frames(machine, 0, 200);
    assert.deepEqual(frames(machine, 220, 1000, {
      f: frequency(60) * 2 ** (cents / 1200), conf: 1, rms: 0.1
    }), []);
  }
});

test('同じ音を1.8倍以上で強く弾き直したら受付する', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200, sound(60, 0.1));
  assert.equal(frames(machine, 220, 500, sound(60, 0.18)).length, 1);
});

test('1.8倍未満の音量変化は弾き直しにしない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200, sound(60, 0.1));
  assert.deepEqual(frames(machine, 220, 500, sound(60, 0.179)), []);
});

test('別の音は3秒以内でも受付する', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  const accepted = frames(machine, 220, 500, sound(64));
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].midi, 64);
});

test('オクターブ違いも検出し論理で区別できる', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  const accepted = frames(machine, 220, 500, sound(72));
  assert.equal(accepted.length, 1);
  assert.equal(judge(60, accepted[0].midi), 'octave');
});

test('まちがい音も持続中は繰り返し数えない', () => {
  const machine = createMicJudge();
  const accepted = frames(machine, 0, 2800, sound(64));
  assert.equal(accepted.length, 1);
  assert.equal(judge(60, accepted[0].midi), 'wrong');
});

test('アプリの音と余韻の間は判定せず途中の保持も捨てる', () => {
  const machine = createMicJudge();
  frames(machine, 0, 100);
  machine.muteUntil(1100);
  machine.muteUntil(900);
  assert.deepEqual(frames(machine, 120, 1080, sound(64)), []);
  assert.deepEqual(frames(machine, 1100, 1200, sound(64)), []);
  assert.equal(machine.feed(1220, sound(64)).midi, 64);
});

test('消音しても直前の音の余韻履歴を保つ', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  machine.muteUntil(1300);
  assert.deepEqual(frames(machine, 300, 1200), []);
  assert.deepEqual(frames(machine, 1300, 2000), []);
});

test('低信頼・小音量・不正周波数は受け付けない', () => {
  for (const detection of [silence, {...sound(), conf: 0.1}, sound(60, 0.001), {...sound(), f: NaN}]) {
    assert.deepEqual(frames(createMicJudge(), 0, 1000, detection), []);
  }
});

test('長く伸ばした音（ペダルなど）は何秒でも1回だけ', () => {
  const machine = createMicJudge();
  assert.equal(frames(machine, 0, 8000).length, 1);
  assert.equal(frames(createMicJudge(), 0, 8000, sound(64)).length, 1);
});

test('無音のあとと新しいゲームのreset後には同じ音を再受付できる', () => {
  const machine = createMicJudge();
  assert.equal(frames(machine, 0, 400).length, 1);
  frames(machine, 420, 700, silence);
  assert.equal(frames(machine, 720, 1000).length, 1);
  machine.reset();
  assert.equal(frames(machine, 0, 200).length, 1);
});

test('感度を変更しても直前の音を再受付しない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  machine.configure({hold: 180, conf: 0.3});
  assert.deepEqual(frames(machine, 220, 1000), []);
  assert.equal(frames(machine, 1020, 1300, sound(64)).length, 1);
});

test('消音の時間は無音に数えず、明けた直後の一瞬の検出落ちで同じ余韻を再受付しない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 140);
  machine.muteUntil(940);
  frames(machine, 160, 920, silence);
  machine.feed(940, silence);
  assert.deepEqual(frames(machine, 960, 1600), []);
});

test('消音のあとも、本当に200ms以上の無音があれば同じ音を受付する', () => {
  const machine = createMicJudge();
  frames(machine, 0, 140);
  machine.muteUntil(940);
  frames(machine, 940, 1160, silence);
  assert.equal(frames(machine, 1180, 1500).length, 1);
});

test('loose は弱い純音を拾い、他の感度のしきい値は保つ', () => {
  const samples = Float32Array.from({length: 2048}, (_, i) => 0.004 * Math.sin(2 * Math.PI * 440 * i / 48000));
  const loose = detectPiano(samples, 48000, 'loose');
  assert.ok(Math.abs(loose.f - 440) < 2);
  assert.equal(detectPiano(samples, 48000, 'mid').f, -1);
  const machine = createMicJudge(pianoSettings('loose'));
  assert.equal(frames(machine, 0, 200, loose).length, 1);
  assert.equal(pianoSettings('loose').hold, 90);
  assert.equal(pianoSettings('mid').hold, 180);
});

test('保持中の一瞬の検出落ちは保持をやり直さない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 60);
  machine.feed(80, silence);
  assert.equal(machine.feed(100, sound()), null);
  assert.equal(machine.feed(120, sound()).midi, 60);
});

test('弾き直した正解音は確定前でも分かり、判定完了・消音で候補が消える', () => {
  const machine = createMicJudge(pianoSettings('loose'));
  assert.equal(machine.hearing(60), false);
  frames(machine, 0, 40, sound(60));
  assert.equal(machine.hearing(60), true);
  assert.equal(machine.hearing(61), false);
  assert.equal(frames(machine, 60, 100, sound(60)).length, 1);
  assert.equal(machine.hearing(60), false);
  machine.feed(120, sound(64));
  machine.muteUntil(250);
  assert.equal(machine.hearing(64), false);
});

test('短い明確な無音を挟んだ同音は再受付し、単発の検出落ちは再受付しない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  frames(machine, 220, 320, silence);
  assert.equal(frames(machine, 340, 600).length, 1);
  machine.feed(620, silence);
  assert.equal(frames(machine, 640, 1000).length, 0);
});

test('弱い不規則な信号を音として受け付けない', () => {
  let seed = 42;
  const noise = Float32Array.from({length: 2048}, () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return 0.006 * (seed / 0xffffffff - 0.5);
  });
  const detection = detectPiano(noise, 48000, 'loose');
  assert.equal(detection.f, -1);
  assert.deepEqual(frames(createMicJudge(pianoSettings('loose')), 0, 1000, detection), []);
});

test('有音の低信頼区間を無音と誤認して同じ余韻を再受付しない', () => {
  const machine = createMicJudge();
  frames(machine, 0, 200);
  frames(machine, 220, 420, {f: -1, conf: 0, rms: 0.01});
  assert.deepEqual(frames(machine, 440, 900), []);
});
