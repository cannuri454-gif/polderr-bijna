// HUD: speedometer, status line, hint, toasts, notification card, title card, vignette, debug.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = {
      hud: $('hud'), speed: $('speed-num'), msg: $('msg'), hint: $('hint'), street: $('street-label'),
      toasts: $('toasts'), notify: $('notify'), title: $('titlecard'), vignette: $('vignette'), debug: $('debug'),
    };
    this.visible = true;
    this.vignette = 0;
    this.lastSpeed = -1;
  }

  toggle() { this.visible = !this.visible; this.el.hud.classList.toggle('off', !this.visible); }

  speed(kmh) {
    const v = Math.round(kmh);
    if (v !== this.lastSpeed) { this.el.speed.textContent = v; this.lastSpeed = v; }
  }

  street(text) { if (this.el.street.textContent !== text) this.el.street.textContent = text || ''; }

  message(html, kind = '') {
    const m = this.el.msg;
    if (!html) { m.classList.add('hidden'); return; }
    m.innerHTML = html;
    m.className = `msg ${kind}`;
  }

  hint(text) {
    const h = this.el.hint;
    if (!text) { h.classList.add('hidden'); return; }
    h.textContent = text;
    h.classList.remove('hidden');
  }

  toast(html, ms = 6000, kind = 'ok') {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.innerHTML = html;
    this.el.toasts.appendChild(t);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 600); }, ms);
  }

  notify(title, body, ms = 9000) {
    const n = this.el.notify;
    n.innerHTML = `<div class="n-app"><span class="n-logo">B</span>Bijna · now</div><div class="n-title">${title}</div><div class="n-body">${body}</div>`;
    n.classList.remove('hidden');
    requestAnimationFrame(() => n.classList.add('in'));
    clearTimeout(this.notifyTimer);
    this.notifyTimer = setTimeout(() => { n.classList.remove('in'); }, ms);
  }

  clearNotify() { clearTimeout(this.notifyTimer); this.el.notify.classList.remove('in'); }

  async titleCard(text, ms = 2600) {
    const c = this.el.title;
    c.querySelector('.inner').textContent = text;
    c.classList.remove('hidden');
    requestAnimationFrame(() => c.classList.add('in'));
    await new Promise((r) => setTimeout(r, ms));
    c.classList.remove('in');
    setTimeout(() => c.classList.add('hidden'), 900);
  }

  flash(amount = 1) { this.vignette = Math.min(1, this.vignette + amount); }

  update(dt) {
    if (this.vignette > 0) {
      this.vignette = Math.max(0, this.vignette - dt * 0.8);
      this.el.vignette.style.opacity = String(this.vignette);
    }
  }

  debug(text) {
    if (text == null) { this.el.debug.classList.add('hidden'); return; }
    this.el.debug.classList.remove('hidden');
    this.el.debug.textContent = text;
  }

  clearAll() {
    this.message('');
    this.hint('');
    this.clearNotify();
    this.el.toasts.innerHTML = '';
    this.vignette = 0;
    this.el.vignette.style.opacity = '0';
  }
}
