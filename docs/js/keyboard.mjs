import { isWhite, noteName } from './logic.mjs';

// White keys establish the geometry; black keys are positioned above their gaps.
export function keyboardMarkup(level, {
  mini = false,
  target = null,
  labels = false,
  interactive = true
} = {}) {
  const whites = [];
  for (let midi = level.from; midi <= level.to; midi++) {
    if (isWhite(midi)) whites.push(midi);
  }

  function key(midi, black = false, left = null) {
    const included = level.notes.includes(midi);
    const tag = mini ? 'div' : 'button';
    const classes = [
      'key',
      black ? 'black' : 'white',
      included ? 'included' : 'disabled',
      target === midi ? 'target' : ''
    ].filter(Boolean).join(' ');
    const style = black
      ? ` style="left:${left}%;--black-width:${60 / whites.length}%"`
      : '';
    const disabled = !mini && (!included || !interactive) ? ' disabled' : '';
    const accessible = mini ? ' aria-hidden="true"' : ` aria-label="${noteName(midi)}"`;
    const targetMark = target === midi ? '<span class="target-star" aria-hidden="true">★</span>' : '';
    const label = labels && !mini ? `<span class="mark">${noteName(midi)}</span>` : '';
    const center = midi === 60 && !mini
      ? '<span class="center-mark"><span class="center-dot"></span><small>まんなか</small></span>'
      : '';
    return `<${tag} class="${classes}" data-key="${midi}"${style}${disabled}${accessible}>${targetMark}${label}${center}</${tag}>`;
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
