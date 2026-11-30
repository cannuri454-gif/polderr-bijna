import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { cleanText, cleanList, normalizeReport } from './schema.js';
import { fallbackExtract } from './extract.js';
import { coordinates, distanceMetres, routeLocation, validCoordinate } from './routing.js';

const DAY = 86400000;
const WEIGHTS = { high: 3, medium: 2, low: 1 };
export const STATUSES = ['new', 'assigned', 'measure_planned', 'fixed'];
function problem(message, status = 400) { return Object.assign(new Error(message), { status }); }
function counts(values) {
  const map = new Map();
  for (const value of values.filter(Boolean)) map.set(value, (map.get(value) || 0) + 1);
  return [...map].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
function fixLabel(value) {
  if (!value) return null;
  if (/raised|verhoog/i.test(value)) return 'Raised crossing';
  if (/parking|parkeren|geparkeerd/i.test(value)) return 'No parking near crossing';
  if (/sight|view|zicht/i.test(value)) return 'Clear sight lines';
  return value;
}
function localTime(timestamp) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(timestamp));
}
export function caseStats(reports, now = new Date()) {
  const ordered = [...reports].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const peaks = counts(reports.map(report => {
    const [hour, minute] = localTime(report.timestamp).split(':').map(Number);
    // Thirty-minute commuter windows are labelled by their centre, e.g. 08:30–09:00 → 08:45.
    const middle = Math.floor((hour * 60 + minute) / 30) * 30 + 15;
    return `${String(Math.floor(middle / 60) % 24).padStart(2, '0')}:${String(middle % 60).padStart(2, '0')}`;
  })).slice(0, 2).map(p => p.label).sort();
  const first = ordered[0]?.timestamp || null;
  const monthCount = first ? Math.max(0, (now.getUTCFullYear() - new Date(first).getUTCFullYear()) * 12 + now.getUTCMonth() - new Date(first).getUTCMonth()) : 0;
  const timeline = counts(reports.map(r => r.timestamp.slice(0, 7))).map(({ label, count }) => ({ month: label, count })).sort((a, b) => a.month.localeCompare(b.month));
  const severityScore = reports.reduce((sum, item) => sum + (WEIGHTS[item.report.severity] || 0), 0);
  return {
    total: reports.length,
    cyclists: reports.filter(r => r.report.road_users_involved.some(u => /cyclist|bicycle|fiets/i.test(u))).length,
    peakTimes: peaks, firstReported: first, firstReportedLabel: monthCount ? `${monthCount} ${monthCount === 1 ? 'month' : 'months'} ago` : 'This month',
    topFactors: counts(reports.flatMap(r => r.report.contributing_factors)),
    topFixes: counts(reports.map(r => fixLabel(r.report.suggested_fix))),
    atRisk: counts(reports.flatMap(r => r.report.who_is_at_risk)), timeline,
    severityScore, averageSeverity: reports.length ? severityScore / reports.length : 0,
    demoReports: reports.filter(r => r.isDemo).length, realReports: reports.filter(r => !r.isDemo).length,
  };
}

export function normalizeContext(raw, location, now) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw problem('context must be an object.');
  const intersectionId = cleanText(raw.intersectionId, 160);
  const target = intersectionId === location.intersectionId;
  for (const axis of ['lat', 'lng']) {
    if (raw[axis] != null && !validCoordinate(raw[axis], axis)) throw problem(`context.${axis} is invalid.`);
  }
  const lat = raw.lat ?? (target ? coordinates(location).lat : null);
  const lng = raw.lng ?? (target ? coordinates(location).lng : null);
  if (!intersectionId && (lat == null || lng == null)) throw problem('context needs an intersectionId or valid coordinates.');
  if (raw.timestamp != null && !Number.isFinite(Date.parse(raw.timestamp))) throw problem('context.timestamp must be an ISO date.');
  if (raw.speedKmh != null && (typeof raw.speedKmh !== 'number' || !Number.isFinite(raw.speedKmh) || raw.speedKmh < 0)) throw problem('context.speedKmh must be a non-negative number.');
  return { intersectionId, locationName: cleanText(raw.locationName, 240) || (target ? location.name : 'Reported location'),
    street: cleanText(raw.street, 160) || (target ? location.street : null), lat, lng,
    timestamp: raw.timestamp || now.toISOString(), speedKmh: raw.speedKmh ?? null,
    involved: cleanList(raw.involved), eventType: 'near_miss', trigger: cleanText(raw.trigger, 80) || 'manual' };
}

