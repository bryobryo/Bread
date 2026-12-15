from playwright.sync_api import sync_playwright
from pathlib import Path
import json, os, zipfile
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    page=browser.new_page(viewport={'width':1440,'height':900},accept_downloads=True,device_scale_factor=1)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.on('console',lambda msg: print('console:',msg.text) if msg.type=='error' else None)
    page.goto((root/'dist/index.html').as_uri())
    page.wait_for_selector('#scene [data-type=board]')
    print('initial',page.locator('#object-count').inner_text(),page.evaluate('Bread.validate(Bread.demo()).wires.length'))
    print('layers',page.evaluate('Object.fromEntries(Bread.layout(Bread.demo()).layers)'))
    page.screenshot(path=str(root/'tests/initial.png'))
    assert page.locator('#scene [data-type=wire]').count()==7
    assert page.locator('#scene [data-type=chip]').count()==2
    assert page.locator('#scene [data-type=part]').count()==2
    assert page.locator('[data-layer="0"]').count()==0
    page.locator('#layers-btn').click()
    assert page.locator('[data-layer="0"]').count()==1
    page.locator('[data-layer="1"]').click()
    assert page.locator('#scene [data-type=wire]').count()==1
    page.locator('[data-layer="all"]').click()
    # Switch between raw and offset paths, then select each close parallel track.
    first=page.locator('#scene [data-id=w2] path').nth(1).get_attribute('d')
    page.locator('#offset-toggle').click()
    assert page.locator('#scene [data-id=w2] path').nth(1).get_attribute('d')!=first
    page.locator('#offset-toggle').click()
    def screen_point(x,y):
        return page.evaluate('([x,y])=>{const m=document.getElementById("canvas").getScreenCTM();const p=new DOMPoint(x,y).matrixTransform(m);return [p.x,p.y]}',[x,y])
    # Nearest path selection must distinguish close parallel lanes.
    for wire,y in [('w1',3),('w2',3.19),('w3',2.81)]:
        page.mouse.click(*screen_point(14,y))
        assert page.locator('#scene [data-id='+wire+'] path[stroke="#93c5fd"]').count()==1,wire
    def click_world(x,y): page.mouse.click(*screen_point(x,y))
    def endpoint(side):
        h=page.locator('#overlay [data-endpoint='+side+']');assert h.count()==1
        box=h.bounding_box();page.mouse.dblclick(box['x']+box['width']/2,box['y']+box['height']/2)
        assert page.locator('#status-text').inner_text()=='正在更改端点'
    click_world(14,3)
    endpoint('from')
    page.mouse.move(*screen_point(5,2));page.screenshot(path=str(root/'tests/endpoint-edit.png'))
    click_world(4,4) # occupied by DIP pin
    assert page.locator('#status-text').inner_text()=='正在更改端点'
    assert '占用' in page.locator('#toast').inner_text()
    click_world(19,3) # fixed endpoint, not allowed
    assert page.locator('#status-text').inner_text()=='正在更改端点'
    click_world(5,2) # C6, free
    assert page.locator('.endpoint code').all_inner_texts()==['C6','D20']
    endpoint('to');page.keyboard.press('Escape');assert page.locator('.endpoint code').all_inner_texts()==['C6','D20']
    endpoint('to');click_world(19,2)
    assert page.locator('.endpoint code').all_inner_texts()==['C6','C20']
    page.locator('#undo').click();page.locator('#undo').click();page.locator('#redo').click();page.locator('#undo').click()
    assert page.locator('#scene [data-type=wire]').count()==7
    page.locator('#layers-btn').click()
    # Two display modes are derived; changing mode must change a diagonal wire's shape.
    diag=page.locator('#scene [data-id=w4] path[stroke="#e5484d"]')
    straight=diag.get_attribute('d');page.locator('[data-route=orthogonal]').click();assert diag.get_attribute('d')!=straight
    page.locator('[data-route=straight]').click();assert diag.get_attribute('d')==straight
    page.locator('#layers-btn').click()
    # Verify the five export formats.
    downloads=root/'tests/downloads';downloads.mkdir(exist_ok=True)
    for old in downloads.iterdir():
        if old.is_file(): old.unlink()
    def export(fmt):
        page.locator('#export-btn').click()
        with page.expect_download() as d:
            page.locator(f'[data-export="{fmt}"]').click()
        item=d.value
        path=downloads/item.suggested_filename
        if path.exists(): path=downloads/(str(len(list(downloads.iterdir())))+'-'+item.suggested_filename)
        item.save_as(path)
        assert path.stat().st_size>100
        print('export',fmt,path.name,path.stat().st_size)
        return path
    original=export('json');doc=json.loads(original.read_text(encoding='utf-8'));assert len(doc['wires'])==7 and doc['version']==3 and all('via' not in w for w in doc['wires']);assert doc['wires'][0]['from']['hole']=='D6' and doc['wires'][0]['to']['hole']=='D20'
    png=export('png');assert png.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
    s=export('svg');assert s.read_text(encoding='utf-8').startswith('<svg')
    z=export('layers');assert len(zipfile.ZipFile(z).namelist())==3 and zipfile.ZipFile(z).testzip() is None
    z=export('steps');assert len(zipfile.ZipFile(z).namelist())==3 and zipfile.ZipFile(z).testzip() is None
    # Start from scratch; exactly two hole clicks create a direct diagonal.
    page.locator('#new-project').click()
    assert page.locator('#scene [data-type=wire]').count()==0
    # Drag the board by a hole. Geometry and undo must work without hit circles.
    board = page.locator('#scene [data-type=board]')
    before = board.bounding_box()['x']
    page.mouse.move(*screen_point(1, 0))
    page.mouse.down()
    page.mouse.move(*screen_point(3, 0), steps=4)
    page.mouse.up()
    assert board.bounding_box()['x'] > before
    page.locator('#undo').click()
    assert abs(board.bounding_box()['x'] - before) < 0.1
    page.locator('#tools [data-tool=chip]').click();click_world(4,4)
    assert page.locator('#scene [data-type=chip]').count()==1
    page.locator('#tools [data-tool=wire]').click();click_world(1,0);click_world(1,-5);assert page.locator('#scene [data-type=wire]').count()==0;click_world(9,2)
    assert page.locator('#scene [data-type=wire]').count()==1
    page.locator('#tools [data-tool=label]').click();page.locator('#label-text').fill('CLK');page.locator('#label-text').press('Tab');click_world(10,-5)
    assert page.locator('#scene [data-type=label]').count()==1
    page.locator('#undo').click();assert page.locator('#scene [data-type=label]').count()==0
    page.locator('#redo').click();assert page.locator('#scene [data-type=label]').count()==1
    # Add a labelled two-pin component, edit its label, then reattach an endpoint.
    page.locator('#tools [data-tool=part]').click();page.locator('#part-label').fill('R3 / 10k');click_world(13,8);click_world(17,8)
    assert page.locator('#scene [data-type=part]').count()==1
    page.locator('#tools [data-tool=select]').click();click_world(15,8)
    page.locator('#selected-part-label').fill('R3 · 10 kΩ');page.locator('#selected-part-label').press('Tab')
    assert '10 kΩ' in page.locator('#scene [data-type=part]').text_content()
    endpoint('to');click_world(17,9)
    assert page.locator('.endpoint code').all_inner_texts()==['G14','H18']
    page.locator('#undo').click();page.locator('#redo').click()
    assert page.locator('#scene [data-type=part]').count()==1
    # Import the earlier project, and check invalid import leaves project intact
    page.locator('#file-input').set_input_files(str(original));page.wait_for_function('document.querySelectorAll("#scene [data-type=wire]").length===7')
    bad=downloads/'bad.json';bad.write_text('{"version":42}');page.locator('#file-input').set_input_files(str(bad));page.wait_for_function('document.querySelector("#toast").textContent.includes("导入失败")');assert page.locator('#scene [data-type=wire]').count()==7
    page.locator('#tools [data-tool=board]').click();page.locator('[data-preset="170"]').click();page.locator('[data-action="add-board"]').click();assert page.locator('#scene [data-type=board]').count()==2
    rejected=downloads/'unsupported.json';rejected.write_text(json.dumps({**doc,'version':2}));page.locator('#file-input').set_input_files(str(rejected));page.wait_for_function('document.querySelector("#toast").textContent.includes("需要 Bread v3 JSON")');assert page.locator('#scene [data-type=board]').count()==2
    page.locator('#load-demo').click();page.wait_for_timeout(3200);page.mouse.move(15,20)
    rail = page.locator('.toolrail').bounding_box()
    folder = page.locator('.toolrail #projects-btn').bounding_box()
    assert 0 <= rail['y'] + rail['height'] - folder['y'] - folder['height'] <= 12
    assert page.locator('.sidebar').bounding_box()['width'] < 280
    assert not page.locator('.topbar #projects-btn, #panel-toggle').count()
    page.locator('#side-close').click()
    assert not page.locator('#inspector').is_visible()
    page.locator('#projects-btn').click()
    assert page.locator('#projects').is_visible()
    page.locator('#projects-close').click()
    page.locator('#side-open').click()
    assert page.locator('#inspector').is_visible()
    assert not page.locator('#side-open').is_visible()
    board_fill = lambda: page.locator('#scene .board-body').evaluate('el => getComputedStyle(el).fill')
    light_fill = board_fill()
    page.locator('#help-btn').click();assert not page.locator('#autosave-toggle').is_checked()
    page.locator('#theme-choice').select_option('dark');assert page.locator('html').get_attribute('data-theme')=='dark'
    assert board_fill() != light_fill
    assert page.evaluate("JSON.parse(localStorage.getItem('bread.settings.v1')).theme") == 'dark'
    page.screenshot(path=str(root/'tests/settings-dark.png'))
    page.locator('[data-help-tab=tutorial]').click();assert page.locator('[data-help-page=tutorial]').is_visible()
    page.locator('[data-help-tab=about]').click();assert 'Bread' in page.locator('[data-help-page=about]').inner_text()
    assert page.locator('[data-help-page=about] a').get_attribute('href') == 'https://github.com/bryobryo/Bread'
    version = json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
    assert 'v' + version in page.locator('[data-help-page=about]').inner_text()
    page.locator('#help-ok').click()
    page.mouse.move(*screen_point(5, 1))
    page.screenshot(path=str(root/'tests/editor-dark.png'))
    page.locator('[data-action=layers]').click()
    assert page.locator('#layers-btn').get_attribute('aria-pressed') == 'true'
    page.locator('#side-close').click()
    page.locator('#side-open').click()
    assert page.locator('#offset-toggle').is_visible()
    page.screenshot(path=str(root/'tests/dark.png'))
    page.locator('#tools [data-tool=wire]').click()
    assert page.locator('.swatch').evaluate_all("els => new Set(els.map(el => el.offsetTop)).size") == 1
    page.screenshot(path=str(root/'tests/wire-dark.png'))
    page.locator('#layers-btn').click()
    assert export('svg').read_bytes() == s.read_bytes()
    assert export('png').read_bytes() == png.read_bytes()
    page.locator('#help-btn').click();page.locator('[data-help-tab=settings]').click();page.locator('#theme-choice').select_option('light');page.locator('#help-ok').click();page.locator('#layers-btn').click()
    page.wait_for_selector('#toast',state='hidden');page.screenshot(path=str(root/'tests/final.png'))
    assert board_fill() == light_fill
    # Reloading the current project should still clear the active tool and layer.
    page.locator('#layers-btn').click()
    page.locator('[data-layer="1"]').click()
    page.locator('#load-demo').click()
    assert page.locator('#scene [data-type=wire]').count() == 7
    assert page.locator('[data-tool=select].tool').get_attribute('aria-pressed') == 'true'
    print('page errors',errors);assert not errors
    browser.close()
