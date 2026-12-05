'use strict';

/* =====================================================================
   BL Mod IDE — клиент
   ===================================================================== */

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const enc = encodeURIComponent;

const SPEAKER_LABELS = {
  me: 'Семён', sl: 'Славя', dv: 'Алиса', un: 'Лена', us: 'Ульяна',
  mi: 'Мику', cs: 'Виола', mt: 'Ольга Дмитриевна', mz: 'Женя',
  el: 'Электроник', sh: 'Шурик', uv: 'Юля', th: 'Толик',
};

const POSITIONS = {
  left: 0.24, center: 0.5, right: 0.76,
  cleft: 0.38, cright: 0.62,
  truecenter: 0.5, topleft: 0.15, topright: 0.85,
  offscreenleft: -0.15, offscreenright: 1.15,
  farleft: 0.1, farright: 0.9,
};

const GROUP_LABELS = {
  gui: 'Интерфейс', avatars: 'Аватары', cards: 'Карточки', maps: 'Карты',
  misc: 'Разное', anim: 'Анимация',
};

const IMPORT_TYPES = [
  ['bg', 'Фон (BG) → images/bg'],
  ['cg', 'CG → images/cg'],
  ['sprite', 'Спрайт → images/chars'],
  ['gui', 'Интерфейс → images/gui'],
  ['image', 'Прочая картинка → images'],
  ['music', 'Музыка → audio/music'],
  ['sfx', 'Звук (SFX) → audio/sfx'],
  ['ambience', 'Амбиенс → audio/ambience'],
  ['voice', 'Голос → audio/voice'],
  ['video', 'Видео → video/'],
  ['script', 'Скрипт (.rpy) → game/'],
  ['text', 'Текст (.txt/.json/…) → game/'],
  ['other', 'Другое → game/files'],
];

const ASSET_IMPORT_KIND = {
  bg: 'bg', cg: 'cg', sprites: 'sprite', video: 'video', images: 'gui',
  music: 'music', sfx: 'sfx', ambience: 'ambience',
};

const VIDEO_EXTS = ['webm', 'mp4', 'mkv', 'ogv', 'mov', 'avi', 'm4v'];
const isVideoPath = (p) => VIDEO_EXTS.includes(String(p || '').split('.').pop().toLowerCase());

const state = {
  config: null,
  projects: [],
  project: null,
  assets: null,
  bgMap: new Map(),
  cgMap: new Map(),
  aliasMap: {},
  pathToAlias: {},
  characters: [],
  openFiles: [],
  activePath: null,
  lastBg: null,
  lastSprite: null,
  lastMusic: null,
  lastSfx: null,
  lastAmb: null,
  rightTab: 'scene',
  assetKind: 'bg',
  assetQuery: '',
  assetTag: null,
  spriteOutfit: 'Все',
  spriteDist: 'Все',
  bgLocFilter: 'all',
  bgTimeFilter: 'all',
  collapsedSources: new Set(),
  previewCursor: true,
  menuPicks: {},
  lint: null,
  sceneSig: '',
  stageVideoSrc: '',
  collapsedDirs: new Set(),
  find: { matches: [], index: -1 },
  audio: null,
  audioKey: '',
  dirty: false,
};

/* ---------------------------------------------------------------- utils */

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escAttr(s) {
  return esc(s).replace(/"/g, '&quot;');
}
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
function fmtSize(n) {
  if (!n) return '0 Б';
  if (n < 1024) return n + ' Б';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' КБ';
  return (n / 1024 / 1024).toFixed(1) + ' МБ';
}
function fmtTime(ts) {
  const d = new Date(ts * 1000);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Скопировано: ' + text, 'ok');
  } catch (e) {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    try { document.execCommand('copy'); toast('Скопировано: ' + text, 'ok'); }
    catch (err) { toast('Не удалось скопировать', 'err'); }
    t.remove();
  }
}
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show ' + kind;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = 'toast ' + kind; }, 2600);
}
async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  if (!res.ok) throw new Error(data.error || res.status + ' ' + res.statusText);
  return data;
}
const postJSON = (path, obj) => api(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(obj),
});

const baseRaw = (p) => `/api/raw?src=base&path=${enc(p)}`;
const projRaw = (p) => `/api/raw?src=project&project=${enc(state.project?.name || '')}&path=${enc(p)}`;
const baseThumb = (p, w = 300) => `/api/thumb?src=base&path=${enc(p)}&w=${w}`;
const projThumb = (p, w = 300) => `/api/thumb?src=project&project=${enc(state.project?.name || '')}&path=${enc(p)}&w=${w}`;
const spriteURL = (name, w = 520) =>
  `/api/sprite?name=${enc(name)}&project=${enc(state.project?.name || '')}&w=${w}`;

/* ---------------------------------------------------------------- init */

async function boot() {
  bindGlobal();
  try {
    const cfg = await api('/api/config');
    state.config = cfg;
    state.projects = cfg.projects || [];
    renderProjectSelect();
    const last = localStorage.getItem('blide.project');
    const pick = state.projects.find((p) => p.name === last) || state.projects[0];
    if (pick) {
      $('#projectSelect').value = pick.name;
      await loadProject(pick.name);
    }
  } catch (e) {
    toast('Сервер не отвечает: ' + e.message, 'err');
  }
  loadAssets().catch((e) => toast('Ассеты: ' + e.message, 'err'));
  setRightTab(localStorage.getItem('blide.tab') || 'scene');
  if (state.previewCursor) $('#previewCursor').checked = true;
}

function renderProjectSelect() {
  const sel = $('#projectSelect');
  sel.innerHTML = '';
  if (!state.projects.length) {
    sel.innerHTML = '<option value="">— нет проектов —</option>';
    return;
  }
  for (const p of state.projects) {
    const o = document.createElement('option');
    o.value = p.name;
    o.textContent = p.title ? `${p.title} (${p.name})` : p.name;
    sel.appendChild(o);
  }
}

async function loadAssets() {
  if (state.assets) return state.assets;
  const a = await api('/api/assets');
  state.assets = a;
  state.bgMap = new Map(a.backgrounds.map((b) => [b.key, b]));
  state.cgMap = new Map((a.cg || []).map((b) => [b.key, b]));
  if (state.assetKind === 'bg') renderAssets();
  return a;
}

/* ---------------------------------------------------------------- project */

async function loadProject(name) {
  if (!name) return;
  const info = await api('/api/project?name=' + enc(name));
  applyProjectData(info, true);
  state.openFiles = [];
  state.activePath = null;
  state.lint = null;
  state.collapsedDirs = new Set();
  state.menuPicks = {};
  state.sceneSig = '';
  localStorage.setItem('blide.project', name);
  renderProjectCard();
  renderTree();
  renderMeta();
  renderLint();
  renderHistory();
  updateStatus();
  if (state.rightTab === 'assets') renderAssets();
  $('#emptyState').classList.remove('hidden');
  $('#tabs').innerHTML = '<div class="tab-empty">нет открытых файлов</div>';
  const first = pickDefaultFile(info);
  if (first) await openFile(first);
  startProjectWatch();
}

/* ---------------------------------------------------------------- авто-обновление проекта */

let projectWatchTimer = null;

function treeSignature(info) {
  try {
    return JSON.stringify(info?.tree || []) + '|' + JSON.stringify(info?.meta || {});
  } catch {
    return '';
  }
}

function applyProjectData(info, initial) {
  state.project = info;
  state.treeSig = treeSignature(info);
  state.aliasMap = info.meta?.aliases || {};
  state.pathToAlias = {};
  for (const [k, v] of Object.entries(state.aliasMap)) state.pathToAlias[v] = k;
  state.characters = info.meta?.characters || [];
  if (!initial) {
    renderProjectCard();
    renderTree();
    renderMeta();
    updateStatus();
    if (state.rightTab === 'assets') renderAssets();
    window.EditorAssist?.onEditorRefresh();
  }
}

async function pollProject() {
  if (!state.project || document.hidden) return;
  const name = state.project.name;
  try {
    const info = await api('/api/project?name=' + enc(name));
    if (!state.project || state.project.name !== name) return;
    if (treeSignature(info) === state.treeSig) return;
    applyProjectData(info, false);
    toast('Проект обновлён: найдены изменения в файлах', 'ok');
  } catch {
    /* тихо: сервер мог перезапускаться */
  }
}

function startProjectWatch() {
  if (projectWatchTimer) clearInterval(projectWatchTimer);
  projectWatchTimer = setInterval(pollProject, 3500);
  if (!window.__blProjectFocusWatch) {
    window.__blProjectFocusWatch = true;
    window.addEventListener('focus', () => pollProject());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) pollProject();
    });
  }
}

function renderProjectCard() {
  renderTopCrumb();
  const p = state.project;
  if (!p) return;
  const c = p.counts || {};
  $('#projectCard').innerHTML = `
    <div class="project-title">${esc(p.title || p.name)}</div>
    <div class="project-sub">
      <span>${esc(p.mod_id || '')}</span>
      <span>${c.rpy || 0} .rpy</span>
      <span>${c.images || 0} img</span>
      <span>${c.audio || 0} snd</span>
      ${c.video ? `<span>${c.video} vid</span>` : ''}
      <span>${fmtSize(p.size)}</span>
    </div>`;
}

function pickDefaultFile(info) {
  const all = [];
  const walk = (nodes) => nodes.forEach((n) => {
    if (n.type === 'dir') walk(n.children || []);
    else if (n.kind === 'code') all.push(n.path);
  });
  walk(info.tree || []);
  const byId = all.find((p) => p.endsWith(`/${info.mod_id}.rpy`));
  if (byId) return byId;
  const main = all.find((p) => /game\/(main|script|start)\.rpy$/.test(p));
  return main || all[0] || null;
}

/* ---------------------------------------------------------------- дерево */

function renderTree() {
  if (!state.project) return;
  const root = $('#tree');
  root.innerHTML = '';
  root.appendChild(treeNodes(state.project.tree || [], 0));
  collapseFromSet(root);
  refreshTreeSelection();
}

function treeNodes(nodes, depth) {
  const frag = document.createDocumentFragment();
  for (const n of nodes) {
    if (n.type === 'dir') {
      const row = document.createElement('div');
      row.className = 'tree-node dir';
      row.dataset.path = n.path;
      row.innerHTML = `<span class="tw">▾</span><span class="ico">${iconForDir(n.name)}</span><span class="nm">${esc(n.name)}</span>`;
      const kids = document.createElement('div');
      kids.className = 'tree-children';
      kids.appendChild(treeNodes(n.children || [], depth + 1));
      row.addEventListener('click', () => {
        const collapsed = kids.classList.toggle('collapsed');
        row.querySelector('.tw').textContent = collapsed ? '▸' : '▾';
        if (collapsed) state.collapsedDirs.add(n.path); else state.collapsedDirs.delete(n.path);
      });
      frag.appendChild(row);
      frag.appendChild(kids);
    } else {
      const row = document.createElement('div');
      row.className = 'tree-node file';
      row.dataset.path = n.path;
      row.title = n.path;
      row.innerHTML = `<span class="tw"></span><span class="ico">${iconForFile(n)}</span><span class="nm">${esc(n.name)}</span><span class="sz">${n.size ? fmtSize(n.size) : ''}</span>`;
      row.addEventListener('click', () => onTreeClick(n));
      frag.appendChild(row);
    }
  }
  return frag;
}

function collapseFromSet(root) {
  root.querySelectorAll('.tree-node.dir').forEach((row) => {
    if (state.collapsedDirs.has(row.dataset.path)) {
      row.querySelector('.tw').textContent = '▸';
      row.nextElementSibling?.classList.add('collapsed');
    }
  });
}

function iconForDir(name) {
  if (name === 'game') return '🎮';
  if (name === 'images' || name === 'bg' || name === 'chars') return '🖼';
  if (name === 'audio' || name === 'sound') return '🎵';
  return '📁';
}
function iconForFile(n) {
  if (n.kind === 'code') return '📜';
  if (n.kind === 'image') return '🖼';
  if (n.kind === 'video') return '🎬';
  if (n.kind === 'audio') return '🎵';
  if (n.kind === 'text') return '📝';
  return '📄';
}

function refreshTreeSelection() {
  $$('#tree .tree-node.file').forEach((r) => {
    r.classList.toggle('active', r.dataset.path === state.activePath);
  });
}

function onTreeClick(n) {
  if (n.kind === 'image' || n.kind === 'audio' || n.kind === 'video') {
    previewBinary(n);
  } else if (n.kind === 'code' || n.kind === 'text') {
    openFile(n.path);
  } else {
    toast('Этот формат не редактируется в IDE');
  }
}

function renderMeta() {
  const meta = state.project?.meta || {};
  const labels = meta.labels || [];
  const chars = meta.characters || [];
  $('#labelsCount').textContent = labels.length;
  $('#charsCount').textContent = chars.length;
  $('#labelsBox').innerHTML = labels.map((l) =>
    `<span class="chip" data-file="${escAttr(l.file)}" data-line="${l.line}" title="${escAttr(l.file)}:${l.line}">${esc(l.name)}</span>`
  ).join('') || '<span class="muted" style="font-size:10.5px">нет</span>';
  $('#charsBox').innerHTML = chars.map((c) =>
    `<span class="chip" title="${escAttr(c.var)}"><span class="dot" style="background:#e0a45a"></span>${esc(c.label)}</span>`
  ).join('') || '<span class="muted" style="font-size:10.5px">нет</span>';

  $$('#labelsBox .chip').forEach((el) => el.addEventListener('click', () => {
    openFile(el.dataset.file, { line: parseInt(el.dataset.line, 10) });
  }));
  $$('#charsBox .chip').forEach((el) => el.addEventListener('click', () => {
    const v = el.title;
    const c = state.characters.find((x) => x.var === v);
    if (c) openDialogueModal(c.var);
  }));
}

/* ---------------------------------------------------------------- файлы */

async function openFile(path, opts = {}) {
  if (!state.project || !path) return Promise.resolve();
  let f = state.openFiles.find((x) => x.path === path);
  if (!f) {
    try {
      const data = await api(`/api/file?project=${enc(state.project.name)}&path=${enc(path)}`);
      f = { path, content: data.content.replace(/\r\n/g, '\n'), saved: data.content.replace(/\r\n/g, '\n'), dirty: false, cursor: 0, scroll: 0 };
      f.content = f.saved;
      state.openFiles.push(f);
    } catch (e) {
      toast('Не открыть файл: ' + e.message, 'err');
      return;
    }
  }
  state.activePath = path;
  window.EditorAssist?.close();
  const ta = $('#editor');
  ta.value = f.content;
  if (!opts.line && !f.cursor) {
    const lines = f.content.split('\n');
    let idx = lines.findIndex((l) => /^\s*scene\s+(?!black\b|white\b)/.test(l));
    if (idx < 0) idx = lines.findIndex((l) => /^\s*scene\s+/.test(l));
    if (idx > 0) {
      // ставим курсор чуть ниже scene, чтобы превью уже включало фон и реплики
      idx = Math.min(lines.length - 1, idx + 1);
      f.cursor = lines.slice(0, idx).reduce((n, l) => n + l.length + 1, 0);
      f.scroll = Math.max(0, (idx - 4) * 20);
    }
  }
  ta.setSelectionRange(f.cursor || 0, f.cursor || 0);
  ta.scrollTop = f.scroll || 0;
  $('#emptyState').classList.add('hidden');
  $('#editorWrap').classList.remove('hidden');
  renderTabs();
  refreshTreeSelection();
  updateStatus();
  refreshEditor();
  renderHistory();
  if (opts.line) gotoLine(opts.line);
  else if (f.cursor) {
    syncScroll();
    updateActiveLine();
    renderScene();
  }
  ta.focus();
}

function activeFile() {
  return state.openFiles.find((f) => f.path === state.activePath) || null;
}

function renderTabs() {
  const el = $('#tabs');
  if (!state.openFiles.length) {
    el.innerHTML = '<div class="tab-empty">нет открытых файлов</div>';
    return;
  }
  el.innerHTML = '';
  for (const f of state.openFiles) {
    const t = document.createElement('div');
    t.className = 'tab' + (f.path === state.activePath ? ' active' : '') + (f.dirty ? ' dirty' : '');
    t.innerHTML = `<span class="dot"></span><span>${esc(f.path.split('/').pop())}</span><button class="x" title="Закрыть">×</button>`;
    t.title = f.path;
    t.addEventListener('click', (e) => {
      if (e.target.classList.contains('x')) { closeFile(f.path); return; }
      if (f.path !== state.activePath) openFile(f.path);
    });
    el.appendChild(t);
  }
}

async function closeFile(path) {
  const i = state.openFiles.findIndex((f) => f.path === path);
  if (i < 0) return;
  const f = state.openFiles[i];
  if (f.dirty && !confirm(`Закрыть ${path} без сохранения?`)) return;
  state.openFiles.splice(i, 1);
  if (state.activePath === path) {
    const next = state.openFiles[Math.max(0, i - 1)];
    window.EditorAssist?.close();
    if (next) {
      return openFile(next.path);
    } else {
      state.activePath = null;
      $('#tabs').innerHTML = '<div class="tab-empty">нет открытых файлов</div>';
      $('#editor').value = '';
      $('#highlight code').innerHTML = '';
      $('#gutterInner').innerHTML = '';
      $('#emptyState').classList.remove('hidden');
      $('#editorWrap').classList.add('hidden');
    }
    refreshTreeSelection();
    updateStatus();
    renderHistory();
  } else {
    renderTabs();
  }
}

