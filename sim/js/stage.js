// Stage shell: the voice panel (right 40 %) and the municipality dashboard (full screen) as
// same-origin iframes. Both load at start so they are already listening on the bus.
// If the partner's pages aren't there yet, a small stub stands in so rehearsals still work.

const PANEL_URL = '/voice/panel.html', DASH_URL = '/voice/dashboard.html';
const DIRECTOR_KEYS = new Set(['KeyM', 'Digit0', 'Digit3', 'KeyP', 'KeyH', 'Escape']);

async function exists(url) {
  try { const r = await fetch(url, { method: 'HEAD', cache: 'no-store' }); return r.ok; } catch { return false; }
}

export class Stage {
  constructor({ debug, demo, onDirectorKey }) {
    this.demo = demo;
    this.debug = debug;
    this.onDirectorKey = onDirectorKey;
    this.panelWrap = document.getElementById('panel-wrap');
    this.panelFrame = document.getElementById('panel-frame');
    this.dashWrap = document.getElementById('dash-wrap');
    this.dashFrame = document.getElementById('dash-frame');
    this.panelOpen = false;
    this.dashOpen = false;
    this.onDashboardClosed = null;
    this.panelStub = null;
    document.getElementById('dash-back').addEventListener('click', () => this.hideDashboard());
  }

  async load() {
    const q = `?embed=1${this.debug ? '&debug' : ''}`;
    const [hasPanel, hasDash] = await Promise.all([exists(PANEL_URL), exists(DASH_URL)]);
    this.hasPanel = hasPanel; this.hasDash = hasDash;
    if (hasPanel) this.panelFrame.src = PANEL_URL + q + (this.demo ? '&demo=1' : '');
    else {
      this.panelFrame.remove();
      this.panelStub = document.createElement('div');
      this.panelStub.className = 'stub';
      this.panelWrap.appendChild(this.panelStub);
      this.stubPanel({ status: 'Voice panel not connected yet (rehearsal stub).' });
    }
    if (hasDash) {
      this.dashFrame.src = DASH_URL + q;
      // Director keys keep working while the officer has focus inside the dashboard.
      this.dashFrame.addEventListener('load', () => {
        try {
          this.dashFrame.contentWindow.addEventListener('keydown', (e) => {
            const tag = (e.target?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
            if (DIRECTOR_KEYS.has(e.code)) { e.preventDefault(); this.onDirectorKey?.(e.code); }
          });
        } catch { /* cross-origin: ignore */ }
      });
    } else {
      this.dashFrame.remove();
      const stub = document.createElement('div');
      stub.className = 'stub';
      stub.innerHTML = '<div><b>Municipality dashboard</b><br><span style="opacity:.6">voice/dashboard.html is not there yet — press 3 for "A few months later".</span></div>';
      this.dashWrap.appendChild(stub);
    }
  }

  stubPanel({ status = '', fields = null }) {
    if (!this.panelStub) return;
    const rows = fields ? Object.entries(fields).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('') : '';
    this.panelStub.innerHTML = `<h3>Bijna report</h3><div class="muted">${status}</div>${rows ? `<dl>${rows}</dl>` : ''}`;
  }

  showPanel() { this.panelOpen = true; this.panelWrap.classList.add('open'); this.panelWrap.setAttribute('aria-hidden', 'false'); document.body.classList.add('panel-open'); }
  hidePanel() { this.panelOpen = false; this.panelWrap.classList.remove('open'); this.panelWrap.setAttribute('aria-hidden', 'true'); document.body.classList.remove('panel-open'); }
  togglePanel() { this.panelOpen ? this.hidePanel() : this.showPanel(); }

  showDashboard() {
    this.dashOpen = true;
    this.dashWrap.classList.remove('hidden');
    document.body.classList.add('dash-open');
    try { this.dashFrame.focus(); } catch {}
  }
  hideDashboard() {
    if (!this.dashOpen) return;
    this.dashOpen = false;
    this.dashWrap.classList.add('hidden');
    document.body.classList.remove('dash-open');
    window.focus();
    this.onDashboardClosed?.();
  }
  toggleDashboard() { this.dashOpen ? this.hideDashboard() : this.showDashboard(); }
}
