'use strict';
const $ = id => document.getElementById(id), video = $('video'), cinema = $('cinema');
const randomId = () => globalThis.crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
const clientId = sessionStorage.getItem('ts-id') || randomId();
sessionStorage.setItem('ts-id', clientId);
const seatToken = sessionStorage.getItem('ts-seat-token') || randomId() + randomId();
sessionStorage.setItem('ts-seat-token', seatToken);
const clockNow = () => performance.timeOrigin + performance.now();
let topology = -1, lastHardSeek = -Infinity, clockSeeded = false, lastRtcReset = -Infinity;
let lastSocketActivity = 0, handshakeTimer, captureRecovery = false, roomEpoch = 0, rtcRecoveryTimer;
let room = location.hash.slice(1), name = sessionStorage.getItem('ts-name') || '', ws, joined = false, leaving = false, retry = 0, retryTimer, count = 0, readyCount = 0, state = null, currentMedia = -1, offset = 0, samples = [], lastPong = 0, toastTimer, peerId = null, iceServers = [], pc = null, peerChain = Promise.resolve(), tracks = { audio: null, video: null }, remoteStream = null, remoteFlags = { video: false, audio: false }, localFlags = { video: false, audio: false }, hls = null, yt = null, playerReady = false, lastReady = null, loading = 0, seeking = false, blocked = false, layout = 0, mediaError = false, playPending = false, reconnectRTC = null;
const inviteMode = !!room;
let hostMode = true, shareOwner = null, shareStream = null, remoteShare = null, sharingPending = false, shareAckTimer = null, localNet = {}, peerNet = {}, peerNetAt = 0, statPrev = new Map(), statsBusy = false;
const sharedMovie = $('sharedMovie'), callAudio = $('callAudio'), movieAudio = $('movieAudio');
let remoteMovieAudio = null, monitorHost = false, audioContext = null, voicePlayError = false, moviePlayError = false;
const slots = ['audio', 'video', 'shareAudio', 'shareVideo'];
let remoteVoice = null, deviceErrors = { audio: '', video: '' };
let partnerMuted = false, partnerHidden = false, shareRequest = null, shareResult = null, previousLayout = 0;
let audioBlocked = false, shareQuality = 'auto', lastAudioAlert = '';
$('roomCode').value = room;
function setMode(host) { hostMode = host; $('hostMode').setAttribute('aria-pressed', String(host)); $('directMode').setAttribute('aria-pressed', String(!host)); $('hostMode').classList.toggle('active', host); $('directMode').classList.toggle('active', !host); $('sourceAction').textContent = host ? 'Open source tab' : 'Load movie'; $('modeHint').textContent = host ? 'Only the host opens the source. Share content you are allowed to share.' : 'Both viewers must be able to access the same video URL.'; $('sharebar').hidden = !host && !shareOwner; }
$('hostMode').onclick = () => setMode(true);
$('directMode').onclick = () => setMode(false);
$('roomCode').oninput = () => { const has = !!$('roomCode').value.trim(); $('joinButton').firstChild.textContent = has ? 'Join private cinema ' : 'Create private cinema '; $('passwordWrap').hidden = has || !creationProtected; };
let creationProtected = false;
$('name').value = name;
if (inviteMode) {
    $('joinButton').firstChild.textContent = 'Join private cinema ';
    $('lobbyInfo').textContent = 'You have been invited to a private movie night.';
}
fetch('/api/config').then(r => r.json()).then(c => { creationProtected = c.creationProtected; $('passwordWrap').hidden = !!$('roomCode').value.trim() || !creationProtected; }).catch(() => { });
function toast(msg) { if (cinemaActive()) {
    const feedback = $('cinemaFeedback');
    feedback.textContent = msg;
    feedback.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => feedback.hidden = true, 4500);
    return;
} $('toast').textContent = msg; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }
function send(data) { if (ws?.readyState !== WebSocket.OPEN || !joined || ws.bufferedAmount > 262144)
    return false; try {
    ws.send(JSON.stringify(data));
    return true;
}
catch {
    return false;
} }
function action(type, extra = {}) { if (!send({ type, media: state?.media, ...extra }))
    toast('Reconnecting. Try again in a moment.'); }
function connection(text, online = false) { $('connection').lastElementChild.textContent = text; $('connection').classList.toggle('online', online); }
function showLobby() { for (const k of ['audio', 'video']) {
    tracks[k]?.stop();
    tracks[k] = null;
    localFlags[k] = false;
} roomEpoch++; callAudio.muted=false; partnerMuted=false; partnerHidden=false; shareRequest=null; shareResult=null; setLayout(0,false); TwoSeatsCouple.close(); if (cinema.classList.contains('immersive'))
    exitCinema(); $('room').hidden = true; $('lobby').hidden = false; $('invite').disabled = true; connection('Not connected'); }
function showRoom() { $('sourceTools').hidden=false;$('sourceToggle').setAttribute('aria-expanded','true');$('room').classList.remove('source-hidden');TwoSeatsCouple.open(room); $('lobby').hidden = true; $('room').hidden = false; $('invite').disabled = false; $('localName').textContent = name; }
$('joinForm').addEventListener('submit', async (e) => { e.preventDefault(); name = $('name').value.trim(); if (!name)
    return; sessionStorage.setItem('ts-name', name); $('joinButton').disabled = true; try {
    room = $('roomCode').value.trim();
    if (room.includes('#'))
        room = room.split('#').pop();
    if (room && !/^[A-Za-z0-9_-]{32}$/.test(room))
        throw Error('Paste a valid private invitation or room code.');
    if (!room) {
        const r = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('password').value }) });
        if (!r.ok)
            throw Error(await r.text());
        room = (await r.json()).room;
    }
    location.hash = room;
    $('roomCode').value = room;
    roomEpoch++; lastRtcReset=-Infinity;
    leaving = false;
    showRoom();
    connect();
}
catch (e) {
    toast(e.message || 'Could not create a room.');
}
finally {
    $('joinButton').disabled = false;
} });
function connect() { if (leaving || [WebSocket.CONNECTING,WebSocket.OPEN].includes(ws?.readyState))
    return; clearTimeout(retryTimer); connection(retry ? 'Reconnecting…' : 'Connecting…'); const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); ws = socket; lastSocketActivity = clockNow(); clearTimeout(handshakeTimer); handshakeTimer = setTimeout(() => { if (ws === socket && !joined)
    socket.close(); }, 12000); socket.onopen = () => socket.send(JSON.stringify({ type: 'join', room, id: clientId, name, token: seatToken })); socket.onmessage = e => { if (socket !== ws)
    return; lastSocketActivity = clockNow(); let m; try {
    m = JSON.parse(e.data);
}
catch {
    return;
} switch (m.type) {
    case 'joined':
        clearTimeout(handshakeTimer);
        joined = true;
        retry = 0;
        iceServers = m.iceServers;
        offset = 0;
        clockSeeded = false; topology = -1;
        samples = [];
        lastPong = 0;
        localNet = {};
        peerNet = {};
        peerNetAt = 0;
        lastReady = null;
        destroyPeer();
        peerId = null;
        connection('Connected', true);
        send({ type: 'ping', sent: clockNow() });
        break;
    case 'pong': {
        const end = clockNow(), rtt = end - m.sent;
        if (rtt >= 0 && rtt < 3000) {
            samples.push({ rtt, offset: m.server - (m.sent + end) / 2 });
            if (samples.length > 10)
                samples.shift();
            offset = [...samples].sort((a, b) => a.rtt - b.rtt)[0].offset;
            clockSeeded = true; lastPong = end;
            localNet.rtt = rtt;
        }
        break;
    }
    case 'state':
        receiveState(m);
        break;
    case 'network':
        if (m.from !== clientId && m.from === peerId) {
            peerNet = m.metrics;
            peerNetAt = clockNow();
            renderNetwork(); updateCameras(); renderBandwidthNotice();
        }
        break;
    case 'signal':
        handleSignal(m);
        break;
    case 'share_control_result':
        if(m.media===state?.media){shareResult={text:`Host ${m.result==='applied'?'confirmed':'declined'}: ${shareCommandLabels[m.command] || 'playback change'}.`,until:Date.now()+6000};shareRequest=null;renderShareControls();}
        break;
    case 'share_control_notice':
        toast(m.message);break;
    case 'heart':
    case 'reaction':
    case 'chat':
    case 'mood':
    case 'couple_snapshot':
    case 'couple_error':
        TwoSeatsCouple.receive(m);
        break;
    case 'notice':
        if (shareStream && shareOwner !== clientId) {
            stopSharing(false);
            renderSharing();
        }
        toast(m.message);
        break;
    case 'error':
        toast(m.message);
        leaving = true;
        captureRecovery = false;
        stopSharing(false);
        socket.close();
        showLobby();
        if (m.code === 'missing') {
            room = '';
            $('roomCode').value = '';
            history.replaceState(null, '', location.pathname);
            $('joinButton').firstChild.textContent = 'Create private cinema ';
            fetch('/api/config').then(r => r.json()).then(c => { creationProtected = c.creationProtected; $('passwordWrap').hidden = !c.creationProtected; }).catch(() => { });
        }
        break;
} }; socket.onclose = event => { socket.closeCode = event.code; socket.closeReason = event.reason === 'Replaced' ? 'replaced' : event.reason; if (socket !== ws)
    return; clearTimeout(handshakeTimer); clearTimeout(shareAckTimer); joined = false; shareRequest=null; shareResult=null; TwoSeatsCouple.presence(0, false); lastReady = null; pauseLocal(); destroyPeer(); peerId = null; count = 0; captureRecovery = !leaving && socket.closeReason !== 'replaced' && shareStream?.getVideoTracks().some(t => t.readyState === 'live'); shareOwner = null; if (!captureRecovery)
    stopSharing(false);
else
    sharingPending = true; renderSharing(); renderState(); if (!leaving && socket.closeCode !== 4000) {
    connection('Reconnecting…');
    retryTimer = setTimeout(connect, Math.min(12000, 500 * 2 ** Math.min(retry++, 5)) + Math.random() * 250);
}
else if (!leaving) {
    leaving = true;
    captureRecovery = false;
    stopSharing(false);
    showLobby();
    toast('This seat was opened in another tab.');
} }; socket.onerror = () => socket.close(); }
setInterval(() => { if (joined) {
    if (clockNow() - lastSocketActivity > (document.hidden?90000:30000)) {
        ws?.close();
        return;
    }
    send({ type: 'ping', sent: clockNow() });
} }, 2500);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&joined){send({type:'ping',sent:clockNow()});applyState(true)}});
window.addEventListener('online', () => { if (!leaving && !joined && !$('room').hidden && (!ws || ws.readyState === WebSocket.CLOSED))
    connect(); });
window.addEventListener('pageshow', e => { if (e.persisted && !leaving && !$('room').hidden) {
    if (ws?.readyState === WebSocket.CLOSED)
        connect();
} });
function receiveState(m) { const prev = state, previousOwner = shareOwner;
const topologyChanged = topology !== m.topology;
if (topologyChanged) topology = m.topology;
if (!clockSeeded && Number.isFinite(m.serverNow)) { offset = m.serverNow - clockNow(); clockSeeded = true; }
state = m.state; shareOwner = m.share || null; shareRequest=m.shareRequest||null; if(previousOwner!==shareOwner||prev?.media!==state.media)shareResult=null; if (captureRecovery) {
    captureRecovery = false;
    if (!shareOwner && shareStream?.getVideoTracks().some(t => t.readyState === 'live')) {
        sharingPending = true;
        send({ type: 'share_start' });
        clearTimeout(shareAckTimer);
        shareAckTimer = setTimeout(() => { if (shareOwner !== clientId) {
            stopSharing(false);
            toast('Could not resume sharing. Share again.');
        } }, 5000);
    }
    else if (shareOwner !== clientId)
        stopSharing(false);
} if (shareStream && shareOwner !== clientId && (!sharingPending || shareOwner))
    stopSharing(false); if (shareStream && shareOwner === clientId && previousOwner !== clientId) {
    clearTimeout(shareAckTimer);
    sharingPending = false;
    attachShare();
} count = m.count; readyCount = m.ready; const peer = m.members.find(p => p.id !== clientId); TwoSeatsCouple.presence(count, joined, peer); $('remoteName').textContent = peer?.name || 'Your person'; $('roomText').textContent = count === 2 ? `You and ${peer?.name || 'your person'} are here. Make yourself comfortable.` : 'One seat is yours. Invite your person to the other.'; connection(count === 2 ? 'Both connected' : 'Waiting for partner', true); if (topologyChanged || peerId !== (peer?.id || null)) {
    destroyPeer();
    peerId = peer?.id || null;
    if (peerId)
        setupPeer();
    else
        updateCameras();
    peerNet = {};
    peerNetAt = 0;
    renderNetwork();
} if (state.media !== currentMedia) {
    currentMedia = state.media;
    loadMedia(state);
}
else {
    if (playerReady && lastReady === null)
        reportReady(!blocked && !mediaError);
    applyState(!!prev && prev.media===state.media && prev.seekSerial!==state.seekSerial);
} if (previousOwner !== shareOwner) { moviePlayError=false; syncOutgoing(); } renderSharing(); renderState(); }
function classify(value) { const u = new URL(value); if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))
    throw Error('Use an HTTPS video URL.'); let id = ''; if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(u.hostname)) {
    id = u.searchParams.get('v') || u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] || '';
}
else if (u.hostname === 'youtu.be')
    id = u.pathname.split('/')[1]; if (id) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(id))
        throw Error('Invalid YouTube video link.');
    return { url: `https://www.youtube.com/watch?v=${id}`, kind: 'youtube' };
} if (/\.m3u8$/i.test(u.pathname))
    return { url: u.href, kind: 'hls' }; if (/\.(mp4|webm|ogv|ogg|m4v|mov)$/i.test(u.pathname))
    return { url: u.href, kind: 'video' }; throw Error('Paste a direct MP4, WebM, HLS (.m3u8) or YouTube video link, not a web page.'); }
