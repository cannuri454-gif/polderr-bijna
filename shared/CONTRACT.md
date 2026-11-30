## PART A — Shared context (identical in both agents' prompts)

### The situation
Two teammates, two laptops, two Claude Code sessions, one demo. Ulash builds the driving simulator; his partner builds the voice-to-report system and the municipality dashboard. The two agents cannot talk to each other, so this Part A is the only coordination between them. Follow it exactly.

We are at the Polderr Leiden hackathon "Make It Visible" at LIACS (Leiden University), today. The organisers' challenge: residents hold valuable local knowledge that stays undocumented and never reaches the people who make policy, and they are in the weaker position of power. Our answer:

*Bijna: Dutch for "almost", as in *bijna-ongeluk (near-miss). You report a dangerous traffic situation hands-free, at the moment it happens. Press one button on the steering wheel and say what just happened. AI turns your words into a structured report, which:
- joins a case for that location, so one complaint becomes collective evidence ("you're the 23rd person to report this junction");
- is routed to the authority that actually manages that road;
- gets an owner, a deadline and a public status there, and the reporter hears back when something changes.

Core line of the pitch: "Today a dangerous junction often only becomes visible to the municipality after a crash. Residents know long before. Bijna makes it visible after the first near-miss."

The jury scores six criteria:
- real problem fit
- feasibility (still works in a year)
- no new burden (saves people time)
- interdisciplinarity
- fairness (power imbalance)
- prototype & pitch (clear and tangible on stage)

The jury members are a game-AI professor, an AI-in-society researcher, a policy officer from VNG (the association of Dutch municipalities), a citizen-initiative representative and the challenge owner.

### Timeline (hard)
- *Now → 14:30:* build your part. Lunch is at 13:00, so keep it short.
- *14:30:* integration on Ulash's laptop, which has the wheel and the mic.
- *15:00:* FEATURE FREEZE. After this, only bug fixes, rehearsals and a backup screen recording.
- *15:45:* slides due.
- *16:00:* live pitch.

A reliable demo beats a complete one. If something blocks you for more than 10 minutes, take the simpler fallback. The pitch is spoken in English.

### The demo, beat by beat (~2–3 minutes on a projector)
1. A first-person driving simulator. Ulash drives with a real USB steering wheel and pedals along Einsteinweg in the Leiden Bio Science Park, towards the junction next to our building.
2. A cyclist shoots out from behind a parked van onto the cycle crossing: a near-miss. Hard brake, bike bell, tyre screech, camera shake. Ulash improvises: "Whoa — third time this week!"
3. He presses REPORT on the wheel. The simulator captures location, time and speed and tells the voice system to start listening. A report panel slides in on the right.
4. He talks into a USB mic. His words appear live, and the report fields fill in while he is still talking: what happened, who is at risk, when it is dangerous, suggested fix. Location and time are already filled in.
5. He presses REPORT again. The panel shows:
   - the routing, e.g. "Gemeente Leiden — road manager here, per the NWB open road data";
   - the case, e.g. "Report #23 for this junction · 17 of 23 involve cyclists · peaks around 08:45 and 17:15".

   A toast in the simulator confirms the report was sent.
6. Cut to the municipality dashboard, where the partner plays the traffic officer. It shows the near-miss map clustering at the junction, the case's evidence file and a response deadline. The officer assigns the case → "Measure planned: raised crossing + clear sight lines" → later "Fixed".
7. Title card "A few months later…". Same drive; the junction now has the fix. A notification: "Your report: fixed — raised crossing + clear sight lines. 23 people made this visible."

All numbers come from data, never from hard-coded text. The earlier reports are demo data and must be labelled "Demo data" in the UI, unless they are replaced by real stories collected today.

### The place
Default junction: *Einsteinweg × Zernikedreef × Trambaan* in the Leiden Bio Science Park. It is on Einsteinweg near the Gorlaeus Building (LIACS), Einsteinweg 55, 2333 CC Leiden, and was rebuilt in 2025 as part of the Hartlijn works. Display name, coordinates and road manager live in shared/location.json. Code must read them from there and never hard-code them.

### Who builds what
- *Ulash → sim/ and index.html:*
  - the 3D driving simulator (Three.js) and steering-wheel input;
  - the junction scene and the near-miss;
  - the REPORT button and the HUD;
  - the stage shell that overlays the voice panel and the dashboard.
- *Partner → voice/ and server/:*
  - speech → live transcript → structured report (LLM);
  - case aggregation and routing;
  - the municipality dashboard;
  - a small local Node server.
- *shared/:* both agents create it from this prompt if it does not exist yet. After that, only Ulash's agent changes it, and at merge time Ulash's copy wins.
- Never edit the other person's folders.

### Repo layout

bijna/
  index.html          → redirect to /sim/?stage=1                              (Ulash)
  shared/
    CONTRACT.md       → a copy of this Part A
    bus.js            → event bus (exact code below)
    location.json     → the junction (initial content below)
  sim/                → driving simulator                                      (Ulash)
  voice/                                                                       (partner)
    panel.html        → live report panel (standalone, or embedded with ?embed=1)
    dashboard.html    → municipality view (standalone, or embedded with ?embed=1)
  server/
    server.js         → serves the repo root at http://localhost:8000 + /api/*  (partner)

