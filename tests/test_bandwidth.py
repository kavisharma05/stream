"""Browser policy tests: synthetic network inputs and native sender API where permitted.
No WAN or physical-camera assertions. Run with CHROMIUM_PATH if needed.
"""
import os,re
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
HTML=re.sub(r'<link rel="stylesheet"[^>]*>|<script src="/assets/app.js[^>]*></script>','',(ROOT/'static/index.html').read_text())
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':900});page.set_content(HTML)
    page.add_style_tag(path=str(ROOT/'static/style.css'))
    page.evaluate('''()=>{const data=new Map();for(const k of ['sessionStorage','localStorage'])Object.defineProperty(window,k,{value:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}});if(!crypto.randomUUID)crypto.randomUUID=()=> 'test-id';window.fetch=async()=>({json:async()=>({creationProtected:false})});}''')
    errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
    page.add_script_tag(path=str(ROOT/'static/app.js'))
    result=page.evaluate('''()=>{
      const demand={voice:true,camera:true,movieAudio:true,movieVideo:true,preset:'hd'};
      const expect=(ok,why)=>{if(!ok)throw Error(why)};
      let count=0;
      for(const budget of [0,10000,25000,50000,75000,100000,150000,180000,250000,400000,900000,1800000,3500000,6000000,10500000]){
        for(const preset of ['auto','hd','balanced','smooth'])for(let bits=0;bits<16;bits++){
          const plan=mediaPlan(budget,{voice:!!(bits&1),camera:!!(bits&2),movieAudio:!!(bits&4),movieVideo:!!(bits&8),preset});
          const total=plan.voiceRate+plan.audioRate+plan.cam+plan.movie;
          expect(total<=Math.max(budget,40000),'oversubscribed budget');
          expect(plan.movie<=qualityProfiles[preset].bitrate,'preset ceiling');
          expect(plan.cam>=0&&plan.movie>=0,'negative bitrate');count++;
        }
      }
      const p=createLinkPolicy();updateLinkPolicy(p,100000,0);expect(p.tier===0,'immediate severe bandwidth drop');
      const low=mediaPlan(p.budget,demand);expect(low.voiceRate>0&&low.audioRate>0&&!low.movie&&!low.cam,'audio-only survival');
      for(let i=0;i<4;i++)updateLinkPolicy(p,16000000,0);expect(p.tier===0,'early upgrade');
      updateLinkPolicy(p,16000000,0);expect(p.tier===1,'gradual recovery');
      for(let i=0;i<30;i++)updateLinkPolicy(p,16000000,0);expect(p.tier===7,'full recovery');
      const hd=mediaPlan(p.budget,demand);expect(hd.movie===8000000&&hd.cam>0,'HD and camera restored');
      updateLinkPolicy(p,16000000,12,350);expect(p.tier===5,'severe congestion decreases tier');
      const cpu=createLinkPolicy();updateLinkPolicy(cpu,16000000,0,0,true);updateLinkPolicy(cpu,16000000,0,0,true);expect(cpu.tier===2,'CPU pressure ignored');
      const missing=createLinkPolicy();for(let i=0;i<10;i++)updateLinkPolicy(missing,undefined,undefined);expect(missing.tier===3,'unknown bandwidth false upgrade');
      updateLinkPolicy(missing,10000,0);for(let i=0;i<30;i++)updateLinkPolicy(missing,undefined,0);expect(missing.tier===3&&missing.budget===900000,'fallback recovery');
      return {count,low,hd};
    }''')
    print('PASS: allocation matrix',result)
    # Fake sender validates fallback, cache invalidation and pause/resume commands deterministically.
    page.evaluate('''async()=>{
      let writes=0; const track={contentHint:''};let enc={active:true};
      const sender={track,getParameters(){return {encodings:[{...enc}]};},async setParameters(p){writes++;if(p.encodings[0].priority)throw Error('unsupported hint');enc=p.encodings[0];}};
      const p={};pc=p;await tuneSender(sender,{active:false,maxBitrate:40000,priority:'low'},'motion',p);if(enc.active!==false||writes!==2)throw Error('fallback failed');
      await tuneSender(sender,{active:false,maxBitrate:40000,priority:'low'},'motion',p);if(writes!==2)throw Error('duplicate update');
      await tuneSender(sender,{active:true,maxBitrate:280000,priority:'low'},'motion',p);if(!enc.active||writes!==4)throw Error('resume failed');pc=null;
    }''')
    print('PASS: sender fallback, deduplication and video reactivation')
    # Real browser RTP sender after SDP negotiation. No ICE transport or WAN claim.
    page.evaluate('''async()=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;canvas.getContext('2d').fillRect(0,0,640,360);
      const stream=canvas.captureStream(15),track=stream.getVideoTracks()[0];
      const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]});
      try{
        pc=a;const sender=a.addTrack(track,stream);
        await a.setLocalDescription(await a.createOffer());await b.setRemoteDescription(a.localDescription);
        await b.setLocalDescription(await b.createAnswer());await a.setRemoteDescription(b.localDescription);
        await tuneSender(sender,{active:false,maxBitrate:40000,maxFramerate:5,scaleResolutionDownBy:3,priority:'low'},'motion',a);
        if(sender.getParameters().encodings[0].active!==false)throw Error('native sender did not suspend');
        await tuneSender(sender,{active:true,maxBitrate:280000,maxFramerate:15,scaleResolutionDownBy:1,priority:'low'},'motion',a);
        if(sender.getParameters().encodings[0].active!==true)throw Error('native sender did not resume');
      }finally{pc=null;a.close();b.close();track.stop();}
    }''')
    print('PASS: native Chromium RTP sender suspend/resume after SDP negotiation')
    page.evaluate('''()=>{showRoom();shareOwner='partner';peerId='partner';peerNet={moviePaused:1,camPaused:1};peerNetAt=clockNow();renderBandwidthNotice();$('shareControls').hidden=false;}''')
    assert page.locator('#bandwidthNotice').is_visible()
    page.locator('#fullscreen').click();page.wait_for_function('cinemaActive()&&!cinemaTransition')
    assert not page.locator('#shareControls').is_visible()
    page.evaluate('peerNetAt=clockNow()-7000;renderBandwidthNotice()');assert not page.locator('#bandwidthNotice').is_visible()
    assert not errors,errors
    print('PASS: congestion notice freshness and shared-tab controls remain hidden in fullscreen')
    browser.close()
