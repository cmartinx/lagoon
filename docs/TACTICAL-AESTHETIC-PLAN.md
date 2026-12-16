# Tactical Aesthetic Plan (Phase 3)

Master plan for evolving LAGOON into a cohesive tactical HUD aesthetic (Splinter Cell / Halo / ops terminal) while preserving readability and map primacy.

## Design Goals

- Keep map as primary visual surface.
- Make chrome feel instrument-grade, not consumer app.
- Use restrained motion and glow for signal, not decoration.
- Keep interaction feedback immediate and tactical.

## Priority Legend

- `P0`: Immediate impact, should ship first.
- `P1`: Important follow-up, strong quality gain.
- `P2`: Polish and flavor.

## Color System

### Target tactical palette

- Base background: `#0a0a0f`.
- Secondary background: `#111118`.
- Primary UI accent: `#06b6d4` (cyan).
- Bright active cyan: `#22d3ee`.
- Warning amber: `#f59e0b`.
- Critical red: `#ef4444`.
- Nominal green: `#22c55e`.
- Muted text white: `rgba(255,255,255,0.55)`.

### Apply map

| Component file | Change | Expected visual result | Priority |
|---|---|---|---|
| `/Users/chris/Desktop/Lagoon/app/globals.css` | Consolidate to one authoritative token set in `:root`; remove ad-hoc color literals where token equivalent exists. | Cleaner, predictable color behavior across all surfaces. | P0 |
| `/Users/chris/Desktop/Lagoon/components/map/layers/*.tsx` | Normalize data layer colors to tokenized palette mapping per risk tier (critical/warning/info/context). | Cross-layer coherence; no random hue drift. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx` | Keep labels muted cyan and values bright cyan; preserve flash-on-update white. | Readable tactical telemetry line in header. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/AlertTicker.tsx` + `globals.css` | Keep ticker readable (`~0.8`), severity dot colors strict red/amber/cyan only. | Ambient intel line is legible at a glance. | P0 |

## Typography

### Font system

- Primary data/UI font: JetBrains Mono (already configured as `--font-data`).
- Minimize proportional font usage in chrome.
- Use uppercase + tracked labels for HUD-like scaffolding.

| Component file | Change | Expected visual result | Priority |
|---|---|---|---|
| `/Users/chris/Desktop/Lagoon/app/globals.css` | Add explicit typography scale tokens for `9/10/11/12px` tactical text sizes and tracking presets. | Consistent typography rhythm. | P1 |
| `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx` | Enforce: logo 14px bold, telemetry/actions 10px, stats 10px with 0.02em tracking. | Header clarity without bulk. | P0 |
| `/Users/chris/Desktop/Lagoon/components/map/CompassBar.tsx` + `globals.css` | Keep monospace 9px for compass labels and 11px for center marker. | HUD-glass compass feel. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/ContentPanel.tsx` | Standardize panel headings to 10px uppercase tracked mono. | Panel family consistency. | P1 |

## Borders and Frames

### Tactical framing strategy

- Default to hard edges.
- Use corner brackets instead of rounded cards for primary chrome.
- Use thin cyan rule lines to separate major bands.

| Component file | Change | Expected visual result | Priority |
|---|---|---|---|
| `/Users/chris/Desktop/Lagoon/app/globals.css` | Keep `.tactical-frame` as base; add variant sizes (`sm`, `md`) for bracket length and opacity. | Scalable bracket language across UI. | P1 |
| `/Users/chris/Desktop/Lagoon/components/map/controls/LayerToolbar.tsx` | Apply active category bracket accent only to selected button, keep inactive flat. | Clear selection state without heavy blocks. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx` | Keep single thin rule below header (`border-cyan-500/30`), remove any extra heavy separators. | Clean separation from map. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/AlertTicker.tsx` | Add top edge rule and subtle bracket treatment only around ticker shell edges. | Ticker feels integrated, not floating widget. | P1 |
| `/Users/chris/Desktop/Lagoon/components/layout/ContentPanel.tsx` | Replace rounded internal controls with square/bracket style consistently. | Unified panel language. | P1 |

## Animations to Add / Refine

| Component file | CSS/JSX change | Expected visual result | Priority |
|---|---|---|---|
| `/Users/chris/Desktop/Lagoon/app/globals.css` (`.scan-lines::after`) | Keep scan lines at very low alpha (`0.015–0.02`), tune by display tests. | Subconscious CRT texture, no readability penalty. | P1 |
| `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` + `globals.css` (`.map-grid-overlay`) | Keep low-zoom grid only; interpolate opacity smoothly as zoom approaches 8. | Tactical geospatial mesh that disappears during close analysis. | P1 |
| `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Stagger pulse phase per marker class (fire/quake/conflict/camera) with different frequencies. | Data feels alive without synchronized blinking. | P1 |
| `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Keep hover scale/glow and click ring; add reduce-motion guard around all pulses. | Crisp interaction feedback, accessible behavior. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx` | Preserve number-update flash (500ms) and add subtle easing back to base cyan. | Telemetry updates are noticeable but not noisy. | P0 |
| `/Users/chris/Desktop/Lagoon/components/layout/ContentPanel.tsx` | Keep 200/300ms out/in overlap and normalize all content panel transitions to same timing curve. | Seamless panel swapping. | P1 |
| `/Users/chris/Desktop/Lagoon/components/panels/AIBrief.tsx` | Optional teletype reveal for newly updated brief lines (fast, <=250ms). | Tactical briefing flavor without delay. | P2 |
| `/Users/chris/Desktop/Lagoon/components/layout/TacticalOverlays.tsx` | Add subtle viewport vignette class toggle for normal mode (lighter than thermal). | Framed terminal look with focused center. | P2 |
| `/Users/chris/Desktop/Lagoon/components/globe/GlobeLoadingScreen.tsx` | Add short boot sequence state progression (2-3 lines max) before loader completion. | High-polish startup identity. | P2 |

