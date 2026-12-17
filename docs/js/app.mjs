import {LEVELS, noteName, notePrefix, blackHint, questions, stars, judge, readBest, updateBest,
  readArcadeBest, comboGoal, LIMIT_MS} from './logic.mjs?v=4';
import {TOL, createMic} from './pitch.js';
import {createMicJudge, pianoSettings, detectPiano} from './mic-judge.mjs?v=4';
import {createSound, audioSession} from './sound.mjs?v=4';
import {createPianoGuide} from './piano-guide.mjs?v=4';
import {keyboardMarkup} from './keyboard.mjs?v=4';

const app = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const testing = params.get('test') === '1';
const sound = createSound();
const piano = createPianoGuide();
const mode = 'mic';
let round = 'classic';
let effects = true;
let guide = true;
let labels = false;
let sensitivity = 'loose';
let game = null;
let gameNumber = 0;

const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

function current(g) {
  return game === g && g.id === gameNumber;
}

function later(g, callback, delay) {
  const timer = setTimeout(() => {
    g.timers.delete(timer);
    if (current(g)) callback();
  }, delay);
  g.timers.add(timer);
  return timer;
}

function stopGame() {
  gameNumber++;
  if (game) {
    game.timers.forEach(clearTimeout);
    clearInterval(game.clock);
    cancelAnimationFrame(game.frame);
    game.mic?.close();
  }
  game = null;
  piano.stop();
  sound.stop();
  audioSession('playback');
}

function recordKey(level) {
  return `kenban:${level}:${mode}`;
}

function saved(level) {
  try {
    return readBest(localStorage, recordKey(level));
  } catch {
    return {stars: 0, time: null};
  }
}

function arcadeKey(level) {
  return `${recordKey(level)}:${round}`;
}

function arcadeBest(level) {
  try {
    return readArcadeBest(localStorage, arcadeKey(level));
  } catch {
    return {score: 0, combo: 0};
  }
}

function pose(combo) {
  return combo >= 10 ? 'crown' : combo >= 5 ? 'star' : combo >= 3 ? 'jump' : 'listen';
}

function poco(state = 'listen') {
  return `<span aria-hidden="true" class="poco" data-pose="${state}"></span>`;
}

function expose(g) {
  if (!testing) return;
  window.__kenban = g ? {
    answer: g.queue[g.index], index: g.index, mode, mistakes: g.mistakes,
    ready: g.ready, started: g.started, gameId: g.id,
    score: g.score, combo: g.combo, maxCombo: g.maxCombo, round
  } : {mode, round, ready: false};
}

function home() {
  stopGame();
  app.innerHTML = `
    <section class="intro">
      <header class="hero">
        ${poco()}
        <div><h1>けんばん どこだ？</h1>
          <p>ポコと いっしょに 10コンボ！</p></div>
      </header>
      <p class="mic-primary"><span class="mic-icon" aria-hidden="true"></span>ほんものの ピアノで ひいてね</p>
      <div class="rounds" role="radiogroup" aria-label="ルール">
        ${[['classic', '10もん', 'タイムを はかる'], ['timed', '30びょう', 'なんもん できる？'], ['practice', 'れんしゅう', 'じかん なし']].map(([id, title, text]) => `
          <label><input type="radio" name="round" id="${id}" ${round === id ? 'checked' : ''}>
            <span>${title}<small>${text}</small></span></label>`).join('')}
      </div>
      <div class="level-heading"><h2>レベル<span>を えらぼう</span></h2>
        <div class="sound-options">
          <button id="guide" aria-pressed="${guide}">おてほん ${guide ? 'オン' : 'オフ'}</button>
          <button id="effects" aria-pressed="${effects}">こうかおん ${effects ? 'オン' : 'オフ'}</button>
        </div>
      </div>
      <div class="levels"></div>
      <p class="credit">マイクで おとを きくよ。ろくおんは のこらないよ。</p>
      <p class="credit">Piano samples: Salamander Grand Piano · Alexander Holm ·
        <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a></p>
    </section>`;
  renderLevels();
  app.querySelectorAll('[name="round"]').forEach(input => {
    input.onchange = () => {
      round = input.id;
      renderLevels();
    };
  });
  app.querySelector('#guide').onclick = event => {
    guide = !guide;
    event.currentTarget.textContent = `おてほん ${guide ? 'オン' : 'オフ'}`;
    event.currentTarget.setAttribute('aria-pressed', guide);
  };
  app.querySelector('#effects').onclick = event => {
    effects = !effects;
    event.currentTarget.textContent = `こうかおん ${effects ? 'オン' : 'オフ'}`;
    event.currentTarget.setAttribute('aria-pressed', effects);
    if (effects) sound.effect(true, {combo: 3});
    else sound.stop();
  };
}