async function saveFile() {
  const f = activeFile();
  if (!f || !state.project) { toast('Нечего сохранять'); return; }
  if (f.content === f.saved) { toast('Изменений нет'); return; }
  try {
    await postJSON('/api/file', {
      project: state.project.name, path: f.path, content: f.content,
    });
    f.saved = f.content;
    f.dirty = false;
    state.dirty = false;
    renderTabs();
    updateStatus();
    toast('Сохранено: ' + f.path.split('/').pop(), 'ok');
    if (state.rightTab === 'history') loadHistory();
    else renderHistory();
    // обновляем мета-данные (лейблы/персонажи могли измениться)
    refreshProjectMetaSoon();
  } catch (e) {
    toast('Ошибка сохранения: ' + e.message, 'err');
  }
}

const refreshProjectMetaSoon = debounce(async () => {
  if (!state.project) return;
  try {
    const info = await api('/api/project?name=' + enc(state.project.name));
    state.project.meta = info.meta;
    state.aliasMap = info.meta.aliases || {};
    state.characters = info.meta.characters || [];
    state.pathToAlias = {};
    for (const [k, v] of Object.entries(state.aliasMap)) state.pathToAlias[v] = k;
    renderMeta();
  } catch (e) { /* ignore */ }
}, 800);

/* ---------------------------------------------------------------- редактор */

const TOKEN_RE = /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#[^\n]*)|(\$[^\n]*)|(\b\d+(?:\.\d+)?\b)|(\b(?:label|scene|show|hide|play|stop|queue|menu|jump|call|return|if|elif|else|while|for|init|python|define|default|image|transform|style|screen|with|at|centered|nvl|voice|pause|window|extend|behind|onlayer|as|zorder|fadein|fadeout|dissolve|expression|pass)\b)|(\b(?:music_list|sfx_\w+|ambience_\w+|Character|renpy)\b)/g;

function ignoredMask(value) {
  const mask = new Uint8Array(value.length);
  let quote = null, esc = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (esc) { mask[i] = 1; esc = false; continue; }
    if (quote) {
      mask[i] = 1;
      if (c === '\\') esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; mask[i] = 1; continue; }
    if (c === '#') {
      while (i < value.length && value[i] !== '\n') { mask[i] = 1; i++; }
    }
  }
  return mask;
}

function bracketMarks(value, pos) {
  const opens = '([{', closes = ')]}';
  const pair = { '(': ')', '[': ']', '{': '}' };
  const rev = { ')': '(', ']': '[', '}': '{' };
  const mask = ignoredMask(value);
  const marks = new Set();
  for (const idx of [pos - 1, pos]) {
    if (idx < 0 || idx >= value.length || mask[idx]) continue;
    const ch = value[idx];
    const open = opens.includes(ch);
    if (!open && !closes.includes(ch)) continue;
    let other = -1;
    if (open) {
      let depth = 0;
      for (let i = idx; i < value.length; i++) {
        if (mask[i]) continue;
        if (value[i] === ch) depth++;
        else if (value[i] === pair[ch] && --depth === 0) { other = i; break; }
      }
    } else {
      let depth = 0;
      for (let i = idx; i >= 0; i--) {
        if (mask[i]) continue;
        if (value[i] === ch) depth++;
        else if (value[i] === rev[ch] && --depth === 0) { other = i; break; }
      }
    }
    marks.add(idx);
    if (other >= 0) { marks.add(other); return { marks, bad: false }; }
    return { marks, bad: true };
  }
  return { marks, bad: false };
}

function bracketKey(state) {
  return [...state.marks].sort((a, b) => a - b).join(',') + '|' + (state.bad ? '1' : '0');
}

let lastBracketKey = '\u0000';

function highlightRpy(code, marks, bad) {
  let raw = code;
  if (marks && marks.size) {
    for (const i of [...marks].sort((a, b) => b - a)) {
      if (i < 0 || i >= raw.length) continue;
      const open = bad ? '\uE002' : '\uE000';
      const close = bad ? '\uE003' : '\uE001';
      raw = raw.slice(0, i) + open + raw[i] + close + raw.slice(i + 1);
    }
  }
  let s = esc(raw);
  s = s.replace(TOKEN_RE, (m, str, com, py, num, kw, fn) => {
    if (str) return `<span class="s">${m}</span>`;
    if (com) return `<span class="c">${m}</span>`;
    if (py) return `<span class="p" style="color:#79c9c1">${m}</span>`;
    if (num) return `<span class="n">${m}</span>`;
    if (kw) return `<span class="k">${m}</span>`;
    if (fn) return `<span class="f">${m}</span>`;
    return m;
  });
  s = s.replace(/(<span class="k">label<\/span>[ \t]+)([A-Za-z_]\w*)/g, '$1<span class="lab">$2</span>');
  s = s.replace(/(<span class="k">(?:jump|call)<\/span>[ \t]+)([A-Za-z_]\w*)/g, '$1<span class="lab">$2</span>');
  s = s.replace(/\uE000/g, '<span class="mb">').replace(/\uE001/g, '</span>');
  s = s.replace(/\uE002/g, '<span class="mb bad">').replace(/\uE003/g, '</span>');
  return s + '\n';
}

function refreshEditor() {
  const ta = $('#editor');
  const f = activeFile();
  if (!f) return;
  if (ta.value !== f.content) ta.value = f.content;
  const bs = bracketMarks(ta.value, ta.selectionStart);
  lastBracketKey = bracketKey(bs);
  $('#highlight code').innerHTML = highlightRpy(ta.value, bs.marks, bs.bad);
  buildGutter(ta.value);
  syncScroll();
  updateActiveLine();
  updateFindCount();
  scheduleScene();
  window.EditorAssist?.onEditorRefresh();
}

function buildGutter(text) {
  const n = text.split('\n').length;
  const inner = $('#gutterInner');
  if (inner.childElementCount === n) return;
  let html = '';
  for (let i = 1; i <= n; i++) html += `<div class="gutter-line" data-line="${i}">${i}</div>`;
  inner.innerHTML = html;
}

function syncScroll() {
  const ta = $('#editor');
  const hl = $('#highlight');
  hl.scrollTop = ta.scrollTop;
  hl.scrollLeft = ta.scrollLeft;
  $('#gutterInner').style.transform = `translateY(${-ta.scrollTop}px)`;
  updateActiveLine();
}

function updateActiveLine() {
  const ta = $('#editor');
  const f = activeFile();
  const lineEl = $('#activeLine');
  if (!f) { lineEl.style.display = 'none'; return; }
  const pos = ta.selectionStart;
  const line = ta.value.slice(0, pos).split('\n').length;
  const top = 12 + (line - 1) * 20 - ta.scrollTop;
  if (top < -20 || top > ta.clientHeight) {
    lineEl.style.display = 'none';
  } else {
    lineEl.style.display = 'block';
    lineEl.style.top = top + 'px';
  }
  const gt = $('#gutterInner');
  if (gt.dataset.active) {
    const prev = gt.querySelector('.gutter-line.active');
    if (prev) prev.classList.remove('active');
  }
  const cur = gt.querySelector(`.gutter-line[data-line="${line}"]`);
  if (cur) cur.classList.add('active');
  gt.dataset.active = '1';
  updateStatus();
  refreshBracketHighlight();
}

function refreshBracketHighlight() {
  const ta = $('#editor');
  if (!activeFile()) return;
  const bs = bracketMarks(ta.value, ta.selectionStart);
  const key = bracketKey(bs);
  if (key === lastBracketKey) return;
  lastBracketKey = key;
  const hl = $('#highlight');
  hl.querySelector('code').innerHTML = highlightRpy(ta.value, bs.marks, bs.bad);
  hl.scrollTop = ta.scrollTop;
  hl.scrollLeft = ta.scrollLeft;
}

function renderTopCrumb() {
  const el = $('#topCrumb');
  if (!el) return;
  const p = state.project;
  if (!p) {
    el.innerHTML = '<span class="crumb-muted">проект не выбран</span>';
    return;
  }
  const f = activeFile();
  const project = p.title || p.name;
  if (!f) {
    el.innerHTML = `<span class="crumb-project">${esc(project)}</span>
      <span class="crumb-sep">/</span><span class="crumb-muted">файл не открыт</span>`;
    return;
  }
  let label = '';
  const ta = $('#editor');
  const line = ta ? ta.value.slice(0, ta.selectionStart).split('\n').length : 1;
  const lines = (f.content || '').split('\n');
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = lines[i].match(/^\s*label\s+([A-Za-z_]\w*)/);
    if (m) { label = m[1]; break; }
  }
  el.innerHTML = `<span class="crumb-project">${esc(project)}</span>
    <span class="crumb-sep">/</span>
    <span class="crumb-file" title="${escAttr(f.path)}">${esc(f.path)}</span>
    ${label ? `<span class="crumb-sep">/</span><span class="crumb-label">${esc(label)}</span>` : ''}`;
}

function updateStatus() {
  renderTopCrumb();
  const f = activeFile();
  $('#statusFile').textContent = f ? f.path : '—';
  $('#statusDirty').textContent = f && f.dirty ? '● не сохранено' : '';
  const ta = $('#editor');
  if (f) {
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const line = before.split('\n').length;
    const col = pos - before.lastIndexOf('\n');
    $('#statusPos').textContent = `стр. ${line}, кол. ${col}`;
  } else {
    $('#statusPos').textContent = '';
  }
  const n = state.lint ? state.lint.issues.length : 0;
  $('#statusInfo').textContent = state.lint
    ? (state.lint.ok ? `линт: чисто (${n})` : `линт: ${n} замечаний`)
    : '';
}

function gotoLine(line) {
  const ta = $('#editor');
  const lines = ta.value.split('\n');
  const target = Math.max(1, Math.min(line, lines.length));
  let pos = 0;
  for (let i = 0; i < target - 1; i++) pos += lines[i].length + 1;
  const indent = (lines[target - 1] || '').match(/^\s*/)[0].length;
  ta.focus();
  ta.setSelectionRange(pos + indent, pos + indent);
  ta.scrollTop = Math.max(0, (target - 4) * 20);
  syncScroll();
  updateActiveLine();
  scheduleScene();
}

function insertBlock(lines, opts = {}) {
  const ta = $('#editor');
  const f = activeFile();
  if (!f) { toast('Сначала открой файл'); return; }
  const v = ta.value;
  const pos = ta.selectionStart;
  const lineStart = v.lastIndexOf('\n', pos - 1) + 1;
  let lineEnd = v.indexOf('\n', pos);
  if (lineEnd < 0) lineEnd = v.length;
  const current = v.slice(lineStart, lineEnd);
  const indent = (current.match(/^\s*/) || [''])[0];
  const block = lines.map((l) => (l ? indent + l : '')).join('\n');
  let next, cursor;
  if (!current.trim() && !opts.after) {
    next = v.slice(0, lineStart) + block + v.slice(lineEnd);
    cursor = lineStart + block.length;
  } else {
    next = v.slice(0, lineEnd) + '\n' + block + v.slice(lineEnd);
    cursor = lineEnd + 1 + block.length;
  }
  ta.value = next;
  f.content = next;
  f.dirty = true;
  ta.setSelectionRange(cursor, cursor);
  ta.focus();
  refreshEditor();
  renderTabs();
  updateStatus();
}

function insertSnippet(snippet) {
  const lines = snippet.split('\n');
  insertBlock(lines);
  toast('Вставлено');
}

function insertInline(text) {
  const ta = $('#editor');
  const f = activeFile();
  if (!f) { toast('Сначала открой файл', 'err'); return; }
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  ta.dispatchEvent(new Event('input'));
  ta.focus();
  toast('Вставлено');
}

/* ---------------------------------------------------------------- поиск */

function openFind() {
  $('#findbar').classList.remove('hidden');
  const inp = $('#findInput');
  inp.focus();
  inp.select();
  updateFindCount();
}
function closeFind() {
  $('#findbar').classList.add('hidden');
  $('#editor').focus();
}
function findMatches() {
  const q = $('#findInput').value;
  const text = $('#editor').value;
  if (!q) return [];
  const out = [];
  const low = text.toLowerCase();
  const ql = q.toLowerCase();
  let i = 0;
  while (true) {
    const p = low.indexOf(ql, i);
    if (p < 0) break;
    out.push(p);
    i = p + Math.max(1, ql.length);
    if (out.length > 5000) break;
  }
  return out;
}
function updateFindCount() {
  if ($('#findbar').classList.contains('hidden')) return;
  const m = findMatches();
  state.find.matches = m;
  const idx = state.find.index;
  $('#findCount').textContent = m.length ? `${idx >= 0 ? idx + 1 : '—'} / ${m.length}` : 'нет';
}
function findStep(dir) {
  const m = findMatches();
  if (!m.length) return;
  let idx = state.find.index;
  idx = idx < 0 ? (dir > 0 ? 0 : m.length - 1) : (idx + dir + m.length) % m.length;
  state.find.index = idx;
  const ta = $('#editor');
  const q = $('#findInput').value;
  ta.focus();
  ta.setSelectionRange(m[idx], m[idx] + q.length);
  ta.scrollTop = Math.max(0, ta.value.slice(0, m[idx]).split('\n').length * 20 - 100);
  syncScroll();
  updateFindCount();
}

/* ---------------------------------------------------------------- сцена */

function stripComment(line) {
  let q = null, es = false, out = '';
  for (const ch of line) {
    if (es) { out += ch; es = false; continue; }
    if (ch === '\\' && q) { out += ch; es = true; continue; }
    if (ch === '"' || ch === "'") {
      if (q === ch) q = null; else if (!q) q = ch;
    }
    if (ch === '#' && !q) break;
    out += ch;
  }
  return out;
}

