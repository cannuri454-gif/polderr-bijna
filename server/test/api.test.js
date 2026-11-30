import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.js';
import { createExtractor, fallbackExtract } from '../extract.js';
import { normalizeReport, reportSchema } from '../schema.js';

const testRoot = path.dirname(fileURLToPath(import.meta.url));
const now = () => new Date('2026-10-23T10:00:00Z');
const context = { intersectionId: 'einsteinweg-junction', locationName: 'Einsteinweg × Zernikedreef × Trambaan',
  timestamp: '2026-10-23T06:45:00Z', speedKmh: 24, involved: ['car', 'cyclist'], eventType: 'near_miss' };
const transcript = 'A cyclist came from behind a parked van. I had to brake hard. Third time this week. Students cross here every morning around 08:45. Please raise the crossing and keep the sight lines clear.';

async function fixture(t) {
  const dataDir = await mkdtemp(path.join(testRoot, '.tmp-'));
  const app = await createApp({ dataDir, now, extractor: createExtractor({ offline: true }) });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    app.server.closeAllConnections?.();
    await new Promise(resolve => app.server.close(resolve));
    // Only delete the isolated fixture directory created inside this test workspace.
    assert.ok(path.resolve(dataDir).startsWith(`${path.resolve(testRoot)}${path.sep}.tmp-`));
    await rm(dataDir, { recursive: true, force: true });
  });
  async function request(url, value, options = {}) {
    const response = await fetch(base + url, { ...(value === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }), ...options });
    const content = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
    return { status: response.status, body: content, headers: response.headers };
  }
  return { ...app, base, request, dataDir };
}
const newReport = reportId => ({ reportId, transcript, context, report: fallbackExtract(transcript, context), isDemo: false });

test('seed: six cases, 37 demo stories, 22 target reports and 16 cyclists', async t => {
  const { request } = await fixture(t);
  const { body: cases, status } = await request('/api/cases');
  assert.equal(status, 200); assert.equal(cases.length, 6);
  assert.equal(cases.reduce((sum, c) => sum + c.stats.total, 0), 37);
  const target = cases[0];
  assert.equal(target.stats.total, 22); assert.equal(target.stats.cyclists, 16);
  assert.equal(target.stats.firstReportedLabel, '14 months ago');
  assert.deepEqual(target.stats.peakTimes, ['08:45', '17:15']);
  assert.ok(target.reports.every(r => r.isDemo));
  assert.ok(cases.every(c => c.stats.timeline.reduce((sum, p) => sum + p.count, 0) === c.stats.total));
  const secondary = cases.find(c => c.intersectionId === 'bsp-service-lane');
  assert.equal(secondary.locationName, 'Archimedesweg × Newtonweg');
  assert.equal(secondary.lat, 52.1658245);
  assert.equal(secondary.lng, 4.4685462);
  assert.equal(target.routedTo.verified, false); assert.match(target.routedTo.basis, /demo.*verify/i);
});

test('offline extraction → report #23 with 17 cyclists, facts preserved', async t => {
  const { request } = await fixture(t);
  const start = performance.now();
  const extracted = await request('/api/extract', { transcript, context, mode: 'final' });
  assert.equal(extracted.body._extraction.provider, 'offline');
  assert.ok(reportSchema.required.every(key => key in extracted.body));
  assert.ok(transcript.includes(extracted.body.quote));
  assert.equal(extracted.body.frequency_from_citizen, 'Third time this week');
  assert.ok(extracted.body.what_happened.length < transcript.length);
  assert.ok(!extracted.body.what_happened.includes('Students cross'));
  assert.ok(!extracted.body.official_text_nl.includes(transcript));
  assert.match(extracted.body.official_text_nl, /geparkeerde voertuigen belemmeren het zicht/);
  const sent = await request('/api/reports', { ...newReport('live-1'), report: extracted.body });
  assert.equal(sent.status, 200); assert.equal(sent.body.reportNumber, 23);
  assert.equal(sent.body.caseStats.cyclists, 17);
  assert.ok(performance.now() - start < 3000, 'Offline final flow should comfortably fit the stage latency budget.');
  const detail = await request(`/api/cases/${sent.body.caseId}`);
  const saved = detail.body.reports.find(r => r.id === 'live-1');
  assert.equal(saved.context.timestamp, context.timestamp); assert.equal(saved.context.speedKmh, 24);
  assert.deepEqual(saved.context.involved, ['car', 'cyclist']);
  assert.equal(saved.isDemo, false);
});