function renderLevels() {
  app.querySelector('.levels').innerHTML = `
        ${LEVELS.map((level, index) => {
          const best = saved(index);
          const arcade = arcadeBest(index);
          return `<button class="level" data-level="${index}">
            <strong>レベル ${index + 1}</strong>
            <span>${level.name}</span>
            <div class="mini keyboard" aria-hidden="true">${keyboardMarkup(level, {mini: true})}</div>
            ${level.name === level.range ? '' : `<small class="range">${level.range}</small>`}
            <small class="record">${round === 'timed' ? `ベスト ${arcade.score}もん` :
              `<b>${'★'.repeat(best.stars)}${'☆'.repeat(3 - best.stars)}</b>
              ${round === 'classic' && best.time !== null ? `${best.time.toFixed(1)}びょう` : ''}`}
              ${arcade.combo ? `<em>${arcade.combo}コンボ</em>` : ''}</small>
          </button>`;
        }).join('')}`;
  app.querySelectorAll('[data-level]').forEach(button => {
    button.onclick = () => start(Number(button.dataset.level));
  });
  expose(null);
}

function start(level) {
  stopGame();
  sound.init();
  audioSession('play-and-record');
  const g = {
    id: gameNumber, level, queue: questions(LEVELS[level].notes), index: 0,
    mistakes: 0, score: 0, combo: 0, maxCombo: 0, started: null, ready: false,
    busy: false, lastMiss: null, mutedUntil: 0, completedAt: null, guideTimer: null, demo: false,
    timers: new Set(), judge: createMicJudge(pianoSettings(sensitivity)), mic: null
  };
  if (testing && params.has('q')) {
    const first = Number(params.get('q'));
    if (LEVELS[level].notes.includes(first)) g.queue[0] = first;
    if (g.queue[1] === g.queue[0]) {
      const replacement = g.queue.findIndex(note => note !== first);
      [g.queue[1], g.queue[replacement]] = [g.queue[replacement], g.queue[1]];
    }
  }
  game = g;
  renderGame(g);
  startMic(g);
}

function expired(g) {
  return round === 'timed' && g.started !== null && performance.now() - g.started >= LIMIT_MS;
}

function updateClock(g) {
  if (!current(g) || round === 'practice' || g.started === null) return;
  if (expired(g)) return finish(g);
  const elapsed = (g.completedAt ?? performance.now()) - g.started;
  const time = app.querySelector('#time');
  if (round === 'timed') {
    const remaining = Math.max(0, LIMIT_MS - elapsed);
    time.textContent = `あと ${Math.ceil(remaining / 1000)}びょう`;
    app.querySelector('.game').classList.toggle('hurry', remaining <= 5000);
    app.querySelector('.countdown > i').style.transform = `scaleX(${remaining / LIMIT_MS})`;
  } else {
    time.textContent = `タイム ${(elapsed / 1000).toFixed(1)}`;
  }
}

function muteFor(g, duration, tail = 100) {
  if (current(g)) {
    g.mutedUntil = Math.max(g.mutedUntil, performance.now() + duration * 1000 + tail);
    g.judge.muteUntil(g.mutedUntil);
  }
}

function cancelGuide(g) {
  clearTimeout(g.guideTimer);
  g.timers.delete(g.guideTimer);
  g.guideTimer = null;
}

function offerGuide(g, target) {
  if (!guide) return;
  function demonstrate() {
    g.guideTimer = null;
    if (g.busy || expired(g) || g.queue[g.index] !== target) return;
    const duration = piano.play(sound.init(), target);
    if (!duration) return;
    muteFor(g, duration, 150);
    g.demo = true;
    flash(g, target, 'example', duration * 1000);
    const feedback = app.querySelector('.feedback');
    feedback.className = 'feedback';
    feedback.textContent = `おてほんは ${noteName(target)}`;
    later(g, () => {
      g.demo = false;
      if (!g.busy) feedback.textContent = 'もういちど ひいてね';
    }, duration * 1000 + 150);
  }
  g.guideTimer = later(g, () => {
    // A correction can already be audible but still need a few more frames to count.
    if (g.judge.hearing(target)) {
      g.guideTimer = later(g, demonstrate, pianoSettings(sensitivity).hold + 60);
    } else {
      demonstrate();
    }
  }, 500);
}

