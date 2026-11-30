// Refresh is a rehearsal boundary. Opening a page or switching views keeps reports.
// Use a separate channel so the simulator's shared bus contract stays unchanged.
export async function prepareRefreshSession(onCleared = () => {}) {
  const channel = new BroadcastChannel('bijna-manual-report-cleanup');
  channel.onmessage = event => { if (event.data?.type === 'manual-reports-cleared') onCleared(); };
  const ownRefresh = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  let parentRefresh = false;
  let parentToken;
  // Consume the parent's refresh once: opening a dashboard iframe later must not
  // delete a report made after that refresh.
  try {
    parentToken = String(window.top.performance.timeOrigin);
    parentRefresh = window.top !== window && window.top.performance.getEntriesByType('navigation')[0]?.type === 'reload'
      && sessionStorage.getItem('bijna-cleaned-parent-refresh') !== parentToken;
  } catch {}
  if (!ownRefresh && !parentRefresh) return;
  const response = await fetch('/api/reports/clear-manual', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  if (!response.ok) throw new Error('Could not clear your previous reports. Reload to retry.');
  const result = await response.json();
  try { if (parentToken) sessionStorage.setItem('bijna-cleaned-parent-refresh', parentToken); } catch {}
  if (result.removedReports) channel.postMessage({ type: 'manual-reports-cleared' });
}
