import asyncio, sys, time, unittest, os
from pathlib import Path
from aiohttp.test_utils import TestServer, TestClient
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from server import make_app, rooms, Room, Outbox, now
from unittest.mock import patch

class SyncTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        rooms.clear(); self.client=TestClient(TestServer(make_app()));await self.client.start_server();self.sockets=[]
        r=await self.client.post('/api/rooms',json={'password':os.getenv('CREATE_ROOM_PASSWORD','')});self.key=(await r.json())['room']
    async def asyncTearDown(self):
        for ws in self.sockets: await ws.close()
        await self.client.close();rooms.clear()
    async def join(self,id):
        ws=await self.client.ws_connect('/ws');self.sockets.append(ws);await ws.send_json({'type':'join','room':self.key,'id':id,'name':id,'token':('private-token-for-test-'+id)*2});return ws
    async def read(self,ws,kind='state',pred=lambda x:True):
        async with asyncio.timeout(3):
            while True:
                x=await ws.receive_json()
                if x['type']==kind and pred(x):return x
    async def test_seat_auth_origin_and_idempotency(self):
        a=await self.join('a'); await self.read(a,'joined'); await self.read(a)
        attacker=await self.client.ws_connect('/ws'); self.sockets.append(attacker)
        await attacker.send_json({'type':'join','room':self.key,'id':'a','name':'spoof','token':'wrong-secret-but-long-enough-for-test'})
        self.assertEqual((await self.read(attacker,'error'))['code'],'identity')
        with self.assertRaises(Exception) as cm:
            await self.client.ws_connect('/ws',headers={'Origin':'https://foreign.example'})
        self.assertEqual(cm.exception.status,403)
        await a.send_json({'type':'share_start'}); first=await self.read(a,pred=lambda m:m['share']=='a')
        await a.send_json({'type':'share_start'}); second=await self.read(a,pred=lambda m:m['share']=='a')
        self.assertEqual(first['state'],second['state'])
        await a.send_json({'type':[]}); await a.send_json({'type':'network','metrics':{'rtt':10**400}})
        await a.send_json({'type':'ping','sent':1}); self.assertEqual((await self.read(a,'pong'))['sent'],1)
        print('PASS: seat takeover rejected, cross-origin denied, duplicate share start harmless, malformed messages survive')

    async def test_shared_tab_controls(self):
        host=await self.join('host'); await self.read(host,'joined'); await self.read(host)
        guest=await self.join('guest'); await self.read(guest,'joined'); await self.read(host,pred=lambda m:m['count']==2); await self.read(guest)
        await host.send_json({'type':'share_start'}); a=await self.read(host,pred=lambda m:m['share']=='host'); await self.read(guest,pred=lambda m:m['share']=='host'); media=a['state']['media']
        await guest.send_json({'type':'share_control_request','command':'pause','media':media}); a=await self.read(host,pred=lambda m:bool(m['shareRequest'])); b=await self.read(guest,pred=lambda m:bool(m['shareRequest'])); self.assertEqual(a['shareRequest'],b['shareRequest']); req=a['shareRequest']; self.assertEqual(req['from'],'guest')
        await guest.send_json({'type':'share_control_result','id':req['id'],'media':media,'result':'applied'}); await guest.send_json({'type':'ping','sent':1}); await self.read(guest,'pong'); self.assertIsNotNone(rooms[self.key].share_request)
        await host.send_json({'type':'share_control_request','command':'forward','media':media}); await self.read(host,'share_control_notice')
        await host.send_json({'type':'share_control_result','id':'bad','media':media,'result':'applied'}); await host.send_json({'type':'ping','sent':1}); await self.read(host,'pong'); self.assertIsNotNone(rooms[self.key].share_request)
        await host.send_json({'type':'share_control_result','id':req['id'],'media':media,'result':'applied'}); self.assertEqual((await self.read(guest,'share_control_result'))['result'],'applied'); self.assertIsNone(rooms[self.key].share_request)
        await asyncio.sleep(.65); await host.send_json({'type':'share_control_request','command':'back','media':media}); a=await self.read(host,pred=lambda m:bool(m['shareRequest'])); self.assertEqual(a['shareRequest']['command'],'back')
        rooms[self.key].share_request['expires']=0
        await host.send_json({'type':'share_control_result','id':a['shareRequest']['id'],'media':media,'result':'applied'}); await host.send_json({'type':'ping','sent':2}); await self.read(host,'pong'); self.assertIsNotNone(rooms[self.key].share_request)
        await host.send_json({'type':'share_stop'}); await self.read(guest,pred=lambda m:m['share'] is None); self.assertIsNone(rooms[self.key].share_request)

    async def test_shared_clock_and_reconnect(self):
        a=await self.join('a');await self.read(a,'joined');await self.read(a)
        b=await self.join('b');await self.read(b,'joined');await self.read(a,pred=lambda x:x['count']==2);await self.read(b)
        await a.send_json({'type':'load','url':'https://example.com/movie.mp4','kind':'video'})
        sa=await self.read(a,pred=lambda x:bool(x['state']['url']));sb=await self.read(b,pred=lambda x:bool(x['state']['url']));self.assertEqual(sa['state'],sb['state']);media=sa['state']['media']
        await a.send_json({'type':'play','media':media});s=await self.read(b,pred=lambda x:x['state']['want']);self.assertFalse(s['state']['playing'])
        await a.send_json({'type':'ready','media':media,'ready':True});s=await self.read(b,pred=lambda x:x['ready']==1);self.assertFalse(s['state']['playing'])
        await b.send_json({'type':'ready','media':media,'ready':True});sa=await self.read(a,pred=lambda x:x['state']['playing']);sb=await self.read(b,pred=lambda x:x['state']['playing']);self.assertEqual(sa['state'],sb['state']);print('PASS: shared start after both clients ready')
        await asyncio.sleep(.25);await b.send_json({'type':'ready','media':media,'ready':False});s=await self.read(a,pred=lambda x:not x['state']['playing'] and x['state']['want'] and x['ready']==1);self.assertGreater(s['state']['position'],.15);pos=s['state']['position'];await asyncio.sleep(.15)
        await b.send_json({'type':'ready','media':media,'ready':True});s=await self.read(a,pred=lambda x:x['state']['playing']);self.assertAlmostEqual(pos,s['state']['position'],places=2);print('PASS: buffering freezes shared clock, then resumes')
        await b.send_json({'type':'pause','media':media});s=await self.read(a,pred=lambda x:not x['state']['want']);self.assertFalse(s['state']['playing']);await a.send_json({'type':'seek','media':media,'position':42.5});s=await self.read(b,pred=lambda x:x['state']['position']==42.5);self.assertEqual(s['state']['position'],42.5);self.assertEqual(s['state']['seekSerial'],1);print('PASS: shared pause and seek')
        await a.send_json({'type':'signal','to':'b','topology':rooms[self.key].topology,'signal':{'description':{'type':'offer','sdp':'test'}}});s=await self.read(b,'signal');self.assertEqual(s['from'],'a');print('PASS: targeted WebRTC signaling relay')
        await a.send_json({'type':'heart'});self.assertEqual((await self.read(b,'heart'))['from'],'a');print('PASS: shared reactions')
        await a.send_json({'type':'ping','sent':123});s=await self.read(a,'pong');self.assertEqual(s['sent'],123);self.assertGreater(s['server'],0);print('PASS: clock ping response')
        await b.close();s=await self.read(a,pred=lambda x:x['count']==1);self.assertFalse(s['state']['playing']);b2=await self.join('b');await self.read(b2,'joined');s=await self.read(b2,pred=lambda x:x['count']==2);self.assertEqual(s['state']['position'],42.5);print('PASS: reconnect restores position')
        c=await self.join('c');s=await self.read(c,'error');self.assertEqual(s['code'],'full');print('PASS: third viewer denied')
        await a.send_json({'type':'load','url':'javascript:alert(1)','kind':'video'});await self.read(a,'notice');self.assertEqual(rooms[self.key].state['position'],42.5);print('PASS: unsafe URL rejected')
        await a.send_json({'type':'load','url':'https://example.com/next.mp4','kind':'video'});s=await self.read(b2,pred=lambda x:x['state']['media']==media+1);self.assertEqual(s['state']['position'],0);self.assertEqual(s['state']['seekSerial'],0);self.assertEqual(s['ready'],0);await a.send_json({'type':'seek','media':media,'position':80});await asyncio.sleep(.1);self.assertEqual(rooms[self.key].state['position'],0);print('PASS: new media resets state; stale commands ignored')
    async def test_host_stream_and_network(self):
        a=await self.join('host');await self.read(a,'joined');await self.read(a)
        b=await self.join('guest');await self.read(b,'joined');await self.read(a,pred=lambda x:x['count']==2);await self.read(b)
        await a.send_json({'type':'share_start'})
        x=await self.read(a,pred=lambda x:x['share']=='host');y=await self.read(b,pred=lambda x:x['share']=='host')
        self.assertEqual(x['state'],y['state']);self.assertEqual(y['state']['url'],'');self.assertFalse(y['state']['playing'])
        await b.send_json({'type':'share_start'});await self.read(b,'notice');self.assertEqual(rooms[self.key].share,'host')
        await b.send_json({'type':'load','url':'https://example.com/movie.mp4','kind':'video'});await self.read(b,'notice');self.assertEqual(rooms[self.key].share,'host')
        await b.send_json({'type':'share_stop'});await b.send_json({'type':'network','metrics':{'rtt':120,'up':412.345,'loss':1.5,'jitter':15,'invalid':99,'down':-10,'fps':True,'camPaused':1,'moviePaused':2}})
        n=await self.read(a,'network');self.assertEqual(n['from'],'guest');self.assertEqual(n['metrics'],{'rtt':120,'up':412.35,'loss':1.5,'jitter':15,'camPaused':1});self.assertEqual(rooms[self.key].share,'host')
        await a.send_json({'type':'share_stop'});await self.read(b,pred=lambda x:x['share'] is None)
        await a.send_json({'type':'share_start'});await self.read(b,pred=lambda x:x['share']=='host');await a.close();await self.read(b,pred=lambda x:x['share'] is None and x['count']==1)
        print('PASS: exclusive sharing, URL privacy, validated telemetry, stop and disconnect cleanup')
    async def test_couple_features(self):
        a=await self.join('a');await self.read(a,'joined');await self.read(a);await self.read(a,'couple_snapshot')
        b=await self.join('b');await self.read(b,'joined');await self.read(b);await self.read(b,'couple_snapshot');await self.read(a,pred=lambda x:x['count']==2)
        await a.send_json({'type':'heart'})
        for ws in (a,b):
            event=await self.read(ws,'heart');self.assertEqual(event['hearts'],1);self.assertEqual(event['from'],'a')
        await a.send_json({'type':'heart'});await asyncio.sleep(.02);self.assertEqual(rooms[self.key].heart_count,1)
        await b.send_json({'type':'reaction','reaction':'hug'})
        self.assertEqual((await self.read(a,'reaction'))['reaction'],'hug')
        await b.send_json({'type':'reaction','reaction':'invalid'})
        await a.send_json({'type':'chat','text':'  <b>I miss you</b>  '})
        item=(await self.read(b,'chat'))['message'];self.assertEqual(item['text'],'<b>I miss you</b>');self.assertEqual(item['from'],'a')
        await a.send_json({'type':'chat','text':'x'*281});await self.read(a,'couple_error')
        await b.send_json({'type':'mood','mood':'cozy'});self.assertEqual((await self.read(a,'mood'))['moods'],{'b':'cozy'})
        await b.close();await self.read(a,pred=lambda x:x['count']==1)
        b2=await self.join('b');await self.read(b2,'joined');await self.read(b2);snap=await self.read(b2,'couple_snapshot')
        self.assertEqual(snap['hearts'],1);self.assertEqual(snap['messages'],[item]);self.assertEqual(snap['moods'],{'b':'cozy'})
        c=await self.join('c');self.assertEqual((await self.read(c,'error'))['code'],'full')
        r=await self.client.post('/api/rooms',json={'password':os.getenv('CREATE_ROOM_PASSWORD','')});key=(await r.json())['room']
        self.assertEqual(rooms[key].couple_snapshot(),{'type':'couple_snapshot','hearts':0,'messages':[],'moods':{}})
        print('PASS: heart count, rate limit, reactions, chat validation, mood, reconnect, room isolation')

    async def test_topology_replacement_and_reset(self):
        a=await self.join('a'); await self.read(a,'joined'); await self.read(a)
        b=await self.join('b'); await self.read(b,'joined'); old=await self.read(a,pred=lambda m:m['count']==2); await self.read(b)
        b2=await self.join('b'); await self.read(b2,'joined'); fresh=await self.read(a,pred=lambda m:m['topology']>old['topology']); await self.read(b2)
        self.assertEqual(fresh['count'],2)
        await a.send_json({'type':'signal','to':'b','topology':old['topology'],'signal':{'flags':{'audio':True}}})
        await a.send_json({'type':'signal','to':'b','topology':fresh['topology'],'signal':{'flags':{'video':True}}})
        signal=await self.read(b2,'signal'); self.assertEqual(signal['topology'],fresh['topology']);self.assertEqual(signal['signal'],{'flags':{'video':True}})
        await b2.send_json({'type':'rtc_reset','topology':fresh['topology']}); reset=await self.read(a,pred=lambda m:m['topology']>fresh['topology']);await self.read(b2,pred=lambda m:m['topology']==reset['topology'])
        await a.send_json({'type':'rtc_reset','topology':reset['topology']});await a.send_json({'type':'ping','sent':1});await self.read(a,'pong');self.assertEqual(rooms[self.key].topology,reset['topology'])
        # Malformed RTC payloads and non-standard JSON cannot poison the partner's parser.
        await a.send_str('{"type":"signal","signal":{"flags":{"audio":NaN}}}')
        await a.send_json({'type':'signal','to':'b','topology':reset['topology'],'signal':{'unknown':True}})
        await a.send_json({'type':'signal','to':'b','topology':reset['topology'],'signal':{'flags':{'audio':False}}})
        self.assertEqual((await self.read(b2,'signal'))['signal'],{'flags':{'audio':False}})

    async def test_slow_socket_isolation(self):
        class FakeSocket:
            def __init__(self,slow=False): self.closed=False;self.slow=slow;self.sent=[];self.gate=asyncio.Event()
            async def send_json(self,msg):
                if self.slow: await self.gate.wait()
                self.sent.append(msg)
            async def close(self,**kw): self.closed=True
        slow,fast=FakeSocket(True),FakeSocket(); r=Room('test');r.clients={'slow':slow,'fast':fast}
        a,b=Outbox(slow,limit=4),Outbox(fast,limit=12);r.outboxes={slow:a,fast:b}
        try:
            async with r.lock:
                await r.broadcast({'type':'state','sequence':0})
                for i in range(1,6): await r.broadcast({'type':'network','sequence':i})
                await r.broadcast({'type':'signal','sequence':7})
            # Slow socket never completed even its first write. Fast socket still receives immediately.
            async with asyncio.timeout(.5):
                while not any(m['type']=='signal' for m in fast.sent): await asyncio.sleep(.001)
            self.assertFalse(slow.sent);self.assertLessEqual(a.queue.qsize(),4);self.assertEqual(fast.sent[0]['sequence'],0)
            for i in range(10): a.put({'type':'state','sequence':i})
            await asyncio.sleep(.01);self.assertTrue(slow.closed);self.assertFalse(fast.closed)
        finally: await a.stop();await b.stop()

    async def test_monotonic_playback_clock(self):
        r=Room('clock');r.update(position=2,playing=True)
        first=now()
        with patch('server.time.time',return_value=1):
            await asyncio.sleep(.02)
            self.assertGreater(now(),first);self.assertGreater(r.state['at'],1e9)
            r.update(playing=False);self.assertGreaterEqual(r.state['position'],2)

    async def test_invalid_room(self):
        ws=await self.client.ws_connect('/ws');self.sockets.append(ws);await ws.send_json({'type':'join','room':'invalid','id':'x','token':'private-token-for-invalid-room'});self.assertEqual((await self.read(ws,'error'))['code'],'missing')

if __name__=='__main__':unittest.main(verbosity=2)
