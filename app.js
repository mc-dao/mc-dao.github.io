/* 页面由 ./config 数据地址 / site.json 驱动；线路状态由访客浏览器直接探测 */

const state = {
  check: {},
  busy: false,
  timer: null,
  lastAt: 0,
  siteKey: '',
  dataUrl: '',
  reportUrl: '',
};

const $ = (id) => document.getElementById(id);

boot();

async function boot() {
  const cfg = await loadConfig();

  if (!cfg) {
    $('groups').innerHTML = '<p class="empty">配置加载失败，请检查 ./config 数据地址或 site.json 是否可用</p>';
    return;
  }

  applySite(cfg.site || {});
  state.check = cfg.check || {};
  render(cfg.groups || []);

  if (state.check.enabled === false) {
    document.body.classList.add('static');
    $('check-info').textContent = '已关闭线路检测';
    $('refresh').style.display = 'none';
    return;
  }

  // 直接双击打开本地文件时，浏览器会拦截跨域探测，保留静态链接即可
  if (location.protocol === 'file:') {
    document.body.classList.add('static');
    $('check-info').textContent = '本地预览已关闭线路检测';
    $('refresh').style.display = 'none';
    return;
  }

  $('refresh').addEventListener('click', () => poll(true));
  await poll(true);
  schedule();
}

function applySite(site) {
  if (site.title) {
    document.title = site.title;
    const title = $('site-title');
    if (title) title.textContent = site.title;
    setMeta('property', 'og:title', site.title);
  }
  if (site.name) {
    $('site-name').textContent = site.name;
    setMeta('property', 'og:site_name', site.name);
  }
  if (site.subtitle) $('site-subtitle').textContent = site.subtitle;
  if (site.description) {
    setMeta('name', 'description', site.description);
    setMeta('property', 'og:description', site.description);
  }
  if (site.keywords) setMeta('name', 'keywords', site.keywords);
  if (site.domain) $('site-domain').textContent = site.domain;
  $('site-footer').textContent = site.footer || '';
}

function setMeta(attr, key, value) {
  let tag = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attr, key);
    document.head.append(tag);
  }
  tag.setAttribute('content', value);
}

/* ---------------- 渲染 ---------------- */

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function render(groups) {
  const root = $('groups');
  root.innerHTML = '';

  if (!groups.length) {
    root.append(el('p', 'empty', '暂无线路，请在 config/site.json 中添加'));
    return;
  }

  for (const group of groups) {
    const card = el('section', 'card');
    const items = group.items || [];
    const limit = groupDisplayLimit(group);
    const shown = Math.min(items.length, limit);

    const head = el('div', 'card-head');
    const headMain = el('div', 'card-main');
    headMain.append(el('h2', 'section-title', group.title || ''));
    if (group.description) headMain.append(el('p', 'card-desc', group.description));

    const count = el('span', 'card-count', String(shown).padStart(2, '0') + ' 条');
    if (shown < items.length) {
      count.title = `共 ${items.length} 条，展示前 ${shown} 条，全部参与测速`;
    }
    head.append(headMain, count);
    card.append(head);

    const list = el('div', 'list');
    items.forEach((item, index) => list.append(renderItem(item, group, index >= limit)));
    card.append(list);

    root.append(card);
  }
}

function renderItem(item, group, overLimit) {
  const link = el('a', 'item');
  link.href = item.url;
  link.rel = 'noopener noreferrer';
  if (/^https?:/i.test(item.url || '')) link.target = '_blank';
  if (overLimit) link.classList.add('is-over-limit');

  const badges = Array.isArray(item.badges) ? item.badges : [];
  if (badges.some((badge) => badge.tone === 'gold')) link.classList.add('featured');

  const top = el('div', 'item-top');
  top.append(el('span', 'name', item.name || item.url || ''));

  const status = el('div', 'status');
  const targetUrl = httpsUrl(item.url);
  const forceProbe = groupKind(group) === 'publish';
  const probeable = (forceProbe || item.check !== false) && !!targetUrl;

  if (probeable) {
    status.dataset.url = targetUrl;
    status.dataset.domain = itemDomain(item);
    status.dataset.kind = groupKind(group);
    const pill = el('span', 'pill unknown');
    pill.append(el('i', 'dot'), el('span', 'label', '未检测'));
    status.append(pill, el('span', 'ms', ''));
  } else {
    const pill = el('span', 'pill flat');
    pill.textContent = '—';
    status.append(pill);
  }
  top.append(status);
  link.append(top);

  if (item.description) link.append(el('p', 'desc', item.description));

  const foot = el('div', 'item-foot');
  if (badges.length) {
    const wrap = el('div', 'badges');
    for (const badge of badges) {
      wrap.append(el('span', `badge ${badge.tone || 'muted'}`, badge.text || ''));
    }
    foot.append(wrap);
  }
  foot.append(el('span', 'jump', '↗'));
  link.append(foot);

  return link;
}

function groupDisplayLimit(group) {
  const key = group.key || '';
  if (key === 'channel' || group.title === '发布渠道') return 2;
  if (key === 'line' || group.title === '可用网址') return 4;
  return Infinity;
}