function goalText(g) {
  const goal = comboGoal(g.combo);
  const left = goal - g.combo;
  if (round !== 'timed' && left > g.queue.length - g.index) {
    return g.index === g.queue.length - 1 ? 'さいごの 1もん！' : 'もうすぐ ゴール！';
  }
  const reward = goal === 3 ? 'ジャンプ' : goal === 5 ? 'ほし' : goal === 10 ? 'おうかん' : 'おいわい';
  return `あと ${left}れんぞくで ${reward}！`;
}

function renderGame(g) {
  if (!current(g)) return;
  if (expired(g)) return finish(g);
  const practice = round === 'practice';
  const timed = round === 'timed';
  const target = g.queue[g.index];
  const name = noteName(target);
  const prefix = notePrefix(target);
  if (guide) piano.prepare(sound.init(), target);
  app.innerHTML = `
    <section class="game level-${g.level + 1} round-${round}">
      <div class="top"><span id="counter">${timed ? `${g.score}もん せいかい` : `${g.index + 1}もんめ / 10`}</span>
        <span id="time">${practice ? 'れんしゅう' : 'じゅんびちゅう'}</span>
        <span id="combo">${g.combo}コンボ</span>
        <button class="choice" id="home">もどる</button>
      </div>
      ${timed ? '<div class="countdown"><i></i></div>' : `
      <div class="progress" aria-label="10もんの すすみぐあい">
        ${Array.from({length: 10}, (_, index) => `<i class="${index < g.index ? 'done' : index === g.index ? 'current' : ''}"></i>`).join('')}
      </div>`}
      <div class="question">
        <div class="stage">
        ${poco(pose(g.combo))}
        <div class="prompt">
        ${g.ready ? `
          <span class="prefix">${prefix}</span><strong class="note ${blackHint(target) ? 'accidental' : ''}">${escape(name.slice(prefix.length))}</strong>
          <span>を ひいてね</span>${blackHint(target) ? `<p>${blackHint(target)}</p>` : ''}` : 'マイクの じゅんび'}
        </div></div>
        <div class="feedback" aria-live="polite">${!g.ready ? 'マイクを つかえるように してね' : goalText(g)}</div>
      </div>
      <p class="hint" hidden>よこむきが おすすめ</p>
      <div class="keyboard" aria-label="けんばんの ばしょ">${keyboardMarkup(LEVELS[g.level], {labels: labels && practice})}</div>
      <div class="practice">
        ${practice && g.ready ? `<label><input id="labels" type="checkbox" ${labels ? 'checked' : ''}> けんに なまえを だす</label>` : ''}
        <div class="listening ${g.ready ? 'active' : ''}">
          <span class="ear" aria-hidden="true">👂</span><span id="mic-status">${g.ready ? 'きいているよ' : 'じゅんびちゅう'}</span>
          <div class="meter" role="meter" aria-label="きこえた おとの おおきさ" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>
        </div><button class="choice" id="sensitivity">かんど <span id="sensitivity-label">${TOL[sensitivity].label}</span></button>
        <small class="mic-help">ほんものの ピアノで ひこう。がめんの けんは みるだけだよ</small>
      </div>
    </section>`;
  app.querySelector('#home').onclick = home;
  const labelSwitch = app.querySelector('#labels');
  if (labelSwitch) labelSwitch.onchange = event => {
    labels = event.target.checked;
    app.querySelector('.keyboard').innerHTML = keyboardMarkup(LEVELS[g.level], {labels});
  };
  const sensitivityButton = app.querySelector('#sensitivity');
  if (sensitivityButton) sensitivityButton.onclick = () => {
    const choices = ['loose', 'mid', 'tight'];
    sensitivity = choices[(choices.indexOf(sensitivity) + 1) % choices.length];
    g.judge.configure(pianoSettings(sensitivity));
    app.querySelector('#sensitivity-label').textContent = TOL[sensitivity].label;
  };
  updateHint();
  updateClock(g);
  expose(g);
}

