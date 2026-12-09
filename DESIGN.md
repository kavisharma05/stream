# TwoSeats v11 — Studio design and implementation audit

## Scope

Full v10 Resilience Edition ZIP is the base. The server, wire protocol, WebRTC negotiation, audio routing and synchronization algorithms are retained, rather than risk regressions in media for a UI redesign. This is an Apple-inspired visual direction, not an Apple product or claim of Apple Human Interface Guidelines compliance. No new runtime dependencies or external font downloads were added.

## Modern Web Guidance applied

Reference repository: [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance). The relevant source guides were retrieved directly through GitHub, not through the npm CLI. The following is a targeted application of the guidance, not a claim of comprehensive compliance.

| Source guide | Implementation |
| --- | --- |
| [Content first, noise reduction](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/user-experience/content-first-noise-reduction.md) | Compact source setup; user-controlled source and companion visibility; native details for technical information; no blocking promotional overlays. |
| [Form factor adaptation](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/user-experience/form-factor-adaptation.md) | Responsive components, safe areas, pointer-specific camera controls, visible mobile controls, labels for icon buttons. |
| [Responsive design](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/css/responsive-design.md) | Container queries with media-query fallbacks, dynamic viewport units, fluid typography, reserved media aspect ratio, width-aware companion panel. |
| [Design token reactivity](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/css/design-token-reactivity.md) | Shared CSS custom properties for surfaces, semantic colors, target sizing and spacing; ordinary selectors for essential states rather than unsupported style-query requirements. |
| [Respect OS text scale](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/accessibility/respect-os-text-scale.md) | Text-scale meta opt-in, relative sizes, wrapping and 200% root-font reflow test. Actual OS Dynamic Type behavior needs device testing. |
| [Accessible error announcement](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/accessibility/accessible-error-announcement.md) | Native constraint validation, :user-invalid styling, synchronized aria-invalid on interaction; existing status messages for server errors. |
| [Toolbar](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/ui-components/toolbar.md) | Related controls grouped with accessible names; ordinary native tab navigation retained instead of introducing a composite ARIA toolbar and roving tabindex for mixed sliders/buttons. |
| [Motion](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/ui-behaviors/motion.md) | Short opacity/transform effects only when motion is allowed; static reaction feedback under reduced motion; no large moving video-stage transitions. |

## Widescreen layout strategy

At a default root font size, the room uses a two-column grid from 1280 CSS pixels. The left column is flexible; the companion is bounded to readable widths and can scroll separately. The shell is centered at a maximum width of 2560 CSS pixels, intentionally avoiding extreme edge-to-edge UI on ultrawide monitors. The video itself uses object-fit: contain (never stretches). Hide the source or companion to reclaim space, or enter immersive fullscreen. On narrow displays the layout becomes a single column, and side cameras stack below the stage rather than squeezing the movie. Portrait call mode stacks equal tiles; wider viewports split them.

## Verification

- `node --check static/app.js`: passed.
- `python -m unittest discover -s tests -p test_sync.py -v`: 9/9 passed.
- `python tests/test_cinema.py`: 3/3 isolated Chromium sizes passed (1440×900, 390×844, 320×700). Covers fullscreen, reaction dragging, media routing with synthetic media, privacy controls and playback request workflow.
- `python tests/test_responsive.py`: 9/9 isolated Chromium sizes passed (320×700, 390×844, 768×1024, 844×390, 1280×720, 1440×900, 1920×1080, 2560×1440, 3440×1440). Covers layout selection, source and companion toggles, basic validation, equal call tiles, nonoverlapping side layout, no horizontal document overflow, 200% simulated root-font reflow.
- `python tests/browser_test.py`: attempted; blocked at localhost navigation with `net::ERR_BLOCKED_BY_ADMINISTRATOR`. This is not a successful end-to-end test. CI retains it for an environment that permits localhost connections.

Remaining: live physical-device testing, Safari/Firefox interoperability, actual OS accessibility scaling and screen-reader testing, real media latency and TURN testing, and Core Web Vitals on a deployed instance. The layout tests do not prove latency improvements or complete accessibility conformance. Existing v10 infrastructure guidance and risks remain in ENGINEERING.md.
