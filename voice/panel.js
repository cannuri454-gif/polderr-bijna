import { send, on } from '../shared/bus.js';
import './debug.js';
import { prepareRefreshSession } from './refresh-session.js';
import { icon, mountIcons } from './icons.js';

mountIcons();
import { getLocation, DEMO_TRANSCRIPT } from './config.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const embedded = params.has('embed');
const collecting = params.has('collect');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let junction;
let demoMode = params.has('demo') && !collecting;
let state = 'idle';
let session = 0;
let activeContext = null;
let recognition = null;
let finalTranscript = '';
let interimTranscript = '';
let recognitionBase = '';
let startedAt = 0;
let lastSpeechAt = 0;
let lastPartialText = '';
let partialVersion = 0;
let partialController = null;
let finalController = null;
let partialBusy = false;
let finishPromise = null;
let demoTimer = null;
let demoIndex = 0;
let currentCaseId = null;
let createdResult = null;
let latestReport = null;
let needsGesture = false;
let resets = new Set();
const fieldTokens = new Map();
const messages = {
  idle: 'Ready when you are', listening: 'Listening to your story',
  structuring: 'Structuring your report', routing: 'Joining the evidence', sent: 'Report received',
  error: 'Ready to retry', resetting: 'Resetting rehearsal'
};

