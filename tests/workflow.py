"""Desktop interaction and native localStorage regression tests in an isolated browser context."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto((root / 'dist/index.html').as_uri())
    loc = page.locator

    def pt(x, y):
        return page.evaluate("""([x,y])=>{
          const pt=new DOMPoint(x,y).matrixTransform(document.getElementById("canvas").getScreenCTM());
          return [pt.x,pt.y]
        }""", [x, y])

    def drag(a, b):
        page.mouse.move(*pt(*a))
        page.mouse.down()
        page.mouse.move(*pt(*b), steps=5)
        page.mouse.up()

    def rename(name):
        loc('#project-name').fill(name)
        loc('#project-name').press('Tab')

    def save():
        page.keyboard.press('Control+s')
        assert '已' in loc('#save-indicator').inner_text()

    def wheel(dx, dy, modifier=None):
        before = loc('#canvas').get_attribute('viewBox')
        if modifier:
            page.keyboard.down(modifier)
        page.mouse.wheel(dx, dy)
        page.wait_for_function("old => document.querySelector('#canvas').getAttribute('viewBox') !== old",
                               arg=before)
        if modifier:
            page.keyboard.up(modifier)

    cdp = page.context.new_cdp_session(page)
    for level, expected in [('normal', '174%'), ('slow', '141%'), ('fast', '200%')]:
        loc('#help-btn').click()
        setting = loc('#pinch-sensitivity')
        if level == 'normal':
            assert setting.input_value() == level
        setting.select_option(level)
        loc('#help-ok').click()
        page.keyboard.press('f')
        x, y = pt(3, 3)
        page.mouse.move(x, y)
        cdp.send('Input.synthesizePinchGesture', {
            'x': x, 'y': y, 'scaleFactor': 2, 'relativeSpeed': 900, 'gestureSourceType': 'mouse',
        })
        page.wait_for_function("value => document.querySelector('#zoom-value').textContent === value",
                               arg=expected)
        px, py = pt(3, 3)
        assert abs(px - x) < 1 and abs(py - y) < 1
        wheel(0, 24)
        assert loc('#zoom-value').inner_text() == expected
        page.keyboard.press('f')
        wheel(0, -120, 'Control')
        assert loc('#zoom-value').inner_text() == '120%'
    page.keyboard.press('f')
    print('Pinch settings, cursor position and Ctrl wheel passed')

    # A stationary cursor should pick up a new hole as the board scrolls below it.
    page.keyboard.press('w')
    page.mouse.click(*pt(0, 0))
    x, y = pt(2, 0)
    page.mouse.move(x, y)
    wheel(0, round(pt(2, 2)[1] - y))
    assert loc('#zoom-value').inner_text() == '100%'
    assert loc('#hole-info').inner_text().startswith('C3 ')
    assert loc('#overlay path.wire-core').get_attribute('d') == 'M0,0 L2,2'
    wheel(0, round(pt(4, 2)[0] - x), 'Shift')
    assert loc('#hole-info').inner_text().startswith('C5 ')
    assert loc('#overlay path.wire-core').get_attribute('d') == 'M0,0 L4,2'
    wheel(0, -120, 'Control')
    assert int(loc('#zoom-value').inner_text().strip('%')) > 100
    ax, ay = pt(4, 2)
    assert abs(ax - x) < 1 and abs(ay - y) < 1
    wheel(0, 120, 'Control')
    assert loc('#zoom-value').inner_text() == '100%'
    page.keyboard.press('f')
    assert abs(pt(2, 0)[0] - x) < 0.1 and abs(pt(2, 0)[1] - y) < 0.1
    assert loc('#overlay path.wire-core').get_attribute('d') == 'M0,0 L2,0'
    page.keyboard.press('=')
    assert loc('#zoom-value').inner_text() == '120%'
    page.keyboard.press('-')
    assert loc('#overlay path.wire-core').get_attribute('d') == 'M0,0 L2,0'
    page.keyboard.press('Escape')
    page.keyboard.press('v')
    print('Wheel scrolling, wire preview and cursor-centered zoom passed')

    # Dragging the background moves only the viewport and preserves selection.
    page.mouse.click(*pt(14, 3))
    assert loc('.endpoint code').count() == 2
    x, y = pt(-2, 5)
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 128, y - 56, steps=5)
    assert loc('#stage.panning').count() == 1
    page.mouse.up()
    px, py = pt(-2, 5)
    assert abs(px - x - 128) < 1 and abs(py - y + 56) < 1
    assert loc('.endpoint code').count() == 2
    assert loc('#undo').is_disabled()
    page.mouse.down()
    page.mouse.move(px + 2, py)
    page.mouse.up()
    assert not loc('.endpoint code').count()
    assert pt(-2, 5) == [px, py]
    page.keyboard.press('f')
    print('Background drag, selection preservation and click tolerance passed')

    page.mouse.move(*pt(5, 1))
    assert loc('#net-highlight circle').count() == 5
    assert loc('#net-highlight circle[stroke-dasharray]').count() == 2
    assert '空闲 3' in loc('#hole-info').inner_text()
    page.screenshot(path=root / 'tests/highlight.png')
    page.mouse.move(*pt(0, 5))
    assert not loc('#net-highlight circle').count()

    # A single component can be selected by its body, with edits via its endpoints.
    part_lead = loc('#scene [data-id=part-1] .part-lead')
    original_lead = part_lead.get_attribute('d')
    drag((8, 9), (9, 9))
    assert loc('#overlay [data-endpoint]').count() == 2
    assert part_lead.get_attribute('d') == original_lead
    assert loc('#undo').is_disabled()
    page.keyboard.press('v')

    # Marquee two components, then add and remove a third object.
    page.keyboard.down('Shift')
    drag((-2, 8.6), (25, 10.6))
    assert '已选 2' in loc('#mode-name').inner_text()
    page.mouse.click(*pt(14, 3))
    assert '已选 3' in loc('#mode-name').inner_text()
    page.mouse.click(*pt(14, 3))
    page.keyboard.up('Shift')
    assert '已选 2' in loc('#mode-name').inner_text()
    page.keyboard.press('Control+c')
    page.keyboard.press('Control+v')
    page.mouse.click(*pt(6, 9))
    assert loc('#scene [data-type=part]').count() == 2
    assert loc('#mode-name').inner_text() == '粘贴'
    page.mouse.click(*pt(6, 1))
    assert loc('#scene [data-type=part]').count() == 4
    drag((8, 1), (9, 1))
    assert '已选 2' in loc('#mode-name').inner_text()
    assert loc('#scene [data-type=part]').nth(2).locator('circle').first.get_attribute('cx') == '7'
    page.keyboard.press('Delete')
    assert loc('#scene [data-type=part]').count() == 2
    page.keyboard.press('Control+z')
    assert loc('#scene [data-type=part]').count() == 4
    page.keyboard.press('Control+a')
    page.keyboard.press('Delete')
    assert loc('#scene [data-type=board]').count() == 1
    assert not loc('#scene [data-type=wire]').count()
    page.keyboard.press('Control+z')
    assert loc('#scene [data-type=wire]').count() == 7
    print('Highlight, selection, paste, drag, delete and undo passed')

    rename('原始工程')
    save()
    rename('修改后的工程')
    save()
    loc('#new-project').click()
    rename('第二个工程')
    save()
    loc('#projects-btn').click()
    assert loc('[data-draft]').count() == 2
    loc('[data-draft]').filter(has_text='修改后的工程').click()
    assert loc('[data-revision]').count() == 2
    page.screenshot(path=root / 'tests/projects.png')
    loc('[data-revision="1"]').click()
    assert loc('#project-name').input_value() == '原始工程 · 副本'
    page.reload()
    assert loc('#project-name').input_value() == '原始工程 · 副本'
    loc('#projects-btn').click()
    assert loc('[data-draft]').count() == 3
    loc('[data-draft]').filter(has_text='修改后的工程').click()
    loc('[data-open]').click()
    assert loc('#project-name').input_value() == '修改后的工程'
    assert loc('#undo').is_disabled()
    rename('未存编辑')
    loc('#new-project').click()
    loc('#projects-btn').click()
    loc('[data-draft]').filter(has_text='未存编辑').click()
    loc('[data-open]').click()
    assert loc('#project-name').input_value() == '未存编辑'
    save()
    loc('#projects-btn').click()
    loc('[data-draft]').filter(has_text='第二个工程').click()
    page.once('dialog', lambda dialog: dialog.accept())
    loc('[data-remove]').click()
    assert loc('[data-draft]').count() == 2
    loc('#projects-close').click()
    page.reload()
    assert loc('#project-name').input_value() == '未存编辑'
    assert not errors, errors
    # Copy the chip to another board in a new project, keeping its attached label.
    page.mouse.click(*pt(4, 5))
    page.keyboard.press('Control+c')
    loc('#new-project').click()
    page.keyboard.press('Control+v')
    page.mouse.click(*pt(2, 4))
    assert loc('#scene [data-type=chip]').count() == 1
    assert loc('#scene [data-type=label]').count() == 1
    page.mouse.click(*pt(1, 1))
    loc('#board-split').check()
    loc('[data-action=apply-board]').click()
    page.mouse.move(*pt(0, -3))
    assert loc('#net-highlight circle').count() == 13
    page.mouse.move(*pt(28, -3))
    assert loc('#net-highlight circle').count() == 12
    loc('#project-name').fill('分段电源轨')
    save()
    page.reload()
    assert loc('#project-name').input_value() == '分段电源轨'
    assert not errors, errors
    print('Cross-project chip labels, split rails and save from text input passed')
    print('Native project history, recovery copies, reload, unsaved sessions and deletion passed')

    # The first column on each board has the same hole names.
    loc('#new-project').click()
    page.keyboard.press('b')
    loc('[data-action=add-board]').click()
    right = float(loc('#scene [data-type=board]').nth(1).locator('.board-index').first.get_attribute('x'))
    for key, row, name in [('w', 0, 'A1'), ('p', 2, 'C1')]:
        page.keyboard.press(key)
        page.mouse.click(*pt(0, row))
        drag((32, 5), (30, 6))
        page.mouse.move(*pt(right, row))
        assert f'2 号板 · {name}' in loc('#hole-info').inner_text()
        page.mouse.click(*pt(right, row))
        page.keyboard.press('v')
        page.mouse.click(*pt(right / 2, row))
        assert loc('.endpoint code').all_inner_texts() == [f'1 号板 · {name}', f'2 号板 · {name}']

    def change_end(x, y):
        page.mouse.dblclick(*pt(x, y))
        assert loc('#status-text').inner_text() == '正在更改端点'

    change_end(right, 2)
    page.mouse.click(*pt(1, 2))
    assert loc('.endpoint code').all_inner_texts() == ['1 号板 · C1', '1 号板 · C2']
    change_end(1, 2)
    page.mouse.click(*pt(right, 0))
    assert '占用' in loc('#toast').inner_text()
    page.mouse.click(*pt(right, 2))
    save()
    page.reload()
    assert loc('#scene [data-type=wire]').count() == 1
    page.mouse.click(*pt(right / 2, 2))
    assert loc('.endpoint code').all_inner_texts() == ['1 号板 · C1', '2 号板 · C1']
    assert not errors, errors
    print('Cross-board wiring, two-pin placement, reattachment and reload passed')

    # Place a board several screens away and fit the entire project again.
    page.keyboard.press('b')
    page.mouse.move(*pt(32, 5))
    wheel(0, 3000, 'Control')
    canvas = loc('#canvas').bounding_box()
    x, y = canvas['x'] + canvas['width'] * 0.85, canvas['y'] + canvas['height'] / 2
    for _ in range(3):
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x - canvas['width'] * 0.7, y, steps=4)
        page.mouse.up()
    assert loc('#scene [data-type=board]').count() == 2
    page.mouse.click(x, y)
    assert loc('#scene [data-type=board]').count() == 3
    page.keyboard.press('f')
    for board in loc('#scene .board-body').all():
        box = board.bounding_box()
        assert canvas['x'] <= box['x'] < box['x'] + box['width'] <= canvas['x'] + canvas['width']
    assert not errors, errors
    print('Panning across multiple screens, placing a distant board and fitting all boards passed')
    browser.close()
