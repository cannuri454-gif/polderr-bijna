import { on, send } from '../shared/bus.js';
import './debug.js';
import { prepareRefreshSession } from './refresh-session.js';
import { getLocation } from './config.js';
import { createIncidentMap } from './map.js';
import { icon, mountIcons } from './icons.js';

mountIcons();

const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const STATUS = { new: 'New', assigned: 'Assigned', measure_planned: 'Measure planned', fixed: 'Fixed' };
const STATUS_ORDER = Object.keys(STATUS);
const FALLBACK_MEASURE = 'Raised crossing + clear sight lines';
const STATUS_ICON = { new: 'inbox', assigned: 'assigned', measure_planned: 'wrench', fixed: 'checkCircle' };
let locationConfig = {};
let cases = [];
let selectedId = null;
let activeRequest = null;
let requestVersion = 0;
let epoch = 0;
let resetPending = false;
let pendingStatus = false;
let lastCreatedId = null;
let lastCreatedCaseId = null;
let toastTimer;
let lateRefreshTimer;
let map = null;
let mapView = null;

const embedded = new URLSearchParams(location.search).has('embed');
document.body.classList.toggle('embedded', embedded);
$('#close-dashboard').hidden = !embedded;
if (embedded) $('.main-nav').hidden = true;

function notify(message, error = false) {
  clearTimeout(toastTimer);
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 6500 : 4200);
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  let data;
  try { data = await response.json(); } catch { throw new Error('The local server returned an unreadable response.'); }
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`);
  return data;
}

function totalFor(item) { return Number(item?.stats?.total) || item?.reports?.length || 0; }
function rankFor(item) { return totalFor(item) * (Number(item?.stats?.averageSeverity) || (Number(item?.stats?.severityScore) / Math.max(1, totalFor(item))) || 1); }
function currentCase() { return cases.find((item) => item.id === selectedId); }
function readableStatus(status) { return STATUS[status] || STATUS.new; }
function displayLocation(item) { return locationConfig.intersectionId && item.intersectionId === locationConfig.intersectionId ? locationConfig.name : item.locationName || item.street || 'Reported location'; }
function shortStreet(item) { return item.street || displayLocation(item).split(' × ')[0]; }
function factors(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => typeof item === 'string' ? { label: item, count: null } : { label: item.label ?? item.factor ?? item.fix ?? item.name ?? '', count: item.count }).filter((item) => item.label);
}
function asDate(value) { const date = new Date(value); return Number.isNaN(date.valueOf()) ? null : date; }
function dateLabel(value, options = { day: 'numeric', month: 'short' }) { const date = asDate(value); return date ? date.toLocaleDateString('en-GB', options) : 'Date unavailable'; }
function firstReportedLabel(item) {
  if (item.stats?.firstReportedLabel) return item.stats.firstReportedLabel;
  const first = asDate(item.stats?.firstReported);
  if (!first) return 'Date unavailable';
  const months = Math.max(0, (new Date().getFullYear() - first.getFullYear()) * 12 + new Date().getMonth() - first.getMonth());
  if (months > 0) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const days = Math.max(0, Math.floor((Date.now() - first.valueOf()) / 86400000));
  return days ? `${days} ${days === 1 ? 'day' : 'days'} ago` : 'today';
}

async function loadCases({ keepSelection = true, showError = true } = {}) {
  activeRequest?.abort();
  activeRequest = new AbortController();
  const version = ++requestVersion;
  const startEpoch = epoch;
  try {
    const result = await api('/api/cases', { signal: activeRequest.signal });
    if (version !== requestVersion || startEpoch !== epoch) return;
    const list = Array.isArray(result) ? result : result.cases;
    if (!Array.isArray(list)) throw new Error('Case data is unavailable.');
    cases = list.sort((a, b) => rankFor(b) - rankFor(a) || totalFor(b) - totalFor(a));
    if (!keepSelection || !cases.some((item) => item.id === selectedId)) selectedId = cases[0]?.id || null;
    render();
  } catch (error) {
    if (error.name === 'AbortError' || version !== requestVersion || startEpoch !== epoch) return;
    if (showError) notify(error.message, true);
    if (!cases.length) {
      $('#case-list').innerHTML = '<p class="loading-copy">Waiting for the local server.</p>';
      $('#case-evidence').innerHTML = '<div class="empty-state"><span class="empty-mark" aria-hidden="true"></span><h2>Let’s reconnect the evidence.</h2><p>Start the local Bijna server, then try again. Your reports stay in the local data file.</p><button class="primary-button" id="retry-cases" type="button">Try again</button></div>';
    }
  } finally { if (version === requestVersion) $('#evidence-card').setAttribute('aria-busy', 'false'); }
}

function render() {
  $('#all-reports').textContent = cases.reduce((total, item) => total + totalFor(item), 0);
  $('#all-cases').textContent = cases.length;
  renderCaseList();
  renderEvidence();
  renderMap();
}

function renderCaseList() {
  $('#case-list').innerHTML = cases.length ? cases.map((item, index) => `<button type="button" class="case-row ${item.id === selectedId ? 'is-selected' : ''}" data-case-id="${escape(item.id)}" aria-pressed="${item.id === selectedId}"><span class="case-rank">${index + 1}</span><span class="case-row-info"><span class="case-row-title">${escape(displayLocation(item))}</span><span class="case-row-description"><span class="status-dot ${escape(item.status)}"></span>${escape(readableStatus(item.status))}<span aria-hidden="true">·</span><span class="case-area">${escape(locationConfig.area || 'Local area')}</span></span></span><span class="case-row-total">${totalFor(item)}<small>reports</small></span></button>`).join('') : '<p class="loading-copy">No reports yet. The first story starts a case.</p>';
}

function timelineHTML(item) {
  const entries = Array.isArray(item.stats?.timeline) ? item.stats.timeline : [];
  const values = entries.map((entry) => Number(entry.count) || 0);
  if (!values.length) return '<p class="loading-copy">The timeline starts with the first report.</p>';
  const max = Math.max(1, ...values);
  const width = 240, height = 48, bottom = height - 3;
  const points = values.map((value, index) => [values.length === 1 ? width / 2 : index / (values.length - 1) * width, bottom - value / max * 36]);
  const polyline = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const [lastX, lastY] = points.at(-1);
  const labels = entries.map((entry) => `${entry.month}: ${entry.count}`).join(', ');
  return `<svg viewBox="0 0 240 48" role="img" aria-label="Reports over time. ${escape(labels)}"><path d="M0 45H240" stroke="var(--border)" stroke-width="1"/><polygon points="${points[0][0]},45 ${polyline} ${lastX},45" fill="var(--accent-soft)"/><polyline points="${polyline}" fill="none" stroke="var(--chart-line)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${lastX}" cy="${lastY}" r="3.3" fill="var(--accent)" stroke="#fff" stroke-width="1.5"/></svg><div class="timeline-dates"><span>${escape(dateLabel(entries[0].month, { month: 'short', year: '2-digit' }))}</span><span>${escape(dateLabel(entries.at(-1).month, { month: 'short', year: '2-digit' }))}</span></div>`;
}

function factorHTML(entries, emptyText) {
  return entries.length ? entries.slice(0, 3).map((entry) => `<div class="factor-row"><span class="factor-dot"></span><span class="factor-label">${escape(entry.label)}</span>${entry.count == null ? '' : `<span class="factor-count">${escape(entry.count)}</span>`}</div>`).join('') : `<div class="factor-row"><span class="factor-label">${escape(emptyText)}</span></div>`;
}

function deadlineHTML(item) {
  if (item.status === 'fixed') return '<span class="deadline-badge completed">Follow-through complete</span>';
  const date = asDate(item.responseDeadline);
  if (!date) return '<span class="deadline-badge">Response date pending</span>';
  const days = Math.ceil((date.valueOf() - Date.now()) / 86400000);
  return `<span class="deadline-badge ${days < 0 ? 'overdue' : ''}" title="${escape(dateLabel(item.responseDeadline, { day: 'numeric', month: 'long', year: 'numeric' }))}">${days < 0 ? `Response overdue · ${Math.abs(days)}d` : days === 0 ? 'Response due today' : `Response due in ${days} ${days === 1 ? 'day' : 'days'}`}</span>`;
}

function renderEvidence() {
  const item = currentCase();
  $('#case-actions').hidden = !item;
  if (!item) {
    $('#case-evidence').innerHTML = '<div class="empty-state"><span class="empty-mark" aria-hidden="true"></span><h2>A first report changes the picture.</h2><p>Report a near-miss to start an evidence file for this location.</p></div>';
    return;
  }
  const stats = item.stats || {};
  const total = totalFor(item);
  const cyclists = Number(stats.cyclists) || 0;
  const peakTimes = Array.isArray(stats.peakTimes) ? stats.peakTimes : stats.peakTimes ? [stats.peakTimes] : [];
  const risk = factors(stats.atRisk);
  const reports = [...(item.reports || [])].sort((a, b) => (asDate(b.timestamp)?.valueOf() || 0) - (asDate(a.timestamp)?.valueOf() || 0));
  const quotes = reports.filter((entry) => entry.report?.quote || entry.transcript).slice(0, 4);
  const official = reports.find((entry) => entry.report?.official_text_nl)?.report?.official_text_nl;
  const demoCount = reports.filter((entry) => entry.isDemo).length;
  const sourceLabel = demoCount === reports.length && reports.length ? 'Demo data' : demoCount ? `${demoCount} demo reports` : 'Reported stories';
  const authority = item.routedTo?.authority || locationConfig.roadManager || 'Road authority';
  const basis = item.routedTo?.basis || locationConfig.roadManagerBasis || 'Routing basis unavailable';
  const timelineTotal = Array.isArray(stats.timeline) ? stats.timeline.reduce((sum, entry) => sum + (Number(entry.count) || 0), 0) : total;
  $('#case-evidence').innerHTML = `
    <div class="case-header"><div><h2 class="case-title">${escape(displayLocation(item)).replace(/ × /g, ' <wbr>× ')}</h2>
    <p class="case-subtitle">${icon('pin')} ${escape(locationConfig.area || locationConfig.city || 'Local area')}<span class="sep">·</span><span class="demo-tag">${escape(sourceLabel)}</span></p></div><span class="status-badge ${escape(item.status)}">${icon(STATUS_ICON[item.status] || 'inbox')}${escape(readableStatus(item.status))}</span></div>
    <div class="case-metrics"><div class="metric"><div class="metric-value">${total}</div><span class="metric-label">near-misses <b>made visible</b></span></div><div class="metric"><div class="metric-value">${cyclists}<small> / ${total}</small></div><span class="metric-label">involve cyclists</span></div><div class="metric"><div class="metric-value times">${peakTimes.length ? peakTimes.slice(0, 2).map(escape).join(' <small>·</small> ') : '—'}</div><span class="metric-label">reported peak times</span></div></div>
    <div class="routing-card"><div class="routing-icon">${icon('building')}</div><div class="routing-main"><p class="routing-title">${escape(authority)}</p><p class="routing-basis">${escape(basis)}${item.routedTo?.verified === false && !/demo|verify|unverified/i.test(basis) ? ' · Demo routing, to verify' : ''}</p><p class="routing-owner">${item.owner ? `Owned by ${escape(item.owner)}` : 'Awaiting assignment to a traffic officer'}</p></div>${deadlineHTML(item)}</div>
    ${item.measure ? `<div class="planned-measure">${icon(item.status === 'fixed' ? 'check' : 'light')}<div><strong>${item.status === 'fixed' ? 'Completed measure' : 'Planned measure'}</strong>${escape(item.measure)}</div></div>` : ''}
    <div class="timeline-section"><div class="timeline-copy"><strong>First reported ${escape(firstReportedLabel(item))}</strong><span>${timelineTotal} stories, building the evidence.</span></div><div class="timeline-chart">${timelineHTML(item)}</div></div>
    <div class="evidence-two-col"><section><h3 class="evidence-title">${icon('eye')} What keeps coming up</h3><div class="factor-list">${factorHTML(factors(stats.topFactors), 'Factors emerge as residents share more.')}</div></section><section><h3 class="evidence-title">${icon('people')} Who is at risk</h3><div class="risk-pills">${risk.length ? risk.slice(0, 4).map((entry) => `<span class="risk-pill">${escape(entry.label)}${entry.count == null ? '' : `<strong>${escape(entry.count)}</strong>`}</span>`).join('') : '<span class="risk-pill">Not yet specified</span>'}</div><p class="suggestion-label">Suggested by residents</p><div class="factor-list">${factorHTML(factors(stats.topFixes), 'No suggested measures yet.')}</div></section></div>
    <section class="quote-section"><div class="quote-heading"><h3 class="evidence-title">${icon('quote')} In their own words</h3><span>${quotes.length} of ${total} reports</span></div><div class="quote-grid">${quotes.map((entry) => `<blockquote class="quote-card ${entry.id === lastCreatedId ? 'latest' : ''}"><p>${escape(entry.report?.quote || entry.transcript)}</p><footer><span>${escape(dateLabel(entry.timestamp))} · ${entry.isDemo ? 'Demo story' : 'Resident report'}</span>${entry.id === lastCreatedId ? '<span class="latest-tag">Just added</span>' : ''}</footer></blockquote>`).join('') || '<p class="loading-copy">The next report adds a resident’s perspective.</p>'}</div></section>
    ${official ? `<details class="official-text"><summary>Message to the municipality · municipal reporting channel (demo)</summary><p lang="nl">${escape(official)}</p></details>` : ''}
  `;
  const currentStep = STATUS_ORDER.indexOf(item.status);
  document.querySelectorAll('[data-status]').forEach((button, index) => {
    button.classList.toggle('is-current', index === currentStep);
    button.classList.toggle('is-past', index < currentStep);
    button.setAttribute('aria-pressed', String(index === currentStep));
    button.disabled = pendingStatus || resetPending;
    button.querySelector('.step-icon').innerHTML = icon(index < currentStep ? 'check' : STATUS_ICON[button.dataset.status]);
  });
}

function selectCase(id) {
  if (id === selectedId || !cases.some((item) => item.id === id)) return;
  selectedId = id;
  $('#measure-form').hidden = true;
  renderCaseList();
  renderEvidence();
  renderMap();
  $('#case-evidence').scrollTop = 0;
}

function renderMap() {
  mapView?.update(cases, selectedId, lastCreatedCaseId);
}

function initializeMap() {
  mapView = createIncidentMap({ location: locationConfig, onSelect: selectCase });
  map = mapView?.map || null;
}

function statusMessage(status, item, measure) {
  if (status === 'fixed') return `Your report: fixed — ${measure || 'Safety improvement completed'}. ${totalFor(item)} people made this visible.`;
  if (status === 'measure_planned') return `Measure planned: ${measure}.`;
  if (status === 'assigned') return 'Your report has an owner: the municipal traffic team is reviewing the evidence.';
  return 'The case is open and collecting evidence.';
}

async function changeStatus(status, measure = null) {
  const item = currentCase();
  if (!item || pendingStatus || resetPending) return;
  const caseId = item.id;
  const startEpoch = epoch;
  // A read started before this mutation must not replace the updated case.
  requestVersion += 1;
  activeRequest?.abort();
  pendingStatus = true;
  renderEvidence();
  const message = statusMessage(status, item, measure || item.measure);
  try {
    const updated = await api(`/api/cases/${encodeURIComponent(caseId)}/status`, { method: 'POST', body: JSON.stringify({ status, measure: measure || item.measure || null, message }) });
    if (startEpoch !== epoch) return;
    const result = updated.case || updated;
    const position = cases.findIndex((entry) => entry.id === caseId);
    if (position !== -1) cases[position] = { ...cases[position], ...result };
    $('#measure-form').hidden = true;
    send('CASE_STATUS_UPDATE', { caseId, status: result.status || status, measure: result.measure ?? measure ?? item.measure ?? null, message }, 'dashboard');
    notify(status === 'fixed' ? 'Fixed. The update has been sent to the reporter.' : status === 'assigned' ? 'Case assigned. A person now owns the next step.' : status === 'measure_planned' ? 'Measure planned. The reporter will hear what happens next.' : 'Case reopened. Evidence stays in one place.');
  } catch (error) {
    if (startEpoch === epoch) notify(error.message, true);
  } finally {
    if (startEpoch === epoch) { pendingStatus = false; render(); await loadCases({ showError: false }); }
  }
}

function clearForReset() {
  epoch += 1;
  requestVersion += 1;
  activeRequest?.abort();
  pendingStatus = false;
  resetPending = true;
  lastCreatedId = null;
  lastCreatedCaseId = null;
  clearTimeout(lateRefreshTimer);
  $('#measure-form').hidden = true;
  $('#reset-demo').disabled = true;
  document.querySelectorAll('[data-status]').forEach((button) => { button.disabled = true; });
}

async function resetDemo({ broadcast = false, resetId } = {}) {
  if (broadcast && resetPending) return;
  clearForReset();
  const startEpoch = epoch;
  try {
    await api('/api/reset', { method: 'POST', body: JSON.stringify({ resetId: resetId || `dashboard-${Date.now()}` }) });
    if (startEpoch !== epoch) return;
    if (broadcast) send('RESET_DEMO', {}, 'dashboard');
    selectedId = null;
    await loadCases({ keepSelection: false });
    if (startEpoch !== epoch) return;
    $('#case-evidence').scrollTop = 0;
    notify('Demo restored. Ready for the next story.');
    lateRefreshTimer = setTimeout(() => { if (startEpoch === epoch) loadCases({ showError: false }); }, 450);
  } catch (error) { if (startEpoch === epoch) notify(error.message, true); }
  finally { if (startEpoch === epoch) { resetPending = false; $('#reset-demo').disabled = false; renderEvidence(); } }
}

$('#case-list').addEventListener('click', (event) => { const row = event.target.closest('[data-case-id]'); if (row) selectCase(row.dataset.caseId); });
$('#map-mode').addEventListener('click', () => mapView?.recenter());
$('#reset-demo').addEventListener('click', () => resetDemo({ broadcast: true }));
$('#case-evidence').addEventListener('click', (event) => { if (event.target.closest('#retry-cases')) loadCases(); });
$('#close-dashboard').addEventListener('click', () => send('UI', { action: 'hide_dashboard' }, 'dashboard'));
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { $('#measure-form').hidden = true; send('UI', { action: 'hide_dashboard' }, 'dashboard'); } });
document.querySelectorAll('[data-status]').forEach((button) => button.addEventListener('click', () => {
  if (button.dataset.status === 'measure_planned') {
    $('#measure-form').hidden = false;
    $('#measure-input').value = currentCase()?.measure || FALLBACK_MEASURE;
    $('#measure-input').focus();
    $('#measure-input').select();
  } else changeStatus(button.dataset.status);
}));
$('#cancel-measure').addEventListener('click', () => { $('#measure-form').hidden = true; $('[data-status="measure_planned"]').focus(); });
$('#measure-form').addEventListener('submit', (event) => { event.preventDefault(); const measure = $('#measure-input').value.trim(); if (measure) changeStatus('measure_planned', measure); });

on('REPORT_CREATED', async (payload, message) => {
  if (message.from === 'dashboard') return;
  lastCreatedId = payload.reportId;
  lastCreatedCaseId = payload.caseId;
  const startEpoch = epoch;
  await loadCases();
  if (startEpoch !== epoch) return;
  if (payload.caseId && cases.some((item) => item.id === payload.caseId)) selectCase(payload.caseId);
  renderEvidence();
  notify(`A new story made this location more visible. Report #${payload.reportNumber || totalFor(currentCase())}.`);
});
on('RESET_DEMO', (payload, message) => { if (message.from !== 'dashboard') resetDemo({ resetId: String(message.ts) }); });
on('UI', (payload, message) => { if (message.from !== 'dashboard' && payload.action === 'show_dashboard') { loadCases({ showError: false }); setTimeout(() => map?.invalidateSize({ animate: false }), 120); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !resetPending) loadCases({ showError: false }); });

try {
  await prepareRefreshSession(() => {
    lastCreatedId = null; lastCreatedCaseId = null;
    loadCases({ showError: false });
  });
  locationConfig = await getLocation();
  $('#city-name').textContent = locationConfig.city || 'Local area';
  $('#area-name').textContent = locationConfig.area || 'Local near-misses';
  initializeMap();
  await loadCases();
} catch (error) {
  $('#case-evidence').innerHTML = '<div class="empty-state"><span class="empty-mark" aria-hidden="true"></span><h2>The location could not be loaded.</h2><p>Check shared/location.json and restart the local server.</p></div>';
  $('#evidence-card').setAttribute('aria-busy', 'false');
  notify(error.message, true);
}
