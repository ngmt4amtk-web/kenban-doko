"""公開ページを仮想マイクで10問解き、表示・コンボと再プレイを確かめる。"""
import os
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright
from arcade_test import INJECT_MIC

URL = sys.argv[1] if len(sys.argv) > 1 else 'https://ngmt4amtk-web.github.io/kenban-doko/'
shots = Path(os.environ['KENBAN_SHOTS']) if 'KENBAN_SHOTS' in os.environ else None

def snapshot(name):
    if shots:
        pg.screenshot(path=shots / f'public-{name}.png', full_page=True)

ok = []
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    pg.add_init_script(INJECT_MIC + '''
      window.starts = 0;
      window.buffers = [];
      window.decoded = 0;
      const decode = AudioContext.prototype.decodeAudioData;
      AudioContext.prototype.decodeAudioData = async function(...args) {
        const data = await decode.apply(this, args);
        window.decoded++;
        return data;
      };
      const original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(...args) {
        window.starts++;
        window.buffers.push([this.buffer.numberOfChannels, this.playbackRate.value]);
        return original.apply(this, args);
      };
    ''')
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(URL + '?test=1', wait_until='networkidle')
    pg.get_by_text('けんばん どこだ').first.wait_for()
    assert pg.locator('[name="round"]').count() == 3
    assert pg.locator('[data-mode]').count() == 0
    assert 'ひくいラ' in pg.locator('.levels').inner_text()
    assert 'たかいド' in pg.locator('.levels').inner_text()
    assert pg.evaluate("""async () => {
        const image = new Image();
        image.src = 'poco.webp';
        await image.decode();
        return image.naturalWidth > 0;
    }""")
    snapshot('home')
    ok.append('はじめの画面')
    pg.locator('[data-level="1"]').click()
    pg.wait_for_function('window.__kenban.ready')
    pg.locator('[data-key="60"]').tap()
    assert pg.evaluate('starts === 0 && window.__kenban.score === 0')
    for i in range(10):
        pg.wait_for_function('i => window.__kenban.index === i', arg=i, timeout=1800)
        pg.evaluate('window.testNote = window.__kenban.answer')
        pg.wait_for_function('i => window.__kenban.score === i + 1', arg=i, timeout=1000)
        pg.evaluate('window.testNote = null')
        if i + 1 in (3, 5, 10):
            assert pg.locator('.poco').get_attribute('data-pose') == {3: 'jump', 5: 'star', 10: 'crown'}[i + 1]
            snapshot(f'combo-{i+1}')
    pg.get_by_text('できた').first.wait_for(timeout=5000)
    assert pg.evaluate('window.starts') == 11
    assert '10コンボ' in pg.locator('#max-combo').inner_text()
    ok.append('10問を連続正解、コンボ3・5・10と効果音11回、画面の鍵盤は無音')
    pg.wait_for_timeout(480)
    snapshot('result')
    pg.goto(URL, wait_until='networkidle')
    pg.locator('#timed').check()
    pg.locator('[data-level="2"]').click()
    pg.get_by_text('ひいてね').first.wait_for(timeout=8000)
    ok.append('レベル3をマイクのモードで開始')
    snapshot('mic')
    pg.locator('#home').click()
    pg.locator('#practice').check()
    pg.locator('[data-level="4"]').click()
    pg.locator('#labels').check()
    names = pg.locator('.key.black').all_inner_texts()
    assert names == ['ド♯', 'レ♯', 'ファ♯', 'ソ♯', 'ラ♯'], names
    snapshot('sharp')
    ok.append('れんしゅうの黒鍵5つが♯表記')
    pg.goto(URL + '?test=1&q=61', wait_until='networkidle')
    pg.locator('[data-level="4"]').click()
    pg.wait_for_function('window.__kenban.ready && window.decoded > 0', timeout=10000)
    pg.evaluate('window.testNote = 64')
    pg.wait_for_function('window.__kenban.mistakes === 1', timeout=3000)
    pg.evaluate('window.testNote = null')
    pg.locator('.key.example[data-key="61"]').wait_for(timeout=2000)
    assert pg.evaluate('window.buffers.length === 2 && buffers[0][0] === 1 && buffers[1][0] === 2')
    assert abs(pg.evaluate('buffers[1][1]') - 2 ** (1/12)) < .00001
    snapshot('guide')
    pg.wait_for_function('document.querySelector("#mic-status").textContent === "きいているよ"')
    assert pg.evaluate('window.__kenban.score === 0')
    pg.evaluate('window.testNote = 61')
    pg.wait_for_function('window.__kenban.score === 1', timeout=2000)
    pg.evaluate('window.testNote = null')
    ok.append('ミスのあとピアノのド♯を1音再生し、弾き直しで1点')
    b.close()
assert not errors, errors
print('\n'.join(ok)); print('pageerror:', errors)
