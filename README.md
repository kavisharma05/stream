# TwoSeats v7.1 — Your little cinema for two

A private watch-together room with synchronized direct playback, host-tab streaming,
independent camera and microphone controls, and a new couple corner.

## What's new in v7.1

- Drag the six-dot grip on the fullscreen reaction bar with a mouse or finger. The bar stays within the cinema and remembers its relative position locally, including after resizing or re-entering fullscreen. Positions are independent for each viewer. Focus the grip and use arrow keys (Shift for larger moves), or press Home / double-click the grip to reset.

## What's new in v7

- A warm rose/charcoal UI with a responsive couple panel.
- Fullscreen reaction toolbar: send a heart, hug or kiss and exit without leaving cinema mode. Press **H** to send a heart; **F** enters/exits cinema, **Esc** exits, and double-click/tap exits from the movie area. The receiving partner sees reactions in either view. Both people must be connected to send reactions or chat.
- Five shared reactions, a room-wide heart counter, mood sharing, eight conversation prompts, quick affection messages, and private text chat.
- Chat retains up to 50 messages per room in server memory, including across reconnects. Moods and the counter also survive reconnects while the room exists. Nothing is written to a database. Room data disappears on server restart or room expiry (24 hours of inactivity with no clients). No audio or video recording is implemented. Chat is not end-to-end encrypted; the server can read messages. Keep the private invite secret.
- Reaction/chat validation, per-member rate limiting and bounded chat history. Names and messages are displayed as text, never HTML.
- Existing WebRTC, adaptive streaming, sync controls, two-seat restriction, TURN configuration and deployment remain in place.

## Start locally

```bash
python -m pip install -r requirements.txt
python server.py
```

Open `http://localhost:8080`, create a room, and join the invitation from a second browser profile. Deploy over HTTPS (for example, using the included Render blueprint) for remote viewing, camera, microphone and screen capture. Some networks require a TURN relay; free hosting may sleep/restart. Only share media that you have permission to share.

## Tests

```bash
python -m pip install -r requirements-dev.txt
python -m playwright install chromium
python -m unittest discover -s tests -p test_sync.py -v
python tests/test_cinema.py
python tests/browser_test.py
```

The full browser test additionally requires ffmpeg. Set `CHROMIUM_PATH` to use an installed Chromium executable. Test with both actual devices and browsers before relying on long-distance calls or protected-source tab capture; a browser may block capture or autoplay, and the app does not bypass DRM.

---

## v7 verification

- JavaScript syntax and Python server tests: passed (4 tests).
- Isolated Chromium fullscreen, interaction and responsive checks: desktop and mobile.
- Full two-browser smoke test: attempted, but the execution environment blocked localhost browser navigation (`ERR_BLOCKED_BY_ADMINISTRATOR`). Real media, physical-device calling and remote streaming still require a deployment smoke test. The isolated checks use a stubbed transport; the server suite independently validates delivery through real test WebSockets.

## Earlier version notes (historical)

# TwoSeats v6 — Minimal cinema & adaptive streaming

- Apple-inspired dark layout, smaller header, simplified source controls, and collapsed **Audio & connection** diagnostics. Existing audio recovery controls and all playback modes remain available.
- Five tiny dots on each camera remain visible in immersive fullscreen. More lit dots indicate better estimated connection health (server round-trip time and available media packet-loss/jitter samples); 0 lit dots means no fresh measurement. These are not Wi-Fi signal strength, bandwidth tests, or proof of which viewer caused a network problem.
- Default **Auto · cinema** uses native WebRTC congestion control plus five application-level bitrate ceilings (0.9–6.5 Mbps). The upper tiers prefer native resolution and up to 24 fps; very weak links may reduce resolution and frame rate. Manual HD/sharp remains available up to 8 Mbps/30 fps. All rates are ceilings, not guaranteed speeds. Camera capture is smaller and sender bitrate is capped to reserve bandwidth for the movie; voice and movie audio have separate sender ceilings. Browsers may ignore or reject some optional sender settings, in which case their native behavior applies. No source quality enhancement or DRM bypass is provided.
- Auto quality uses estimated outgoing media capacity where the browser exposes it, and fresh peer loss when available. It changes down after two adverse samples, up one tier after five favorable samples, avoiding rapid quality changes. A weaker connection cannot maintain the same resolution and frame rate indefinitely; adaptive settings trade these off when needed.
- Deploy `static/app.js`, `static/index.html`, `static/style.css` together (asset version 6). Server, requirements and Render configuration unchanged. Both viewers should hard-refresh and start a fresh room.
- Tests: JavaScript syntax; existing server suite; isolated Chromium desktop/mobile layout, fullscreen, five-dot state and adaptive-tier logic. Live international throughput, real media capture and audio have not been verified.

