# TwoSeats v8 — Private cinema for two

A lightweight two-person watch room: synchronize direct videos, share an authorized browser tab, talk with your partner, and send reactions in fullscreen. The Python/aiohttp server handles signaling and room state; browsers handle media using WebRTC and native media players.

## Start locally

```bash
python -m pip install -r requirements.txt
python server.py
```

Visit `http://localhost:8080`. Create a room and open its invitation in a separate browser profile. For another physical device, deploy over HTTPS. Browser permissions and support determine camera, microphone, and tab sharing availability.

## Movie night

1. Create a room with your name and send the invite to your partner. Each room reserves two seats. Keep its invite private.
2. **Sync URL:** both viewers need access to the same supported HTTPS MP4/WebM, CORS-enabled HLS, or embeddable YouTube link. The server coordinates play, pause, position, and buffering; playback waits until both players are ready. Advertisements, DRM, regional restrictions, codecs and live HLS timelines can limit synchronization.
3. **Host stream:** open an authorized source tab, click **Share source tab + audio**, select that tab, and enable audio in the browser picker. Desktop Chrome/Edge are recommended for hosting. The browser must allow capture. The guest does not need the source URL. Protected media may appear black; no DRM bypass is provided.
4. Switch on cameras/mics separately. Use headphones. Guest movie audio and video use one media element; call voice is separate. Host preview is muted, and the optional local movie monitor is only for a silent source tab. Disable it if audio doubles.
5. Fullscreen preserves both cameras, reactions, network dots, and recovery controls. Drag the reaction bar by its grip; use arrow keys (Shift for larger moves) or Home/double-click to reset. Its placement is local and persists. **H** sends a heart, **F** toggles fullscreen, **Esc** exits, **Space** toggles synced playback. Double-click/tap the movie area also exits.
6. The couple corner contains five reactions, chat, a shared heart count, mood sharing and conversation prompts.

## Changes in v8

- Refined rose/charcoal design, more legible connection state, larger controls, responsive source controls and couple cards, saved local volume and quality preferences.
- Dedicated fullscreen playback button for direct media, visible stream connection state, playback retry and fullscreen sound recovery.
- Guest movie audio and video combined into one media stream/element; host preview and call voice remain separate. Browser-managed synchronization is still subject to network and codec performance.
- Bounded HLS recovery, guarded media readiness, reconnect backoff/jitter, stale-socket and handshake timeouts, retained host capture during a temporary signaling disconnect when permitted. The host can stop a retained capture rather than waiting for reconnect.
- ICE restart attempts and manual call recovery, WebRTC media-track lifecycle guards, independent controls, and existing adaptive quality profiles. Reconnect does not guarantee a lost stream can be resumed after browser/OS capture ends.
- Separate random seat credentials, same-origin browser WebSocket check, numeric validation, bounded socket writes, idempotent share starts, and existing room/history limits. Seat credentials persist within the browser tab session; use a fresh room after deploying v8 because old clients do not send them.
- Source formatting improvements, expanded regression tests, and CI configuration. The existing lightweight architecture is retained rather than rewritten into a new framework.

## Deployment (Render)

The included `render.yaml` installs Python dependencies and runs `python server.py`. Upload the complete project to your repository and deploy from that repository. `/health` is the basic health check. HTTPS is required in production.

| Variable | Purpose |
|---|---|
| `PORT` | Web service port (set by Render) |
| `CREATE_ROOM_PASSWORD` | Optional password required for creating rooms; set on public instances |
| `TURN_URLS` | Comma-separated TURN/TURNS URLs from a configured relay |
| `TURN_USERNAME`, `TURN_CREDENTIAL` | Static TURN credentials (use only if necessary) |
| `TURN_SECRET` | Alternative time-limited HMAC TURN credentials for compatible coturn deployments |
| `ALLOW_LOCAL_MEDIA` | Test-only: set to `1` for localhost HTTP media URLs; leave unset in production |

**For reliable remote streaming, configure TURN.** The default STUN-only setup cannot traverse every NAT/firewall. TURN is a separate service, not included in this package. Use a relay geographically appropriate to both viewers, preferably with UDP and TLS/TCP support. Render hosts signaling, not the video stream; the browser-to-browser path or TURN relay carries media. Free Render instances can sleep/restart. Room state is process-local; run one worker/instance unless shared storage and signaling are implemented.

## Architecture

- `server.py`: room creation, WebSocket join and seat identity, shared playback clock, presence, signaling relay, couple events, input validation and room cleanup.
- `static/index.html`: semantic player, lobby, settings, overlays and couple interface.
- `static/style.css`: responsive layout, visual states, fullscreen, keyboard focus and reduced motion.
- `static/app.js`: connection lifecycle, player synchronization, WebRTC negotiation and recovery, media routing, adaptive quality, couple features and draggable reactions. Classic browser JS remains dependency-light; external HLS/YouTube player scripts load only when required.
- `tests/`: backend integration, isolated browser/media and full browser smoke tests.

## Privacy and operational limits

No audio or video recording is implemented. WebRTC media uses browser-provided transport encryption. Chat is not end-to-end encrypted; the server sees it, and retains up to 50 messages in memory per room. Inactive empty rooms expire after 24 hours; restarts clear room data. An invite is a bearer link and reserves seats, not a full user account/authentication system. Protect invitations and set a creation password. Public deployment, relay provisioning, persistent storage, load testing, and independent security review are not part of this release.

## Automated checks

```bash
python -m pip install -r requirements-dev.txt
python -m playwright install chromium
node --check static/app.js
python -m unittest discover -s tests -p test_sync.py -v
python tests/test_cinema.py
python tests/browser_test.py
```

The full browser test also requires ffmpeg. `CHROMIUM_PATH` can point to installed Chromium. Five backend tests and the isolated Chromium suite at 1440×900, 390×844 and 320×700 passed in the build environment, including synthetic guest A/V routing and host-monitor isolation. The full browser smoke test was attempted but blocked by `ERR_BLOCKED_BY_ADMINISTRATOR` during localhost navigation. This is not a verified end-to-end media or cross-network release.

## Release acceptance checklist

Before relying on the app, test two actual devices on different networks, with and without TURN:

- Direct MP4 play/pause, seek, both buffering, source changes, background and foreground, and reconnect.
- Host tab capture with real movie sound, both camera/mic directions, host monitor without echo, guest autoplay recovery, capture stop/restart.
- Network loss, airplane-mode recovery, changing networks, high packet loss, relay-only connections, and browser permissions denied/revoked.
- Chrome/Edge desktop hosting, Safari/iOS viewing, Android viewing, portrait/landscape, fullscreen reaction drag, play/pause, and recovery controls.
- A sustained session (at least one movie-length) observing audio continuity, drift, freezes, CPU and relay traffic. Suggested direct-playback acceptance target: drift below 0.5 seconds in steady state; host-stream latency and A/V sync need actual measurement.

Zero lag and flawless playback cannot be guaranteed by application code alone. Browser support, the source, device performance, bandwidth, relay availability, and hosting uptime all matter.
