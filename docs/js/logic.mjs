const WHITE_PITCHES = [0, 2, 4, 5, 7, 9, 11];
const NAMES = [
  'ド', 'ド♯（レ♭）', 'レ', 'レ♯（ミ♭）', 'ミ', 'ファ',
  'ファ♯（ソ♭）', 'ソ', 'ソ♯（ラ♭）', 'ラ', 'ラ♯（シ♭）', 'シ'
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
    name: 'ドから うえのドまで',
    range: 'まんなかの ド〜うえのド',
    notes: [60, 62, 64, 65, 67, 69, 71, 72],
    from: 60,
    to: 72
  },
  {
    name: 'したのラ・シと うえのド・レ・ミ',
    range: 'したのラ〜うえのミ',
    notes: [57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76],
    from: 57,
    to: 76
  },
  {
    name: 'ひろげよう',
    range: 'したのファ〜うえのソ',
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

export function noteName(midi) {
  const prefix = midi < 60 ? 'したの' : midi >= 72 ? 'うえの' : '';
  return prefix + NAMES[(midi % 12 + 12) % 12];
}

export function blackHint(midi) {
  return isWhite(midi) ? '' : `${noteName(midi - 1)}の みぎの くろ`;
}

export function questions(notes, random = Math.random) {
  if (!notes.length) return [];
  const result = [];
  while (result.length < 10) {
    const pool = [...notes];
    for (let index = pool.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [pool[index], pool[other]] = [pool[other], pool[index]];
    }
    if (pool.length > 1 && pool[0] === result.at(-1)) {
      [pool[0], pool[1]] = [pool[1], pool[0]];
    }
    result.push(...pool);
  }
  return result.slice(0, 10);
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
