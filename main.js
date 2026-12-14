// Independent of the theme. Only append extension-owned DOM; never move app nodes.
const EVERY = 120_000;
const svg = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M16 8a6 6 0 1 0 0 4M16 3v5h-5"/></svg>';
const chevrons = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const minimizeIcon = chevrons('M6 5l4 4 4-4M6 11l4 4 4-4');
const restoreIcon = chevrons('M6 9l4-4 4 4M6 15l4-4 4 4');
// The minimized row shows only the main shared pools, not model-specific allowances.
const RING_WINDOWS = { '5-hour': '5h', Weekly: 'Wk' };
// OpenAI mark from simple-icons 16.38.0 (CC0); the others are text glyphs.
const OPENAI_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/></svg>';
const MARKS = { 'claude-bin': '✳', 'agy-bin': '✦' };
const make = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

function markNode(id) {
  const node = make('span', 'su-mark');
  if (id === 'chatgpt') { node.classList.add('su-mark-icon'); node.innerHTML = OPENAI_ICON; }
  else node.textContent = MARKS[id] || '•';
  return node;
}

export function resetText(value, now = Date.now()) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return 'Reset unavailable';
  const minutes = Math.ceil((date.getTime() - now) / 60000);
  if (minutes <= 0) return 'Reset due';
  if (minutes < 60) return `Resets in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Resets in ${hours}h ${minutes % 60}m`;
  return `Resets in ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function activate(api) {
  const root = api.root || document.getElementById('root');
  const prefix = (api.getContext?.().prefix || '').replace(/\/$/, '');
  // Outer wrapper so the minimize control and the minimized row live outside the <details>.
  const strip = make('div', 'su-strip');
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Subscription usage');
  const details = make('details', 'su-details');
  // Matches the host UI's mobile breakpoint. Mobile defaults collapsed; each form factor keeps its own choice.
  const mobile = matchMedia('(width <= 767px)').matches;
  const suffix = mobile ? ':mobile' : '';
  const storageKey = `term-llm:subscription-usage:expanded${suffix}`;
  // Starts minimized to the rings. The earlier key was rewritten as "false" on
  // every load, so a new key is the only way the new default reaches browsers
  // that already used the panel; a choice made after this sticks.
  const minimizedKey = `term-llm:subscription-usage:minimized-v2${suffix}`;
  const stored = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const store = (key, value) => { try { localStorage.setItem(key, String(value)); } catch { /* Storage may be unavailable. */ } };
  const saved = stored(storageKey);
  details.open = saved == null ? !mobile : saved === 'true';
  const summary = make('summary', 'su-summary');
  summary.append(make('span', 'su-chevron', '›'), make('span', 'su-title', 'Subscription usage'));
  const body = make('div', 'su-body');
  const grid = make('div', 'su-grid');
  const explanation = make('p', 'su-explanation', 'Plan limits, not token counts.');
  const footer = make('div', 'su-footer');
  const note = make('span', 'su-freshness', 'Checking plan limits…');
  const refresh = make('button', 'su-refresh');
  refresh.type = 'button';
  refresh.title = 'Refresh subscription usage';
  refresh.setAttribute('aria-label', 'Refresh subscription usage');
  refresh.innerHTML = svg;
  footer.append(note, refresh);
  body.append(grid, explanation, footer);
  details.append(summary, body);
  const minimize = make('button', 'su-icon-button su-minimize');
  minimize.type = 'button';
  minimize.title = 'Minimize to one row';
  minimize.setAttribute('aria-label', 'Minimize subscription usage');
  minimize.innerHTML = minimizeIcon;
  const mini = make('div', 'su-mini');
  const rings = make('div', 'su-rings');
  const restore = make('button', 'su-icon-button su-restore');
  restore.type = 'button';
  restore.title = 'Show subscription usage';
  restore.setAttribute('aria-label', 'Show subscription usage');
  restore.innerHTML = restoreIcon;
  mini.append(rings, restore);
  strip.append(details, minimize, mini);

  function setMinimized(value, focus) {
    strip.classList.toggle('su-is-minimized', value);
    details.hidden = value;
    minimize.hidden = value;
    mini.hidden = !value;
    store(minimizedKey, value);
    if (focus) (value ? restore : summary).focus();
  }
  setMinimized((stored(minimizedKey) ?? 'true') === 'true', false);
  minimize.addEventListener('click', () => setMinimized(true, true));
  restore.addEventListener('click', () => setMinimized(false, true));
  function onToggle() { store(storageKey, details.open); }
  details.addEventListener('toggle', onToggle);
  // Hover tooltips must be dismissable without moving the pointer.
  rings.addEventListener('keydown', event => { if (event.key === 'Escape') event.target.blur?.(); });
  let data = null;
  let failed = false;
  let busy = false;
  let disposed = false;
  let controller = null;
  let lastFetch = 0;
  let lastRender = '';
  let frame = 0;

  // Minimized view: one compact chip per provider, one thin bar per shared pool
  // (5-hour above weekly). Exact numbers and resets live in the tooltip.
  function chip(p, items, old, extras = []) {
    const level = items.some(i => i.level === 'critical') ? 'critical' : items.some(i => i.level === 'warn') ? 'warn' : 'normal';
    const item = make('span', 'su-chip');
    item.dataset.provider = p.id;
    item.dataset.level = level;
    item.classList.toggle('su-old', !!old || items.every(i => i.expired));
    item.tabIndex = 0;
    item.setAttribute('role', 'img');
    const summary = items.map(i => `${i.w.label} ${Math.round(i.used)}% used, ${resetText(i.w.resets_at).toLowerCase()}`).join('; ');
    item.setAttribute('aria-label', `${p.name} usage${old ? ', last known' : ''}: ${summary}`);
    const bars = make('span', 'su-bars');
    const tip = make('span', 'su-tip');
    tip.setAttribute('aria-hidden', 'true');
    const tipHead = make('span', 'su-tip-head');
    tipHead.append(markNode(p.id), make('strong', null, p.name));
    if (old) tipHead.append(make('span', 'su-status', 'Last known'));
    tip.append(tipHead);
    for (const i of items) {
      const bar = make('span', 'su-bar');
      bar.dataset.level = i.level;
      const fill = make('span', 'su-bar-fill');
      // A visible sliver for tiny non-zero values; exact zero stays empty.
      fill.style.width = `${i.used > 0 ? Math.max(i.used, 6) : 0}%`;
      bar.append(fill);
      bars.append(bar);
      const reportedZero = p.id === 'chatgpt' && i.used === 0;
      const row = make('span', 'su-tip-row');
      row.dataset.level = i.level;
      row.append(make('span', 'su-tip-window', i.w.label),
        make('span', 'su-tip-percent', reportedZero ? '0% reported' : `${Number(i.used.toFixed(1))}% used`),
        make('span', 'su-tip-reset', resetText(i.w.resets_at)));
      tip.append(row);
    }
    // Separate allowances (e.g. Gemini's Claude & GPT pool) appear only in the tooltip.
    let group = null;
    for (const i of extras) {
      if (i.w.group !== group) {
        group = i.w.group;
        tip.append(make('span', 'su-tip-group', group));
      }
      const row = make('span', 'su-tip-row');
      row.dataset.level = i.level;
      row.append(make('span', 'su-tip-window', i.w.label),
        make('span', 'su-tip-percent', `${Number(i.used.toFixed(1))}% used`),
        make('span', 'su-tip-reset', resetText(i.w.resets_at)));
      tip.append(row);
    }
    if (extras.length) {
      const all = items.concat(extras).map(i => `${i.w.group ? `${i.w.group} ` : ''}${i.w.label} ${Math.round(i.used)}% used, ${resetText(i.w.resets_at).toLowerCase()}`).join('; ');
      item.setAttribute('aria-label', `${p.name} usage${old ? ', last known' : ''}: ${all}`);
    }
    item.append(markNode(p.id), bars, tip);
    return item;
  }

  function render() {
    // Hide providers this node has never reported (e.g. a Claude login without usage scope).
    const providers = (data?.providers || []).filter(p => p.windows?.length || !p.error || p.auth_needed);
    // Avoid observer feedback or replacing nodes on every streamed token.
    const key = JSON.stringify([providers, failed, busy, Math.floor(Date.now() / 60000)]);
    if (key === lastRender) return;
    lastRender = key;
    grid.replaceChildren();
    rings.replaceChildren();
    let stale = failed;
    for (const p of providers) {
      const card = make('section', 'su-card');
      card.dataset.provider = p.id;
      const head = make('div', 'su-head');
      head.append(markNode(p.id), make('h3', 'su-name', p.name));
      if (p.plan) head.append(make('span', 'su-plan', p.plan));
      const old = failed || !!p.error || (p.updated_at && Date.now() / 1000 - p.updated_at > 300);
      stale ||= old;
      if (old) head.append(make('span', 'su-status', p.auth_needed ? 'Sign-in needed' : p.updated_at ? 'Stale' : 'Unavailable'));
      card.append(head);
      if (p.auth_needed) card.append(make('div', 'su-empty', 'Run agy in a terminal to sign in again.'));
      else if (!p.windows?.length) {
        card.append(make('div', 'su-empty', p.error || failed ? 'Limits unavailable' : 'Loading limits…'));
      }
      let group = null;
      const chipItems = [];
      const chipExtras = [];
      for (const w of p.windows || []) {
        // Separate allowances inside one plan (e.g. Gemini's Claude & GPT pool) get a subheading.
        if ((w.group || null) !== group) {
          group = w.group || null;
          if (group) card.append(make('h4', 'su-group', group));
        }
        const row = make('div', 'su-window');
        const used = Math.max(0, Math.min(100, Number(w.used)));
        const expired = w.resets_at && new Date(w.resets_at).getTime() <= Date.now();
        row.dataset.level = used >= 90 || w.limit_reached ? 'critical' : used >= 70 ? 'warn' : 'normal';
        row.classList.toggle('su-old', !!old || !!expired);
        row.append(make('span', 'su-label', w.label));
        const track = make('div', 'su-track');
        track.setAttribute('role', 'meter');
        track.setAttribute('aria-label', `${p.name}${w.group ? ` ${w.group}` : ''} ${w.label} usage${old || expired ? ', last known' : ''}`);
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        track.setAttribute('aria-valuenow', String(used));
        const fill = make('span', 'su-fill');
        fill.style.width = `${used}%`;
        track.append(fill);
        const reportedZero = p.id === 'chatgpt' && used === 0;
        row.append(track, make('span', 'su-percent', reportedZero ? '0% reported' : `${Number(used.toFixed(1))}% used`));
        const reset = make('time', 'su-reset', resetText(w.resets_at));
        if (w.resets_at && Number.isFinite(new Date(w.resets_at).getTime())) {
          reset.dateTime = w.resets_at;
          reset.title = new Date(w.resets_at).toLocaleString();
        }
        row.append(reset);
        card.append(row);
        const entry = { w, used, level: row.dataset.level, expired };
        if (RING_WINDOWS[w.label] && !w.group) chipItems.push(entry);
        else if (w.group) chipExtras.push(entry);
      }
      if (chipItems.length) rings.append(chip(p, chipItems, old, chipExtras));
      if (p.id === 'chatgpt' && p.windows?.some(w => w.used === 0)) {
        card.append(make('p', 'su-provider-note', 'Zero reported does not mean zero tokens used.'));
      }
      if (p.updated_at) card.title = `Last checked ${new Date(p.updated_at * 1000).toLocaleTimeString()}. Provider-reported subscription limits, not just this conversation.`;
      grid.append(card);
    }
    if (!rings.childElementCount) {
      rings.append(make('span', 'su-mini-empty', busy && !failed ? 'Checking plan limits…' : 'Limits unavailable'));
    }
    const dates = providers.map(p => p.updated_at).filter(Boolean);
    const age = dates.length ? Math.max(0, Math.floor((Date.now() / 1000 - Math.min(...dates)) / 60)) : null;
    note.textContent = busy ? 'Updating plan limits…' : stale ? (dates.length ? 'Last known limits · refresh unavailable' : 'Plan limits unavailable · retry refresh') : `Plan usage · ${age == null ? 'checking' : age < 1 ? 'just updated' : `updated ${age}m ago`} · every 2m`;
    refresh.disabled = busy;
    refresh.classList.toggle('su-busy', busy);
  }

  function mount() {
    frame = 0;
    const panel = root.querySelector('.sidebar .sidebar-panel') || root.querySelector('.sidebar');
    if (panel && strip.parentElement !== panel) panel.append(strip);
  }

  async function load() {
    if (disposed || busy || document.visibilityState === 'hidden') return;
    busy = true;
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 50_000);
    render();
    try {
      const response = await fetch(`${prefix}/widgets/subscription-usage/usage`, {
        credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Usage unavailable');
      const next = await response.json();
      if (!Array.isArray(next.providers)) throw new Error('Invalid usage response');
      if (!disposed) { data = next; failed = false; lastFetch = Date.now(); }
    } catch {
      if (!disposed) failed = true;
    } finally {
      clearTimeout(timeout);
      busy = false;
      if (!disposed) render();
    }
  }

  function onVisible() {
    if (document.visibilityState === 'visible' && Date.now() - lastFetch >= EVERY) load();
  }
  refresh.addEventListener('click', load);
  document.addEventListener('visibilitychange', onVisible);
  const observer = new MutationObserver(() => { frame ||= requestAnimationFrame(mount); });
  observer.observe(root, { childList: true, subtree: true });
  const poll = setInterval(load, EVERY);
  const clock = setInterval(() => { if (document.visibilityState === 'visible') render(); }, 30_000);
  mount();
  render();
  load();
  return () => {
    disposed = true;
    controller?.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearInterval(poll);
    clearInterval(clock);
    document.removeEventListener('visibilitychange', onVisible);
    strip.remove();
  };
}