Everything runs in desktop Chrome from ONE origin: http://localhost:8000. This is required, because the event bus uses BroadcastChannel, which only connects pages of the same origin in the same browser. Until the partner's server is merged in, Ulash serves the repo root with python3 -m http.server 8000.

Tech rules:
- Plain HTML and vanilla JS ES modules: no bundler, no framework, no build step.
- Vendor libraries into the repo (e.g. sim/vendor/, voice/vendor/) so the demo does not depend on a CDN.
- UI text in English. Use Dutch where it is natural: street names and the official text sent to the municipality.
- No municipal logos and no real email addresses anywhere.

### Event bus: shared/bus.js (use exactly this code)
js
// shared/bus.js — event bus between the sim, the voice panel and the dashboard (same origin only)
const channel = new BroadcastChannel('bijna');
const listeners = new Set();
channel.onmessage = (e) => listeners.forEach((fn) => fn(e.data));

export function send(type, payload = {}, from = 'unknown') {
  const msg = { type, payload, from, ts: Date.now() };
  channel.postMessage(msg);            // other pages and iframes
  listeners.forEach((fn) => fn(msg));  // listeners in this same page
  if (new URLSearchParams(location.search).has('debug')) console.log('[bus]', msg);
}

export function on(type, handler) {
  const fn = (msg) => { if (msg.type === type) handler(msg.payload, msg); };
  listeners.add(fn);
  return () => listeners.delete(fn);
}

Set from to 'sim', 'panel' or 'dashboard'. A page that both sends and listens to the same type must ignore messages where from is itself.

| Type | Direction | Payload |
|---|---|---|
| REPORT_START | sim → panel | { reportId, intersectionId, locationName, lat, lng, timestamp, speedKmh, eventType: "near_miss", involved: ["car","cyclist"], trigger: "wheel_button" } |
| REPORT_STOP | sim → panel | { reportId } |
| REPORT_PROGRESS | panel → sim | { reportId, stage: "listening" \| "structuring" \| "routing" \| "sent" } |
| REPORT_CREATED | panel → sim, dashboard | { reportId, caseId, reportNumber, title, routedTo: { authority, basis }, caseStats: { total, cyclists, peakTimes, firstReported } } |
| CASE_STATUS_UPDATE | dashboard → sim | { caseId, status: "new" \| "assigned" \| "measure_planned" \| "fixed", measure, message } |
| UI | any → sim | { action: "show_panel" \| "hide_panel" \| "show_dashboard" \| "hide_dashboard" } |
| RESET_DEMO | any → all | {}: every page returns to its start state and the server restores the seed data, so the next live report is #23 again |

timestamp is an ISO string.

Each side must also work alone during development:
- The sim creates a mock REPORT_CREATED only if no REPORT_PROGRESS or REPORT_CREATED arrives within 8 s of REPORT_STOP.
- The panel has its own "Start report" button that emits a fake REPORT_START.
- ?debug on any page logs all bus traffic.

### shared/location.json: initial content
json
{
  "intersectionId": "einsteinweg-junction",
  "name": "Einsteinweg × Zernikedreef × Trambaan",
  "city": "Leiden",
  "area": "Leiden Bio Science Park",
  "landmark": "Gorlaeus Building (LIACS), Einsteinweg 55, 2333 CC Leiden",
  "street": "Einsteinweg",
  "lat": null,
  "lng": null,
  "roadManager": "Gemeente Leiden",
  "roadManagerBasis": "NWB road-manager map (open data) — demo value, to verify",
  "note": "Rebuilt in 2025 (Hartlijn works). lat/lng are filled in from OpenStreetMap by Ulash's agent."
}


### Stage setup (both sides must respect this)
- *Stage page:* http://localhost:8000/sim/?stage=1, full screen on a 1920×1080 projector. It must also work at 1280×720.
- *Page structure:* the sim is the top-level page (it owns the steering wheel). The panel and the dashboard are same-origin iframes inside it, with allow="microphone; autoplay".
- *Focus:* the panel iframe gets pointer-events: none, so keyboard and wheel focus stay in the sim. The dashboard iframe is clickable; it closes via a button outside it or a UI message.
- *Mic:* microphone permission for localhost:8000 is granted once before the pitch.
- *Fallback:* if speech recognition does not work inside the iframe, use two Chrome windows side by side (sim left, panel right). They share an origin, so the bus still works.

### How to work
- First create shared/ exactly as above (skip files that already exist). Then build your part.
- Have something runnable within 45 minutes, then improve in small steps. Keep it runnable at all times, and git commit after every milestone.
- After each milestone, tell me exactly how to run and test it in Chrome. You cannot see the browser: I will tell you what I see and paste console errors.
- Ask me only when you really need me: the API key, hardware results, or a genuine choice.
- No frameworks, auth, database or deployment.

---


