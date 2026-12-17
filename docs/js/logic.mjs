const WHITE_PITCHES = [0, 2, 4, 5, 7, 9, 11];
const NAMES = [
  'ド', 'ド♯', 'レ', 'レ♯', 'ミ', 'ファ',
  'ファ♯', 'ソ', 'ソ♯', 'ラ', 'ラ♯', 'シ'
];

export const LEVELS = [
  {
    name: 'ドレミファソ',
    range: 'まんなかの ド〜ソ',
    notes: [60, 62, 64, 65, 67],
    from: 60,
    to: 71
  },
  {
    name: 'ド〜たかいド',
    range: 'まんなかの ド〜たかいド',
    notes: [60, 62, 64, 65, 67, 69, 71, 72],
    from: 60,
    to: 72
  },
  {
    name: 'ひくいラ〜たかいミ',
    range: 'ひくいラ〜たかいミ',
    notes: [57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76],
    from: 57,
    to: 76
  },
  {
    name: 'ひろげよう',
    range: 'ひくいファ〜たかいソ',
    notes: [53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79],
    from: 53,
    to: 79
  },
  {
    name: 'くろいけん',
    range: 'まんなかの ド〜シと くろいけん',
    notes: Array.from({length: 12}, (_, index) => 60 + index),
    from: 60,
    to: 72
  }
];

export function isWhite(midi) {
  return WHITE_PITCHES.includes((midi % 12 + 12) % 12);
}

export function notePrefix(midi) {
  return midi < 60 ? 'ひくい' : midi >= 72 ? 'たかい' : '';
}

export function noteName(midi) {
  return notePrefix(midi) + NAMES[(midi % 12 + 12) % 12];
}

export function blackHint(midi) {
  return isWhite(midi) ? '' : `${noteName(midi - 1)}の みぎの くろ`;
}

export function questions(notes, random = Math.random, previous = null) {
  if (!notes.length) return [];
  const result = [];
  while (result.length < 10) {
    const pool = [...notes];
    for (let index = pool.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [pool[index], pool[other]] = [pool[other], pool[index]];
    }
    if (pool.length > 1 && pool[0] === (result.at(-1) ?? previous)) {
      [pool[0], pool[1]] = [pool[1], pool[0]];
    }
    result.push(...pool);
  }
  return result.slice(0, 10);
}

export const LIMIT_MS = 30000;

export function readArcadeBest(storage, key) {
  try {
    const value = JSON.parse(storage.getItem(key));
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
    return {score: count(value?.score), combo: Math.min(count(value?.combo), count(value?.score))};
  } catch {
    return {score: 0, combo: 0};
  }
}

export function comboGoal(combo) {
  return combo < 3 ? 3 : combo < 5 ? 5 : (Math.floor(combo / 5) + 1) * 5;
}

export function stars(mistakes) {
  return mistakes === 0 ? 3 : mistakes <= 2 ? 2 : 1;
}

export function judge(target, heard) {
  if (target === heard) return 'exact';
  return (target - heard) % 12 === 0 ? 'octave' : 'wrong';
}

// Old or corrupt storage must never prevent opening the level selection.
export function normalizeBest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {stars: 0, time: null};
  }
  return {
    stars: typeof value.stars === 'number' && Number.isFinite(value.stars)
      ? Math.max(0, Math.min(3, Math.trunc(value.stars))) : 0,
    time: typeof value.time === 'number' && Number.isFinite(value.time) && value.time >= 0
      ? value.time : null
  };
}

export function readBest(storage, key) {
  try {
    return normalizeBest(JSON.parse(storage.getItem(key)));
  } catch {
    return normalizeBest(null);
  }
}

export function updateBest(previous, earnedStars, time, practice = false) {
  const old = normalizeBest(previous);
  const current = normalizeBest({stars: earnedStars, time});
  return {
    stars: Math.max(old.stars, current.stars),
    time: practice || current.time === null ? old.time
      : old.time === null ? current.time : Math.min(old.time, current.time)
  };
}