function setRoutingStep(id, text, complete = false) {
  const element = document.getElementById(id);
  element.innerHTML = icon(complete ? 'checkCircle' : 'circle') + '<span></span>';
  element.lastElementChild.textContent = text;
}
function showError(message = '') { $('error').textContent = message; $('error').hidden = !message; }
function setState(next) {
  state = next;
  document.body.dataset.state = next;
  $('state-label').textContent = messages[next] || next;
  $('state-chip').dataset.state = next;
  document.body.classList.toggle('is-listening', next === 'listening');
  const busy = ['structuring', 'routing', 'resetting'].includes(next);
  $('mic-button').disabled = busy || !junction;
  $('language').disabled = busy || next === 'listening';
  $('demo-button').disabled = busy;
  $('typed-submit').disabled = busy || !junction;
  $('mic-label').textContent = next === 'listening' ? 'Finish & send report' : next === 'sent' ? 'Start another report' : next === 'error' ? 'Retry sending report' : 'Start report';
  $('mic-button').setAttribute('aria-label', $('mic-label').textContent);
}
function progress(stage) {
  setState(stage);
  send('REPORT_PROGRESS', { reportId: activeContext.reportId, stage }, 'panel');
}
async function api(path, data, signal) {
  const response = await fetch(path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data), signal
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}
function allText() { return `${finalTranscript} ${interimTranscript}`.trim().replace(/\s+/g, ' '); }
function updateTranscript() {
  $('final-transcript').textContent = finalTranscript + (finalTranscript ? ' ' : '');
  $('interim-transcript').textContent = interimTranscript;
  $('transcript-placeholder').hidden = !!allText();
  const frame = document.querySelector('.transcript-frame');
  frame.scrollTop = frame.scrollHeight;
}
function displayField(element, value, animate = true) {
  const text = Array.isArray(value) ? value.join(' · ') : value;
  if (!text) return;
  if (element.dataset.value === String(text)) return;
  element.dataset.value = String(text);
  element.classList.remove('unknown');
  const token = (fieldTokens.get(element) || 0) + 1;
  fieldTokens.set(element, token);
  if (!animate || reducedMotion.matches) { element.textContent = text; return; }
  const begin = performance.now();
  element.classList.remove('changed');
  element.classList.add('changed');
  function tick(now) {
    if (fieldTokens.get(element) !== token) return;
    const progress = Math.min(1, (now - begin) / 180);
    element.textContent = String(text).slice(0, Math.max(1, Math.ceil(String(text).length * progress)));
    if (progress < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
function renderReport(report, animate = true, final = false) {
  latestReport = report;
  for (const element of document.querySelectorAll('[data-field]')) {
    const value = report[element.dataset.field];
    if (final && (!value || (Array.isArray(value) && !value.length))) {
      fieldTokens.set(element, (fieldTokens.get(element) || 0) + 1);
      element.className = 'unknown'; element.textContent = 'Not mentioned'; delete element.dataset.value;
    } else displayField(element, value, animate);
  }
  if (report.official_text_nl) {
    $('official-text').textContent = report.official_text_nl;
    $('official-message').hidden = false;
  }
  const mode = report._extraction?.provider || report._extraction?.source || report._extraction?.method || report._extraction?.mode;
  $('extraction-mode').textContent = mode && /gemini|llm/i.test(mode) ? 'AI assisted' : 'Offline mode';
}
function clearView() {
  finalTranscript = ''; interimTranscript = ''; lastPartialText = ''; latestReport = null;
  currentCaseId = null; createdResult = null; needsGesture = false;
  $('recording-clock').textContent = '00:00';
  $('success-card').hidden = true; $('route-progress').hidden = true;
  $('official-message').hidden = true; $('official-message').open = false;
  $('case-notification').hidden = true;
  $('official-text').textContent = '';
  for (const element of document.querySelectorAll('[data-field]')) {
    fieldTokens.set(element, (fieldTokens.get(element) || 0) + 1);
    element.textContent = element.dataset.field === 'what_happened' ? 'Waiting for your story' : 'Not yet mentioned';
    element.className = 'unknown'; delete element.dataset.value;
  }
  setRoutingStep('structured-step', 'Structured report');
  setRoutingStep('routing-step', 'Finding the road manager');
  setRoutingStep('case-step', 'Joining the evidence');
  showError(); updateTranscript();
}
function stopResources() {
  clearInterval(demoTimer); demoTimer = null;
  partialController?.abort(); finalController?.abort();
  partialVersion++; partialBusy = false;
  if (recognition) { recognition.onend = null; recognition.onresult = null; try { recognition.abort(); } catch {} recognition = null; }
}
function showContext(context) {
  $('location-name').textContent = context.locationName || junction.name;
  $('area').textContent = junction.area;
  const date = new Date(context.timestamp);
  const formatDate = value => value.toLocaleDateString('en-GB', { timeZone: 'Europe/Amsterdam' });
  const dayLabel = Number.isFinite(date.getTime()) && formatDate(date) === formatDate(new Date()) ? 'today' : Number.isFinite(date.getTime()) ? formatDate(date) : '';
  $('context-time').textContent = Number.isFinite(date.getTime()) ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' }) + ' · ' + dayLabel : 'Time unavailable';
  $('context-speed').textContent = Number.isFinite(context.speedKmh) ? `${context.speedKmh} km/h at trigger` : '';
}
function contextForStandalone() {
  return { reportId: crypto.randomUUID(), intersectionId: junction.intersectionId,
    locationName: junction.name, street: junction.street, lat: junction.lat, lng: junction.lng,
    timestamp: new Date().toISOString(), speedKmh: collecting ? null : 27,
    eventType: 'near_miss', involved: collecting ? [] : ['car', 'cyclist'], trigger: 'panel_button' };
}
async function startReport(context, typed = false) {
  if (!junction || state === 'resetting') return;
  if (activeContext?.reportId === context.reportId && state !== 'idle') return;
  // A late or duplicate wheel event cannot replace a report already being saved.
  if (['listening', 'structuring', 'routing'].includes(state)) return;
  session++; stopResources(); clearView(); finishPromise = null;
  activeContext = { ...context, street: context.street || junction.street };
  startedAt = Date.now(); lastSpeechAt = startedAt; demoIndex = 0;
  showContext(activeContext);
  $('demo-data-label').hidden = !demoMode;
  $('listening-hint').textContent = demoMode ? 'Demo story · No microphone or network needed.' : 'Say what happened. Press REPORT again when you’re done.';
  progress('listening');
  if (typed) return;
  if (demoMode) playDemo(); else startRecognition(session);
}
function playDemo() {
  const words = DEMO_TRANSCRIPT.split(' ');
  const thisSession = session;
  demoTimer = setInterval(() => {
    if (session !== thisSession || state !== 'listening') { clearInterval(demoTimer); return; }
    demoIndex++;
    finalTranscript = words.slice(0, Math.max(0, demoIndex - 3)).join(' ');
    interimTranscript = words.slice(Math.max(0, demoIndex - 3), demoIndex).join(' ');
    lastSpeechAt = Date.now(); updateTranscript();
    if (demoIndex >= words.length) {
      clearInterval(demoTimer); demoTimer = null;
      finalTranscript = DEMO_TRANSCRIPT; interimTranscript = ''; updateTranscript();
      // Four seconds of silence gives the presenter time to press the wheel.
    }
  }, 245);
}
function startRecognition(thisSession) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { microphoneFallback('Speech recognition is unavailable in this browser. Use Chrome, type your story, or try Demo mode.'); return; }
  recognitionBase = finalTranscript;
  const speech = new SpeechRecognition(); recognition = speech;
  speech.lang = $('language').value; speech.continuous = true; speech.interimResults = true;
  speech.onresult = (event) => {
    if (session !== thisSession || !['listening', 'structuring'].includes(state)) return;
    let final = '', interim = '';
    for (let i = 0; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) final += result[0].transcript + ' '; else interim += result[0].transcript + ' ';
    }
    finalTranscript = `${recognitionBase} ${final}`.trim(); interimTranscript = interim.trim();
    lastSpeechAt = Date.now(); updateTranscript();
  };
  speech.onerror = (event) => {
    if (session !== thisSession || state !== 'listening' || event.error === 'aborted') return;
    if (event.error === 'no-speech') return;
    microphoneFallback(event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'Microphone access is blocked. Allow it for localhost:8000, or use Demo mode. In an iframe, try opening this panel in a second Chrome window.'
      : `Speech recognition stopped (${event.error}). Your words are preserved. Finish this report, type, or try Demo mode.`);
  };
  speech.onend = () => {
    if (session !== thisSession || state !== 'listening' || needsGesture) return;
    if (interimTranscript) { finalTranscript = allText(); interimTranscript = ''; updateTranscript(); }
    // Chrome may end a continuous session. Restart only while capture is active.
    setTimeout(() => { if (session === thisSession && state === 'listening' && !needsGesture) startRecognition(thisSession); }, 180);
  };
  try { speech.start(); } catch { microphoneFallback('Click Start report in this window to enable the microphone, or use Demo mode.'); }
}
function microphoneFallback(message) {
  needsGesture = true;
  if (recognition) { recognition.onend = null; try { recognition.abort(); } catch {} }
  showError(message);
  $('listening-hint').textContent = 'Your report is still open. Demo mode and typing are available.';
}
async function requestPartial() {
  if (state !== 'listening') return;
  const transcript = allText();
  if (transcript.length < 8 || transcript === lastPartialText) return;
  lastPartialText = transcript;
  partialController?.abort();
  const controller = new AbortController(); partialController = controller;
  const version = ++partialVersion, thisSession = session;
  partialBusy = true;
  try {
    const report = await api('/api/extract', { transcript, context: activeContext, mode: 'partial' }, controller.signal);
    if (version === partialVersion && thisSession === session && state === 'listening') renderReport(report);
  } catch (error) {
    if (error.name !== 'AbortError' && thisSession === session) $('extraction-mode').textContent = 'Reconnecting';
  } finally { if (version === partialVersion) partialBusy = false; }
}
async function finalize() {
  if (finishPromise) return finishPromise;
  if (!activeContext || !['listening', 'error'].includes(state)) return;
  const thisSession = session;
  finishPromise = (async () => {
    clearInterval(demoTimer); demoTimer = null;
    partialVersion++; partialController?.abort(); partialBusy = false;
    progress('structuring'); showError();
    if (recognition) {
      const speech = recognition;
      // Give Chrome its final result before freezing the transcript.
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        speech.onend = finish;
        try { speech.stop(); } catch { finish(); }
        setTimeout(finish, 300);
      });
      speech.onresult = null; recognition = null;
    }
    if (session !== thisSession) return;
    const transcript = allText();
    finalTranscript = transcript; interimTranscript = ''; updateTranscript();
    if (!transcript) {
      setState('idle'); activeContext = null;
      showError('No words captured yet. Start again, type your story, or try the demo.');
      return;
    }
    $('route-progress').hidden = false;
    try {
      const controller = new AbortController(); finalController = controller;
      const report = await api('/api/extract', { transcript, context: activeContext, mode: 'final' }, controller.signal);
      if (session !== thisSession) return;
      renderReport(report, true, true);
      setRoutingStep('structured-step', 'Structured report', true);
      setRoutingStep('routing-step', 'Routing to the road manager…');
      progress('routing');
      const result = await api('/api/reports', { reportId: activeContext.reportId, transcript, context: activeContext, report, isDemo: demoMode }, controller.signal);
      if (session !== thisSession) return;
      createdResult = result; currentCaseId = result.caseId;
      const stats = result.caseStats;
      setRoutingStep('routing-step', `${result.routedTo.authority} — ${result.routedTo.basis}`, true);
      setRoutingStep('case-step', `Report #${result.reportNumber} · ${stats.cyclists} of ${stats.total} involve cyclists · peaks ${formatPeaks(stats.peakTimes)}`, true);
      $('success-title').textContent = `You’re part of ${stats.total} voices here.`;
      $('success-stats').textContent = `Report #${result.reportNumber} · ${stats.cyclists} of ${stats.total} involve cyclists · peaks ${formatPeaks(stats.peakTimes)}`;
      $('success-routing').textContent = `Routed to ${result.routedTo.authority}. A public case, with an owner and a response deadline.`;
      $('success-card').hidden = false;
      $('listening-hint').textContent = 'Your report joined the case. You’ll see its progress here.';
      progress('sent');
      send('REPORT_CREATED', { reportId: activeContext.reportId, caseId: result.caseId,
        reportNumber: result.reportNumber, title: report.title, routedTo: result.routedTo, caseStats: stats }, 'panel');
      if (embedded) setTimeout(() => {
        if (session === thisSession && state === 'sent') $('success-card').scrollIntoView({ behavior: 'instant', block: 'end' });
      }, 210);
    } catch (error) {
      if (session === thisSession && error.name !== 'AbortError') {
        setState('error'); showError(`Your story is preserved. ${error.message} Click Retry sending report when the local server is available.`);
      }
    }
  })();
  try { await finishPromise; } finally { if (session === thisSession) finishPromise = null; }
}
function formatPeaks(peaks) { return Array.isArray(peaks) ? peaks.map(p => typeof p === 'string' ? p : p.label || p.time || '').join(' & ') : peaks || 'not yet known'; }
async function ownStart() {
  if (!junction || state === 'resetting') return;
  if (state === 'listening' || state === 'error') return finalize();
  const context = contextForStandalone();
  send('REPORT_START', context, 'panel');
  return startReport(context);
}
async function resetLocal(msg, alreadyReset = false) {
  const resetId = String(msg.ts);
  if (resets.has(resetId)) return;
  resets.add(resetId);
  if (resets.size > 30) resets = new Set([resetId]);
  session++; stopResources(); activeContext = null; finishPromise = null; clearView(); setState('resetting');
  try { if (!alreadyReset) await api('/api/reset', { resetId }); }
  catch (error) { showError(`Could not restore demo data: ${error.message}`); }
  $('listening-hint').textContent = 'One button. A few words. A collective voice.';
  $('context-time').textContent = 'Time captured when you start'; $('context-speed').textContent = '';
  window.scrollTo(0, 0);
  setState('idle');
}
function updateDemoButton() {
  $('demo-button').setAttribute('aria-pressed', String(demoMode));
  $('demo-button').innerHTML = demoMode ? 'Demo mode on <kbd>D</kbd>' : 'Try a demo <kbd>D</kbd>';
  $('demo-data-label').hidden = !demoMode;
}
async function toggleDemo() {
  if (collecting || ['structuring', 'routing', 'resetting'].includes(state)) return;
  if (state === 'listening') {
    if (!needsGesture) return;
    session++; stopResources(); activeContext = null; setState('idle');
  }
  demoMode = !demoMode; updateDemoButton();
  if (demoMode) await ownStart();
}

