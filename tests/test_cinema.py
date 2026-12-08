"""Isolated layout and fullscreen test; no server or media permissions needed."""
import os, re
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
html=(ROOT/'static/index.html').read_text()
html=re.sub(r'<link rel="stylesheet"[^>]*>|<script src="/assets/app.js[^>]*></script>', '', html)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox'])
    for width,height in [(1440,900),(390,844),(320,700)]:
        page=browser.new_page(viewport={'width':width,'height':height},has_touch=width<500)
        page.set_content(html)
        page.add_style_tag(path=str(ROOT/'static/style.css'))
        # about:blank sandbox storage is unavailable; stub only storage and config for this UI test.
        page.evaluate('''()=>{const data=new Map();Object.defineProperty(window,'sessionStorage',{value:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}});if(!crypto.randomUUID)crypto.randomUUID=()=> 'test-id';window.fetch=async()=>({json:async()=>({creationProtected:false})});}''')
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_script_tag(path=str(ROOT/'static/app.js'))
        page.evaluate("showRoom();$('empty').hidden=true; $('sharedMovie').hidden=false; $('video').hidden=true;")
        assert page.locator('.controlrow').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        page.evaluate("renderDots('localSignal',{rtt:80,loss:0,jitter:4});renderDots('remoteSignal',{rtt:140,loss:4,jitter:8})")
        assert page.locator('#localSignal .lit').count()==5
        assert page.locator('#remoteSignal .lit').count()==2
        assert page.locator('#localSignal i').count()==5
        assert page.locator('#remoteSignal i').count()==5
        assert page.evaluate('signalLevel({})')==0
        assert page.evaluate('targetTier(900000)')==0
        assert page.evaluate('targetTier(10000000)')==4
        assert page.evaluate('adaptTier(900000,0)')==False
        assert page.evaluate('adaptTier(900000,0)')==True
        assert page.evaluate('autoTier')==0
        assert page.evaluate('Array.from({length:5},()=>adaptTier(10000000,0)).at(-1)')==True
        assert page.evaluate('autoTier')==1
        print('PASS: five-dot scoring and adaptive quality hysteresis')
        # Force voice-only first to verify cinema mode always retains both cameras.
        page.locator('#layout').click();page.locator('#layout').click();assert not page.locator('#cameras').is_visible()
        def assert_cinema():
            page.wait_for_function("document.querySelector('#cinema').classList.contains('immersive') && (document.fullscreenElement?.id==='cinema'||document.querySelector('#cinema').classList.contains('pseudo-fullscreen'))")
            for selector in ['#controls','#network','.top','#sourceForm','.camlabel','.camstatus','#toast']:
                assert not page.locator(selector).first.is_visible(),selector
            for selector in ['#remoteCam','#localCam','#sharedMovie','#localSignal','#remoteSignal','#cinemaActions','#fullscreenHeart','#cinemaExit','#hearts']:
                assert page.locator(selector).is_visible(),selector
            dimensions=page.locator('#stage').evaluate('(e)=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height,innerWidth,innerHeight]}')
            assert all(abs(v)<2 for v in [dimensions[0],dimensions[1],dimensions[2]-dimensions[4],dimensions[3]-dimensions[5]]),dimensions
        page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition');print('Fullscreen',width,height,page.evaluate('document.fullscreenElement?.id || "viewport fallback"'))
        # Stub only the socket transport; validate fullscreen hit targets, received reactions, keyboard and chat.
        page.evaluate("window.testSent=[];send=m=>{testSent.push(m);return true};TwoSeatsCouple.presence(2,true,{id:'partner',name:'Partner'})")
        page.locator('#fullscreenHeart').click();assert page.evaluate('testSent.at(-1).type')=='heart'
        page.evaluate("TwoSeatsCouple.receive({type:'heart',from:'partner',hearts:1})")
        assert page.locator('#hearts .floatingheart').is_visible();assert page.locator('#coupleHeartCount').text_content()=='1'
        page.wait_for_timeout(230);page.keyboard.press('h');assert page.evaluate('testSent.length')==2
        page.wait_for_timeout(230);page.locator('#cinemaActions [data-couple-reaction=hug]').click();assert page.evaluate('testSent.at(-1).reaction')=='hug'
        page.locator('#cinemaExit').click();page.wait_for_function('!cinemaActive()');assert page.locator('#settings').is_visible();assert not page.locator('#network').is_visible();assert not page.locator('#cameras').is_visible()
        # Force unsupported/denied native fullscreen to test fallback and alternate exit.
        page.evaluate("cinema.requestFullscreen=async()=>{throw Error('denied')}; cinema.webkitRequestFullscreen=undefined")
        page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition')
        page.locator('#cinemaSurface').dblclick(position={'x':30,'y':30});page.wait_for_function('!cinemaActive()');assert page.locator('#controls').is_visible()
        page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition');page.keyboard.press('Escape');page.wait_for_function('!cinemaActive()')
        if width<500:
            page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition');page.touchscreen.tap(35,35);page.touchscreen.tap(35,35);page.wait_for_function('!cinemaActive()')
            print('PASS: touch double-tap exit')
        page.evaluate("TwoSeatsCouple.receive({type:'chat',message:{id:'one',from:'partner',name:'Partner',text:'<img src=x onerror=alert(1)>',at:Date.now()}})")
        assert page.locator('#coupleMessages img').count()==0
        assert '<img src=x onerror=alert(1)>' in page.locator('#coupleMessages').text_content()
        page.locator('#coupleInput').fill('Love you');page.locator('#coupleForm button').click();assert page.evaluate('testSent.at(-1).text')=='Love you'
        assert not errors,errors
        print('PASS: hidden chrome, full viewport, forced camera overlays, layout restore, F/double-click/Escape exits',width,height)
        page.close()
    browser.close()
