'use strict';

/* =====================================================================
   BL Mod IDE — документация, палитра команд и контекстная справка
   ===================================================================== */

const DOCS = {
  index: null,
  current: null,
  active: '',
  prevRail: 'project',
  loading: false,
  query: '',
  searchTimer: null,
  collapsed: new Set(),
  headSeq: 0,
  toc: [],
  palette: { sel: 0, open: false },
};

const DOC_GROUPS = [
  ['first_steps', 'С чего начать'],
  ['narration', 'Повествование'],
  ['images', 'Изображения'],
  ['audio', 'Аудио'],
  ['videos', 'Видео'],
  ['code_snippets', 'Сниппеты'],
];

const DOC_CALLOUTS = {
  info:      { label: 'Информация', icon: 'i', cls: 'info' },
  tip:       { label: 'Совет', icon: '✓', cls: 'tip' },
  attention: { label: 'Обрати внимание', icon: '!', cls: 'attention' },
  warning:   { label: 'Предупреждение', icon: '!', cls: 'warning' },
  danger:    { label: 'Осторожно', icon: '☠', cls: 'danger' },
  outdated:  { label: 'Устарело', icon: '◷', cls: 'outdated' },
  old:       { label: 'Старое', icon: '◷', cls: 'old' },
  wip:       { label: 'В работе', icon: '✎', cls: 'wip' },
  stub:      { label: 'Заготовка', icon: '◌', cls: 'stub' },
};

const SITE_LINKS = /^\/(?:resources?|tools|redirect|browser)\//;

/* ---------------------------------------------------------------- init */