on('REPORT_START', (context, msg) => {
  if (params.has('debug')) console.log('[bus received]', msg);
  if (msg.from !== 'panel') startReport(context);
});
on('REPORT_STOP', (payload, msg) => {
  if (params.has('debug')) console.log('[bus received]', msg);
  if (msg.from !== 'panel' && activeContext?.reportId === payload.reportId) finalize();
});
on('RESET_DEMO', (_payload, msg) => { resetLocal(msg); });
on('CASE_STATUS_UPDATE', (payload, msg) => {
  if (params.has('debug')) console.log('[bus received]', msg);
  if (payload.caseId !== currentCaseId) return;
  const status = payload.status.replaceAll('_', ' ');
  $('case-notification').textContent = payload.status === 'fixed'
    ? `Your report: fixed — ${payload.measure || 'the measure is complete'}. ${createdResult?.caseStats.total || ''} people made this visible.`
    : `Your report: ${status}${payload.measure ? ' — ' + payload.measure : ''}${payload.message ? '. ' + payload.message : ''}`;
  $('case-notification').hidden = false;
  if (embedded) $('case-notification').scrollIntoView({ behavior: 'instant', block: 'end' });
});
$('mic-button').addEventListener('click', ownStart);
$('demo-button').addEventListener('click', toggleDemo);
$('reset-button').addEventListener('click', () => send('RESET_DEMO', {}, 'panel'));
$('show-dashboard').addEventListener('click', () => {
  send('UI', { action: 'show_dashboard' }, 'panel');
  if (!embedded) window.open('./dashboard.html', 'bijna-dashboard');
});
$('typed-submit').addEventListener('click', async () => {
  const transcript = $('typed-story').value.trim();
  if (!transcript || !junction) return;
  if (state !== 'listening') {
    demoMode = false; updateDemoButton();
    const context = contextForStandalone(); send('REPORT_START', context, 'panel'); await startReport(context, true);
  }
  if (state !== 'listening') return;
  clearInterval(demoTimer); demoTimer = null;
  if (recognition) { recognition.onend = null; recognition.onresult = null; try { recognition.abort(); } catch {} recognition = null; }
  finalTranscript = transcript; interimTranscript = ''; lastSpeechAt = Date.now(); updateTranscript();
  await requestPartial(); await finalize();
});
document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || /INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY/.test(event.target.tagName)) return;
  if (event.key.toLowerCase() === 'd') { event.preventDefault(); toggleDemo(); }
  if (event.code === 'Space' && !embedded) { event.preventDefault(); ownStart(); }
});
setInterval(requestPartial, 2500);
setInterval(() => {
  if (state !== 'listening') return;
  const elapsed = Math.floor((Date.now() - startedAt) / 1000);
  $('recording-clock').textContent = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  if (allText() && Date.now() - lastSpeechAt >= 4000 && !demoTimer) finalize();
}, 250);
window.addEventListener('beforeunload', stopResources);
async function init() {
  setState('resetting');
  try {
    await prepareRefreshSession(() => {
      if (demoMode) return;
      session++; stopResources(); activeContext = null; finishPromise = null;
      clearView(); setState('idle');
    });
    junction = await getLocation();
    $('location-name').textContent = junction.name; $('area').textContent = junction.area;
    if (collecting) {
      document.title = 'Bijna · Share a local story';
      document.querySelector('.page-heading h1').textContent = 'Your street. Your story.';
      document.querySelector('.page-heading>p').textContent = 'Share a 10–20 second near-miss story about this junction.';
      $('demo-button').hidden = true;
      $('listening-hint').textContent = 'Share only a story you experienced. Your transcript joins the public evidence file.';
    }
    setState('idle'); updateDemoButton();
    // Loading the page never asks for microphone access; the button or wheel starts it.
  } catch (error) { setState('error'); showError(`${error.message} Start the local server and reload this page.`); }
}
init();
