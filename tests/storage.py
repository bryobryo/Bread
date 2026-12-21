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
LIBRARY = 'bread.library.v1'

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
    assert page.locator('#pinch-sensitivity').input_value() == 'normal'
    page.locator('#save-now').click()
    assert page.evaluate('storageWrites') == [LIBRARY]
    saved = page.evaluate('testStorage')[LIBRARY]
    assert len(json.loads(saved)[0]['versions'][0]['project']['wires']) == 0
    page.locator('#load-demo').click()
    assert page.evaluate('testStorage')[LIBRARY] == saved
    page.locator('#help-btn').click()
    page.locator('#restore-draft').click()
    assert page.locator('#scene [data-type=wire]').count() == 0
    assert page.locator('#save-indicator').inner_text() == '已保存'
    page.locator('#help-btn').click()
    page.locator('#theme-choice').select_option('dark')
    page.locator('#pinch-sensitivity').select_option('fast')
    page.locator('#autosave-toggle').check()
    page.locator('#help-ok').click()
    page.locator('#load-demo').click()
    snapshot = page.evaluate('testStorage')
    records = json.loads(snapshot[LIBRARY])
    assert len(records) == 2
    assert len(records[0]['versions'][0]['project']['wires']) == 7
    assert len(records[1]['versions'][0]['project']['wires']) == 0
    assert json.loads(snapshot[SETTINGS]) == {'theme':'dark','autoSave':True,'pinchSensitivity':'fast'}
    page.close()

    page = open_app(snapshot)
    assert page.evaluate("storageWrites") == []
    assert page.locator('html').get_attribute('data-theme') == 'dark'
    assert page.locator('#scene [data-type=wire]').count() == 7
    page.locator('#help-btn').click()
    assert page.locator('#autosave-toggle').is_checked()
    assert page.locator('#pinch-sensitivity').input_value() == 'fast'
    page.locator('#autosave-toggle').uncheck()
    page.locator('#help-ok').click()
    page.locator('#new-project').click()
    assert page.evaluate('testStorage')[LIBRARY] == snapshot[LIBRARY]
    page.close()
    # A failed restore must never let the example replace the user's draft.
    legacy = {
        PROJECT: json.dumps(records[1]['versions'][0]['project']),
        SETTINGS: json.dumps({'pinchSensitivity': 'medium'}),
    }
    page = open_app(legacy)
    assert page.locator('#pinch-sensitivity').input_value() == 'slow'
    assert page.locator('#scene [data-type=wire]').count() == 0
    page.locator('#quick-save').click()
    assert page.evaluate('testStorage')[PROJECT] == legacy[PROJECT]
    assert len(json.loads(page.evaluate('testStorage')[LIBRARY])) == 1
    page.close()
    broken = {SETTINGS: snapshot[SETTINGS], PROJECT: '{"version":3,'}
    page = open_app(broken)
    assert '自动保存已关闭' in page.locator('#toast').inner_text()
    assert not page.locator('#autosave-toggle').is_checked()
    page.locator('#new-project').click()
    assert page.evaluate('storageWrites') == []
    assert page.evaluate('testStorage') == broken
    page.close()
    assert not errors, errors
    print('Storage behavior: PASS (in-memory substitute; not native persistence)')
    browser.close()