export async function createStore({ root, dataDir, now = () => new Date() }) {
  const statePath = path.join(dataDir, 'state.json');
  const location = JSON.parse(await readFile(path.join(root, 'shared/location.json'), 'utf8'));
  const seed = JSON.parse(await readFile(path.join(root, 'voice/seed/reports.json'), 'utf8'));
  let state;
  let queue = Promise.resolve();
  await mkdir(dataDir, { recursive: true });
  const persist = async next => {
    const temp = path.join(dataDir, `state-${randomUUID()}.tmp`);
    await writeFile(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
    await rename(temp, statePath);
  };
  const toCase = record => {
    const reports = state.reports.filter(r => r.caseId === record.id).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return { ...record, stats: caseStats(reports, now()), reports };
  };
  const createCase = (context, id) => ({ id, intersectionId: context.intersectionId,
    locationName: context.locationName, name: context.locationName, street: context.street,
    lat: context.lat, lng: context.lng, status: 'new', owner: null,
    responseDeadline: new Date(now().getTime() + 10 * DAY).toISOString(),
    measure: null, message: null, routedTo: routeLocation(context, location), statusHistory: [],
  });
  function addRecord(next, item, seeded = false) {
    const context = normalizeContext(item.context, location, now());
    let record = next.cases.find(c => context.intersectionId && c.intersectionId === context.intersectionId)
      || next.cases.map(c => ({ c, distance: distanceMetres(context, c) })).filter(p => p.distance <= 75).sort((a, b) => a.distance - b.distance)[0]?.c;
    if (!record) {
      const caseId = `case-${context.intersectionId?.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100) || randomUUID()}`;
      record = createCase(context, next.cases.some(c => c.id === caseId) ? `${caseId}-${randomUUID()}` : caseId);
      next.cases.push(record);
    }
    const transcript = cleanText(item.transcript, 12000);
    if (!transcript) throw problem('A non-empty transcript is required.');
    const report = normalizeReport(item.report || fallbackExtract(transcript, context), transcript, context);
    const id = cleanText(item.reportId || item.id, 160) || randomUUID();
    next.reports.push({ id, reportId: id, caseId: record.id, transcript, timestamp: context.timestamp, context, report, isDemo: seeded || item.isDemo === true });
    const stats = caseStats(next.reports.filter(r => r.caseId === record.id), now());
    const receipt = { caseId: record.id, reportNumber: stats.total, caseStats: stats, routedTo: record.routedTo };
    next.receipts = { ...next.receipts, [id]: receipt };
    return receipt;
  }
  function seededState(resetIds = []) {
    const next = { version: 1, seededAt: now().toISOString(), reports: [], cases: [], receipts: {}, resetIds };
    for (const entry of seed.reports || seed) {
      const date = new Date(now());
      date.setUTCDate(date.getUTCDate() - entry.daysAgo);
      // Seed times carry an explicit Amsterdam offset for the seed date.
      const zone = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Amsterdam', timeZoneName: 'shortOffset' }).formatToParts(date).find(p => p.type === 'timeZoneName').value;
      const offset = zone.includes('+2') ? '+02:00' : '+01:00';
      const timestamp = new Date(`${date.toISOString().slice(0, 10)}T${entry.localTime || '08:45'}:00${offset}`).toISOString();
      const target = entry.target === true;
      const point = coordinates(location);
      const context = { ...entry.context, timestamp,
        intersectionId: target ? location.intersectionId : entry.context.intersectionId,
        locationName: target ? location.name : entry.context.locationName,
        street: target ? location.street : entry.context.street,
        lat: target ? point.lat : entry.context.lat ?? point.lat + (entry.offsetLat || 0),
        lng: target ? point.lng : entry.context.lng ?? point.lng + (entry.offsetLng || 0),
        eventType: 'near_miss', trigger: 'seed' };
      addRecord(next, { ...entry, context }, true);
    }
    return next;
  }
  try {
    state = JSON.parse(await readFile(statePath, 'utf8'));
    if (state.version !== 1 || !Array.isArray(state.reports) || !Array.isArray(state.cases)) throw new Error('Unsupported storage format.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Unable to read ${statePath}. Preserve the file and inspect it before restarting: ${error.message}`);
    state = seededState(); await persist(state);
  }
  // Refresh only fictional seed clusters when the demo location dataset changes.
  // Live incident coordinates and cases containing a real report are preserved.
  // Move the existing demo case to the user's selected junction without resetting
  // its reports or progress. The companion three-report case follows seed data below.
  let demoSitesUpdated = false;
  const targetCase = state.cases.find(item => item.intersectionId === location.intersectionId);
  const targetReports = state.reports.filter(item => item.caseId === targetCase?.id);
  const targetPoint = coordinates(location);
  if (targetCase && targetReports.length && targetReports.every(item => item.isDemo)
      && (targetCase.lat !== targetPoint.lat || targetCase.lng !== targetPoint.lng || targetCase.locationName !== location.name)) {
    Object.assign(targetCase, { lat: targetPoint.lat, lng: targetPoint.lng,
      street: location.street, name: location.name, locationName: location.name });
    targetCase.routedTo = routeLocation(targetCase, location);
    for (const report of targetReports) Object.assign(report.context, { lat: targetPoint.lat, lng: targetPoint.lng,
      street: location.street, locationName: location.name });
    demoSitesUpdated = true;
  }
  for (const entry of seed.reports || seed) {
    if (entry.target || entry.context?.lat == null || entry.context?.lng == null) continue;
    const record = state.cases.find(item => item.intersectionId === entry.context.intersectionId);
    if (!record) continue;
    const reports = state.reports.filter(item => item.caseId === record.id);
    if (!reports.length || !reports.every(item => item.isDemo && item.id.startsWith('seed-'))) continue;
    if (record.lat === entry.context.lat && record.lng === entry.context.lng && record.locationName === entry.context.locationName) continue;
    Object.assign(record, { lat: entry.context.lat, lng: entry.context.lng,
      street: entry.context.street, name: entry.context.locationName, locationName: entry.context.locationName });
    record.routedTo = routeLocation(record, location);
    for (const report of reports) Object.assign(report.context, { lat: record.lat, lng: record.lng,
      street: record.street, locationName: record.locationName });
    demoSitesUpdated = true;
  }
  if (demoSitesUpdated) await persist(state);
  const mutate = fn => {
    const operation = queue.then(async () => {
      const next = structuredClone(state);
      const result = await fn(next);
      await persist(next);
      state = next;
      return result;
    });
    queue = operation.catch(() => {});
    return operation;
  };
  return {
    location,
    async list() { await queue; return state.cases.map(toCase).sort((a, b) => b.stats.severityScore - a.stats.severityScore || b.stats.total - a.stats.total); },
    async get(id) { await queue; const item = state.cases.find(c => c.id === id); if (!item) throw problem('Case not found.', 404); return toCase(item); },
    async report(item) {
      return mutate(next => {
        const key = cleanText(item.reportId || item.id, 160);
        if (!key) throw problem('reportId is required for safe retry.');
        if (Object.hasOwn(next.receipts, key)) return next.receipts[key];
        return addRecord(next, item);
      });
    },
    async status(id, input) {
      if (!STATUSES.includes(input.status)) throw problem('Unknown case status.');
      await mutate(next => {
        const item = next.cases.find(c => c.id === id);
        if (!item) throw problem('Case not found.', 404);
        const measure = cleanText(input.measure, 500) || item.measure;
        if (['measure_planned', 'fixed'].includes(input.status) && !measure) throw problem('A measure is required for planned or fixed status.');
        item.status = input.status; item.measure = measure;
        item.owner = input.status === 'new' ? null : cleanText(input.owner, 120) || item.owner || 'Traffic safety team (demo)';
        item.message = cleanText(input.message, 1000);
        item.statusHistory.push({ status: item.status, measure: item.measure, message: item.message, timestamp: now().toISOString() });
      });
      return this.get(id);
    },
    async clearManualReports() {
      return mutate(next => {
        const removedIds = next.reports.filter(report => !report.isDemo).map(report => report.id);
        next.reports = next.reports.filter(report => report.isDemo);
        const retainedCases = new Set(next.reports.map(report => report.caseId));
        next.cases = next.cases.filter(record => retainedCases.has(record.id));
        for (const id of removedIds) delete next.receipts[id];
        return { ok: true, removedReports: removedIds.length, totalReports: next.reports.length, totalCases: next.cases.length };
      });
    },
    async reset(resetId) {
      return mutate(next => {
        const id = cleanText(resetId, 160);
        if (id && next.resetIds?.includes(id)) return { ok: true, alreadyReset: true };
        const replacement = seededState([...(next.resetIds || []), ...(id ? [id] : [])].slice(-100));
        Object.assign(next, replacement);
        return { ok: true, alreadyReset: false, totalReports: next.reports.length, totalCases: next.cases.length };
      });
    },
  };
}
