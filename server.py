import asyncio, json, os, secrets, time, math, hmac, hashlib, base64
from pathlib import Path
from collections import deque
from urllib.parse import urlsplit
from aiohttp import web, WSMsgType

ROOT=Path(__file__).parent
rooms={}
TTL=24*3600

# Anchor epoch time to a monotonic clock: NTP changes cannot jump playback.
_CLOCK_ORIGIN = time.time() - time.monotonic()
def now(): return (_CLOCK_ORIGIN + time.monotonic())*1000

class Outbox:
    """One bounded FIFO writer per socket. Never perform socket IO under a room lock."""
    def __init__(self, ws, limit=96):
        self.ws=ws; self.queue=asyncio.Queue(maxsize=limit); self.failed=False
        self.task=asyncio.create_task(self.run())
    def put(self, message):
        if self.failed or self.ws.closed: return
        # Telemetry is expendable, but signaling/state/control ordering is not.
        if message.get('type')=='network' and self.queue.qsize()>=self.queue.maxsize//2: return
        try: self.queue.put_nowait(message)
        except asyncio.QueueFull:
            self.failed=True; self.task.cancel(); asyncio.create_task(self.close_slow())
    async def close_slow(self):
        try: await self.ws.close(code=1013,message=b'Slow connection')
        except (ConnectionError,RuntimeError): pass
    async def run(self):
        try:
            while True:
                message=await self.queue.get()
                await asyncio.wait_for(self.ws.send_json(message),timeout=3)
        except (ConnectionError,RuntimeError,asyncio.TimeoutError):
            self.failed=True; asyncio.create_task(self.close_slow())
    async def stop(self):
        self.task.cancel()
        await asyncio.gather(self.task,return_exceptions=True)


def position(s): return max(0,s['position']+((now()-s['at'])/1000 if s['playing'] else 0))
def new_state(): return dict(url='',kind='',position=0,at=now(),playing=False,want=False,rev=0,media=0,seekSerial=0)
def valid_url(value):
    if not isinstance(value,str) or len(value)>4096: return False
    try:
        u=urlsplit(value)
        return u.scheme=='https' and bool(u.hostname) and not u.username and not u.password or (os.getenv('ALLOW_LOCAL_MEDIA')=='1' and u.scheme=='http' and u.hostname in ('localhost','127.0.0.1'))
    except ValueError: return False

def reject_constant(value): raise ValueError(f"Invalid JSON constant: {value}")

def parse_message(raw):
    return json.loads(raw, parse_constant=reject_constant)

def valid_signal(signal):
    if not isinstance(signal,dict) or len(signal)!=1: return False
    if signal.get("restart") is True: return True
    if "flags" in signal:
        f=signal["flags"]; return isinstance(f,dict) and set(f)<= {"audio","video"} and all(type(v) is bool for v in f.values())
    if "description" in signal:
        d=signal["description"]; return isinstance(d,dict) and d.get("type") in ("offer","answer") and isinstance(d.get("sdp"),str) and len(d["sdp"])<=60000
    if "candidate" in signal:
        c=signal["candidate"]; return isinstance(c,dict) and isinstance(c.get("candidate"),str) and len(c["candidate"])<=4096
    return False

def number(value):
    try:
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    except OverflowError:
        return False


class Room:
    def __init__(self, key):
        self.key=key; self.clients={}; self.ready={}; self.state=new_state(); self.touched=time.time(); self.names={}; self.members=set(); self.lock=asyncio.Lock(); self.share=None; self.share_request=None; self.topology=0; self.outboxes={}
        self.heart_count=0; self.seat_tokens={}; self.messages=deque(maxlen=50); self.moods={}; self.couple_limits={}
    def couple_allowed(self, cid, kind, interval):
        key=(cid,kind); tick=time.monotonic()
        if tick-self.couple_limits.get(key,-1e9)<interval: return False
        self.couple_limits[key]=tick; return True
    def couple_snapshot(self):
        return {'type':'couple_snapshot','hearts':self.heart_count,'messages':list(self.messages),'moods':dict(self.moods)}
    def update(self, **kw):
        self.state.update(position=position(self.state),at=now(),rev=self.state['rev']+1); self.state.update(kw)
    def reconcile(self):
        should=self.state['want'] and len(self.clients)==2 and all(self.ready.get(k)==self.state['media'] for k in self.clients)
        if should != self.state['playing']: self.update(playing=should)
    async def send(self, ws, msg):
        box=self.outboxes.get(ws)
        if box: box.put(msg)
    async def broadcast(self,msg):
        for ws in list(self.clients.values()): await self.send(ws,msg)
    async def publish(self):
        await self.broadcast({'type':'state','state':self.state.copy(),'count':len(self.clients),'ready':sum(self.ready.get(k)==self.state['media'] for k in self.clients) if self.state['url'] else 0,'members':[{'id':k,'name':self.names.get(k,'Guest')} for k in self.clients], 'share':self.share, 'shareRequest':self.share_request.copy() if self.share_request and self.share_request['expires']>now() else None, 'topology':self.topology,'serverNow':now()})