test('concurrent retries are idempotent and concurrent unique reports are not lost', async t => {
  const { request, dataDir } = await fixture(t);
  const retries = await Promise.all(Array.from({ length: 8 }, () => request('/api/reports', newReport('same-id'))));
  assert.ok(retries.every(r => r.body.reportNumber === 23));
  const writes = await Promise.all(Array.from({ length: 5 }, (_, i) => request('/api/reports', newReport(`unique-${i}`))));
  assert.deepEqual(writes.map(r => r.body.reportNumber).sort((a, b) => a - b), [24, 25, 26, 27, 28]);
  const saved = JSON.parse(await readFile(path.join(dataDir, 'state.json'), 'utf8'));
  assert.equal(saved.reports.length, 43);
  assert.equal(new Set(saved.reports.map(r => r.id)).size, 43);
});

test('matching uses intersectionId first, then within 75 metres; remote points create a case', async t => {
  const { request } = await fixture(t);
  const original = (await request('/api/cases')).body[0];
  const nearby = await request('/api/reports', { ...newReport('nearby'), context: { ...context, intersectionId: 'same-physical-junction', lat: original.lat + 0.0001, lng: original.lng } });
  assert.equal(nearby.body.caseId, original.id);
  const remote = await request('/api/reports', { ...newReport('remote'), context: { ...context, intersectionId: 'remote-junction', locationName: 'Other junction', lat: original.lat + 0.02, lng: original.lng + 0.02 } });
  assert.notEqual(remote.body.caseId, original.id); assert.equal(remote.body.reportNumber, 1);
  assert.equal(remote.body.routedTo.authority, 'Road manager to verify');
});

test('reset returns 22/16 and repeated cross-tab resetId does not erase a newer report', async t => {
  const { request } = await fixture(t);
  await request('/api/reports', newReport('before-reset'));
  const reset = await request('/api/reset', { resetId: 'bus-123' });
  assert.equal(reset.body.totalReports, 37);
  const next = await request('/api/reports', newReport('after-reset'));
  assert.equal(next.body.reportNumber, 23);
  const duplicate = await request('/api/reset', { resetId: 'bus-123' });
  assert.equal(duplicate.body.alreadyReset, true);
  assert.equal((await request('/api/cases')).body[0].stats.total, 23);
  await request('/api/reset', { resetId: 'bus-456' });
  assert.equal((await request('/api/cases')).body[0].stats.cyclists, 16);
});

test('status workflow returns complete case, owner and measure; invalid status rejects', async t => {
  const { request } = await fixture(t);
  const id = (await request('/api/cases')).body[0].id;
  assert.equal((await request(`/api/cases/${id}/status`, { status: 'deleted' })).status, 400);
  assert.equal((await request(`/api/cases/${id}/status`, { status: 'measure_planned' })).status, 400);
  const assigned = await request(`/api/cases/${id}/status`, { status: 'assigned' });
  assert.equal(assigned.body.status, 'assigned'); assert.ok(assigned.body.owner);
  const planned = await request(`/api/cases/${id}/status`, { status: 'measure_planned', measure: 'Raised crossing + clear sight lines' });
  assert.equal(planned.body.stats.total, 22);
  const fixed = await request(`/api/cases/${id}/status`, { status: 'fixed', message: 'The measure is complete (demo).' });
  assert.equal(fixed.body.measure, 'Raised crossing + clear sight lines');
  assert.equal(fixed.body.statusHistory.length, 3);
});