# v5 — Immersive cinema fullscreen

- Press the fullscreen button or **F** to fullscreen the cinema container, including both camera overlays. Network, audio, playback controls, labels, alerts and other interface elements are hidden.
- Exit with **Esc**, **F**, double-click or double-tap on the movie area. If browser fullscreen is unavailable, a viewport-filling fallback is used (browser chrome may remain). Video aspect ratio is preserved; black bars may appear. The browser’s own screen-sharing/security indicators cannot be controlled by the website.
- Both camera tiles are forced visible in cinema mode, even if the previous layout was voice-only. The previous layout returns on exit. No media tracks are stopped.
- No Render settings changed; deploy the three static files together (asset version 5).
- Isolated Chromium layout tests: `CHROMIUM_PATH=/usr/bin/chromium python tests/test_cinema.py` (requires Playwright). Tests both desktop and mobile viewports, native fullscreen, denied fullscreen fallback, hidden controls and layout restoration. These tests do not exercise live network or media capture.

# v4 — Audio recovery update

- Source-tab capture requests `suppressLocalAudioPlayback: false` where supported; full system audio is not requested, reducing feedback/privacy risk.
- Host preview video remains muted. **Local movie monitor** plays captured movie audio locally when the source tab is silent. It is off by default unless capture settings report suppression. Turn it off if audio doubles.
- Guest movie audio and incoming partner voice use independent audio elements, with independent volume controls. **Enable all audio** retries both, and **Test speakers** plays a short local-only tone.
- Audio status distinguishes track availability and playback state; the voice bitrate is received RTP traffic, not proof of audible speech.
- Deploy server.py and all static files together; v4 asset query strings avoid stale browser code. Both viewers should reload and create a fresh room. Use Chrome/Edge desktop for authorized tab capture with tab audio checked.
- Server tests and JS syntax passed; browser navigation blocked by environment policy, so real microphone/speaker and screen-share playback must be verified on devices.

# TwoSeats 3.0 — A cinema for two

Private two-person movie room with live cameras, host tab streaming, synchronized direct URLs and per-viewer network diagnostics. No recording or server-side video proxy is implemented. Share only content you have permission to share; the app does not bypass DRM or legal restrictions.

## Start locally

Python 3.11+ required. Extract the ZIP, enter the extracted project directory and run:

```sh
python -m pip install -r requirements.txt
python server.py
```

Open http://localhost:8080. To test the two seats on one machine, use separate browser profiles or an incognito window. Use desktop Chrome or Edge for tab capture and audio. The guest can use a compatible WebRTC browser. A local URL is not accessible from Germany; deploy via HTTPS first.

## Movie night: host stream (default)

1. Host enters a name, leaves room code blank, and creates a private cinema.
2. Click **Invite your person** to copy a secret invitation link, or **Copy code** to copy the room token. Send her the link, or the website URL plus token. She enters her name and joins. The first two browser identities reserve the seats until the room expires (24h after the last disconnect); the same browser session can rejoin.
3. Paste the source URL and click **Open source tab**. Start the authorized movie in that tab. Return to TwoSeats, click **Share source tab + audio**, select the actual browser tab in the browser's permission picker, and enable sharing tab audio. Never select your whole screen unless you intentionally want to share it. The browser requires an explicit user gesture and selection; the app cannot automatically capture a URL.
4. She sees your stream inside TwoSeats without loading the source URL. Both can switch on their cameras and microphones, independently adjust call volume, and fullscreen the cinema. If her browser blocks audio autoplay, she clicks **Enable stream audio**. Host preview is muted to avoid double audio; host hears the original tab audio. Use headphones to prevent echo.
5. Control movie play/pause/seek in the original source tab. All visible changes are streamed. Stop sharing in TwoSeats or through the browser's own share indicator. If the host loses the signaling connection, share capture stops for privacy and the host needs to start sharing again after reconnecting.

Host streaming is one live feed, not frame-locked playback. The guest receives encoded frames after capture, transmission and decoding, so there is unavoidable delay. Adaptive WebRTC congestion control targets smooth delivery; capture requests up to 1080p/30 fps and the share video sender attempts an 8 Mbps maximum bitrate in HD/sharp mode. Actual resolution, FPS and delay depend on browser/device/network. Some protected sites show a black screen and some browsers cannot capture tab audio. This app does not circumvent those protections.

