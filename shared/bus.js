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
