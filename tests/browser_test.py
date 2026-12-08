import os, sys, subprocess, time, urllib.request, pathlib
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
fixture=ROOT/'static/test.mp4'
if not fixture.exists():
 subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','45','-c:v','libx264','-preset','ultrafast','-crf','29','-c:a','aac','-movflags','+faststart',str(fixture)],check=True)
server=subprocess.Popen([sys.executable,str(ROOT/'server.py')],env={**os.environ,'PORT':'18765','ALLOW_LOCAL_MEDIA':'1'},stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
try:
 for _ in range(50):
  try: urllib.request.urlopen('http://127.0.0.1:18765/health',timeout=.2); break
  except Exception: time.sleep(.1)
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage'])
  a=browser.new_context(viewport={'width':1440,'height':1000},permissions=['camera','microphone']); b=browser.new_context(viewport={'width':1440,'height':1000},permissions=['camera','microphone']); x=a.new_page(); y=b.new_page(); errors=[]
  for page in (x,y):page.on('pageerror',lambda e:errors.append(str(e)))
  x.goto('http://127.0.0.1:18765'); x.locator('#name').fill('Kavish');x.locator('#joinButton').click();x.wait_for_function("document.querySelector('#connection').textContent.includes('Waiting for partner')")
  x.screenshot(path=str(ROOT/'tests/preview.png'));y.goto(x.url);y.locator('#name').fill('Partner');y.locator('#joinButton').click();x.wait_for_function("document.querySelector('#connection').textContent.includes('Both connected')")
  x.locator('#directMode').click();x.locator('#sourceInput').fill('http://127.0.0.1:18765/assets/test.mp4');x.locator('#sourceForm button').click();x.wait_for_function("document.querySelector('#syncStatus').textContent.includes('Ready together')",timeout=15000)
  x.locator('#play').click();y.wait_for_function("!document.querySelector('#video').paused",timeout=15000);time.sleep(2)
  times=[page.locator('#video').evaluate('(v)=>v.currentTime') for page in (x,y)];print('PLAY times',times);assert abs(times[0]-times[1])<.6
  y.locator('#play').click();x.wait_for_function("document.querySelector('#video').paused");y.wait_for_function("document.querySelector('#video').paused")
  x.locator('#seek').evaluate("el=>{el.value=18;el.dispatchEvent(new Event('change'))}");y.wait_for_function("Math.abs(document.querySelector('#video').currentTime-18)<.4");x.wait_for_function("Math.abs(document.querySelector('#video').currentTime-18)<.4");print('PAUSE AND SEEK passed')
  for page in (x,y):page.locator('#camera').click();page.locator('#mic').click()
  for page in (x,y):page.wait_for_function("document.querySelector('#remoteVideo').srcObject?.getVideoTracks().length && document.querySelector('#remoteVideo').videoWidth>0",timeout=20000)
  for page in (x,y):page.wait_for_function("document.querySelector('#callAudio').srcObject?.getAudioTracks().some(t=>!t.muted) && !document.querySelector('#callAudio').paused",timeout=20000)
  print('WEBRTC two-way video and audio passed')
  # Check late track attachment after negotiation and a toggle cycle.
  y.locator('#camera').click();x.wait_for_function("document.querySelector('#remoteStatus').textContent!=='Live'")
  y.locator('#camera').click();x.wait_for_function("document.querySelector('#remoteStatus').textContent==='Live'",timeout=20000)
  y.locator('#mic').click();x.wait_for_function("document.querySelector('#callStatus').textContent.includes('Partner mic off')")
  y.locator('#mic').click();x.wait_for_function("document.querySelector('#callStatus').textContent.includes('Partner mic receiving')",timeout=20000)
  print('GUEST camera and microphone re-enable passed')
  x.locator('#fullscreen').click();x.wait_for_function("document.fullscreenElement?.id==='cinema'||document.querySelector('#cinema').classList.contains('pseudo-fullscreen')");assert x.locator('#cameras').is_visible();assert not x.locator('#controls').is_visible();assert not x.locator('#network').is_visible();y.locator('#fullscreen').click();y.wait_for_function("document.querySelector('#cinema').classList.contains('immersive')");x.locator('#fullscreenHeart').click();y.wait_for_selector('#hearts .floatingheart',state='visible');assert y.locator('#coupleHeartCount').text_content()=='1';x.locator('#cinemaExit').click();y.locator('#cinemaExit').click();x.wait_for_function("!document.querySelector('#cinema').classList.contains('immersive')");y.wait_for_function("!document.querySelector('#cinema').classList.contains('immersive')");print('FULLSCREEN overlay and two-way reaction visibility passed')
  x.wait_for_timeout(250);x.locator('#heart').click();y.wait_for_function("document.querySelector('#coupleHeartCount').textContent==='2'");print('HEART passed');x.locator('#coupleInput').fill('I miss you');x.locator('#coupleForm button').click();y.wait_for_function("document.querySelector('#coupleMessages').textContent.includes('I miss you')");y.locator('#coupleMood').select_option('cozy');x.wait_for_function("document.querySelector('#partnerMood').textContent.includes('Cozy')");print('CHAT and MOOD passed')
  x.screenshot(path=str(ROOT/'tests/room-test.png'))
  # Disconnect/reconnect (same browser identity retained).
  y.reload();x.wait_for_function("document.querySelector('#connection').textContent.includes('Waiting for partner')");y.locator('#joinButton').click();x.wait_for_function("document.querySelector('#syncStatus').textContent.includes('Ready together')",timeout=15000);y.wait_for_function("Math.abs(document.querySelector('#video').currentTime-18)<.5");print('REJOIN and resume passed')
  c=browser.new_context();z=c.new_page();z.goto(x.url);z.locator('#name').fill('Third');z.locator('#joinButton').click();z.wait_for_function("document.querySelector('#toast').textContent.includes('already belongs')"); print('THIRD PERSON rejected')
  assert not errors,errors;print('NO uncaught browser errors');browser.close()
finally:
 server.terminate();server.wait(timeout=5)
 print(server.stderr.read().decode())
 fixture.unlink(missing_ok=True)