$('sourceForm').addEventListener('submit', e => { e.preventDefault(); try {
    const value = $('sourceInput').value.trim();
    if (hostMode) {
        const u = new URL(value);
        if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password)
            throw Error('Enter a valid web URL.');
        const a = document.createElement('a');
        a.href = u.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
        toast('Source opened. Return here and choose Share source tab + audio.');
    }
    else {
        action('load', classify(value));
    }
}
catch (e) {
    toast(e.message);
} });
function reportReady(ok) { if (!state?.url || !joined || lastReady === ok)
    return; if (send({ type: 'ready', media: state.media, ready: ok }))
    lastReady = ok; }
function setReady(ok) { playerReady = ok; reportReady(ok && !blocked && !mediaError); renderState(); }
function mediaFail(msg) { $('retryMedia').hidden = false; mediaError = true; setReady(false); $('buffer').hidden = true; toast(msg); renderState(); }
let ytPromise, hlsPromise, directBad=0,directGood=0,directCap=-1;
function updateDirectQuality(m){
    if(!hls||!hls.levels?.length)return;
    const voice=remoteFlags.audio||localFlags.audio;
    const bad=voice&&((m.loss||0)>3||(m.jitter||0)>60);
    if(bad){directGood=0;if(++directBad>=2){const current=directCap>=0?directCap:Math.max(0,hls.currentLevel);directCap=Math.max(0,current-1);directBad=0;}}
    else{directBad=0;if(++directGood>=5){directCap=-1;directGood=0;}}
    if(hls.autoLevelCapping!==directCap)hls.autoLevelCapping=directCap;
}
function script(src, check) { return new Promise((resolve, reject) => { if (check())
    return resolve(); const el = document.createElement('script'); el.src = src; el.async = true; el.onload = resolve; el.onerror = () => reject(Error('Player library could not load.')); document.head.append(el); setTimeout(() => reject(Error('Player library timed out.')), 12000); }); }
function youtubeAPI() { if (window.YT?.Player)
    return Promise.resolve(); if (!ytPromise)
    ytPromise = new Promise((resolve, reject) => { window.onYouTubeIframeAPIReady = resolve; script('https://www.youtube.com/iframe_api', () => window.YT?.Player).catch(reject); setTimeout(() => reject(Error('YouTube player timed out.')), 15000); }).catch(e => { ytPromise = null; throw e; }); return ytPromise; }
function hlsAPI() { if (!hlsPromise)
    hlsPromise = script('https://cdn.jsdelivr.net/npm/hls.js@1.6.15/dist/hls.min.js', () => window.Hls).catch(e => { hlsPromise = null; throw e; }); return hlsPromise; }
async function loadMedia(s) { $('retryMedia').hidden = true; const generation = ++loading; lastHardSeek = -Infinity; playerReady = false; lastReady = null; blocked = false; mediaError = false; playPending = false; seeking = false; video.pause(); if (hls) {
    hls.destroy();
    hls = null;
} if (yt) {
    try {
        yt.destroy();
    }
    catch { }
    yt = null;
} video.removeAttribute('src'); video.load(); video.hidden = s.kind === 'youtube'; let host = $('youtube'); if (!host) {
    host = document.createElement('div');
    host.id = 'youtube';
    $('movie').append(host);
} host.hidden = s.kind !== 'youtube'; $('empty').hidden = !!s.url; if (s.url || !hostMode)
    $('sourceInput').value = s.url; $('unlock').hidden = true; renderState(); if (!s.url)
    return; try {
    if (s.kind === 'youtube') {
        await youtubeAPI();
        if (generation !== loading)
            return;
        const target = document.createElement('div');
        target.id = 'ytplayer';
        host.replaceChildren(target);
        yt = new YT.Player(target, { videoId: new URL(s.url).searchParams.get('v'), playerVars: { playsinline: 1, controls: 0, rel: 0, origin: location.origin, autoplay: 0 }, events: { onReady: () => { if (generation !== loading)
                    return; yt.setVolume(+$('movieVolume').value * 100); if(layout===3)yt.mute(); setReady(true); applyState(true); }, onStateChange: e => { if (generation !== loading)
                    return; if (e.data === YT.PlayerState.BUFFERING && state?.want)
                    setReady(false); if ([YT.PlayerState.PLAYING, YT.PlayerState.PAUSED, YT.PlayerState.CUED].includes(e.data)) {
                    setReady(true);
                    if (e.data === YT.PlayerState.PLAYING && !state?.playing)
                        pauseLocal();
                } if (e.data === YT.PlayerState.ENDED)
                    action('ended', { position: mediaTime() }); }, onError: () => { if (generation === loading)
                    mediaFail('YouTube refused this embed or the video is unavailable in your region.'); }, onAutoplayBlocked: () => { if (generation === loading)
                    blockPlayback(); } } });
    }
    else if (s.kind === 'hls' && !video.canPlayType('application/vnd.apple.mpegurl')) {
        await hlsAPI();
        if (generation !== loading)
            return;
        if (!window.Hls?.isSupported())
            throw Error('HLS is not supported on this device.');
        directBad=directGood=0;directCap=-1;hls = new Hls({enableWorker:true,lowLatencyMode:false,maxBufferLength:30,maxMaxBufferLength:60,abrEwmaDefaultEstimate:500000,abrBandWidthFactor:.68,abrBandWidthUpFactor:.60});
        let attempts = 0;
        hls.on(Hls.Events.ERROR, (_, data) => { if (generation !== loading || !data.fatal)
            return; if (attempts++ < 2) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                hls.startLoad();
                return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
                return;
            }
        } mediaFail('The HLS stream could not load. Check the link, CORS and availability.'); });
        hls.loadSource(s.url);
        hls.attachMedia(video);
    }
    else {
        video.src = s.url;
        video.load();
    }
}
catch (e) {
    if (generation === loading)
        mediaFail(e.message || 'Video could not load.');
} }
function isYT() { return state?.kind === 'youtube'; }
function mediaTime() { try {
    return isYT() ? yt?.getCurrentTime?.() || 0 : video.currentTime || 0;
}
catch {
    return 0;
} }
function mediaDuration() { try {
    return isYT() ? yt?.getDuration?.() || 0 : video.duration;
}
catch {
    return NaN;
} }
function target() { if (!state)
    return 0; let p = state.position + (state.playing ? Math.max(0, clockNow() + offset - state.at) / 1000 : 0), d = mediaDuration(); return Math.max(0, Number.isFinite(d) && d > 0 ? Math.min(p, d) : p); }
function pauseLocal() { try {
    if (isYT()) {
        if (yt?.getPlayerState?.() === 1 || yt?.getPlayerState?.() === 3)
            yt.pauseVideo();
    }
    else {
        video.pause();
        video.playbackRate = 1;
    }
}
catch { } }
function blockPlayback() { blocked = true; reportReady(false); $('unlock').hidden = false; renderState(); }
function playLocal() { if (blocked || playPending)
    return; if (isYT()) {
    try {
        if (yt?.getPlayerState?.() !== 1 && yt?.getPlayerState?.() !== 3)
            yt?.playVideo();
    }
    catch { }
}
else if (video.paused) {
    playPending = true;
    const gen = loading;
    video.play().then(() => { if (gen === loading && !state?.playing)
        video.pause(); }).catch(e => { if (gen === loading && e.name === 'NotAllowedError')
        blockPlayback();
    else if (gen === loading && e.name !== 'AbortError')
        mediaFail('The browser could not play this file.'); }).finally(() => { if (gen === loading)
        playPending = false; });
} }
function setTime(t) { lastHardSeek = performance.now(); try {
    if (isYT())
        yt?.seekTo?.(t, true);
    else if (video.readyState >= 1 && Number.isFinite(t))
        video.currentTime = t;
}
catch { } }
function applyState(force = false) { if (!joined || !state?.url || mediaError)
    return; if (!state.playing)
    pauseLocal();
    // Explicit seeks must be able to escape a stalled position. Ordinary buffering/state
    // updates are not user seeks and must not bypass drift correction throttling.
    if(force&&!seeking&&!blocked&&!isYT()&&video.readyState>=1){const desired=target();if(Math.abs(desired-mediaTime())>.15){setTime(desired);if(video.readyState<3||video.seeking)setReady(false);return;}}
    if (!playerReady || blocked || seeking)
    return; const t = target(), delta = t - mediaTime(); if (!state.playing) {
    if (Math.abs(delta) > .15 && !video.seeking && (force || performance.now()-lastHardSeek>1200))
        setTime(t);
    return;
} if (isYT()) {
    if (Math.abs(delta) > (force ? .45 : 1.2) && (force || performance.now()-lastHardSeek>1500))
        setTime(t);
}
else if (Math.abs(delta) > (force ? .45 : 1.25) && !video.seeking && (force || performance.now()-lastHardSeek>1200)) {
    setTime(t);
    video.playbackRate = 1;
}
else if (Math.abs(delta) > .15) {
    video.playbackRate = Math.min(1.06, Math.max(.94, 1 + delta * .08));
}
else
    video.playbackRate = 1; playLocal(); }
for (const evt of ['canplay', 'canplaythrough', 'playing'])
    video.addEventListener(evt, () => { if (!isYT() && state?.url && video.currentSrc && !video.seeking) {
        setReady(true);
        applyState();
    } });
video.addEventListener('waiting', () => { if (!isYT() && state?.url && state.want)
    setReady(false); });
video.addEventListener('seeked', () => { if (!isYT() && video.readyState >= 3) {
    setReady(true);
    applyState();
} });
video.addEventListener('error', () => { if (!isYT() && state?.url && video.error && video.currentSrc)
    mediaFail('This video is unavailable or uses an unsupported format. Try another direct link.'); });
video.addEventListener('ended', () => { if (!isYT() && state?.url)
    action('ended', { position: mediaTime() }); });
$('unlock').onclick = async () => { try {
    blocked = false;
    if (isYT())
        yt?.playVideo();
    else {
        await video.play();
        if (!state?.playing)
            video.pause();
    }
    $('unlock').hidden = true;
    reportReady(true);
    applyState();
}
catch {
    blockPlayback();
    toast('Tap again to enable playback.');
} };
$('play').onclick = () => { if (!state?.url)
    return; if (state.want) {
    action('pause');
    return;
} if (!isYT() && video.paused && playerReady) {
    video.play().then(() => { if (!state?.playing)
        video.pause(); }).catch(e => { if (e.name === 'NotAllowedError')
        blockPlayback(); });
}
else if (isYT() && playerReady) {
    try {
        yt.playVideo();
    }
    catch { }
} action('play'); };
$('resync').onclick = () => { if (!state?.url)
    return; setTime(target()); applyState(true); toast('Playback resynchronized.'); };
