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
    cls.browser = None
    cls.fixture = None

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
    if cls.browser:
      cls.browser.close()
    cls.p.stop()
    cls.server.terminate()
    cls.server.wait()

  def context(self, browser='silence.wav', width=390, height=844, mic=True):
    cls = type(self)
    if cls.browser is None or cls.fixture != browser:
      if cls.browser:
        cls.browser.close()
      cls.browser = cls.fake_browser(browser)
      cls.fixture = browser
    context = cls.browser.new_context(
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

  def start(self, page, level=0):
    page.locator(f'[data-level="{level}"]').click()

  def ready(self, page):
    page.wait_for_function('window.__kenban && window.__kenban.ready === true')

  def test_default_microphone_and_level_diagrams(self):
    page = self.page(self.context())
    self.assertEqual(page.locator('[data-mode]').count(), 0)
    self.assertEqual(page.locator('#practice').get_attribute('type'), 'radio')
    counts = page.locator('.level').evaluate_all(
      'cards => cards.map(card => card.querySelectorAll(".white").length)'
    )
    self.assertEqual(counts, [7, 8, 12, 16, 8])
    page.evaluate('localStorage.setItem("kenban:0:mic", JSON.stringify({stars: 99, time: "bad"}))')
    page.reload()
    self.assertEqual(page.locator('.level').count(), 5)

  def test_microphone_matches_real_audio_and_stops_on_return(self):
    context = self.context('c4.wav', mic=True)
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
      context = self.context('silence.wav', width, height, mic=True)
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
    context = self.context('silence.wav', mic=True)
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
    context = self.context('silence.wav', mic=True)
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
        context = self.context('c4.wav', mic=True)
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

  def test_microphone_errors_offer_retry_or_home(self):
    for error in ['NotAllowedError', 'NotFoundError', 'NotReadableError']:
      with self.subTest(error=error):
        context = self.context()
        context.add_init_script(f"""
          const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          let attempts = 0;
          navigator.mediaDevices.getUserMedia = async (...args) => {{
            if (!attempts++) throw new DOMException('internal diagnostic', '{error}');
            return acquire(...args);
          }};
        """)
        page = self.page(context)
        page.locator('[data-level="0"]').click()
        page.locator('#retry').wait_for()
        self.assertIn('マイクが つかえないよ', page.locator('.feedback').inner_text())
        self.assertNotIn(error, page.locator('.feedback').inner_text())
        self.assertEqual(page.locator('#fallback').count(), 0)
        self.assertEqual(page.locator('#home').count(), 1)
        page.locator('#retry').click()
        self.ready(page)
        context.close()

  def test_octave_correction_accepts_the_next_note_immediately(self):
    context = self.context('c4-to-c5.wav', mic=True)
    page = self.page(context, '&q=72')
    page.locator('[data-level="1"]').click()
    self.ready(page)
    page.wait_for_function('document.querySelector(".feedback").textContent.includes("みぎ")')
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)
    # C4→C5 の修正は、案内から600ms以内でも捨ててはいけない。
    page.wait_for_function('window.__kenban.index >= 1', timeout=1600)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)

  def test_high_octave_points_to_the_left(self):
    context = self.context('c5.wav', mic=True)
    page = self.page(context, '&q=60')
    page.locator('[data-level="0"]').click()
    self.ready(page)
    page.wait_for_function('document.querySelector(".feedback").textContent.includes("ひだり")')
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)

  def test_microphone_keyboard_is_noninteractive_and_silent(self):
    context = self.context('silence.wav', mic=True)
    context.add_init_script(TRACK_STREAMS + """
      window.__oscillatorStarts = 0;
      const createOscillator = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function(...args) {
        const source = createOscillator.apply(this, args);
        const start = source.start.bind(source);
        source.start = (...values) => { window.__oscillatorStarts++; return start(...values); };
        return source;
      };
    """)
    page = self.page(context, '&q=60')
    page.locator('[data-level="0"]').click()
    self.ready(page)
    key = page.locator('.keyboard .key[data-key="60"]')
    self.assertNotEqual(key.evaluate('el => el.tagName'), 'BUTTON')
    self.assertNotEqual(key.get_attribute('role'), 'button')
    key.tap()
    page.wait_for_timeout(500)
    self.assertEqual(page.evaluate('window.__soundStarts'), 0)
    self.assertEqual(page.evaluate('window.__oscillatorStarts'), 0)
    self.assertEqual(page.evaluate('window.__kenban.index'), 0)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)
    label = page.locator('#sensitivity-label').inner_text()
    page.locator('#sensitivity').click()
    self.assertNotEqual(page.locator('#sensitivity-label').inner_text(), label)

  def test_practice_labels_fit_widest_level(self):
    for size_name, width, height in SIZES:
      context = self.context(width=width, height=height)
      page = self.page(context)
      page.locator('#practice').check()
      page.locator('[data-level="4"]').click()
      self.ready(page)
      page.locator('#labels').check()
      self.assertIn('ド♯', page.locator('.keyboard').inner_text())
      self.assertNotIn('♭', page.locator('.keyboard').inner_text())
      self.no_overflow(page, width)
      page.screenshot(path=str(SHOTS / f'{size_name}-practice-labels-level5.png'))
      context.close()


if __name__ == '__main__':
  unittest.main(verbosity=2)
