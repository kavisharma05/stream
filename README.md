# TwoSeats v11 — Studio Edition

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

## Changes in v11 — Studio Edition

- Unified dark, system-font design: restrained glass-like solid overlays, cool blue actions, warm pink reactions, and consistent sizing, contrast, borders and spacing. No remote font or UI-library dependency.
- Widescreen composition: movie and setup on the left, independently scrollable companion panel on the right at 1280 CSS pixels with default text settings. The shell scales through 2560 CSS pixels and is centered on larger displays; video preserves its original proportions. On narrower displays, the companion follows the player. Side cameras stack beneath the movie on narrow screens; call-only tiles remain equal.
- Use **Source** to hide/show setup controls and **Hide chat** to expand the movie region. The companion preference is saved locally. The camera layout selector directly selects any of the four layouts; the existing cycle button and shortcuts still work. Movie volume remains accessible on narrow screens.
- New responsive lobby, native validation with interaction-aware invalid state, OS text-scale opt-in, visible keyboard focus, safe-area handling and reduced-motion preferences. The fullscreen reaction grip remains movable; on touch devices the camera controls have 44px targets.
- Media nodes are not replaced/reparented by layout changes. The v10 backend and signaling protocol are unchanged; the existing stream, camera, call and playback behaviors are preserved.
- Nine viewport/reflow checks, three fullscreen regression sizes, and nine backend tests passed in the authoring environment. Browser-to-server live media integration was attempted but blocked by the local navigation policy. See [DESIGN.md](DESIGN.md) for guidance and verification scope.

## Changes in v10

- **Nonblocking signaling:** each authenticated WebSocket has a bounded FIFO outbox and a dedicated writer. Room state mutations never await network writes. Congested sockets discard expendable telemetry first; a stalled or overflowing socket is closed independently so the healthy peer remains responsive.
- **Generation-scoped WebRTC:** room topology changes on membership/replacement and coordinated media resets. Both browsers rebuild on a generation change, even when the same identity reconnects. Offers, answers, candidates and flags from earlier generations are rejected. Sender updates are coalesced; pending ICE candidates are bounded. A failed connection can try ICE restart, then a coordinated full peer rebuild (rate limited). This requires both clients to reload v10; it is not wire-compatible with v9 signaling.
- **Playback clock:** server and browser clocks are anchored to monotonic time. Initial state includes a clock seed, corrected by RTT samples. Duplicate readiness/play/pause updates do not create redundant revisions. Repeated correction seeks are throttled, while explicit playback changes remain immediate. UI rendering and playback synchronization run independently; idle/hidden-room DOM work is reduced.
- **Latency-aware quality:** automatic screen-share bitrate starts at 2.8 Mb/s rather than 6.5 Mb/s, grows after sustained evidence of headroom, and drops after repeated congestion samples (available bandwidth, fresh peer loss, or >100 ms rise over the minimum measured ICE RTT on the selected path). Audio sender priority hints are requested where supported, with basic bitrate-cap fallback. Native WebRTC congestion and jitter-buffer control remain authoritative. Do not force zero jitter buffer: that can cause stutter and break A/V synchronization.
- **Diagnostics:** connection grading prefers media RTT over signaling RTT. Audio & connection shows direct/relay status, media RTT and recent receiver jitter-buffer residence for audio/video. These are measured browser stats, not glass-to-glass latency. A missing measurement is displayed as unknown. Unsupported tab-capture browsers explain the limitation before attempting to share.
- **Audio recovery:** blocked audible playback is not retried continuously; explicit sound controls retry under user gesture. Already-playing media is not restarted unnecessarily. Guest movie A/V remains paired; voice remains separate.
- **Protocol hardening:** signal shape validation, non-finite JSON rejection, per-connection inbound rate budget, bounded outboxes, and existing private-seat authorization. Public deployments still need operational abuse protection, TURN infrastructure and appropriate room creation controls.
- **Tests:** nine backend tests, including slow-client isolation, topology replacement and stale signals, monotonic time, malformed input and coordinated reset; isolated Chromium coverage at desktop and two phone widths. The full browser-to-server test remains in CI but was blocked by the authoring environment's local navigation policy. Do not infer real-world latency or device interoperability from these checks.

See [ENGINEERING.md](ENGINEERING.md) for the audit, deployment guidance, remaining risks and acceptance test plan. Create a fresh room after upgrading and refresh both browsers.

## Changes in v9

- Hover or keyboard-focus a camera tile to reveal its two controls. Touchscreens show the controls without hover. The local tile operates your own mic/camera; the partner tile locally mutes voice or hides video, without changing their devices. Muting voice does not change movie audio.
- **Video call** / **Back to movie** or `V` toggles a private, equal-tile video-call layout. Wide screens split left/right, portrait phones stack equal tiles. Fullscreen is supported. Movie and reactions are hidden, and in-app movie audio is muted locally without changing the partner's playback. An external source tab playing audio on the host may continue to be audible; pause/mute that source directly. Returning restores the previous layout and in-app movie audio. The video-call view does not stop or suspend an active share.
- Synchronized URLs support actual shared play/pause/seek, plus ±10-second buttons (including fullscreen) and Left/Right keyboard shortcuts when focus is outside interactive controls. Live or unseekable media may not permit seeking.
- **Host stream:** either person can request pause, resume, rewind 10 seconds or forward 10 seconds, including in fullscreen. The host makes the change in their source tab, then clicks **Done** or **Can't do**. The result is reported to both; it is a host confirmation, not automatic verification. Only one request is pending at a time; it expires in 45 seconds. Requests are room- and media-scoped, and only the authenticated host can resolve them. Ordinary browser screen capture cannot programmatically manipulate another site's media player. Automatic remote control of compatible third-party players would require an explicitly authorized browser extension or integration; no such extension is included.
- Existing couple features and adaptive WebRTC video/audio routing are retained. New backend and isolated browser tests cover request permissions, stale requests, video-call geometry, camera controls and fullscreen behavior. These tests do not establish real-device streaming performance.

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
python tests/test_responsive.py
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