async def create(request):
    if len(rooms)>=500: raise web.HTTPServiceUnavailable(text='Room limit reached; try again later.')
    # Optional installation-wide access gate, supplied in request body (not URL).
    gate=os.getenv('CREATE_ROOM_PASSWORD','')
    if gate:
        try: body=await request.json()
        except Exception: raise web.HTTPForbidden()
        if not isinstance(body,dict) or not isinstance(body.get('password'),str) or not hmac.compare_digest(body['password'].encode(),gate.encode()): raise web.HTTPForbidden(text='Incorrect room creation password.')
    if len(rooms)>=500: raise web.HTTPServiceUnavailable(text='Room limit reached; try again later.')
    key=secrets.token_urlsafe(24); rooms[key]=Room(key)
    return web.json_response({'room':key})

async def config(request):
    return web.json_response({'creationProtected':bool(os.getenv('CREATE_ROOM_PASSWORD')), 'turnConfigured':len(ice_config())>1})

def ice_config():
    servers=[{'urls':['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']}]
    urls=os.getenv('TURN_URLS','').split(','); urls=[u.strip() for u in urls if u.strip()]
    if urls:
        secret=os.getenv('TURN_SECRET','')
        if secret:
            username=f'{int(time.time())+86400}:twoseats'; credential=base64.b64encode(hmac.new(secret.encode(),username.encode(),hashlib.sha1).digest()).decode()
        else: username=os.getenv('TURN_USERNAME',''); credential=os.getenv('TURN_CREDENTIAL','')
        if username and credential: servers.append({'urls':urls,'username':username,'credential':credential})
    return servers

