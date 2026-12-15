"""Storage behavior test with an in-memory Storage substitute.
This test does not exercise browser-managed persistence.
"""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
html = (root / 'dist/index.html').read_text(encoding='utf-8')
PROJECT = 'bread.project.v3'
SETTINGS = 'bread.settings.v1'

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    errors = []

    def open_app(data=None):
        page = browser.new_page(viewport={'width':1440,'height':900})
        page.on('pageerror', lambda error: errors.append(str(error)))
        initial = json.dumps(data or {}, ensure_ascii=True)
        stub = '''<script>
        window.testStorage = INITIAL;
        window.storageWrites = [];
        Object.defineProperty(window, 'localStorage', {value: {
            getItem(key) { return Object.hasOwn(window.testStorage, key) ? window.testStorage[key] : null; },
            setItem(key, value) { window.testStorage[key] = String(value); window.storageWrites.push(key); },
            removeItem(key) { delete window.testStorage[key]; }
        }});
        </script>'''.replace('INITIAL', initial)
        page.set_content(html.replace('<script>', stub+'<script>', 1))
        page.wait_for_selector('#scene [data-type=board]')
        return page

    page = open_app()
    assert page.evaluate('storageWrites') == []
    page.locator('#new-project').click()
    assert page.evaluate('storageWrites') == []
    page.locator('#help-btn').click()
    assert not page.locator('#autosave-toggle').is_checked()
    page.locator('#save-now').click()
    assert page.evaluate('storageWrites') == [PROJECT]
    saved = page.evaluate('testStorage')[PROJECT]
    assert len(json.loads(saved)['wires']) == 0
    page.locator('#load-demo').click()
    assert page.evaluate('testStorage')[PROJECT] == saved
    page.locator('#help-btn').click()
    page.locator('#restore-draft').click()
    assert page.locator('#scene [data-type=wire]').count() == 0
    assert page.locator('#save-indicator').inner_text() == '已手动保存'
    page.locator('#help-btn').click()
    page.locator('#theme-choice').select_option('dark')
    page.locator('#autosave-toggle').check()
    page.locator('#help-ok').click()
    page.locator('#load-demo').click()
    snapshot = page.evaluate('testStorage')
    assert len(json.loads(snapshot[PROJECT])['wires']) == 7
    assert json.loads(snapshot[SETTINGS]) == {'theme':'dark','autoSave':True}
    page.close()

    page = open_app(snapshot)
    assert page.locator('html').get_attribute('data-theme') == 'dark'
    assert page.locator('#scene [data-type=wire]').count() == 7
    page.locator('#help-btn').click()
    assert page.locator('#autosave-toggle').is_checked()
    page.locator('#autosave-toggle').uncheck()
    page.locator('#help-ok').click()
    page.locator('#new-project').click()
    assert page.evaluate('testStorage')[PROJECT] == snapshot[PROJECT]
    page.close()
    assert not errors, errors
    print('Storage behavior: PASS (in-memory substitute; not native persistence)')
    browser.close()
