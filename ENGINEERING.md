# TwoSeats v10 engineering review

## Scope and decisions

Base: complete TwoSeats v9 Call & Playback Edition. Retained Python/aiohttp and native browser JavaScript/WebRTC, all couple features, synchronized URL mode, browser capture mode, camera privacy controls and call-only mode. No unnecessary framework rewrite and no claim of certified enterprise readiness. The server coordinates rooms and signaling; media remains on the peer-to-peer/relay path. External tab control remains a host-confirmed request, not an automatic browser remote control.

## Findings and changes

| Priority | v9 issue | v10 remediation | Verification |
|---|---|---|---|
| P0 | Socket writes under the room lock could stall the healthy participant | Bounded per-socket FIFO, independent writers, telemetry shedding, slow-socket disconnect | Deliberately blocked fake socket test |
| P0 | Same-identity socket replacement could leave remote browser on old RTCPeerConnection | Room topology generations, deterministic offerer, stale message rejection, coordinated reset | Backend replacement + browser stale-generation tests |
| P0 | Unvalidated signaling dictionaries/nonstandard JSON forwarded | Typed signal validation, finite JSON, bounded candidates, inbound budget | Malformed signal regression |
| P1 | Playback time uses adjustable wall clocks | Monotonic epoch anchor on both ends, initial state clock seed, RTT-based offset | Simulated wall-clock change test |
| P1 | Repeated corrective seeks can repeatedly invalidate buffers | Rate-limited hard correction and existing small rate correction | Existing sync tests; real player regression still required |
| P1 | Auto profile starts at maximum share cap | Start mid-tier; raise gradually; lower on sustained loss, reduced available bandwidth or RTT inflation | Isolated adaptation tests |
| P1 | Quality and device operations can queue repeatedly | Coalesced sender reconciliation and peer ownership guards | Syntax and isolated checks; full negotiation test pending |
| P1 | Blocked sound repeatedly retried from state events | Gesture-driven retry and skip already-playing outputs | Isolated media route checks |
| P1 | Server RTT confused with media path delay | Selected ICE path, relay classification, media RTT and measured receive buffer | Synthetic stats UI tests |
| P2 | Frequent unconditional playback and layout rendering | Separate correction/render loops, no recurring fullscreen layout reflow | Desktop/mobile browser suite |
| P2 | Capture button offered on browsers without capture support | Disable unavailable host capture and explain alternative | Isolated browser tests; real devices pending |

## Production topology and operating requirements

Use a single always-on HTTPS signaling service. Do not run multiple worker processes or instances with the current process-local room store. Provision a TURN relay close to viewers, allow UDP and a TLS/TCP fallback, and configure `TURN_URLS` with provider-supported endpoints plus time-limited `TURN_SECRET` or credentials. TURN is not bundled or deployed. Avoid a relay geographically distant from both viewers; prefer direct UDP when possible. Set `CREATE_ROOM_PASSWORD` on exposed installations; use an upstream rate limiter and monitor room creation/connection errors. Rotate TURN secrets and restrict relay abuse/quotas. Room history and credentials are ephemeral and disappear when the signaling service restarts. Chat is TLS-protected in transit but not end-to-end encrypted. There is no recording functionality.

If scaling beyond a private couple deployment, introduce durable room state/TTL, authenticated membership and invite lifecycle, distributed signaling, replay-safe message IDs and acknowledgments, structured observability, load tests, security review, redundancy and operational incident handling. These are not implemented by this version. No live TURN service, persistence, distributed infrastructure, or availability SLA is provided.

## Latency budget and validation

Capture, encode, transport, jitter buffer, decode and display each contribute to perceived delay. Direct synchronized URLs avoid retransmitting a captured movie; each device buffers its own source while coordinating playhead. Host screen share incurs unavoidable encode/network/decode costs. Browser engines may ignore QoS hints and some stats; jitter buffers are managed by the browser. The app must never claim zero latency from signaling RTT alone. Audio/video skew is not the same as network RTT or video playhead drift.

Suggested acceptance gates (targets, NOT measured results):

- On a stable nearby direct-UDP connection, aim for <250 ms median glass-to-glass call latency and <500 ms p95, measured using a filmed shared timer or synchronized timecode; report actual p50/p95 separately by device and path. These targets may be unrealistic on distant/congested networks.
- In direct URL mode, aim for <500 ms playhead difference after startup and recovery; verify play, pause, seek and buffering from both browsers using same seekable content.
- Measure A/V skew using a clap or simultaneous test flash/beep, and record freezes, dropped frames and audio gaps. Test with camera + microphone + captured tab audio simultaneously.
- Test direct UDP, forced TURN UDP, TURN TLS/TCP, restricted NAT/firewall, Wi-Fi/mobile handoff, 1–5% packet loss, bandwidth drops, elevated RTT/jitter, page reload and reconnect, repeated camera/mic toggles and tab capture audio unavailable.
- Verify Chrome and Edge hosting, Safari/iOS and Android guest playback, permission denial, backgrounding, fullscreen, screen rotation, audio route changes, autoplay recovery and battery/thermal behavior.
- Run a 60–120 minute two-device soak test with synchronized timestamped observations; verify memory growth, sustained bitrate adaptation, connection recovery, reaction/chat delivery and no ghost capture after leaving.

## Local and CI verification

```sh
python -m pip install -r requirements-dev.txt
python -m playwright install chromium
node --check static/app.js
python -m unittest discover -s tests -p test_sync.py -v
python tests/test_cinema.py
python tests/browser_test.py  # needs ffmpeg and a browser allowed to navigate localhost
```

The authoring environment blocked Chromium navigation to the local HTTP server (`ERR_BLOCKED_BY_ADMINISTRATOR`); this is an environment constraint, not evidence that deployed streaming works or fails. CI retains the full test. Validate deployment on two physical devices before relying on it. See MDN WebRTC session lifetime, RTCRtpSender.setParameters and W3C WebRTC for browser-managed recovery and media controls:
- https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Session_lifetime
- https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpSender/setParameters
- https://www.w3.org/TR/webrtc/
