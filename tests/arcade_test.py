"""Timed microphone regressions, using synthetic analyser input and a virtual clock."""

import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import unittest
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
INJECT_MIC = '''
window.testNote = null;
window.delayMic = false;
navigator.mediaDevices.getUserMedia = async () => {
  const audio = new AudioContext();
  const stream = audio.createMediaStreamDestination().stream;
  if (window.delayMic) await new Promise(resolve => window.releaseMic = resolve);
  return stream;
};
AnalyserNode.prototype.getFloatTimeDomainData = function(data) {
  const freq = window.testNote === null ? 0 : 440 * 2 ** ((window.testNote - 69) / 12);
  for (let i = 0; i < data.length; i++)
    data[i] = freq ? 0.35 * Math.sin(2 * Math.PI * freq * i / this.context.sampleRate) : 0;
};
'''


class Arcade(unittest.TestCase):
  @classmethod
  def setUpClass(cls):
    cls.server = None
    cls.url = os.environ.get('KENBAN_URL')
    if not cls.url:
      with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        port = reservation.getsockname()[1]
      cls.url = f'http://127.0.0.1:{port}/'
      cls.server = subprocess.Popen(
        [sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1',
         '--directory', str(ROOT / 'docs')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
      for _ in range(50):
        try:
          urllib.request.urlopen(cls.url, timeout=.2).close()
          break
        except OSError:
          time.sleep(.1)
      else:
        cls.server.terminate()
        cls.server.wait()
        raise RuntimeError('Local test server did not start')
    cls.p = sync_playwright().start()
    cls.browser = cls.p.chromium.launch(headless=True, channel='chrome')

  @classmethod
  def tearDownClass(cls):
    cls.browser.close()
    cls.p.stop()
    if cls.server:
      cls.server.terminate()
      cls.server.wait()

  def page(self, delayed=False, query='', monitor=False):
    context = self.browser.new_context(permissions=['microphone'])
    self.addCleanup(context.close)
    context.add_init_script(INJECT_MIC + ('\nwindow.delayMic = true;' if delayed else ''))
    if monitor:
      context.add_init_script('''
        window.soundStarts = [];
        for (const type of [AudioBufferSourceNode, OscillatorNode]) {
          const start = type.prototype.start;
          type.prototype.start = function(...args) {
            window.soundStarts.push(performance.now());
            return start.apply(this, args);
          };
        }
      ''')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    self.addCleanup(lambda: self.assertEqual(errors, []))
    page.clock.install()
    page.goto(self.url + ('&' if '?' in self.url else '?') + 'test=1' + query)
    return page

  def start_timed(self, page):
    page.locator('#timed').check()
    page.locator('[data-level="0"]').click()
    page.wait_for_function('window.__kenban && window.__kenban.ready')
    self.assertEqual(page.evaluate('window.__kenban.round'), 'timed')

  def note(self, page, midi, duration=180):
    page.evaluate('(note) => window.testNote = note', midi)
    page.clock.run_for(duration)
    page.evaluate('window.testNote = null')

  def test_scoring_and_retry(self):
    page = self.page()
    page.evaluate('localStorage.setItem("kenban:0:mic", JSON.stringify({stars: 2, time: 123}))')
    self.start_timed(page)
    answer = page.evaluate('window.__kenban.answer')
    other = next(note for note in [60, 62, 64, 65, 67] if note != answer)
    self.note(page, other)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 1)
    # The miss effect suppresses microphone pickup briefly; a correction immediately
    # after that period must not be lost to the duplicate-miss cooldown.
    page.clock.run_for(210)
    self.note(page, answer)
    self.assertEqual(page.evaluate('window.__kenban.score'), 1)
    self.assertIn('1', page.locator('#combo').inner_text())
    for index in range(1, 11):
      # Play as soon as the next question appears, before the old 800 ms mute ends.
      page.clock.run_for(300)
      self.assertEqual(page.evaluate('window.__kenban.index'), index)
      self.note(page, page.evaluate('window.__kenban.answer'))
      self.assertEqual(page.evaluate('window.__kenban.score'), index + 1)
    page.clock.run_for(900)
    self.assertEqual(page.evaluate('window.__kenban.index'), 11)
    elapsed = page.evaluate('performance.now() - window.__kenban.started')
    page.clock.run_for(max(0, int(29600 - elapsed)))
    self.note(page, page.evaluate('window.__kenban.answer'))
    self.assertEqual(page.evaluate('window.__kenban.score'), 12)
    page.clock.run_for(1000)
    self.assertTrue(page.locator('.result').is_visible())
    self.assertIn('12', page.locator('.result #score').inner_text())
    self.assertIn('12', page.locator('.result #max-combo').inner_text())
    self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("kenban:0:mic:timed"))'),
                     {'score': 12, 'combo': 12})
    self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("kenban:0:mic"))'),
                     {'stars': 2, 'time': 123})
    page.locator('#again').click()
    page.wait_for_function('window.__kenban && window.__kenban.ready')
    self.assertEqual(page.evaluate('''() => {
      const {round, score, combo, maxCombo, index, mistakes} = window.__kenban;
      return {round, score, combo, maxCombo, index, mistakes};
    }'''), {'round': 'timed', 'score': 0, 'combo': 0, 'maxCombo': 0, 'index': 0, 'mistakes': 0})
    page.clock.run_for(31000)
    self.assertIn('0', page.locator('.result #score').inner_text())
    self.assertEqual(page.locator('.result .best, .result .confetti i').count(), 0)
    self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("kenban:0:mic:timed"))'),
                     {'score': 12, 'combo': 12})
    page.locator('#levels').click()
    self.assertEqual(page.locator('.level').count(), 5)

  def test_break_combo_preserves_peak_and_practice_has_no_deadline(self):
    page = self.page()
    page.locator('#practice').check()
    page.locator('#effects').click()
    page.locator('[data-level="4"]').click()
    page.wait_for_function('window.__kenban.ready')
    page.clock.run_for(31000)
    for _ in range(3):
      self.note(page, page.evaluate('window.__kenban.answer'))
      page.clock.run_for(300)
    self.assertEqual(page.locator('.poco').get_attribute('data-pose'), 'jump')
    answer = page.evaluate('window.__kenban.answer')
    # Leave a clear gap before a new attack at the same pitch as the previous question.
    page.clock.run_for(180)
    other = 61 if answer != 61 else 66
    self.note(page, other)
    self.assertEqual(page.evaluate('window.__kenban.combo'), 0)
    self.assertEqual(page.evaluate('window.__kenban.maxCombo'), 3)
    self.assertIn('♯', page.locator('.feedback').inner_text())
    self.assertNotIn('♭', page.locator('.feedback').inner_text())
    self.note(page, answer)
    self.assertEqual(page.evaluate('window.__kenban.combo'), 1)
    self.assertEqual(page.evaluate('window.__kenban.maxCombo'), 3)

  def test_preparation_does_not_use_time(self):
    page = self.page(delayed=True)
    page.locator('#timed').check()
    page.locator('[data-level="0"]').click()
    page.wait_for_function('typeof window.releaseMic === "function"')
    self.assertFalse(page.evaluate('window.__kenban.ready'))
    started = page.evaluate('window.__kenban.started')
    page.clock.run_for(31000)
    self.assertEqual(page.evaluate('window.__kenban.started'), started)
    self.assertFalse(page.locator('.result').is_visible())
    page.evaluate('window.releaseMic()')
    page.wait_for_function('window.__kenban.ready')
    page.clock.run_for(29000)
    self.assertFalse(page.locator('.result').is_visible())
    page.clock.run_for(1500)
    self.assertTrue(page.locator('.result').is_visible())

  def test_guide_after_wrong_note_and_resume(self):
    page = self.page(query='&q=60', monitor=True)
    self.assertEqual(page.locator('#guide').get_attribute('aria-pressed'), 'true')
    page.locator('#effects').click()
    page.locator('[data-level="0"]').click()
    page.wait_for_function('window.__kenban.ready')
    self.note(page, 62)
    self.assertEqual(page.evaluate('window.__kenban.mistakes'), 1)
    page.clock.run_for(300)
    self.assertEqual(page.evaluate('window.soundStarts.length'), 0)
    page.clock.run_for(180)
    self.assertEqual(page.evaluate('window.soundStarts.length'), 1)
    # Simulate the mic picking up the speaker only once the example has begun.
    page.evaluate('window.testNote = 60')
    self.assertIn('おてほん', page.locator('#mic-status').inner_text())
    self.assertEqual(page.evaluate('window.__kenban.score'), 0)
    page.clock.run_for(350)
    self.assertEqual(page.evaluate('window.__kenban.score'), 0)
    page.evaluate('window.testNote = null')
    page.clock.run_for(400)
    self.note(page, 60)
    self.assertEqual(page.evaluate('window.__kenban.score'), 1)
    page.clock.run_for(800)
    self.assertEqual(page.evaluate('window.soundStarts.length'), 1)

  def test_guide_cancel_and_disable(self):
    for action in ('correct', 'just_in_time', 'off', 'home'):
      with self.subTest(action=action):
        page = self.page(query='&q=60', monitor=True)
        page.locator('#effects').click()
        if action == 'off':
          page.locator('#guide').click()
        page.locator('[data-level="0"]').click()
        page.wait_for_function('window.__kenban.ready')
        self.note(page, 62)
        self.assertEqual(page.evaluate('window.__kenban.mistakes'), 1)
        if action in ('correct', 'just_in_time'):
          if action == 'just_in_time':
            # The right note begins just before the guide is due, while it is still being verified.
            page.clock.run_for(360)
          self.note(page, 60)
          self.assertEqual(page.evaluate('window.__kenban.score'), 1)
        elif action == 'home':
          page.locator('#home').click()
        page.clock.run_for(1500)
        self.assertEqual(page.evaluate('window.soundStarts.length'), 0)

  def test_octave_guide_and_pitch_names(self):
    for target, level, label in [(72, 1, 'たかいド'), (57, 2, 'ひくいラ')]:
      with self.subTest(target=target):
        page = self.page(query=f'&q={target}', monitor=True)
        page.locator('#effects').click()
        page.locator(f'[data-level="{level}"]').click()
        page.wait_for_function('window.__kenban.ready')
        self.assertEqual(page.locator('.prefix').inner_text() + page.locator('.note').inner_text(), label)
        self.note(page, target - 12 if target == 72 else target + 12)
        self.assertEqual(page.evaluate('window.__kenban.mistakes'), 0)
        page.clock.run_for(650)
        self.assertEqual(page.evaluate('window.soundStarts.length'), 1)
        self.assertIn('おてほん', page.locator('#mic-status').inner_text())


if __name__ == '__main__':
  unittest.main(verbosity=2)