async def socket(request):
    # Browser WebSockets must originate from this application, not another site.
    origin=request.headers.get('Origin')
    if origin:
        try:
            parsed=urlsplit(origin)
            valid=parsed.scheme in ('http','https') and parsed.netloc.lower()==request.host.lower()
        except ValueError:
            valid=False
        if not valid:
            raise web.HTTPForbidden(text='Invalid WebSocket origin.')
    ws=web.WebSocketResponse(heartbeat=20,max_msg_size=65536); await ws.prepare(request)
    room=None; cid=None; outbox=None; tokens=120.; refill=time.monotonic()
    try:
        first=await ws.receive(timeout=10)
        if first.type!=WSMsgType.TEXT: return ws
        try: d=parse_message(first.data)
        except Exception: return ws
        if not isinstance(d,dict) or d.get('type')!='join': return ws
        key=d.get('room'); cid=d.get('id'); name=d.get('name','Guest')
        if not isinstance(key,str) or not isinstance(cid,str) or len(cid)>80 or not cid or not cid.isascii() or key not in rooms:
            await ws.send_json({'type':'error','code':'missing','message':'This room has expired or is invalid. Create a new room.'}); return ws
        room=rooms[key]
        token=d.get('token')
        if not isinstance(token,str) or not 24 <= len(token) <= 128 or not token.isascii():
            await ws.send_json({'type':'error','code':'identity','message':'Refresh the page to update your private seat credentials.'}); return ws
        async with room.lock:
            error=None; old=None
            if cid in room.seat_tokens and not hmac.compare_digest(room.seat_tokens[cid].encode(),token.encode()):
                error={'type':'error','code':'identity','message':'This seat belongs to another browser.'}
            elif cid not in room.members and len(room.members)>=2:
                error={'type':'error','code':'full','message':'This private room already belongs to two people.'}
            else:
                old=room.clients.get(cid); room.seat_tokens[cid]=token; room.members.add(cid); room.clients[cid]=ws
                room.topology+=1; outbox=Outbox(ws); room.outboxes[ws]=outbox
                if old and room.share==cid: room.share=None; room.share_request=None
                room.names[cid]=(name if isinstance(name,str) else 'Guest').encode('utf-8','replace').decode()[:32].strip() or 'Guest'; room.ready.pop(cid,None); room.touched=time.time()
                room.reconcile(); await room.send(ws,{'type':'joined','id':cid,'iceServers':ice_config()}); await room.publish(); await room.send(ws,room.couple_snapshot())
        if error:
            await ws.send_json(error); return ws
        if old and old is not ws: asyncio.create_task(old.close(code=4000,message=b'Replaced'))
        async for msg in ws:
            if msg.type!=WSMsgType.TEXT: continue
            try: d=parse_message(msg.data)
            except Exception: continue
            if not isinstance(d,dict): continue
            t=d.get('type')
            if not isinstance(t,str): continue
            tick=time.monotonic(); tokens=min(120.,tokens+(tick-refill)*40); refill=tick
            if tokens<1: continue
            tokens-=1
            async with room.lock:
                if room.clients.get(cid) is not ws: break
                if t=='ping':
                    if number(d.get('sent')): await room.send(ws,{'type':'pong','sent':d['sent'],'server':now()})
                    continue
                room.touched=time.time(); s=room.state
                if t=='rtc_reset':
                    if len(room.clients)==2 and type(d.get('topology')) is int and d['topology']==room.topology and room.couple_allowed('room','rtc_reset',15):
                        room.topology+=1; await room.publish()
                    continue
                if t=='signal':
                    target=d.get('to'); signal=d.get('signal')
                    if type(d.get('topology')) is int and d['topology']==room.topology and isinstance(target,str) and target!=cid and target in room.clients and valid_signal(signal): await room.send(room.clients[target],{'type':'signal','from':cid,'signal':signal,'topology':room.topology})
                    continue
                if t=='network':
                    if not room.couple_allowed(cid,'network',.5): continue
                    raw=d.get('metrics'); allowed={'rtt':5000,'iceRtt':10000,'up':1000000,'down':1000000,'loss':100,'jitter':10000,'fps':240,'width':10000,'height':10000,'shareRate':1000000,'voiceRate':1000000,'movieAudioRate':1000000,'videoBuffer':10000,'audioBuffer':10000,'relay':1,'camPaused':1,'moviePaused':1}
                    if isinstance(raw,dict):
                        clean={k:round(v,2) for k,v in raw.items() if k in allowed and number(v) and 0<=v<=allowed[k]}
                        await room.broadcast({'type':'network','from':cid,'metrics':clean}); continue
                if t=='share_start':
                    if room.share==cid: await room.publish(); continue
                    if room.share and room.share!=cid:
                        await room.send(ws,{'type':'notice','message':'Your partner is already sharing.'}); continue
                    room.share=cid; room.share_request=None; room.ready.clear(); room.update(url='',kind='',media=s['media']+1,seekSerial=0,position=0,playing=False,want=False); await room.publish(); continue
                if t=='share_stop':
                    if room.share==cid: room.share=None; room.share_request=None; await room.publish()
                    continue
                if t=='share_control_request':
                    command=d.get('command')
                    if not room.share or room.share not in room.clients or type(d.get('media')) is not int or d['media']!=s['media'] or command not in ('play','pause','back','forward'):
                        continue
                    if not room.couple_allowed(cid,'share_control',.6): continue
                    if room.share_request and room.share_request['expires']>now():
                        await room.send(ws,{'type':'share_control_notice','message':'A playback request is already waiting for the host.'}); continue
                    room.share_request={'id':secrets.token_hex(12),'command':command,'from':cid,'name':room.names.get(cid,'Guest'),'expires':now()+45000}
                    await room.publish(); continue
                if t=='share_control_result':
                    req=room.share_request
                    if not req or room.share!=cid or d.get('id')!=req['id'] or type(d.get('media')) is not int or d['media']!=s['media'] or d.get('result') not in ('applied','declined') or req['expires']<=now(): continue
                    room.share_request=None
                    await room.broadcast({'type':'share_control_result','command':req['command'],'result':d['result'],'media':s['media']})
                    await room.publish(); continue
                if t in ('heart','reaction'):
                    reaction='heart' if t=='heart' else d.get('reaction')
                    if reaction not in ('heart','hug','kiss','laugh','sparkle') or not room.couple_allowed(cid,'reaction',.18): continue
                    if reaction=='heart': room.heart_count+=1
                    await room.broadcast({'type':'heart' if reaction=='heart' else 'reaction','reaction':reaction,'from':cid,'hearts':room.heart_count}); continue
                if t=='chat':
                    raw=d.get('text')
                    if not isinstance(raw,str) or not raw.strip() or len(raw.strip())>280:
                        await room.send(ws,{'type':'couple_error','message':'Write a message of 1–280 characters.'}); continue
                    if not room.couple_allowed(cid,'chat',.45):
                        await room.send(ws,{'type':'couple_error','message':'Please wait a moment before sending again.'}); continue
                    item={'id':secrets.token_hex(8),'from':cid,'name':room.names.get(cid,'Guest'),'text':raw.strip().encode('utf-8','replace').decode(),'at':now()}
                    room.messages.append(item)
                    await room.broadcast({'type':'chat','message':item}); continue
                if t=='mood':
                    mood=d.get('mood')
                    if mood not in ('','cozy','happy','missing','sleepy','excited') or not room.couple_allowed(cid,'mood',.25): continue
                    if mood: room.moods[cid]=mood
                    else: room.moods.pop(cid,None)
                    await room.broadcast({'type':'mood','moods':dict(room.moods)}); continue
                if t=='load':
                    if room.share and room.share!=cid:
                        await room.send(ws,{'type':'notice','message':'Your partner is sharing. Ask them to stop first.'}); continue
                    url=d.get('url'); kind=d.get('kind')
                    if not valid_url(url) or kind not in ('video','hls','youtube'):
                        await room.send(ws,{'type':'notice','message':'Use a supported HTTPS video URL.'}); continue
                    room.share=None; room.share_request=None; room.ready.clear(); room.update(url=url,kind=kind,media=s['media']+1,seekSerial=0,position=0,playing=False,want=False)
                elif t=='ready' and type(d.get('media')) is int and d.get('media')==s['media'] and s['url']:
                    ready=d.get('ready') is True
                    if ready==(room.ready.get(cid)==s['media']): continue
                    if ready: room.ready[cid]=s['media']
                    else: room.ready.pop(cid,None)
                    room.reconcile()
                elif t=='play' and type(d.get('media')) is int and d.get('media')==s['media'] and s['url']:
                    if s['want']: continue
                    room.update(want=True); room.reconcile()
                elif t=='pause' and type(d.get('media')) is int and d.get('media')==s['media'] and s['url']:
                    if not s['want'] and not s['playing']: continue
                    room.update(want=False,playing=False)
                elif t=='seek' and type(d.get('media')) is int and d.get('media')==s['media'] and s['url'] and number(d.get('position')):
                    room.update(position=min(86400,max(0,d['position'])),seekSerial=s['seekSerial']+1)
                elif t=='ended' and s['url'] and type(d.get('media')) is int and d.get('media')==s['media']:
                    if number(d.get('position')) and abs(position(s)-d['position'])<3: room.update(want=False,playing=False,position=max(0,d['position']))
                else: continue
                await room.publish()
    except (asyncio.TimeoutError,ConnectionError): pass
    finally:
        if room and cid:
            async def detach():
                async with room.lock:
                    if room.clients.get(cid) is ws:
                        room.clients.pop(cid,None); room.ready.pop(cid,None); room.topology+=1; 
                        if room.share==cid: room.share=None; room.share_request=None
                        room.reconcile(); room.touched=time.time(); await room.publish()
            await asyncio.shield(detach())
        if outbox:
            room.outboxes.pop(ws,None)
            await outbox.stop()
        await ws.close()
    return ws

