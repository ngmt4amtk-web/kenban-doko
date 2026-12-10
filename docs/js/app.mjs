import {LEVELS, noteName, blackHint, questions, stars, judge, readBest, updateBest} from './logic.mjs';
import {TOL, detect, createMic} from './pitch.js';
import {createMicJudge} from './mic-judge.mjs';
import {createSound, audioSession} from './sound.mjs';
import {keyboardMarkup} from './keyboard.mjs';

const app = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const testing = params.get('test') === '1';
const sound = createSound();
let mode = 'mic';
let practice = false;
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
  sound.stop();
  audioSession('playback');
}

function saved(level, selectedMode = mode) {
  try {
    return readBest(localStorage, `kenban:${level}:${selectedMode}`);
  } catch {
    return {stars: 0, time: null};
  }
}

function expose(g) {
  if (!testing) return;
  window.__kenban = g ? {
    answer: g.queue[g.index], index: g.index, mode, mistakes: g.mistakes,
    ready: g.ready, started: g.started, gameId: g.id
  } : {mode, ready: false};
}

function home() {
  stopGame();
  app.innerHTML = `
    <section class="intro">
      <h1>けんばん どこだ？</h1>
      <p>ピアノで ひいて、ばしょを おぼえよう</p>
      <button class="choice mic-primary ${mode === 'mic' ? 'selected' : ''}"
        data-mode="mic" aria-pressed="${mode === 'mic'}">ほんものピアノで あそぶ</button>
      <p class="backup-label">ピアノが ないときは:</p>
      <div class="choices secondary">
        ${[['screen', 'がめんで おす'], ['name', 'なまえを こたえる']].map(([value, name]) => `
          <button class="choice ${mode === value ? 'selected' : ''}"
            data-mode="${value}" aria-pressed="${mode === value}">${name}</button>
        `).join('')}
      </div>
      <label><input id="practice" type="checkbox" ${practice ? 'checked' : ''}>
        れんしゅう（じかんなし・なまえを だせる）</label>
      <div class="levels">
        ${LEVELS.map((level, index) => {
          const best = saved(index);
          return `<button class="level" data-level="${index}">
            <strong>レベル ${index + 1}</strong><span>${level.name}</span>
            <div class="mini keyboard">${keyboardMarkup(level, {mini: true})}</div>
            <small>${level.range}</small>
            <small>${'★'.repeat(best.stars)}${'☆'.repeat(3 - best.stars)}
              ${best.time !== null ? `・${best.time.toFixed(1)}びょう` : ''}</small>
          </button>`;
        }).join('')}
      </div>
      <p class="credit">Salamander Grand Piano, Alexander Holm, CC BY 3.0</p>
    </section>`;
  app.querySelectorAll('[data-mode]').forEach(button => {
    button.onclick = () => {
      mode = button.dataset.mode;
      home();
    };
  });
  app.querySelector('#practice').onchange = event => { practice = event.target.checked; };
  app.querySelectorAll('[data-level]').forEach(button => {
    button.onclick = () => start(Number(button.dataset.level));
  });
  expose(null);
}