test('refresh cleanup removes only manual reports and their receipts, preserving demo cases and progress', async t => {
  const { request, dataDir } = await fixture(t);
  const main = (await request('/api/cases')).body.find(item => item.stats.total === 22);
  await request(`/api/cases/${main.id}/status`, { status: 'measure_planned', measure: 'Clear sight lines' });
  await request('/api/reports', newReport('manual-target'));
  await request('/api/reports', { ...newReport('manual-remote'), context: { ...context, intersectionId: 'temporary-manual-location', lat: 53, lng: 5 } });
  await request('/api/reports', { ...newReport('retained-demo'), isDemo: true });
  assert.equal((await request('/api/cases')).body.length, 7);
  const denied = await request('/api/reports/clear-manual', {}, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' }, body: '{}' });
  assert.equal(denied.status, 403);
  const cleared = await request('/api/reports/clear-manual', {});
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body, { ok: true, removedReports: 2, totalReports: 38, totalCases: 6 });
  const cases = (await request('/api/cases')).body;
  assert.ok(cases.every(item => item.reports.every(report => report.isDemo)));
  const retained = cases.find(item => item.id === main.id);
  assert.equal(retained.stats.total, 23);
  assert.equal(retained.status, 'measure_planned');
  assert.equal(retained.measure, 'Clear sight lines');
  assert.ok(retained.reports.some(report => report.id === 'retained-demo'));
  const saved = JSON.parse(await readFile(path.join(dataDir, 'state.json'), 'utf8'));
  assert.ok(!Object.hasOwn(saved.receipts, 'manual-target'));
  assert.ok(!Object.hasOwn(saved.receipts, 'manual-remote'));
  assert.ok(Object.hasOwn(saved.receipts, 'retained-demo'));
  assert.equal((await request('/api/reports/clear-manual', {})).body.removedReports, 0);
  assert.equal((await request('/api/reports', newReport('manual-target'))).body.reportNumber, 24);
});

test('moving the demo junction preserves 23 reports and progress, and swaps the companion point', async t => {
  const { request, dataDir } = await fixture(t);
  const receipt = (await request('/api/reports', { ...newReport('kept-demo-23'), isDemo: true })).body;
  await request(`/api/cases/${receipt.caseId}/status`, { status: 'measure_planned', measure: 'Keep the crossing clear' });
  const filename = path.join(dataDir, 'state.json');
  const saved = JSON.parse(await readFile(filename, 'utf8'));
  const target = saved.cases.find(item => item.id === receipt.caseId);
  Object.assign(target, { lat: 52.1663495, lng: 4.4649587, locationName: 'Old demo location' });
  for (const report of saved.reports.filter(item => item.caseId === target.id)) Object.assign(report.context, { lat: target.lat, lng: target.lng, locationName: target.locationName });
  const companion = saved.cases.find(item => item.intersectionId === 'bsp-campus-stop');
  Object.assign(companion, { lat: 52.1667978, lng: 4.4598155, locationName: 'Einsteinweg × Ehrenfestweg' });
  await writeFile(filename, JSON.stringify(saved));
  const reloaded = await createApp({ dataDir, now, extractor: createExtractor({ offline: true }) });
  const main = await reloaded.store.get(target.id);
  assert.equal(main.locationName, 'Einsteinweg × Ehrenfestweg');
  assert.equal(main.lat, 52.1667952); assert.equal(main.lng, 4.4601703);
  assert.equal(main.stats.total, 23); assert.equal(main.status, 'measure_planned');
  assert.equal(main.measure, 'Keep the crossing clear');
  assert.ok(main.reports.every(report => report.context.lat === main.lat && report.context.locationName === main.locationName));
  const swapped = await reloaded.store.get(companion.id);
  assert.equal(swapped.stats.total, 3);
  assert.equal(swapped.lat, 52.1663495); assert.equal(swapped.lng, 4.4649587);
});

