# Bijna — driving simulator (`sim/`)

Start the integrated Node server from the repository root. See the [project README](../README.md) for setup.

Open in desktop Chrome:
- Stage: http://localhost:8000/sim/?stage=1  (full screen, hidden cursor, no debug)
- Dev:   http://localhost:8000/sim/?debug    (input/fps/state readout, bus logging)
- Fallback flat road: add `&world=test`

Director keys: **R** report · **N** cyclist now · **P** panel · **M** dashboard · **3** "A few months later" ·
**0** reset · **C** calibrate wheel · **H** HUD · **[ ]** steering sensitivity · **`** back to start.

Driving: calibrated USB wheel → standard gamepad (left stick, RT/LT, A = REPORT) → keyboard (arrows/WASD, Space = brake).

Junction: `shared/location.json` (Einsteinweg × Ehrenfestweg cycle crossing). Scene staging (van, shrubs,
cyclist route, trigger distance) is in `sim/js/config.js`; OSM data is saved in `sim/data/osm-junction.json`.
`sim/data/mock-case.json` is only used when the voice panel is silent for 8 s after REPORT_STOP.

Use `/sim/?demo=1` to rehearse the full reporting flow without a microphone. Press **R** to start the sample narration and again to submit it. Press **M** to open the integrated dashboard. Mark the case **Fixed** and choose **Back to the car** to see the simulated change.
