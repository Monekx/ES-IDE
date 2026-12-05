'use strict';

/* =====================================================================
   BL Mod IDE — умный редактор: автодополнение, подсказки, отступы.
   Работает поверх <textarea id="editor"> из app.js.
   ===================================================================== */

(() => {
  const INDENT = '    ';
  const TAB_STOP = 4;
  const MAX_ITEMS = 60;

  const ED = {
    el: null, listEl: null, titleEl: null, countEl: null, chip: null,
    open: false, items: [], sel: 0, ctx: null, ctxKey: '',
    force: false, skipInput: false, lastChar: '', charW: 0, font: '',
    bound: false,
  };

  const KIND_ICO = {
    kw: 'K', snip: '★', trans: 'T', atl: 'A', transform: '↗',
    sprite: 'S', bg: 'BG', cg: 'CG', image: 'I', black: '■',
    music: 'M', sfx: 'S', ambience: 'A', movie: '▶', channel: 'C',
    label: 'L', var: 'V', char: '@', tag: '{', py: 'P', option: 'O', screen: '▣',
  };

  /* ------------------------------------------------------------- данные */

  const STATEMENTS = [
    ['scene', 'поставить фон или изображение'],
    ['show', 'показать спрайт, фон или изображение'],
    ['hide', 'скрыть изображение'],
    ['play', 'запустить музыку, звук или видео'],
    ['stop', 'остановить канал'],
    ['queue', 'поставить аудио в очередь'],
    ['with', 'переход между сценами'],
    ['at', 'применить трансформацию'],
    ['behind', 'показать позади другого изображения'],
    ['onlayer', 'поместить на слой'],
    ['as', 'дать изображению временное имя'],
    ['zorder', 'порядок отрисовки'],
    ['label', 'объявить метку'],
    ['menu', 'меню выбора'],
    ['jump', 'перейти к метке'],
    ['call', 'вызвать метку'],
    ['return', 'вернуться из вызова'],
    ['if', 'условие'],
    ['elif', 'иначе если'],
    ['else', 'иначе'],
    ['while', 'цикл'],
    ['for', 'цикл по коллекции'],
    ['python', 'блок Python'],
    ['init', 'инициализация'],
    ['define', 'объявить переменную или персонажа'],
    ['default', 'значение по умолчанию'],
    ['image', 'объявить изображение'],
    ['transform', 'объявить трансформацию'],
    ['style', 'описать стиль'],
    ['screen', 'объявить экран'],
    ['pause', 'пауза'],
    ['voice', 'озвучка'],
    ['nvl', 'режим NVL'],
    ['window', 'показать или скрыть окно'],
    ['extend', 'продолжить реплику'],
    ['centered', 'реплика по центру'],
    ['pass', 'ничего не делать'],
    ['expression', 'вычислить выражение'],
    ['$', 'вставка Python-кода'],
  ].map(([label, detail]) => ({
    label, detail, kind: 'kw', insert: label === '$' ? '$ ' : label + ' ',
  }));

  const TRANSITIONS = [
    ['dissolve', 'плавное растворение, 0.5 с'],
    ['dissolve 1.0', 'медленное растворение'],
    ['fade', 'затемнение через чёрный, 0.5 с'],
    ['fade 1.0', 'медленное затемнение'],
    ['fadeblack', 'уход в чёрный'],
    ['fadewhite', 'уход в белый'],
    ['move', 'сдвиг изображения'],
    ['ease', 'плавное движение'],
    ['easein 0.5', 'ускорение'],
    ['easeout 0.5', 'замедление'],
    ['wipeleft', 'шторка влево'],
    ['wiperight', 'шторка вправо'],
    ['wipeup', 'шторка вверх'],
    ['wipedown', 'шторка вниз'],
    ['slideleft', 'слайд влево'],
    ['slideright', 'слайд вправо'],
    ['slideup', 'слайд вверх'],
    ['slidedown', 'слайд вниз'],
    ['irisin', 'круг из центра'],
    ['irisout', 'круг в центр'],
    ['vpunch', 'вертикальный толчок экрана'],
    ['hpunch', 'горизонтальный толчок экрана'],
    ['blinds', 'жалюзи'],
    ['squares', 'квадраты'],
    ['pixelate', 'пикселизация'],
    ['pixellate', 'пикселизация (старое имя)'],
    ['None', 'без перехода'],
  ].map(([label, detail]) => ({ label, detail, kind: 'trans', insert: label }));

  const ATL_ITEMS = [
    ['linear 1.0 ', 'линейная интерполяция за 1.0 с'],
    ['ease 1.0 ', 'плавная интерполяция'],
    ['easein 0.5 ', 'ускорение'],
    ['easeout 0.5 ', 'замедление'],
    ['pause 0.5', 'пауза в анимации'],
    ['repeat', 'повторять блок бесконечно'],
    ['repeat 3', 'повторить блок 3 раза'],
    ['block:', 'вложенный блок ATL'],
    ['parallel:', 'параллельный блок ATL'],
    ['choice:', 'случайный выбор из блоков'],
    ['contains:', 'вложенные изображения'],
    ['xalign 0.5', 'выравнивание по X, 0…1'],
    ['yalign 0.5', 'выравнивание по Y, 0…1'],
    ['xpos 0.5', 'позиция по X, 0…1'],
    ['ypos 0.5', 'позиция по Y, 0…1'],
    ['xanchor 0.5', 'точка привязки по X'],
    ['yanchor 0.5', 'точка привязки по Y'],
    ['xoffset 0', 'сдвиг по X в пикселях'],
    ['yoffset 0', 'сдвиг по Y в пикселях'],
    ['zoom 1.0', 'масштаб'],
    ['xzoom 1.0', 'масштаб по X'],
    ['yzoom 1.0', 'масштаб по Y'],
    ['rotate 0', 'поворот в градусах'],
    ['alpha 1.0', 'прозрачность, 0…1'],
    ['align (0.5, 0.5)', 'позиция и привязка'],
    ['pos (0.5, 0.5)', 'позиция'],
    ['anchor (0.5, 0.5)', 'точка привязки'],
    ['offset (0, 0)', 'сдвиг'],
    ['xsize 800', 'ширина'],
    ['ysize 600', 'высота'],
    ['crop (0, 0, 800, 600)', 'обрезать изображение'],
    ['subpixel True', 'субпиксельная точность'],
    ['time 1.0', 'время анимации'],
    ['function', 'Python-функция в ATL'],
    ['matrixcolor', 'цветовая матрица'],
  ].map(([label, detail]) => ({ label, detail, kind: 'atl', insert: label }));

  const TRANSFORMS = [
    ['center', 'по центру'],
    ['left', 'слева'],
    ['right', 'справа'],
    ['truecenter', 'точный центр'],
    ['topleft', 'верхний левый угол'],
    ['topright', 'верхний правый угол'],
    ['bottomleft', 'нижний левый угол'],
    ['bottomright', 'нижний правый угол'],
    ['offscreenleft', 'за левым краем'],
    ['offscreenright', 'за правым краем'],
    ['reset', 'сбросить трансформацию'],
  ].map(([label, detail]) => ({ label, detail, kind: 'transform', insert: label }));

  const TEXT_TAGS = [
    ['b', 'жирный', 'парный {/b}'],
    ['i', 'курсив', 'парный {/i}'],
    ['u', 'подчёркнутый', 'парный {/u}'],
    ['s', 'зачёркнутый', 'парный {/s}'],
    ['color=#ffcc00', 'цвет текста', 'закрыть {/color}'],
    ['size=+6', 'размер шрифта', 'закрыть {/size}'],
    ['font=font.ttf', 'свой шрифт', 'закрыть {/font}'],
    ['w', 'пауза до клика', '—'],
    ['p', 'пауза и продолжить', '—'],
    ['nw', 'не ждать клика', '—'],
    ['fast', 'мгновенно показать', '—'],
    ['cps=20', 'символов в секунду', '—'],
    ['alpha=0.5', 'прозрачность текста', '—'],
    ['outlinecolor=#000', 'цвет обводки', '—'],
    ['k=0.5', 'скорость появления', '—'],
    ['vspace=10', 'вертикальный отступ', '—'],
  ].map(([label, detail, extra]) => ({
    label, detail: `${detail} · ${extra}`, kind: 'tag', insert: label + '}',
  }));

  const PY_HELPERS = [
    ['renpy.movie_cutscene("$0")', 'полноэкранный ролик'],
    ['renpy.pause($0)', 'пауза, hard=True в конце'],
    ['renpy.notify("$0")', 'всплывающее уведомление'],
    ['renpy.input("$0")', 'ввод строки игроком'],
    ['renpy.jump("$0")', 'перейти к метке'],
    ['renpy.call("$0")', 'вызвать метку'],
    ['renpy.transition(dissolve)', 'переход из Python'],
    ['renpy.play("audio/$0", channel="sound")', 'проиграть звук'],
    ['renpy.music.play("audio/$0", loop=True)', 'запустить музыку'],
    ['renpy.music.stop(fadeout=1.0)', 'остановить музыку'],
    ['renpy.sound.play("audio/$0")', 'проиграть звук'],
    ['renpy.sound.stop(fadeout=1.0)', 'остановить звук'],
    ['renpy.show("$0")', 'показать изображение'],
    ['renpy.hide("$0")', 'скрыть изображение'],
    ['renpy.scene()', 'очистить сцену'],
    ['renpy.say($0, "текст")', 'реплика из Python'],
    ['renpy.display_menu([$0])', 'меню выбора из Python'],
    ['renpy.call_screen("$0")', 'вызвать экран'],
    ['renpy.show_screen("$0")', 'показать экран'],
    ['renpy.hide_screen("$0")', 'скрыть экран'],
    ['renpy.get_screen("$0")', 'получить экран'],
    ['renpy.seen_label("$0")', 'метка уже просмотрена'],
    ['renpy.loadable("$0")', 'файл существует'],
    ['renpy.exists("$0")', 'файл существует'],
    ['renpy.image_size("$0")', 'размер изображения'],
    ['renpy.get_mouse_pos()', 'позиция мыши'],
    ['renpy.get_game_runtime()', 'время игры'],
    ['renpy.free_memory()', 'очистить память'],
    ['renpy.restart_interaction()', 'перерисовать сцену'],
    ['renpy.random.choice([$0])', 'случайный выбор'],
    ['renpy.random.randint($0, 10)', 'случайное число'],
    ['renpy.random.random()', 'случайное 0…1'],
    ['Character("$0")', 'объявить персонажа'],
    ['DynamicCharacter("$0", {})', 'персонаж с меняющимся именем'],
    ['Movie(play="$0", loop=True)', 'видео на экране'],
    ['Transform("$0")', 'трансформация'],
    ['ConditionSwitch("$0", "a.png")', 'выбор изображения по условию'],
    ['Solid("#$0")', 'сплошной цвет'],
    ['Text("$0")', 'текстовый дисплейбл'],
    ['Composite((1280, 720), $0)', 'составное изображение'],
    ['Fixed($0)', 'контейнер'],
    ['VBox($0)', 'вертикальный контейнер'],
    ['HBox($0)', 'горизонтальный контейнер'],
    ['Grid($0)', 'сетка'],
    ['Null($0)', 'пустой дисплейбл'],
  ].map(([label, detail]) => ({ label, detail, kind: 'py', insert: label }));

  // Специфика «Бесконечного лета»: стили интерфейса, режимы, глобалы.
  const ES_HELPERS = [
    ['day_time()', 'дневной стиль интерфейса БЛ'],
    ['sunset_time()', 'утренне-вечерний стиль интерфейса БЛ'],
    ['night_time()', 'ночной стиль интерфейса БЛ'],
    ['prolog_time()', 'стиль интерфейса пролога'],
    ['set_mode_adv()', 'включить ADV-режим'],
    ['set_mode_nvl()', 'включить NVL-режим'],
    ['persistent.sprite_time = "day"', 'оттенок спрайтов: день'],
    ['persistent.sprite_time = "sunset"', 'оттенок спрайтов: закат'],
    ['persistent.sprite_time = "night"', 'оттенок спрайтов: ночь'],
    ['music_list["$0"]', 'музыка из БЛ по ключу'],
    ['sfx_list["$0"]', 'звук из БЛ по ключу'],
    ['ambience_list["$0"]', 'амбиенс из БЛ по ключу'],
    ['store.$0', 'глобальная переменная БЛ'],
  ].map(([label, detail]) => ({ label, detail, kind: 'py', insert: label, boost: 8 }));

  const CHANNELS = [
    ['music', 'музыка · music_list[…]'],
    ['sound', 'звуковой эффект · sfx_*'],
    ['ambience', 'фоновый звук · ambience_*'],
    ['movie', 'видео-вставка'],
  ].map(([label, detail]) => ({ label, detail, kind: 'channel', insert: label + ' ' }));

  const CHANNEL_STOP = [
    ['fadeout 1.0', 'плавно остановить'],
    ['fadeout 0.5', 'быстро остановить'],
  ].map(([label, detail]) => ({ label, detail, kind: 'option', insert: label }));

  /* ------------------------------------------------------------- утилиты */

  function lineInfo(ta) {
    const value = ta.value;
    const pos = ta.selectionStart;
    const ls = value.lastIndexOf('\n', pos - 1) + 1;
    let le = value.indexOf('\n', pos);
    if (le < 0) le = value.length;
    return { value, pos, ls, le, before: value.slice(ls, pos), line: value.slice(ls, le) };
  }

  function scanLine(text) {
    let q = null, esc = false, comment = -1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (esc) { esc = false; continue; }
      if (q && ch === '\\') { esc = true; continue; }
      if (ch === '"' || ch === "'") {
        if (q === ch) q = null;
        else if (!q) q = ch;
        continue;
      }
      if (ch === '#' && !q) { comment = i; break; }
    }
    return { q, comment };
  }

  function lineNo(value, pos) {
    return value.slice(0, pos).split('\n').length;
  }

  function lineStartAt(value, index) {
    return value.lastIndexOf('\n', index - 1) + 1;
  }

  function lineEndAt(value, index) {
    const p = value.indexOf('\n', index);
    return p < 0 ? value.length : p;
  }

  function visualCol(text) {
    let col = 0;
    for (const ch of text) {
      if (ch === '\t') col += TAB_STOP - (col % TAB_STOP);
      else col++;
    }
    return col;
  }

  function dispatchInput(ta) {
    ED.skipInput = true;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function caretTo(ta, index) {
    ta.setSelectionRange(index, index);
    ta.focus();
  }

  function matchFrom(before, ls, group) {
    return ls + before.lastIndexOf(group);
  }

  function uniq(items) {
    const seen = new Set();
    return items.filter((x) => {
      if (!x || seen.has(x.label)) return false;
      seen.add(x.label);
      return true;
    });
  }

  /* --------------------------------------------------------- контекст */

  function detectContext(ta) {
    if (!activeFile()) return null;
    const { value, pos, ls, before } = lineInfo(ta);
    if (pos !== ta.selectionEnd) return null;
    if (!before.trim() && !/\s$/.test(before)) {
      // пустая строка: подсказки только по Ctrl+Space
    }

    const syn = scanLine(before);
    if (syn.q) {
      const openBrace = before.lastIndexOf('{');
      const closeBrace = before.lastIndexOf('}');
      if (openBrace > closeBrace) {
        return {
          kind: 'tag', title: 'Текст Ren\'Py', arg: true,
          from: ls + openBrace + 1, prefix: before.slice(openBrace + 1),
        };
      }
      const openBracket = before.lastIndexOf('[');
      const closeBracket = before.lastIndexOf(']');
      if (openBracket > closeBracket) {
        return {
          kind: 'var', title: 'Переменная в тексте', arg: true,
          from: ls + openBracket + 1, prefix: before.slice(openBracket + 1),
        };
      }
      return null;
    }
    if (syn.comment >= 0) return null;

    const trimmed = before.trimStart();
    const indent = before.length - trimmed.length;

    // with dissolve / fade / vpunch…
    let m = before.match(/\bwith\s+([A-Za-zА-Яа-яЁё0-9 ._-]*)$/);
    if (m) {
      return {
        kind: 'transition', title: 'Переход', arg: true,
        from: ls + before.lastIndexOf(m[1]), prefix: m[1],
      };
    }

    // show x at center
    m = before.match(/\bat\s+([A-Za-zА-Яа-яЁё0-9 ._-]*)$/);
    if (m) {
      return {
        kind: 'transform', title: 'Трансформация', arg: true,
        from: ls + before.lastIndexOf(m[1]), prefix: m[1],
      };
    }

    // call screen / show screen / hide screen
    m = before.match(/^(\s*)(?:call|show|hide)\s+screen\s+([A-Za-z_]\w*)$/);
    if (m) {
      return {
        kind: 'screen', title: 'Экран', arg: true,
        from: ls + before.lastIndexOf(m[2]), prefix: m[2],
      };
    }

    // jump / call
    m = before.match(/\b(jump|call)\s+([A-Za-z_]\w*)$/);
    if (m) {
      return {
        kind: 'label', title: 'Метка', arg: true,
        from: ls + before.lastIndexOf(m[2]), prefix: m[2],
      };
    }

    // play / stop / queue
    m = before.match(/\b(play|stop|queue)\s+([\s\S]*)$/);
    if (m) {
      const cmd = m[1];
      const rest = m[2];
      const argStart = ls + before.lastIndexOf(rest);
      const chM = rest.match(/^(music|sound|ambience|voice|movie)\b/);
      if (!chM) {
        return { kind: 'channel', title: 'Канал', arg: true, from: argStart, prefix: rest };
      }
      const channel = chM[1];
      let after = rest.slice(chM[0].length);
      let afterStart = argStart + chM[0].length;
      if (!after.startsWith(' ') && after !== '') return null;
      const trimmedAfter = after.trimStart();
      afterStart += after.length - trimmedAfter.length;
      after = trimmedAfter;
      if (cmd !== 'play') {
        return { kind: 'stoparg', title: 'Остановка', arg: true, from: afterStart, prefix: after };
      }
      if (channel === 'music') {
        const ml = after.match(/^music_list\[\s*([\"']?)/);
        if (ml) {
          const quote = ml[1];
          return {
            kind: 'musicInner', title: 'Ключ music_list', arg: true,
            from: afterStart + ml[0].length, prefix: after.slice(ml[0].length),
            quote,
          };
        }
        return { kind: 'music', title: 'Музыка', arg: true, from: afterStart, prefix: after };
      }
      if (channel === 'sound') {
        return { kind: 'sfx', title: 'Звук', arg: true, from: afterStart, prefix: after };
      }
      if (channel === 'ambience') {
        return { kind: 'ambience', title: 'Амбиенс', arg: true, from: afterStart, prefix: after };
      }
      if (channel === 'movie') {
        return { kind: 'movie', title: 'Видео', arg: true, from: afterStart, prefix: after };
      }
      return null;
    }

    // Python ($ … или блок python:)
    m = before.match(/^(\s*)\$(.*)$/);
    if (m) {
      const rest = m[2];
      const lead = (rest.match(/^\s*/) || [''])[0].length;
      return {
        kind: 'python', title: 'Python', arg: true,
        from: ls + m[1].length + 1 + lead, prefix: rest.slice(lead),
      };
    }
    if (findPythonHeader(value, pos, before)) {
      const token = (before.match(/[A-Za-z_]\w*$/) || [''])[0];
      return { kind: 'python', title: 'Python', arg: false, from: pos - token.length, prefix: token };
    }

    // scene / show / hide
    m = before.match(/^(\s*)(scene|show|hide)\s+([\s\S]*)$/);
    if (m) {
      return {
        kind: m[2], title: m[2] === 'show' ? 'Спрайт' : (m[2] === 'scene' ? 'Сцена и фон' : 'Скрыть'),
        arg: true, from: ls + m[0].length - m[3].length, prefix: m[3],
      };
    }

    // ATL-блок show/scene/transform …:
    if (findAtlHeader(value, pos, before)) {
      const token = (before.match(/[A-Za-z_]\w*$/) || [''])[0];
      return { kind: 'atl', title: 'ATL-анимация', arg: true, from: pos - token.length, prefix: token };
    }

    // обычная строка: команды, персонажи, переменные
    const token = (before.match(/[A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*$/) || [''])[0];
    const firstWord = trimmed.split(/\s+/)[0] || '';
    const knownStart = STATEMENTS.some((s) => s.label === firstWord);
    if (!token && /\s$/.test(before) && !knownStart && firstWord) return null;
    return { kind: 'statement', title: 'Команды Ren\'Py', arg: false, from: pos - token.length, prefix: token };
  }

  function findPythonHeader(value, pos, before) {
    const current = lineNo(value, pos);
    const lines = value.split('\n');
    let curIndent = (before.match(/^[ \t]*/) || [''])[0].length;
    for (let i = current - 2; i >= 0; i--) {
      const t = lines[i];
      if (!t.trim()) continue;
      const ind = (t.match(/^[ \t]*/) || [''])[0].length;
      if (ind >= curIndent) continue;
      const tr = t.trim();
      if (/^python\s*:$/.test(tr) || /^init\s+python\s*:$/.test(tr)) return true;
      if (tr.endsWith(':')) return false;
      curIndent = ind;
    }
    return false;
  }

  function findAtlHeader(value, pos, before) {
    const current = lineNo(value, pos);
    const lines = value.split('\n');
    let curIndent = (before.match(/^[ \t]*/) || [''])[0].length;
    for (let i = current - 2; i >= 0; i--) {
      const t = lines[i];
      if (!t.trim()) continue;
      const ind = (t.match(/^[ \t]*/) || [''])[0].length;
      if (ind >= curIndent) continue;
      const tr = t.trim();
      if (tr.endsWith(':')) {
        if (/^(show|scene|image|transform|block|parallel|choice|contains)\b/.test(tr)) return true;
        if (/^(label|menu|if|elif|else|while|for|python|init|screen|style|define|default)\b/.test(tr)) return false;
      }
      curIndent = ind;
    }
    return false;
  }

  /* --------------------------------------------------------- наборы */

  function statementItems() {
    const items = [];
    if (state.lastBg?.key) {
      items.push({
        label: `scene bg ${state.lastBg.key} with fade`, insert: `scene bg ${state.lastBg.key} with fade`,
        detail: 'текущий фон · готовый код', kind: 'snip', boost: 900,
      });
    }
    if (state.lastSprite) {
      items.push({
        label: `show ${state.lastSprite} at center with dissolve`,
        insert: `show ${state.lastSprite} at center with dissolve`,
        detail: 'текущий спрайт · готовый код', kind: 'snip', boost: 880,
      });
    }
    if (state.lastMusic) {
      items.push({
        label: `play music music_list["${state.lastMusic}"] fadein 2.0`,
        insert: `play music music_list["${state.lastMusic}"] fadein 2.0`,
        detail: 'текущая музыка · готовый код', kind: 'snip', boost: 860,
      });
    }
    return items.concat(STATEMENTS, ES_HELPERS, characterItems(), variableItems());
  }

  function sceneItems() {
    const items = [
      { label: 'black', insert: 'black', detail: 'чёрный экран', kind: 'black', boost: 40 },
      { label: 'white', insert: 'white', detail: 'белый экран', kind: 'black', boost: 39 },
    ];
    for (const b of state.assets?.backgrounds || []) {
      items.push({
        label: `bg ${b.key}`, insert: `bg ${b.key}`,
        detail: 'фон', kind: 'bg', boost: b.key === state.lastBg?.key ? 500 : 5,
      });
    }
    for (const c of state.assets?.cg || []) {
      items.push({ label: `cg ${c.key}`, insert: `cg ${c.key}`, detail: 'CG', kind: 'cg', boost: 4 });
    }
    for (const a of Object.keys(state.project?.meta?.aliases || {})) {
      items.push({ label: a, insert: a, detail: 'своё изображение', kind: 'image', boost: 30 });
    }
    return uniq(items);
  }

  function showItems() {
    const items = [
      { label: 'bg', insert: 'bg ', detail: 'фон из игры', kind: 'bg', boost: 60 },
      { label: 'cg', insert: 'cg ', detail: 'CG из игры', kind: 'cg', boost: 55 },
      { label: 'black', insert: 'black', detail: 'чёрный экран', kind: 'black', boost: 50 },
      { label: 'white', insert: 'white', detail: 'белый экран', kind: 'black', boost: 49 },
    ];
    for (const s of state.assets?.sprite_entries || []) {
      items.push({
        label: s.name, insert: s.name, detail: 'спрайт', kind: 'sprite',
        boost: s.name === state.lastSprite ? 500 : 10,
      });
    }
    for (const b of state.assets?.backgrounds || []) {
      items.push({
        label: `bg ${b.key}`, insert: `bg ${b.key}`,
        detail: 'фон', kind: 'bg', boost: b.key === state.lastBg?.key ? 480 : 6,
      });
    }
    for (const c of state.assets?.cg || []) {
      items.push({ label: `cg ${c.key}`, insert: `cg ${c.key}`, detail: 'CG', kind: 'cg', boost: 5 });
    }
    for (const a of Object.keys(state.project?.meta?.aliases || {})) {
      items.push({ label: a, insert: a, detail: 'своё изображение', kind: 'image', boost: 35 });
    }
    return uniq(items);
  }

  function hideItems() {
    const items = [];
    for (const s of state.assets?.sprites || []) {
      items.push({ label: s.tag, insert: s.tag, detail: `скрыть ${s.label}`, kind: 'sprite', boost: 10 });
    }
    for (const s of state.assets?.sprite_entries || []) {
      items.push({ label: s.name, insert: s.name, detail: 'скрыть спрайт', kind: 'sprite' });
    }
    for (const a of Object.keys(state.project?.meta?.aliases || {})) {
      items.push({ label: a, insert: a, detail: 'своё изображение', kind: 'image', boost: 30 });
    }
    for (const b of state.assets?.backgrounds || []) {
      items.push({ label: `bg ${b.key}`, insert: `bg ${b.key}`, detail: 'фон', kind: 'bg' });
    }
    return uniq(items);
  }

  function transitionItems() {
    return TRANSITIONS.slice();
  }

  function transformItems() {
    const items = TRANSFORMS.slice();
    for (const t of state.project?.meta?.transforms || []) {
      items.push({
        label: t.name, insert: t.name, detail: `своя трансформация · ${t.file}:${t.line}`,
        kind: 'transform', boost: 50,
      });
    }
    return uniq(items);
  }

  function labelItems() {
    return (state.project?.meta?.labels || []).map((l) => ({
      label: l.name, insert: l.name, detail: `${l.file}:${l.line}`, kind: 'label',
    }));
  }

  function screenItems() {
    return (state.project?.meta?.screens || []).map((s) => ({
      label: s.name, insert: s.name, detail: `экран · ${s.file}:${s.line}`, kind: 'screen',
    }));
  }

  function characterItems() {
    return (state.project?.meta?.characters || []).map((c) => ({
      label: c.var, insert: `${c.var} "$0"`, detail: `персонаж · ${c.label}`,
      kind: 'char', boost: 25,
    }));
  }

  function variableItems() {
    const out = [];
    const seen = new Set();
    for (const v of state.project?.meta?.variables || []) {
      if (seen.has(v.name)) continue;
      seen.add(v.name);
      out.push({
        label: v.name, insert: v.name, detail: `переменная · ${v.file}:${v.line}`,
        kind: 'var', boost: 15,
      });
    }
    for (const c of state.project?.meta?.characters || []) {
      if (seen.has(c.var)) continue;
      seen.add(c.var);
      out.push({ label: c.var, insert: c.var, detail: `персонаж · ${c.label}`, kind: 'var', boost: 14 });
    }
    return out;
  }

  function musicItems() {
    return (state.assets?.music || []).map((m) => ({
      label: `music_list["${m.key}"]`, insert: `music_list["${m.key}"]`,
      detail: m.key === state.lastMusic ? 'текущая музыка' : 'музыка',
      kind: 'music', boost: m.key === state.lastMusic ? 200 : 10,
    }));
  }

  function musicInnerItems(quote) {
    return (state.assets?.music || []).map((m) => ({
      label: m.key,
      insert: (quote ? '' : '"') + m.key + '"]',
      detail: m.key === state.lastMusic ? 'текущая музыка' : 'ключ music_list',
      kind: 'music', boost: m.key === state.lastMusic ? 200 : 10,
    }));
  }

  function sfxItems() {
    return (state.assets?.sfx || []).map((s) => ({
      label: s.name, insert: s.name, detail: 'звук',
      kind: 'sfx', boost: s.name === state.lastSfx ? 200 : 10,
    }));
  }

  function ambienceItems() {
    return (state.assets?.ambience || []).map((s) => ({
      label: s.name, insert: s.name, detail: 'амбиенс',
      kind: 'ambience', boost: s.name === state.lastAmb ? 200 : 10,
    }));
  }

  function movieItems() {
    const out = [];
    for (const v of state.assets?.videos || []) {
      out.push({ label: v.path || v.key, insert: v.path || v.key, detail: 'видео из игры', kind: 'movie' });
    }
    const seen = new Set(out.map((x) => x.label));
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (n.type === 'dir') walk(n.children);
        else if (n.kind === 'video' || /\.(webm|mp4|mkv|ogv|mov|avi|m4v)$/i.test(n.path || '')) {
          const rel = (n.path || '').replace(/^game\//, '');
          if (rel && !seen.has(rel)) {
            seen.add(rel);
            out.push({ label: rel, insert: rel, detail: 'видео проекта', kind: 'movie', boost: 40 });
          }
        }
      }
    };
    walk(state.project?.tree || []);
    return out;
  }

  function atlItems() {
    return ATL_ITEMS.slice();
  }

  function tagItems() {
    return TEXT_TAGS.slice();
  }

  function textVarItems() {
    return variableItems().map((v) => ({
      label: v.label, insert: v.label + ']', detail: v.detail, kind: 'var', boost: v.boost,
    }));
  }

  function pythonItems() {
    return uniq(ES_HELPERS.concat(PY_HELPERS, variableItems()));
  }

  function channelItems() {
    return CHANNELS.slice();
  }

  function stopArgItems() {
    return CHANNEL_STOP.slice();
  }

  function itemsFor(ctx) {
    switch (ctx.kind) {
      case 'statement': return statementItems();
      case 'transition': return transitionItems();
      case 'transform': return transformItems();
      case 'label': return labelItems();
      case 'screen': return screenItems();
      case 'scene':
      case 'show':
        return ctx.kind === 'show' ? showItems() : sceneItems();
      case 'hide': return hideItems();
      case 'channel': return channelItems();
      case 'music': return musicItems();
      case 'musicInner': return musicInnerItems(ctx.quote);
      case 'sfx': return sfxItems();
      case 'ambience': return ambienceItems();
      case 'movie': return movieItems();
      case 'atl': return atlItems();
      case 'tag': return tagItems();
      case 'var': return textVarItems();
      case 'python': return pythonItems();
      case 'stoparg': return stopArgItems();
      default: return [];
    }
  }

  /* --------------------------------------------------------- фильтр */

  function score(item, prefix) {
    const p = String(prefix || '').toLowerCase().trim();
    const hay = String(item._match || item.label || '').toLowerCase();
    if (!p) return item.boost || 0;
    if (hay === p) return 1200 + (item.boost || 0);
    if (hay.startsWith(p)) return 900 - (hay.length - p.length) * 0.05 + (item.boost || 0);
    const words = hay.split(/\s+/);
    if (words.some((w) => w.startsWith(p))) return 700 - (hay.length - p.length) * 0.04 + (item.boost || 0);
    const at = hay.indexOf(p);
    if (at >= 0) return 450 - at + (item.boost || 0);
    return -1;
  }

  function filteredItems(ctx) {
    const scored = [];
    for (const item of itemsFor(ctx)) {
      const s = score(item, ctx.prefix);
      if (s >= 0) scored.push({ item, s });
    }
    scored.sort((a, b) => b.s - a.s
      || String(a.item.label).length - String(b.item.label).length
      || String(a.item.label).localeCompare(String(b.item.label), 'ru'));
    return { total: scored.length, list: scored.slice(0, MAX_ITEMS).map((x) => x.item) };
  }

  /* --------------------------------------------------------- показ */

  function shouldShow(ctx, prefix, force) {
    if (force) return true;
    if (ctx.kind === 'tag' || ctx.kind === 'var') return true;
    if (String(prefix || '').length > 0) return true;
    if (ctx.arg && /\s$/.test(ED.lastChar)) return true;
    return false;
  }

  function refresh(force) {
    const ta = $('#editor');
    if (!ta) return;
    const ctx = detectContext(ta);
    if (!ctx || !shouldShow(ctx, ctx.prefix, force)) { close(); return; }
    const { total, list } = filteredItems(ctx);
    if (!list.length) { close(); return; }
    const key = ctx.kind + '|' + ctx.from + '|' + ctx.prefix;
    if (key !== ED.ctxKey) { ED.sel = 0; ED.ctxKey = key; }
    ED.ctx = ctx;
    ED.items = list;
    ED.sel = Math.max(0, Math.min(ED.sel, list.length - 1));
    if (total > list.length) ED.total = total; else ED.total = list.length;
    ED.open = true;
    render();
    position();
  }

  function render() {
    if (!ED.el) return;
    ED.el.classList.remove('hidden');
    ED.titleEl.textContent = ED.ctx?.title || 'Подсказки';
    ED.countEl.textContent = ED.total > ED.items.length
      ? `${ED.items.length} из ${ED.total}`
      : `${ED.items.length}`;
    ED.listEl.innerHTML = '';
    const p = ED.ctx?.prefix || '';
    ED.items.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = 'ec-item' + (i === ED.sel ? ' active' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', i === ED.sel ? 'true' : 'false');
      const ico = document.createElement('span');
      ico.className = 'ec-ico';
      ico.textContent = KIND_ICO[item.kind] || '·';
      const label = document.createElement('span');
      label.className = 'ec-label';
      label.innerHTML = markLabel(item.label, p);
      const detail = document.createElement('span');
      detail.className = 'ec-detail';
      detail.textContent = item.detail || '';
      row.append(ico, label, detail);
      row.addEventListener('mousedown', (e) => e.preventDefault());
      row.addEventListener('mouseenter', () => setActive(i));
      row.addEventListener('click', () => { setActive(i); accept(); });
      ED.listEl.appendChild(row);
    });
    const active = ED.listEl.children[ED.sel];
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function setActive(i) {
    if (!ED.listEl || !ED.items.length) return;
    ED.sel = Math.max(0, Math.min(i, ED.items.length - 1));
    Array.from(ED.listEl.children).forEach((row, n) => {
      row.classList.toggle('active', n === ED.sel);
      row.setAttribute('aria-selected', n === ED.sel ? 'true' : 'false');
    });
    ED.listEl.children[ED.sel]?.scrollIntoView({ block: 'nearest' });
  }

  function markLabel(label, prefix) {
    const text = String(label || '');
    const p = String(prefix || '').trim();
    if (!p) return esc(text);
    const i = text.toLowerCase().indexOf(p.toLowerCase());
    if (i < 0) {
      const word = p.split(/\s+/).pop();
      const wi = text.toLowerCase().indexOf(String(word).toLowerCase());
      if (wi < 0) return esc(text);
      return esc(text.slice(0, wi)) + '<mark>' + esc(text.slice(wi, wi + word.length))
        + '</mark>' + esc(text.slice(wi + word.length));
    }
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + p.length))
      + '</mark>' + esc(text.slice(i + p.length));
  }

  function charWidth(ta) {
    const cs = getComputedStyle(ta);
    const font = cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    if (ED.font !== font) {
      const canvas = charWidth.canvas || (charWidth.canvas = document.createElement('canvas'));
      const ctx = canvas.getContext('2d');
      ctx.font = font;
      ED.charW = ctx.measureText('M').width || 7.8;
      ED.font = font;
    }
    return ED.charW;
  }

  function position() {
    if (!ED.open || !ED.el) return;
    const ta = $('#editor');
    const cs = getComputedStyle(ta);
    const lineH = parseFloat(cs.lineHeight) || 20;
    const padL = parseFloat(cs.paddingLeft) || 20;
    const padT = parseFloat(cs.paddingTop) || 14;
    const rect = ta.getBoundingClientRect();
    const pos = ta.selectionStart;
    const ls = ta.value.lastIndexOf('\n', pos - 1) + 1;
    const col = visualCol(ta.value.slice(ls, pos));
    const line = lineNo(ta.value, pos);
    const x = rect.left + padL + col * charWidth(ta) - ta.scrollLeft;
    const y = rect.top + padT + (line - 1) * lineH - ta.scrollTop;

    ED.el.style.visibility = 'hidden';
    ED.el.classList.remove('hidden');
    const w = ED.el.offsetWidth || 440;
    const h = ED.el.offsetHeight || 320;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    let left = x;
    if (left + w > vw - 8) left = vw - w - 8;
    if (left < 8) left = 8;
    let top = y + lineH + 4;
    if (top + h > vh - 8 && y - h - 4 > 8) top = y - h - 4;
    if (top < 8) top = 8;
    ED.el.style.left = Math.round(left) + 'px';
    ED.el.style.top = Math.round(top) + 'px';
    ED.el.style.visibility = '';
  }

  function close() {
    if (!ED.open && ED.el?.classList.contains('hidden')) return;
    ED.open = false;
    ED.items = [];
    ED.ctx = null;
    ED.ctxKey = '';
    ED.el?.classList.add('hidden');
  }

  function accept() {
    const ta = $('#editor');
    const ctx = ED.ctx;
    const item = ED.items[ED.sel];
    if (!ta || !ctx || !item) return;
    let insert = item.insert != null ? item.insert : item.label;
    let caret = insert.length;
    const marker = insert.indexOf('$0');
    if (marker >= 0) {
      insert = insert.slice(0, marker) + insert.slice(marker + 2);
      caret = marker;
    }
    ta.setRangeText(insert, ctx.from, ta.selectionEnd, 'end');
    caretTo(ta, ctx.from + caret);
    close();
    dispatchInput(ta);
  }

  /* --------------------------------------------------------- отступы */

  const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
  const CLOSERS = new Set([')', ']', '}', '"', "'"]);

  function handleAutoPair(e, ta) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const ch = e.key;
    const word = /[\wА-Яа-яЁё]/;

    if (PAIRS[ch]) {
      const next = value[start] || '';
      // Закрывающий символ уже стоит под курсором — просто перешагиваем.
      if (start === end && next === PAIRS[ch]) {
        e.preventDefault();
        caretTo(ta, start + 1);
        return true;
      }
      // Не автозакрываем кавычку внутри слова (don't, «слово"слово»).
      if ((ch === "'" || ch === '"')
          && start === end
          && word.test(value[start - 1] || '')
          && word.test(next)) {
        return false;
      }
      // Не вставляем закрывающую скобку прямо перед словом.
      if (start === end && next && word.test(next) && ch !== '{') return false;

      e.preventDefault();
      const selected = value.slice(start, end);
      const close = PAIRS[ch];
      ta.setRangeText(ch + selected + close, start, end, 'end');
      ta.setSelectionRange(start + 1, start + 1 + selected.length);
      dispatchInput(ta);
      return true;
    }

    if (CLOSERS.has(ch) && start === end && value[start] === ch
        && value[start - 1] !== '\\') {
      e.preventDefault();
      caretTo(ta, start + 1);
      return true;
    }

    if (e.key === 'Backspace' && start === end && start > 0) {
      const before = value[start - 1];
      const after = value[start] || '';
      // Пустая пара () [] {} "" '' — удаляем обе половины.
      if (PAIRS[before] && PAIRS[before] === after) {
        e.preventDefault();
        ta.setRangeText('', start - 1, start + 1, 'end');
        caretTo(ta, start - 1);
        dispatchInput(ta);
        return true;
      }
      // Backspace внутри ведущих пробелов — шаг до предыдущего таб-стопа.
      const ls = lineStartAt(value, start);
      const leading = value.slice(ls, start);
      if (/^ +$/.test(leading)) {
        const remove = ((leading.length - 1) % TAB_STOP) + 1;
        e.preventDefault();
        ta.setRangeText('', start - remove, start, 'end');
        caretTo(ta, start - remove);
        dispatchInput(ta);
        return true;
      }
    }
    return false;
  }

  function selectLine(ta) {
    const value = ta.value;
    const ls = lineStartAt(value, ta.selectionStart);
    let le = lineEndAt(value, ta.selectionEnd);
    if (le < value.length) le += 1;
    ta.setSelectionRange(ls, le);
    dispatchInput(ta);
  }

  function goToLinePrompt() {
    const ta = $('#editor');
    if (!ta || !activeFile()) return;
    const total = ta.value.split('\n').length;
    const run = (raw) => {
      const n = parseInt(String(raw || '').trim(), 10);
      if (Number.isFinite(n)) gotoLine(n);
    };
    if (typeof openModal !== 'function') {
      const v = window.prompt(`Перейти к строке (1–${total}):`, '');
      if (v != null) run(v);
      return;
    }
    const modal = openModal(
      'Перейти к строке',
      `<div class="modal-note">Файл: <b>${esc(activeFile()?.path || '')}</b> · всего строк: ${total}</div>
       <input id="gotoLineInput" class="modal-input" type="number" min="1" max="${total}"
              placeholder="Номер строки" spellcheck="false">`,
      [
        { label: 'Перейти', primary: true, onClick: () => {
          run(modal.querySelector('#gotoLineInput')?.value);
          return true;
        } },
        { label: 'Отмена', close: true },
      ],
    );
    const inp = modal.querySelector('#gotoLineInput');
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        run(inp.value);
        closeModal();
      }
    });
    setTimeout(() => inp?.select(), 70);
  }

  function indentChunk(chunk, outdent) {
    const lines = chunk.split('\n');
    if (!outdent) {
      return lines.map((l) => (l.length ? INDENT + l : l)).join('\n');
    }
    return lines.map((l) => l.replace(/^\t/, '').replace(/^ {1,4}/, '')).join('\n');
  }

  function handleTab(e, ta) {
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;

    if (start !== end) {
      const ls = lineStartAt(value, start);
      let le = lineEndAt(value, end);
      if (end > start && end === lineStartAt(value, end)) le = end - 1;
      const chunk = value.slice(ls, le);
      const shifted = indentChunk(chunk, e.shiftKey);
      ta.setRangeText(shifted, ls, le, 'end');
      ta.setSelectionRange(ls, ls + shifted.length);
      dispatchInput(ta);
      return;
    }

    const ls = lineStartAt(value, start);
    const le = lineEndAt(value, start);
    const line = value.slice(ls, le);
    const before = value.slice(ls, start);

    if (e.shiftKey) {
      const shifted = indentChunk(line, true);
      const delta = line.length - shifted.length;
      ta.setRangeText(shifted, ls, le, 'end');
      caretTo(ta, Math.max(ls, start - delta));
    } else if (/^[ \t]*$/.test(before)) {
      const col = visualCol(before);
      const n = TAB_STOP - (col % TAB_STOP) || TAB_STOP;
      ta.setRangeText(' '.repeat(n), start, start, 'end');
    } else {
      ta.setRangeText(INDENT, start, start, 'end');
    }
    dispatchInput(ta);
  }

  function handleEnter(e, ta) {
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const ls = lineStartAt(value, start);
    const line = value.slice(ls, start);
    const indent = (line.match(/^[ \t]*/) || [''])[0];
    const trimmed = line.trim();

    if (start === end && !trimmed && indent) {
      e.preventDefault();
      const dedented = indent.replace(/ {1,4}$/, '').replace(/\t$/, '');
      ta.setRangeText('\n' + dedented, start, end, 'end');
      dispatchInput(ta);
      return true;
    }
    if (!trimmed && !indent) return false;

    const extra = trimmed.endsWith(':') && !trimmed.startsWith('#') ? INDENT : '';
    e.preventDefault();
    ta.setRangeText('\n' + indent + extra, start, end, 'end');
    dispatchInput(ta);
    scrollCaret(ta);
    return true;
  }

  function scrollCaret(ta) {
    const line = lineNo(ta.value, ta.selectionStart);
    const top = (line - 1) * 20;
    if (top < ta.scrollTop) ta.scrollTop = Math.max(0, top - 20);
    else if (top + 40 > ta.scrollTop + ta.clientHeight) ta.scrollTop = top - ta.clientHeight + 40;
  }

  function toggleComment(ta) {
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const ls = lineStartAt(value, start);
    let le = lineEndAt(value, end);
    const chunk = value.slice(ls, le);
    const lines = chunk.split('\n');
    const nonEmpty = lines.filter((l) => l.trim());
    if (!nonEmpty.length) return;
    const allCommented = nonEmpty.every((l) => /^\s*#/.test(l));
    const out = lines.map((l) => {
      if (!l.trim()) return l;
      if (allCommented) return l.replace(/^(\s*)#\s?/, '$1');
      return l.replace(/^(\s*)/, '$1# ');
    }).join('\n');
    ta.setRangeText(out, ls, le, 'select');
    ta.setSelectionRange(ls, ls + out.length);
    dispatchInput(ta);
  }

  function currentLineRange(value, start, end) {
    const ls = lineStartAt(value, start);
    const le = lineEndAt(value, end);
    return { ls, le };
  }

  function duplicateLines(ta) {
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    let { ls, le } = currentLineRange(value, start, end);
    if (end > start && end === lineStartAt(value, end)) le = end - 1;
    const chunk = value.slice(ls, le);
    const col = start - ls;
    ta.setRangeText('\n' + chunk, le, le, 'end');
    caretTo(ta, le + 1 + col);
    dispatchInput(ta);
  }

  function deleteLines(ta) {
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    let ls = lineStartAt(value, start);
    let le = lineEndAt(value, end);
    if (le < value.length) le += 1;
    else if (ls > 0) ls -= 1;
    ta.setRangeText('', ls, le, 'end');
    caretTo(ta, Math.min(ls, ta.value.length));
    dispatchInput(ta);
  }

  function moveLines(ta, dir) {
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lines = value.split('\n');
    const first = lineNo(value, start) - 1;
    let last = lineNo(value, end) - 1;
    if (end === lineStartAt(value, end) && end > start) last = Math.max(first, last - 1);
    if (dir < 0 && first === 0) return;
    if (dir > 0 && last >= lines.length - 1) return;

    const block = lines.slice(first, last + 1);
    const startCol = start - lineStartAt(value, start);
    const endCol = end - lineStartAt(value, end);
    if (dir < 0) {
      const prev = lines[first - 1];
      lines.splice(first - 1, block.length + 1, ...block, prev);
    } else {
      const next = lines[last + 1];
      lines.splice(first, block.length + 1, next, ...block);
    }
    const newFirst = first + dir;
    const newValue = lines.join('\n');
    ta.value = newValue;
    const newStart = lineOffset(lines, newFirst) + Math.min(startCol, lines[newFirst].length);
    const newEnd = lineOffset(lines, newFirst + block.length - 1) + Math.min(endCol, lines[newFirst + block.length - 1].length);
    ta.setSelectionRange(newStart, Math.max(newStart, newEnd));
    dispatchInput(ta);
    scrollCaret(ta);
  }

  function lineOffset(lines, index) {
    let n = 0;
    for (let i = 0; i < index; i++) n += lines[i].length + 1;
    return n;
  }

  /* --------------------------------------------------------- чип-подсказка */

  function describe(ta) {
    if (!activeFile()) return null;
    const { before } = lineInfo(ta);
    const syn = scanLine(before);
    if (syn.q) {
      const ctx = detectContext(ta);
      if (ctx?.kind === 'tag') return ['ctx-text', 'Текст Ren\'Py', '{b} · {color} · {w}'];
      if (ctx?.kind === 'var') return ['ctx-text', 'Переменная', '[имя] внутри текста'];
      return ['ctx-text', 'Диалог', '{теги} и [переменные]'];
    }
    const ctx = detectContext(ta);
    if (!ctx) return ['', 'Ren\'Py', 'Ctrl+Space — подсказки'];
    const map = {
      statement: ['', 'Ren\'Py', 'команды · персонажи'],
      transition: ['ctx-transition', 'Переход', 'dissolve · fade · vpunch'],
      transform: ['ctx-scene', 'Трансформация', 'center · left · своя'],
      scene: ['ctx-scene', 'Сцена и фон', 'bg · cg · изображения'],
      show: ['ctx-scene', 'Спрайт', 'имя · at · with'],
      hide: ['ctx-scene', 'Скрыть', 'тег спрайта'],
      channel: ['ctx-audio', 'Канал', 'music · sound · movie'],
      stoparg: ['ctx-audio', 'Остановка', 'fadeout 1.0'],
      music: ['ctx-audio', 'Музыка', 'music_list["ключ"]'],
      musicInner: ['ctx-audio', 'Ключ музыки', 'music_list[…]'],
      sfx: ['ctx-audio', 'Звук', 'sfx_*'],
      ambience: ['ctx-audio', 'Амбиенс', 'ambience_*'],
      movie: ['ctx-audio', 'Видео', 'video/*.webm'],
      label: ['ctx-label', 'Метка', 'jump · call'],
      atl: ['ctx-atl', 'ATL-анимация', 'linear · ease · repeat'],
      tag: ['ctx-text', 'Текст Ren\'Py', '{b} · {color} · {w}'],
      var: ['ctx-text', 'Переменная', '[имя] внутри текста'],
      python: ['ctx-python', 'Python', 'renpy.* · Movie(…)'],
    };
    const d = map[ctx.kind] || ['', 'Ren\'Py', 'Ctrl+Space — подсказки'];
    return d;
  }

  function updateChip() {
    if (!ED.chip) return;
    const ta = $('#editor');
    const d = ta ? describe(ta) : null;
    if (!d) { ED.chip.classList.add('hidden'); return; }
    ED.chip.classList.remove('hidden');
    ED.chip.className = 'ctx-chip ' + (d[0] || '');
    $('#ctxChipTitle').textContent = d[1];
    $('#ctxChipHint').textContent = d[2];
  }

  /* --------------------------------------------------------- события */

  function onInput(e) {
    ED.lastChar = e?.data || '';
    if (ED.skipInput) {
      ED.skipInput = false;
      updateChip();
      return;
    }
    updateChip();
    refresh(false);
  }

  function onKeydown(e, ta) {
    if (!activeFile()) return false;
    if (e.isComposing || e.keyCode === 229) return false;
    const mod = e.ctrlKey || e.metaKey;

    if (ED.open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((ED.sel + 1) % ED.items.length);
        return true;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((ED.sel - 1 + ED.items.length) % ED.items.length);
        return true;
      }
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault();
        const step = e.key === 'PageDown' ? 8 : -8;
        setActive(Math.max(0, Math.min(ED.items.length - 1, ED.sel + step)));
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        if (e.key === 'Enter' && (e.shiftKey || e.altKey)) { close(); return false; }
        if (e.key === 'Tab' && e.shiftKey) { close(); handleTab(e, ta); return true; }
        e.preventDefault();
        accept();
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return true;
      }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) close();
    }

    if (mod && e.code === 'Space') {
      e.preventDefault();
      refresh(true);
      return true;
    }
    if (mod && !e.altKey && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      goToLinePrompt();
      return true;
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      selectLine(ta);
      return true;
    }
    if (handleAutoPair(e, ta)) return true;
    if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      handleTab(e, ta);
      return true;
    }
    if (e.key === 'Enter') return handleEnter(e, ta);
    if (mod && (e.key === '/' || e.code === 'Slash')) {
      e.preventDefault();
      toggleComment(ta);
      return true;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      duplicateLines(ta);
      return true;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      deleteLines(ta);
      return true;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveLines(ta, e.key === 'ArrowUp' ? -1 : 1);
      return true;
    }
    return false;
  }

  function onEditorRefresh() {
    updateChip();
    if (ED.open) position();
  }

  function init() {
    if (ED.bound) return;
    ED.el = document.getElementById('editorComplete');
    if (!ED.el) return;
    ED.listEl = document.getElementById('ecList');
    ED.titleEl = document.getElementById('ecTitle');
    ED.countEl = document.getElementById('ecCount');
    ED.chip = document.getElementById('ctxChip');
    const ta = document.getElementById('editor');
    if (!ta) return;
    ED.bound = true;

    ta.addEventListener('input', onInput);
    ta.addEventListener('keyup', () => { if (!ED.open) updateChip(); });
    ta.addEventListener('click', () => { close(); updateChip(); });
    ta.addEventListener('select', () => { if (!ED.open) updateChip(); });
    ta.addEventListener('scroll', () => { if (ED.open) position(); });
    ta.addEventListener('blur', () => { setTimeout(() => close(), 100); });

    ED.chip?.addEventListener('mousedown', (e) => e.preventDefault());
    ED.chip?.addEventListener('click', () => {
      ta.focus();
      refresh(true);
    });

    document.addEventListener('mousedown', (e) => {
      if (!ED.open) return;
      if (ED.el.contains(e.target) || e.target === ta) return;
      close();
    });
    window.addEventListener('resize', () => { if (ED.open) position(); });
    updateChip();
  }

  window.EditorAssist = {
    init, close, onKeydown, onInput, onEditorRefresh, updateChip,
    _debug: { ED, detectContext, refresh, accept, filteredItems, itemsFor },
  };

  init();
})();