function start(level) {
  stopGame();
  sound.init();
  audioSession(mode === 'mic' ? 'play-and-record' : 'playback');
  const g = {
    id: gameNumber, level, queue: questions(LEVELS[level].notes), index: 0,
    mistakes: 0, combo: 0, started: null, ready: mode !== 'mic', busy: false,
    timers: new Set(), judge: createMicJudge(TOL[sensitivity]), mic: null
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
  if (g.ready) g.started = performance.now();
  renderGame(g);
  g.clock = setInterval(() => {
    const time = app.querySelector('#time');
    if (current(g) && time && !practice) {
      time.textContent = g.started === null ? 'じゅんびちゅう' :
        `タイム ${((performance.now() - g.started) / 1000).toFixed(1)}`;
    }
  }, 100);
  if (mode === 'mic') startMic(g);
}

function muteFor(g, duration) {
  if (current(g) && mode === 'mic') {
    g.judge.muteUntil(performance.now() + (duration + 0.5) * 1000);
  }
}

function play(g, midi) {
  sound.piano(midi, {
    short: mode === 'mic', valid: () => current(g),
    onPlay: duration => muteFor(g, duration)
  });
}

function renderGame(g) {
  if (!current(g)) return;
  const target = g.queue[g.index];
  const name = noteName(target);
  const prefix = name.startsWith('したの') ? 'したの' : name.startsWith('うえの') ? 'うえの' : '';
  app.innerHTML = `
    <section class="game level-${g.level + 1}">
      <div class="top"><span>${g.index + 1}もんめ / 10</span>
        <span id="time">${practice ? '' : g.ready ? 'タイム 0.0' : 'じゅんびちゅう'}</span>
        <span id="combo">${g.combo >= 3 ? `<span class="combo">${g.combo}コンボ！</span>` : ''}</span>
        <button class="choice" id="home">もどる</button>
      </div>
      <div class="progress" aria-label="10もんの すすみぐあい">
        ${Array.from({length: 10}, (_, index) => `<i class="${index < g.index ? 'done' : index === g.index ? 'current' : ''}"></i>`).join('')}
      </div>
      <div class="question">
        ${mode === 'name' ? '<p>この おとの なまえは？</p>' : `
          <span class="prefix">${prefix}</span><strong class="note">${escape(name.slice(prefix.length))}</strong>
          <span>${mode === 'mic' ? ' を ひいてね' : ' は どこ？'}</span><p>${blackHint(target)}</p>`}
        <div class="feedback" aria-live="polite">${mode === 'mic' && !g.ready ? 'マイクを じゅんびしているよ' : ''}</div>
      </div>
      <p class="hint" hidden>よこむきが おすすめ</p>
      <div class="keyboard">${keyboardMarkup(LEVELS[g.level], {
        target: mode === 'name' ? target : null, labels: labels && practice
      })}</div>
      ${mode === 'name' ? `<div class="answers">${LEVELS[g.level].notes.map(note => `
        <button class="answer" data-answer="${note}">${noteName(note)}</button>`).join('')}</div>` : ''}
      <div class="practice">
        ${practice ? `<label><input id="labels" type="checkbox" ${labels ? 'checked' : ''}> けんに なまえを だす</label>` : ''}
        ${mode === 'mic' ? `<div class="listening ${g.ready ? 'active' : ''}">
          <span class="ear" aria-hidden="true">👂</span><span id="mic-status">${g.ready ? 'きいているよ' : 'じゅんびちゅう'}</span>
          <div class="meter" role="meter" aria-label="きこえた おとの おおきさ" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>
        </div><button class="choice" id="sensitivity">きこえない？</button><span id="sensitivity-label">${TOL[sensitivity].label}</span>` : ''}
      </div>
    </section>`;
  app.querySelector('#home').onclick = home;
  app.querySelectorAll('[data-key]').forEach(button => {
    button.addEventListener('pointerdown', () => {
      const midi = Number(button.dataset.key);
      play(g, midi);
      if (mode === 'screen') answer(g, midi);
    });
  });
  app.querySelectorAll('[data-answer]').forEach(button => {
    button.onclick = () => answer(g, Number(button.dataset.answer));
  });
  const labelSwitch = app.querySelector('#labels');
  if (labelSwitch) labelSwitch.onchange = event => {
    labels = event.target.checked;
    renderGame(g);
  };
  const sensitivityButton = app.querySelector('#sensitivity');
  if (sensitivityButton) sensitivityButton.onclick = () => {
    const choices = ['loose', 'mid', 'tight'];
    sensitivity = choices[(choices.indexOf(sensitivity) + 1) % choices.length];
    g.judge.configure(TOL[sensitivity]);
    app.querySelector('#sensitivity-label').textContent = TOL[sensitivity].label;
  };
  updateHint();
  expose(g);
  if (mode === 'name') play(g, target);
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
  const target = g.queue[g.index];
  const result = judge(target, midi);
  const feedback = app.querySelector('.feedback');
  g.busy = true;
  if (mode === 'mic' && result === 'octave') {
    feedback.textContent = `おしい！ もうすこし ${midi < target ? 'みぎ' : 'ひだり'} の ${noteName(target)}だよ`;
    flash(g, midi, 'wrong');
    flash(g, target, 'reveal');
    g.busy = false;
    return;
  }
  if (result === 'exact') {
    g.combo++;
    const key = flash(g, midi, 'correct');
    feedback.textContent = 'せいかい！';
    sound.effect(true, {onPlay: duration => muteFor(g, duration)});
    burst(key);
    later(g, () => {
      g.index++;
      g.busy = false;
      if (g.index === 10) finish(g);
      else renderGame(g);
    }, 450);
  } else {
    g.mistakes++;
    g.combo = 0;
    feedback.textContent = mode === 'mic' ? `いまのは ${noteName(midi)} だったよ` : 'おしい！ もういちど';
    sound.effect(false, {onPlay: duration => muteFor(g, duration)});
    flash(g, midi, 'wrong');
    flash(g, target, 'reveal');
    app.querySelector('#combo').textContent = '';
    later(g, () => { g.busy = false; }, 650);
  }
  expose(g);
}

function burst(key) {
  if (!key) return;
  const particles = document.createElement('div');
  particles.className = 'particles';
  particles.innerHTML = Array.from({length: 8}, (_, index) => `
    <span style="left:50%;top:60%;--x:${Math.cos(index * Math.PI / 4) * 55}px;--y:${Math.sin(index * Math.PI / 4) * 55}px">${index % 2 ? '♪' : '★'}</span>`).join('');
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
    const loop = () => {
      if (!current(g)) return;
      const detection = detect(mic.read(), mic.sampleRate);
      const meter = app.querySelector('.meter');
      if (meter) {
        const value = Math.min(100, Math.round(detection.rms * 650));
        meter.setAttribute('aria-valuenow', value);
        meter.querySelector('span').style.width = `${value}%`;
      }
      const heard = g.busy ? null : g.judge.feed(performance.now(), detection);
      if (heard) answer(g, heard.midi);
      g.frame = requestAnimationFrame(loop);
    };
    loop();
  } catch {
    if (!current(g)) return;
    app.querySelector('.feedback').innerHTML = `マイクが つかえないよ。せんせいに きいてね
      <button class="action" id="fallback">がめんで おす で あそぶ</button>`;
    app.querySelector('#mic-status').textContent = 'マイクを おやすみ';
    app.querySelector('#fallback').onclick = () => {
      mode = 'screen';
      start(g.level);
    };
  }
}

