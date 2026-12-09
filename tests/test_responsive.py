"""Viewport, reflow, and layout controls without server/capture permissions."""
import os, re
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
HTML = re.sub(r'<link rel="stylesheet"[^>]*>|<script src="/assets/app.js[^>]*></script>', '', (ROOT/'static/index.html').read_text())
SIZES = [(320,700),(390,844),(768,1024),(844,390),(1280,720),(1440,900),(1920,1080),(2560,1440),(3440,1440)]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None, args=['--no-sandbox'])
    for width,height in SIZES:
        page = browser.new_page(viewport={'width':width,'height':height},has_touch=width<500 or width==844)
        errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
        page.set_content(HTML)
        page.add_style_tag(path=str(ROOT/'static/style.css'))
        page.evaluate('''()=>{const data=new Map();for(const k of ['sessionStorage','localStorage'])Object.defineProperty(window,k,{value:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}});if(!crypto.randomUUID)crypto.randomUUID=()=> 'test-id';window.fetch=async()=>({json:async()=>({creationProtected:false})});}''')
        page.add_script_tag(path=str(ROOT/'static/app.js'))
        def bounds(selector): return page.locator(selector).bounding_box()
        def no_overflow(): assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(width,height)
        no_overflow()
        page.locator('#joinButton').click()
        assert page.locator('#name').get_attribute('aria-invalid')=='true'
        page.locator('#name').fill('Viewer')
        assert page.locator('#name').get_attribute('aria-invalid')=='false'
        page.evaluate("name='Viewer';showRoom();")
        no_overflow()
        if width>=1280:
            c,s = bounds('#cinema'),bounds('#couplePanel')
            assert c['x']+c['width']<=s['x']+1
            assert bounds('#stage')['width']>width*.5
        old=bounds('#stage')['width']
        page.locator('#companionToggle').click()
        assert not page.locator('#couplePanel').is_visible()
        assert page.locator('#companionToggle').get_attribute('aria-expanded')=='false'
        if width>=1280: assert bounds('#stage')['width']>old
        page.locator('#companionToggle').click()
        assert page.locator('#couplePanel').is_visible()
        page.locator('#sourceToggle').click()
        assert not page.locator('#sourceTools').is_visible()
        assert page.locator('#sourceToggle').get_attribute('aria-expanded')=='false'
        page.locator('#sourceToggle').click()
        assert page.locator('#sourceTools').is_visible()
        page.locator('#layoutSelect').select_option('3')
        a,b = bounds('#remoteCam'),bounds('#localCam')
        assert abs(a['width']-b['width'])<2 and abs(a['height']-b['height'])<2
        assert not page.locator('#stage').is_visible()
        page.locator('#layoutSelect').select_option('1')
        a,b=bounds('#stage'),bounds('#cameras')
        assert a['x']+a['width']<=b['x']+1 or a['y']+a['height']<=b['y']+1
        page.locator('#layoutSelect').select_option('0')
        assert page.locator('#movieVolume').is_visible()
        page.evaluate("document.documentElement.style.fontSize='32px'")
        no_overflow()
        assert not errors,errors
        print(f'PASS: {width}×{height} — source/chat toggles, call/side layout, validation, 200% root-text reflow')
        page.close()
    browser.close()