function initDocs() {
  document.querySelectorAll('[data-rail]').forEach((b) => {
    b.addEventListener('click', () => onRail(b.dataset.rail));
  });

  $('#btnCommand').addEventListener('click', () => openPalette());
  $('#btnHelp').addEventListener('click', () => openDocsForContext());
  $('#btnContextHelp').addEventListener('click', () => openDocsForContext());
  $('#statusHelp').addEventListener('click', () => openDocsForContext());
  $('#stageHelp').addEventListener('click', () => openDocsForContext());

  $('#docsBack').addEventListener('click', closeDocs);
  $('#docsClose').addEventListener('click', closeDocs);
  $('#docsHome').addEventListener('click', () => openDocs('__home'));
  $('#docsSearch').addEventListener('input', debounce(() => docsSearch(), 200));
  $('#docsSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = document.querySelector('#docsSearchResults .dsr-item');
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });
  $('#docsSearch').addEventListener('focus', () => {
    if ($('#docsSearch').value.trim()) docsSearch();
  });
  $('#docsTree').addEventListener('click', onDocsTreeClick);
  $('#docsArticle').addEventListener('click', onDocsArticleClick);
  $('#docsReader').addEventListener('scroll', onDocsScroll, { passive: true });
  $('#docsSearchResults').addEventListener('click', onDocsSearchClick);

  $('#paletteInput').addEventListener('input', () => renderPalette());
  $('#paletteInput').addEventListener('keydown', onPaletteKey);
  $('#paletteList').addEventListener('click', onPaletteClick);
  document.querySelector('[data-palette-close]').addEventListener('click', closePalette);

  document.addEventListener('click', onDocLinkClick);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#docsSearchResults, .docs-search-wrap')) {
      hideDocsSearchResults();
    }
  });
  document.addEventListener('keydown', onDocsGlobalKey);

  window.addEventListener('popstate', () => {
    const m = location.hash.match(/^#docs(?:\/([A-Za-z0-9_-]+))?$/);
    if (m) openDocs(m[1] || '__home', { fromHistory: true });
    else if (!$('#docsMode').classList.contains('hidden')) closeDocs(true);
  });

  renderTopCrumb();
  const hash = location.hash.match(/^#docs(?:\/([A-Za-z0-9_-]+))?$/);
  if (hash) openDocs(hash[1] || '__home', { fromHistory: true });
  preloadDocsIndex();
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function preloadDocsIndex() {
  loadDocsIndex().catch(() => {});
}

/* ---------------------------------------------------------------- rail */

function onRail(kind) {
  if (kind === 'project') {
    $('#sidebar').classList.toggle('sidebar-hidden');
    setRailActive('project');
    return;
  }
  if (kind === 'docs') return openDocs('__home');
  setRailActive(kind);
  if (kind === 'search') return openSearchModal();
  if (kind === 'lint') {
    setRightTab('lint');
    runLint().catch((e) => toast(e.message, 'err'));
    return;
  }
  if (kind === 'assets') {
    setRightTab('assets');
    setAssetKind('images');
    return;
  }
  if (kind === 'settings') return openSettingsModal();
}

/* ---------------------------------------------------------------- index */

async function loadDocsIndex(force = false) {
  if (DOCS.index && !force) return DOCS.index;
  if (DOCS.loading) return DOCS.loading;
  DOCS.loading = (async () => {
    try {
      const data = await api('/api/docs');
      DOCS.index = data;
      const list = data.articles || [];
      DOCS.byName = {};
      list.forEach((a) => { DOCS.byName[a.name] = a; });
      renderDocsTree();
      renderDocsSource();
      if (DOCS.palette.open) renderPalette();
      return data;
    } finally {
      DOCS.loading = false;
    }
  })();
  return DOCS.loading;
}

/* ---------------------------------------------------------------- открыть */

function setRailActive(kind) {
  document.querySelectorAll('[data-rail]').forEach((x) =>
    x.classList.toggle('active', x.dataset.rail === kind));
}

async function openDocs(name = '__home', opts = {}) {
  const mode = $('#docsMode');
  const wasOpen = !mode.classList.contains('hidden');
  if (!wasOpen) {
    const cur = document.querySelector('[data-rail].active');
    DOCS.prevRail = cur ? cur.dataset.rail : 'project';
  }
  mode.classList.remove('hidden');
  mode.setAttribute('aria-hidden', 'false');
  document.body.classList.add('docs-open');
  setRailActive('docs');
  closePalette();
  if (!wasOpen) {
    $('#docsSearch').value = '';
    hideDocsSearchResults();
  }
  try {
    await loadDocsIndex();
  } catch (e) {
    renderDocsError(e.message);
    return;
  }
  if (!wasOpen && !opts.fromHistory) {
    history.pushState({ docs: name }, '', name === '__home' ? '#docs' : '#docs/' + name);
    opts = { ...opts, historySet: true };
  }
  if (!name || name === '__home' || name === 'home') {
    DOCS.active = '__home';
    renderDocsHome();
    return;
  }
  await openDocsArticle(name, opts);
}

async function openDocsArticle(name, opts = {}) {
  try {
    $('#docsArticle').innerHTML = '<div class="docs-loading"><span></span>Открываю статью…</div>';
    $('#docsToc').innerHTML = '';
    const data = await api('/api/docs/article?name=' + enc(name));
    DOCS.current = data;
    DOCS.active = name;
    renderDocsArticle(data);
    syncDocsTreeActive();
    if (!opts.fromHistory) {
      if (opts.historySet) {
        history.replaceState({ docs: name }, '', '#docs/' + name);
      } else {
        history.pushState({ docs: name }, '', '#docs/' + name);
      }
    }
    if (opts.anchor) {
      setTimeout(() => scrollToAnchor(opts.anchor), 60);
    }
    if (opts.context) {
      toast('Справка: ' + data.title, 'ok');
    }
  } catch (e) {
    renderDocsError(e.message);
  }
}

function closeDocs(skipHistory) {
  const mode = $('#docsMode');
  if (mode.classList.contains('hidden')) return;
  mode.classList.add('hidden');
  mode.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('docs-open');
  setRailActive(DOCS.prevRail || 'project');
  hideDocsSearchResults();
  if (!skipHistory && location.hash.startsWith('#docs')) {
    history.replaceState({}, '', location.pathname + location.search);
  }
  const ta = $('#editor');
  if (ta) setTimeout(() => ta.focus(), 30);
}

function renderDocsError(message) {
  $('#docsArticle').innerHTML = `
    <div class="docs-empty">
      <div class="docs-empty-mark">!</div>
      <h2>Не удалось открыть документацию</h2>
      <p>${esc(message)}</p>
      <p class="muted">Проверь путь в настройках: папка репозитория <code>es-doc-assets</code>
        должна содержать <code>docs/tree.yaml</code>.</p>
      <button class="btn" onclick="openSettingsModal()">Открыть настройки</button>
    </div>`;
}

/* ---------------------------------------------------------------- дерево */

function renderDocsTree() {
  const root = $('#docsTree');
  if (!root) return;
  const idx = DOCS.index;
  if (!idx || !idx.ok) {
    root.innerHTML = '<div class="docs-side-empty">Документация не найдена.</div>';
    return;
  }
  const html = idx.tree.map((n) => docsNodeHTML(n, 0)).join('');
  const extras = (idx.extras || []).length
    ? `<details class="docs-extra"><summary>Прочие статьи <span>${idx.extras.length}</span></summary>
         ${(idx.extras || []).map((a) => `<button class="docs-link small" data-doc="${escAttr(a.name)}">${esc(a.title)}</button>`).join('')}
       </details>`
    : '';
  root.innerHTML = `<button class="docs-home-link" data-doc="__home">
      <span class="dh-ico">⌂</span><span>Главная документации</span>
    </button>${html}${extras}`;
  syncDocsTreeActive();
}

function docsNodeHTML(node, depth) {
  if (!node) return '';
  if (node.type === 'sep') return '<div class="docs-sep"></div>';
  if (node.type === 'heading') {
    const key = 'h:' + node.title;
    const collapsed = DOCS.collapsed.has(key) && !docsContainsActive(node);
    return `<div class="docs-group${collapsed ? ' collapsed' : ''}">
      <button class="docs-group-head" data-toggle="${escAttr(key)}" style="--d:${depth}">
        <span class="dg-caret">▾</span><span>${esc(node.title)}</span>
        <span class="dg-count">${countArticles(node)}</span>
      </button>
      <div class="docs-children">${(node.children || []).map((c) => docsNodeHTML(c, depth + 1)).join('')}</div>
    </div>`;
  }
  if (node.type === 'doc') {
    const key = 'd:' + node.name;
    const hasKids = (node.children || []).length > 0;
    const collapsed = DOCS.collapsed.has(key) && !docsContainsActive(node);
    if (!hasKids) {
      return `<button class="docs-link ${depth ? 'nested' : ''}" data-doc="${escAttr(node.name)}" style="--d:${depth}">
        <span class="doc-dot ${node.status || ''}"></span><span class="dl-title">${esc(node.title)}</span>
      </button>`;
    }
    return `<div class="docs-branch${collapsed ? ' collapsed' : ''}">
      <div class="docs-row" style="--d:${depth}">
        <button class="docs-caret" data-toggle="${escAttr(key)}" title="Свернуть">▾</button>
        <button class="docs-link ${DOCS.active === node.name ? 'active' : ''}" data-doc="${escAttr(node.name)}">
          <span class="doc-dot ${node.status || ''}"></span><span class="dl-title">${esc(node.title)}</span>
        </button>
      </div>
      <div class="docs-children">${(node.children || []).map((c) => docsNodeHTML(c, depth + 1)).join('')}</div>
    </div>`;
  }
  if (node.type === 'article') {
    return `<button class="docs-link ${depth ? 'nested' : ''} ${DOCS.active === node.name ? 'active' : ''}"
       data-doc="${escAttr(node.name)}" style="--d:${depth}">
      <span class="doc-dot ${node.status || ''}"></span><span class="dl-title">${esc(node.title)}</span>
    </button>`;
  }
  return '';
}

function countArticles(node) {
  let n = 0;
  for (const c of node.children || []) {
    if (c.type === 'article' || c.type === 'doc') n++;
    if (c.children) n += countArticles(c);
  }
  return n;
}

function docsContainsActive(node) {
  if (!node || !DOCS.active || DOCS.active === '__home') return false;
  if (node.name === DOCS.active) return true;
  return (node.children || []).some(docsContainsActive);
}

function onDocsTreeClick(e) {
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) {
    const key = toggle.dataset.toggle;
    if (DOCS.collapsed.has(key)) DOCS.collapsed.delete(key);
    else DOCS.collapsed.add(key);
    renderDocsTree();
    return;
  }
  const link = e.target.closest('[data-doc]');
  if (link) openDocs(link.dataset.doc);
}

function syncDocsTreeActive() {
  document.querySelectorAll('#docsTree [data-doc]').forEach((b) => {
    b.classList.toggle('active', b.dataset.doc === DOCS.active);
  });
}

function renderDocsSource() {
  const el = $('#docsSource');
  if (!el) return;
  const idx = DOCS.index;
  if (!idx || !idx.ok) {
    el.innerHTML = '<span class="muted">путь не найден</span>';
    return;
  }
  const short = String(idx.root || '').replace(/^\/home\/[^/]+/, '~');
  el.innerHTML = `<span class="ds-dot"></span>
    <span title="${escAttr(idx.root)}">${esc(short)}</span>
    <span class="ds-count">${idx.counts.articles} стат.</span>`;
}

/* ---------------------------------------------------------------- главная */

function renderDocsHome() {
  const idx = DOCS.index || { tree: [], articles: [], counts: { articles: 0 } };
  if (!idx.ok) {
    renderDocsError('Папка с документацией не найдена. Укажи путь к репозиторию es-doc-assets в настройках.');
    const toc = $('#docsToc');
    if (toc) toc.innerHTML = '';
    return;
  }
  const byName = DOCS.byName || {};
  const groups = idx.tree.filter((n) => n.type === 'heading');
  const start = DOC_GROUPS.map(([name, label]) => {
    const a = byName[name];
    return a ? `<button class="docs-start" data-doc="${escAttr(name)}">
        <span class="ds-ico">↗</span>
        <span><b>${esc(label)}</b><small>${esc(a.title)}</small></span>
      </button>` : '';
  }).join('');

  const cards = groups.map((g) => {
    const items = flattenArticles(g).slice(0, 5);
    return `<section class="docs-home-card">
      <div class="dhc-head"><span class="dhc-mark"></span><h3>${esc(g.title)}</h3>
        <span class="dhc-count">${countArticles(g)}</span></div>
      <div class="dhc-links">${items.map((a) => `
        <button data-doc="${escAttr(a.name)}"><span>${esc(a.title)}</span>
          ${a.status ? `<em class="st ${escAttr(a.status)}">${statusLabel(a.status)}</em>` : ''}
        </button>`).join('')}
      </div>
    </section>`;
  }).join('');

  $('#docsArticle').innerHTML = `
    <section class="docs-hero">
      <div class="docs-hero-glow"></div>
      <div class="docs-hero-kicker">база знаний по моддингу</div>
      <h1>Всё, что нужно,<br><span>чтобы мод заработал</span></h1>
      <p>Статьи, разборы и готовый код для Ren'Py 7.4 и «Бесконечного Лета».
         Документация читается локально — интернет не нужен.</p>
      <div class="docs-hero-stats">
        <div><b>${idx.counts.articles}</b><span>статей</span></div>
        <div><b>${Math.max(1, Math.round(idx.counts.words / 170))}</b><span>минут чтения</span></div>
        <div><b>${groups.length}</b><span>разделов</span></div>
      </div>
      <div class="docs-hero-actions">
        <button class="btn accent" data-doc="first_steps">Начать с нуля</button>
        <button class="btn" data-doc="code_snippets">Забрать сниппеты</button>
        <button class="btn ghost" id="docsHeroSearch">⌕ Поиск по базе</button>
      </div>
    </section>
    <section class="docs-start-grid">${start}</section>
    <h2 class="docs-home-title">Разделы</h2>
    <div class="docs-home-grid">${cards}</div>
    <div class="docs-home-note">
      <b>Совет.</b> Нажми <kbd>F1</kbd> в редакторе — IDE откроет статью про то,
      что сейчас под курсором: меню, видео, аудио, спрайты или текстовые теги.
    </div>`;
  $('#docsToc').innerHTML = '<div class="docs-toc-title">На этой странице</div>'
    + '<button data-anchor="docs-hero" class="toc-link active">Обзор</button>'
    + '<button data-anchor="docs-home-title" class="toc-link">Разделы</button>';
  DOCS.toc = [];
  const heroSearch = $('#docsHeroSearch');
  if (heroSearch) heroSearch.addEventListener('click', () => {
    $('#docsSearch').focus();
    $('#docsSearch').select();
  });
  $('#docsReader').scrollTop = 0;
  setDocsProgress(0);
  hideDocsSearchResults();
}

function flattenArticles(node) {
  const out = [];
  const walk = (n) => {
    if (!n) return;
    if (n.type === 'article' || n.type === 'doc') out.push(n);
    (n.children || []).forEach(walk);
  };
  walk(node);
  return out;
}

function statusLabel(s) {
  return ({ stub: 'заготовка', wip: 'в работе', outdated: 'устарела', old: 'старая' })[s] || s;
}

/* ---------------------------------------------------------------- статья */

function renderDocsArticle(data) {
  const crumb = (data.group || []).map(esc).join('<span>/</span>');
  const status = data.status
    ? `<span class="docs-status ${escAttr(data.status)}">${esc(data.status_title || statusLabel(data.status))}</span>`
    : '';
  const body = renderMarkdown(data.markdown);
  const nav = (data.prev || data.next) ? `
    <nav class="doc-pager">
      ${data.prev ? `<button data-doc="${escAttr(data.prev.name)}" class="prev">
        <span>← Предыдущая</span><b>${esc(data.prev.title)}</b></button>` : '<span></span>'}
      ${data.next ? `<button data-doc="${escAttr(data.next.name)}" class="next">
        <span>Следующая →</span><b>${esc(data.next.title)}</b></button>` : ''}
    </nav>` : '';

  $('#docsArticle').innerHTML = `
    <header class="docs-article-head">
      <div class="docs-crumb">${crumb || 'Документация'}</div>
      <h1>${esc(data.title)}</h1>
      <div class="docs-meta">
        <span class="docs-read">${data.minutes} мин чтения</span>
        <span class="docs-dot">·</span>
        <span>${data.words} слов</span>
        ${status}
        <button class="docs-copy-link" id="docsCopyLink" title="Ссылка на статью">ссылка</button>
      </div>
      ${data.status ? `<div class="docs-status-banner ${escAttr(data.status)}">
        <b>${esc(data.status_title || statusLabel(data.status))}.</b>
        ${esc(data.status_text || '')}</div>` : ''}
    </header>
    <div class="docs-content" id="docsContent">${body}</div>
    ${nav}`;

  buildDocsToc();
  $('#docsReader').scrollTop = 0;
  setDocsProgress(0);
  hideDocsSearchResults();
  const copy = $('#docsCopyLink');
  if (copy) copy.addEventListener('click', () => {
    copyText(location.origin + location.pathname + '#docs/' + data.name);
  });
}

/* ---------------------------------------------------------------- markdown */

function renderMarkdown(markdown) {
  let text = String(markdown || '').replace(/\r\n?/g, '\n');
  let lines = text.split('\n');
  DOCS.headSeq = 0;

  // Первый H1 — заголовок статьи, его уже показывает шапка.
  const firstH1 = lines.findIndex((l) => /^#\s+/.test(l));
  if (firstH1 >= 0) lines.splice(firstH1, 1);

  // Верхний статусный баннер выводится отдельно в шапке.
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (/^:::(stub|wip|outdated|old)\s*$/.test(lines[i] || '')) {
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== ':::') j++;
    lines = lines.slice(0, i).concat(lines.slice(j + 1));
  }

  // Сноски: определения вида «1^ текст» в конце статьи.
  const notes = [];
  const body = [];
  for (const line of lines) {
    const m = line.match(/^(\d+)\^\s+(.+)$/);
    if (m) notes.push({ n: m[1], text: m[2] });
    else body.push(line);
  }
  while (body.length && !body[body.length - 1].trim()) body.pop();
  if (body.length && /^---+$/.test(body[body.length - 1].trim())) body.pop();

  let html = renderBlocks(body.join('\n').split('\n'));
  if (notes.length) {
    html += `<section class="doc-notes"><h2 id="docs-notes">Сноски</h2><ol>
      ${notes.map((n) => `<li id="docs-fn-${escAttr(n.n)}">${inlineMd(n.text)}
        <a class="fn-back" href="#docs-fn-${escAttr(n.n)}" data-anchor="docs-notes">↩</a></li>`).join('')}
    </ol></section>`;
  }
  return html;
}

function renderBlocks(lines) {
  let html = '';
  let i = 0;
  const isBlockStart = (line, next) => {
    const s = line.trim();
    if (!s) return true;
    if (/^```/.test(s)) return true;
    if (/^#{1,6}\s/.test(s)) return true;
    if (/^:::/.test(s)) return true;
    if (/^---+$/.test(s)) return true;
    if (/^>\s?/.test(s)) return true;
    if (/^!\[/.test(s)) return true;
    if (/^([-*+]|\d+\.)\s+/.test(s)) return true;
    if (/^\|.*\|\s*$/.test(s) && next && /^\|?[\s:|-]+\|?\s*$/.test(next.trim())) return true;
    return false;
  };

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    if (!line.trim()) { i++; continue; }

    // код
    let m = line.match(/^```([\w+-]*)\s*$/);
    if (m) {
      const lang = m[1] || 'text';
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      i++;
      html += docCodeBlock(code.join('\n'), lang);
      continue;
    }

    // заголовок
    m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m) {
      const level = m[1].length;
      const title = m[2];
      const id = 'h-' + slugify(stripInline(title)) + '-' + (++DOCS.headSeq);
      html += `<h${level} id="${escAttr(id)}">${inlineMd(title)}
        <a class="heading-anchor" href="#${escAttr(id)}" data-anchor="${escAttr(id)}" aria-hidden="true">#</a>
      </h${level}>`;
      i++;
      continue;
    }

    // выноски
    m = line.match(/^:::([a-zA-Z0-9_-]+)\s*(.*)$/);
    if (m) {
      const type = m[1].toLowerCase();
      const summary = m[2].trim();
      const inner = [];
      i++;
      let depth = 1;
      while (i < lines.length) {
        if (/^:::([a-zA-Z0-9_-]+)/.test(lines[i])) depth++;
        if (/^:::\s*$/.test(lines[i])) {
          depth--;
          if (!depth) { i++; break; }
        }
        inner.push(lines[i]);
        i++;
      }
      const innerHtml = renderBlocks(inner);
      if (type === 'details') {
        html += `<details class="doc-details"><summary>${summary ? inlineMd(summary) : 'Подробнее'}</summary>
          <div class="doc-details-body">${innerHtml}</div></details>`;
      } else {
        const cfg = DOC_CALLOUTS[type] || { label: type, icon: 'i', cls: 'info' };
        html += `<div class="doc-callout ${cfg.cls}">
          <div class="doc-callout-head"><span class="dcc-icon">${cfg.icon}</span>${cfg.label}</div>
          ${summary ? `<p>${inlineMd(summary)}</p>` : ''}
          ${innerHtml}</div>`;
      }
      continue;
    }

    // горизонтальная линия
    if (/^---+$/.test(line.trim())) { html += '<hr>'; i++; continue; }

    // цитата
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      html += `<blockquote>${renderBlocks(quote)}</blockquote>`;
      continue;
    }

    // таблица
    if (line.includes('|') && i + 1 < lines.length
        && /^\|?[\s:|-]+\|?\s*$/.test(lines[i + 1].trim())
        && lines[i + 1].includes('-')) {
      const head = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|')
             && !/^\s*$/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      html += `<div class="doc-table"><table><thead><tr>${head.map((c) => `<th>${inlineMd(c)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      continue;
    }

    // списки
    if (/^\s*([-*+]|\d+\.)\s+/.test(raw)) {
      const res = renderList(lines, i);
      html += res.html;
      i = res.next;
      continue;
    }

    // абзац
    const para = [line.trim()];
    i++;
    while (i < lines.length) {
      const nxt = lines[i];
      if (!nxt.trim()) break;
      if (isBlockStart(nxt, lines[i + 1])) break;
      para.push(nxt.trim());
      i++;
    }
    html += `<p>${inlineMd(para.join(' ').replace(/ {2}$/, '<br>'))}</p>`;
  }
  return html;
}

