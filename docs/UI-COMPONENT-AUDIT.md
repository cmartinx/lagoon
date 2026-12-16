# UI Component Audit (Phase 1)

Audit scope: `/Users/chris/Desktop/Lagoon`  
Date: 2026-03-03

## Step 2: Visual Layers (Back to Front)

### Map Mode

| Order | Layer | Source | z-index / render order | Opacity |
|---|---|---|---|---|
| 1 | Mapbox basemap tiles (`dark-v11`) | `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Mapbox canvas base | Style-driven (opaque) |
| 2 | Mapbox data layer: `earthquake-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/EarthquakeLayer.tsx` | Mapbox layer order #1 | `circle-opacity` 0.86 (hover 1) |
| 3 | Mapbox data layer: `fire-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/FireHotspotLayer.tsx` | Mapbox layer order #2 | `circle-opacity` 0.72 (hover 0.95) |
| 4 | Mapbox data layer: `conflict-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/ConflictLayer.tsx` | Mapbox layer order #3 | `circle-opacity` 0.82 (hover 1) |
| 5 | Mapbox data layer: `flight-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/FlightLayer.tsx` | Mapbox layer order #4 | 0.8 |
| 6 | Mapbox data layer: `maritime-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/MaritimeLayer.tsx` | Mapbox layer order #5 | 0.78 |
| 7 | Mapbox data layer: `volcano-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/VolcanoLayer.tsx` | Mapbox layer order #7 | 0.85 |
| 8 | Mapbox data layer: `jamming-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/JammingLayer.tsx` | Mapbox layer order #8 | 0.45 |
| 9 | Mapbox data layer: `weather-alert-layer` (fill polygons) | `/Users/chris/Desktop/Lagoon/components/map/layers/WeatherAlertLayer.tsx` | Mapbox layer order #9 | `fill-opacity` 0.2 |
| 10 | Mapbox data layer: `aqi-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/AqiLayer.tsx` | Mapbox layer order #10 | 0.82 |
| 11 | Mapbox data layer: `radiation-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/RadiationLayer.tsx` | Mapbox layer order #11 | 0.86 |
| 12 | Mapbox data layer: `scanner-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/ScannerLayer.tsx` | Mapbox layer order #12 | 0.85 |
| 13 | Mapbox data layer: `flood-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/FloodLayer.tsx` | Mapbox layer order #13 | 0.8 |
| 14 | Mapbox data layer: `power-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/PowerLayer.tsx` | Mapbox layer order #14 | 0.8 |
| 15 | Mapbox data layer: `news-event-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/NewsEventLayer.tsx` | Mapbox layer order #15 | 0.6 |
| 16 | Mapbox data layer: `travel-advisory-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/TravelAdvisoryLayer.tsx` | Mapbox layer order #16 | 0.7 |
| 17 | Mapbox infra layers: `bases-layer`, `cables-layer`, `nuclear-layer`, `pipelines-layer` | `/Users/chris/Desktop/Lagoon/components/map/layers/InfrastructureLayer.tsx` | Mapbox layer order #17-20 | 0.8 / 0.35 / 0.9 / 0.28 |
| 18 | Camera cluster layers (`camera-clusters`, `camera-cluster-count`, `camera-layer`) | `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Added after mapLayerConfigs | 0.5 clusters, 0.5 unclustered (hover 1) |
| 19 | Satellite raster layer (`satellite-raster-layer`) | `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Added after camera layers | `raster-opacity` 0.68 |
| 20 | Military grid map layer (`military-grid-lines`) | `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Added after satellite | `line-opacity` from color alpha (`rgba(...,0.06)`) |
| 21 | Radar raster layer (`rainviewer-radar-layer`) | `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | Added last in Mapbox stack | `raster-opacity` 0.55 |
| 22 | DOM overlay: map grid | `/Users/chris/Desktop/Lagoon/app/globals.css` `.map-grid-overlay` | `z-index: 1` | dynamic `style.opacity` (0..1) |
| 23 | DOM map status banners (error/offline) | `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` | `z-30` / `z-20` | panel backgrounds 0.7 / 0.15 |
| 24 | Compass bar | `/Users/chris/Desktop/Lagoon/app/globals.css` `.compass-bar` | `z-index: 120` | default 0.3, hover 0.6 |
| 25 | Coordinate display | `/Users/chris/Desktop/Lagoon/app/globals.css` `.coord-display` | `z-index: 120` | text alpha 0.4, bg alpha 0.6 |
| 26 | Thermal HUD | `/Users/chris/Desktop/Lagoon/app/globals.css` `.thermal-hud` | `z-index: 140` | text alpha 0.55 |
| 27 | Threat edge pips | `/Users/chris/Desktop/Lagoon/app/globals.css` `.threat-pips-container` | `z-index: 150` | arrows pulse; label bg 0.7 |
| 28 | Motion tracker | `/Users/chris/Desktop/Lagoon/app/globals.css` `.motion-tracker` | `z-index: 200` | hidden 0, visible 1 |
| 29 | Kill feed | `/Users/chris/Desktop/Lagoon/app/globals.css` `.kill-feed` | `z-index: 200` | item bg 0.85 |
| 30 | Header bar | `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx` | `z-40` | `bg-black/80` |
| 31 | News ticker | `/Users/chris/Desktop/Lagoon/app/globals.css` `.news-ticker` | `z-index: 300` | 0.8 (hover 0.85) |
| 32 | Audio player | `/Users/chris/Desktop/Lagoon/app/globals.css` `.audio-player` | `z-index: 350` | bg 0.9 |
| 33 | Category toolbar | `/Users/chris/Desktop/Lagoon/app/globals.css` `.layer-toolbar` | `z-index: 400` | bg 0.85 |
| 34 | Content panel shell (news/search/intel/ops) | `/Users/chris/Desktop/Lagoon/app/globals.css` `.content-panel` | `z-index: 500` | bg 0.92 |
| 35 | Keyboard shortcuts overlay | `/Users/chris/Desktop/Lagoon/components/layout/KeyboardHelpOverlay.tsx` | `z-[550]` | backdrop 0.6 |
| 36 | Canary compact/expanded | `/Users/chris/Desktop/Lagoon/app/globals.css` `.canary-*` | `z-index: 600` | bg 0.82 / 0.92 |
| 37 | Tactical global overlays (`scan-line`, `crt-vignette`, `crt-lines`, `scan-lines::after`) | `/Users/chris/Desktop/Lagoon/components/layout/TacticalOverlays.tsx` + css | `z-index: 9996-9999` | subtle overlays (0.02-0.35) |
| 38 | Onboarding tooltip | `/Users/chris/Desktop/Lagoon/app/globals.css` `.onboarding-tooltip` | `z-index: 9999` | bg 0.95 |

### Globe Mode

| Order | Layer | Source | z-index / render order | Opacity |
|---|---|---|---|---|
| 1 | Globe canvas | `/Users/chris/Desktop/Lagoon/components/globe/GlobeView.tsx` | base in globe shell | dynamic (`flyFrame.globeOpacity`) |
| 2 | Globe overlay UI (brand, hint, legend, enter button) | `/Users/chris/Desktop/Lagoon/app/globals.css` `.globe-overlay-ui` | `z-index: 710` | hint animates 0↔1 |
| 3 | Globe hover label | `/Users/chris/Desktop/Lagoon/app/globals.css` `.globe-hover-label` | `z-index: 715` | bg 0.9 |
| 4 | Camera feed viewer modal | `/Users/chris/Desktop/Lagoon/app/globals.css` `.camera-feed-viewer` | `z-index: 720` | dynamic opacity prop |
| 5 | Globe loader | `/Users/chris/Desktop/Lagoon/app/globals.css` `.globe-loader` | `z-index: 10000` | fades to 0 when loaded |

### Shell-Level Ordering

| Layer shell | Source | z-index |
|---|---|---|
| Globe shell | `/Users/chris/Desktop/Lagoon/app/page.tsx` | `z-20` |
| Map shell | `/Users/chris/Desktop/Lagoon/app/page.tsx` | `z-10` |

## Step 3: CSS / Styling File Catalog

### Global + framework styling files

- `/Users/chris/Desktop/Lagoon/app/globals.css`
- `/Users/chris/Desktop/Lagoon/tailwind.config.ts`
- `/Users/chris/Desktop/Lagoon/app/layout.tsx` imports:
- `mapbox-gl/dist/mapbox-gl.css`
- `./globals.css`

### CSS Modules

- None found (`*.module.css` not present in `app/`, `components/`, `lib/`, `hooks/`).

### styled-components / Emotion / CSS-in-JS frameworks

- None found (`styled-components`, `@emotion`, `styled(`, `createGlobalStyle`, etc.).

### Inline style usage (`style={{...}}`)

- `/Users/chris/Desktop/Lagoon/app/page.tsx`
- `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx`
- `/Users/chris/Desktop/Lagoon/components/map/CompassBar.tsx`
- `/Users/chris/Desktop/Lagoon/components/map/ThreatPips.tsx`
- `/Users/chris/Desktop/Lagoon/components/globe/GlobeView.tsx`
- `/Users/chris/Desktop/Lagoon/components/globe/CameraFeedViewer.tsx`
- `/Users/chris/Desktop/Lagoon/components/globe/GlobeLoadingScreen.tsx`
- `/Users/chris/Desktop/Lagoon/components/panels/PredictionMarkets.tsx`
- `/Users/chris/Desktop/Lagoon/app/icon.tsx`
- `/Users/chris/Desktop/Lagoon/app/opengraph-image.tsx`

### Conflicts / duplicates / potential dead styles

- Duplicate selector blocks:
- `.kill-feed` declared at lines ~459 and ~1660 in `globals.css`.
- `.kill-feed-item` declared at lines ~473 and ~1668 in `globals.css`.
- Legacy style groups likely not on current dashboard path:
- `.ops-picture` and related styles (current dashboard uses `.content-panel` + `OpsPictureContent`).
- `.intel-modal*` styles (current map click path uses `ContentPanel` + `IntelFileContent`).
- Components present but not mounted in current `app/page.tsx` path:
- `/Users/chris/Desktop/Lagoon/components/layout/PanelContainer.tsx`
- `/Users/chris/Desktop/Lagoon/components/layout/Sidebar.tsx`
- `/Users/chris/Desktop/Lagoon/components/map/controls/RegionPresets.tsx`
- `/Users/chris/Desktop/Lagoon/components/map/controls/LayerToggle.tsx`
- `/Users/chris/Desktop/Lagoon/components/BootSequence.tsx`

## Step 4: Current Color Palette (Extracted)

### Background colors (literal)

`#000`, `#000008`, `#06b6d4`, `#0a0a0f`, `#0a120a`, `#0d0d14`, `#0d1a0d`, `#0f172a`, `#0f1c0f`, `#111118`, `#122212`, `#15803d`, `#16161f`, `#1c1c28`, `#1e1e2a`.

### Text colors (literal)

`#22c55e`, `#22d3ee`, `#3b82f6`, `#4ade80`, `#52525b`, `#8b5cf6`, `#a1a1aa`, `#a5f3fc`, `#dbeafe`, `#e2e8f0`, `#e4e4e7`, `#fca5a5`, `#fde68a`.

### Border / line colors (literal)

`#1f2937`, `#38bdf8`, `#64748b`, `#6b7280`, `#713f12`, `#94a3b8`, `#a78bfa`.

### Data dot / alert colors (literal)

`#22c55e`, `#7f1d1d`, `#a855f7`, `#dc2626`, `#eab308`, `#ef4444`, `#f59e0b`, `#f97316`, `#facc15`, `#ff6b35`.

### RGBA/RGB opacity colors (unique extracted set)

`rgba(0, 0, 0, 0.02)`, `rgba(0, 0, 0, 0.03)`, `rgba(0, 0, 0, 0.3)`, `rgba(0, 0, 0, 0.35)`, `rgba(0, 0, 0, 0.42)`, `rgba(0, 0, 0, 0.7)`, `rgba(0, 0, 0, 0.9)`, `rgba(0, 0, 0, 0.95)`, `rgba(10, 10, 15, 0.35)`, `rgba(10, 10, 15, 0.6)`, `rgba(10, 10, 15, 0.78)`, `rgba(10, 10, 15, 0.8)`, `rgba(10, 10, 15, 0.82)`, `rgba(10, 10, 15, 0.85)`, `rgba(10, 10, 15, 0.9)`, `rgba(10, 10, 15, 0.92)`, `rgba(10, 10, 15, 0.95)`, `rgba(103, 232, 249, 0.5)`, `rgba(103, 232, 249, 0.8)`, `rgba(125, 211, 252, 0.82)`, `rgba(125, 211, 252, 0.9)`, `rgba(13, 26, 13, 0.8)`, `rgba(148, 163, 184, 0.92)`, `rgba(16, 16, 31, 0.75)`, `rgba(161, 161, 170, 0.35)`, `rgba(186, 230, 253, 0.72)`, `rgba(22, 22, 31, 0.75)`, `rgba(224, 242, 254, 0.95)`, `rgba(226, 232, 240, 0.58)`, `rgba(226, 232, 240, 0.65)`, `rgba(226, 232, 240, 0.72)`, `rgba(232, 249, 255, 0.95)`, `rgba(239, 68, 68, 0.08)`, `rgba(239, 68, 68, 0.2)`, `rgba(239, 68, 68, 0.3)`, `rgba(239, 68, 68, 0.5)`, `rgba(239, 68, 68, 0.95)`, `rgba(248, 113, 113, 0.95)`, `rgba(251, 146, 60, 0.9)`, `rgba(251, 191, 36, 0.9)`, `rgba(251, 191, 36, 0.92)`, `rgba(255, 255, 255, 0.02)`, `rgba(255, 255, 255, 0.03)`, `rgba(255, 255, 255, 0.05)`, `rgba(255, 255, 255, 0.06)`, `rgba(255, 255, 255, 0.1)`, `rgba(255, 255, 255, 0.12)`, `rgba(255, 255, 255, 0.2)`, `rgba(255, 255, 255, 0.25)`, `rgba(255, 255, 255, 0.3)`, `rgba(255, 255, 255, 0.35)`, `rgba(255, 255, 255, 0.4)`, `rgba(255, 255, 255, 0.5)`, `rgba(255, 255, 255, 0.55)`, `rgba(255, 255, 255, 0.56)`, `rgba(255, 255, 255, 0.6)`, `rgba(255, 255, 255, 0.65)`, `rgba(255, 255, 255, 0.7)`, `rgba(255, 255, 255, 0.8)`, `rgba(255, 255, 255, 0.82)`, `rgba(255, 255, 255, 0.92)`, `rgba(34, 197, 94, 0.5)`, `rgba(34, 197, 94, 0.55)`, `rgba(34, 211, 238, 0.62)`, `rgba(52, 211, 153, 0.9)`, `rgba(6, 12, 20, 0.9)`, `rgba(6, 182, 212, 0.03)`, `rgba(6, 182, 212, 0.05)`, `rgba(6, 182, 212, 0.06)`, `rgba(6, 182, 212, 0.08)`, `rgba(6, 182, 212, 0.1)`, `rgba(6, 182, 212, 0.12)`, `rgba(6, 182, 212, 0.15)`, `rgba(6, 182, 212, 0.16)`, `rgba(6, 182, 212, 0.18)`, `rgba(6, 182, 212, 0.2)`, `rgba(6, 182, 212, 0.3)`, `rgba(6, 182, 212, 0.32)`, `rgba(6, 182, 212, 0.38)`, `rgba(6, 182, 212, 0.4)`, `rgba(6, 182, 212, 0.42)`, `rgba(6, 182, 212, 0.45)`, `rgba(6, 182, 212, 0.5)`, `rgba(6, 182, 212, 0.75)`, `rgba(6, 182, 212, 0.8)`, `rgba(74, 222, 128, 0.08)`, `rgba(74, 222, 128, 0.1)`, `rgba(74, 222, 128, 0.14)`, `rgba(74, 222, 128, 0.2)`, `rgba(74, 222, 128, 0.22)`, `rgba(8, 145, 178, 0.5)`.

### Tailwind utility color tokens in use (selected set)

`text-cyan-*`, `bg-cyan-*`, `border-cyan-*`, `text-red-*`, `bg-red-*`, `border-red-*`, `text-amber-*`, `bg-amber-*`, `border-amber-*`, plus `green`, `orange`, and `zinc` variants via `/components/ui/badge.tsx`.

## Step 5: Current Animations

### CSS keyframes (`app/globals.css`)

`typeIn`, `bootLineFlash`, `bootCursorBlink`, `scanDown`, `killFeedIn`, `killFeedOut`, `slideInRight`, `pipPulse`, `livePulse`, `staticFlicker`, `canaryPulse`, `canaryPulseNominal`, `fadeSlideUp`, `fadeSlideDown`, `panelSlideIn`, `panelSlideOut`, `tickerScroll`, `slideUp`, `slideUpSheet`, `tooltipFadeIn`.

### CSS transitions

- Compass: `transform 0.1s ease-out`, opacity 300ms.
- Layer toolbar/buttons: 100-300ms transitions.
- Canary compact: 300ms transition.
- News ticker: opacity 150ms.
- Content panel enter/exit via keyframes.
- Globe shell/canvas fade transitions.

### JS-driven animation / timing

- `requestAnimationFrame`:
- `/Users/chris/Desktop/Lagoon/components/map/MapCanvas.tsx` click ring pulse.
- `/Users/chris/Desktop/Lagoon/components/map/MotionTracker.tsx` radar sweep loop.
- `/Users/chris/Desktop/Lagoon/lib/globe/GlobeScene.ts` render loop.
- `/Users/chris/Desktop/Lagoon/components/globe/GlobeView.tsx` reclustering loop.
- `setInterval` / `setTimeout` visual loops:
- Radar frame cycling in `MapCanvas` (500ms timeout loop).
- Fire/quake/conflict/camera blur pulse in `MapCanvas` (420ms interval).
- Clock/tickers/hints in header/globe overlays.
- Mapbox GL animations:
- `map.easeTo`, `map.jumpTo` in `MapCanvas`.

## Step 6: Compass Bar Documentation

- Component file:
- `/Users/chris/Desktop/Lagoon/components/map/CompassBar.tsx`
- Bearing source:
- `MapCanvas` telemetry loop uses `map.getBearing()` and normalizes to 0..360.
- Positioning CSS (current before Phase 2 changes):
- `.compass-bar` at `top: 0`, centered (`left: 50%`, `translateX(-50%)`), `width: 400px`, `height: 32px`, `z-index: 120`.
- Font/color/opacity (current before Phase 2 changes):
- Labels `10px`, degree `8px`, cardinal labels cyan and bold, default opacity 0.3, hover 0.6.
- Width/spacing:
- Tick width `45px` each (`.compass-tick`), strip translates by `-bearing * 2` px.
- Tick marks rendering:
- Not a ruler element; each tick is an item with direction label + degree line beneath.
- Center indicator:
- Separate `▼` (`.compass-center-mark`) anchored at center top.
- Hardcoded vs dynamic:
- Hardcoded 16 points (`N, NNE, ...`) and fixed translation ratio (`2px/degree`).
- Dynamic input is only `bearing` prop.

## Step 7: Header Bar Documentation

- Component file:
- `/Users/chris/Desktop/Lagoon/components/layout/Header.tsx`
- Elements inside:
- LAGOON wordmark.
- Coordinates + zoom readout.
- Inline stats (FIRES, QUAKES, CONFLICTS, CAMS).
- `SEARCH`, `SHARE`, `GLOBE` buttons.
- UTC clock string.
- Height:
- `h-9` = 36px.
- Background:
- `bg-black/80` + `backdrop-blur-sm` + `border-cyan-500/30` bottom border.
- Spacing:
- Header uses `justify-between`, right group `gap-2`, stats group `gap-2`.
- Visibility:
- Always visible whenever map shell is visible.
- Button states:
- Share button has state-based variants (`capturing`, `copied`, `error`, `idle`).

## Step 8: Category Toolbar Documentation

- Component file:
- `/Users/chris/Desktop/Lagoon/components/map/controls/LayerToolbar.tsx`
- Category config source:
- `/Users/chris/Desktop/Lagoon/lib/layers/categories.ts`.
- Categories:
- THREATS, WEATHER, SIGNALS, TRAFFIC, INFRA, INTEL.
- Layer mapping:
- THREATS: conflicts, earthquakes, fires, volcanoes.
- WEATHER: weather-alerts, radar, aqi.
- SIGNALS: jamming, power, radiation, scanners.
- TRAFFIC: flights, maritime, cameras, flood.
- INFRA: bases, nuclear, cables, pipelines.
- INTEL: satellite, news-events, gdacs-disasters.
- Behavior:
- Click category toggles sublayer panel.
- Right-click category toggles all layers in that category.
- Styling:
- Toolbar fixed bottom-center (`z-index: 400`), tactical frame corners.
- Active states via classes: `.has-active`, `.all-active`, `.active-category`.
- Badge/count rendering:
- Superscript-style count span (`.layer-category-count`), warning/critical color classes.

## Step 9: Ticker Documentation

- Component file:
- `/Users/chris/Desktop/Lagoon/components/layout/AlertTicker.tsx`
- Data source:
- `useAlerts()` hook reads `alerts` from Zustand data store.
- Store is updated by scheduler job in `/Users/chris/Desktop/Lagoon/lib/scheduler/DataScheduler.tsx` from `/api/data/alerts`.
- Scroll mechanism:
- CSS animation `tickerScroll 60s linear infinite` on `.ticker-scroll`.
- Duplicate content render is used for seamless loop.
- Pause support:
- `.paused` class sets `animation-play-state: paused`.
- Current styling:
- Bar: fixed bottom, `z-index: 300`, gradient bg, `opacity: 0.8`.
- Text: `.ticker-scroll.intel-ticker` and `.ticker-item-text` set to `11px` and cyan-ish (`rgba(103, 232, 249, 0.8)`).
- Severity dots:
- `critical` red, `warning` amber, `advisory` cyan.