function cleanText(t) {
  return String(t)
    .replace(/\\n/g, '\n')
    .replace(/\{([^{}]*)\}/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
}

// Одежда и аксессуары в спрайтах ES: одежда заменяется при новом show,
// аксессуары (очки, панама и т.п.) живут отдельно от эмоции.
const SPRITE_OUTFITS = new Set(['pioneer', 'pioneer2', 'dress', 'sport', 'swim', 'coat']);
const SPRITE_DISTANCE = new Set(['close', 'far']);
const SPRITE_EXTRAS = new Set(['panama', 'glasses', 'bukal', 'fingal', 'stethoscope', 'expression']);

function mergeShowAttrs(prevAttrs, incoming) {
  // Ren'Py при повторном show держит старые атрибуты «необязательными»:
  // они сохраняются, если подходят к новому образу. Явно указанные
  // эмоция/одежда/дистанция заменяют прежние, а `-attr` удаляет.
  let attrs = (prevAttrs || []).slice();
  const remove = incoming.filter((a) => a.startsWith('-')).map((a) => a.slice(1));
  const add = incoming.filter((a) => !a.startsWith('-'));
  attrs = attrs.filter((a) => !remove.includes(a));
  for (const a of add) {
    if (SPRITE_OUTFITS.has(a)) {
      attrs = attrs.filter((x) => !SPRITE_OUTFITS.has(x));
    } else if (SPRITE_DISTANCE.has(a)) {
      attrs = attrs.filter((x) => !SPRITE_DISTANCE.has(x));
    } else if (!SPRITE_EXTRAS.has(a)) {
      attrs = attrs.filter((x) => SPRITE_OUTFITS.has(x) || SPRITE_DISTANCE.has(x) || SPRITE_EXTRAS.has(x));
    }
  }
  for (const a of add) if (!attrs.includes(a)) attrs.push(a);
  const faces = attrs.filter((a) => !SPRITE_OUTFITS.has(a) && !SPRITE_DISTANCE.has(a) && !SPRITE_EXTRAS.has(a));
  const extras = attrs.filter((a) => SPRITE_EXTRAS.has(a));
  const outfits = attrs.filter((a) => SPRITE_OUTFITS.has(a));
  const distance = attrs.filter((a) => SPRITE_DISTANCE.has(a));
  return [...faces, ...extras, ...outfits, ...distance];
}

function parseScene(text, uptoLine) {
  const lines = text.split('\n');
  const max = Math.min(uptoLine, lines.length);
  const out = {
    bg: null, sprites: [], music: null, ambience: null, chapter: null,
    dialogue: null, menu: null, video: null, videoLoop: false, videoTag: null,
    statements: [],
  };
  const sprites = new Map();
  const movieDefs = {};
  for (const raw of lines) {
    const l = stripComment(raw);
    const mm = l.match(/^\s*image\s+([A-Za-z_][\w ]*?)\s*=\s*Movie\(\s*(?:play\s*=\s*)?["']([^"']+)["']/);
    if (mm) {
      movieDefs[mm[1].trim()] = {
        path: mm[2],
        loop: /loop\s*=\s*(?:True|true)/.test(l),
      };
    }
  }
  for (let i = 0; i < max; i++) {
    const raw = lines[i];
    const line = stripComment(raw);
    if (!line.trim()) continue;
    const indent = (raw.match(/^\s*/) || [''])[0].length;
    let m;

    const nm = line.match(/new_chapter\(\s*\d+\s*,\s*u?["']([^"']*)["']/);
    if (nm) { out.chapter = nm[1]; out.statements.push({ line: i + 1, type: 'chapter', text: nm[1] }); }

    // Новый лейбл — прежнее меню уже не часть текущей сцены.
    if (/^\s*label\s+[A-Za-z_]\w*/.test(line)) out.menu = null;

    const cut = line.match(/movie_cutscene\(\s*["']([^"']+)["']/);
    if (cut) {
      out.video = cut[1];
      out.videoLoop = false;
      out.statements.push({ line: i + 1, type: 'video', text: cut[1] });
      continue;
    }

    if ((m = line.match(/^\s*(scene|show)\s+expression\b(.*)$/))) {
      if (m[1] === 'scene') {
        out.bg = null;
        out.video = null;
        out.videoLoop = false;
        out.videoTag = null;
        sprites.clear();
        out.dialogue = null;
        out.menu = null;
      }
      const mv = m[2].match(/Movie\(\s*(?:play\s*=\s*)?["']([^"']+)["']/);
      if (mv) {
        out.video = mv[1];
        out.videoLoop = /loop\s*=\s*(?:True|true)/.test(m[2]);
        const tm = m[2].match(/\bas\s+([A-Za-z_]\w*)/);
        out.videoTag = tm ? tm[1] : 'movie';
        out.statements.push({ line: i + 1, type: 'video', text: mv[1] });
      }
      continue;
    }

    if ((m = line.match(/^\s*(scene)\s+(.+)$/))) {
      let name = m[2].split(/\s+with\s+/)[0].trim();
      out.bg = name;
      out.video = null;
      out.videoLoop = false;
      out.videoTag = null;
      sprites.clear();
      out.dialogue = null;
      out.menu = null;
      const def = movieDefs[name];
      if (def) {
        out.video = def.path;
        out.videoLoop = def.loop;
        out.videoTag = name.split(/\s+/)[0];
      }
      out.statements.push({ line: i + 1, type: 'scene', text: name });
      continue;
    }
    if ((m = line.match(/^\s*(show)\s+(.+)$/)) && !/^show\s+screen/.test(line.trim())) {
      let rest = m[2];
      let at = null;
      const atM = rest.match(/\bat\s+([A-Za-z_]\w*)/);
      if (atM) at = atM[1];
      rest = rest.split(/\s+with\s+/)[0].split(/\s+at\s+/)[0].trim();
      const tag = rest.split(/\s+/)[0];
      const def = movieDefs[rest];
      if (def) {
        out.video = def.path;
        out.videoLoop = def.loop;
        out.videoTag = tag;
        out.statements.push({ line: i + 1, type: 'video', text: rest });
        continue;
      }
      const prev = sprites.get(tag);
      const attrs = mergeShowAttrs(prev ? prev.attrs : [], rest.split(/\s+/).slice(1));
      sprites.set(tag, {
        name: [tag, ...attrs].join(' '),
        attrs,
        at: at || (prev ? prev.at : 'center'),
        line: i + 1,
      });
      out.statements.push({ line: i + 1, type: 'show', text: rest });
      continue;
    }
    if ((m = line.match(/^\s*(hide)\s+(.+)$/)) && !/^hide\s+screen/.test(line.trim())) {
      let rest = m[2].split(/\s+with\s+/)[0].trim();
      const tag = rest.split(/\s+/)[0];
      if (tag === 'all') {
        sprites.clear();
        out.video = null;
        out.videoLoop = false;
        out.videoTag = null;
      } else {
        sprites.delete(tag);
        if (out.video && out.videoTag === tag) {
          out.video = null;
          out.videoLoop = false;
          out.videoTag = null;
        }
      }
      out.statements.push({ line: i + 1, type: 'hide', text: tag });
      continue;
    }
    if ((m = line.match(/^\s*(play)\s+movie\s+(.+)$/))) {
      const val = m[2].trim().split(/\s+/)[0].replace(/^["']|["']$/g, '');
      out.video = val;
      out.videoLoop = false;
      out.videoTag = 'movie';
      out.statements.push({ line: i + 1, type: 'video', text: val });
      continue;
    }
    if (/^\s*stop\s+movie\b/.test(line)) {
      out.video = null;
      out.videoLoop = false;
      out.videoTag = null;
      out.statements.push({ line: i + 1, type: 'stop', text: 'movie' });
      continue;
    }
    if ((m = line.match(/^\s*(play)\s+(music|sound|ambience)\s+(.+)$/))) {
      const kind = m[2];
      let arg = m[3].trim();
      const lm = arg.match(/music_list\[\s*["']([^"']+)["']\s*\]/);
      const val = lm ? lm[1] : arg.split(/\s+/)[0].replace(/^["']|["']$/g, '');
      if (kind === 'music') out.music = val;
      if (kind === 'ambience') out.ambience = val;
      out.statements.push({ line: i + 1, type: 'play', text: `${kind} ${val}` });
      continue;
    }
    if ((m = line.match(/^\s*(stop)\s+(music|ambience)/))) {
      if (m[2] === 'music') out.music = null; else out.ambience = null;
      out.statements.push({ line: i + 1, type: 'stop', text: m[2] });
      continue;
    }
    if (/^\s*menu\s*:/.test(line)) {
      const items = [];
      let j = i + 1;
      let menuEnd = lines.length;
      let itemIndent = null;
      while (j < lines.length) {
        const raw2 = lines[j];
        const l2 = stripComment(raw2);
        if (l2.trim()) {
          const ind2 = (raw2.match(/^\s*/) || [''])[0].length;
          if (ind2 <= indent) { menuEnd = j; break; }
          const om = l2.match(/^\s*["'](.*)["']\s*:/);
          if (om) {
            if (itemIndent === null) itemIndent = ind2;
            // Вложенные меню не должны попадать в список вариантов этого меню.
            if (ind2 === itemIndent) items.push({ text: om[1], line: j + 1, index: j });
          }
        }
        j++;
      }
      // Границы веток: от строки варианта до следующего варианта/конца меню.
      items.forEach((it, k) => {
        const nextIdx = k + 1 < items.length ? items[k + 1].index : menuEnd;
        let bs = it.index + 1;
        while (bs < nextIdx && !stripComment(lines[bs]).trim()) bs++;
        it.bodyStart = bs < nextIdx ? bs + 1 : 0;
        it.bodyEnd = nextIdx;
      });
      out.menu = { items, line: i + 1, end: menuEnd };
      out.statements.push({ line: i + 1, type: 'menu', text: items.map((x) => x.text).join(' / ') });
      i = j - 1;
      continue;
    }
    if ((m = line.match(/^\s*(centered|nvl)\s+"((?:\\.|[^"])*)"/))) {
      out.dialogue = { speaker: null, text: m[2], line: i + 1, centered: true };
      out.statements.push({ line: i + 1, type: 'dialogue', text: cleanText(m[2]) });
      continue;
    }
    if ((m = line.match(/^\s*"((?:\\.|[^"])*)"/))) {
      out.dialogue = { speaker: null, text: m[1], line: i + 1 };
      out.statements.push({ line: i + 1, type: 'dialogue', text: cleanText(m[1]) });
      continue;
    }
    if ((m = line.match(/^\s*([A-Za-z_]\w*)\s+"((?:\\.|[^"])*)"/)) && indent > 0) {
      if (['centered', 'nvl', 'extend', 'voice', 'pause'].includes(m[1])) continue;
      out.dialogue = { speaker: m[1], text: m[2], line: i + 1 };
      out.statements.push({ line: i + 1, type: 'dialogue', text: `${m[1]}: ${cleanText(m[2])}` });
      continue;
    }
  }
  out.sprites = Array.from(sprites.entries()).map(([tag, v]) => ({ tag, ...v }));
  return out;
}

function labelRange(text, line) {
  const lines = text.split('\n');
  const isLabel = (l) => /^\s*label\s+[A-Za-z_]\w*/.test(stripComment(l));
  let start = 0;
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    if (isLabel(lines[i])) { start = i; break; }
  }
  let end = lines.length;
  for (let i = Math.max(line, 1); i < lines.length; i++) {
    if (isLabel(lines[i])) { end = i; break; }
  }
  return [start, end];
}

function currentSceneLine() {
  if (!state.previewCursor) {
    const ta = $('#editor');
    return ta.value.split('\n').length;
  }
  const ta = $('#editor');
  return ta.value.slice(0, ta.selectionStart).split('\n').length;
}

const scheduleScene = debounce(() => renderScene(), 60);

function spriteAt(at) {
  return POSITIONS[(at || 'center').toLowerCase()] ?? 0.5;
}

function resolveBgURL(name) {
  if (!name) return null;
  const n = name.trim();
  if (n === 'black') return 'black';
  if (n === 'white') return 'white';
  let key = n;
  let cg = false;
  if (key.startsWith('bg ')) key = key.slice(3);
  else if (key.startsWith('cg ')) { key = key.slice(3); cg = true; }
  if (state.aliasMap[n]) return projRaw('game/' + state.aliasMap[n]);
  if (state.aliasMap[key]) return projRaw('game/' + state.aliasMap[key]);
  const b = (cg ? state.cgMap : state.bgMap).get(key) || state.cgMap.get(key);
  if (b && b.path) return baseRaw(b.path);
  // может быть прямым путём из проекта
  if (n.startsWith('images/')) return projRaw('game/' + n);
  return null;
}

function videoURL(path) {
  if (!path) return null;
  let p = String(path).replace(/^game\//, '').replace(/^\/+/, '');
  if (!p.includes('/')) p = 'video/' + p;
  return projRaw('game/' + p);
}

function renderScene() {
  if (!state.project) return;
  const ta = $('#editor');
  const f = activeFile();
  if (!f) { $('#stageEmpty').classList.remove('hidden'); return; }
  const line = currentSceneLine();
  const sc = parseScene(ta.value, line);
  sc.line = line;

  const sig = JSON.stringify({
    bg: sc.bg, sp: sc.sprites.map((s) => [s.tag, s.name, s.at]),
    d: sc.dialogue, m: sc.menu, c: sc.chapter, music: sc.music,
    v: sc.video, vl: sc.videoLoop,
  });
  $('#sceneLineInfo').textContent = `${f.path.split('/').pop()}:${line}`;
  const structural = sig !== state.sceneSig;
  if (structural) state.sceneSig = sig;

  if (structural) {
  // фон
  const bgEl = $('#stageBg');
  const url = resolveBgURL(sc.bg);
  bgEl.classList.remove('checker');
  if (!sc.bg && sc.video) {
    bgEl.style.background = '#000';
    $('#stageEmpty').classList.add('hidden');
  } else if (!sc.bg) {
    bgEl.style.background = '#05070a';
    $('#stageEmpty').classList.remove('hidden');
    $('#stageEmpty').textContent = 'нет scene';
  } else if (url === 'black') {
    bgEl.style.background = '#000';
    $('#stageEmpty').classList.add('hidden');
  } else if (url === 'white') {
    bgEl.style.background = '#eee';
    $('#stageEmpty').classList.add('hidden');
  } else if (url) {
    bgEl.style.background = `#05070a url("${url}") center/cover no-repeat`;
    $('#stageEmpty').classList.add('hidden');
  } else {
    bgEl.style.background = '';
    bgEl.classList.add('checker');
    $('#stageEmpty').classList.remove('hidden');
    $('#stageEmpty').textContent = 'фон не найден: ' + sc.bg;
  }

  // видео
  const vidEl = $('#stageVideo');
  const vURL = videoURL(sc.video);
  const vKey = vURL ? `${vURL}|${sc.videoLoop ? 'loop' : 'once'}` : '';
  if (!vURL) {
    if (state.stageVideoSrc) {
      state.stageVideoSrc = '';
      vidEl.innerHTML = '';
    }
    vidEl.classList.add('hidden');
  } else {
    if (vKey !== state.stageVideoSrc) {
      state.stageVideoSrc = vKey;
      vidEl.innerHTML = `<video src="${vURL}" ${sc.videoLoop ? 'loop' : ''}
        muted autoplay playsinline></video>`;
    }
    vidEl.classList.remove('hidden');
  }

  // спрайты
  const spEl = $('#stageSprites');
  spEl.innerHTML = sc.sprites.map((s) => {
    const x = (spriteAt(s.at) * 100).toFixed(1);
    return `<img class="stage-sprite" data-tag="${escAttr(s.tag)}"
      src="${spriteURL(s.name, 620)}" style="left:${x}%"
      alt="${escAttr(s.name)}" title="${escAttr(s.name)} @ ${escAttr(s.at)}"
      onerror="this.classList.add('missing')">`;
  }).join('');
  spEl.querySelectorAll('img').forEach((img) => {
    img.addEventListener('click', () => {
      insertSnippet(`hide ${img.dataset.tag} with dissolve`);
    });
  });

  // диалог
  const dlg = $('#stageDialogue');
  if (sc.dialogue) {
    dlg.classList.remove('hidden');
    const who = sc.dialogue.speaker
      ? (state.characters.find((c) => c.var === sc.dialogue.speaker)?.label
         || SPEAKER_LABELS[sc.dialogue.speaker] || sc.dialogue.speaker)
      : '';
    $('#stageSpeaker').textContent = who;
    $('#stageSpeaker').style.display = who ? 'block' : 'none';
    $('#stageText').textContent = cleanText(sc.dialogue.text);
  } else {
    dlg.classList.add('hidden');
  }

  $('#stageChapter').textContent = sc.chapter || '';
  $('#stageChapter').style.display = sc.chapter ? 'block' : 'none';

  // бейджи
  const badges = [];
  if (sc.bg) badges.push(`<span class="stage-badge">фон <b>${esc(sc.bg)}</b></span>`);
  if (sc.video) badges.push(`<span class="stage-badge">🎬 <b>${esc(sc.video)}</b></span>`);
  if (sc.music) badges.push(`<span class="stage-badge">♪ <b>${esc(sc.music)}</b></span>`);
  if (sc.ambience) badges.push(`<span class="stage-badge">амб. <b>${esc(sc.ambience)}</b></span>`);
  $('#stageBadges').innerHTML = badges.join('');

  // слои
  $('#stageLayers').innerHTML = sc.sprites.length ? sc.sprites.map((s) => `
    <div class="layer-row">
      <span class="ltag">${esc(s.tag)}</span>
      <span class="lname" title="${escAttr(s.name)}">${esc(s.name)}</span>
      <span class="lpos">${esc(s.at)}</span>
      <button data-tag="${escAttr(s.tag)}" title="Вставить hide">×</button>
    </div>`).join('') : '<span class="muted" style="font-size:10.5px">пусто</span>';
  $$('#stageLayers button').forEach((b) => b.addEventListener('click', () => {
    insertSnippet(`hide ${b.dataset.tag} with dissolve`);
  }));
  }

  renderStageMenu(sc, f, line);

  // текст сцены
  const [start, end] = labelRange(ta.value, line);
  const chunk = ta.value.split('\n').slice(start, end);
  const items = [];
  chunk.forEach((raw, i) => {
    const l = stripComment(raw);
    if (!l.trim()) return;
    if (/^\s*(scene|show|hide|play|stop|menu|label|jump|call|return|\$)/.test(l) ||
        /^\s*["']/.test(l) || /^\s*[A-Za-z_]\w*\s+["']/.test(l)) {
      const no = start + i + 1;
      items.push({ no, text: raw.replace(/\s+$/, ''), cmd: /^\s*(scene|show|hide|play|stop|menu|jump|call|return|\$)/.test(l) });
    }
  });
  $('#sceneText').innerHTML = items.slice(-80).map((x) =>
    `<div class="scene-line ${x.no === line ? 'active' : ''} ${x.cmd ? 'cmd' : 'dialogue'}" data-line="${x.no}">${esc(x.text)}</div>`
  ).join('') || '<span class="muted" style="font-size:10.5px">пусто</span>';
  $$('#sceneText .scene-line').forEach((el) => el.addEventListener('click', () => gotoLine(+el.dataset.line)));
}

function menuKey(f, menu) {
  return `${f.path}:${menu.line}`;
}

function storeMenuPick(key, menu, index) {
  state.menuPicks[key] = { index, text: menu.items[index].text };
}

function renderStageMenu(sc, f, line) {
  const menuEl = $('#stageMenu');
  const menu = sc.menu;
  if (!menu || !menu.items.length) {
    menuEl.classList.add('hidden');
    menuEl.classList.remove('choice-mode');
    menuEl.innerHTML = '';
    return;
  }

  const key = menuKey(f, menu);
  const stored = state.menuPicks[key];
  let picked = -1;
  if (stored && menu.items[stored.index] && menu.items[stored.index].text === stored.text) {
    picked = stored.index;
  }

  // Курсор внутри ветки варианта — считаем, что выбор уже сделан.
  const autoPick = menu.items.findIndex(
    (it) => it.bodyStart && line >= it.bodyStart && line <= it.bodyEnd,
  );
  if (autoPick >= 0) {
    picked = autoPick;
    storeMenuPick(key, menu, autoPick);
  }

  const inMenu = line >= menu.line && line <= menu.end && autoPick < 0;
  if (inMenu) {
    menuEl.classList.remove('hidden');
    menuEl.classList.remove('choice-mode');
    menuEl.innerHTML = menu.items.map((x, i) => `
      <button data-i="${i}" class="${i === picked ? 'picked' : ''}" title="стр. ${x.line}">
        <span>${esc(cleanText(x.text))}</span>
      </button>`).join('');
    menuEl.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const it = menu.items[+b.dataset.i];
      storeMenuPick(key, menu, +b.dataset.i);
      gotoLine(it.bodyStart || it.line);
    }));
    return;
  }

  if (picked >= 0) {
    const it = menu.items[picked];
    menuEl.classList.remove('hidden');
    menuEl.classList.add('choice-mode');
    menuEl.innerHTML = `
      <div class="stage-choice" title="Открыть меню — стр. ${menu.line}">
        <span class="sc-check">✓</span>
        <span class="sc-label">выбор</span>
        <span class="sc-text">${esc(cleanText(it.text))}</span>
        ${autoPick < 0 ? '<button class="sc-reset" title="Сбросить выбор">×</button>' : ''}
      </div>`;
    menuEl.querySelector('.stage-choice').addEventListener('click', (ev) => {
      if (ev.target.closest('.sc-reset')) return;
      gotoLine(menu.line);
    });
    const reset = menuEl.querySelector('.sc-reset');
    if (reset) reset.addEventListener('click', (ev) => {
      ev.stopPropagation();
      delete state.menuPicks[key];
      renderStageMenu(sc, f, line);
    });
  } else {
    menuEl.classList.add('hidden');
    menuEl.classList.remove('choice-mode');
    menuEl.innerHTML = '';
  }
}

/* ---------------------------------------------------------------- ассеты UI */

function setRightTab(tab) {
  state.rightTab = tab;
  localStorage.setItem('blide.tab', tab);
  $$('#rightTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.right-body').forEach((b) => b.classList.add('hidden'));
  const el = $('#tab-' + tab);
  if (el) el.classList.remove('hidden');
  if (tab === 'scene') scheduleScene();
  if (tab === 'assets') loadAssets().then(() => renderAssets()).catch(() => {});
  if (tab === 'snippets') renderSnippets();
  if (tab === 'history') loadHistory();
}

function setAssetKind(kind) {
  if (kind === 'own') kind = 'bg';
  state.assetKind = kind;
  state.assetTag = null;
  state.spriteOutfit = 'Все';
  state.spriteDist = 'Все';
  $$('#assetTabs button').forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
  renderAssets();
}

/* ---------------------------------------------------------------- ассеты: источники */

function walkTree(nodes, fn) {
  for (const n of nodes || []) {
    if (n.type === 'dir') walkTree(n.children, fn);
    else fn(n);
  }
}

function isAudioExt(rel) {
  return /\.(ogg|mp3|wav|opus|flac)$/i.test(rel);
}

function isImageExt(rel) {
  return /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(rel);
}

function getCustomProjectAssets(kind) {
  const items = [];
  walkTree(state.project?.tree, (n) => {
    if (n.type !== 'file') return;
    const path = n.path || '';
    if (!path.startsWith('game/')) return;
    const rel = path.slice(5).replace(/^\/+/, '');
    if (!rel) return;
    switch (kind) {
      case 'bg':
        if (isImageExt(rel) && /(^|[\\/])(bg|backgrounds?)[\\/]/i.test(rel))
          items.push({ source: 'custom', kind: 'bg', path, rel, name: n.name, key: rel });
        break;
      case 'cg':
        if (isImageExt(rel) && /(^|[\\/])cg[\\/]/i.test(rel))
          items.push({ source: 'custom', kind: 'cg', path, rel, name: n.name, key: rel });
        break;
      case 'sprites':
        if (isImageExt(rel) && /(^|[\\/])(sprites?|chars?|characters?)[\\/]/i.test(rel))
          items.push({ source: 'custom', kind: 'sprites', path, rel, name: n.name, key: rel });
        break;
      case 'video':
        if (isVideoPath(rel) || n.kind === 'video')
          items.push({ source: 'custom', kind: 'video', path, rel, name: n.name, key: rel });
        break;
      case 'images':
        if (isImageExt(rel) && !/(^|[\\/])(bg|backgrounds?|cg|sprites?|chars?|characters?)[\\/]/i.test(rel))
          items.push({ source: 'custom', kind: 'images', path, rel, name: n.name, key: rel });
        break;
      case 'music':
        if (isAudioExt(rel) && (/(^|[\\/])music[\\/]/i.test(rel)
            || !/(^|[\\/])(sfx|ambienc(?:e|es)|voice)[\\/]/i.test(rel)))
          items.push({ source: 'custom', kind: 'music', path, rel, name: n.name, key: rel });
        break;
      case 'sfx':
        if (isAudioExt(rel) && /(^|[\\/])sfx[\\/]/i.test(rel))
          items.push({ source: 'custom', kind: 'sfx', path, rel, name: n.name, key: rel });
        break;
      case 'ambience':
        if (isAudioExt(rel) && /(^|[\\/])ambienc(?:e|es)[\\/]/i.test(rel))
          items.push({ source: 'custom', kind: 'ambience', path, rel, name: n.name, key: rel });
        break;
    }
  });
  return items;
}

function getGameIndexedAssets(kind, a) {
  const items = [];
  if (!a || !a.game_ok) return items;
  switch (kind) {
    case 'bg':
      for (const b of a.backgrounds || [])
        items.push({ source: 'game', kind: 'bg', path: b.path, rel: b.path, key: b.key, name: b.key, desc: b.desc });
      break;
    case 'cg':
      for (const c of a.cg || [])
        items.push({ source: 'game', kind: 'cg', path: c.path, rel: c.path, key: c.key, name: c.key, desc: c.desc });
      break;
    case 'sprites':
      for (const s of a.sprite_entries || [])
        items.push({ source: 'game', kind: 'sprites', path: s.path, rel: s.path, key: s.name, name: s.name });
      break;
    case 'video':
      for (const v of a.videos || [])
        items.push({ source: 'game', kind: 'video', path: v.path, rel: v.path, key: v.key || v.path, name: v.name || v.key });
      break;
    case 'images':
      for (const g of Object.keys(a.images || {})) {
        if (g === 'bg' || g === 'cg') continue;
        for (const b of a.images[g] || [])
          items.push({ source: 'game', kind: 'images', path: b.path, rel: b.path, key: b.key, name: b.name || b.key, group: g });
      }
      break;
    case 'music':
      for (const m of a.music || [])
        items.push({ source: 'game', kind: 'music', path: m.path, rel: m.path, key: m.key, name: m.key, desc: m.desc });
      break;
    case 'sfx':
      for (const s of a.sfx || [])
        items.push({ source: 'game', kind: 'sfx', path: s.path, rel: s.path, key: s.name, name: s.name, desc: s.desc });
      break;
    case 'ambience':
      for (const s of a.ambience || [])
        items.push({ source: 'game', kind: 'ambience', path: s.path, rel: s.path, key: s.name, name: s.name, desc: s.desc });
      break;
  }
  return items;
}

function renderSourceBlock(kind, sourceId, title, count, renderInner) {
  const key = `${kind}:${sourceId}`;
  let collapsed = state.collapsedSources.has(key);
  const wrap = document.createElement('div');
  wrap.className = 'asset-source' + (sourceId === 'custom' ? ' is-custom' : '');
  const head = document.createElement('div');
  head.className = 'asset-source-head' + (collapsed ? ' collapsed' : '');
  head.innerHTML = `
    <span class="src-title">${esc(title)}</span>
    <span class="src-count">${count}</span>
    <span class="toggle">${collapsed ? '▸' : '▾'}</span>`;
  const body = document.createElement('div');
  body.className = 'asset-source-body stack ' + sourceId + (collapsed ? ' collapsed' : '');
  wrap.appendChild(head);
  wrap.appendChild(body);
  head.addEventListener('click', () => {
    collapsed = !collapsed;
    if (collapsed) state.collapsedSources.add(key);
    else state.collapsedSources.delete(key);
    head.classList.toggle('collapsed', collapsed);
    body.classList.toggle('collapsed', collapsed);
    head.querySelector('.toggle').textContent = collapsed ? '▸' : '▾';
  });
  renderInner(body);
  return wrap;
}

function renderSourceAssets(kind, source, items, q, container) {
  const filtered = items.filter((it) => {
    const text = ((it.key || '') + ' ' + (it.name || '') + ' ' + (it.rel || '') + ' ' + (it.desc || '') + ' ' + (it.group || '')).toLowerCase();
    return !q || text.includes(q);
  });
  if (!filtered.length) {
    if (kind === 'sprites' && source === 'game' && q) {
      // даём renderSpriteSource самому отфильтровать персонажей по label + имени
      renderSpriteSource(items, source, container, q);
      return;
    }
    container.innerHTML = '<div class="hint-box" style="font-size:10px;padding:8px;margin:0">Нет совпадений по запросу.</div>';
    return;
  }
  if (kind === 'bg') renderBgGrid(filtered, source, container);
  else if (kind === 'cg') renderCgGrid(filtered, source, container);
  else if (kind === 'sprites') renderSpriteSource(items, source, container, q);
  else if (kind === 'video') renderVideoSource(filtered, source, container);
  else if (kind === 'images') renderImagesSource(filtered, source, container);
  else if (kind === 'music') renderAudioSource(filtered, source, container, 'music');
  else if (kind === 'sfx') renderAudioSource(filtered, source, container, 'sfx');
  else if (kind === 'ambience') renderAudioSource(filtered, source, container, 'ambience');
}

/* ---------------------------------------------------------------- вставка в редактор */

function ensureCustomImageAlias(item) {
  const f = activeFile();
  if (!f) { toast('Сначала открой файл', 'err'); return null; }
  const rel = item.rel || String(item.path || '').replace(/^game\//, '');
  let alias = state.pathToAlias[rel] || state.pathToAlias[item.path];
  if (alias) return alias;
  const stem = rel.split('/').pop().replace(/\.[^.]+$/, '');
  let base = slugText(stem);
  if (/^[0-9]/.test(base)) base = 'img_' + base;
  alias = base;
  if (state.aliasMap[alias] && state.aliasMap[alias] !== rel) {
    alias = `${base}_${shortHash(rel)}`;
  }
  const ta = $('#editor');
  const idx = ta.value.indexOf('\ninit:');
  const decl = `    image ${alias} = "${rel}"`;
  let nextVal;
  let delta = 0;
  const oldStart = ta.selectionStart;
  const oldEnd = ta.selectionEnd;
  if (idx >= 0) {
    const after = ta.value.indexOf('\n', idx + 1);
    const insPos = after >= 0 ? after + 1 : ta.value.length;
    nextVal = ta.value.slice(0, insPos) + decl + '\n' + ta.value.slice(insPos);
    if (oldStart >= insPos) delta = decl.length + 1;
  } else if (/^\s*init\s*:/.test(ta.value)) {
    const after = ta.value.indexOf('\n');
    const insPos = after >= 0 ? after + 1 : ta.value.length;
    nextVal = ta.value.slice(0, insPos) + decl + '\n' + ta.value.slice(insPos);
    if (oldStart >= insPos) delta = decl.length + 1;
  } else {
    const prefix = `init:\n${decl}\n\n`;
    nextVal = prefix + ta.value;
    delta = prefix.length;
  }
  ta.value = nextVal;
  f.content = nextVal;
  f.dirty = true;
  ta.setSelectionRange(oldStart + delta, oldEnd + delta);
  state.aliasMap[alias] = rel;
  state.pathToAlias[rel] = alias;
  refreshEditor();
  renderTabs();
  toast('Добавлен image ' + alias);
  return alias;
}

function insertBgOrCg(item, kind, suffix = '') {
  if (item.source === 'custom') {
    const alias = ensureCustomImageAlias(item);
    if (!alias) return;
    insertSnippet(`scene ${alias}${suffix}`);
    return;
  }
  const prefix = kind === 'cg' ? 'cg ' : 'bg ';
  insertSnippet(`scene ${prefix}${item.key || item.name}${suffix}`);
}

function insertSpriteItem(item, suffix = '') {
  if (item.source === 'custom') {
    const alias = ensureCustomImageAlias(item);
    if (!alias) return;
    insertSnippet(`show ${alias}${suffix}`);
    return;
  }
  insertSnippet(`show ${item.name}${suffix}`);
}

function insertUiImageItem(item) {
  if (item.source === 'custom') {
    const alias = ensureCustomImageAlias(item);
    if (!alias) return;
    insertSnippet(`show ${alias}`);
    return;
  }
  insertSnippet(`show "${item.path}"`);
}

function insertAudioItem(item, kind) {
  if (item.source === 'custom') {
    const rel = item.rel || String(item.path || '').replace(/^game\//, '');
    if (kind === 'music') {
      state.lastMusic = item;
      insertSnippet(`play music "${rel}" fadein 2.0`);
    } else if (kind === 'sfx') {
      state.lastSfx = item;
      insertSnippet(`play sound "${rel}"`);
    } else {
      state.lastAmb = item;
      insertSnippet(`play ambience "${rel}" fadein 2.0`);
    }
    return;
  }
  const name = item.key || item.name;
  if (kind === 'music') {
    state.lastMusic = name;
    insertSnippet(`play music music_list["${name}"]`);
  } else if (kind === 'sfx') {
    state.lastSfx = name;
    insertSnippet(`play sound ${name}`);
  } else {
    state.lastAmb = name;
    insertSnippet(`play ambience ${name}`);
  }
}

/* ---------------------------------------------------------------- фоны и CG */

function bgLocationCategory(key) {
  const k = String(key || '').toLowerCase();
  if (k.startsWith('ext_')) return 'ext';
  if (k.startsWith('int_')) return 'int';
  return 'other';
}

function bgTimeCategory(key) {
  const k = String(key || '').toLowerCase();
  if (/(^|_)night(_|$)/.test(k)) return 'night';
  if (/(^|_)(sunset|evening)(_|$)/.test(k)) return 'sunset';
  if (/(^|_)day(_|$)/.test(k)) return 'day';
  return 'other';
}

function makeSubgroup(title, count, bodyEl) {
  const sg = document.createElement('div');
  sg.className = 'asset-subgroup';
  const head = document.createElement('div');
  head.className = 'asset-subgroup-head';
  head.innerHTML = `<span>${esc(title)}</span><span class="sg-count">${count}</span>`;
  sg.appendChild(head);
  sg.appendChild(bodyEl);
  let collapsed = false;
  head.addEventListener('click', () => {
    collapsed = !collapsed;
    bodyEl.style.display = collapsed ? 'none' : '';
  });
  return sg;
}

function createImageCard(item, source, opts) {
  const el = document.createElement('div');
  el.className = 'asset';
  const thumb = source === 'custom'
    ? `<img loading="lazy" src="${projThumb(item.path, 320)}" alt="">`
    : (item.path ? `<img loading="lazy" src="${baseThumb(item.path, 320)}" alt="">` : '<span class="noimg">нет файла</span>');
  const title = item.key || item.name;
  const sub = item.rel || item.desc || item.path || '';
  el.innerHTML = `
    <div class="thumb">${thumb}</div>
    <div class="cap-row">
      <div class="cap" title="${escAttr(title)}">${esc(title)}<small>${esc(sub)}</small></div>
      <button data-act="insert" class="asset-insert-btn" title="${escAttr(opts.insertTitle || 'Вставить в код')}">${esc(opts.insertLabel || 'вст.')}</button>
    </div>
    <div class="act">
      ${item.path ? '<button data-act="preview" title="Просмотр">👁</button>' : ''}
      <button data-act="copy" title="Скопировать">${esc(opts.copyLabel || 'имя')}</button>
      ${source === 'game' && item.path ? '<button data-act="take" title="Скопировать в проект">+ проект</button>' : ''}
    </div>`;
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    const act = btn?.dataset.act;
    if (act === 'insert') { e.stopPropagation(); opts.onInsert(item); }
    else if (act === 'copy') { e.stopPropagation(); opts.onCopy(item); }
    else if (act === 'take') { e.stopPropagation(); opts.onTake?.(item); }
    else if (act === 'preview') { e.stopPropagation(); openImagePreview(item, opts.previewGroup || '', source); }
    else { opts.onSelect?.(item, el); }
  });
  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('[data-act]')) return;
    opts.onInsert(item);
  });
  return el;
}

function renderBgGrid(items, source, container) {
  if (source === 'game') {
    const filterWrap = document.createElement('div');
    filterWrap.className = 'asset-filter-wrap';
    const locRow = document.createElement('div');
    locRow.className = 'asset-filter-chips';
    [
      ['all', 'Все'],
      ['ext', 'Улица (ext)'],
      ['int', 'Помещения (int)'],
      ['other', 'Прочее'],
    ].forEach(([id, label]) => {
      const ch = document.createElement('button');
      ch.className = 'asset-chip' + (state.bgLocFilter === id ? ' active' : '');
      ch.textContent = label;
      ch.addEventListener('click', () => {
        state.bgLocFilter = id;
        renderAssets();
      });
      locRow.appendChild(ch);
    });
    const timeRow = document.createElement('div');
    timeRow.className = 'asset-filter-chips';
    [
      ['all', 'Любое время'],
      ['day', 'День'],
      ['sunset', 'Закат / вечер'],
      ['night', 'Ночь'],
    ].forEach(([id, label]) => {
      const ch = document.createElement('button');
      ch.className = 'asset-chip' + (state.bgTimeFilter === id ? ' active' : '');
      ch.textContent = label;
      ch.addEventListener('click', () => {
        state.bgTimeFilter = id;
        renderAssets();
      });
      timeRow.appendChild(ch);
    });
    filterWrap.appendChild(locRow);
    filterWrap.appendChild(timeRow);
    container.appendChild(filterWrap);

    const shown = items.filter((b) => {
      const locOk = state.bgLocFilter === 'all' || bgLocationCategory(b.key) === state.bgLocFilter;
      const timeOk = state.bgTimeFilter === 'all' || bgTimeCategory(b.key) === state.bgTimeFilter;
      return locOk && timeOk;
    });
    if (!shown.length) {
      const empty = document.createElement('div');
      empty.className = 'hint-box';
      empty.style.margin = '0';
      empty.textContent = 'Нет фонов под выбранными фильтрами.';
      container.appendChild(empty);
      return;
    }

    const groups = [
      ['ext', 'Улица (ext_*)', []],
      ['int', 'Помещения (int_*)', []],
      ['other', 'Прочее', []],
    ];
    const map = new Map(groups.map(([k, t, arr]) => [k, { title: t, arr }]));
    for (const b of shown) map.get(bgLocationCategory(b.key)).arr.push(b);

    for (const [, g] of map) {
      if (!g.arr.length) continue;
      const grid = document.createElement('div');
      grid.className = 'asset-cards-grid';
      for (const b of g.arr) {
        grid.appendChild(createImageCard(b, source, {
          insertLabel: 'scene',
          insertTitle: 'Вставить scene bg',
          copyLabel: 'имя',
          previewGroup: 'bg',
          onInsert: (it) => insertBgOrCg(it, 'bg'),
          onCopy: (it) => copyText('bg ' + (it.key || it.name)),
          onTake: (it) => importBaseAsset('bg', it.path, it.key),
          onSelect: (it, el) => {
            container.querySelectorAll('.asset.selected').forEach((x) => x.classList.remove('selected'));
            el.classList.add('selected');
            state.lastBg = it;
            openImagePreview(it, 'bg', source);
          },
        }));
      }
      container.appendChild(makeSubgroup(g.title, g.arr.length, grid));
    }
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'asset-cards-grid';
  for (const b of items) {
    grid.appendChild(createImageCard(b, source, {
      insertLabel: 'scene',
      insertTitle: 'Вставить scene',
      copyLabel: 'путь',
      previewGroup: 'bg',
      onInsert: (it) => insertBgOrCg(it, 'bg'),
      onCopy: (it) => copyText(it.rel || it.path),
      onSelect: (it, el) => {
        container.querySelectorAll('.asset.selected').forEach((x) => x.classList.remove('selected'));
        el.classList.add('selected');
        state.lastBg = it;
        openImagePreview(it, 'bg', source);
      },
    }));
  }
  container.appendChild(grid);
}

function cgGroupLabel(key) {
  const k = String(key || '').toLowerCase();
  const dm = k.match(/^d(\d+)_/);
  if (dm) return [`day_${dm[1]}`, `День ${dm[1]} (d${dm[1]}_*)`];
  if (k.startsWith('day4_')) return ['day_4', 'День 4 (d4_*)'];
  if (k.startsWith('epilogue_') || k.startsWith('final_')) return ['final', 'Финал и эпилог'];
  return ['other', 'Прочие CG'];
}

function renderCgGrid(items, source, container) {
  if (source === 'game') {
    const groups = new Map();
    for (const c of items) {
      const [gk, title] = cgGroupLabel(c.key);
      if (!groups.has(gk)) groups.set(gk, { title, arr: [] });
      groups.get(gk).arr.push(c);
    }
    const sorted = [...groups.entries()].sort(([a], [b]) => {
      const ord = (x) => (x.startsWith('day_') ? +x.slice(4) : x === 'final' ? 90 : 99);
      return ord(a) - ord(b);
    });
    for (const [, g] of sorted) {
      const grid = document.createElement('div');
      grid.className = 'asset-cards-grid';
      for (const c of g.arr) {
        grid.appendChild(createImageCard(c, source, {
          insertLabel: 'scene',
          insertTitle: 'Вставить scene cg',
          copyLabel: 'имя',
          previewGroup: 'cg',
          onInsert: (it) => insertBgOrCg(it, 'cg'),
          onCopy: (it) => copyText('cg ' + (it.key || it.name)),
          onTake: (it) => importBaseAsset('cg', it.path, it.key),
          onSelect: (it, el) => {
            container.querySelectorAll('.asset.selected').forEach((x) => x.classList.remove('selected'));
            el.classList.add('selected');
            state.lastBg = it;
            openImagePreview(it, 'cg', source);
          },
        }));
      }
      container.appendChild(makeSubgroup(g.title, g.arr.length, grid));
    }
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'asset-cards-grid';
  for (const c of items) {
    grid.appendChild(createImageCard(c, source, {
      insertLabel: 'scene',
      insertTitle: 'Вставить scene',
      copyLabel: 'путь',
      previewGroup: 'cg',
      onInsert: (it) => insertBgOrCg(it, 'cg'),
      onCopy: (it) => copyText(it.rel || it.path),
      onSelect: (it, el) => {
        container.querySelectorAll('.asset.selected').forEach((x) => x.classList.remove('selected'));
        el.classList.add('selected');
        state.lastBg = it;
        openImagePreview(it, 'cg', source);
      },
    }));
  }
  container.appendChild(grid);
}

/* ---------------------------------------------------------------- спрайты */

function parseSpriteName(name) {
  const toks = String(name || '').trim().split(/\s+/);
  const tag = toks[0] || '';
  const last = toks[toks.length - 1];
  const dist = (last === 'close' || last === 'far') ? last : 'normal';
  const rest = (last === 'close' || last === 'far') ? toks.slice(1, -1) : toks.slice(1);
  const emotion = rest[0] || 'normal';
  const outfit = rest.length > 1 ? rest.slice(1).join(' ') : 'обычный';
  return { name, tag, emotion, outfit, dist };
}

function renderSpriteSource(items, source, container, q) {
  if (source === 'custom') {
    const filtered = items.filter((it) => {
      const text = ((it.key || '') + ' ' + (it.name || '') + ' ' + (it.rel || '')).toLowerCase();
      return !q || text.includes(q);
    });
    if (!filtered.length) {
      container.innerHTML = '<div class="hint-box" style="font-size:10px;padding:8px;margin:0">Нет совпадений по запросу.</div>';
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'asset-cards-grid';
    for (const it of filtered) {
      const el = document.createElement('div');
      el.className = 'asset';
      el.innerHTML = `
        <div class="thumb sprite"><img loading="lazy" src="${projThumb(it.path, 200)}" alt=""></div>
        <div class="cap-row">
          <div class="cap" title="${escAttr(it.name)}">${esc(it.name)}<small>${esc(it.rel || it.path || '')}</small></div>
          <button data-act="insert" class="asset-insert-btn" title="Вставить show">show</button>
        </div>
        <div class="act">
          <button data-act="preview" title="Просмотр">👁</button>
          <button data-act="copy" title="Скопировать путь">путь</button>
        </div>`;
      el.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'insert') { e.stopPropagation(); insertSpriteItem(it); }
        else if (act === 'copy') { e.stopPropagation(); copyText(it.rel || it.path); }
        else if (act === 'preview') { e.stopPropagation(); openImagePreview(it, 'chars', 'custom'); }
        else { state.lastSprite = it; toast(`Спрайт (проект): ${it.name}`); }
      });
      el.addEventListener('dblclick', (e) => {
        if (e.target.closest('[data-act]')) return;
        insertSpriteItem(it);
      });
      grid.appendChild(el);
    }
    container.appendChild(grid);
    return;
  }

  $$('.sprite-hover').forEach((x) => x.remove());
  const catalog = state.assets?.sprites || [];
  let tags = catalog;
  if (q) {
    tags = catalog.filter((t) => {
      if ((t.tag + ' ' + t.label).toLowerCase().includes(q)) return true;
      return items.some((it) => it.name.split(/\s+/)[0] === t.tag && it.name.toLowerCase().includes(q));
    });
  }
  if (!tags.length) {
    container.innerHTML = '<div class="hint-box" style="font-size:10px;padding:8px;margin:0">Персонажи не найдены.</div>';
    return;
  }

  const tagGrid = document.createElement('div');
  tagGrid.className = 'sprite-tags';
  for (const t of tags) {
    const el = document.createElement('div');
    el.className = 'sprite-tag' + (state.assetTag === t.tag ? ' active' : '');
    el.innerHTML = `<img loading="lazy" src="${t.sample ? spriteURL(t.sample, 200) : ''}" alt="">
      <div class="nm">${esc(t.label)} <span style="color:var(--faint)">${esc(t.tag)}</span></div>`;
    el.addEventListener('click', () => {
      state.assetTag = t.tag;
      state.spriteOutfit = 'Все';
      state.spriteDist = 'Все';
      state.lastSprite = t.sample;
      renderAssets();
    });
    tagGrid.appendChild(el);
  }
  container.appendChild(tagGrid);

  const selectedTag = tags.find((t) => t.tag === state.assetTag) || (tags.length === 1 && q ? tags[0] : null);
  if (!selectedTag) {
    const hint = document.createElement('div');
    hint.className = 'hint-box';
    hint.style.margin = '0';
    hint.textContent = 'Выбери персонажа выше — откроются фильтры по одежде, дистанции и эмоциям.';
    container.appendChild(hint);
    return;
  }

  const charSprites = items
    .filter((it) => it.name.split(/\s+/)[0] === selectedTag.tag)
    .map((it) => parseSpriteName(it.name));

  const tagLabelMatch = q && (selectedTag.tag + ' ' + selectedTag.label).toLowerCase().includes(q);
  const queryFiltered = (q && !tagLabelMatch)
    ? charSprites.filter((s) => s.name.toLowerCase().includes(q))
    : charSprites;

  const outfits = [...new Set(queryFiltered.map((s) => s.outfit))].sort();
  if (state.spriteOutfit !== 'Все' && !outfits.includes(state.spriteOutfit)) {
    state.spriteOutfit = 'Все';
  }

  const selBar = document.createElement('div');
  selBar.className = 'sprite-selected-bar';
  const curSprite = typeof state.lastSprite === 'string' && state.lastSprite.startsWith(selectedTag.tag + ' ')
    ? state.lastSprite
    : (selectedTag.sample || queryFiltered[0]?.name || '');
  selBar.innerHTML = `
    <span class="sel-name" id="spriteTakeName">${esc(curSprite || selectedTag.label)}</span>
    <button class="mini" id="spriteTake">в проект</button>`;
  selBar.querySelector('#spriteTake').addEventListener('click', () => {
    const target = typeof state.lastSprite === 'string' ? state.lastSprite : curSprite;
    importBaseSprite(target);
  });
  container.appendChild(selBar);

  const filterWrap = document.createElement('div');
  filterWrap.className = 'asset-filter-wrap';
  if (outfits.length > 1) {
    const outfitRow = document.createElement('div');
    outfitRow.className = 'asset-filter-chips';
    ['Все', ...outfits].forEach((o) => {
      const chip = document.createElement('button');
      chip.className = 'asset-chip' + (state.spriteOutfit === o ? ' active' : '');
      chip.textContent = o;
      chip.addEventListener('click', () => {
        state.spriteOutfit = o;
        renderAssets();
      });
      outfitRow.appendChild(chip);
    });
    filterWrap.appendChild(outfitRow);
  }

  const distWrap = document.createElement('div');
  distWrap.className = 'asset-distance-wrap';
  ['Все', 'normal', 'close', 'far'].forEach((d) => {
    const btn = document.createElement('button');
    btn.className = 'dist-btn' + (state.spriteDist === d ? ' active' : '');
    btn.textContent = d;
    btn.addEventListener('click', () => {
      state.spriteDist = d;
      renderAssets();
    });
    distWrap.appendChild(btn);
  });
  filterWrap.appendChild(distWrap);
  container.appendChild(filterWrap);

  const shown = queryFiltered.filter((s) => {
    const outfitOk = state.spriteOutfit === 'Все' || s.outfit === state.spriteOutfit;
    const distOk = state.spriteDist === 'Все' || s.dist === state.spriteDist;
    return outfitOk && distOk;
  });

  if (!shown.length) {
    const empty = document.createElement('div');
    empty.className = 'hint-box';
    empty.style.margin = '0';
    empty.textContent = 'Нет эмоций под выбранным фильтром.';
    container.appendChild(empty);
    return;
  }

  const hover = document.createElement('div');
  hover.className = 'sprite-hover hidden';
  document.body.appendChild(hover);

  const emoGrid = document.createElement('div');
  emoGrid.className = 'sprite-emotions-grid';
  for (const s of shown) {
    const card = document.createElement('div');
    card.className = 'sprite-emo-card' + (state.lastSprite === s.name ? ' active' : '');
    const metaParts = [];
    if (state.spriteOutfit === 'Все' && s.outfit !== 'обычный') metaParts.push(s.outfit);
    if (state.spriteDist === 'Все' && s.dist !== 'normal') metaParts.push(s.dist);
    const meta = metaParts.join(' · ') || (s.dist === 'normal' ? s.outfit : `${s.outfit} · ${s.dist}`);
    card.innerHTML = `
      <div class="sprite-emo-info">
        <span class="sprite-emo-name" title="${escAttr(s.name)}">${esc(s.emotion)}</span>
        <span class="sprite-emo-meta">${esc(meta)}</span>
      </div>
      <button class="asset-insert-btn" data-act="insert" title="Вставить show">show</button>`;

    card.addEventListener('mouseenter', () => {
      const r = card.getBoundingClientRect();
      hover.innerHTML = `<img src="${spriteURL(s.name, 360)}" alt=""><div class="nm">${esc(s.name)}</div>`;
      hover.classList.remove('hidden');
      const top = Math.min(window.innerHeight - 280, Math.max(10, r.top - 90));
      const left = r.left > 270 ? r.left - 230 : Math.min(window.innerWidth - 230, r.right + 10);
      hover.style.top = top + 'px';
      hover.style.left = Math.max(8, left) + 'px';
    });
    card.addEventListener('mouseleave', () => hover.classList.add('hidden'));
    card.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'insert') {
        e.stopPropagation();
        state.lastSprite = s.name;
        insertSpriteItem({ source: 'game', name: s.name });
        return;
      }
      emoGrid.querySelectorAll('.sprite-emo-card.active').forEach((x) => x.classList.remove('active'));
      card.classList.add('active');
      state.lastSprite = s.name;
      const nameEl = $('#spriteTakeName');
      if (nameEl) nameEl.textContent = s.name;
      toast(`Спрайт: ${s.name}`);
    });
    card.addEventListener('dblclick', (e) => {
      if (e.target.closest('[data-act]')) return;
      state.lastSprite = s.name;
      insertSpriteItem({ source: 'game', name: s.name });
    });
    emoGrid.appendChild(card);
  }
  container.appendChild(emoGrid);
}