function finish(g) {
  const elapsed = (performance.now() - g.started) / 1000;
  const rating = stars(g.mistakes);
  const old = saved(g.level);
  const record = rating > old.stars || (!practice && (old.time === null || elapsed < old.time));
  const best = updateBest(old, rating, elapsed, practice);
  try { localStorage.setItem(`kenban:${g.level}:${mode}`, JSON.stringify(best)); } catch { /* 保存不可でも遊べる */ }
  stopGame();
  app.innerHTML = `<section class="result">
    <h1>できた！</h1><div class="stars">${'★'.repeat(rating)}${'☆'.repeat(3 - rating)}</div>
    ${practice ? '' : `<p>タイム ${elapsed.toFixed(1)}びょう</p>`}
    <p>まちがい ${g.mistakes}かい</p>${record ? '<p>じこベスト！</p>' : ''}
    <div class="choices"><button class="action" id="again">もういちど</button>
      <button class="choice" id="levels">レベルを えらぶ</button></div>
    <div class="confetti" aria-hidden="true">${Array.from({length: 36}, (_, index) =>
      `<i style="--left:${(index * 29) % 100}%;--delay:${index % 6 * 0.08}s;--drift:${index % 2 ? 70 : -70}px;--color:hsl(${index * 47} 70% 65%)"></i>`
    ).join('')}</div>
  </section>`;
  app.querySelector('#again').onclick = () => start(g.level);
  app.querySelector('#levels').onclick = home;
}

window.addEventListener('resize', updateHint);
window.addEventListener('pagehide', stopGame);
home();