function renderList(lines, start) {
  const first = lines[start].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  if (!first) return { html: '', next: start };
  const base = first[1].length;
  const ordered = /\d+\./.test(first[2]);
  const items = [];
  let i = start;

  while (i < lines.length) {
    const m = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (!m) {
      // пустая строка внутри списка — пропускаем, если дальше снова пункт
      if (!lines[i].trim() && i + 1 < lines.length
          && /^\s*([-*+]|\d+\.)\s+/.test(lines[i + 1])) {
        i++;
        continue;
      }
      break;
    }
    const indent = m[1].length;
    if (indent < base) break;
    if (indent > base) break;
    const text = m[3];
    i++;
    const sub = [];
    while (i < lines.length) {
      const nm = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+/);
      if (nm && nm[1].length > base) {
        const subRes = renderList(lines, i);
        sub.push(subRes.html);
        i = subRes.next;
        continue;
      }
      if (!lines[i].trim()) {
        if (i + 1 < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i + 1])) { i++; continue; }
        break;
      }
      if (/^\s{2,}\S/.test(lines[i])) {
        sub.push(`<p>${inlineMd(lines[i].trim())}</p>`);
        i++;
        continue;
      }
      break;
    }
    items.push(`<li>${inlineMd(text)}${sub.join('')}</li>`);
  }
  const tag = ordered ? 'ol' : 'ul';
  return { html: `<${tag}>${items.join('')}</${tag}>`, next: i };
}

function splitTableRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
}

function docCodeBlock(code, lang) {
  const label = (lang === 'renpy' || lang === 'rpy') ? "ren'py"
    : lang === 'python' ? 'python' : (lang || 'text');
  const body = (lang === 'renpy' || lang === 'rpy' || lang === 'python')
    ? highlightRpy(code)
    : esc(code);
  return `<div class="doc-code" data-lang="${escAttr(label)}">
    <div class="doc-code-head"><span>${esc(label)}</span>
      <button data-copy-code title="Скопировать код">копировать</button></div>
    <pre><code>${body}</code></pre></div>`;
}

/* ---------------------------------------------------------------- inline */

function inlineMd(text) {
  const stash = [];
  const hold = (html) => {
    stash.push(html);
    return `\u0000${stash.length - 1}\u0000`;
  };

  let s = String(text == null ? '' : text);

  // инлайн-код
  s = s.replace(/`([^`]+)`/g, (m, code) => hold(`<code>${esc(code)}</code>`));

  // картинки
  s = s.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/g,
    (m, alt, src, title) => {
      const url = docAssetURL(src);
      if (!url) return hold(esc(alt || ''));
      return hold(`<figure class="doc-figure"><a href="${escAttr(url)}" target="_blank" rel="noopener">
        <img src="${escAttr(url)}" alt="${escAttr(alt)}" loading="eager" decoding="async"></a>
        ${title ? `<figcaption>${esc(title)}</figcaption>` : ''}</figure>`);
    });

  // ссылки
  s = s.replace(/\[([^\]]+)\]\(\s*(#[^)\s]*|[^)\s]+)(?:\s+"([^"]*)")?\s*\)/g,
    (m, label, href, title) => hold(linkHTML(inlineMd(label), href, title)));

  // разрешённые теги из исходников документации
  s = s.replace(/<\/?(?:u|s|b|i|br|span|sub|sup)(?:\s+[^<>]*)?\/?>/gi,
    (m) => hold(m));

  s = esc(s);

  // выделение
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^\w])\*([^*\n]+)\*(?=[^\w]|$)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // сноски
  s = s.replace(/\^(\d+)/g, '<sup class="doc-ref"><a href="#docs-fn-$1" data-anchor="docs-fn-$1">$1</a></sup>');

  // восстанавливаем вложенные вставки
  for (let pass = 0; pass < 8 && s.includes('\u0000'); pass++) {
    s = s.replace(/\u0000(\d+)\u0000/g, (m, n) => stash[Number(n)] || '');
  }
  return s;
}

function linkHTML(label, href, title) {
  const h = String(href || '').trim();
  const titleAttr = title ? ` title="${escAttr(title)}"` : '';
  if (h.startsWith('#') && h.length > 1) {
    return `<a href="${escAttr(h)}" data-anchor="${escAttr(h.slice(1))}"${titleAttr}>${label}</a>`;
  }
  if (/^#/.test(h)) {
    return `<a href="#" data-anchor=""${titleAttr}>${label}</a>`;
  }
  let m = h.match(/^\/docs\/img\/(.+)$/);
  if (m) {
    return `<a href="/api/docs/img?path=${enc('img/' + m[1])}" target="_blank" rel="noopener"${titleAttr}>${label}</a>`;
  }
  m = h.match(/^\/docs\/download\/(.+)$/);
  if (m) {
    return `<a href="/api/docs/download?path=${enc(m[1])}" download${titleAttr}>${label}</a>`;
  }
  m = h.match(/^\/docs\/([A-Za-z0-9_-]+)(?:#(.+))?$/);
  if (m) {
    return `<a href="#docs/${escAttr(m[1])}" data-doc="${escAttr(m[1])}"
      ${m[2] ? `data-anchor="${escAttr(m[2])}"` : ''}${titleAttr}>${label}</a>`;
  }
  if (SITE_LINKS.test(h)) {
    return `<a href="#" data-site-link="${escAttr(h)}" class="doc-site-link"${titleAttr}>${label}<span class="ext">↗</span></a>`;
  }
  if (/^(https?:|mailto:)/i.test(h)) {
    return `<a href="${escAttr(h)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${label}<span class="ext">↗</span></a>`;
  }
  return `<a href="${escAttr(h)}"${titleAttr}>${label}</a>`;
}