function groupKind(group) {
  const key = group.key || '';
  if (key === 'channel' || group.title === '发布渠道') return 'publish';
  if (key === 'line' || group.title === '可用网址') return 'business';
  return key || 'other';
}

function itemDomain(item) {
  try {
    return new URL(item.url).hostname;
  } catch {
    return String(item.name || '').trim();
  }
}

function httpsUrl(value) {
  let raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) raw = 'https:' + raw;
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;

  try {
    const url = new URL(raw, location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    url.protocol = 'https:';
    if (url.port === '80') url.port = '';
    return url.href;
  } catch {
    return '';
  }
}

/* ---------------- 线路探速 ---------------- */

async function poll(force) {
  if (state.busy) return;
  state.busy = true;
  document.body.classList.add('checking');
  $('refresh').disabled = true;
  $('check-info').textContent = '正在通过本机网络进行 HTTPS 测速…';

  const cells = Array.from(document.querySelectorAll('.status[data-url]'));
  if (force) {
    // 重新检测时先恢复所有条目，等结果出来再统一隐藏
    document.querySelectorAll('.item.is-hidden').forEach((item) => item.classList.remove('is-hidden'));
    document.querySelectorAll('.card.is-hidden').forEach((card) => card.classList.remove('is-hidden'));
    cells.forEach((cell) => paint(cell, { status: 'checking' }));
  }

  const timeout = Math.max(1500, Number(state.check.timeout) || 6000);
  const method = String(state.check.method || 'HEAD').toUpperCase() === 'GET' ? 'GET' : 'HEAD';
  const limit = Math.max(1, Math.min(Number(state.check.concurrency) || 4, cells.length || 1));
  let cursor = 0;
  const results = [];

  const worker = async () => {
    while (cursor < cells.length) {
      const cell = cells[cursor++];
      const result = await probe(cell.dataset.url, method, timeout);
      paint(cell, result);
      results.push({
        domain: cell.dataset.domain || '',
        kind: cell.dataset.kind || '',
        status: result.status,
        response_ms: result.ms,
        error: result.error || '',
      });
    }
  };

  try {
    await Promise.all(Array.from({ length: limit }, worker));
    applyVisibility(cells);
    state.lastAt = Date.now();
    $('check-info').textContent =
      '本机 HTTPS 测速完成 · ' + new Date(state.lastAt).toLocaleTimeString('zh-CN', { hour12: false });

    // 上报发布域名和业务域名的全部测速结果，失败不影响页面
    reportProbeResults(results);
  } finally {
    state.busy = false;
    document.body.classList.remove('checking');
    $('refresh').disabled = false;
  }
}

/* 隐藏本机不可达的条目与整组卡片，并同步计数 */
function applyVisibility(cells) {
  for (const cell of cells) {
    const item = cell.closest('.item');
    if (!item || item.classList.contains('is-over-limit')) continue;
    // 发布页域名始终展示，不可达时只显示红色状态
    if (cell.dataset.kind === 'publish') {
      item.classList.remove('is-hidden');
      continue;
    }
    if (cell.dataset.status === 'down') item.classList.add('is-hidden');
    else if (cell.dataset.status === 'up') item.classList.remove('is-hidden');
  }

  const cards = Array.from(document.querySelectorAll('#groups .card'));
  for (const card of cards) {
    const items = Array.from(card.querySelectorAll('.item:not(.is-over-limit)'));
    const visible = items.filter((item) => !item.classList.contains('is-hidden')).length;
    card.classList.toggle('is-hidden', items.length > 0 && visible === 0);

    const count = card.querySelector('.card-count');
    if (count) count.textContent = String(visible).padStart(2, '0') + ' 条';
  }

  const note = $('all-down');
  if (note) note.hidden = cards.length === 0 || cards.some((card) => !card.classList.contains('is-hidden'));
}