/* ---------------------------------------------------------------- видео */

function renderVideoSource(items, source, container) {
  const grid = document.createElement('div');
  grid.className = 'asset-cards-grid';
  for (const v of items) {
    const rel = v.rel || v.path;
    const el = document.createElement('div');
    el.className = 'asset';
    const thumb = source === 'custom'
      ? `<img loading="lazy" src="${videoThumbURL('project', v.path, state.project?.name || '')}" alt="" onerror="this.classList.add('missing')">`
      : `<img loading="lazy" src="${videoThumbURL('base', v.path, '')}" alt="" onerror="this.classList.add('missing')">`;
    el.innerHTML = `
      <div class="thumb video-thumb">${thumb}<span class="video-mark">▶</span></div>
      <div class="cap-row">
        <div class="cap" title="${escAttr(v.name)}">${esc(v.name)}<small>${esc(rel)}</small></div>
        <button data-act="insert" class="asset-insert-btn" title="Вставить renpy.movie_cutscene">вст.</button>
      </div>
      <div class="act">
        <button data-act="movie" title="Зацикленное видео через Movie">Movie</button>
        ${source === 'game' ? '<button data-act="take" title="Скопировать в проект">+ проект</button>' : ''}
      </div>`;
    el.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'insert') { e.stopPropagation(); insertVideoCutscene(rel); }
      else if (act === 'movie') { e.stopPropagation(); insertVideoMovie(rel); }
      else if (act === 'take') { e.stopPropagation(); importBaseAsset('video', v.path, v.name); }
      else { openVideoPreview(source === 'custom' ? projRaw(v.path) : baseRaw(v.path), v.name, rel); }
    });
    grid.appendChild(el);
  }
  container.appendChild(grid);
}