async def cleanup(app):
    async def loop():
        while True:
            await asyncio.sleep(60)
            for key,r in list(rooms.items()):
                if not r.clients and time.time()-r.touched>TTL: rooms.pop(key,None)
    task=asyncio.create_task(loop()); yield; task.cancel()
    try: await task
    except asyncio.CancelledError: pass

@web.middleware
async def headers(request,handler):
    response=await handler(request)
    if not response.prepared:
        response.headers['Referrer-Policy']='no-referrer'; response.headers['X-Content-Type-Options']='nosniff'; response.headers['Cache-Control']='no-store'; response.headers['Permissions-Policy']='camera=(self), microphone=(self), display-capture=(self), fullscreen=(self "https://www.youtube.com")'; response.headers['X-Frame-Options']='DENY'
    return response

def make_app():
    app=web.Application(middlewares=[headers],client_max_size=8192); app.cleanup_ctx.append(cleanup)
    async def index(request): return web.FileResponse(ROOT/'static/index.html')
    async def health(request): return web.json_response({'ok':True})
    app.router.add_get('/',index)
    app.router.add_get('/health',health)
    app.router.add_get('/api/config',config); app.router.add_post('/api/rooms',create); app.router.add_get('/ws',socket)
    app.router.add_static('/assets/',ROOT/'static',show_index=False)
    return app

if __name__=='__main__': web.run_app(make_app(),host='0.0.0.0',port=int(os.getenv('PORT','8080')),access_log=None)