## Synchronized URL mode

Select **Sync URL** instead. Both browsers independently load a supported direct HTTPS MP4/WebM, CORS-enabled non-DRM HLS playlist or embeddable YouTube video. Click Play once both are ready. The server shares a timestamp, play/pause/seek commands and buffering state. The client corrects playback drift every 350 ms. Both pause if one buffers; resumption is coordinated. Autoplay may require a click. YouTube ads/embeds and region restrictions can affect playback. Use host stream for authorized sources that cannot be embedded.

## Connection health panel

Updates roughly every two seconds. Each person's server RTT, actual WebRTC traffic (upload/download kb/s), received packet loss and jitter appear on both screens. WebRTC round-trip latency and received video resolution/frame rate appear when reported by the browser. Unknown/stale values appear as dashes, not zero. Good/fair/poor are heuristic grades; the panel can flag a higher server RTT or a shared media-path issue, but cannot reliably assign fault from end-to-end packet loss alone. RTT is not one-way video latency, throughput is actual call/stream traffic not total internet capacity, and the server may be geographically closer to one viewer. If only signaling RTT is available, the grade describes signaling only. Media stats require an active WebRTC connection.

## Deploy for India and Germany

Create a private Git repository containing the extracted project. Deploy a single Python web service (e.g. Render) with the included `render.yaml` or equivalent settings:
- Build: `pip install -r requirements.txt`
- Start: `python server.py`
- Health: `/health`
- HTTPS and persistent WebSocket support required.
- Set `CREATE_ROOM_PASSWORD` to a strong secret to protect room creation. Room links/codes are long bearer secrets, not public room listings. Keep them private.
- Configure TURN for restrictive networks. Set `TURN_URLS` to comma-separated TURN/TURNS URLs, plus `TURN_USERNAME` and `TURN_CREDENTIAL`, or `TURN_SECRET` for time-limited HMAC credentials supported by coturn. STUN-only calls may fail on some networks. A TURN provider/relay is not included or provisioned.
- Use an always-on host for reliability; the included Render blueprint defaults to the free plan, which may sleep. Room state is in memory: use one instance. Service restarts invalidate rooms.

The signaling server relays room events and WebRTC offer/answer/ICE messages, not the movie stream. The browsers send the stream directly when possible or via TURN when needed. Standard WebRTC encryption is used. Public deployment and TURN service setup are not part of this package.

## Tests

```sh
python -m unittest discover -s tests -p test_sync.py -v
node --check static/app.js
```

The server tests cover private room limits, synchronized start, buffering, pause/seek, stale command rejection, reconnect, signaling, host-sharing exclusivity, URL privacy in host mode, validated telemetry, and share-stop/disconnect cleanup.

Optional browser smoke test: install `playwright`, Chromium and ffmpeg, then run `python tests/browser_test.py` (set `CHROMIUM_PATH` if using system Chromium). It tests direct URL synchronization, camera calling and fullscreen in two profiles. In this build environment Chromium rejected local navigation with `ERR_BLOCKED_BY_ADMINISTRATOR`; browser behavior, tab capture, actual media metrics, and India–Germany performance remain unverified. For host capture, also manually test the browser picker, shared audio, guest playback, network panel, stop sharing, and recovery over two actual devices. No zero-lag or bug-free guarantee is made.

## Version 3.0: media reliability update

Replace `server.py`, `static/index.html`, `static/app.js` and `static/style.css` in your existing repository, commit, push and redeploy. Both participants must reload and create a fresh room after the deployment. Do not mix old and new clients.

- Dedicated incoming voice audio element and an explicit **Enable call audio** button when autoplay is blocked.
- Serialized outgoing media attachment, including tracks enabled before or after negotiation. Camera and microphone errors remain visible in the call status.
- HD / sharp mode requests up to 1080p/30 fps, an 8 Mbps cap, and favors preserving resolution. Balanced and low-bandwidth modes are available. This is a preference, not a forced bitrate or resolution.
- Stream meter reports capture dimensions, guest-received dimensions and actual movie bitrate when available. Low traffic can be normal on static scenes; low resolution and sustained low bitrate together may indicate a quality problem.
- For camera or microphone permission errors, open the browser's site controls and allow the device, then reload if necessary. Close other applications that exclusively use the camera. Use headphones and desktop Chrome or Edge for host sharing.

Server unit tests and JavaScript syntax validation passed. The updated two-client browser test includes both directions of voice and a guest camera/mic toggle cycle, but cannot run here because Chromium blocks local navigation. Actual devices and network performance remain unverified.
