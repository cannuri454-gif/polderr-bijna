# Bijna partner handover

This package contains the voice/report system and municipality dashboard. It deliberately contains no `sim/` or root `index.html`; Ulash owns those files. Keep Ulash's `shared/` at merge time. The included shared files match the brief and let the partner portion run by itself.

## Run and rehearse

From `bijna/`:

```sh
npm install --prefix server
node server/server.js
```

In desktop Chrome, open:

- `http://localhost:8000/voice/panel.html?demo=1` — word-by-word offline demo. Click Start report. Press again to send, or wait for four seconds of silence.
- `http://localhost:8000/voice/dashboard.html` — case evidence and municipal status workflow.
- `http://localhost:8000/voice/rehearsal.html` — simulator-contract harness. Press REPORT start, watch fields fill, press REPORT stop, and inspect the measured delivery time and bus messages. This is a test page, not the driving simulator.
- `http://localhost:8000/voice/panel.html` — live mic; English, Dutch and Turkish selector. `D` enables demo mode. A typed-story fallback is also available.
- `http://localhost:8000/voice/collect.html` — participant stories, marked as real reports. Only collect stories about the displayed junction. No simulated speed or participants are added in this mode.

Use **Reset rehearsal** before a run. All earlier reports are fictional, marked Demo data. The next cyclist report is number 23, with 17 of 23 involving cyclists; both numbers and the peak times are calculated from the records. Reset discards locally collected stories too, as required for the rehearsal. Copy `server/data/state.json` before resetting if you want to retain collected stories.

The default is a local rules extractor without credentials. Optional API configuration and full endpoint documentation are in `server/README.md`. Chrome speech recognition itself may require a network; the canned demo, typed transcript, extraction, storage, dashboard and real street map work offline.

## Add to Ulash's stage

The simulator remains the top-level page and imports `send` and `on` from `/shared/bus.js`. Use same-origin iframes:

```html
<iframe id="report-panel"
  src="/voice/panel.html?embed=1"
  title="Near-miss report"
  allow="microphone; autoplay"
  style="position:absolute;right:0;top:0;width:40%;height:100%;border:0;pointer-events:none"></iframe>
<iframe id="municipality"
  src="/voice/dashboard.html?embed=1"
  title="Municipality case dashboard"
  allow="microphone; autoplay"
  style="position:absolute;inset:0;width:100%;height:100%;border:0"></iframe>
```

Hide the dashboard until requested. Add `&demo=1` to the panel URL for the reliable stage fallback. Add `&debug=1` to inspect bus traffic. Give the dashboard normal pointer events and place its close button in the simulator. Escape sends `UI {action:"hide_dashboard"}`.

Send the exact `REPORT_START` payload from `shared/CONTRACT.md`, then `REPORT_STOP {reportId}`. The panel immediately sends `REPORT_PROGRESS`; after saving it sends `REPORT_CREATED`. Keep the simulator's eight-second fallback timer conditional on no progress or receipt. Report submission is idempotent by `reportId`, so retries do not inflate the case count. The panel ignores stale partial responses and retains the transcript if a final save fails.

The dashboard sends `CASE_STATUS_UPDATE` with `caseId`, `status`, `measure`, and `message`. On `fixed`, show the improved junction and a reporter notification using the receipt's data. The panel also displays status updates while it remains open. Reset emits `RESET_DEMO {}`; listeners pass `String(message.ts)` to `/api/reset` to deduplicate the same event.

All windows must use the same hostname, port, browser and profile. Do not mix `localhost` with `127.0.0.1`. If another application uses port 8000, stop that server yourself before the stage run, or set `PORT` and move every page to that same alternative port. For PowerShell, `$env:PORT='8001'` sets an alternative.

## Verified in this build

- Server suite: 10 passing tests, including unknown facts, immutable participants, concurrent writes, duplicate submissions, 75-metre matching, reset deduplication, status workflow and SDK timeout fallback. Verified on Node 18.20.8 and Node 24.
- Independent API smoke checks: 8 passing checks against isolated temporary storage.
- Browser: live progressive fields in canned speech; report #23 with computed counts; status changes reaching the reporting panel across tabs; simulator-style REPORT_START/STOP through an embedded panel. Offline stop-to-receipt measured below 0.1 seconds locally.
- Dashboard layout inspected at 1280×720; embedded panel tested at stage widths 512 and 768 pixels. Long content can scroll and the embedded panel automatically reveals the receipt when sent.

Still needs the physical Chrome/microphone/wheel rehearsal on Ulash's laptop and integration with his actual simulator. No real API key was used. The routing map is an explicitly unverified demo mapping; this prototype sends no email or municipal submission. The first short quote remains in its original language inside the fallback Dutch letter.

The fallback coordinate is the verified Einsteinweg × Zernikedreef OSM road junction, node 45538402. The precise Trambaan naming was not independently resolved. The shared location values take precedence when Ulash fills them in. Other example reports are placed at verified real nearby road junctions. The incidents remain fictional; their coordinates are sourced from OSM nodes in the seed file. The map renders actual local OSM roads, buildings, water and green areas with attribution, without an online tile dependency.
