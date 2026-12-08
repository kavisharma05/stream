# TwoSeats 2.0 — A cinema for two

Private two-person movie room with live cameras, host tab streaming, synchronized direct URLs and per-viewer network diagnostics. No recording or server-side video proxy is implemented. Share only content you have permission to share; the app does not bypass DRM or legal restrictions.

## Start locally

Python 3.11+ required. Extract the ZIP, enter the `twoseats-v2` directory and run:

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

Host streaming is one live feed, not frame-locked playback. The guest receives encoded frames after capture, transmission and decoding, so there is unavoidable delay. Adaptive WebRTC congestion control targets smooth delivery; capture requests up to 1080p/30 fps and the share video sender attempts a 5 Mbps maximum bitrate. Actual resolution, FPS and delay depend on browser/device/network. Some protected sites show a black screen and some browsers cannot capture tab audio. This app does not circumvent those protections.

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
