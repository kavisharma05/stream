# TwoSeats v12 — Network resilience audit

Base: v11 Studio Edition plus the subsequently delivered fullscreen shared-tab control CSS fix. This is a targeted media and playback update; no visual redesign, new dependencies, external media service, or deployment changes.

## Findings and remediations

| Priority | v11 bottleneck | v12 change |
|---|---|---|
| P0 | Movie-only adaptation ignored the combined uplink cost of camera, microphone and movie audio; fixed camera ceiling in call-only mode | One budget per sending peer with 25% estimated headroom, prioritizing speech and movie audio, then camera and movie video. Both peers adapt independently. |
| P0 | HD, balanced and low-bandwidth presets bypassed automatic adaptation | All presets are upper limits, never fixed bitrate promises. |
| P0 | Lowest movie tier still demanded 900 kb/s even when the connection had far less capacity | Eight budget tiers, down to 75 kb/s and lower measured caps. Video resolution/frame rate/bitrate reduce; in extreme conditions video encoding suspends without closing the room or stopping the local camera capture. Audio retains best-effort minimums. Video resumes automatically. |
| P1 | Sudden capacity changes could take multiple seconds to reduce demand; recovery could oscillate | Immediate cap reduction based on estimates, severe loss/queue-delay reductions, two-sample ordinary tier drops, five-sample tier increases. CPU-limited outbound video can trigger reductions. Missing capacity estimates are handled conservatively. |
| P1 | Repeated sender parameter updates could burden negotiation/encoders | Cache successful configurations per track and sender; discard cache on new SDP; preserve browser-managed congestion control and retry without optional priority hints if rejected. |
| P1 | HLS downloads compete with voice and camera traffic | Conservative HLS.js initial bandwidth estimate and ABR headroom; temporary rendition caps when received media loss/jitter persists during a voice call. Uncaps after healthy samples. Native HLS, YouTube and nonadaptive MP4 do not expose equivalent controls here. |
| P1 | Every state revision could bypass hard-seek throttling, including buffering transitions | Explicit seek serial distinguishes user seeks from ordinary state changes. Native player can escape a stalled position on a user seek even if not yet ready; waits for seek/buffer readiness. |
| P1 | Repeated autoplay events could stack promises for the same media stream | Coalesce pending automatic audio playback calls; preserve user-gesture retries. |
| P2 | Foreground/background watchdog could reconnect prematurely; visibility ping used wall-clock timestamp | Longer watchdog grace (30s visible, 90s hidden) and monotonic visibility ping. Browser/server heartbeat remains authoritative. |
| P2 | No indication when the app suspended encoding for network protection | Quality targets shown in settings; confirmed encoding state is sent as bounded telemetry. Receiver shows a small temporary movie notice and camera avatar/status. The v11 fullscreen shared-tab control hiding fix is preserved. |

## Policy details and limitations

The browser's selected ICE candidate pair may report available outgoing bitrate. This is an estimate for RTP transport, not an internet speed test or combined HTTP + WebRTC capacity. The policy reserves 25% before assigning caps. An initial 900 kb/s media budget avoids aggressively starting all streams; high quality rises one tier per five healthy two-second samples. A sudden bandwidth loss immediately lowers the numeric cap. Very low bandwidth retains best-effort audio minimums (16 kb/s speech, 24 kb/s movie audio), which can exceed the estimate if even those minima cannot fit. The browser's native congestion controller still governs actual transmission. No code can maintain high-quality video or even audio on a link that has insufficient capacity. Camera capture stays local when RTP video pauses. Browser support for encoding parameters/priority varies; optional hints can be ignored. CPU limitation is an aggregate outbound signal, not a hardware benchmark. HLS caps use aggregate local inbound RTP loss/jitter as a proxy for voice contention, not definitive proof of a voice-specific problem. A direct MP4 is generally not adaptive; choose a lower-bitrate file or a multi-rendition HLS source. External tab capture remains limited by browser support, content restrictions, source decoding, and host upload capacity.

Reference: https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpSender/setParameters ; https://hlsjs.video-dev.org/api-docs/hls.js.hls

## Verification performed

- Node JavaScript syntax check.
- 9 aiohttp backend regression tests, including seek serial and bounded telemetry validation.
- 960 synthetic bandwidth/preset/track combinations, including tiny-budget audio exceptions; policy recovery, loss/queue/CPU pressure, unknown estimates.
- Fake sender tests for optional-hint fallback, parameter deduplication and reactivation; native Chromium sender suspension/reactivation after SDP negotiation (not a WAN transmission test).
- 3 existing fullscreen/media-routing/UI test sizes and 9 responsive layouts (320px to 3440px, simulated enlarged text). Added explicit fullscreen shared-controls visibility regression.
- Full browser-to-local-server test attempted, failed at navigation with ERR_BLOCKED_BY_ADMINISTRATOR. No full two-browser media test, physical device, network shaping, TURN, Safari/Firefox, external tab capture, real-world latency or soak test completed in this environment.

## Deployment and next acceptance gates

Deploy the four production files together (`server.py`, `static/app.js`, `static/index.html`, `static/style.css`). Also add the updated tests and workflow to maintain CI. Refresh both clients, create a fresh room. Retain your Render environment configuration. Ensure TURN is configured and geographically close to both participants; use UDP where possible with TCP/TLS fallback. Use direct synchronized HLS instead of tab capture when feasible; it avoids retransmitting the movie through the host's uplink. Monitor both peers' actual media RTT, frame rate, packet loss, receive-buffer delay and source quality (do not interpret bitrate cap or server RTT as end-to-end latency).

Before claiming production stability, test both camera/mic tracks and shared movie audio/video concurrently over two physical devices: 10/5/2/1/0.5 Mbps directional constraints, asymmetric link, 1–10% packet loss, high RTT, Wi-Fi to mobile handoff, direct UDP and forced TURN, Safari/iOS, 60–120 min soak, and audio/video skew using timecoded test media. Record freezes, audio gaps, reconnect duration, CPU and actual received resolution, and whether recovery is acceptable. Remaining infrastructure limitations are in ENGINEERING.md. No TURN infrastructure provisioned or GitHub push performed.
