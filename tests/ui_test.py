"""Run serially: heavy-run --name kenban-doko -- <python> tests/ui_test.py."""

import math
from pathlib import Path
import socket
import struct
import subprocess
import sys
import time
import unittest
import urllib.request
import wave

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT / 'tests' / 'shots'
AUDIO = ROOT / 'tests' / 'audio-fixtures'
URL = 'http://127.0.0.1:18765/?test=1'
SIZES = [('iphone-tate', 390, 844), ('iphone-yoko', 844, 390), ('mac', 1280, 800)]

TRACK_STREAMS = """
window.__tracks = [];
window.__soundStarts = 0;
const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async (...args) => {
  const stream = await acquire(...args);
  window.__tracks.push(...stream.getTracks());
  if (window.__delayMic) {
    await new Promise(resolve => { window.__releaseMic = resolve; });
  }
  return stream;
};
const createSource = AudioContext.prototype.createBufferSource;
AudioContext.prototype.createBufferSource = function(...args) {
  const source = createSource.apply(this, args);
  const start = source.start.bind(source);
  source.start = (...values) => {
    window.__soundStarts++;
    return start(...values);
  };
  return source;
};
"""


def write_capture(path, sound, midi=60, change=None):
  """Three seconds to prepare/shoot the UI, then a piano-like C4."""
  sample_rate = 44100
  frames = bytearray()
  for i in range(sample_rate * 7):
    t = i / sample_rate - 3
    value = 0
    if sound and 0 <= t < 3:
      note = change[1] if change and t >= change[0] else midi
      frequency = 440 * 2 ** ((note - 69) / 12)
      envelope = min(t * 30, 1) * math.exp(-0.65 * t)
      value = sum(
        gain * math.sin(2 * math.pi * frequency * harmonic * t)
        for harmonic, gain in [(1, .48), (2, .2), (3, .1), (4, .05)]
      ) * envelope
    frames.extend(struct.pack('<h', int(value * 24000)))
  with wave.open(str(path), 'wb') as output:
    output.setparams((1, 2, sample_rate, 0, 'NONE', 'not compressed'))
    output.writeframes(frames)