/* ---------------------------------------------------------------- UI и прочее (images) */

function renderImagesSource(items, source, container) {
  if (source === 'game') {
    const byGroup = new Map();
    for (const b of items) {
      const g = b.group || 'misc';
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(b);
    }
    const order = Object.keys(GROUP_LABELS);
    const groups = [...byGroup.keys()].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    for (const g of groups) {
      const arr = byGroup.get(g);
      const grid = document.createElement('div');
      grid.className = 'asset-cards-grid';
      for (const b of arr) {
        grid.appendChild(createImageCard(b, source, {
          insertLabel: 'show',
          insertTitle: 'Вставить show',
          copyLabel: 'путь',
          previewGroup: g,
          onInsert: (it) => insertUiImageItem(it),
          onCopy: (it) => copyText(it.path || ('images/' + g + '/' + it.key)),
          onTake: (it) => importBaseAsset(g, it.path, it.key),
          onSelect: (it) => openImagePreview(it, g, 'game'),
        }));
      }
      container.appendChild(makeSubgroup(GROUP_LABELS[g] || g, arr.length, grid));
    }
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'asset-cards-grid';
  for (const b of items) {
    grid.appendChild(createImageCard(b, source, {
      insertLabel: 'show',
      insertTitle: 'Вставить show',
      copyLabel: 'путь',
      previewGroup: 'images',
      onInsert: (it) => insertUiImageItem(it),
      onCopy: (it) => copyText(it.rel || it.path),
      onSelect: (it) => openImagePreview(it, 'images', 'custom'),
    }));
  }
  container.appendChild(grid);
}

/* ---------------------------------------------------------------- аудио (музыка/звуки/амбиенс) */

function sfxCategory(name) {
  const n = String(name || '').toLowerCase().replace(/^sfx_/, '');
  if (/^(door|dooor|open_door|open_dooor|close_door|open_metal|open_window|open_hatch|open_cabinet|open_cupboard|open_table|open_drapes|close_cabinet|lock_|unlock_|key|campus_door|medpunkt_door|metal_door|slam_door|knock|cellar|hatch|drawer)/.test(n)) {
    return ['doors', 'Двери, окна и замки'];
  }
  if (/^(bus|ikarus|intro_bus|cooling_|energy_door_bus|street_traffic|rowboat|boat)/.test(n)) {
    return ['transport', 'Транспорт и дорога'];
  }
  if (/^(alisa|slavya|uliana|lena|shurik|simon|miku|angry_ulyana|catgirl|ghost|face_slap|pat_shoulder|punch|steps|far_steps|fall_|bodyfall|body_bump|jump_|run_forest|snore|stomach|inhale|eat_apple|throw_compote)/.test(n)) {
    return ['chars', 'Персонажи и движения'];
  }
  if (/^(wind|gusty_wind|thunder|water|swim|forest|owl|bush|tree|hell_crickets|scoop_water|close_water|open_water|shoulder_dive|underwater)/.test(n)) {
    return ['nature', 'Природа, вода и погода'];
  }
  if (/^(torch|candle|ignite|light_candle|match_candle|blow_out|flashlight|monitor|computer|phone|home_phone|cellular|radio|keyboard|hell_alarm|signal_pistol)/.test(n)) {
    return ['tech', 'Свет, огонь и техника'];
  }
  if (/^(break|broken|bones|muffled_explosion|nightmare|scary|suspence|head_explode|head_heartbeat|mystery|bed_squeak|carousel|chair_fall|dropped_chair|table_hit|drop_|armature|clench|salt_impact|wood_)/.test(n)) {
    return ['impact', 'Удары, поломки и хоррор'];
  }
  if (/^(card|choose_card|deal_card|put_card|take_card|dinner|click|konami|achievement|soccer|tennis|concert_applause|[a-h]#?\d?$)/.test(n)) {
    return ['camp', 'Лагерь, игры и ноты'];
  }
  return ['other', 'Прочие звуки'];
}

function ambCategory(name) {
  const n = String(name || '').toLowerCase().replace(/^ambience_/, '');
  if (/^(camp_|clubs_|dining_|library_|medstation_|music_club|old_camp)/.test(n)) {
    return ['camp', 'Лагерь и постройки'];
  }
  if (/^(int_|medium_crowd_indoors|catacombs)/.test(n)) {
    return ['indoors', 'Помещения'];
  }
  if (/^(forest|lake_|beach|boat_station|water_stream|grasshoper|oyez_crickets|cold_wind|day_countryside)/.test(n)) {
    return ['nature', 'Лес, озеро и природа'];
  }
  if (/^(ext_|medium_crowd_outdoors|soccer)/.test(n)) {
    return ['outdoors', 'Дорога и улица'];
  }
  return ['other', 'Прочий амбиенс'];
}

function buildAudioRows(items, source, kind) {
  const list = document.createElement('div');
  list.className = 'asset-audio-list';
  for (const it of items) {
    const name = it.key || it.name;
    const label = source === 'game' && kind === 'music' ? `music_list["${name}"]` : name;
    const sub = source === 'custom' ? (it.rel || it.path || '') : (it.desc || '');
    const row = document.createElement('div');
    row.className = 'asset-audio-row';
    row.innerHTML = `
      <button class="asset-audio-play" title="Прослушать">▶</button>
      <div class="asset-audio-name" title="${escAttr(label)}">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>
      ${source === 'game' && it.path ? '<button class="asset-audio-take" data-act="take" title="Скопировать в проект">+ проект</button>' : ''}
      <button class="asset-insert-btn" data-act="insert" title="Вставить в код">вст.</button>`;
    const playBtn = row.querySelector('.asset-audio-play');
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      playAudio(kind, it, playBtn);
    });
    row.querySelector('[data-act=insert]').addEventListener('click', (e) => {
      e.stopPropagation();
      insertAudioItem(it, kind);
    });
    row.querySelector('[data-act=take]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      importBaseAsset(kind, it.path, name);
    });
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      playAudio(kind, it, playBtn);
    });
    row.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      insertAudioItem(it, kind);
    });
    list.appendChild(row);
  }
  return list;
}