## Sound Design (Optional, list only)

- Soft click tick for button toggles.
- Short low-volume hover chirp for high-value markers only.
- Single-tone warning chime for Canary yellow/orange transitions.
- Dual-tone alert for Canary red.
- Subtle panel open/close servo-like micro sound.

## Elements to Add

| Component file | What to add | Expected visual result | Priority |
|---|---|---|---|
| `/Users/chris/Desktop/Lagoon/components/layout/TacticalOverlays.tsx` | Very subtle center crosshair (20% opacity), disabled on mobile. | Spatial focus cue for map interaction. | P1 |
| `/Users/chris/Desktop/Lagoon/app/page.tsx` + `globals.css` | Viewport corner frame brackets (outside header/map bounds). | Full-screen tactical framing. | P1 |
| `/Users/chris/Desktop/Lagoon/components/panels/CanaryCompact.tsx` | Micro-activity line or tiny sparkline near score in expanded state. | Better immediate trend sense. | P2 |
| `/Users/chris/Desktop/Lagoon/components/layout/AlertTicker.tsx` | Optional ultra-subtle side gutter data-stream strip (hex/binary), low alpha and slow speed. | Terminal-like data ambience without clutter. | P2 |

## Elements to Remove / Reduce

| Component file | What to reduce/remove | Expected visual result | Priority |
|---|---|---|---|
| `/Users/chris/Desktop/Lagoon/app/globals.css` | Remove duplicate `.kill-feed` and `.kill-feed-item` definitions; keep one canonical block. | Fewer style collisions and predictable layout. | P0 |
| `/Users/chris/Desktop/Lagoon/app/globals.css` | Remove unused legacy style blocks not on active path (`.ops-picture`, `.intel-modal*`) after migration verification. | Lower CSS complexity and fewer accidental regressions. | P1 |
| `/Users/chris/Desktop/Lagoon/components/globe/GlobeOverlayUI.tsx` | Reduce subtitle/legend prominence when globe is in passive orbit. | Cleaner globe hero composition. | P2 |
| `/Users/chris/Desktop/Lagoon/components/layout/ContentPanel.tsx` | Remove rounded hover affordances from close/actions, keep square tactical controls only. | Eliminates material-design feel. | P1 |

## Component-Specific Implementation Queue

### P0

1. `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx`
2. `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx`
3. `/Users/chris/Desktop/Lagoon/components/map/CompassBar.tsx`
4. `/Users/chris/Desktop/Lagoon/components/layout/AlertTicker.tsx`
5. `/Users/chris/Desktop/Lagoon/app/globals.css` (dedupe + core token cleanup)

### P1

1. `/Users/chris/Desktop/Lagoon/components/map/controls/LayerToolbar.tsx`
2. `/Users/chris/Desktop/Lagoon/components/layout/ContentPanel.tsx`
3. `/Users/chris/Desktop/Lagoon/components/layout/TacticalOverlays.tsx`
4. `/Users/chris/Desktop/Lagoon/components/map/layers/*.tsx`

### P2

1. `/Users/chris/Desktop/Lagoon/components/globe/GlobeLoadingScreen.tsx`
2. `/Users/chris/Desktop/Lagoon/components/panels/AIBrief.tsx`
3. `/Users/chris/Desktop/Lagoon/components/globe/GlobeOverlayUI.tsx`

## Implementation Notes

- Preserve existing reduced-motion behavior and extend it to any new animation.
- Keep mobile overrides explicit; avoid desktop tactical effects that degrade tap UX.
- Validate legibility on low-contrast displays before shipping scan-line/vignette changes.
- Prefer design-token usage (`:root` variables) over hardcoded hex values in components.

