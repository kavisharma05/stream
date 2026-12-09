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
        page.evaluate('''()=>{const data=new Map();Object.defineProperty(window,'sessionStorage',{value:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}});Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}});if(!crypto.randomUUID)crypto.randomUUID=()=> 'test-id';window.fetch=async()=>({json:async()=>({creationProtected:false})});}''')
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
        assert page.evaluate('autoTier=3;betterSamples=worseSamples=0;adaptTier(10000000,0,160)')==False
        assert page.evaluate('adaptTier(10000000,0,160)')==True
        assert page.evaluate('autoTier')==2
        assert page.evaluate('signalLevel({rtt:20,iceRtt:600})')==1
        page.evaluate("renderLatency({relay:1,iceRtt:55,videoBuffer:30,audioBuffer:10})")
        assert 'TURN relay' in page.locator('#latencyDetails').text_content()
        assert '55 ms' in page.locator('#latencyDetails').text_content()
        if width==1440:
            page.evaluate("""async()=>{const saved=pc;topology=22;peerId='peer';let calls=0;pc={};handleSignal({from:'peer',topology:21,signal:{flags:{audio:true}}});await peerChain; if(remoteFlags.audio)throw Error('stale signal');pc=saved;peerId=null;topology=-1;}""")
        print('PASS: five-dot scoring, congestion hysteresis, media-path diagnostics and stale signal rejection')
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
        # Move to the upper-left using real mouse/touch input; no reaction must be sent.
        grip=page.locator('#cinemaDrag');bar=page.locator('#cinemaActions')
        initial=bar.bounding_box();g=grip.bounding_box();gx=g['x']+g['width']/2;gy=g['y']+g['height']/2
        if width<500:
            cdp=page.context.new_cdp_session(page)
            for event,x,y in [('touchStart',gx,gy),('touchMove',15,100),('touchEnd',0,0)]:
                cdp.send('Input.dispatchTouchEvent',{'type':event,'touchPoints':[] if event=='touchEnd' else [{'x':x,'y':y}]})
            cdp.detach()
        else:
            page.mouse.move(gx,gy);page.mouse.down();page.mouse.move(15,100,steps=8);page.mouse.up()
        moved=bar.bounding_box();assert moved['y']<initial['y']-100,(initial,moved)
        assert moved['x']>=11 and moved['x']+moved['width']<=width-11,(width,moved)
        assert page.evaluate('testSent.length')==0
        grip.focus();page.keyboard.press('Shift+ArrowUp');assert bar.bounding_box()['y']<moved['y']
        grip.focus();page.keyboard.press('Home');assert abs(bar.bounding_box()['y']-initial['y'])<2
        page.locator('#fullscreenHeart').click();assert page.evaluate('testSent.at(-1).type')=='heart'
        page.evaluate("TwoSeatsCouple.receive({type:'heart',from:'partner',hearts:1})")
        assert page.locator('#hearts .floatingheart').is_visible();assert page.locator('#coupleHeartCount').text_content()=='1'
        page.wait_for_timeout(230);page.keyboard.press('h');assert page.evaluate('testSent.length')==2
        page.wait_for_timeout(230);page.locator('#cinemaActions [data-couple-reaction=hug]').click();assert page.evaluate('testSent.at(-1).reaction')=='hug'
        grip.focus();page.keyboard.press('Shift+ArrowUp');saved=bar.bounding_box();
        assert page.evaluate("JSON.parse(localStorage.getItem('ts-reaction-position-v1')).y")<1
        page.locator('#cinemaExit').click();page.wait_for_function('!cinemaActive()');assert page.locator('#settings').is_visible();assert not page.locator('#network').is_visible();assert not page.locator('#cameras').is_visible()
        # Force unsupported/denied native fullscreen to test fallback and alternate exit.
        page.evaluate("cinema.requestFullscreen=async()=>{throw Error('denied')}; cinema.webkitRequestFullscreen=undefined")
        page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition')
        assert abs(bar.bounding_box()['y']-saved['y'])<2
        page.set_viewport_size({'width':width,'height':height-100});page.wait_for_timeout(100)
        resized=bar.bounding_box();assert resized['y']>=11 and resized['y']+resized['height']<=height-100-11,resized
        page.set_viewport_size({'width':width,'height':height});page.wait_for_timeout(100)
        page.locator('#cinemaSurface').dblclick(position={'x':width//2,'y':height//2});page.wait_for_function('!cinemaActive()');assert page.locator('#controls').is_visible()
        page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition');page.keyboard.press('Escape');page.wait_for_function('!cinemaActive()')
        if width<500:
            page.locator('#fullscreen').click();assert_cinema();page.wait_for_function('!cinemaTransition');page.touchscreen.tap(width//2,height//2);page.touchscreen.tap(width//2,height//2);page.wait_for_function('!cinemaActive()')
            print('PASS: touch double-tap exit')
        page.evaluate("TwoSeatsCouple.receive({type:'chat',message:{id:'one',from:'partner',name:'Partner',text:'<img src=x onerror=alert(1)>',at:Date.now()}})")
        assert page.locator('#coupleMessages img').count()==0
        assert '<img src=x onerror=alert(1)>' in page.locator('#coupleMessages').text_content()
        page.locator('#coupleInput').fill('Love you');page.locator('#coupleForm button').click();assert page.evaluate('testSent.at(-1).text')=='Love you'
        if width==1440:
            # Synthetic local media: checks actual browser element routing without network or capture permission.
            page.evaluate("""async()=>{
              const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;
              canvas.getContext('2d').fillRect(0,0,160,90);
              const visual=canvas.captureStream(10), ctx=new AudioContext(), dest=ctx.createMediaStreamDestination();
              const osc=ctx.createOscillator();osc.connect(dest);osc.start();
              window.mediaFixture={visual,ctx,osc,dest};
              shareOwner='partner';remoteShare=visual;remoteMovieAudio=dest.stream;
              renderSharing();
            }""")
            assert page.evaluate("sharedMovie.srcObject.getVideoTracks().length===1 && sharedMovie.srcObject.getAudioTracks().length===1")
            assert page.evaluate("movieAudio.srcObject===null")
            page.evaluate("shareOwner=clientId;shareStream=new MediaStream([...mediaFixture.visual.getTracks(),...mediaFixture.dest.stream.getTracks()]);renderSharing()")
            assert page.evaluate("sharedMovie.muted && sharedMovie.srcObject.getAudioTracks().length===0 && movieAudio.srcObject===null")
            page.evaluate("$('hostMonitor').checked=true;$('hostMonitor').dispatchEvent(new Event('change'))")
            assert page.evaluate("movieAudio.srcObject.getAudioTracks().length===1 && sharedMovie.muted")
            page.evaluate("stopSharing(false);renderSharing();mediaFixture.osc.stop();mediaFixture.ctx.close()")
            assert page.evaluate("sharedMovie.srcObject===null && movieAudio.srcObject===null")
            page.evaluate("blocked=true;refreshRecovery();setCinema(true)")
            assert page.locator('#cinemaAudio').is_visible()
            page.evaluate("blocked=false;refreshRecovery();setCinema(false)")
            print('PASS: guest A/V pairing, host monitor isolation, media cleanup, fullscreen recovery action')
        # Call-only: equal tiles, movie hidden, audio locally muted; no remote device command.
        page.evaluate("setLayout(0,false);shareOwner=null;state=null;renderSharing();window.testSent=[]")
        page.locator('#callView').click();assert page.locator('#cinema').evaluate("e=>e.classList.contains('call-only')")
        assert not page.locator('#stage').is_visible();assert page.evaluate('video.muted')
        a,b=[page.locator('#'+id).bounding_box() for id in ['remoteCam','localCam']]
        assert abs(a['width']-b['width'])<2 and abs(a['height']-b['height'])<2,(a,b)
        page.locator('#remoteCam').hover();page.locator('#tileRemoteAudio').click();assert page.evaluate('callAudio.muted && testSent.length===0')
        page.locator('#tileRemoteAudio').click();assert not page.evaluate('callAudio.muted')
        page.locator('#tileRemoteVideo').click();assert page.evaluate('partnerHidden && testSent.length===0')
        page.locator('#tileRemoteVideo').click();assert not page.evaluate('partnerHidden')
        page.locator('#localCam').hover();page.evaluate("$('mic').onclick=()=>{window.micClicked=true};$('camera').onclick=()=>{window.camClicked=true}")
        page.locator('#tileMic').click();page.locator('#tileCamera').click();assert page.evaluate('micClicked && camClicked')
        page.locator('#fullscreen').click();page.wait_for_function('cinemaActive() && !cinemaTransition');assert not page.locator('#cinemaActions').is_visible();assert page.locator('#callFullscreenExit').is_visible()
        page.locator('#callFullscreenExit').click();page.wait_for_function('!cinemaActive()');page.locator('#callView').click();assert not page.evaluate('video.muted')
        page.evaluate("shareOwner='partner';joined=true;count=2;state={media:42,url:'',kind:''};renderState()")
        page.locator('[data-share-command=pause]').click();assert page.evaluate("testSent.at(-1).type==='share_control_request' && testSent.at(-1).command==='pause'")
        page.evaluate("shareOwner=clientId;shareRequest={id:'abc',command:'pause',name:'Partner',expires:Date.now()+45000};renderShareControls()")
        page.locator('#shareApplied').click();assert page.evaluate("testSent.at(-1).type==='share_control_result' && testSent.at(-1).id==='abc'")
        page.evaluate("shareOwner=null;joined=false;shareRequest=null;state=null;renderState()")
        print('PASS: equal call tiles, local privacy controls, fullscreen call view, playback request/confirm')
        assert not errors,errors
        print('PASS: hidden chrome, full viewport, forced camera overlays, layout restore, F/double-click/Escape exits',width,height)
        page.close()
    browser.close()