function renderAudioSource(items, source, container, kind) {
  if (source === 'game' && (kind === 'sfx' || kind === 'ambience')) {
    const groups = new Map();
    const catFn = kind === 'sfx' ? sfxCategory : ambCategory;
    for (const it of items) {
      const [gk, title] = catFn(it.key || it.name);
      if (!groups.has(gk)) groups.set(gk, { title, arr: [] });
      groups.get(gk).arr.push(it);
    }
    for (const [, g] of groups) {
      container.appendChild(makeSubgroup(g.title, g.arr.length, buildAudioRows(g.arr, source, kind)));
    }
    return;
  }
  container.appendChild(buildAudioRows(items, source, kind));
}

const renderAssets = () => {
  const a = state.assets;
  const root = $('#assetGrid');
  if (!a) {
    root.className = 'asset-grid';
    root.innerHTML = '<div class="hint-box">Ассеты индексируются…</div>';
    return;
  }
  if (root.classList.contains('list')) {
    root.className = 'asset-grid';
  }
  $$('.sprite-hover').forEach((x) => x.remove());
  const q = state.assetQuery.toLowerCase();
  root.innerHTML = '';
  const kind = state.assetKind;

  const customItems = getCustomProjectAssets(kind);
  const gameItems = getGameIndexedAssets(kind, a);

  const totalCustom = customItems.length;
  const totalGame = gameItems.length;
  $('#assetCount').textContent = totalCustom
    ? `проект: ${totalCustom} · игра: ${totalGame}`
    : `${totalGame}`;

  if (totalCustom) {
    root.appendChild(renderSourceBlock(kind, 'custom', 'Кастомные (проект)', totalCustom,
      (body) => renderSourceAssets(kind, 'custom', customItems, q, body)));
  }

  if (!a.game_ok && kind !== 'video') {
    const hint = document.createElement('div');
    hint.className = 'hint-box';
    hint.style.margin = '0';
    hint.innerHTML = 'Игра не найдена. Открой <b>Настройки</b> и укажи папку игры (там лежит game/archive.rpa), чтобы видеть оригинальные ассеты.';
    root.appendChild(hint);
    return;
  }

  if (totalGame) {
    root.appendChild(renderSourceBlock(kind, 'game', 'Оригинал (игра)', totalGame,
      (body) => renderSourceAssets(kind, 'game', gameItems, q, body)));
  }

  if (!totalCustom && !totalGame) {
    root.innerHTML = '<div class="hint-box">Ассетов не найдено. Нажми «импорт», чтобы добавить свои файлы в проект.</div>';
  }
};

function openImagePreview(item, group, source = 'game') {
  const url = source === 'custom' ? projRaw(item.path) : baseRaw(item.path);
  const subtitle = source === 'custom' ? (item.rel || item.path) : `images/${group}/${item.key || item.name}`;
  openModal(item.name || item.key, `
    <div style="text-align:center;background:#080a0e;border:1px solid var(--line);border-radius:8px;padding:10px">
      <img src="${url}" style="max-width:100%;max-height:60vh">
    </div>
    <div class="hint-box">${esc(subtitle)}</div>`,
    [{ label: 'Закрыть', close: true }], 'wide');
}

function videoThumbURL(src, path, project) {
  return `/api/video-thumb?src=${src}&project=${enc(project || '')}` +
    `&path=${enc(path)}&w=320`;
}

function openVideoPreview(srcURL, title, rel) {
  openModal(title, `
    <div style="text-align:center;background:#080a0e;border:1px solid var(--line);border-radius:8px;padding:10px">
      <video src="${srcURL}" controls autoplay playsinline
             style="max-width:100%;max-height:60vh;border-radius:4px"></video>
    </div>
    <div class="hint-box">${esc(rel)}</div>`,
    [{ label: 'Закрыть', close: true }], 'wide');
}

function insertVideoCutscene(rel) {
  insertSnippet(`$ renpy.movie_cutscene("${rel}")`);
}

const RU_TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c',
  ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu',
  я: 'ya', і: 'i', ї: 'i', є: 'e', ґ: 'g',
};

function slugText(s) {
  let out = '';
  for (const ch of String(s).toLowerCase()) {
    if (/[a-z0-9]/.test(ch)) out += ch;
    else if (ch === '_' || ch === '-' || ch === ' ') out += '_';
    else if (RU_TRANSLIT[ch] !== undefined) out += RU_TRANSLIT[ch];
    else out += '_';
  }
  return out.replace(/_+/g, '_').replace(/^_+|_+$/g, '') || 'clip';
}

function shortHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 4);
}

function ensureTopImage(name, definition) {
  const ta = $('#editor');
  const f = activeFile();
  if (!f) { toast('Сначала открой файл', 'err'); return false; }
  const re = new RegExp('^\\s*image\\s+' + name + '\\s*=', 'm');
  if (re.test(ta.value)) return true;
  const prefix = definition + '\n\n';
  const start = ta.selectionStart + prefix.length;
  const end = ta.selectionEnd + prefix.length;
  ta.value = prefix + ta.value;
  f.content = ta.value;
  f.dirty = true;
  ta.setSelectionRange(start, end);
  ta.focus();
  refreshEditor();
  renderTabs();
  updateStatus();
  return true;
}

function insertVideoMovie(rel) {
  const f = activeFile();
  if (!f) { toast('Сначала открой файл', 'err'); return; }
  const stem = slugText(rel.split('/').pop().replace(/\.[^.]+$/, ''));
  const tag = 'gv_video_' + stem + '_' + shortHash(rel + '|' + f.path);
  if (!ensureTopImage(tag,
    `image ${tag} = Movie(play="${rel}", loop=True, channel="gv_movie")`)) return;
  insertSnippet(`show ${tag} with dissolve`);
}

async function importBaseAsset(group, path, label) {
  if (!state.project) { toast('Сначала выбери проект', 'err'); return; }
  if (!path) { toast('У этого ассета нет файла в архиве', 'err'); return; }
  try {
    const res = await postJSON('/api/import/base', {
      project: state.project.name, group, path,
    });
    toast('Скопировано в проект: ' + res.path, 'ok');
    await refreshTree();
  } catch (e) { toast('Импорт: ' + e.message, 'err'); }
}

async function importBaseSprite(name) {
  if (!state.project) { toast('Сначала выбери проект', 'err'); return; }
  if (!name) { toast('Сначала выбери спрайт в списке', 'err'); return; }
  try {
    const res = await postJSON('/api/import/sprite', {
      project: state.project.name, name,
    });
    toast('Спрайт скопирован: ' + res.path, 'ok');
    await refreshTree();
  } catch (e) { toast('Импорт спрайта: ' + e.message, 'err'); }
}

function audioURL(kind, item) {
  if (typeof item === 'object' && item) {
    if (item.source === 'custom') return item.path ? projRaw(item.path) : null;
    if (item.path) return baseRaw(item.path);
  }
  const name = typeof item === 'string' ? item : (item?.key || item?.name);
  const a = state.assets;
  if (!a || !name) return null;
  const list = kind === 'music' ? a.music : kind === 'sfx' ? a.sfx : a.ambience;
  const ent = list.find((x) => (x.key || x.name) === name);
  if (!ent || !ent.path) return null;
  return baseRaw(ent.path);
}

function playAudio(kind, item, btn) {
  const url = audioURL(kind, item);
  if (!url) { toast('Файл не найден', 'err'); return; }
  const id = typeof item === 'string' ? item : `${item.source || 'game'}:${item.rel || item.key || item.name}`;
  const key = `${kind}:${id}`;
  if (state.audio) { state.audio.pause(); }
  if (state.audioKey === key && btn.classList.contains('playing')) {
    state.audio = null; state.audioKey = '';
    $$('.asset-audio-play.playing').forEach((b) => { b.classList.remove('playing'); b.textContent = '▶'; });
    return;
  }
  const audio = new Audio(url);
  state.audio = audio;
  state.audioKey = key;
  $$('.asset-audio-play.playing').forEach((b) => { b.classList.remove('playing'); b.textContent = '▶'; });
  btn.classList.add('playing');
  btn.textContent = '❚❚';
  audio.volume = 0.75;
  audio.play().catch(() => {
    btn.classList.remove('playing');
    btn.textContent = '▶';
    toast('Браузер не дал воспроизвести', 'err');
  });
  audio.addEventListener('ended', () => {
    btn.classList.remove('playing');
    btn.textContent = '▶';
    state.audio = null;
  });
}

