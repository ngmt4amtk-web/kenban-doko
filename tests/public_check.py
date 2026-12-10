"""公開の住所で、レベルを選んで遊べるかを確かめる（画面のモードで10問、マイクのモードは偽の入力で開始まで）。"""
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'https://ngmt4amtk-web.github.io/kenban-doko/'
ok = []
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(URL + '?test=1', wait_until='networkidle')
    pg.get_by_text('けんばん どこだ').first.wait_for()
    ok.append('はじめの画面')
    # 画面のモードでレベル2を10問
    pg.locator('[data-mode="screen"]').click()
    pg.locator('[data-level="1"]').click()
    for i in range(10):
        pg.wait_for_function('window.__kenban && window.__kenban.ready && window.__kenban.answer != null')
        t = pg.evaluate('window.__kenban.answer'); idx = pg.evaluate('window.__kenban.index')
        pg.locator(f'[data-key="{t}"]').first.dispatch_event('pointerdown')
        pg.wait_for_timeout(700)
    pg.get_by_text('できた').first.wait_for(timeout=5000)
    ok.append('レベル2を画面のモードで10問→けっか')
    pg.screenshot(path='tests/shots/public-result.png')
    # マイクのモードでレベル3を開始
    pg.goto(URL, wait_until='networkidle')
    pg.locator('[data-mode="mic"]').click()
    pg.locator('[data-level="2"]').click()
    pg.get_by_text('ひいてね').first.wait_for(timeout=8000)
    ok.append('レベル3をマイクのモードで開始')
    pg.screenshot(path='tests/shots/public-mic.png')
    b.close()
print('\n'.join(ok)); print('pageerror:', errors)