$('seek').addEventListener('pointerdown', () => seeking = true);
$('seek').addEventListener('input', () => { seeking = true; $('elapsed').textContent = formatTime(+$('seek').value); });
$('seek').addEventListener('change', () => { const p = +$('seek').value; seeking = false; action('seek', { position: p }); });
$('seek').addEventListener('pointercancel', () => seeking = false);
$('seek').addEventListener('blur', () => seeking = false);
function formatTime(t) { if (!Number.isFinite(t))
    return '--:--'; t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? `${h}:` : '') + `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; }
function renderState() { renderShareControls(); $('directSkip').hidden=!!shareOwner||!state?.url||layout===3; const canSkip=joined&&!!state?.url&&!shareOwner&&Number.isFinite(mediaDuration())&&mediaDuration()>0; $('back10').disabled=$('forward10').disabled=!canSkip; if (shareOwner) {
    const sync = $('syncStatus');
    sync.textContent = shareOwner === clientId ? 'Live · host controls source' : pc?.connectionState === 'connected' && remoteShare?.getVideoTracks().some(t => !t.muted) ? 'Live host stream' : 'Connecting stream…';
    sync.classList.toggle('good', pc?.connectionState === 'connected' && (shareOwner === clientId || remoteShare?.getVideoTracks().some(t => !t.muted)));
    $('play').disabled = true;
    $('seek').disabled = true;
    $('resync').disabled = true;
    $('fullscreenPlay').hidden = true;
    $('elapsed').textContent = 'LIVE';
    $('duration').textContent = 'LIVE';
    const receiving = shareOwner !== clientId && !remoteShare?.getVideoTracks().some(t=>!t.muted && t.readyState==='live');
    $('buffer').hidden = !receiving;
    $('bufferText').textContent = 'Connecting to your partner’s stream…';
    return;
} $('resync').disabled = !state?.url || !joined; const loaded = !!state?.url; const sync = $('syncStatus'); let label = 'No movie loaded', good = false; if (loaded) {
    if (!joined)
        label = 'Reconnecting…';
    else if (mediaError)
        label = 'Media unavailable';
    else if (blocked)
        label = 'Enable playback';
    else if (count < 2)
        label = 'Waiting for partner';
    else if (readyCount < 2)
        label = 'Waiting for buffers';
    else if (state.playing) {
        const drift = Math.abs(target() - mediaTime());
        good = drift < .5;
        label = good ? 'In sync' : `Syncing · ${drift.toFixed(1)}s`;
    }
    else {
        label = 'Ready together';
        good = true;
    }
} if (sync.textContent !== label || !sync.firstElementChild) { sync.replaceChildren(document.createElement('i'),document.createTextNode(label)); } sync.classList.toggle('good', good); $('play').disabled = !loaded || !joined || mediaError; $('play').querySelector('use').setAttribute('href', state?.want ? '#i-pause' : '#i-play'); $('buffer').hidden = !loaded || mediaError || blocked || !state?.want || (state.playing && playerReady); $('bufferText').textContent = count < 2 ? 'Waiting for your person…' : 'Waiting for both players…'; const dur = mediaDuration(); $('seek').disabled = !joined || !loaded || !Number.isFinite(dur) || dur <= 0; if (!seeking) {
    $('seek').max = Number.isFinite(dur) && dur > 0 ? dur : 100;
    $('seek').value = mediaTime();
    $('elapsed').textContent = formatTime(mediaTime());
} $('duration').textContent = formatTime(dur);
    $('fullscreenPlay').hidden = !loaded;
    $('fullscreenPlay').disabled = $('play').disabled;
    $('fullscreenPlay').querySelector('use').setAttribute('href', state?.want ? '#i-pause' : '#i-play');
}
// Correction loop stays fast; DOM work runs only while the room is visible.
setInterval(() => { if (!joined || !state?.url) return; reportReady(playerReady && !blocked && !mediaError); applyState(); }, 350);
setInterval(() => { if (!$('room').hidden && !document.hidden) renderState(); }, 500);
video.volume = +$('movieVolume').value;
$('movieVolume').oninput = () => { video.volume = +$('movieVolume').value; sharedMovie.volume = video.volume; movieAudio.volume = video.volume; try {
    yt?.setVolume?.(video.volume * 100);
}
catch { } };
callAudio.volume = +$('callVolume').value;
$('callVolume').oninput = () => { callAudio.volume = +$('callVolume').value; unlockCallAudio(true); };
// WebRTC: deterministic initiator; four media transceivers, independent permissions.
function signal(data, owner=pc) { if (peerId && owner===pc)
    return send({ type: 'signal', to: peerId, topology, signal: data }); return false; }
// Independent audio outputs. Never route the local microphone to the speakers.
function liveAudio(stream) { return stream?.getAudioTracks().find(t => t.readyState === 'live') || null; }
function updateAudioStatus() {
    const voice = liveAudio(remoteVoice), mine = shareOwner === clientId, movie = liveAudio(mine ? shareStream : remoteMovieAudio), output = mine ? movieAudio : sharedMovie;
    const voiceLabel = !remoteFlags.audio ? 'Partner mic off' : !voice || voice.muted ? 'Partner mic connecting' : voicePlayError || callAudio.paused ? 'Partner audio blocked / paused' : (callAudio.muted || callAudio.volume === 0) ? 'Partner muted on this device' : 'Partner audio playing';
    $('audioVoiceStatus').textContent = voiceLabel + (Number.isFinite(localNet.voiceRate) ? ` · ${Math.round(localNet.voiceRate)} kb/s received` : '');
    $('audioMovieStatus').textContent = !shareOwner ? 'No shared movie' : mine && !monitorHost ? 'Playing audio in source tab · enable local monitor if silent' : !movie ? 'No captured movie audio' : movie.muted ? 'Movie audio track waiting' : moviePlayError || output.paused ? 'Movie audio blocked / paused' : output.volume === 0 ? 'Movie volume muted' : 'Movie audio playing';
    $('callUnlock').hidden = !voice || (!audioBlocked && !callAudio.paused);
    const alert = [voice && audioBlocked ? 'voice' : '', moviePlayError ? 'movie' : '', deviceErrors.audio, deviceErrors.video].filter(Boolean).join('|');
    if (alert && alert !== lastAudioAlert)
        $('settings').open = true;
    lastAudioAlert = alert;
    $('shareUnlock').hidden = !shareOwner || !movie || (mine && !monitorHost) || (!moviePlayError && !output.paused);
    $('cinemaAudio').hidden = !(audioBlocked || (layout!==3 && (moviePlayError || blocked)));
}
const pendingMediaPlays=new WeakMap();
function playOutput(el,userGesture=false){const src=el.srcObject,existing=pendingMediaPlays.get(el);if(!userGesture&&existing?.src===src)return existing.promise;const task={src};try{task.promise=el.play();}catch(error){task.promise=Promise.reject(error);}pendingMediaPlays.set(el,task);task.promise.then(()=>{if(pendingMediaPlays.get(el)===task)pendingMediaPlays.delete(el);},()=>{if(pendingMediaPlays.get(el)===task)pendingMediaPlays.delete(el);});return task.promise;}
function unlockCallAudio(userGesture=false) { if (audioBlocked && !userGesture) return Promise.resolve(); if (!liveAudio(remoteVoice))
    return Promise.resolve(); const voiceGeneration = callAudio.srcObject; callAudio.muted = partnerMuted; callAudio.volume = +$('callVolume').value; if(!callAudio.paused && !audioBlocked) return Promise.resolve(); if(!userGesture&&pendingMediaPlays.get(callAudio)?.src===voiceGeneration)return Promise.resolve(); return playOutput(callAudio,userGesture).then(() => { if (callAudio.srcObject !== voiceGeneration) return; audioBlocked = false; voicePlayError = false; updateAudioStatus(); }).catch(() => { if (callAudio.srcObject !== voiceGeneration) return; audioBlocked = true; voicePlayError = true; updateAudioStatus(); }); }
// Guest video and captured movie audio share one playback element. Voice stays separate.
function setMovieOutput(userGesture=false) {
    const mine = shareOwner === clientId, active = !!shareOwner;
    const t = active && mine && monitorHost ? liveAudio(shareStream) : null;
    if (!t) {
        movieAudio.pause();
        movieAudio.srcObject = null;
    }
    else if (movieAudio.srcObject?.getAudioTracks()[0] !== t) {
        movieAudio.srcObject = new MediaStream([t]);
    }
    const output = mine ? movieAudio : sharedMovie;
    if (!active || (mine && !t) || (!mine && !sharedMovie.srcObject?.getTracks().length)) {
        moviePlayError = false;
        updateAudioStatus();
        return Promise.resolve();
    }
    if (moviePlayError && !userGesture) { updateAudioStatus(); return Promise.resolve(); }
    output.muted = layout===3;
    output.volume = +$('movieVolume').value;
    if (!output.paused && !moviePlayError) {updateAudioStatus();return Promise.resolve();}
    const generation = output.srcObject;
    if(!userGesture&&pendingMediaPlays.get(output)?.src===generation)return Promise.resolve(); return playOutput(output,userGesture).then(() => { if (output.srcObject === generation) {
        moviePlayError = false;
        updateAudioStatus();
    } }).catch(() => { if (output.srcObject === generation) {
        moviePlayError = true;
        // Keep the picture visible if autoplay with sound is blocked. A user tap can restore sound.
        if (!mine && sharedMovie.srcObject?.getVideoTracks().length) { sharedMovie.muted = true; sharedMovie.play().catch(() => {}); }
        updateAudioStatus();
    } });
}
$('callUnlock').onclick = () => unlockCallAudio(true);
$('enableAllAudio').onclick = () => { unlockCallAudio(true); setMovieOutput(true); toast('Audio playback requested. Check the audio status below.'); };
$('hostMonitor').onchange = () => { monitorHost = $('hostMonitor').checked; setMovieOutput(true); if (monitorHost)
    toast('Local movie monitor on. If you hear double audio, turn it off. Use headphones.'); };
$('audioTest').onclick = async () => { try {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C)
        throw Error('Audio test not supported');
    audioContext ??= new C();
    await audioContext.resume();
    const o = audioContext.createOscillator(), g = audioContext.createGain();
    o.frequency.value = 440;
    g.gain.value = .055;
    o.connect(g);
    g.connect(audioContext.destination);
    o.start();
    o.stop(audioContext.currentTime + .45);
    o.onended = () => { o.disconnect(); g.disconnect(); };
    toast('Local test tone played. If inaudible, check browser/OS output and site mute.');
}
catch (e) {
    toast('Could not play test tone: ' + e.message);
} };
for (const el of [callAudio, movieAudio, sharedMovie])
    for (const evt of ['playing', 'pause', 'volumechange', 'error'])
        el.addEventListener(evt, updateAudioStatus);
function destroyPeer() { clearTimeout(reconnectRTC); peerChain=Promise.resolve(); if (pc) {
    pc.onconnectionstatechange = null; pc.oniceconnectionstatechange=null;
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.close();
    pc = null;
} clearTimeout(rtcRecoveryTimer); moviePlayError=false; remoteStream = null; remoteVoice = null; remoteShare = null; remoteMovieAudio = null; callAudio.srcObject = null; voicePlayError = false; if (shareOwner !== clientId) {
    movieAudio.pause();
    movieAudio.srcObject = null;
} audioBlocked = false; $('callUnlock').hidden = true; if (shareOwner !== clientId)
    sharedMovie.srcObject = null; statPrev.clear(); renderLatency({}); remoteFlags = { video: false, audio: false }; $('remoteVideo').srcObject = null; updateCameras(); }
function setupPeer() { if (!peerId || !window.RTCPeerConnection)
    return; const p = new RTCPeerConnection({ iceServers, bundlePolicy: "max-bundle" }); pc = p; p.linkPolicy=createLinkPolicy(); p.shareSyncStream = new MediaStream(); p.recoveryCount = 0; p.offerBusy=false; p.createdAt=performance.now(); p.syncDirty=false; p.syncRunning=false; const initiating = clientId < peerId; remoteStream = new MediaStream(); remoteVoice = new MediaStream(); remoteShare = new MediaStream(); remoteMovieAudio = new MediaStream(); $('remoteVideo').srcObject = remoteStream; callAudio.srcObject = remoteVoice; p.pendingCandidates = []; p.senders = {}; p.mediaChain = Promise.resolve(); p.ontrack = e => { if (pc !== p)
    return; const index = p.getTransceivers().indexOf(e.transceiver), k = slots[index]; if (!k)
    return; const stream = k === 'shareAudio' ? remoteMovieAudio : k === 'shareVideo' ? remoteShare : k === 'audio' ? remoteVoice : remoteStream; for (const old of stream.getTracks())
    if (old.kind === e.track.kind && old.id !== e.track.id)
        stream.removeTrack(old); if (!stream.getTracks().some(t => t.id === e.track.id))
    stream.addTrack(e.track); const refresh = () => { if (pc !== p)
    return; if (k.startsWith('share'))
    renderSharing();
else {
    if (k === 'audio') {
        unlockCallAudio();
        updateAudioStatus();
    }
    if (k === 'video')
        $('remoteVideo').play().catch(() => { });
    updateCameras();
} }; e.track.onunmute = refresh; e.track.onmute = refresh; e.track.onended = refresh; refresh(); }; p.onicecandidate = e => { if (pc === p && e.candidate)
    signal({ candidate: e.candidate.toJSON() },p); }; p.onconnectionstatechange = () => { if (pc !== p)
    return; updateCameras(); renderSharing(); if (p.connectionState === 'connected') {
    p.recoveryCount = 0; lastRtcReset=-Infinity;
    clearTimeout(rtcRecoveryTimer);
    clearTimeout(reconnectRTC);
    syncOutgoing(p);
    signal({ flags: localFlags });
    unlockCallAudio();
    setMovieOutput();
} if (['failed', 'disconnected'].includes(p.connectionState)) {
    clearTimeout(reconnectRTC);
    reconnectRTC = setTimeout(() => { if (pc !== p || p.connectionState === 'connected')
        return; if (initiating) recoverPeer(p); else signal({restart:true},p); }, p.connectionState === 'failed' ? 300 : 1800);
} }; p.oniceconnectionstatechange=()=>{if(pc===p && p.iceConnectionState==='failed') {clearTimeout(reconnectRTC); reconnectRTC=setTimeout(()=>initiating?recoverPeer(p):signal({restart:true},p),300);}}; if (initiating) {
    for (const k of slots) {
        const kind = k.toLowerCase().endsWith('audio') ? 'audio' : 'video';
        const tr = p.addTransceiver(outTrack(k) || kind, { direction: 'sendrecv', ...(k.startsWith('share') ? { streams: [p.shareSyncStream] } : {}) });
        p.senders[k] = tr.sender;
    }
    makeOffer(p);
} signal({ flags: localFlags }); updateCameras();
if(initiating) rtcRecoveryTimer=setTimeout(()=>recoverPeer(p),12000);
}
async function makeOffer(p, restart = false) {
    if (pc !== p || p.signalingState !== 'stable' || p.offerBusy)
        return;
    p.offerBusy = true;
    try {
        await p.setLocalDescription(await p.createOffer(restart ? { iceRestart: true } : undefined));
        if (pc === p)
            signal({ description: p.localDescription },p);
    }
    catch (e) {
        console.warn('Offer failed', e);
        if (pc === p)
            toast('Negotiation failed. Use Reconnect call to retry.');
    }
    finally {
        p.offerBusy = false;
    }
}
function recoverPeer(p) {
    if (p !== pc || !peerId || !joined || p.connectionState === 'connected')
        return;
    if (clientId >= peerId)
        return;
    if (p.signalingState === 'stable' && p.recoveryCount < 3) {
        p.recoveryCount++;
        makeOffer(p, true);
        clearTimeout(rtcRecoveryTimer);
        rtcRecoveryTimer = setTimeout(() => recoverPeer(p), 8000);
    }
    else {
        if(performance.now()-lastRtcReset>60000 && send({type:'rtc_reset',topology})) {lastRtcReset=performance.now();return;}
        toast('Call could not recover automatically. Try Reconnect call or check the TURN relay.');
        $('reconnectCall').hidden = false;
    }
}
function syncOutgoing(p = pc) { if (!p)
    return Promise.resolve(); p.syncDirty=true; if (p.syncRunning) return p.mediaChain; p.syncRunning=true; p.mediaChain = (async () => { while(p.syncDirty && pc===p) { p.syncDirty=false; for (const k of slots) {
    if(pc!==p) return;
    const sender = p.senders[k];
    if (!sender)
        continue;
    const wanted = outTrack(k);
    if (sender.track !== wanted) {
        try {
            await sender.replaceTrack(wanted);
        }
        catch (e) {
            console.warn('Attach ' + k, e);
            if (k === 'audio' || k === 'video') {
                deviceErrors[k] = 'Could not send ' + (k === 'audio' ? 'microphone' : 'camera') + '. Reconnect the call or retry.';
                toast(deviceErrors[k]);
            }
            else
                toast('Could not attach shared media. Stop and share again.');
            continue;
        }
    }
    if (wanted && (k === 'audio' || k === 'video'))
        deviceErrors[k] = '';
} if(pc!==p) return; await configureMedia(p); if(pc===p) updateCameras(); } })().catch(e=>console.warn("Media update",e)).finally(()=>{p.syncRunning=false; if(p.syncDirty && pc===p) syncOutgoing(p);}); return p.mediaChain; }
function handleSignal(m) { const owner=pc; if (m.topology!==topology || m.from!==peerId || !owner) return; peerChain = peerChain.catch(() => { }).then(async () => { if (pc!==owner || m.topology!==topology) return; const p = owner; if (!p)
    return; const s = m.signal; if (s.restart === true) {
    if (clientId < peerId) {
        if(!p.offerBusy && p.signalingState==='stable') {p.recoveryCount++;makeOffer(p,true);clearTimeout(rtcRecoveryTimer);rtcRecoveryTimer=setTimeout(()=>recoverPeer(p),8000);}
    }
    return;
} if (s.flags) {
    remoteFlags = { video: !!s.flags.video, audio: !!s.flags.audio };
    updateCameras();
    return;
} if (s.description) {
    await p.setRemoteDescription(s.description);
    p.tuning=new WeakMap();
    if (pc !== p)
        return;
    if (s.description.type === 'offer') {
        for (const [i, tr] of p.getTransceivers().entries()) {
            const k = slots[i];
            if (!k)
                continue;
            p.senders[k] = tr.sender;
            tr.direction = 'sendrecv';
            if (k.startsWith('share'))
                tr.sender.setStreams?.(p.shareSyncStream);
        }
        if (pc!==p) return;
        await p.setLocalDescription(await p.createAnswer());
        if (pc!==p) return;
        signal({ description: p.localDescription },p);
        signal({ flags: localFlags },p);
    }
    if (pc!==p) return;
    for (const c of p.pendingCandidates.splice(0))
        await p.addIceCandidate(c).catch(e => console.warn('ICE candidate', e));
    if (pc===p) syncOutgoing(p);
}
else if (s.candidate) {
    if (p.remoteDescription)
        await p.addIceCandidate(s.candidate).catch(e => console.warn('ICE candidate', e));
    else if (p.pendingCandidates.length<128)
        p.pendingCandidates.push(s.candidate);
} }).catch(e => { if(pc!==owner)return;console.warn('Call signaling:',e);toast('Call negotiation failed. Reconnect call if it does not recover.'); }); }
let toggling = { video: false, audio: false };
function deviceMessage(e, k) { const label = k === 'video' ? 'Camera' : 'Microphone'; switch (e.name) {
    case 'NotAllowedError':
    case 'SecurityError': return label + ' permission denied. Click the site controls beside the address bar, allow it, then retry.';
    case 'NotFoundError': return 'No ' + label.toLowerCase() + ' found. Connect or enable a device, then retry.';
    case 'NotReadableError':
    case 'AbortError': return label + ' unavailable. Close other apps using it and retry.';
    case 'OverconstrainedError': return label + ' does not support the requested settings. Retry.';
    default: return e.message || label + ' unavailable.';
} }
async function toggleTrack(k) { if (toggling[k])
    return; toggling[k] = true; const epoch = roomEpoch; const button = $(k === 'video' ? 'camera' : 'mic'); button.disabled = true; deviceErrors[k] = ''; unlockCallAudio(); try {
    if (!navigator.mediaDevices?.getUserMedia)
        throw Error('Camera and microphone need HTTPS or localhost.');
    if (tracks[k]?.readyState === 'live') {
        const t = tracks[k];
        tracks[k] = null;
        localFlags[k] = false;
        t.stop();
    }
    else {
        const constraints = k === 'video' ? { video: { width: { ideal: 480, max: 640 }, height: { ideal: 270, max: 360 }, frameRate: { ideal: 15, max: 20 } }, audio: false } : { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false };
        let s;
        try {
            s = await navigator.mediaDevices.getUserMedia(constraints);
        }
        catch (e) {
            if (e.name !== 'OverconstrainedError')
                throw e;
            s = await navigator.mediaDevices.getUserMedia(k === 'video' ? { video: true, audio: false } : { audio: true, video: false });
        }
        if (leaving || !joined || epoch !== roomEpoch) {
            s.getTracks().forEach(t => t.stop());
            return;
        }
        const t = s.getTracks()[0];
        if (!t)
            throw Error('No media track returned.');
        tracks[k] = t;
        localFlags[k] = true;
        t.enabled = true;
        t.onended = () => { if (tracks[k] !== t)
            return; tracks[k] = null; localFlags[k] = false; deviceErrors[k] = 'Device disconnected. Tap to reconnect.'; signal({ flags: localFlags }); syncOutgoing(); updateCameras(); };
        t.onmute = updateCameras;
        t.onunmute = updateCameras;
    }
    signal({ flags: localFlags });
    updateCameras();
    await syncOutgoing();
}
catch (e) {
    deviceErrors[k] = deviceMessage(e, k);
    toast(deviceErrors[k]);
}
finally {
    toggling[k] = false;
    button.disabled = false;
    updateCameras();
    unlockCallAudio();
} }
function updateCameras() { const remotePaused=!!peerId&&clockNow()-peerNetAt<6500&&peerNet.camPaused===1; const local = tracks.video?.readyState === 'live' && localFlags.video, rv = remoteStream?.getVideoTracks()[0], ra = remoteVoice?.getAudioTracks()[0], remote = !!peerId && !!rv && !rv.muted && rv.readyState === 'live' && remoteFlags.video && !remotePaused; const lv = $('localVideo'); if (local && lv.srcObject?.getVideoTracks()[0] !== tracks.video) {
    lv.srcObject = new MediaStream([tracks.video]);
    lv.play().catch(() => { });
}
else if (!local)
    lv.srcObject = null; lv.classList.toggle('visible', local); $('localAvatar').hidden = local; $('localCam').classList.toggle('live', localFlags.video || localFlags.audio); $('localStatus').textContent = local ? (encodingPaused(pc,'video')&&pc?.connectionState==='connected'?'Sending paused':'Live') : localFlags.audio ? 'Mic on' : 'Camera off'; $('remoteVideo').classList.toggle('visible', remote && !partnerHidden); $('remoteAvatar').hidden = remote && !partnerHidden; $('remoteCam').classList.toggle('live', remote || remoteFlags.audio); $('remoteStatus').textContent = partnerHidden ? 'Hidden locally' : remotePaused&&remoteFlags.video?'Network saving': !peerId ? 'Waiting' : pc?.connectionState === 'failed' ? 'Relay needed' : remote ? 'Live' : remoteFlags.video ? 'Connecting camera…' : remoteFlags.audio ? 'Mic on' : 'Camera off'; $('camera').setAttribute('aria-pressed', String(localFlags.video)); $('mic').setAttribute('aria-pressed', String(localFlags.audio)); $('callStatus').textContent = [deviceErrors.video, deviceErrors.audio, audioBlocked ? 'Tap Enable call audio to hear your partner.' : '', peerId ? (remoteFlags.audio ? ra && !ra.muted ? 'Partner mic receiving' : 'Partner mic connecting…' : 'Partner mic off') : 'Waiting for partner'].filter(Boolean).join(' · '); updateAudioStatus(); refreshTileControls(); }
$('camera').onclick = () => toggleTrack('video');
$('mic').onclick = () => toggleTrack('audio');
$('heart').onclick = () => TwoSeatsCouple.react('heart');
$('copyCode').onclick = async () => { try {
    await navigator.clipboard.writeText(room);
    toast('Room code copied.');
}
catch {
    window.prompt('Copy room code:', room);
} };
$('invite').onclick = async () => { const url = location.origin + location.pathname + '#' + room; try {
    await navigator.clipboard.writeText(url);
    toast('Private invite copied. Send it to your person.');
}
catch {
    window.prompt('Copy your private invitation:', url);
} };
const layoutLabels=['Cinema mode','Movie + side cameras','Movie only','Video call'];
function refreshTileControls(){
    const states=[['tileMic',!!localFlags.audio,'mic','mic-off','Mute your microphone','Unmute your microphone',toggling.audio],['tileCamera',!!localFlags.video,'camera','camera-off','Turn off your camera','Turn on your camera',toggling.video],['tileRemoteAudio',!partnerMuted,'volume','volume-off','Mute partner on this device','Unmute partner on this device',false],['tileRemoteVideo',!partnerHidden,'camera','camera-off','Hide partner video on this device','Show partner video on this device',false]];
    for(const [id,on,icon,off,whenOn,whenOff,busy] of states){const b=$(id);b.querySelector('use').setAttribute('href','#i-'+(on?icon:off));b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',on?whenOn:whenOff);b.title=on?whenOn:whenOff;b.disabled=!!busy;}
}
$('tileMic').onclick=()=>{$('mic').click();refreshTileControls()};
$('tileCamera').onclick=()=>{$('camera').click();refreshTileControls()};
$('tileRemoteAudio').onclick=()=>{partnerMuted=!partnerMuted;callAudio.muted=partnerMuted;refreshTileControls();updateAudioStatus()};
$('tileRemoteVideo').onclick=()=>{partnerHidden=!partnerHidden;updateCameras()};
function syncLayoutAudio(){video.muted=layout===3;movieAudio.muted=layout===3;sharedMovie.muted=shareOwner===clientId||layout===3||moviePlayError;try{if(layout===3)yt?.mute?.();else yt?.unMute?.()}catch{}}
function setLayout(next,announce=true){
    if(next===3&&layout!==3)previousLayout=layout;
    layout=next;cinema.classList.toggle('side',layout===1);cinema.classList.toggle('no-cams',layout===2);cinema.classList.toggle('call-only',layout===3);
    $('callView').setAttribute('aria-pressed',String(layout===3));$('callView').querySelector('span').textContent=layout===3?'Back to movie':'Video call';$('layout').title='Layout: '+layoutLabels[layout];$('layoutSelect').value=String(layout);$('callFullscreenExit').hidden=!(cinemaActive()&&layout===3);
    resetDrag();syncLayoutAudio();renderState();if(cinemaActive())requestAnimationFrame(positionCinemaActions);if(announce)toast(layoutLabels[layout]);
}
$('layout').onclick=()=>setLayout((layout+1)%4);
$('layoutSelect').onchange=()=>setLayout(Number($('layoutSelect').value));
function setCompanion(open){
    $('room').classList.toggle('focus-mode',!open);
    $('couplePanel').hidden=!open;
    $('companionToggle').setAttribute('aria-expanded',String(open));
    $('companionToggle').querySelector('span').textContent=open?'Hide chat':'Show chat';
    resetDrag();
}
$('sourceToggle').onclick=()=>{const open=$('sourceTools').hidden;$('sourceTools').hidden=!open;$('sourceToggle').setAttribute('aria-expanded',String(open));$('room').classList.toggle('source-hidden',!open);resetDrag();};
$('companionToggle').onclick=()=>{const open=$('couplePanel').hidden;setCompanion(open);try{localStorage.setItem('ts-companion-open',String(open));}catch{}};
try{setCompanion(localStorage.getItem('ts-companion-open')!=='false');}catch{}

$('callView').onclick=()=>setLayout(layout===3?previousLayout:3);
$('callFullscreenExit').onclick=()=>exitCinema();
function skipDirect(delta){if(!joined||!state?.url||shareOwner)return;const d=mediaDuration();if(!Number.isFinite(d)||d<=0)return;action('seek',{position:Math.min(d,Math.max(0,target()+delta))});}
$('back10').onclick=()=>skipDirect(-10);$('forward10').onclick=()=>skipDirect(10);
const shareCommandLabels={play:'resume playback',pause:'pause playback',back:'rewind 10 seconds',forward:'forward 10 seconds'};
function renderShareControls(){
    const active=!!shareOwner&&layout!==3; $('shareControls').hidden=!active; if(!active)return;
    const mine=shareOwner===clientId, pending=shareRequest&&shareRequest.expires>clockNow()+offset;
    $('shareControlRole').textContent=mine?'You control the source':'Host confirms changes';
    for(const b of document.querySelectorAll('[data-share-command]'))b.disabled=!joined||!!pending||(!mine&&count<2);
    $('shareConfirm').hidden=!(pending&&mine&&joined);
    const message=pending?(mine?`${shareRequest.name}: ${shareCommandLabels[shareRequest.command]}. Make the change in the source tab, then select Done.`:`Waiting for host to ${shareCommandLabels[shareRequest.command]}…`):shareResult&&shareResult.until>Date.now()?shareResult.text:shareRequest?'Request expired. Try again.':'Playback requests do not change the source automatically.';
    if($('shareControlStatus').textContent!==message)$('shareControlStatus').textContent=message;
}

for(const b of document.querySelectorAll('[data-share-command]'))b.onclick=()=>{if(!shareOwner||!joined)return;action('share_control_request',{command:b.dataset.shareCommand});};
function resolveShare(result){if(shareOwner===clientId&&shareRequest)action('share_control_result',{id:shareRequest.id,result});}
$('shareApplied').onclick=()=>resolveShare('applied');$('shareDeclined').onclick=()=>resolveShare('declined');
function resetDrag() { const c = $('cameras'); c.style.left = ''; c.style.top = ''; c.style.right = ''; }
let drag = null;
const cams = $('cameras');
cams.addEventListener('pointerdown', e => { if (e.target.closest('button') || layout===3 || (layout !== 0 && !cinema.classList.contains('immersive')))
    return; const r = cams.getBoundingClientRect(), b = cinema.getBoundingClientRect(); drag = { x: e.clientX, y: e.clientY, left: r.left - b.left, top: r.top - b.top }; cams.setPointerCapture(e.pointerId); });
cams.addEventListener('pointermove', e => { if (!drag)
    return; const b = cinema.getBoundingClientRect(); cams.style.right = 'auto'; cams.style.left = Math.max(4, Math.min(b.width - cams.offsetWidth - 4, drag.left + e.clientX - drag.x)) + 'px'; cams.style.top = Math.max(4, Math.min($('stage').offsetHeight - cams.offsetHeight - 4, drag.top + e.clientY - drag.y)) + 'px'; });
for (const e of ['pointerup', 'pointercancel', 'lostpointercapture'])
    cams.addEventListener(e, () => drag = null);
window.addEventListener('resize', resetDrag);
// Fullscreen the entire cinema, never the native video element: camera overlays stay in the same layer.
const cinemaSurface = $('cinemaSurface');
let cinemaTransition = false, nativeCinema = false;
function cinemaActive() { return cinema.classList.contains('immersive'); }
function setCinema(active) {
    cinema.classList.toggle('immersive', active);
    document.body.classList.toggle('cinema-active', active);
    cinemaSurface.hidden = !active;
    $('cinemaActions').hidden = !active; $('callFullscreenExit').hidden=!(active&&layout===3);
    if (!active)
        $('cinemaFeedback').hidden = true;
    $('fullscreen').setAttribute('aria-pressed', String(active));
    resetDrag();
    if (active) {
        (layout===3?$('callView'):cinemaSurface).focus({ preventScroll: true });
        requestAnimationFrame(positionCinemaActions);
    }
    else {
        cinema.classList.remove('pseudo-fullscreen');
        if (!$('room').hidden)
            $('fullscreen').focus({ preventScroll: true });
    }
}
async function enterCinema() {
    if (cinemaTransition || cinemaActive() || $('room').hidden)
        return;
    cinemaTransition = true;
    nativeCinema = false;
    setCinema(true);
    cinema.classList.add('pseudo-fullscreen');
    try {
        if (cinema.requestFullscreen) {
            await cinema.requestFullscreen();
            nativeCinema = document.fullscreenElement === cinema;
        }
        else if (cinema.webkitRequestFullscreen) {
            await cinema.webkitRequestFullscreen();
            nativeCinema = document.webkitFullscreenElement === cinema;
        }
    }
    catch { /* CSS viewport fallback remains active. */ }
    finally {
        cinemaTransition = false;
        if (nativeCinema)
            cinema.classList.remove('pseudo-fullscreen');
        resetDrag();
    }
}
async function exitCinema() {
    if (cinemaTransition || !cinemaActive())
        return;
    cinemaTransition = true;
    try {
        if (document.fullscreenElement === cinema)
            await document.exitFullscreen();
        else if (document.webkitFullscreenElement === cinema)
            await document.webkitExitFullscreen();
    }
    catch { /* Browser may have already exited. */ }
    finally {
        nativeCinema = false;
        cinemaTransition = false;
        setCinema(false);
    }
}
function onCinemaFullscreenChange() { const current = document.fullscreenElement || document.webkitFullscreenElement; if (current === cinema) {
    nativeCinema = true;
    cinema.classList.remove('pseudo-fullscreen');
    resetDrag();
}
else if (nativeCinema && !cinemaTransition) {
    nativeCinema = false;
    setCinema(false);
} }
$('fullscreen').onclick = () => cinemaActive() ? exitCinema() : enterCinema();
for (const event of ['fullscreenchange', 'webkitfullscreenchange'])
    document.addEventListener(event, onCinemaFullscreenChange);
cinemaSurface.addEventListener('dblclick', e => { e.preventDefault(); exitCinema(); });
let lastTouch = 0, touchX = 0, touchY = 0;
cinemaSurface.addEventListener('pointerup', e => { if (e.pointerType !== 'touch')
    return; const now = performance.now(); if (lastTouch && now - lastTouch < 350 && Math.hypot(e.clientX - touchX, e.clientY - touchY) < 40) {
    lastTouch = 0;
    exitCinema();
}
else {
    lastTouch = now;
    touchX = e.clientX;
    touchY = e.clientY;
} });
document.addEventListener('keydown', e => {
    if ($('room').hidden || e.repeat || e.ctrlKey || e.altKey || e.metaKey)
        return;
    if (cinemaActive() && (e.key === 'Escape' || e.key.toLowerCase() === 'f' || (e.key === 'Enter' && document.activeElement === cinemaSurface))) {
        e.preventDefault();
        exitCinema();
        return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName))
        return;
    if (e.key.toLowerCase() === 'v') {e.preventDefault();$('callView').click();return;}
    if (e.key==='ArrowLeft'||e.key==='ArrowRight'){if(document.activeElement?.tagName!=='BUTTON'&&layout!==3&&!shareOwner){e.preventDefault();skipDirect(e.key==='ArrowLeft'?-10:10);return;}}
    if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        TwoSeatsCouple.react('heart');
        return;
    }
    if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        enterCinema();
        return;
    }
    if (e.code === 'Space' && layout!==3 && document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        $('play').click();
    }
});
$('leave').onclick = () => { roomEpoch++; captureRecovery = false; stopSharing(true); shareOwner = null; renderSharing(); leaving = true; joined = false; clearTimeout(retryTimer); ws?.close(); destroyPeer(); for (const k of ['audio', 'video']) {
    tracks[k]?.stop();
    tracks[k] = null;
    localFlags[k] = false;
} pauseLocal(); state = null; currentMedia = -1; loadMedia({ url: '', kind: '' }); updateCameras(); showLobby(); };
window.addEventListener('pagehide', () => { stopSharing(true); for (const t of Object.values(tracks))
    t?.stop(); ws?.close(); });
function outTrack(k) { if (k === 'shareAudio')
    return shareOwner === clientId ? liveAudio(shareStream) : null; if (k === 'shareVideo')
    return shareOwner === clientId ? shareStream?.getVideoTracks().find(t=>t.readyState==='live') || null : null; return tracks[k]?.readyState === 'live' ? tracks[k] : null; }
async function attachShare() { await syncOutgoing(); }
// Use native WebRTC congestion control; the application only sets conservative ceilings.
// A single directional budget for all RTP streams. Estimates are not guaranteed throughput.
// Reserve 25% for overhead, retransmission, signaling and variability. All quality presets obey the budget.
const qualityProfiles = { auto:{bitrate:6500000,fps:24}, hd:{bitrate:8000000,fps:30}, balanced:{bitrate:4000000,fps:24}, smooth:{bitrate:1200000,fps:20} };
const linkBudgets=[75000,180000,400000,900000,1800000,3500000,6000000,10500000];
function targetTier(bps) {
    if(!Number.isFinite(bps)||bps<0)return null;
    const usable=bps*.75;
    for(let i=linkBudgets.length-1;i>=0;i--)if(linkBudgets[i]<=usable)return i;return 0;
}
function createLinkPolicy(){return {tier:3,better:0,worse:0,budget:linkBudgets[3],estimate:null,missing:0};}
function updateLinkPolicy(policy,bps,loss,queueDelay=0,cpu=false){
    const measured=targetTier(bps), severe=(Number.isFinite(loss)&&loss>=10)||queueDelay>=250;
    const pressure=severe||(Number.isFinite(loss)&&loss>3)||queueDelay>100||cpu;
    let target=measured;
    // Some browsers omit BWE. Do not assume a fast link; slowly restore only the startup tier
    // after sustained healthy receiver feedback, and never while CPU/network pressure persists.
    policy.missing=measured===null?policy.missing+1:0;
    if(measured===null&&!pressure&&Number.isFinite(loss)&&loss<=1&&policy.missing>=5)target=Math.max(policy.tier,3);
    if(pressure)target=Math.min(target??policy.tier,Math.max(0,policy.tier-(severe?2:1)));
    const previous=policy.tier, oldBudget=policy.budget;
    if(target!==null&&target<policy.tier){policy.better=0;if(severe||target<=1||++policy.worse>=2){policy.tier=target;policy.worse=0;}}
    else if(target!==null&&target>policy.tier&&!pressure){policy.worse=0;if(++policy.better>=5){policy.tier++;policy.better=0;}}
    else{policy.better=policy.worse=0;}
    // Fast protection even before a tier change; never increase above a confirmed tier.
    policy.estimate=measured===null?null:bps;
    const fallback=policy.missing>=9&&Number.isFinite(loss)&&loss<=1&&!pressure?linkBudgets[Math.min(policy.tier,3)]:oldBudget;
    const next=Math.min(linkBudgets[policy.tier], measured===null?fallback:Math.floor(bps*.75/25000)*25000);
    policy.budget=Math.max(0,next);
    return previous!==policy.tier||oldBudget!==policy.budget;
}
function mediaPlan(budget,{voice=false,camera=false,movieAudio=false,movieVideo=false,preset='auto'}={}){
    const q=qualityProfiles[preset]||qualityProfiles.auto;
    let remaining=Math.max(0,budget);
    // Keep speech viable before allocating movie audio, then visual media.
    const voiceRate=voice?Math.min(budget<250000?32000:40000,Math.max(16000,Math.floor(remaining*.55)),movieAudio?Math.max(16000,budget-24000):Infinity):0;remaining=Math.max(0,remaining-voiceRate);
    const audioCeiling=budget<250000?32000:budget<500000?48000:budget<1000000?64000:112000;
    const audioRate=movieAudio?Math.min(audioCeiling,Math.max(24000,Math.floor(remaining*.55))):0;remaining=Math.max(0,remaining-audioRate);
    let cam=0,movie=0;
    if(camera&&remaining>=40000)cam=movieVideo?(remaining>=125000?Math.min(280000,Math.max(40000,Math.floor(remaining*.20))):0):Math.min(650000,remaining);
    if(cam<40000)cam=0;
    remaining-=cam;
    if(movieVideo&&remaining>=85000)movie=Math.min(q.bitrate,remaining);
    if(!movie&&camera&&remaining>=40000){cam=Math.min(movieVideo?120000:650000,cam+remaining);}
    const cameraFps=cam<80000?5:cam<150000?10:cam<300000?15:20;
    const movieFps=movie<180000?8:movie<450000?12:movie<1000000?18:q.fps;
    return {voiceRate,audioRate,cam,movie,cameraFps,movieFps,cameraScale:cam<80000?3:cam<180000?2:1,movieScale:movie<180000?4:movie<450000?3:movie<1000000?2:movie<2200000?1.5:1};
}
function encodingPaused(p,k){try{return p?.senders?.[k]?.getParameters().encodings?.[0]?.active===false;}catch{return false;}}
function peerPlan(p){return mediaPlan(p?.linkPolicy?.budget??linkBudgets[3],{voice:!!outTrack('audio'),camera:!!outTrack('video'),movieAudio:!!outTrack('shareAudio'),movieVideo:!!outTrack('shareVideo'),preset:shareQuality});}
async function tuneSender(sender, options, hint, p) {
    if(!sender?.track||pc!==p)return;
    const track=sender.track;
    p.tuning??=new WeakMap();
    const key=JSON.stringify(options), old=p.tuning.get(sender);
    if(old?.track===track&&old.key===key)return;
    try {
        if(hint&&track.contentHint!==hint)track.contentHint=hint;
        const params=sender.getParameters();if(!params.encodings?.length)return;
        const basic=['maxBitrate','maxFramerate','scaleResolutionDownBy','active'];
        for(const k of [...basic,'priority','networkPriority'])if(options[k]!==undefined)params.encodings[0][k]=options[k];
        if(options.degradation)params.degradationPreference=options.degradation;
        try{await sender.setParameters(params);}catch(error){
            if(pc!==p||sender.track!==track)return;
            const fallback=sender.getParameters();if(!fallback.encodings?.length)return;
            for(const k of basic)if(options[k]!==undefined)fallback.encodings[0][k]=options[k];
            await sender.setParameters(fallback);
        }
        if(pc===p&&sender.track===track)p.tuning.set(sender,{track,key});
    }catch(e){console.debug('Browser-managed media quality',e);}
}
async function configureMedia(p){
    if(pc!==p||p.signalingState!=='stable')return;
    const q=peerPlan(p);p.plan=q;
    await tuneSender(p.senders?.audio,{maxBitrate:Math.max(16000,q.voiceRate),priority:'high',networkPriority:'high'},'speech',p);
    await tuneSender(p.senders?.shareAudio,{maxBitrate:Math.max(24000,q.audioRate),priority:'high',networkPriority:'high'},'music',p);
    await tuneSender(p.senders?.video,{active:q.cam>0,maxBitrate:Math.max(40000,q.cam),maxFramerate:q.cameraFps,scaleResolutionDownBy:q.cameraScale,priority:'low',degradation:'balanced'},'motion',p);
    await tuneSender(p.senders?.shareVideo,{active:q.movie>0,maxBitrate:Math.max(85000,q.movie),maxFramerate:q.movieFps,scaleResolutionDownBy:q.movieScale,degradation:'balanced',priority:'medium'},'motion',p);
}
$('shareQuality').onchange = () => { shareQuality = $('shareQuality').value; syncOutgoing(); };
function renderSharing() {
    renderBandwidthNotice();
    const active = !!shareOwner, mine = shareOwner === clientId;
    $('sharebar').hidden = !hostMode && !active && !shareStream;
    $('startShare').disabled = !joined || sharingPending || active || !navigator.mediaDevices?.getDisplayMedia;
    $('stopShare').hidden = !mine && !shareStream;
    $('monitorWrap').hidden = !mine;
    $('hostMonitor').checked = monitorHost;
    $('shareHelp').textContent = captureRecovery || (sharingPending && shareStream && !joined) ? 'Connection interrupted. Your source is still captured locally; you can stop it or let it reconnect.' : active ? (mine ? 'Control playback in the source tab. If it is silent, enable local movie monitor below.' : 'Watching your partner’s shared tab.') : 'Open the URL, return here, select its browser tab and enable tab audio.';
    if (!active && !navigator.mediaDevices?.getDisplayMedia) $('shareHelp').textContent='This browser can watch a shared tab, but cannot host tab capture. Use a supported desktop browser or Sync URL.';
    sharedMovie.hidden = !active;
    video.hidden = active || isYT();
    const y = $('youtube');
    if (y)
        y.hidden = active || !isYT();
    $('empty').hidden = active || !!state?.url;
    sharedMovie.muted = mine || layout===3 || moviePlayError;
    if (!active) {
        sharedMovie.pause();
        sharedMovie.srcObject = null;
        setMovieOutput();
        return;
    }
    const t = (mine ? shareStream : remoteShare)?.getVideoTracks()[0], a = mine ? null : liveAudio(remoteMovieAudio);
    const desired = [t, a].filter(Boolean);
    const current = sharedMovie.srcObject;
    if (!desired.length) {
        sharedMovie.srcObject = null;
        setMovieOutput();
        return;
    }
    if (!current) {
        sharedMovie.srcObject = new MediaStream(desired);
    }
    else {
        for (const track of current.getTracks())
            if (!desired.includes(track))
                current.removeTrack(track);
        for (const track of desired)
            if (!current.getTracks().includes(track))
                current.addTrack(track);
    }
    if (mine && t && sharedMovie.paused)
        sharedMovie.play().catch(() => { });
    setMovieOutput();
}
$('shareUnlock').onclick = () => setMovieOutput(true);
async function stopSharing(notify = true) { captureRecovery = false; clearTimeout(shareAckTimer); const mine = shareOwner === clientId; if (notify && mine)
    send({ type: 'share_stop' }); if (mine) {
    shareOwner = null;
    renderSharing();
} const old = shareStream; shareStream = null; monitorHost = false; $('hostMonitor').checked = false; sharingPending = false; if (old) {
    old.getTracks().forEach(t => { t.onended = null; t.stop(); });
    await syncOutgoing();
} }
$('stopShare').onclick = async () => { await stopSharing(); renderSharing(); };
$('startShare').onclick = async () => { if (sharingPending || shareOwner || !joined)
    return; const epoch = roomEpoch; sharingPending = true; renderSharing(); try {
    if (!navigator.mediaDevices?.getDisplayMedia)
        throw Error('Tab sharing requires a compatible desktop browser and HTTPS.');
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: navigator.mediaDevices.getSupportedConstraints?.().suppressLocalAudioPlayback ? { suppressLocalAudioPlayback: false } : true, preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'exclude' });
    if (!joined || leaving || shareOwner || epoch !== roomEpoch) {
        stream.getTracks().forEach(t => t.stop());
        throw Error('Room changed. Please try again.');
    }
    shareStream = stream;
    const capturedAudio = liveAudio(stream);
    monitorHost = capturedAudio?.getSettings().suppressLocalAudioPlayback === true;
    $('hostMonitor').checked = monitorHost;
    if (capturedAudio) {
        capturedAudio.onmute = updateAudioStatus;
        capturedAudio.onunmute = () => { setMovieOutput(); updateAudioStatus(); };
        capturedAudio.onended = () => { setMovieOutput(); toast('Shared movie audio ended. Share the source tab again with audio.'); syncOutgoing(); };
    }
    const v = stream.getVideoTracks()[0];
    v.contentHint = 'motion';
    v.onended = () => { if (shareStream === stream)
        stopSharing(); };
    if (!stream.getAudioTracks().length)
        toast('No tab audio selected. Stop and share again with tab audio if needed.');
    if (!send({ type: 'share_start' }))
        throw Error('Connection lost. Try again.');
    shareAckTimer = setTimeout(() => { if (shareOwner !== clientId) {
        send({ type: 'share_stop' });
        stopSharing(false);
        renderSharing();
        toast('Sharing request timed out. Try again.');
    } }, 5000);
}
catch (e) {
    await stopSharing(false);
    toast(e.name === 'NotAllowedError' ? 'Screen sharing cancelled or denied.' : e.message);
}
finally {
    if (!shareStream || shareOwner === clientId)
        sharingPending = false;
    renderSharing();
} };
function signalLevel(m) { if (!Number.isFinite(m.rtt) && !Number.isFinite(m.iceRtt))
    return 0; const rtt=Number.isFinite(m.iceRtt)?m.iceRtt:m.rtt; let n = rtt <= 120 ? 5 : rtt <= 220 ? 4 : rtt <= 350 ? 3 : rtt <= 550 ? 2 : 1; if (Number.isFinite(m.loss))
    n = Math.min(n, m.loss <= .5 ? 5 : m.loss <= 1.5 ? 4 : m.loss <= 3 ? 3 : m.loss <= 6 ? 2 : 1); if (Number.isFinite(m.jitter))
    n = Math.min(n, m.jitter <= 15 ? 5 : m.jitter <= 30 ? 4 : m.jitter <= 55 ? 3 : m.jitter <= 90 ? 2 : 1); return n; }
const signalLabels = ['Not measured', 'Poor', 'Weak', 'Fair', 'Good', 'Excellent'];
function renderDots(id, m) { const el = $(id), n = signalLevel(m); el.dataset.level = String(n); for (const [i, dot] of Array.from(el.children).entries())
    dot.classList.toggle('lit', i < n); const label = 'Connection: ' + signalLabels[n] + (n ? ' (' + n + '/5)' : '') + ' · estimated from latency, loss and jitter'; el.title = label; el.setAttribute('aria-label', label); }
function netGrade(m) { const n = signalLevel(m); return [n ? signalLabels[n] : '—', n * 20, n >= 4 ? 'good' : n === 3 ? 'fair' : n ? 'poor' : '']; }
function netText(m) { const f = (k, unit, d = 0) => Number.isFinite(m[k]) ? `${m[k].toFixed(d)}${unit}` : '—'; return `RTT ${f('rtt', ' ms')} · ↑ ${f('up', ' kb/s')} · ↓ ${f('down', ' kb/s')} · Loss ${f('loss', '%', 1)} · Jitter ${f('jitter', ' ms')}`; }
function renderBandwidthNotice(){
    const el=$('bandwidthNotice');if(!el)return;
    const paused=shareOwner&&((shareOwner===clientId&&pc?.connectionState==='connected'&&encodingPaused(pc,'shareVideo')&&!!outTrack('shareVideo'))||(shareOwner!==clientId&&clockNow()-peerNetAt<6500&&peerNet.moviePaused===1));
    el.hidden=!paused;
}
function renderNetwork() { const l = joined && clockNow() - lastPong < 8000 ? localNet : {}, r = peerId && clockNow() - peerNetAt < 8000 ? peerNet : {}; renderDots('localSignal', l); renderDots('remoteSignal', r); $('settingsSummary').textContent = signalLevel(l) && signalLevel(r) ? `${signalLabels[signalLevel(l)]} · ${signalLabels[signalLevel(r)]}` : 'Waiting for measurements'; for (const [prefix, m] of [['netLocal', l], ['netPeer', r]]) {
    const [grade, score, cls] = netGrade(m);
    $(prefix + 'Quality').textContent = grade;
    const meter = $(prefix + 'Meter');
    meter.className = 'netmeter ' + cls;
    meter.firstElementChild.style.width = score + '%';
    $(prefix + 'Details').textContent = grade === '—' ? 'Waiting for fresh measurements' : netText(m);
} $('netPeerName').textContent = $('remoteName').textContent; let msg = 'Waiting for both viewers'; if (Number.isFinite(l.rtt) && Number.isFinite(r.rtt)) {
    const delta = l.rtt - r.rtt;
    if (Math.abs(delta) > 140 && Math.max(l.rtt, r.rtt) > 230)
        msg = `Higher server RTT: ${delta > 0 ? 'you' : $('remoteName').textContent}`;
    else if ((l.loss || 0) > 3 || (r.loss || 0) > 3)
        msg = 'Media packet loss detected · shared path may be affected';
    else if ((l.jitter || 0) > 60 || (r.jitter || 0) > 60)
        msg = 'Media jitter detected';
    else
        msg = 'No clear bottleneck in current measurements';
} $('netDiagnosis').textContent = msg; const m = shareOwner === clientId ? r : l; const actual = shareStream?.getVideoTracks()[0]?.getSettings(); $('qualityStatus').textContent = shareOwner ? (actual?.width ? `Capture ${actual.width}×${actual.height} · ` : '') + (m.width ? `Guest receives ${m.width}×${m.height} · ` : '') + (Number.isFinite(m.shareRate) ? `${Math.round(m.shareRate)} kb/s movie traffic` : 'Waiting for movie statistics') + (shareOwner === clientId && pc?.plan ? ` · Movie target ${Math.round(pc.plan.movie/1000)} kb/s` : '') : 'Adaptive quality protects voice on every preset.'; if (shareOwner && Number.isFinite(m.shareRate) && m.shareRate < 1000 && m.width && m.width < 1280)
    $('netDiagnosis').textContent = 'Low movie bitrate/resolution · check source, uplink or shared path'; const plan=pc?.plan; const status=$('mediaBudget');if(status){const text=plan?`Outgoing targets · camera ${plan.cam?Math.round(plan.cam/1000)+' kb/s':outTrack('video')?'temporarily paused':'off'} · movie ${plan.movie?Math.round(plan.movie/1000)+' kb/s':outTrack('shareVideo')?'temporarily paused':'off'} · audio prioritized`:'Media budget: waiting for connection';if(status.textContent!==text)status.textContent=text;} $('netPath').textContent = `WebRTC RTT: ${Number.isFinite(l.iceRtt) ? Math.round(l.iceRtt) + ' ms' : '—'}${m.width ? ` · Received video ${m.width}×${m.height}${m.fps ? ' / ' + Math.round(m.fps) + ' fps' : ''}` : ''} · Media RTT is round-trip, not glass-to-glass delay.`; }
async function collectStats() { if (statsBusy)
    return; statsBusy = true; try {
    const p = pc;
    const m = {};
    if (Number.isFinite(localNet.rtt) && clockNow() - lastPong < 8000)
        m.rtt = localNet.rtt;
    let available, queueDelay=0, cpuLimited=false;
    if (p && p.connectionState === 'connected') {
        const reports = await p.getStats();
        if (p !== pc)
            return;
        const selectedIds=new Set([...reports.values()].filter(r=>r.type==='transport'&&r.selectedCandidatePairId).map(r=>r.selectedCandidatePairId));
        const activeIds=new Set();
        let up = 0, down = 0, gotUp = false, gotDown = false, received = 0, lost = 0, gotLoss = false, jitter = 0, gotJitter = false;
        for (const a of reports.values()) {
            if (a.type === 'candidate-pair' && a.state === 'succeeded' && (selectedIds.size?selectedIds.has(a.id):(a.nominated||a.selected))) {
                const local=reports.get(a.localCandidateId), remote=reports.get(a.remoteCandidateId);
                if(local && remote) m.relay=Number(local.candidateType==='relay'||remote.candidateType==='relay');
                if (Number.isFinite(a.currentRoundTripTime)) {
                    m.iceRtt = a.currentRoundTripTime * 1000;
                    if(p.pathId!==a.id){p.pathId=a.id;p.rttFloor=m.iceRtt;}
                    p.rttFloor=Math.min(p.rttFloor??m.iceRtt,m.iceRtt);queueDelay=Math.max(0,m.iceRtt-p.rttFloor);
                }
                if (Number.isFinite(a.availableOutgoingBitrate) && a.availableOutgoingBitrate >= 0)
                    available = a.availableOutgoingBitrate;
            }
            if (!['inbound-rtp', 'outbound-rtp'].includes(a.type))
                continue;
            activeIds.add(a.id);
            if(a.type==='outbound-rtp'&&(a.kind||a.mediaType)==='video'&&a.qualityLimitationReason==='cpu'&&a.active!==false)cpuLimited=true;
            const inbound = a.type === 'inbound-rtp', bytes = inbound ? a.bytesReceived : a.bytesSent, old = statPrev.get(a.id);
            if (old && a.timestamp > old.time && bytes >= old.bytes) {
                const rate = (bytes - old.bytes) * 8 / (a.timestamp - old.time);
                if (inbound) {
                    down += rate;
                    gotDown = true;
                    if (a.mid === p.getTransceivers()[3]?.mid)
                        m.shareRate = rate;
                    if (a.mid === p.getTransceivers()[0]?.mid)
                        m.voiceRate = rate;
                    if (a.mid === p.getTransceivers()[2]?.mid)
                        m.movieAudioRate = rate;
                }
                else {
                    up += rate;
                    gotUp = true;
                }
            }
            if (inbound && old && Number.isFinite(a.jitterBufferDelay) && Number.isFinite(a.jitterBufferEmittedCount) && a.jitterBufferEmittedCount>old.emitted && a.jitterBufferDelay>=old.bufferDelay) {
                const ms=1000*(a.jitterBufferDelay-old.bufferDelay)/(a.jitterBufferEmittedCount-old.emitted);
                const key=(a.kind||a.mediaType)==='audio'?'audioBuffer':'videoBuffer'; m[key]=Math.max(m[key]||0,ms);
            }
            if (inbound && old && Number.isFinite(a.packetsReceived) && Number.isFinite(a.packetsLost) && Number.isFinite(old.received) && Number.isFinite(old.lost)) {
                received += Math.max(0, a.packetsReceived - old.received);
                lost += Math.max(0, a.packetsLost - old.lost);
                gotLoss = true;
            }
            if (inbound && Number.isFinite(a.jitter)) {
                jitter = Math.max(jitter, a.jitter * 1000);
                gotJitter = true;
            }
            if (inbound && (a.kind || a.mediaType) === 'video' && a.frameWidth && (!shareOwner || shareOwner === clientId || a.mid === p.getTransceivers()[3]?.mid) && (a.frameWidth > (m.width || 0))) {
                m.width = a.frameWidth;
                m.height = a.frameHeight;
                if (Number.isFinite(a.framesPerSecond))
                    m.fps = a.framesPerSecond;
            }
            statPrev.set(a.id, { time: a.timestamp, bytes, received: a.packetsReceived, lost: a.packetsLost, emitted:a.jitterBufferEmittedCount,bufferDelay:a.jitterBufferDelay });
        }
        for(const id of statPrev.keys())if(!activeIds.has(id))statPrev.delete(id);
        if (gotUp)
            m.up = up;
        if (gotDown)
            m.down = down;
        if (gotLoss && received + lost > 0)
            m.loss = 100 * lost / (received + lost);
        if (gotJitter)
            m.jitter = jitter;
    }
    if(p!==pc) return;
    localNet = m;
    if(p?.linkPolicy&&p.connectionState==='connected'&&updateLinkPolicy(p.linkPolicy,available,clockNow()-peerNetAt<6500?peerNet.loss:undefined,queueDelay,cpuLimited))syncOutgoing(p);
    updateDirectQuality(m);
    if(p?.connectionState==='connected'&&p.plan){m.camPaused=Number(!!outTrack('video')&&encodingPaused(p,'video'));m.moviePaused=Number(!!outTrack('shareVideo')&&encodingPaused(p,'shareVideo'));}
    updateCameras();renderBandwidthNotice();
    if (joined)
        send({ type: 'network', metrics: m });
    renderNetwork();
    renderLatency(m);
}
catch { }
finally {
    statsBusy = false;
} }
function renderLatency(m) {
    const el=$('latencyDetails'); if(!el) return;
    const fmt=x=>Number.isFinite(x)?Math.round(x)+' ms':'—';
    el.textContent=`Media path: ${m.relay===1?'TURN relay':m.relay===0?'Direct / non-relay':'Not measured'} · Media RTT ${fmt(m.iceRtt)} · Receive buffer: video ${fmt(m.videoBuffer)}, audio ${fmt(m.audioBuffer)}`;
}
setInterval(()=>{if(joined) collectStats();}, 2000);
setMode(true);
updateAudioStatus();
/* TwoSeats: room-scoped social features. Transport is owned by app.js. */
'use strict';
const TwoSeatsCouple = (() => {
    const el = id => document.getElementById(id);
    const reactions = { heart: ['♥', 'a heart'], hug: ['🤗', 'a hug'], kiss: ['😘', 'a kiss'], laugh: ['😂', 'a laugh'], sparkle: ['✨', 'some sparkle'] };
    const moods = { cozy: 'Cozy ☕', happy: 'Happy ☀️', missing: 'Missing you ❤️', sleepy: 'Sleepy 🌙', excited: 'Excited ✨' };
    const prompts = ['What is one little thing that made you smile today?', 'What would our perfect lazy Sunday look like?', 'What is a memory of us you would happily relive?', 'What movie character reminds you of me?', 'Where should our next date be?', 'What is something you are looking forward to doing together?', 'What is one tiny thing I do that makes you feel loved?', 'What song feels like us?'];
    let activeRoom = null, online = false, partner = null, promptIndex = 0, feedbackTimer, lastReaction = -Infinity, lastChat = -Infinity;
    let history = [], roomMoods = {};
    const heartCount = n => { if (Number.isSafeInteger(n) && n >= 0)
        el('coupleHeartCount').textContent = String(n); };
    function feedback(message) {
        if (cinemaActive()) {
            const node = el('cinemaFeedback');
            node.textContent = message;
            node.hidden = false;
            clearTimeout(feedbackTimer);
            feedbackTimer = setTimeout(() => { node.hidden = true; }, 2600);
        }
        else
            toast(message);
    }
    function open(key) { if (activeRoom === key)
        return; close(); activeRoom = key; }
    function close() {
        activeRoom = null;
        online = false;
        partner = null;
        lastReaction = lastChat = -Infinity;
        history = [];
        roomMoods = {};
        heartCount(0);
        el('coupleInput').value = '';
        el('hearts').replaceChildren();
        el('cinemaFeedback').hidden = true;
        clearTimeout(feedbackTimer);
        renderMessages();
        renderMood();
        presence(0, false);
    }
    function presence(count, connected, peer = null) {
        online = !!connected;
        partner = peer;
        el('couplePresence').textContent = !online ? 'Connecting to your room…' : count === 2 ? `${peer?.name || 'Your person'} is here with you.` : 'Waiting for your person';
        renderMood();
        for (const button of document.querySelectorAll('[data-couple-reaction], [data-couple-message], #fullscreenHeart, #heart, #coupleForm button, #sharePrompt'))
            button.disabled = !online || count !== 2;
        el('coupleMood').disabled = !online;
    }
    function react(kind = 'heart') {
        if (!Object.hasOwn(reactions, kind))
            return;
        if (!online || !partner) {
            feedback('Invite your person before sending a reaction.');
            return;
        }
        const now = performance.now();
        if (now - lastReaction < 200)
            return;
        if (send(kind === 'heart' ? { type: 'heart' } : { type: 'reaction', reaction: kind }))
            lastReaction = now;
        else
            feedback('Reconnecting. Your reaction was not sent.');
    }
    function animate(kind, from) {
        if (!Object.hasOwn(reactions, kind))
            return;
        const layer = el('hearts');
        while (layer.childElementCount >= 16)
            layer.firstElementChild.remove();
        const node = document.createElement('span');
        node.className = 'floatingheart';
        node.dataset.reaction = kind;
        node.textContent = reactions[kind][0];
        node.style.left = `${15 + Math.random() * 70}%`;
        layer.append(node);
        setTimeout(() => node.remove(), 2300);
        feedback(from === clientId ? `You sent ${reactions[kind][1]}` : `${partner?.name || 'Your person'} sent ${reactions[kind][1]}`);
    }
    function renderMessages() {
        const log = el('coupleMessages');
        const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
        log.replaceChildren();
        if (!history.length) {
            const p = document.createElement('p');
            p.className = 'chat-empty';
            p.textContent = 'Say something sweet to start.';
            log.append(p);
            return;
        }
        for (const item of history) {
            const row = document.createElement('div');
            row.className = 'chat-message' + (item.from === clientId ? ' mine' : '');
            const meta = document.createElement('small');
            meta.textContent = item.from === clientId ? 'You' : item.name || 'Your person';
            if (Number.isFinite(item.at)) {
                const date = new Date(item.at);
                if (!Number.isNaN(date.getTime()))
                    meta.textContent += ' · ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }
            const bubble = document.createElement('p');
            bubble.textContent = item.text;
            row.append(meta, bubble);
            log.append(row);
        }
        if (nearBottom || history.at(-1)?.from === clientId)
            log.scrollTop = log.scrollHeight;
    }
    function addMessage(item) { if (!item || typeof item.id !== 'string' || typeof item.text !== 'string' || history.some(m => m.id === item.id))
        return; history.push(item); history = history.slice(-50); renderMessages(); if (item.from !== clientId && cinemaActive())
        feedback(`${item.name || 'Your person'}: ${item.text}`); }
    function renderMood() { el('coupleMood').value = roomMoods[clientId] || ''; el('partnerMood').textContent = partner && roomMoods[partner.id] ? `${partner.name || 'Your person'}: ${moods[roomMoods[partner.id]] || '—'}` : 'Your person’s mood will appear here.'; }
    function chat(text) {
        text = text.trim();
        if (!text || text.length > 280) {
            feedback('Write a message of 1–280 characters.');
            return false;
        }
        if (!online || !partner) {
            feedback('Wait for your person to join.');
            return false;
        }
        if (performance.now() - lastChat < 500) {
            feedback('Give it a moment before sending again.');
            return false;
        }
        if (!send({ type: 'chat', text })) {
            feedback('Reconnecting. Your message was not sent.');
            return false;
        }
        lastChat = performance.now();
        return true;
    }
    function receive(m) {
        switch (m.type) {
            case 'heart':
            case 'reaction':
                heartCount(m.hearts);
                animate(m.type === 'heart' ? 'heart' : m.reaction, m.from);
                break;
            case 'couple_snapshot':
                heartCount(m.hearts);
                history = Array.isArray(m.messages) ? m.messages.slice(-50) : [];
                roomMoods = m.moods || {};
                renderMessages();
                el('coupleMessages').scrollTop = el('coupleMessages').scrollHeight;
                renderMood();
                break;
            case 'chat':
                addMessage(m.message);
                break;
            case 'mood':
                roomMoods = m.moods || {};
                renderMood();
                break;
            case 'couple_error':
                feedback(m.message);
                break;
        }
    }
    for (const button of document.querySelectorAll('[data-couple-reaction]'))
        button.addEventListener('click', () => react(button.dataset.coupleReaction));
    for (const button of document.querySelectorAll('[data-couple-message]'))
        button.addEventListener('click', () => chat(button.dataset.coupleMessage));
    el('fullscreenHeart').addEventListener('click', () => react('heart'));
    el('cinemaExit').addEventListener('click', () => exitCinema());
    el('coupleForm').addEventListener('submit', e => { e.preventDefault(); if (chat(el('coupleInput').value))
        el('coupleInput').value = ''; });
    el('coupleMood').addEventListener('change', () => { const value = el('coupleMood').value; if (!send({ type: 'mood', mood: value })) {
        renderMood();
        feedback('Reconnect before changing your mood.');
    } });
    el('nextPrompt').addEventListener('click', () => { promptIndex = (promptIndex + 1) % prompts.length; el('datePrompt').textContent = prompts[promptIndex]; });
    el('sharePrompt').addEventListener('click', () => chat(prompts[promptIndex]));
    presence(0, false);
    return { open, close, presence, react, receive };
})();
/* v7.1: independent, locally remembered fullscreen reaction bar. */
const reactionBar = $('cinemaActions'), reactionGrip = $('cinemaDrag'), reactionStage = $('stage');
const reactionStorageKey = 'ts-reaction-position-v1';
let reactionPosition = { x: .5, y: 1 }, reactionDrag = null;
try {
    const saved = JSON.parse(localStorage.getItem(reactionStorageKey));
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y))
        reactionPosition = { x: Math.max(0, Math.min(1, saved.x)), y: Math.max(0, Math.min(1, saved.y)) };
}
catch { } // Private browsing and restricted storage are safe to use.
function reactionBounds() {
    if (reactionBar.hidden || !reactionBar.offsetWidth)
        return null;
    const style = getComputedStyle(reactionStage), inset = side => Math.max(12,parseFloat(style.getPropertyValue('padding-' + side))||0);
    const left = inset('left'), top = inset('top');
    return { left, top, width: Math.max(0, reactionStage.clientWidth - reactionBar.offsetWidth - left - inset('right')), height: Math.max(0, reactionStage.clientHeight - reactionBar.offsetHeight - top - inset('bottom')) };
}
function positionCinemaActions() {
    const b = reactionBounds();
    if (!b)
        return;
    reactionBar.style.left = `${b.left + b.width * reactionPosition.x}px`;
    reactionBar.style.top = `${b.top + b.height * reactionPosition.y}px`;
    reactionBar.style.bottom = 'auto';
    reactionBar.style.transform = 'none';
}
function moveReactionBar(left, top) {
    const b = reactionBounds();
    if (!b)
        return;
    const clamp = v => Math.max(0, Math.min(1, v));
    reactionPosition = { x: b.width ? clamp((left - b.left) / b.width) : reactionPosition.x, y: b.height ? clamp((top - b.top) / b.height) : reactionPosition.y };
    positionCinemaActions();
}
function saveReactionPosition() { try {
    localStorage.setItem(reactionStorageKey, JSON.stringify(reactionPosition));
}
catch { } }
reactionGrip.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || reactionDrag)
        return;
    const rect = reactionBar.getBoundingClientRect(), stage = reactionStage.getBoundingClientRect();
    reactionDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left - stage.left, top: rect.top - stage.top };
    reactionGrip.setPointerCapture(e.pointerId);
    reactionBar.classList.add('dragging');
});
reactionGrip.addEventListener('pointermove', e => {
    if (reactionDrag?.id !== e.pointerId)
        return;
    moveReactionBar(reactionDrag.left + e.clientX - reactionDrag.x, reactionDrag.top + e.clientY - reactionDrag.y);
});
function endReactionDrag(e) {
    if (reactionDrag?.id !== e.pointerId)
        return;
    reactionDrag = null;
    reactionBar.classList.remove('dragging');
    saveReactionPosition();
    if (reactionGrip.hasPointerCapture(e.pointerId))
        reactionGrip.releasePointerCapture(e.pointerId);
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    reactionGrip.addEventListener(event, endReactionDrag);
reactionGrip.addEventListener('dblclick', e => { e.preventDefault(); reactionPosition = { x: .5, y: 1 }; positionCinemaActions(); saveReactionPosition(); });
reactionGrip.addEventListener('keydown', e => {
    const step = e.shiftKey ? 40 : 12, delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!delta && e.key !== 'Home')
        return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Home') {
        reactionPosition = { x: .5, y: 1 };
        positionCinemaActions();
    }
    else
        moveReactionBar(reactionBar.offsetLeft + delta[0], reactionBar.offsetTop + delta[1]);
    saveReactionPosition();
});
window.addEventListener('resize', positionCinemaActions);
for (const event of ['fullscreenchange', 'webkitfullscreenchange'])
    document.addEventListener(event, () => requestAnimationFrame(positionCinemaActions));
if (typeof ResizeObserver !== 'undefined')
    new ResizeObserver(positionCinemaActions).observe(reactionStage);
/* v8: recovery actions and user preferences. */
$('fullscreenPlay').onclick = () => $('play').click();
$('retryMedia').onclick = () => { if (state?.url)
    loadMedia(state); };
$('cinemaAudio').onclick = () => { if (blocked)
    $('unlock').click(); unlockCallAudio(true); setMovieOutput(true); };
$('reconnectCall').onclick = () => {
    if (!joined || !peerId) {
        toast('Wait for your partner to reconnect.');
        return;
    }
    if(send({type:'rtc_reset',topology})) { lastRtcReset=performance.now();toast('Refreshing the media connection…'); }
};
$('connection').setAttribute('role', 'status');
$('shareQuality').setAttribute('aria-label', 'Movie streaming quality');
for (const id of ['movieVolume', 'callVolume', 'shareQuality']) {
    const el = $(id), key = 'ts-pref-' + id;
    try {
        const saved = localStorage.getItem(key);
        if (saved !== null) {
            if (el.type === 'range') {
                const n = Number(saved);
                if (Number.isFinite(n) && n >= 0 && n <= 1)
                    el.value = n;
            }
            else if (Array.from(el.options).some(o => o.value === saved))
                el.value = saved;
        }
    }
    catch { }
    const event = el.type === 'range' ? 'input' : 'change';
    el.addEventListener(event, () => { try {
        localStorage.setItem(key, el.value);
    }
    catch { } });
    el.dispatchEvent(new Event(event));
}
const refreshRecovery = () => {
    $('reconnectCall').hidden = !peerId || !( ['failed','disconnected'].includes(pc?.connectionState) || (pc?.connectionState!=='connected' && performance.now()-(pc?.createdAt||0)>12000));
    $('cinemaAudio').hidden = !(audioBlocked || (layout!==3 && (moviePlayError || blocked)));
    $('watchStatus').textContent = !joined ? 'Connecting…' : shareOwner ? 'Live stream' : state?.url ? (state.playing ? 'Playing together' : state.want ? 'Waiting for playback' : 'Paused / ready') : 'Choose something to watch';
};
setInterval(()=>{if(!$('room').hidden && !document.hidden)refreshRecovery();},1000);
refreshRecovery();

refreshTileControls();

// Native constraint validation: keep programmatic invalid state aligned with user interaction.
for (const id of ['name', 'sourceInput', 'coupleInput']) {
    const field = $(id);
    field.setAttribute('aria-invalid', 'false');
    const syncInvalid = (event) => {
        let invalid = event.type === 'invalid' && !field.validity.valid;
        try { invalid ||= field.matches(':user-invalid'); } catch {
            invalid ||= field.getAttribute('aria-invalid') === 'true' && !field.validity.valid;
        }
        field.setAttribute('aria-invalid', String(invalid));
    };
    for (const event of ['invalid', 'input', 'change', 'blur']) field.addEventListener(event, syncInvalid);
}