function openImportModal(defaultKind) {
  if (!state.project) { toast('Сначала выбери проект', 'err'); return; }
  const kind = defaultKind || ASSET_IMPORT_KIND[state.assetKind] || 'image';
  const options = IMPORT_TYPES.map(([v, label]) =>
    `<option value="${v}" ${v === kind ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const html = `
    <div class="field"><label>Куда импортировать</label>
      <select id="impKind">${options}</select>
      <small>Тип задаёт папку в проекте и допустимые расширения.</small></div>
    <div class="field"><label>Файлы</label>
      <input type="file" id="impFiles" multiple>
      <small>Можно выбрать несколько файлов сразу.</small></div>
    <div id="impResult" class="hint-box">Файлы ещё не выбраны. Импорт не перезапишет существующие — добавит суффикс.</div>`;
  const modal = openModal('Импорт ассетов', html, [
    { label: 'Закрыть', close: true },
    {
      label: 'Импортировать', primary: true, onClick: async (m) => {
        const sel = m.querySelector('#impKind');
        const files = Array.from(m.querySelector('#impFiles').files || []);
        const out = m.querySelector('#impResult');
        if (!files.length) { toast('Выбери файлы', 'err'); return false; }
        out.innerHTML = '<span class="muted">Загружаю…</span>';
        const lines = [];
        for (const file of files) {
          try {
            const res = await uploadOne(file, sel.value);
            lines.push(`<div class="result-ok">✓ ${esc(file.name)} → ${esc(res.path)}</div>`);
          } catch (e) {
            lines.push(`<div class="result-bad">✗ ${esc(file.name)}: ${esc(e.message)}</div>`);
          }
        }
        out.innerHTML = lines.join('');
        await refreshTree();
        toast('Импорт завершён', 'ok');
        return false;
      },
    },
  ]);
  modal.querySelector('#impFiles')?.addEventListener('change', (e) => {
    const n = (e.target.files || []).length;
    modal.querySelector('#impResult').textContent = n
      ? `Выбрано файлов: ${n}. Нажми «Импортировать».`
      : 'Файлы не выбраны.';
  });
}

async function uploadOne(file, kind) {
  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: {
      'X-Project': state.project.name,
      'X-Kind': enc(kind || guessUploadKind(file.name)),
      'X-Filename': enc(file.name),
    },
    body: file,
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  if (!res.ok) throw new Error(data.error || res.status + ' ' + res.statusText);
  return data;
}

function guessUploadKind(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  if (ext === 'rpy') return 'script';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) return 'image';
  if (['webm', 'mp4', 'mkv', 'ogv', 'mov', 'avi', 'm4v'].includes(ext)) return 'video';
  if (['ogg', 'mp3', 'wav', 'opus', 'flac'].includes(ext)) return 'music';
  if (['txt', 'md', 'json', 'csv', 'ini', 'cfg'].includes(ext)) return 'text';
  return 'other';
}

/* ---------------------------------------------------------------- вставки */

const snippetSprite = () => state.lastSprite || 'sl smile pioneer';
const snippetTag = () => snippetSprite().split(/\s+/)[0];
const snippetBg = () => state.lastBg?.key || 'bus_stop';

const SNIPPETS = [
  {
    title: 'Переходы',
    items: ['dissolve', 'fade', 'move', 'ease', 'easein 0.5', 'easeout 0.5',
      'wipeleft', 'wiperight', 'irisin', 'irisout', 'vpunch', 'hpunch',
      'blinds', 'squares', 'pixelate']
      .map((t) => ({ label: t, code: `with ${t}`, hint: `with ${t}` })),
  },
  {
    title: 'Анимации спрайта',
    items: [
      {
        label: 'дыхание',
        hint: 'плавное «дыхание» выбранного спрайта',
        build: () => `show ${snippetSprite()} at center:\n`
          + '    linear 1.2 zoom 1.02\n    linear 1.2 zoom 1.0\n    repeat',
      },
      {
        label: 'покачивание',
        hint: 'спрайт качается влево-вправо',
        build: () => `show ${snippetSprite()} at center:\n`
          + '    linear 0.8 xoffset 12\n    linear 0.8 xoffset -12\n    repeat',
      },
      {
        label: 'тряска',
        hint: 'спрайт мелко трясётся',
        build: () => `show ${snippetSprite()} at center:\n`
          + '    linear 0.04 xoffset 8\n    linear 0.04 xoffset -8\n'
          + '    repeat 8\n    xoffset 0',
      },
      {
        label: 'прыжок',
        hint: 'спрайт подпрыгивает',
        build: () => `show ${snippetSprite()} at center:\n`
          + '    easein 0.25 yoffset -40\n    easeout 0.25 yoffset 0',
      },
      {
        label: 'выезд слева',
        hint: 'спрайт выезжает с левого края',
        build: () => `show ${snippetSprite()} at center:\n`
          + '    xoffset -300\n    easein 0.5 xoffset 0',
      },
      {
        label: 'появление',
        hint: 'show с dissolve',
        build: () => `show ${snippetSprite()} at center with dissolve`,
      },
      {
        label: 'исчезновение',
        hint: 'hide с dissolve',
        build: () => `hide ${snippetTag()} with dissolve`,
      },
    ],
  },
  {
    title: 'Камера и фон',
    items: [
      {
        label: 'наезд (Ken Burns)',
        hint: 'медленный наезд камеры на выбранный фон',
        build: () => `scene black with fade\nshow bg ${snippetBg()}:\n`
          + '    xalign 0.5 yalign 0.5\n    zoom 1.0\n    linear 8.0 zoom 1.08',
      },
      {
        label: 'панорама',
        hint: 'медленная панорама фона',
        build: () => `scene black with fade\nshow bg ${snippetBg()}:\n`
          + '    xalign 0.5 yalign 0.5\n    xoffset -40\n    linear 10.0 xoffset 40',
      },
      {
        label: 'затемнение',
        hint: 'плавно уйти в чёрный',
        code: 'scene black with fade',
      },
      {
        label: 'из чёрного',
        hint: 'появиться из чёрного',
        build: () => `scene bg ${snippetBg()} with fade`,
      },
    ],
  },
  {
    title: 'Эффекты',
    items: [
      { label: 'тряска экрана', hint: 'with vpunch', code: 'with vpunch' },
      { label: 'чёрный экран', hint: 'show black with dissolve', code: 'show black with dissolve' },
      { label: 'убрать чёрный', hint: 'hide black with dissolve', code: 'hide black with dissolve' },
      { label: 'вспышка', hint: 'белая вспышка', code: 'scene white with dissolve' },
      { label: 'пауза 1 сек', hint: 'pause 1.0', code: 'pause 1.0' },
      { label: 'жёсткая пауза', hint: 'renpy.pause(hard=True)', code: '$ renpy.pause(1.0, hard=True)' },
      { label: 'стоп музыки', hint: 'stop music fadeout 1.0', code: 'stop music fadeout 1.0' },
    ],
  },
  {
    title: 'Текст (вставляется в реплику)',
    inline: true,
    items: [
      { label: 'жирный', code: '{b}', hint: '{b}…{/b}' },
      { label: 'курсив', code: '{i}', hint: '{i}…{/i}' },
      { label: 'подчёркнутый', code: '{u}', hint: '{u}…{/u}' },
      { label: 'цвет', code: '{color=#ffcc00}', hint: '{color=#ffcc00}…{/color}' },
      { label: 'размер', code: '{size=+6}', hint: '{size=+6}…{/size}' },
      { label: 'пауза в тексте', code: '{w}', hint: 'пауза до клика' },
      { label: 'авто-пауза', code: '{p}', hint: 'пауза и продолжить' },
      { label: 'без клика', code: '{nw}', hint: 'не ждать клика' },
      { label: 'быстро', code: '{fast}', hint: 'мгновенно показать' },
      { label: 'переменная', code: '[]', hint: 'вставь имя переменной внутрь []' },
    ],
  },
  {
    title: 'NVL',
    items: [
      { label: 'очистить', code: 'nvl clear' },
      { label: 'показать', code: 'nvl show dissolve' },
      { label: 'скрыть', code: 'nvl hide dissolve' },
    ],
  },
  {
    title: 'Видео',
    items: [
      {
        label: 'видео-вставка',
        hint: 'перейти к видео в ассетах',
        action: () => { setRightTab('assets'); setAssetKind('video'); },
      },
      {
        label: 'импорт видео',
        hint: 'загрузить свой ролик',
        action: () => openImportModal('video'),
      },
      {
        label: 'шаблон cutscene',
        hint: 'renpy.movie_cutscene — замени путь',
        code: '$ renpy.movie_cutscene("video/clip.webm")  # замени путь',
      },
      {
        label: 'шаблон Movie',
        hint: 'image + show, зацикленное видео на экране (замени путь)',
        action: () => insertVideoMovie('video/clip.webm'),
      },
    ],
  },
];

function renderSnippets() {
  const root = $('#snippetsList');
  if (!root) return;
  root.innerHTML = '';
  for (const group of SNIPPETS) {
    const head = document.createElement('div');
    head.className = 'asset-group-head';
    head.textContent = group.title;
    root.appendChild(head);
    const grid = document.createElement('div');
    grid.className = 'snippet-grid';
    for (const item of group.items) {
      const b = document.createElement('button');
      b.className = 'snippet-btn';
      b.textContent = item.label;
      b.title = item.hint || item.code || '';
      b.addEventListener('click', () => {
        if (item.action) return item.action();
        const code = item.build ? item.build() : item.code;
        if (!code) return;
        if (group.inline) insertInline(code);
        else insertSnippet(code);
      });
      grid.appendChild(b);
    }
    root.appendChild(grid);
  }
}

/* ---------------------------------------------------------------- быстрые действия */

function quickScene() {
  if (!state.lastBg) { toast('Сначала выбери фон во вкладке «Ассеты»'); return; }
  insertBgOrCg(state.lastBg, state.lastBg.kind || 'bg', ' with fade');
}
function quickShow() {
  if (!state.lastSprite) { toast('Сначала выбери спрайт во вкладке «Ассеты»'); return; }
  if (typeof state.lastSprite === 'object') {
    insertSpriteItem(state.lastSprite, ' at center with dissolve');
  } else {
    insertSnippet(`show ${state.lastSprite} at center with dissolve`);
  }
}
function quickMusic() {
  if (!state.lastMusic) { toast('Сначала выбери музыку во вкладке «Ассеты»'); return; }
  const m = state.lastMusic;
  if (typeof m === 'object') {
    insertAudioItem(m, 'music');
  } else if (String(m).includes('/') || String(m).includes('.')) {
    insertSnippet(`play music "${m}" fadein 2.0`);
  } else {
    insertSnippet(`play music music_list["${m}"] fadein 2.0`);
  }
}

function openDialogueModal(prefillSpeaker) {
  const chars = [
    ...Object.entries(SPEAKER_LABELS).map(([v, l]) => ({ v, l })),
    ...state.characters.map((c) => ({ v: c.var, l: c.label })),
  ];
  const seen = new Set();
  const opts = chars.filter((c) => { if (seen.has(c.v)) return false; seen.add(c.v); return true; });
  const html = `
    <div class="field">
      <label>Кто говорит</label>
      <select id="dlgSpeaker">
        <option value="">— рассказчик (без имени) —</option>
        ${opts.map((c) => `<option value="${escAttr(c.v)}" ${c.v === prefillSpeaker ? 'selected' : ''}>${esc(c.l)} (${esc(c.v)})</option>`).join('')}
      </select>
      <small>Если персонажа нет в списке — объяви его через <code>define</code>.</small>
    </div>
    <div class="field">
      <label>Реплика</label>
      <textarea id="dlgText" rows="4" placeholder="Что он говорит?"></textarea>
    </div>
    <div class="field">
      <label><input type="checkbox" id="dlgCentered"> по центру экрана (centered)</label>
    </div>`;
  openModal('Вставить реплику', html, [
    { label: 'Отмена', close: true },
    {
      label: 'Вставить', primary: true, onClick: (m) => {
        const who = m.querySelector('#dlgSpeaker').value;
        const text = m.querySelector('#dlgText').value.replace(/"/g, '\\"').replace(/\n/g, '\\n');
        const centered = m.querySelector('#dlgCentered').checked;
        if (!text.trim()) { toast('Пустая реплика', 'err'); return false; }
        const line = centered ? `centered "${text}"` : (who ? `${who} "${text}"` : `"${text}"`);
        insertSnippet(line);
        return true;
      },
    },
  ]);
  setTimeout(() => $('#dlgText')?.focus(), 50);
}

function openMenuModal() {
  const html = `
    <div class="field">
      <label>Варианты выбора (косметические — сюжет не меняется)</label>
      <div id="menuRows"></div>
      <button class="mini" id="menuAdd" style="align-self:flex-start;margin-top:6px">+ вариант</button>
    </div>`;
  openModal('Вставить меню', html, [
    { label: 'Отмена', close: true },
    {
      label: 'Вставить', primary: true, onClick: (m) => {
        const rows = Array.from(m.querySelectorAll('.menu-row'));
        const lines = ['menu:'];
        let n = 0;
        for (const r of rows) {
          const t = r.querySelector('.mt').value.trim();
          const a = r.querySelector('.ma').value.trim();
          if (!t) continue;
          n++;
          lines.push(`    "${t.replace(/"/g, '\\"')}":`);
          lines.push(`        "${(a || '…').replace(/"/g, '\\"')}"`);
        }
        if (!n) { toast('Добавь хотя бы один вариант', 'err'); return false; }
        insertSnippet(lines.join('\n'));
        return true;
      },
    },
  ]);
  const rows = $('#menuRows');
  const addRow = (t = '', a = '') => {
    const r = document.createElement('div');
    r.className = 'menu-row';
    r.style.cssText = 'display:grid;grid-template-columns:1fr 1fr auto;gap:6px;margin-bottom:6px';
    r.innerHTML = `<input class="mt" placeholder="Текст кнопки" value="${escAttr(t)}">
      <input class="ma" placeholder="Ответ" value="${escAttr(a)}">
      <button class="mini" title="Удалить">✕</button>`;
    r.querySelector('button').addEventListener('click', () => r.remove());
    rows.appendChild(r);
  };
  addRow('Промолчать', 'Я промолчал. Все поняли.');
  addRow('Согласиться', 'Я согласился. Все обрадовались.');
  $('#menuAdd').addEventListener('click', () => addRow());
}

/* ---------------------------------------------------------------- линт */

async function runLint() {
  if (!state.project) return;
  const btn = $('#btnLint');
  btn.disabled = true;
  btn.textContent = 'Линт…';
  try {
    const res = await postJSON('/api/lint', { project: state.project.name });
    state.lint = res;
    renderLint();
    setRightTab('lint');
    const errors = res.issues.filter((i) => i.severity === 'error').length;
    const warns = res.issues.length - errors;
    toast(res.ok ? `Линт: чисто (${warns} предупр.)` : `Линт: ${errors} ошибок, ${warns} предупр.`,
      res.ok ? 'ok' : 'err');
  } catch (e) {
    toast('Линт: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Линт <span id="lintBadge" class="badge"></span>';
    updateLintBadge();
    updateStatus();
  }
}

function updateLintBadge() {
  const b = $('#lintBadge');
  if (!b) return;
  const l = state.lint;
  if (!l) { b.className = 'badge'; b.textContent = ''; return; }
  const errors = l.issues.filter((i) => i.severity === 'error').length;
  const warns = l.issues.length - errors;
  if (errors) { b.className = 'badge err'; b.textContent = errors; }
  else if (warns) { b.className = 'badge warn'; b.textContent = warns; }
  else { b.className = 'badge ok'; b.textContent = '✓'; }
}

function renderLint() {
  const l = state.lint;
  const sum = $('#lintSummary');
  const list = $('#lintList');
  if (!l) {
    sum.textContent = 'Линт ещё не запускался.';
    sum.className = 'lint-summary';
    list.innerHTML = '';
    updateLintBadge();
    return;
  }
  const errors = l.issues.filter((i) => i.severity === 'error').length;
  const warns = l.issues.length - errors;
  sum.textContent = l.ok
    ? `Ошибок нет. Предупреждений: ${warns}.`
    : `Ошибок: ${errors}. Предупреждений: ${warns}.`;
  sum.className = 'lint-summary ' + (l.ok ? 'ok' : 'bad');
  list.innerHTML = l.issues.map((i) => `
    <div class="lint-item ${i.severity}" data-file="${escAttr(i.file)}" data-line="${i.line}">
      <span class="sev">${i.severity === 'error' ? 'ошибка' : 'вним.'}</span>
      <span class="msg"><span class="loc">${esc(i.file)}:${i.line}</span><br>${esc(i.message)}</span>
    </div>`).join('') || '<div class="hint-box">Замечаний нет.</div>';
  $$('#lintList .lint-item').forEach((el) => el.addEventListener('click', () => {
    openFile(el.dataset.file, { line: +el.dataset.line });
    setRightTab('scene');
  }));
  updateLintBadge();
}

/* ---------------------------------------------------------------- история */

async function loadHistory() {
  if (!state.project || !state.activePath) { renderHistory(); return; }
  try {
    const data = await api(`/api/history?project=${enc(state.project.name)}&path=${enc(state.activePath)}`);
    state.history = data.items || [];
    renderHistory();
  } catch (e) { renderHistory(); }
}

function renderHistory() {
  const list = $('#historyList');
  const title = $('#historyTitle');
  if (!list) return;
  if (!state.project) { list.innerHTML = ''; return; }
  title.textContent = 'История: ' + (state.activePath ? state.activePath.split('/').pop() : '—');
  const items = state.history || [];
  if (!state.activePath) {
    list.innerHTML = '<div class="hint-box">Открой файл, чтобы увидеть историю.</div>';
    return;
  }
  if (!items.length) {
    list.innerHTML = '<div class="hint-box">Снимков пока нет. Они появятся после первого сохранения.</div>';
    return;
  }
  list.innerHTML = items.map((h) => `
    <div class="history-item">
      <span class="when">${fmtTime(h.ts)}</span>
      <span class="sz">${fmtSize(h.size)}</span>
      <button data-act="view" data-id="${escAttr(h.id)}">смотреть</button>
      <button data-act="restore" data-id="${escAttr(h.id)}">вернуть</button>
    </div>`).join('');
  $$('#historyList button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.act === 'view') viewSnapshot(b.dataset.id);
    else restoreSnapshot(b.dataset.id);
  }));
}

async function viewSnapshot(id) {
  try {
    const data = await api(`/api/history/read?project=${enc(state.project.name)}&path=${enc(state.activePath)}&snap=${enc(id)}`);
    openModal('Снимок ' + id, `<pre>${esc(data.content)}</pre>`, [{ label: 'Закрыть', close: true }], 'wide');
  } catch (e) { toast(e.message, 'err'); }
}

async function restoreSnapshot(id) {
  if (!confirm('Вернуть эту версию? Текущее состояние тоже сохранится в историю.')) return;
  try {
    await postJSON('/api/history/restore', {
      project: state.project.name, path: state.activePath, snap: id,
    });
    const f = activeFile();
    if (f) {
      const data = await api(`/api/file?project=${enc(state.project.name)}&path=${enc(state.activePath)}`);
      f.content = data.content;
      f.saved = data.content;
      f.dirty = false;
      refreshEditor();
      renderTabs();
    }
    toast('Версия восстановлена', 'ok');
    loadHistory();
  } catch (e) { toast(e.message, 'err'); }
}

/* ---------------------------------------------------------------- установка */

function openInstallModal() {
  if (!state.project) return;
  const cfg = state.config || {};
  const modId = state.project.mod_id || state.project.name;
  const html = `
    <div class="field"><label>Папка workshop</label>
      <input id="installWorkshop" value="${escAttr(cfg.workshop_dir || '')}"
             placeholder="…/steamapps/workshop/content/331470">
      <small>Мод будет скопирован в <code>${esc(modId)}</code> внутри этой папки.</small></div>
    <p style="color:#8993a3;font-size:11px;margin:0 0 12px">
      Файлы из <code>game/</code> копируются напрямую средствами Python — это работает
      и на Linux, и на Windows. Перезапусти игру, если она была открыта.
    </p>
    <div id="installResult"></div>`;
  openModal('Установить мод', html, [
    { label: 'Отмена', close: true },
    {
      label: 'Установить', primary: true, onClick: async (m) => {
        const out = m.querySelector('#installResult');
        out.innerHTML = '<span class="muted">Устанавливаю…</span>';
        try {
          const res = await postJSON('/api/install', {
            project: state.project.name,
            workshop_dir: m.querySelector('#installWorkshop').value.trim(),
          });
          out.innerHTML = `<div class="${res.ok ? 'result-ok' : 'result-bad'}">${res.ok ? 'Готово' : 'Ошибка'}</div><pre>${esc(res.out || '')}</pre>`;
          if (!res.ok) return false;
          toast('Установлено в workshop', 'ok');
          return true;
        } catch (e) {
          out.innerHTML = `<div class="result-bad">${esc(e.message)}</div>`;
          return false;
        }
      },
    },
  ]);
}

/* ---------------------------------------------------------------- модалки */

