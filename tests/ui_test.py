import math, os, struct, subprocess, tempfile, time, unittest, wave
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
SHOTS=ROOT/'tests'/'shots'
class UI(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  SHOTS.mkdir(exist_ok=True)
  cls.server=subprocess.Popen(['python3','-m','http.server','18765','--directory',str(ROOT/'docs')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  time.sleep(.5)
  cls.p=sync_playwright().start()
  cls.browser=cls.p.chromium.launch(headless=True, channel='chrome')
 @classmethod
 def tearDownClass(cls):
  cls.browser.close();cls.p.stop();cls.server.terminate();cls.server.wait()
 def test_all_levels_and_sizes(self):
  for name,w,h in [('iphone-tate',390,844),('iphone-yoko',844,390),('mac',1280,800)]:
   context=self.browser.new_context(viewport={'width':w,'height':h},is_mobile=name.startswith('iphone'),has_touch=name.startswith('iphone'))
   page=context.new_page();page.goto('http://127.0.0.1:18765/?test=1')
   page.screenshot(path=str(SHOTS/f'{name}-home.png'),full_page=True)
   for mode in ['screen','name']:
    for level in range(5):
     with self.subTest(size=name,mode=mode,level=level+1):
      page.locator(f'[data-mode="{mode}"]').click();page.locator(f'[data-level="{level}"]').click()
      page.screenshot(path=str(SHOTS/f'{name}-{mode}-level{level+1}.png'))
      for i in range(10):
       page.wait_for_function('(i)=>window.__kenban && window.__kenban.index===i',arg=i)
       self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),w)
       answer=page.evaluate('window.__kenban.answer')
       page.locator(f'[data-{"key" if mode=="screen" else "answer"}="{answer}"]').click()
      page.get_by_text('できた！').wait_for()
      self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),w)
      page.screenshot(path=str(SHOTS/f'{name}-{mode}-level{level+1}-result.png'))
      page.locator('#levels').click()
   context.close()
 def test_mic(self):
  with tempfile.TemporaryDirectory() as d:
   wav=Path(d)/'piano.wav';sr=44100
   with wave.open(str(wav),'wb') as f:
    f.setparams((1,2,sr,0,'NONE','not compressed'))
    samples=[]
    for i in range(sr*2):
     t=i/sr; env=min(t*20,1)*math.exp(-1.2*t)
     v=sum(a*math.sin(2*math.pi*261.6256*k*t) for k,a in [(1,.48),(2,.2),(3,.1),(4,.05)])*env
     samples.append(struct.pack('<h',int(v*20000)))
    f.writeframes(b''.join(samples))
   browser=self.p.chromium.launch(headless=True,channel='chrome',args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',f'--use-file-for-fake-audio-capture={wav}'])
   context=browser.new_context(permissions=['microphone']);page=context.new_page();page.goto('http://127.0.0.1:18765/?test=1&q=60');page.locator('[data-mode="mic"]').click();page.locator('[data-level="0"]').click()
   page.wait_for_function('window.__kenban.index >= 1',timeout=15000)
   self.assertEqual(page.evaluate('window.__kenban.mistakes'),0)
   context.close();browser.close()
if __name__=='__main__':unittest.main(verbosity=2)