test('static server protects data, secrets and dependency files; errors are safe', async t => {
  const { request } = await fixture(t);
  for (const url of ['/server/data/state.json', '/server/server.js', '/.env', '/.git/config', '/voice/node_modules/x.js', '/shared/../server/data/state.json', '/voice/%2e%2e%5cserver%5cdata%5cstate.json']) {
    assert.equal((await request(url)).status, 404, url);
  }
  assert.equal((await request('/shared/location.json')).status, 200);
  const health = await request('/api/health');
  assert.equal(health.body.extraction, 'offline'); assert.equal(health.body.storage, 'local-json');
  assert.equal((await request('/api/reports', newReport('cross-origin'), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://unrelated.example' }, body: JSON.stringify(newReport('cross-origin')) })).status, 403);
  assert.equal((await request('/api/cases/missing')).status, 404);
  assert.equal((await request('/api/reports', { transcript: 'A cyclist.' })).status, 400);
  assert.equal((await request('/api/reports', { ...newReport('bad-context'), context: { ...context, lat: 'wrong' } })).status, 400);
  assert.equal((await request('/api/extract', { transcript, mode: 'wrong' })).status, 400);
});

test('fallback leaves unknown fields empty and does not turn observations into fixes', () => {
  const empty = fallbackExtract('');
  assert.equal(empty.what_happened, null); assert.equal(empty.suggested_fix, null); assert.equal(empty.severity, null);
  const vague = fallbackExtract('Something happened.');
  assert.deepEqual(vague.road_users_involved, []); assert.equal(vague.when_dangerous, null); assert.equal(vague.frequency_from_citizen, null);
  for (const phrase of ['I could not see the crossing.', 'The view was clear.', 'There was a raised crossing.']) assert.equal(fallbackExtract(phrase).suggested_fix, null, phrase);
  assert.deepEqual(fallbackExtract('I was not speeding.').contributing_factors, []);
  assert.deepEqual(fallbackExtract('There was no bus.').road_users_involved, []);
  assert.match(fallbackExtract('It happened this afternoon.').when_dangerous, /afternoons/);
  assert.doesNotMatch(fallbackExtract('I saw a cyclist.').title, /crossing|near-miss/);
  assert.deepEqual(fallbackExtract('There was no cyclist.', context).road_users_involved, ['car', 'cyclist']);
});

test('normalization protects simulator users and discards invented participant / nonverbatim quote', () => {
  const report = normalizeReport({ ...fallbackExtract('I stopped.', context), road_users_involved: ['bus', 'truck'], quote: 'A fabricated quote.' }, 'I stopped.', context);
  assert.deepEqual(report.road_users_involved, ['car', 'cyclist']);
  assert.equal(report.quote, 'I stopped.');
});

test('Gemini adapter sends private authenticated structured requests and protects facts', async () => {
  let supplied, endpoint, headers;
  const extractor = createExtractor({ apiKey: 'test-private-key', offline: false, modelPartial: 'gemini-3.5-flash-lite',
    fetch: async (url, options) => {
      endpoint = url; supplied = JSON.parse(options.body); headers = options.headers;
      return { ok: true, json: async () => ({ status: 'completed', steps: [
        { type: 'thought', content: [{ type: 'text', text: 'Not the report' }] },
        { type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ ...fallbackExtract(transcript, context), road_users_involved: ['bus'], quote: 'Invented.' }) }] },
      ] }) };
    } });
  const result = await extractor.extract(transcript, context, 'partial');
  assert.equal(result._extraction.provider, 'gemini');
  assert.equal(supplied.model, 'gemini-3.5-flash-lite');
  assert.equal(supplied.store, false);
  assert.equal(supplied.response_format.mime_type, 'application/json');
  assert.deepEqual(supplied.response_format.schema, reportSchema);
  assert.equal(JSON.parse(supplied.input).transcript, transcript);
  assert.equal(headers['x-goog-api-key'], 'test-private-key');
  assert.ok(!endpoint.includes('test-private-key'));
  assert.deepEqual(result.road_users_involved, ['car', 'cyclist']);
  assert.notEqual(result.quote, 'Invented.');
  assert.ok(!JSON.stringify(extractor.config).includes('test-private-key'));
});

test('Gemini errors, invalid output and deadlines safely fall back, with no calls in offline mode', async () => {
  for (const mock of [
    async () => { throw new Error('secret API detail'); },
    async () => ({ ok: false, status: 429 }),
    async () => ({ ok: true, json: async () => ({ status: 'incomplete', steps: [] }) }),
    async () => ({ ok: true, json: async () => ({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{}' }] }] }) }),
    async () => ({ ok: true, json: async () => ({ status: 'completed', steps: [] }) }),
  ]) {
    const extractor = createExtractor({ apiKey: 'test-private-key', offline: false, fetch: mock });
    const result = await extractor.extract(transcript, context);
    assert.equal(result._extraction.provider, 'offline');
    assert.equal(result._extraction.reason, 'api_unavailable');
    assert.ok(!JSON.stringify(result).includes('secret'));
  }
  let signal;
  const timeout = createExtractor({ apiKey: 'test-key', offline: false,
    fetch: (_url, options) => { signal = options.signal; return new Promise(() => {}); }, partialTimeout: 15 });
  assert.equal((await timeout.extract(transcript, context, 'partial'))._extraction.reason, 'timeout');
  assert.equal(signal.aborted, true);
  for (const options of [{ apiKey: '', offline: false }, { apiKey: 'test-key', offline: true }]) {
    const offline = createExtractor({ ...options, fetch: () => assert.fail('Offline must not contact Google') });
    assert.equal((await offline.extract(transcript, context))._extraction.provider, 'offline');
  }
});