let modalEsc = null;
function openModal(title, bodyHtml, buttons = [], cls = '') {
  const root = $('#modalRoot');
  root.classList.add('open');
  root.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal ${cls}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="modal-close" title="Закрыть">✕</button></div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot"></div>
    </div>`;
  const modal = root.querySelector('.modal');
  root.querySelector('.modal-backdrop').addEventListener('click', closeModal);
  root.querySelector('.modal-close').addEventListener('click', closeModal);
  const foot = root.querySelector('.modal-foot');
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.className = 'btn' + (b.primary ? ' accent' : '');
    btn.textContent = b.label;
    btn.addEventListener('click', async () => {
      if (b.close) return closeModal();
      if (b.onClick) {
        const ok = await b.onClick(modal);
        if (ok) closeModal();
      }
    });
    foot.appendChild(btn);
  }
  modalEsc = (e) => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', modalEsc);
  const first = modal.querySelector('input,textarea,select');
  if (first) setTimeout(() => first.focus(), 60);
  return modal;
}

function closeModal() {
  const root = $('#modalRoot');
  root.classList.remove('open');
  root.innerHTML = '';
  if (modalEsc) document.removeEventListener('keydown', modalEsc);
  modalEsc = null;
}

function discoverySummary(d) {
  if (!d || !d.platform) return 'Автопоиск пока недоступен.';
  const games = (d.games || []).map((g) =>
    `<div>• <code>${esc(g.path)}</code> <span class="muted">— ${esc(g.source)}</span></div>`).join('')
    || '<div>игра не найдена</div>';
  const ws = (d.workshops || []).filter((w) => w.exists).map((w) =>
    `<div>• <code>${esc(w.path)}</code></div>`).join('')
    || '<div>workshop не найден</div>';
  return `<b>Платформа:</b> ${esc(d.platform)} · <b>Steam-библиотек:</b> ${(d.libraries || []).length}<br>
    <b>Найденные игры:</b>${games}<b>Workshop:</b>${ws}`;
}

function discoveryOptions(items, labelKey) {
  return (items || []).map((x) =>
    `<option value="${escAttr(x.path)}">${esc(x[labelKey] || x.path)}</option>`).join('');
}

function applyDiscovery(modal, d) {
  state.config = state.config || {};
  state.config.discovery = d;
  const gameList = modal.querySelector('#cfgGameList');
  const wsList = modal.querySelector('#cfgWorkshopList');
  if (gameList) gameList.innerHTML = discoveryOptions(d.games, 'source');
  if (wsList) wsList.innerHTML = discoveryOptions(d.workshops, 'source');
  const info = modal.querySelector('#cfgDiscovery');
  if (info) info.innerHTML = discoverySummary(d);
  const gameInput = modal.querySelector('#cfgGame');
  const wsInput = modal.querySelector('#cfgWorkshop');
  if (gameInput && !gameInput.value.trim() && d.game) gameInput.value = d.game;
  if (wsInput && !wsInput.value.trim() && d.workshop) wsInput.value = d.workshop;
}

function openSettingsModal() {
  const c = state.config || {};
  const d = c.discovery || {};
  const html = `
    <div class="field"><label>Папка игры</label>
      <input id="cfgGame" list="cfgGameList" value="${escAttr(c.game_dir || '')}"
             placeholder="/путь/к/Everlasting Summer">
      <datalist id="cfgGameList">${discoveryOptions(d.games, 'source')}</datalist>
      <small>Та, где лежит <code>game/archive.rpa</code>. Путь ищется автоматически:
        Steam-библиотеки, Wine/Proton-префиксы, диски и /mnt.</small></div>
    <div class="field"><label>Папка workshop</label>
      <input id="cfgWorkshop" list="cfgWorkshopList" value="${escAttr(c.workshop_dir || '')}"
             placeholder="…/steamapps/workshop/content/331470">
      <datalist id="cfgWorkshopList">${discoveryOptions(d.workshops, 'source')}</datalist>
      <small>Сюда кнопка «Установить» копирует мод. На Windows путь ищется в реестре Steam.</small></div>
    <div class="field"><label>Корень проектов</label>
      <input id="cfgProjects" value="${escAttr(c.projects_root || '')}"></div>
    <div class="field"><label>Документация (резервный путь)</label>
      <input id="cfgDocs" value="${escAttr(c.docs_dir || '')}"
             placeholder="…/es-doc-assets">
      <small>Встроенная копия в <code>es-doc-assets/</code> рядом с IDE используется
        автоматически. Это поле нужно, только если встроенной папки нет.</small></div>
    <div class="field-row">
      <div class="field"><label>Порт</label><input id="cfgPort" type="number" value="${escAttr(c.port || 8765)}">
        <small>Применится после перезапуска сервера.</small></div>
      <div class="field"><label>Индексы ассетов</label>
        <button class="btn" id="cfgReload" style="align-self:flex-start">Перечитать архив</button></div>
    </div>
    <button class="btn" id="cfgDiscover" style="margin-bottom:10px">Найти игру и workshop</button>
    <div id="cfgDiscovery" class="hint-box">${discoverySummary(d)}</div>`;
  const modal = openModal('Настройки IDE', html, [
    { label: 'Отмена', close: true },
    {
      label: 'Сохранить', primary: true, onClick: async (m) => {
        const prevGame = state.config?.game_dir || '';
        try {
          await postJSON('/api/config', {
            game_dir: m.querySelector('#cfgGame').value.trim(),
            projects_root: m.querySelector('#cfgProjects').value.trim(),
            workshop_dir: m.querySelector('#cfgWorkshop').value.trim(),
            docs_dir: m.querySelector('#cfgDocs').value.trim(),
            port: parseInt(m.querySelector('#cfgPort').value, 10) || 8765,
          });
          state.config = await api('/api/config');
          state.projects = state.config.projects || [];
          renderProjectSelect();
          if (typeof loadDocsIndex === 'function') {
            loadDocsIndex(true).catch(() => {});
          }
          if (state.config.game_dir !== prevGame) {
            state.assets = null;
            await loadAssets();
            renderAssets();
          }
          toast(state.config.game_ok ? 'Настройки сохранены' : 'Сохранено, но игра не найдена по этому пути',
            state.config.game_ok ? 'ok' : 'err');
          return true;
        } catch (e) { toast(e.message, 'err'); return false; }
      },
    },
  ]);
  modal.querySelector('#cfgReload')?.addEventListener('click', async () => {
    await postJSON('/api/reload', {});
    state.assets = null;
    toast('Индексы сброшены, читаю заново…');
    await loadAssets();
    renderAssets();
  });
  modal.querySelector('#cfgDiscover')?.addEventListener('click', async () => {
    const info = modal.querySelector('#cfgDiscovery');
    info.innerHTML = '<span class="muted">Ищу игру и workshop…</span>';
    try {
      const found = await api('/api/discover?refresh=1');
      applyDiscovery(modal, found);
      toast('Поиск завершён', 'ok');
    } catch (e) {
      info.innerHTML = `<span class="result-bad">${esc(e.message)}</span>`;
    }
  });
}

function openNewProjectModal() {
  const html = `
    <div class="field"><label>Папка проекта (латиницей)</label><input id="npName" placeholder="my_absurd_mod"></div>
    <div class="field"><label>Название</label><input id="npTitle" placeholder="Бесконечное Лето: ..."></div>
    <div class="field"><label>Подзаголовок</label><input id="npSub" placeholder="пионерский трип без тормозов"></div>
    <div class="field"><label>mod_id</label><input id="npId" placeholder="my_absurd_mod">
      <small>Ключ в mods[]. Латиница, цифры, подчёркивания.</small></div>
    <div id="npResult" class="hint-box">Создастся game/&lt;id&gt;.rpy, README.md и install.sh.</div>`;
  openModal('Новый проект', html, [
    { label: 'Отмена', close: true },
    {
      label: 'Создать', primary: true, onClick: async (m) => {
        const name = m.querySelector('#npName').value.trim();
        if (!name) { toast('Укажи папку', 'err'); return false; }
        try {
          const res = await postJSON('/api/projects', {
            name,
            title: m.querySelector('#npTitle').value.trim(),
            subtitle: m.querySelector('#npSub').value.trim(),
            mod_id: m.querySelector('#npId').value.trim(),
          });
          state.config = await api('/api/config');
          state.projects = state.config.projects || [];
          renderProjectSelect();
          $('#projectSelect').value = res.project.name;
          await loadProject(res.project.name);
          toast('Проект создан', 'ok');
          return true;
        } catch (e) { toast(e.message, 'err'); return false; }
      },
    },
  ]);
}

function openNewFileModal() {
  if (!state.project) return;
  const html = `
    <div class="field"><label>Путь относительно проекта</label>
      <input id="nfPath" placeholder="game/chapter2.rpy">
      <small>Обычно .rpy кладут в game/, картинки — в game/images/.</small></div>`;
  openModal('Новый файл', html, [
    { label: 'Отмена', close: true },
    {
      label: 'Создать', primary: true, onClick: async (m) => {
        const path = m.querySelector('#nfPath').value.trim();
        if (!path) return false;
        try {
          await postJSON('/api/file/create', { project: state.project.name, path });
          await refreshTree();
          await openFile(path);
          toast('Создан ' + path, 'ok');
          return true;
        } catch (e) { toast(e.message, 'err'); return false; }
      },
    },
  ]);
}

function openSearchModal() {
  if (!state.project) return;
  const html = `
    <div class="field"><label>Поиск по всем текстовым файлам проекта</label>
      <input id="psQuery" placeholder="например: Гусь или music_list" spellcheck="false"></div>
    <div id="psResults" class="search-results"></div>`;
  openModal('Поиск по проекту', html, [{ label: 'Закрыть', close: true }], 'wide');
  const input = $('#psQuery');
  const box = $('#psResults');
  const run = debounce(async () => {
    const q = input.value.trim();
    if (!q) { box.innerHTML = ''; return; }
    box.innerHTML = '<span class="muted" style="font-size:11px">Ищу…</span>';
    try {
      const data = await api(`/api/search?project=${enc(state.project.name)}&q=${enc(q)}`);
      box.innerHTML = data.items.map((h, i) => `
        <div class="search-hit" data-i="${i}">
          <div class="loc">${esc(h.file)}:${h.line}</div>
          <div class="txt">${esc(h.text)}</div>
        </div>`).join('') || '<div class="hint-box">Ничего не найдено.</div>';
      $$('#psResults .search-hit').forEach((el) => el.addEventListener('click', () => {
        const h = data.items[+el.dataset.i];
        closeModal();
        openFile(h.file, { line: h.line });
      }));
    } catch (e) { box.innerHTML = `<div class="hint-box">${esc(e.message)}</div>`; }
  }, 250);
  input.addEventListener('input', run);
  setTimeout(() => input.focus(), 60);
}

function previewBinary(n) {
  if (n.kind === 'video' || isVideoPath(n.path)) {
    openVideoPreview(projRaw(n.path), n.name, n.path.replace(/^game\//, ''));
    return;
  }
  const isImg = n.kind === 'image';
  const url = projRaw(n.path);
  const html = isImg
    ? `<div style="text-align:center;background:#080a0e;border:1px solid var(--line);border-radius:8px;padding:10px">
         <img src="${url}" style="max-width:100%;max-height:60vh;image-rendering:auto">
       </div>`
    : `<audio controls autoplay src="${url}" style="width:100%"></audio>`;
  openModal(n.name, `${html}<div class="hint-box">${esc(n.path)} · ${fmtSize(n.size)}</div>
    ${isImg ? '<p style="color:#8993a3;font-size:11px">Чтобы использовать в сцене, добавь <code>image</code>-алиас (или нажми «Вставить» во вкладке «Ассеты» — IDE сделает это сама).</p>' : ''}`,
    [{ label: 'Закрыть', close: true }], 'wide');
}

/* ---------------------------------------------------------------- загрузка */

async function refreshTree() {
  if (!state.project) return;
  const info = await api('/api/project?name=' + enc(state.project.name));
  state.project = info;
  state.aliasMap = info.meta.aliases || {};
  state.characters = info.meta.characters || [];
  state.pathToAlias = {};
  for (const [k, v] of Object.entries(state.aliasMap)) state.pathToAlias[v] = k;
  renderProjectCard();
  renderTree();
  if (state.rightTab === 'assets') renderAssets();
  refreshProjectMetaSoon();
}

async function uploadFiles(files) {
  if (!state.project || !files.length) return;
  for (const file of files) {
    try {
      const res = await uploadOne(file, guessUploadKind(file.name));
      toast('Загружено: ' + res.path, 'ok');
    } catch (e) {
      toast('Ошибка загрузки ' + file.name + ': ' + e.message, 'err');
    }
  }
  await refreshTree();
}

/* ---------------------------------------------------------------- биндинги */

function bindGlobal() {
  $('#projectSelect').addEventListener('change', (e) => {
    const name = e.target.value;
    if (state.openFiles.some((f) => f.dirty) &&
        !confirm('В открытых файлах есть несохранённые изменения. Переключить проект и потерять их?')) {
      e.target.value = state.project?.name || '';
      return;
    }
    loadProject(name);
  });
  $('#btnSave').addEventListener('click', saveFile);
  $('#btnLint').addEventListener('click', runLint);
  $('#btnInstall').addEventListener('click', openInstallModal);
  $('#btnSettings').addEventListener('click', openSettingsModal);
  $('#btnNewProject').addEventListener('click', openNewProjectModal);
  $('#btnNewFile').addEventListener('click', openNewFileModal);
  $('#btnUpload').addEventListener('click', () => $('#fileInput').click());
  $('#btnRefreshTree').addEventListener('click', refreshTree);
  $('#fileInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await uploadFiles(files);
  });

  $$('#rightTabs button').forEach((b) => b.addEventListener('click', () => setRightTab(b.dataset.tab)));
  $$('#assetTabs button').forEach((b) => b.addEventListener('click', () => setAssetKind(b.dataset.kind)));
  $('#btnImportAsset').addEventListener('click', () => openImportModal());
  $('#assetSearch').addEventListener('input', debounce((e) => {
    state.assetQuery = e.target.value.trim();
    renderAssets();
  }, 180));

  $('#previewCursor').addEventListener('change', (e) => {
    state.previewCursor = e.target.checked;
    state.sceneSig = '';
    renderScene();
  });

  $('#qaScene').addEventListener('click', quickScene);
  $('#qaShow').addEventListener('click', quickShow);
  $('#qaTalk').addEventListener('click', () => openDialogueModal());
  $('#qaMenu').addEventListener('click', openMenuModal);
  $('#qaVideo').addEventListener('click', () => {
    setRightTab('assets');
    setAssetKind('video');
  });

  $$('.panel-head.collapsible').forEach((h) => h.addEventListener('click', () => {
    const box = $('#' + h.dataset.target);
    if (box) box.classList.toggle('hidden');
  }));

  const ta = $('#editor');
  ta.addEventListener('input', () => {
    const f = activeFile();
    if (!f) return;
    f.content = ta.value;
    f.dirty = ta.value !== f.saved;
    state.dirty = state.openFiles.some((x) => x.dirty);
    refreshEditor();
    renderTabs();
    updateStatus();
  });
  ta.addEventListener('scroll', syncScroll);
  const cursorChanged = () => {
    const f = activeFile();
    if (f) f.cursor = ta.selectionStart;
    updateActiveLine();
    scheduleScene();
  };
  ta.addEventListener('keyup', cursorChanged);
  ta.addEventListener('click', cursorChanged);
  ta.addEventListener('select', cursorChanged);
  ta.addEventListener('keydown', (e) => {
    if (window.EditorAssist && EditorAssist.onKeydown(e, ta)) return;
    if (e.key === 'Tab') {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const start = ta.selectionStart, end = ta.selectionEnd;
      if (start === end) {
        ta.setRangeText('    ', start, end, 'end');
      } else {
        const v = ta.value;
        const ls = v.lastIndexOf('\n', start - 1) + 1;
        const chunk = v.slice(ls, end);
        const shifted = e.shiftKey
          ? chunk.replace(/^ {1,4}/gm, '')
          : chunk.replace(/^/gm, '    ');
        ta.setRangeText(shifted, ls, end, 'select');
      }
      ta.dispatchEvent(new Event('input'));
      return;
    }
    if (e.key === 'Enter') {
      const v = ta.value;
      const pos = ta.selectionStart;
      const ls = v.lastIndexOf('\n', pos - 1) + 1;
      const line = v.slice(ls, pos);
      const indent = (line.match(/^\s*/) || [''])[0];
      const extra = line.trimEnd().endsWith(':') ? '    ' : '';
      if (indent || extra) {
        e.preventDefault();
        const ins = '\n' + indent + extra;
        ta.setRangeText(ins, pos, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input'));
      }
      return;
    }
    if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault(); saveFile();
    } else if (e.key === 'f' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault(); openSearchModal();
    } else if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault(); openFind();
    } else if (e.key === 'Escape') {
      if (!$('#findbar').classList.contains('hidden')) closeFind();
    } else if (e.key === 'Enter' && !$('#findbar').classList.contains('hidden')) {
      e.preventDefault(); findStep(e.shiftKey ? -1 : 1);
    }
  });

  $('#findInput').addEventListener('input', () => { state.find.index = -1; updateFindCount(); });
  $('#findNext').addEventListener('click', () => findStep(1));
  $('#findPrev').addEventListener('click', () => findStep(-1));
  $('#findClose').addEventListener('click', closeFind);

  window.addEventListener('resize', debounce(() => { syncScroll(); updateActiveLine(); }, 100));
  window.addEventListener('beforeunload', (e) => {
    if (state.openFiles.some((f) => f.dirty)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  function cycleOpenFile(dir) {
    const files = state.openFiles || [];
    if (files.length < 2) return;
    const idx = files.findIndex((f) => f.path === state.activePath);
    const next = (idx + dir + files.length) % files.length;
    openFile(files[next].path);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 's' && (e.ctrlKey || e.metaKey) && !$('#modalRoot').classList.contains('open')) {
      e.preventDefault(); saveFile();
    }
    if (e.key === 'f' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault(); openSearchModal();
    }
    if (e.key === 'Tab' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      cycleOpenFile(e.shiftKey ? -1 : 1);
    }
    if (e.key.toLowerCase() === 'w' && (e.ctrlKey || e.metaKey) && !e.shiftKey
        && state.activePath && !$('#modalRoot').classList.contains('open')) {
      e.preventDefault();
      closeFile(state.activePath);
    }
  });
}

/* ---------------------------------------------------------------- старт */

boot();
