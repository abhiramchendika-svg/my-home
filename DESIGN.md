# My Home: design notes

## Direction: "Ink & Sandstone"

A resident-service product for Indian gated communities: part hospitality brand, part dependable operations tool.

- **Materials:**
  - deep ink (`--ink-900 #121821`) for the welcome hero and app header
  - warm limestone paper (`--paper #f5f0e8`) for working surfaces
  - sandstone and terracotta as quiet material tones
- **One vivid accent:** marigold (`--marigold #ff6b1a`). It is used for primary actions and "your move" moments, and nothing else. As text on paper, the darker `--marigold-ink #b13d00` is used to keep AA contrast.
- **Type:**
  - **Fraunces** (editorial variable serif) for headlines and money totals.
  - **Instrument Sans** for interface text.
  - Both are OFL-licensed and **self-hosted** via `@fontsource-variable/*`, so there are no third-party font requests and the CSP stays `font-src 'self'`.
- **Composition:** hairline rules, numbered steps (01–04), small tracked eyebrow labels, and a calm paper/white working surface. Motion is limited to the landing page; operational screens only animate feedback (spinners, focus, hover).

### References (principles only, nothing copied)

- **Aman** (aman.com): restraint, a warm stone background, tiny tracked uppercase labels, and a single dark call-to-action.
- **Snøhetta** (snohetta.com): an oversized plain-language statement as the hero on a deep ink field, with minimal chrome.
- **teenage engineering** (teenage.engineering): a strict modular grid, hairline dividers and numbered modules.

## System

All tokens live in `src/app/globals.css`:

- **Tokens:** colour, type scale, spacing, radius, elevation and motion.
- **Components:** buttons (primary/ink/secondary/ghost/danger), badges with a status dot, the journey bar, spotlight, next-step card, SLA, tables that become cards on phones, tiles, numbered form steps, alerts, timeline, quote, empty/skeleton states, and the mobile tab bar.

Shared pieces:

| Component | What it does |
| --- | --- |
| `src/components/ui.tsx` | `StatusBadge`, `PriorityBadge`, `VerificationBadge`, `Journey`, `MiniJourney`, `Sla`, `RequestCard`, `EmptyState`, `BrandMark` |
| `src/components/Icon.tsx` | Inline stroke icon set; decorative by default, labelled when an icon is the only content of a control |
| `src/lib/domain.ts` | `JOURNEY_STAGES`/`journeyStage()` map the 13 workflow statuses onto six resident-facing stages; `asYourMove()` rephrases a next step as a direct instruction for the person who owns it |

## Screens

| Screen | What changed |
| --- | --- |
| Landing (`/`, new) | Ink hero with the particle figure; two calls to action (Sign in, See how it works); four benefits, four steps with an owner each, privacy-by-default band, roles, closing sign-in band. Every claim describes real behaviour. No counts, testimonials, partners or awards. Signed-in users are redirected to their home screen as before |
| Sign in | Split layout (ink art panel with the static figure on desktop); inline field validation; show/hide password; demo accounts as compact rows (development/staging only, as before) |
| App shell | Ink header, role navigation, notifications bell with count, account menu (change password, sign out). Phones: bottom tab bar for residents, providers and ops; a scrollable section strip for admins |
| Resident home | Time-of-day greeting; **spotlight** on the single most urgent "your move" item; grouped lists with progress bars |
| New request | Four numbered steps that tick off as completed; category tiles; inline errors (client + server), focus moved to the first problem; double-submit protection kept |
| Request detail | Journey bar; "what happens next / whose move" card with SLA; large quote total, earlier versions folded; provider card with verification; messages (yours tinted); visual timeline with role colours and event icons. On phones the action panel comes straight after the status |
| Provider home | Spotlight for a new offer, work in progress, or the next visit (flagged as overdue if its time has passed) |
| Operations queue | Desk KPIs; quick-view chips with counts; filters collapsible on phones; compact table with progress, SLA, owner of the next step; urgent/escalated row markers; rows become cards on phones |
| Admin | Attention spotlight from real data (failed notifications → escalations → unverified providers), otherwise an all-clear; existing management screens restyled through the shared system |

## Signature moment: particle scatter

`src/components/HomeParticles.tsx` (Canvas 2D, no dependency) with geometry in `src/lib/homeShape.ts`:

- **The animation:** about 400 particles (fewer than 230 on phones) drift in scattered, then ease into a home outline (roof, chimney, walls, door, windows, ground line). A dotted path leads from the door through four marigold nodes, matching the four steps listed beside it: request, quote, visit, resolved.
- **Interaction:** pointer movement gently scatters nearby particles, which spring back.
- **Accessibility:** the canvas is decorative (`aria-hidden`, `pointer-events: none`).
- **Layout:** the figure is placed away from the text. On desktop it's capped at 42% of the hero width; on phones it sits above the headline.
- **Performance:**
  - device-pixel ratio capped at 2
  - pauses when the hero scrolls off-screen (IntersectionObserver) or the tab is hidden
  - cleans up its observers and listeners on unmount
- **Fallback:** `src/components/HomeFigure.tsx` renders the finished composition as static SVG from the same geometry. It is server-rendered, so it shows before JavaScript and stays for `prefers-reduced-motion` (the animation never starts, and it stops if the setting changes mid-session). The sign-in page reuses it.
- **Reveal-on-scroll:** landing sections only hide after JavaScript has armed it, and never for reduced motion.

## Verified

- **Browser (dev and production builds):**
  - landing (animated, plus the static fallback by disabling the canvas)
  - sign-in
  - resident home, new request (validation and a real submission), request detail
  - provider home, operations queue
  - admin overview, members, providers
- **Widths:** desktop (1024 px) and phone (375 px).
- **Production build:** both fonts load under the CSP, the canvas runs, and the console shows no errors.
- **Keyboard:** the skip link comes first, and focus rings are visible.
- **Checks:** typecheck, lint, 57/57 tests, `npm audit` 0, production build.

## Not verified / limitations

- **`prefers-reduced-motion`:** the browser tool can't emulate it. The code path was reviewed and the fallback's rendering checked, but not with the OS setting itself.
- **Tablet widths (768–959 px)** weren't checked by screenshot. They use the phone hero composition and the desktop app layout.
- **Screen readers:** no screen-reader pass with NVDA or VoiceOver.
- **Contrast:** colour contrast was chosen against AA targets, but not measured with a tool.
- **CSP:** scripts still need `'unsafe-inline'`, because Next.js inlines bootstrap scripts without nonce middleware.
