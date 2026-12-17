import { isWhite, noteName, notePrefix } from './logic.mjs?v=4';

// White keys establish the geometry; black keys are positioned above their gaps.
export function keyboardMarkup(level, {
  mini = false,
  labels = false
} = {}) {
  const whites = [];
  for (let midi = level.from; midi <= level.to; midi++) {
    if (isWhite(midi)) whites.push(midi);
  }

  function key(midi, black = false, left = null) {
    const included = level.notes.includes(midi);
    const classes = [
      'key',
      black ? 'black' : 'white',
      included ? 'included' : 'disabled'
    ].filter(Boolean).join(' ');
    const style = black
      ? ` style="left:${left}%;--black-width:${60 / whites.length}%"`
      : '';
    const accessible = mini ? '' : ` role="img" aria-label="${noteName(midi)}"`;
    const prefix = notePrefix(midi);
    const label = labels && !mini
      ? `<span class="mark">${prefix ? `<small>${prefix}</small>` : ''}${noteName(midi).slice(prefix.length)}</span>` : '';
    const center = midi === 60 && !mini
      ? '<span class="center-mark"><span class="center-dot"></span><small>まんなか</small></span>'
      : '';
    return `<div class="${classes}" data-key="${midi}"${style}${accessible}>${label}${center}</div>`;
  }

  const keys = whites.map(midi => key(midi));
  for (let midi = level.from; midi <= level.to; midi++) {
    if (isWhite(midi)) continue;
    const previous = whites.indexOf(midi - 1);
    if (previous < 0 || previous === whites.length - 1) continue;
    keys.push(key(midi, true, (previous + 1) / whites.length * 100));
  }
  return keys.join('\n');
}
