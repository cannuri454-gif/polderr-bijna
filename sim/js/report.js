// REPORT flow on the bus: press 1 = REPORT_START (listening), press 2 = REPORT_STOP (structuring),
// then wait for REPORT_PROGRESS / REPORT_CREATED from the voice panel. Mock only when it stays silent.
import { send, on } from '/shared/bus.js';
import * as audio from './audio.js';

const MOCK_AFTER_MS = 8000;       // no word from the panel at all
const LATE_FALLBACK_MS = 25000;   // panel said "working" but never finished

const STAGE_TEXT = {
  listening: '<span class="dot">●</span> Listening — say what happened · press REPORT again to send',
  structuring: 'Structuring your report…',
  routing: 'Routing to the road manager…',
  sent: 'Sent ✓',
};

export class ReportFlow {
  constructor({ loc, car, hud, stage, debug, getNearMissSpeed }) {
    Object.assign(this, { loc, car, hud, stage, debug, getNearMissSpeed });
    this.state = 'idle';
    this.reportId = null;
    this.lastCreated = null;   // remembered REPORT_CREATED payload (caseStats.total for the ending)
    this.timers = [];
    this.mockData = null;
    fetch('./data/mock-case.json').then((r) => r.json()).then((d) => { this.mockData = d; }).catch(() => {});

    on('REPORT_PROGRESS', (p, msg) => {
      if (msg.from === 'sim' || !this.isMine(p.reportId)) return;
      if (this.state === 'structuring' || this.state === 'listening') {
        this.clearTimers();
        if (this.state === 'structuring') this.timers.push(setTimeout(() => this.mock('late'), LATE_FALLBACK_MS));
        if (p.stage && STAGE_TEXT[p.stage] && this.state === 'structuring') this.hud.message(STAGE_TEXT[p.stage], 'working');
      }
    });
    on('REPORT_CREATED', (p, msg) => {
      if (msg.from === 'sim') return;
      if (!this.isMine(p.reportId) && this.state !== 'structuring') return;
      this.finish(p, false);
    });
  }

  isMine(id) { return !id || id === this.reportId; }

  press() {
    if (this.state === 'idle' || this.state === 'done') this.start();
    else if (this.state === 'listening') this.stop();
  }

  start() {
    this.clearTimers();
    this.reportId = `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const nm = this.getNearMissSpeed?.();
    const payload = {
      reportId: this.reportId,
      intersectionId: this.loc.intersectionId,
      locationName: this.loc.name,
      lat: this.loc.lat,
      lng: this.loc.lng,
      timestamp: new Date().toISOString(),
      speedKmh: Math.round(nm ?? this.car.speedKmh),
      eventType: 'near_miss',
      involved: ['car', 'cyclist'],
      trigger: 'wheel_button',
    };
    this.startPayload = payload;
    send('REPORT_START', payload, 'sim');
    this.state = 'listening';
    this.car.autoStop = true;
    this.hud.hint('');
    this.hud.message(STAGE_TEXT.listening, 'listening');
    audio.chime('start');
    this.stage.stubPanel({
      status: 'Listening… (voice panel not connected — stub)',
      fields: { Location: payload.locationName, Time: new Date(payload.timestamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), Speed: `${payload.speedKmh} km/h`, Involved: 'car, cyclist' },
    });
    this.stage.showPanel();
  }

  stop() {
    send('REPORT_STOP', { reportId: this.reportId }, 'sim');
    this.state = 'structuring';
    this.hud.message(STAGE_TEXT.structuring, 'working');
    audio.chime('stop');
    this.timers.push(setTimeout(() => this.mock('silent'), MOCK_AFTER_MS));
  }

  mock(reason) {
    if (this.state !== 'structuring') return;
    const d = this.mockData || {};
    const p = {
      reportId: this.reportId,
      caseId: d.caseId || `case-${this.loc.intersectionId}`,
      reportNumber: d.reportNumber,
      title: d.title || `Near-miss at ${this.loc.name}`,
      routedTo: { authority: this.loc.roadManager, basis: this.loc.roadManagerBasis },
      caseStats: d.caseStats || {},
      mock: true,
    };
    if (this.debug) console.warn(`[sim] mock REPORT_CREATED (${reason})`, p);
    this.finish(p, true);
  }

  finish(p, isMock) {
    this.clearTimers();
    this.state = 'done';
    this.lastCreated = p;
    this.car.autoStop = false;
    this.hud.message('');
    const total = p.caseStats?.total;
    const others = Number.isFinite(total) ? `<span class="sub">${total - 1} others reported this junction</span>` : '';
    const tag = isMock && this.debug ? ' <span style="opacity:.6">(mock)</span>' : '';
    this.hud.toast(`✓ Report #${p.reportNumber ?? '–'} sent to ${p.routedTo?.authority ?? this.loc.roadManager}${tag}${others}`, 7000, 'ok');
    audio.chime('sent');
    this.stage.stubPanel({
      status: 'Sent ✓ (stub)',
      fields: { Report: `#${p.reportNumber ?? '–'}`, 'Routed to': p.routedTo?.authority ?? '', Case: Number.isFinite(total) ? `${total} reports · ${p.caseStats.cyclists ?? '?'} involve cyclists` : '' },
    });
    this.timers.push(setTimeout(() => { if (this.state === 'done') this.stage.hidePanel(); }, 6000));
  }

  clearTimers() { this.timers.forEach(clearTimeout); this.timers = []; }

  reset() {
    this.clearTimers();
    this.state = 'idle';
    this.reportId = null;
    this.lastCreated = null;
    this.car.autoStop = false;
    this.hud.message('');
    this.stage.hidePanel();
  }
}