function docAssetURL(src) {
  const h = String(src || '').trim();
  if (!h) return '';
  if (/^https?:/i.test(h) || h.startsWith('data:')) return h;
  let m = h.match(/^\/docs\/img\/(.+)$/);
  if (m) return '/api/docs/img?path=' + enc('img/' + m[1]);
  m = h.match(/^\/docs\/download\/(.+)$/);
  if (m) return '/api/docs/download?path=' + enc(m[1]);
  if (h.startsWith('/docs/img/')) return '/api/docs/img?path=' + enc('img/' + h.slice(10));
  if (/^[A-Za-z0-9_./-]+\.(png|jpe?g|webp|gif|svg)$/i.test(h)) {
    if (h.startsWith('img/')) return '/api/docs/img?path=' + enc(h);
    if (h.startsWith('/')) return '';
    return '/api/docs/img?path=' + enc('img/' + h);
  }
  return '';
}

function slugify(text) {
  return String(text || '').toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim().replace(/\s+/g, '-').slice(0, 70) || 'section';
}

function stripInline(text) {
  return String(text || '').replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
}

/* ---------------------------------------------------------------- toc */

function buildDocsToc() {
  const toc = $('#docsToc');
  const content = $('#docsContent');
  if (!toc || !content) { if (toc) toc.innerHTML = ''; return; }
  const heads = Array.from(content.querySelectorAll('h2, h3'))
    .filter((h) => h.id && !h.closest('.doc-callout') && !h.closest('.doc-details'));
  if (!heads.length) {
    toc.innerHTML = '<div class="docs-toc-empty">Нет подзаголовков</div>';
    DOCS.toc = [];
    return;
  }
  toc.innerHTML = '<div class="docs-toc-title">На этой странице</div>' + heads.map((h) => `
    <button class="toc-link ${h.tagName === 'H3' ? 'sub' : ''}" data-anchor="${escAttr(h.id)}">
      ${esc(stripInline(h.textContent))}
    </button>`).join('');
  DOCS.toc = heads;
}