async function probe(url, method, timeout) {
  const target = httpsUrl(url);
  if (!target) {
    return { status: 'down', ms: null, error: '无效的 HTTPS 地址' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const started = performance.now();

  try {
    // 统一使用 HTTPS；no-cors 不要求目标站配置 CORS，但响应为 opaque
    await fetch(target, {
      method,
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    return { status: 'up', ms: Math.round(performance.now() - started) };
  } catch (err) {
    const timedOut = err && err.name === 'AbortError';
    return {
      status: 'down',
      ms: Math.round(performance.now() - started),
      error: timedOut ? '超时' : '网络不可达',
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

function paint(cell, result) {
  const pill = cell.querySelector('.pill');
  const label = cell.querySelector('.label');
  const ms = cell.querySelector('.ms');
  if (!pill || !label) return;

  const status = result && result.status ? result.status : 'unknown';
  cell.dataset.status = status;
  pill.className = 'pill ' + status;
  label.textContent =
    status === 'up' ? '可达' : status === 'down' ? '不可达' : status === 'checking' ? '检测中' : '未检测';

  if (ms) ms.textContent = result && result.ms != null ? result.ms + 'ms' : '';

  if (status === 'checking') {
    pill.title = '正在从当前设备发起 HTTPS 探测';
    return;
  }

  const detail = result
    ? [result.ms != null ? result.ms + ' ms' : null, result.error || '本机 HTTPS 可达，仅代表连接通畅']
        .filter(Boolean)
        .join(' · ')
    : '';
  pill.title = detail;
}

function schedule() {
  const interval = Math.max(15000, Number(state.check.interval) || 60000);
  clearInterval(state.timer);
  state.timer = setInterval(() => {
    if (!document.hidden) poll(false);
  }, interval);
}

async function reportProbeResults(results) {
  if (!state.reportUrl || !results.length) return;

  const unique = new Map();
  for (const result of results) {
    if (!result.domain) continue;
    const key = (result.kind || '') + '|' + result.domain;
    unique.set(key, {
      domain: result.domain,
      kind: result.kind || undefined,
      status: result.status,
      response_ms: result.response_ms == null ? undefined : result.response_ms,
      error: result.error ? String(result.error).slice(0, 200) : undefined,
    });
  }
  if (!unique.size) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    await fetch(state.reportUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        site: state.siteKey || undefined,
        results: [...unique.values()],
      }),
      keepalive: true,
      signal: controller.signal,
    });
  } catch {
    // 上报失败不影响页面展示
  } finally {
    clearTimeout(timer);
  }
}

function probeEndpoint(dataUrl) {
  if (!dataUrl) return '';
  try {
    const url = new URL('probe', dataUrl);
    url.search = '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

function domainFromDataUrl(dataUrl) {
  if (!dataUrl) return '';
  try {
    return (new URL(dataUrl).searchParams.get('domain') || '').trim();
  } catch {
    return '';
  }
}

async function getJSON(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 配置加载 ---------------- */

async function loadConfig() {
  // 先读取部署目录的 config 文件，获取站点数据地址
  const dataUrl = await resolveDataUrl();
  state.dataUrl = dataUrl || '';
  state.reportUrl = probeEndpoint(dataUrl);
  state.siteKey = domainFromDataUrl(dataUrl);

  if (dataUrl) {
    try {
      const cfg = await getJSON(dataUrl);
      if (cfg && (cfg.groups || cfg.site)) {
        if (cfg.site && cfg.site.key) state.siteKey = cfg.site.key;
        return cfg;
      }
    } catch {
      // 数据接口不可用时回退到内联配置/静态文件
    }
  }

  const embedded = readEmbeddedConfig();
  if (embedded) {
    if (embedded.site && embedded.site.key) state.siteKey = embedded.site.key;
    return embedded;
  }

  for (const url of ['/api/site', './site.json', '/site.json']) {
    try {
      const cfg = await getJSON(url);
      if (cfg && (cfg.groups || cfg.site)) {
        if (cfg.site && cfg.site.key) state.siteKey = cfg.site.key;
        return cfg;
      }
    } catch {
      // 当前数据源不可用，继续尝试下一个
    }
  }
  return null;
}

async function resolveDataUrl() {
  const explicit = (new URLSearchParams(location.search).get('domain') || '').trim();
  const configured = await readConfigUrl();

  if (configured) {
    if (!explicit) return configured;
    try {
      const url = new URL(configured, location.href);
      url.searchParams.set('domain', explicit);
      return url.href;
    } catch {
      return configured;
    }
  }

  // 兼容没有 config 文件的旧部署：使用 meta/域名推导同源接口
  const legacyKey = legacyDomainKey();
  if (!legacyKey || location.protocol === 'file:') return '';
  return new URL('./site?domain=' + encodeURIComponent(legacyKey), location.href).href;
}

function legacyDomainKey() {
  const meta = document.querySelector('meta[name="site-domain"]');
  if (meta && meta.content.trim()) return meta.content.trim();

  const host = location.hostname;
  if (!host || host === 'localhost' || host.includes(':') || /^[\d.]+$/.test(host) || host.endsWith('.local')) {
    return '';
  }
  return host;
}

async function readConfigUrl() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  const seen = new Set();

  try {
    // 相对路径优先，方便站点部署在子目录
    for (const url of ['./config', '/config']) {
      const resolved = new URL(url, location.href).href;
      if (seen.has(resolved)) continue;
      seen.add(resolved);

      try {
        const res = await fetch(url, {
          cache: 'no-store',
          headers: { accept: 'text/plain' },
          signal: controller.signal,
        });
        if (!res.ok) continue;
        const dataUrl = parseDataUrl(await res.text());
        if (dataUrl) return dataUrl;
      } catch {
        if (controller.signal.aborted) break;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  return '';
}

function parseDataUrl(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';

  let value = raw;
  if (raw.startsWith('{')) {
    try {
      const data = JSON.parse(raw);
      value = data.url || data.api || data.data_url || data.dataUrl || '';
    } catch {
      return '';
    }
  }

  try {
    const url = new URL(String(value).trim(), location.href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/* 静态构建会把配置内联到 <script type="application/json" id="site-config"> */
function readEmbeddedConfig() {
  const node = $('site-config');
  if (!node) return null;
  try {
    return JSON.parse(node.textContent || '');
  } catch {
    return null;
  }
}