function updateHint() {
  const key = app.querySelector('.game .key.white');
  const hint = app.querySelector('.hint');
  if (key && hint) hint.hidden = !(innerHeight > innerWidth && key.getBoundingClientRect().width < 32);
}

function flash(g, midi, className, duration = 900) {
  const key = app.querySelector(`[data-key="${midi}"]`);
  key?.classList.add(className);
  later(g, () => key?.classList.remove(className), duration);
  return key;
}

function answer(g, midi) {
  if (!current(g) || g.busy || !g.ready) return;
  if (expired(g)) return finish(g);
  const target = g.queue[g.index];
  const result = judge(target, midi);
  if (result === 'wrong' && g.lastMiss?.midi === midi && performance.now() - g.lastMiss.time < 300) return;
  cancelGuide(g);
  const feedback = app.querySelector('.feedback');
  const mascot = app.querySelector('.poco');
  const combo = app.querySelector('#combo');
  feedback.className = 'feedback';
  if (result === 'octave') {
    // オクターブだけ違うときは、今までどおり失点させずに場所を案内する。
    feedback.textContent = `おしい！ ${midi < target ? 'みぎ' : 'ひだり'}の ${noteName(target)}だよ`;
    flash(g, midi, 'wrong');
    flash(g, target, 'reveal');
    offerGuide(g, target);
    return;
  }
  if (result === 'exact') {
    g.busy = true;
    g.score++;
    if (round === 'classic' && g.score === g.queue.length) {
      g.completedAt = performance.now();
      updateClock(g);
    }
    g.combo++;
    g.maxCombo = Math.max(g.combo, g.maxCombo);
    const bonus = g.combo === 3 || g.combo % 5 === 0;
    combo.textContent = `${g.combo}コンボ！`;
    combo.classList.add('combo');
    if (round === 'timed') app.querySelector('#counter').textContent = `${g.score}もん せいかい`;
    else app.querySelector('.progress .current').className = 'done';
    const key = flash(g, midi, 'correct');
    key?.classList.remove('reveal', 'wrong');
    mascot.dataset.pose = pose(g.combo);
    mascot.classList.add(bonus ? 'celebrate' : 'hop');
    feedback.classList.add(bonus ? 'bonus' : 'hit');
    feedback.textContent = bonus ? `${g.combo}コンボ！ ${g.combo >= 10 ? 'すごすぎる！' : 'やったね！'}` : 'せいかい！';
    if (effects) sound.effect(true, {combo: g.combo, onPlay: duration => muteFor(g, duration)});
    burst(key, bonus);
    later(g, () => {
      g.index++;
      g.busy = false;
      if (g.index === g.queue.length) {
        if (round !== 'timed') return finish(g);
        g.queue.push(...questions(LEVELS[g.level].notes, Math.random, target));
      }
      renderGame(g);
    }, 340);
  } else {
    // Suppress duplicate misses, never the correction.
    g.lastMiss = {midi, time: performance.now()};
    g.mistakes++;
    g.combo = 0;
    mascot.dataset.pose = 'listen';
    feedback.classList.add('miss');
    feedback.textContent = `いまのは ${noteName(midi)} だったよ`;
    if (effects) sound.effect(false, {onPlay: duration => muteFor(g, duration)});
    flash(g, midi, 'wrong');
    flash(g, target, 'reveal');
    offerGuide(g, target);
    combo.textContent = '0コンボ';
  }
  expose(g);
}

function burst(key, bonus) {
  if (!key) return;
  const particles = document.createElement('div');
  particles.className = 'particles';
  particles.setAttribute('aria-hidden', 'true');
  const count = bonus ? 16 : 8;
  const radius = bonus ? 92 : 56;
  particles.innerHTML = Array.from({length: count}, (_, i) => {
    const angle = i * 2 * Math.PI / count;
    return `<span style="--x:${Math.cos(angle) * radius}px;--y:${Math.sin(angle) * radius}px">${i % 2 ? '✦' : '★'}</span>`;
  }).join('');
  key.append(particles);
  particles.addEventListener('animationend', () => particles.remove(), {once: true});
}

