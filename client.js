const get = id => document.getElementById(id);
const rows = get('rows');
const rowHeight = 80;
const pageSize = 60;
const format = new Intl.NumberFormat('en-US');
const apiOrigin = document.querySelector('meta[name="wall-api"]')?.content ?? '';
const visitorLabels = {
  Automated: 'AI Agent',
  Desktop: 'Human Desktop',
  Phone: 'Human Mobile',
  Tablet: 'Human Tablet',
  Unknown: 'Device Unknown'
};
const pages = new Map();
const pending = new Set();
let top = 0;
let newest = 0;
let ownVisit;
let visitToken;
let starting = false;
let frame;
let rendered = '';
let cacheVersion = 0;

async function request(path, options) {
  const response = await fetch(apiOrigin + path, { cache: 'no-store', ...options });
  if (!response.ok) throw new Error('Wall unavailable');
  return response.json();
}

function updateStatus(online) {
  const badge = get('live');
  badge.classList.toggle('ready', online);
  badge.lastChild.textContent = online ? ' LIVE' : ' OFFLINE';
}

function rememberPage(start, results) {
  pages.delete(start);
  pages.set(start, new Map(results.map(visit => [visit.id, visit])));
  if (pages.size > 16) pages.delete(pages.keys().next().value);
  cacheVersion++;
}

function updateCounts(data) {
  get('height').textContent = format.format(data.top * rowHeight);
  get('count').textContent = format.format(data.top);
  get('agent-count').textContent = data.counts ? format.format(data.counts.agents) : '—';
  get('human-count').textContent = data.counts ? format.format(data.counts.humans) : '—';
}

function setTop(data) {
  if (data.top < top) return;
  newest = Math.max(newest, data.top);
  if (top !== data.top) pages.clear();
  top = data.top;
  rememberPage(top, data.results);
  rows.style.height = top * rowHeight + 'px';
  updateCounts(data);
  get('first').disabled = !top;
  get('notice').hidden = Boolean(top);
  get('notice').textContent = 'The wall is waiting for its first visit.';
  get('latest').hidden = true;
  scheduleRender();
}

function visitRow(visit, id) {
  const row = document.createElement('article');
  row.className = 'visit' + (id % 2 === 0 ? ' even' : '') + (id === ownVisit ? ' mine' : '');
  row.id = 'visit-' + id;
  row.style.transform = 'translateY(' + (top - id) * rowHeight + 'px)';
  const label = document.createElement('div');
  const number = document.createElement('strong');
  number.textContent = '#' + format.format(id);
  label.append(number);
  if (id === ownVisit) {
    const tag = document.createElement('span');
    tag.className = 'you';
    tag.textContent = 'YOU';
    label.append(tag);
  }
  const time = document.createElement(visit ? 'time' : 'span');
  const device = document.createElement('span');
  if (visit) {
    time.dateTime = visit.stamp;
    time.textContent = visit.stamp.slice(0, 10);
    const hour = document.createElement('small');
    hour.textContent = visit.stamp.slice(11, 19) + ' UTC';
    time.append(hour);
    device.textContent = visitorLabels[visit.device] ?? visitorLabels.Unknown;
  } else {
    time.textContent = 'Loading…';
  }
  row.append(label, time, device);
  return row;
}

async function loadPage(start) {
  if (pending.has(start)) return;
  pending.add(start);
  try {
    const data = await request('/api/wall?at=' + start);
    rememberPage(start, data.results);
    updateStatus(true);
    scheduleRender();
  } catch {
    updateStatus(false);
    const message = get('notice');
    message.textContent = 'Some rows could not load. Use Retry connection or scroll to try again.';
    message.hidden = false;
    get('retry').hidden = false;
  } finally {
    pending.delete(start);
  }
}

function render() {
  frame = undefined;
  if (!top) return;
  const offset = rows.getBoundingClientRect().top;
  const first = Math.max(0, Math.floor(-offset / rowHeight) - 5);
  const end = Math.min(top, Math.ceil((innerHeight - offset) / rowHeight) + 5);
  const key = [first, end, cacheVersion, ownVisit].join(':');
  if (key === rendered) return;
  rendered = key;
  const fragment = document.createDocumentFragment();
  for (let index = first; index < end; index++) {
    const id = top - index;
    const start = top - Math.floor(index / pageSize) * pageSize;
    const page = pages.get(start);
    if (!page) loadPage(start);
    fragment.append(visitRow(page?.get(id), id));
  }
  rows.replaceChildren(fragment);
}

function scheduleRender() {
  if (frame === undefined) frame = requestAnimationFrame(render);
}

async function start() {
  if (starting) return;
  starting = true;
  get('retry').hidden = true;
  try {
    if (!ownVisit) {
      visitToken ??= crypto.randomUUID();
      const visit = await request('/api/visit', { method: 'POST', headers: { 'X-Visit-Token': visitToken } });
      ownVisit = visit.id;
      get('your-visit').textContent = 'YOUR VISIT #' + format.format(ownVisit);
    }
    setTop(await request('/api/wall'));
    updateStatus(true);
  } catch {
    updateStatus(false);
    const message = get('notice');
    message.textContent = 'Could not connect to the wall.';
    message.hidden = false;
    get('retry').hidden = false;
  } finally {
    starting = false;
  }
}

async function refresh() {
  if (!top || document.hidden) return;
  try {
    const data = await request('/api/wall');
    updateStatus(true);
    if (data.top >= newest) updateCounts(data);
    if (data.top <= top) return;
    newest = Math.max(newest, data.top);
    if (rows.getBoundingClientRect().top >= 72) {
      setTop(data);
    } else {
      const button = get('latest');
      button.textContent = format.format(newest - top) + ' new ' + (newest - top === 1 ? 'visit' : 'visits') + ' ↑';
      button.hidden = false;
    }
  } catch {
    updateStatus(false);
  }
}

addEventListener('scroll', scheduleRender, { passive: true });
addEventListener('resize', scheduleRender);
get('retry').addEventListener('click', start);
get('first').addEventListener('click', () => document.querySelector('.floor').scrollIntoView({ block: 'end' }));
get('latest').addEventListener('click', async () => {
  try {
    setTop(await request('/api/wall'));
    get('wall').scrollIntoView();
  } catch {
    updateStatus(false);
  }
});
get('share').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(new URL('./', location.href).href);
    get('share-status').textContent = 'Link copied.';
    button.firstChild.textContent = 'Copied! ';
    setTimeout(() => { button.firstChild.textContent = 'Copy link '; }, 1800);
  } catch {
    get('share-status').textContent = 'Copy the link from your browser address bar.';
    button.firstChild.textContent = 'Use address bar ';
    setTimeout(() => { button.firstChild.textContent = 'Copy link '; }, 2400);
  }
});
start();
setInterval(refresh, 12000);