function onDocsScroll() {
  const reader = $('#docsReader');
  if (!reader) return;
  const max = reader.scrollHeight - reader.clientHeight;
  setDocsProgress(max > 0 ? reader.scrollTop / max : 0);
  if (!DOCS.toc || !DOCS.toc.length) return;
  let active = null;
  const top = reader.getBoundingClientRect().top + 90;
  for (const h of DOCS.toc) {
    if (h.getBoundingClientRect().top <= top) active = h.id;
  }
  if (active) {
    const links = document.querySelectorAll('#docsToc .toc-link');
    links.forEach((b) => b.classList.toggle('active', b.dataset.anchor === active));
  }
}

function setDocsProgress(v) {
  const bar = $('#docsProgress');
  if (bar) bar.style.width = Math.max(0, Math.min(1, v)) * 100 + '%';
}

/* ---------------------------------------------------------------- справка по коду */

const CONTEXT_RULES = [
  [/movie_cutscene|Movie\s*\(|video\//i, 'videos'],
  [/\b(?:play|stop|queue)\s+(?:music|sound\d?|ambience|voice|sound_loop\d?|audio)\b|music_list|sfx_\w+|ambience_\w+/i, 'audio'],
  [/Character\s*\(|=\s*Character\b/i, 'characters'],
  [/\{[a-zA-Z]+(?:=[^}]*)?\}/, 'text_tags'],
  [/\bmenu\s*:|^\s*["'][^"']+["']\s*(?:if\s+[^:]+)?\s*:/m, 'choices'],
  [/\b(?:screen|style|frame|vbox|hbox|textbutton|imagebutton|viewport|fixed|grid)\b/i, 'screens'],
  [/\b(?:scene|show|hide)\s+(?:bg\s+|expression\s+)?/i, 'images'],
  [/\bwith\s+(?:dissolve|fade\d?|dissolve|hpunch|vpunch|wipe\w+|move\w*|flash\d?|dspr|ease\w*)/i, 'transitions'],
  [/\b(?:init(?:\s+-?\d+)?|define|image|transform|screen)\b/i, 'init'],
  [/\b(?:default|if|elif|else|while|for)\b/i, 'variables'],
  [/mods\s*\[/, 'first_steps'],
  [/\blabel\s+|^\s*(?:[a-zA-Z_]\w*)\s+"/m, 'narration'],
];

function openDocsForContext() {
  const f = typeof activeFile === 'function' ? activeFile() : null;
  if (!f) { openDocs('__home'); return; }
  const ta = $('#editor');
  const pos = ta ? ta.selectionStart : 0;
  const all = (f.content || '');
  const before = all.slice(0, pos);
  const line = before.split('\n').length;
  const lines = all.split('\n');
  const context = lines.slice(Math.max(0, line - 10), line + 4).join('\n');
  const current = lines[line - 1] || '';

  let name = 'narration';
  for (const [rx, doc] of CONTEXT_RULES) {
    if (rx.test(context) || rx.test(current)) { name = doc; break; }
  }
  openDocs(name, { context: true });
}

function onDocLinkClick(e) {
  const site = e.target.closest('[data-site-link]');
  if (site) {
    e.preventDefault();
    toast('Этот раздел живёт на сайте документации — в локальной базе его нет', 'err');
    return;
  }
  const a = e.target.closest('[data-doc]');
  if (!a) return;
  if (a.closest('#docsTree, #docsArticle, #docsSearchResults, #docsMode')) return;
  e.preventDefault();
  openDocs(a.dataset.doc);
}

function onDocsArticleClick(e) {
  const copy = e.target.closest('[data-copy-code]');
  if (copy) {
    const code = copy.closest('.doc-code')?.querySelector('code');
    if (code) copyText(code.textContent.replace(/\n$/, ''));
    return;
  }
  const site = e.target.closest('[data-site-link]');
  if (site) {
    e.preventDefault();
    toast('Этот раздел живёт на сайте документации — в локальной базе его нет', 'err');
    return;
  }
  const anchor = e.target.closest('[data-anchor]');
  if (anchor) {
    e.preventDefault();
    scrollToAnchor(anchor.dataset.anchor || anchor.getAttribute('href')?.slice(1));
    return;
  }
  const doc = e.target.closest('[data-doc]');
  if (doc) {
    e.preventDefault();
    openDocs(doc.dataset.doc, { anchor: doc.dataset.anchor });
  }
}

function scrollToAnchor(anchor) {
  if (!anchor) return;
  const reader = $('#docsReader');
  const token = (DOCS.anchorToken = (DOCS.anchorToken || 0) + 1);
  let decoded = anchor;
  try { decoded = decodeURIComponent(anchor); } catch (e) { /* ignore */ }
  const id = decoded.split('/').pop();
  let el = document.getElementById(decoded) || document.getElementById(id);
  if (!el) {
    const slug = slugify(id);
    el = document.getElementById('h-' + slug + '-' + 0)
      || Array.from(document.querySelectorAll('#docsContent [id]'))
        .find((x) => x.id.startsWith('h-' + slug));
  }
  if (!el) {
    const short = slug.split('-').slice(0, 4).join('-');
    el = Array.from(document.querySelectorAll('#docsContent [id]'))
      .find((x) => x.id.includes(short));
  }
  if (!el) return;
  const align = () => {
    if (DOCS.anchorToken !== token) return;
    const top = el.getBoundingClientRect().top - reader.getBoundingClientRect().top
      + reader.scrollTop - 24;
    reader.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  };
  align();
  // Картинки в статье грузятся асинхронно и меняют высоту — поправляем позицию.
  [120, 420, 1000].forEach((ms) => setTimeout(align, ms));
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1200);
}

/* ---------------------------------------------------------------- поиск */

async function docsSearch() {
  const input = $('#docsSearch');
  if (!input) return;
  const q = input.value.trim();
  DOCS.query = q;
  const box = $('#docsSearchResults');
  if (q.length < 2) { hideDocsSearchResults(); return; }
  box.classList.remove('hidden');
  box.innerHTML = '<div class="dsr-head"><span>Ищу…</span></div>';
  try {
    const data = await api('/api/docs/search?q=' + enc(q));
    if (DOCS.query !== q) return;
    if (!data.items.length) {
      box.innerHTML = `<div class="dsr-head"><span>Ничего не найдено</span><b>${esc(q)}</b></div>
        <div class="dsr-empty">Попробуй другое слово или открой раздел в дереве слева.</div>`;
      return;
    }
    box.innerHTML = `
      <div class="dsr-head"><span>Найдено: ${data.total}</span><b>${esc(q)}</b></div>
      ${data.items.map((it) => `
        <button class="dsr-item" data-doc="${escAttr(it.name)}">
          <div class="dsr-title">${esc(it.title)}<span class="dsr-group">${esc((it.group || []).slice(-1)[0] || '')}</span></div>
          <div class="dsr-snippet">${highlightQuery(it.snippet, q)}</div>
        </button>`).join('')}`;
  } catch (e) {
    box.innerHTML = `<div class="dsr-head"><span>Ошибка поиска</span></div>
      <div class="dsr-empty">${esc(e.message)}</div>`;
  }
}

function highlightQuery(text, q) {
  const safe = esc(text || '');
  try {
    const rx = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
    return safe.replace(rx, '<mark>$1</mark>');
  } catch (e) { return safe; }
}

function hideDocsSearchResults() {
  const box = $('#docsSearchResults');
  if (box) box.classList.add('hidden');
}

function onDocsSearchClick(e) {
  const item = e.target.closest('[data-doc]');
  if (!item) return;
  hideDocsSearchResults();
  const input = $('#docsSearch');
  if (input) input.value = '';
  openDocs(item.dataset.doc);
}

/* ---------------------------------------------------------------- палитра */

function openPalette() {
  DOCS.palette.open = true;
  DOCS.palette.sel = 0;
  $('#palette').classList.remove('hidden');
  $('#palette').setAttribute('aria-hidden', 'false');
  const input = $('#paletteInput');
  input.value = '';
  loadDocsIndex().catch(() => {});
  renderPalette();
  setTimeout(() => input.focus(), 20);
}

function closePalette() {
  DOCS.palette.open = false;
  $('#palette').classList.add('hidden');
  $('#palette').setAttribute('aria-hidden', 'true');
}

function togglePalette() {
  if (DOCS.palette.open) closePalette();
  else openPalette();
}

function paletteItems() {
  const items = [];
  const add = (kind, title, sub, run, meta = '') => {
    if (typeof run === 'function') items.push({ kind, title, sub, run, meta });
  };

  const hasFile = typeof activeFile === 'function' && activeFile();
  add('action', 'Сохранить файл', 'Ctrl+S', () => saveFile(), '⌘');
  add('action', 'Запустить линт', 'проверить весь проект', () => {
    setRightTab('lint'); runLint().catch((e) => toast(e.message, 'err'));
  }, '✓');
  add('action', 'Установить мод в workshop', 'скопировать project в Steam', () => openInstallModal(), '↑');
  add('action', 'Новый файл', 'создать .rpy или папку', () => openNewFileModal(), '+');
  add('action', 'Новый проект', 'пустой каркас мода', () => openNewProjectModal(), '+');
  add('action', 'Импортировать ассеты', 'картинки, музыка, видео', () => openImportModal(), '⇧');
  add('action', 'Поиск по проекту', 'Ctrl+Shift+F', () => openSearchModal(), '⌕');
  add('action', 'Открыть настройки', 'пути, порт, документация', () => openSettingsModal(), '⚙');
  add('action', 'Открыть документацию', 'F1 — по текущему коду', () => openDocs('__home'), '◈');
  if (hasFile) add('action', 'Справка по текущей строке', 'F1', () => openDocsForContext(), '?');

  const project = state.project;
  if (project && project.tree) {
    const walk = (nodes) => (nodes || []).forEach((n) => {
      if (n.type === 'dir') walk(n.children);
      else if (n.kind === 'code') {
        add('file', n.path.split('/').pop(), n.path, () => openFile(n.path), 'Ф');
      }
    });
    walk(project.tree);
  }

  const idx = DOCS.index;
  if (idx && idx.ok) {
    for (const a of idx.articles || []) {
      add('doc', a.title, (a.group || []).slice(-1)[0] || 'Документация',
        () => openDocs(a.name), 'Д');
    }
  }

  if (typeof SNIPPETS !== 'undefined') {
    for (const group of SNIPPETS) {
      for (const item of group.items) {
        add('snippet', item.label, group.title, () => {
          const code = item.build ? item.build() : item.code;
          if (!code) return;
          if (!activeFile()) return toast('Сначала открой файл проекта', 'err');
          if (group.inline) insertInline(code);
          else insertSnippet(code);
          toast('Вставлено: ' + item.label, 'ok');
        }, '{ }');
      }
    }
  }
  return items;
}

function paletteScore(text, q) {
  if (!q) return 1;
  const t = String(text || '').toLowerCase();
  const s = q.toLowerCase();
  if (t === s) return 140;
  if (t.startsWith(s)) return 120;
  if (t.includes(s)) return 80;
  let ti = 0;
  let score = 0;
  for (const ch of s) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    score += found === ti ? 3 : 1;
    ti = found + 1;
  }
  return 10 + score;
}

function renderPalette() {
  if (!DOCS.palette.open) return;
  const input = $('#paletteInput');
  const q = (input?.value || '').trim();
  const all = paletteItems();
  const scored = all.map((it, i) => {
    const sc = Math.max(paletteScore(it.title, q),
      paletteScore(it.sub, q) * 0.45, paletteScore(it.kind, q) * 0.2);
    return { ...it, _i: i, _s: sc };
  }).filter((x) => x._s >= 0);
  scored.sort((a, b) => b._s - a._s || a._i - b._i);
  const list = scored.slice(0, 70);
  DOCS.palette.items = list;
  if (DOCS.palette.sel >= list.length) DOCS.palette.sel = Math.max(0, list.length - 1);

  const root = $('#paletteList');
  if (!list.length) {
    root.innerHTML = '<div class="palette-empty">Ничего не найдено. Попробуй «сцена», «видео» или имя файла.</div>';
    return;
  }
  const kindLabel = { action: 'Действие', file: 'Файл', doc: 'Статья', snippet: 'Вставка' };
  let lastKind = '';
  let html = '';
  list.forEach((it, i) => {
    if (it.kind !== lastKind) {
      html += `<div class="palette-section">${kindLabel[it.kind] || it.kind}</div>`;
      lastKind = it.kind;
    }
    html += `<button class="palette-item ${i === DOCS.palette.sel ? 'sel' : ''}"
      data-idx="${i}">
      <span class="pi-ico ${it.kind}">${esc(it.meta || '·')}</span>
      <span class="pi-text"><b>${esc(it.title)}</b><small>${esc(it.sub || '')}</small></span>
      <span class="pi-enter">↵</span>
    </button>`;
  });
  root.innerHTML = html;
  const sel = root.querySelector('.palette-item.sel');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

function onPaletteKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    e.stopPropagation();
    const n = DOCS.palette.items.length;
    if (!n) return;
    DOCS.palette.sel = (DOCS.palette.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    renderPalette();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    const it = DOCS.palette.items[DOCS.palette.sel];
    if (it) runPaletteItem(it);
  }
}

function onPaletteClick(e) {
  const el = e.target.closest('[data-idx]');
  if (!el) return;
  const it = DOCS.palette.items[Number(el.dataset.idx)];
  if (it) runPaletteItem(it);
}

function runPaletteItem(item) {
  closePalette();
  try {
    const r = item.run();
    if (r && typeof r.catch === 'function') r.catch((e) => toast(e.message, 'err'));
  } catch (e) {
    toast(e.message, 'err');
  }
}

/* ---------------------------------------------------------------- клавиши */

function onDocsGlobalKey(e) {
  if (e.key === 'F1') {
    e.preventDefault();
    openDocsForContext();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    togglePalette();
    return;
  }
  if (e.key === 'Escape') {
    if (DOCS.palette.open) { e.preventDefault(); closePalette(); return; }
    const results = $('#docsSearchResults');
    if (results && !results.classList.contains('hidden')) {
      e.preventDefault();
      hideDocsSearchResults();
      return;
    }
    const search = $('#docsSearch');
    if (!$('#docsMode').classList.contains('hidden')
        && document.activeElement !== search) {
      e.preventDefault();
      closeDocs();
      return;
    }
  }
  if (!$('#docsMode').classList.contains('hidden')) {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (e.key === '/' && !typing) {
      e.preventDefault();
      $('#docsSearch').focus();
      $('#docsSearch').select();
    }
    if (e.key === 'Escape' && document.activeElement === $('#docsSearch')) {
      hideDocsSearchResults();
      $('#docsSearch').blur();
    }
  }
}

/* ---------------------------------------------------------------- старт */

initDocs();
