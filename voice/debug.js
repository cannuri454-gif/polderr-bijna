// Observe every cross-page message without changing the exact shared bus contract.
if (new URLSearchParams(location.search).has('debug')) {
  const debugChannel = new BroadcastChannel('bijna');
  debugChannel.onmessage = ({ data }) => console.debug('[bus traffic]', data);
  addEventListener('beforeunload', () => debugChannel.close(), { once: true });
}