class UI(unittest.TestCase):
  @classmethod
  def setUpClass(cls):
    global URL
    # 既に起動している開発サーバーを使わず、この試験のサーバーを所有する。
    with socket.socket() as reservation:
      reservation.bind(('127.0.0.1', 0))
      port = reservation.getsockname()[1]
    URL = f'http://127.0.0.1:{port}/?test=1'
    SHOTS.mkdir(exist_ok=True)
    AUDIO.mkdir(exist_ok=True)
    write_capture(AUDIO / 'c4.wav', True)
    write_capture(AUDIO / 'silence.wav', False)
    write_capture(AUDIO / 'c4-to-c5.wav', True, change=(.4, 72))
    write_capture(AUDIO / 'c5.wav', True, midi=72)
    cls.server = subprocess.Popen(
      [sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '--directory', str(ROOT / 'docs')],
      stdout=subprocess.DEVNULL,
      stderr=subprocess.DEVNULL,
    )
    for _ in range(50):
      try:
        urllib.request.urlopen(URL, timeout=.2).close()
        break
      except OSError:
        time.sleep(.1)
    else:
      raise RuntimeError('Local test server did not start')
    cls.p = sync_playwright().start()
    cls.browser = cls.p.chromium.launch(headless=True, channel='chrome')
    cls.mic_browser = cls.fake_browser('c4.wav')
    cls.silent_browser = cls.fake_browser('silence.wav')

  @classmethod
  def fake_browser(cls, filename):
    return cls.p.chromium.launch(
      headless=True,
      channel='chrome',
      args=[
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        f'--use-file-for-fake-audio-capture={AUDIO / filename}',
      ],
    )

  @classmethod
  def tearDownClass(cls):
    cls.silent_browser.close()
    cls.mic_browser.close()
    cls.browser.close()
    cls.p.stop()
    cls.server.terminate()
    cls.server.wait()

  def context(self, browser=None, width=390, height=844, mic=False):
    context = (browser or self.browser).new_context(
      viewport={'width': width, 'height': height},
      is_mobile=width < 1000,
      has_touch=width < 1000,
      permissions=['microphone'] if mic else [],
    )
    self.addCleanup(context.close)
    return context

  def page(self, context, query=''):
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    self.addCleanup(lambda: self.assertEqual(errors, [], 'Browser JavaScript errors'))
    page.goto(URL + query)
    return page

  def no_overflow(self, page, width):
    self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), width)

  def start(self, page, mode='screen', level=0):
    page.locator(f'[data-mode="{mode}"]').click()
    page.locator(f'[data-level="{level}"]').click()

  def ready(self, page):
    page.wait_for_function('window.__kenban && window.__kenban.ready === true')

  def test_default_microphone_and_level_diagrams(self):
    page = self.page(self.context())
    self.assertEqual(page.locator('[data-mode="mic"]').get_attribute('aria-pressed'), 'true')
    self.assertEqual(page.locator('[data-mode]').first.get_attribute('data-mode'), 'mic')
    self.assertIn('ほんものピアノで あそぶ', page.locator('[data-mode="mic"]').inner_text())
    counts = page.locator('.level').evaluate_all(
      'cards => cards.map(card => card.querySelectorAll(".white").length)'
    )
    self.assertEqual(counts, [7, 8, 12, 16, 8])
    page.evaluate('localStorage.setItem("kenban:0:mic", JSON.stringify({stars: 99, time: "bad"}))')
    page.reload()
    self.assertEqual(page.locator('.level').count(), 5)

  def test_all_levels_and_sizes(self):
    for size_name, width, height in SIZES:
      context = self.context(width=width, height=height)
      page = self.page(context)
      self.no_overflow(page, width)
      page.screenshot(path=str(SHOTS / f'{size_name}-home.png'), full_page=True)
      for mode in ['screen', 'name']:
        for level in range(5):
          with self.subTest(size=size_name, mode=mode, level=level + 1):
            self.start(page, mode, level)
            self.assertEqual(page.locator('.progress i').count(), 10)
            if height > width:
              self.assertGreaterEqual(page.locator('.keyboard .white').first.bounding_box()['height'], 180)
            self.no_overflow(page, width)
            page.screenshot(path=str(SHOTS / f'{size_name}-{mode}-level{level + 1}.png'))
            for index in range(10):
              page.wait_for_function('(i) => window.__kenban.index === i', arg=index)
              self.no_overflow(page, width)
              answer = page.evaluate('window.__kenban.answer')
              key = 'key' if mode == 'screen' else 'answer'
              page.locator(f'[data-{key}="{answer}"]').click()
            page.get_by_text('できた！', exact=True).wait_for()
            self.no_overflow(page, width)
            self.assertGreater(page.locator('.confetti i').count(), 0)
            self.assertNotEqual(page.locator('.confetti i').first.evaluate('el => getComputedStyle(el).animationName'), 'none')
            page.screenshot(path=str(SHOTS / f'{size_name}-{mode}-level{level + 1}-result.png'))
            page.locator('#levels').click()
      context.close()

  def test_microphone_matches_real_audio_and_stops_on_return(self):
    context = self.context(self.mic_browser, mic=True)
    context.add_init_script(TRACK_STREAMS)
    page = self.page(context, '&q=60')
    page.locator('[data-level="0"]').click()
    self.ready(page)
    page.wait_for_function('window.__kenban.index >= 1', timeout=15000)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)
    self.assertTrue(page.evaluate('window.__tracks.some(track => track.readyState === "live")'))
    page.locator('#home').click()
    page.wait_for_function('window.__tracks.length && window.__tracks.every(track => track.readyState === "ended")')
    page.wait_for_timeout(650)
    self.assertEqual(page.locator('.level').count(), 5)

  def test_microphone_screenshots_for_all_levels_and_sizes(self):
    for size_name, width, height in SIZES:
      context = self.context(self.silent_browser, width, height, mic=True)
      page = self.page(context)
      for level in range(5):
        with self.subTest(size=size_name, level=level + 1):
          page.locator(f'[data-level="{level}"]').click()
          self.ready(page)
          self.no_overflow(page, width)
          self.assertEqual(page.locator('.ear').count(), 1)
          self.assertNotEqual(page.locator('.ear').evaluate('el => getComputedStyle(el).animationName'), 'none')
          self.assertEqual(page.locator('.meter').count(), 1)
          white_width = page.locator('.keyboard .white').first.bounding_box()['width']
          hint = page.get_by_text('よこむきが おすすめ', exact=True)
          if height > width and white_width < 32:
            self.assertTrue(hint.is_visible())
          else:
            self.assertFalse(hint.is_visible())
          if height > width and level == 3:
            box = page.locator('.keyboard').bounding_box()
            self.assertLessEqual(box['x'], 1)
            self.assertGreaterEqual(box['width'], width - 2)
          page.screenshot(path=str(SHOTS / f'{size_name}-mic-level{level + 1}.png'))
          page.locator('#home').click()
      context.close()

  def test_pending_microphone_return_closes_late_stream(self):
    context = self.context(self.silent_browser, mic=True)
    context.add_init_script(TRACK_STREAMS + '\nwindow.__delayMic = true;')
    page = self.page(context)
    page.locator('[data-level="0"]').click()
    page.wait_for_function('typeof window.__releaseMic === "function"')
    self.assertFalse(page.evaluate('window.__kenban.ready'))
    started = page.evaluate('window.__kenban.started')
    page.wait_for_timeout(350)
    self.assertEqual(page.evaluate('window.__kenban.started'), started)
    self.assertNotRegex(page.locator('#time').inner_text(), r'[1-9]')
    page.locator('#home').click()
    page.evaluate('window.__releaseMic()')
    page.wait_for_function('window.__tracks.length && window.__tracks.every(track => track.readyState === "ended")')
    page.wait_for_timeout(350)
    self.assertEqual(page.locator('.level').count(), 5)

  def test_microphone_timer_starts_after_preparation(self):
    context = self.context(self.silent_browser, mic=True)
    context.add_init_script(TRACK_STREAMS + '\nwindow.__delayMic = true;')
    page = self.page(context)
    page.locator('[data-level="0"]').click()
    page.wait_for_function('typeof window.__releaseMic === "function"')
    page.wait_for_timeout(650)
    self.assertFalse(page.evaluate('window.__kenban.ready'))
    page.evaluate('window.__releaseMic()')
    self.ready(page)
    self.assertLess(page.evaluate('performance.now() - window.__kenban.started'), 400)

  def test_microphone_octave_guidance_and_sustained_wrong_note(self):
    for target, level, feedback in [(72, 1, 'みぎ'), (62, 0, 'いまのは')]:
      with self.subTest(target=target):
        context = self.context(self.mic_browser, mic=True)
        page = self.page(context, f'&q={target}')
        page.locator(f'[data-level="{level}"]').click()
        self.ready(page)
        page.wait_for_function(
          '(text) => document.querySelector(".feedback").textContent.includes(text)',
          arg=feedback,
          timeout=15000,
        )
        expected_mistakes = 0 if target == 72 else 1
        self.assertEqual(page.evaluate('window.__kenban.mistakes'), expected_mistakes)
        self.assertEqual(page.evaluate('window.__kenban.index'), 0)
        page.wait_for_timeout(1200)
        self.assertEqual(page.evaluate('window.__kenban.mistakes'), expected_mistakes)
        context.close()

  def test_microphone_errors_have_child_message_and_fallback(self):
    for error in ['NotAllowedError', 'NotFoundError', 'NotReadableError']:
      with self.subTest(error=error):
        context = self.context()
        context.add_init_script(f'''
          navigator.mediaDevices.getUserMedia = async () => {{
            throw new DOMException('internal diagnostic', '{error}');
          }};
        ''')
        page = self.page(context)
        page.locator('[data-level="0"]').click()
        page.locator('#fallback').wait_for()
        self.assertIn('マイクが つかえないよ', page.locator('.feedback').inner_text())
        self.assertNotIn(error, page.locator('.feedback').inner_text())
        self.assertIn('がめんで おす', page.locator('#fallback').inner_text())
        page.locator('#fallback').click()
        self.assertEqual(page.evaluate('window.__kenban.mode'), 'screen')
        self.ready(page)
        context.close()

  def test_octave_correction_accepts_the_next_note_immediately(self):
    browser = self.fake_browser('c4-to-c5.wav')
    self.addCleanup(browser.close)
    context = self.context(browser, mic=True)
    page = self.page(context, '&q=72')
    page.locator('[data-level="1"]').click()
    self.ready(page)
    page.wait_for_function('document.querySelector(".feedback").textContent.includes("みぎ")')
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)
    # C4→C5 の修正は、案内から600ms以内でも捨ててはいけない。
    page.wait_for_function('window.__kenban.index >= 1', timeout=1600)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)

  def test_high_octave_points_to_the_left(self):
    browser = self.fake_browser('c5.wav')
    self.addCleanup(browser.close)
    context = self.context(browser, mic=True)
    page = self.page(context, '&q=60')
    page.locator('[data-level="0"]').click()
    self.ready(page)
    page.wait_for_function('document.querySelector(".feedback").textContent.includes("ひだり")')
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)

  def test_correct_and_wrong_feedback_do_not_restore_old_game(self):
    page = self.page(self.context())
    for correct in [True, False]:
      with self.subTest(correct=correct):
        self.start(page)
        answer = page.evaluate('window.__kenban.answer')
        other = next(note for note in [60, 62, 64, 65, 67] if note != answer)
        if correct:
          page.locator(f'[data-key="{answer}"]').click()
          self.assertGreater(page.locator('.particles span').count(), 0)
          self.assertNotEqual(page.locator('.particles span').first.evaluate('el => getComputedStyle(el).animationName'), 'none')
        else:
          # click()の自動安定待ちは揺れ終了後に再試行するため、二重タップに
          # ならないことがある。同じイベントループで2回のpointerdownを送る。
          page.locator(f'[data-key="{other}"]').evaluate('''key => {
            key.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
            key.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
          }''')
          self.assertEqual(page.evaluate('window.__kenban.mistakes'), 1)
        page.locator('#home').click()
        page.wait_for_timeout(1100)
        self.assertEqual(page.locator('.level').count(), 5)
    self.start(page)
    answer = page.evaluate('window.__kenban.answer')
    page.locator(f'[data-key="{answer}"]').click()
    page.locator('#home').click()
    self.start(page, level=1)
    page.wait_for_timeout(650)
    self.assertEqual(page.evaluate('window.__kenban.index'), 0)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)

  def test_delayed_piano_loading_is_cancelled_when_returning(self):
    context = self.context(self.silent_browser, mic=True)
    context.add_init_script(TRACK_STREAMS)
    page = self.page(context)
    pending = []
    page.route('**/sound/*.mp3', lambda route: pending.append(route))
    page.locator('[data-level="0"]').click()
    self.ready(page)
    page.locator('[data-key="60"]').click()
    page.wait_for_timeout(100)
    self.assertTrue(pending, 'Expected a pending piano sample request')
    page.locator('#home').click()
    for route in pending:
      filename = route.request.url.rsplit('/', 1)[-1]
      route.fulfill(path=str(ROOT / 'docs' / 'sound' / filename), content_type='audio/mpeg')
    page.wait_for_timeout(600)
    self.assertEqual(page.evaluate('window.__soundStarts'), 0)
    self.assertEqual(page.locator('.level').count(), 5)

  def test_microphone_keyboard_plays_without_answering(self):
    context = self.context(self.silent_browser, mic=True)
    context.add_init_script(TRACK_STREAMS)
    page = self.page(context, '&q=60')
    page.locator('[data-level="0"]').click()
    self.ready(page)
    page.locator('[data-key="60"]').click()
    page.wait_for_function('window.__soundStarts > 0')
    page.wait_for_timeout(1150)
    self.assertEqual(page.evaluate('window.__kenban.index'), 0)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)
    label = page.locator('#sensitivity-label').inner_text()
    page.locator('#sensitivity').click()
    self.assertNotEqual(page.locator('#sensitivity-label').inner_text(), label)

  def test_practice_labels_fit_widest_level(self):
    for size_name, width, height in SIZES:
      context = self.context(width=width, height=height)
      page = self.page(context)
      page.locator('[data-mode="screen"]').click()
      page.locator('#practice').check()
      page.locator('[data-level="3"]').click()
      page.locator('#labels').check()
      self.no_overflow(page, width)
      page.screenshot(path=str(SHOTS / f'{size_name}-practice-labels-level4.png'))
      context.close()


if __name__ == '__main__':
  unittest.main(verbosity=2)