async function startMic(g) {
  try {
    const mic = await createMic();
    if (!current(g)) {
      mic.close();
      return;
    }
    g.mic = mic;
    g.ready = true;
    g.started = performance.now();
    renderGame(g);
    if (round !== 'practice') g.clock = setInterval(() => updateClock(g), 50);
    const loop = () => {
      if (!current(g)) return;
      const now = performance.now();
      const listening = !g.busy && now >= g.mutedUntil;
      const listener = app.querySelector('.listening');
      if (listener.classList.contains('active') !== listening) {
        listener.classList.toggle('active', listening);
        app.querySelector('#mic-status').textContent = listening ? 'きいているよ' :
          g.busy ? 'せいかい！' : g.demo ? 'おてほん' : 'ちょっと まってね';
      }
      const detection = listening ? detectPiano(mic.read(), mic.sampleRate, sensitivity) : null;
      const meter = app.querySelector('.meter');
      if (meter) {
        const value = detection ? Math.min(100, Math.round(Math.sqrt(detection.rms * 8) * 100)) : 0;
        meter.setAttribute('aria-valuenow', value);
        meter.querySelector('span').style.width = `${value}%`;
      }
      const heard = listening && g.judge.feed(now, detection);
      if (heard) answer(g, heard.midi);
      if (current(g)) g.frame = requestAnimationFrame(loop);
    };
    loop();
  } catch {
    if (!current(g)) return;
    app.querySelector('.feedback').innerHTML = `マイクが つかえないよ。せっていで マイクを オンにしてね
      <button class="action" id="retry">もういちど つなぐ</button>`;
    app.querySelector('#mic-status').textContent = 'マイクを おやすみ';
    app.querySelector('#retry').onclick = () => start(g.level);
  }
}

function finish(g) {
  if (!current(g)) return;
  const timed = round === 'timed';
  const practice = round === 'practice';
  const elapsed = ((g.completedAt ?? performance.now()) - g.started) / 1000;
  const rating = stars(g.mistakes);
  const old = saved(g.level);
  const previous = arcadeBest(g.level);
  const record = timed ? g.score > previous.score :
    rating > old.stars || (!practice && (old.time === null || elapsed < old.time));
  const best = {score: Math.max(g.score, previous.score), combo: Math.max(g.maxCombo, previous.combo)};
  try {
    if (!timed) localStorage.setItem(recordKey(g.level), JSON.stringify(updateBest(old, rating, elapsed, practice)));
    localStorage.setItem(arcadeKey(g.level), JSON.stringify(best));
  } catch { /* 保存不可でも遊べる */ }
  stopGame();
  expose(null);
  if (effects && g.score) sound.finish({perfect: g.maxCombo >= 10});
  app.innerHTML = `<section class="result">
    ${poco(pose(g.maxCombo))}
    <h1>${timed ? 'タイムアップ！' : 'できた！'}</h1>
    ${timed ? `<div id="score">${g.score}もん せいかい</div>
      <p>${g.score ? `30びょうの ベスト ${best.score}もん` : 'つぎは 1もん めざそう！'}</p>` :
      `<div class="stars">${'★'.repeat(rating)}${'☆'.repeat(3 - rating)}</div>`}
    <p id="max-combo">さいこう ${g.maxCombo}コンボ</p>
    ${!timed && !practice ? `<p>タイム ${elapsed.toFixed(1)}びょう</p>` : ''}
    <p>まちがい ${g.mistakes}かい</p>${record ? '<p class="best">じこベスト！</p>' : ''}
    <div class="choices"><button class="action" id="again">もういちど</button>
      <button class="choice" id="levels">レベルを えらぶ</button></div>
    <div class="confetti" aria-hidden="true">${Array.from({length: g.score ? 36 : 0}, (_, index) =>
      `<i style="--left:${(index * 29) % 100}%;--delay:${index % 6 * 0.08}s;--drift:${index % 2 ? 70 : -70}px;--color:hsl(${index * 47} 70% 65%)"></i>`
    ).join('')}</div>
  </section>`;
  app.querySelector('#again').onclick = () => start(g.level);
  app.querySelector('#levels').onclick = home;
}

window.addEventListener('resize', updateHint);
window.addEventListener('pagehide', stopGame);
window.addEventListener('pageshow', event => {
  if (event.persisted && app.querySelector('.game')) home();
});
home();
