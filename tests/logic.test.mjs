import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LEVELS,noteName,blackHint,questions,stars,judge} from '../docs/js/logic.mjs';
test('レベルの音',()=>{assert.deepEqual(LEVELS.map(l=>l.notes.length),[5,8,12,16,12]);assert.deepEqual(LEVELS[0].notes,[60,62,64,65,67]);assert.equal(LEVELS[2].notes[0],57);assert.equal(LEVELS[3].notes.at(-1),79);assert.deepEqual(LEVELS[4].notes,Array.from({length:12},(_,i)=>60+i))});
test('呼び名と黒鍵',()=>{assert.equal(noteName(57),'したのラ');assert.equal(noteName(60),'ド');assert.equal(noteName(72),'うえのド');assert.equal(noteName(61),'ド♯（レ♭）');assert.equal(blackHint(61),'ドの みぎの くろ')});
test('10問は連続重複せず可能な限り均等',()=>{for(const l of LEVELS)for(let n=0;n<100;n++){let q=questions(l.notes);assert.equal(q.length,10);assert.ok(q.every((x,i)=>!i||x!==q[i-1]));assert.equal(new Set(q).size,Math.min(10,l.notes.length));if(l.notes.length===5)for(const x of l.notes)assert.equal(q.filter(y=>x===y).length,2)}});
test('星',()=>{assert.deepEqual([0,1,2,3,9].map(stars),[3,2,2,1,1])});
test('マイク3分岐',()=>{assert.equal(judge(60,60),'exact');assert.equal(judge(60,72),'octave');assert.equal(judge(60,64),'wrong')});
