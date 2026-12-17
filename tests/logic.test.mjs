import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, noteName, notePrefix, blackHint, questions, stars, judge,
  normalizeBest, readBest, updateBest, readArcadeBest, comboGoal
} from '../docs/js/logic.mjs';

test('レベルの音域と出題数', () => {
  assert.deepEqual(LEVELS.map(level => level.notes.length), [5, 8, 12, 16, 12]);
  assert.deepEqual(LEVELS[0].notes, [60, 62, 64, 65, 67]);
  assert.equal(LEVELS[2].notes[0], 57);
  assert.equal(LEVELS[3].notes.at(-1), 79);
  assert.deepEqual(LEVELS[4].notes, Array.from({length: 12}, (_, index) => 60 + index));
});

test('呼び名と黒鍵の場所', () => {
  assert.equal(noteName(57), 'ひくいラ');
  assert.equal(noteName(60), 'ド');
  assert.equal(noteName(72), 'たかいド');
  assert.deepEqual([59, 60, 71, 72].map(notePrefix), ['ひくい', '', '', 'たかい']);
  assert.ok(LEVELS.every(level => !/うえの|したの/.test(level.name + level.range)));
  assert.deepEqual([61, 63, 66, 68, 70].map(noteName), ['ド♯', 'レ♯', 'ファ♯', 'ソ♯', 'ラ♯']);
  assert.equal(blackHint(61), 'ドの みぎの くろ');
  assert.equal(blackHint(60), '');
});

test('30秒の追加出題は10問の境界でも同じ音を続けない', () => {
  for (const {notes} of LEVELS) {
    const queue = questions(notes, () => 0);
    const next = questions(notes, () => 0, queue[0]);
    assert.notEqual(queue[0], next[0]);
    assert.ok(next.every((note, i) => !i || note !== next[i - 1]));
  }
});

test('コンボのごほうびと30秒の記録は通常の星と別に扱う', () => {
  assert.deepEqual([0, 2, 3, 4, 5, 9, 10, 15].map(comboGoal), [3, 3, 5, 5, 10, 10, 15, 20]);
  const read = text => readArcadeBest({getItem: () => text}, 'timed');
  assert.deepEqual(read('{"score":11,"combo":7}'), {score: 11, combo: 7});
  assert.deepEqual(read('{"score":2,"combo":99}'), {score: 2, combo: 2});
  assert.deepEqual(read('{"score":"10","combo":1}'), {score: 0, combo: 0});
  assert.deepEqual(read('{broken'), {score: 0, combo: 0});
});

test('10問は連続重複せず可能な限り均等', () => {
  for (const level of LEVELS) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const queue = questions(level.notes);
      assert.equal(queue.length, 10);
      assert.ok(queue.every((value, index) => !index || value !== queue[index - 1]));
      assert.equal(new Set(queue).size, Math.min(10, level.notes.length));
      if (level.notes.length === 5) {
        for (const note of level.notes) {
          assert.equal(queue.filter(value => note === value).length, 2);
        }
      }
    }
  }
});

test('星はまちがいだけで決まる', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(stars), [3, 2, 2, 1, 1]);
});

test('ぴったり・オクターブ違い・別の音名を区別する', () => {
  assert.equal(judge(60, 60), 'exact');
  assert.equal(judge(60, 72), 'octave');
  assert.equal(judge(72, 60), 'octave');
  assert.equal(judge(60, 64), 'wrong');
});

test('保存値の星を0〜3に正規化する', () => {
  assert.deepEqual(normalizeBest({stars: 4, time: 2}), {stars: 3, time: 2});
  assert.deepEqual(normalizeBest({stars: -2, time: 2}), {stars: 0, time: 2});
  assert.equal(normalizeBest({stars: 2.7}).stars, 2);
});

test('壊れた保存値の形式や時刻を拒否する', () => {
  for (const value of [null, [], 'text', 7, false]) {
    assert.deepEqual(normalizeBest(value), {stars: 0, time: null});
  }
  for (const value of ['2.5', -1, Infinity, NaN, {}]) {
    assert.deepEqual(normalizeBest({stars: '3', time: value}), {stars: 0, time: null});
  }
});

test('JSON破損と保存領域拒否でも読み出せる', () => {
  for (const serialized of ['{broken', 'null', '[1,2]', '{"stars":4,"time":"x"}']) {
    const value = readBest({getItem: () => serialized}, 'record');
    assert.ok(value.stars >= 0 && value.stars <= 3);
    assert.equal(value.time, null);
  }
  assert.deepEqual(readBest({getItem() { throw Error('denied'); }}, 'record'), {
    stars: 0, time: null
  });
});

test('記録更新は最多の星と最短タイムを別々に残す', () => {
  assert.deepEqual(updateBest({stars: 2, time: 12}, 3, 15), {stars: 3, time: 12});
  assert.deepEqual(updateBest({stars: 3, time: 12}, 1, 10), {stars: 3, time: 10});
  assert.deepEqual(updateBest(null, 2, 8), {stars: 2, time: 8});
});

test('れんしゅうはタイムを保存しない', () => {
  assert.deepEqual(updateBest({stars: 1, time: 12}, 3, 1, true), {stars: 3, time: 12});
  assert.deepEqual(updateBest(null, 3, 1, true), {stars: 3, time: null});
});
