(() => {
  const $ = id => document.getElementById(id);

  // 画面固定：iOS 不认 user-scalable=no，所以再拦一次捏合手势；并且不允许选中文字（输入框除外）
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(t =>
    document.addEventListener(t, e => e.preventDefault()));
  document.addEventListener('touchmove', e => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('selectstart', e => {
    const n = e.target && e.target.nodeType === 3 ? e.target.parentElement : e.target;
    if (!n || !/^(INPUT|TEXTAREA)$/.test(n.tagName)) e.preventDefault();
  });
  const MODES = {
    1: '写拼音',
    2: '写彝文',
    3: '彝文选意思',
    4: '意思选彝文',
  };
  let courses = [], words = [], qs = [], idx = 0, lastSel = null;
  let infinite = false, curModes = [], infMode = false;
  let staticMode = false, staticData = null;
  const player = new Audio();
  const ICON = '<i class="fa-solid fa-volume-high"></i>';

  function play(url) { player.pause(); player.src = url; player.play().catch(() => {}); }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function show(id) {
    ['home', 'quiz', 'done', 'list'].forEach(s => $(s).hidden = s !== id);
    window.scrollTo(0, 0);
    if (id === 'home') { updateResume(); renderCourses(selCourses()); updateNb(); }
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ---------- 生词本（localStorage） ---------- */
  const NKEY = 'yi_notebook', NB_ID = -1;
  let notebook = [];
  function loadNb() {
    try { const a = JSON.parse(localStorage.getItem(NKEY)); notebook = Array.isArray(a) ? a : []; }
    catch (e) { notebook = []; }
  }
  function saveNb() { try { localStorage.setItem(NKEY, JSON.stringify(notebook)); } catch (e) {} }
  const wkey = w => [w.yi, w.pron, w.meaning].join('\u0001');
  const inNb = w => notebook.some(x => wkey(x) === wkey(w));
  function updateNb() {
    const n = `(${notebook.length})`;
    $('nbCount').textContent = n;
    $('nbQCount').textContent = n;
    const q = qs[idx];
    $('nbAddIcon').className = (q && inNb(q.w)) ? 'fa-solid fa-bookmark' : 'fa-regular fa-bookmark';
  }
  function addNb(w) {
    if (inNb(w)) return;   // 已有同一个词：不添加，也不提示
    notebook.push({ yi: w.yi, pron: w.pron, meaning: w.meaning, hint: w.hint || '', audio: w.audio || null });
    saveNb(); updateNb();
  }
  function delNb(i) { notebook.splice(i, 1); saveNb(); updateNb(); }

  /* ---------- 数据来源：静态 data / 后端 API，统一成同一种格式 ---------- */
  // 兼容的 data 格式（static/data.js 里的 window.YI_DATA，或 static/data.json）：
  //   { courses:[{id, book, title, sort_weight, words?:[...] }], words?:[{course_id, seq, yi, pron|pronunciation, audio, hint, meaning}] }
  // 单词可以写在各课程的 words 里，也可以放在顶层 words 里，两处都有也行。
  const nz = (a, b) => (a != null ? a : b);
  function normalizeData(d) {
    if (!d || !Array.isArray(d.courses)) return null;
    const ws = [];
    const add = (w, cid, i) => ws.push({
      course_id: nz(w.course_id, cid), seq: nz(w.seq, i + 1),
      yi: nz(w.yi, ''), pron: nz(w.pron, nz(w.pronunciation, '')),
      audio: w.audio || null, hint: nz(w.hint, ''), meaning: nz(w.meaning, ''),
    });
    d.courses.forEach(c => (c.words || []).forEach((w, i) => add(w, c.id, i)));
    (Array.isArray(d.words) ? d.words : []).forEach((w, i) => add(w, w.course_id, i));
    const cnt = {};
    ws.forEach(w => { cnt[w.course_id] = (cnt[w.course_id] || 0) + 1; });
    const cs = d.courses
      .map(c => ({ id: c.id, book: c.book || '', title: c.title || '', sort_weight: c.sort_weight || 0, word_count: cnt[c.id] || 0 }))
      .filter(c => c.word_count > 0);
    return { courses: cs, words: ws };   // 课程顺序即 data 中的顺序（打包时已按排序权重排好）
  }
  async function loadSource() {
    let d = window.YI_DATA || null;                       // 1) static/data.js（file:// 打开也能用）
    if (!d) {                                             // 2) static/data.json
      try { const r = await fetch('static/data.json', { cache: 'no-cache' }); if (r.ok) d = await r.json(); } catch (e) {}
    }
    const nd = normalizeData(d);
    if (nd) { staticMode = true; staticData = nd; courses = nd.courses; return; }
    try { courses = await (await fetch('api/courses')).json(); }   // 3) 后端
    catch (e) { courses = []; }
    if (!Array.isArray(courses)) courses = [];
  }
  async function fetchWords(ids) {
    if (staticMode) {
      const order = new Map(courses.map((c, i) => [c.id, i]));
      return staticData.words
        .filter(w => ids.includes(w.course_id) && order.has(w.course_id))
        .sort((a, b) => order.get(a.course_id) - order.get(b.course_id) || a.seq - b.seq)
        .map(w => ({ ...w }));
    }
    return await (await fetch('api/words?courses=' + ids.join(','))).json();
  }
  const allCourses = () => (notebook.length && !staticMode)
    ? [{ id: NB_ID, book: '生词本', title: '', word_count: notebook.length }, ...courses]
    : courses;
  const norm = s => (s || '').normalize('NFC').replace(/\s+/g, '').toLowerCase();

  /* ---------- 首页 ---------- */
  function selCourses() { return [...document.querySelectorAll('#courseList input:checked')].map(i => +i.value); }
  function selModes() { return [...document.querySelectorAll('#modeList input:checked')].map(i => +i.value); }

  function wordCount() {
    const cs = selCourses();
    return allCourses().filter(c => cs.includes(c.id)).reduce((s, c) => s + c.word_count, 0);
  }
  function persist() {
    localStorage.setItem('yi_sel', JSON.stringify({ c: selCourses(), m: selModes() }));
  }
  // 生词表入口：只选了一门课，或长按了某门课时出现
  let longTarget = null;
  const courseName = c => [c.book, c.title].filter(Boolean).join(' ') || ('课程' + c.id);
  function viewTarget() {
    if (longTarget != null) return longTarget;
    const cs = selCourses();
    return cs.length === 1 ? cs[0] : null;
  }
  function updateView() {
    $('viewWords').hidden = viewTarget() == null;
    document.querySelectorAll('#courseList .card').forEach(c =>
      c.classList.toggle('pick', longTarget != null && +c.dataset.cid === longTarget));
  }
  function bindLong(lab, id) {
    let timer = null, fired = false, sx = 0, sy = 0;
    const clear = () => { clearTimeout(timer); timer = null; };
    lab.addEventListener('pointerdown', e => {
      fired = false; sx = e.clientX; sy = e.clientY; clear();
      timer = setTimeout(() => {
        fired = true; longTarget = id; updateView();
        if (navigator.vibrate) navigator.vibrate(20);
      }, 500);
    });
    lab.addEventListener('pointermove', e => {
      if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) clear();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => lab.addEventListener(t, clear));
    lab.addEventListener('click', e => { if (fired) { e.preventDefault(); fired = false; } });
    lab.addEventListener('contextmenu', e => e.preventDefault());
  }

  function updateInfo() {
    const cs = selCourses();
    $('info').textContent = cs.length ? `${wordCount()} 词` : '';
    $('start').disabled = !cs.length;
    $('noCourses').hidden = !cs.length;
    $('dlCourses').hidden = staticMode || !cs.some(id => id > 0);
    updateView();
    persist();
  }

  function showList(title, ws, deletable) {
    $('listTitle').textContent = title;
    const g = $('wordGrid');
    const top = g.scrollTop;
    g.innerHTML = '';
    g.classList.toggle('deletable', deletable);
    if (!ws.length) g.appendChild(el('div', 'empty', deletable ? '生词本是空的' : '这门课还没有单词'));
    ws.forEach((w, i) => {
      g.appendChild(el('div', 'wn', i + 1));
      g.appendChild(el('div', 'wy yi', w.yi));
      const p = el('div', 'wp');
      p.appendChild(el('span', 't', w.pron));
      if (w.audio) {
        const b = el('button', 'mini');
        b.innerHTML = ICON;
        b.type = 'button';
        b.setAttribute('aria-label', '播放读音');
        b.onclick = () => play(w.audio);
        p.appendChild(b);
      }
      g.appendChild(p);
      g.appendChild(el('div', 'wm', w.meaning));
      if (deletable) {
        const d = el('div', 'wd');
        const x = el('button', 'mini del');
        x.type = 'button';
        x.innerHTML = '<i class="fa-solid fa-xmark"></i>';
        x.setAttribute('aria-label', '从生词本删除');
        x.onclick = () => { delNb(i); showList(title, notebook, true); };
        d.appendChild(x);
        g.appendChild(d);
      }
    });
    g.scrollTop = top;
  }
  async function openList(id) {
    const g = $('wordGrid');
    show('list');
    g.scrollTop = 0;
    if (id === NB_ID) { showList('生词本', notebook, true); return; }
    const c = allCourses().find(x => x.id === id);
    const title = c ? courseName(c) : '';
    g.innerHTML = '';
    g.classList.remove('deletable');
    $('listTitle').textContent = title;
    const ws = await fetchWords([id]);
    showList(title, ws, false);
  }
  function updateModal() {
    const ms = selModes(), n = wordCount();
    $('mInfo').textContent = ms.length ? '' : '请至少选一种题型';
    $('mFinite').textContent = `${n * ms.length} 题`;
    $('mode').classList.toggle('right', infMode);
    $('mFinite').classList.toggle('on', !infMode);
    $('mInfLabel').classList.toggle('on', infMode);
    $('mGo').disabled = !ms.length;
    persist();
  }

  function renderCourses(sel) {
    const cbox = $('courseList');
    const keep = cbox.scrollTop;
    cbox.innerHTML = '';
    const list = allCourses();
    if (!list.length) cbox.appendChild(el('div', 'info', '还没有课程'));
    list.forEach(c => {
      const card = el('div', 'card check');
      card.dataset.cid = c.id;
      const lab = el('label');
      bindLong(lab, c.id);
      const cb = el('input'); cb.type = 'checkbox'; cb.value = c.id;
      cb.checked = sel.includes(c.id);
      cb.onchange = () => { longTarget = null; updateInfo(); };
      lab.appendChild(cb);
      const name = el('span');
      if (c.book) name.appendChild(el('span', 'bk', c.book));
      name.appendChild(document.createTextNode(c.title || (c.book ? '' : '课程' + c.id)));
      lab.appendChild(name);
      lab.appendChild(el('small', null, c.word_count + '词'));
      card.appendChild(lab);
      cbox.appendChild(card);
    });
    if (longTarget != null && !list.some(c => c.id === longTarget)) longTarget = null;
    updateInfo();
    cbox.scrollTop = keep;
  }

  async function init() {
    await loadSource();
    if (staticMode) document.body.classList.add('static'); else loadNb();
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('yi_sel') || '{}'); } catch (e) {}
    const mbox = $('modeList');
    Object.keys(MODES).forEach(k => {
      const card = el('div', 'card check');
      const lab = el('label');
      const cb = el('input'); cb.type = 'checkbox'; cb.value = k;
      cb.checked = saved.m ? saved.m.includes(+k) : true;
      cb.onchange = updateModal;
      lab.appendChild(cb);
      lab.appendChild(el('span', null, `(${k}) ${MODES[k]}`));
      card.appendChild(lab);
      mbox.appendChild(card);
    });
    $('allCourses').onclick = () => { longTarget = null; document.querySelectorAll('#courseList input').forEach(i => i.checked = true); updateInfo(); };
    $('noCourses').onclick = () => { longTarget = null; document.querySelectorAll('#courseList input').forEach(i => i.checked = false); updateInfo(); };
    $('start').onclick = () => { infMode = false; updateModal(); $('modal').hidden = false; };
    $('mFinite').onclick = () => { infMode = false; updateModal(); };
    $('mInfLabel').onclick = () => { infMode = true; updateModal(); };
    $('mCancel').onclick = () => { $('modal').hidden = true; };
    $('modal').onclick = e => { if (e.target === $('modal')) $('modal').hidden = true; };
    $('mGo').onclick = start;
    $('resume').onclick = resume;
    $('viewWords').onclick = () => { const t = viewTarget(); if (t != null) openList(t); };
    $('listBack').onclick = () => { player.pause(); show('home'); };
    $('quit').onclick = () => { player.pause(); flush(); active = false; show('home'); };
    $('back').onclick = () => show('home');
    $('again').onclick = () => build(lastSel.modes);
    $('prev').onclick = () => { if (idx > 0) { idx--; render(); } };
    $('next').onclick = next;
    $('dlCourses').onclick = () => {
      const ids = selCourses().filter(id => id > 0);
      if (!ids.length) return;
      const a = document.createElement('a');
      a.href = 'api/download?courses=' + ids.join(',');
      a.download = 'yi-vocab.zip';
      document.body.appendChild(a); a.click(); a.remove();
    };
    $('nbHome').onclick = () => openList(NB_ID);
    $('nbAdd').onclick = () => { const q = qs[idx]; if (q) addNb(q.w); };
    renderCourses(saved.c || []);
    updateResume();
    updateNb();
  }

  /* ---------- 进度同步（localStorage） ---------- */
  const SKEY = 'yi_session';
  let active = false, saveTimer = null;
  const optText = (q, x) => q.m === 4 ? (x.pron ? `${x.yi}（${x.pron}）` : x.yi) : x.meaning;

  function snapshot(slim) {
    return JSON.stringify({
      v: 1, inf: infinite, modes: curModes, words, idx,
      qs: qs.map(q => {
        let s = q.st;
        if (slim) { s = Object.assign({}, q.st); delete s.img; }   // 空间不够时丢掉手写笔迹
        return { m: q.m, wi: q.w._i, o: q.opts ? q.opts.map(o => [o.wi, o.ok ? 1 : 0]) : undefined, s };
      }),
    });
  }
  function save() {
    try { localStorage.setItem(SKEY, snapshot(false)); }
    catch (e) { try { localStorage.setItem(SKEY, snapshot(true)); } catch (e2) {} }
  }
  function scheduleSave() {
    if (!active) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; if (active) save(); }, 120);
  }
  function flush() { clearTimeout(saveTimer); saveTimer = null; if (active) save(); }
  function clearSession() {
    active = false; clearTimeout(saveTimer); saveTimer = null;
    try { localStorage.removeItem(SKEY); } catch (e) {}
  }
  function hasSession() { try { return !!localStorage.getItem(SKEY); } catch (e) { return false; } }
  function updateResume() { $('resume').hidden = !hasSession(); }
  function resume() {
    try {
      const d = JSON.parse(localStorage.getItem(SKEY));
      if (!d || d.v !== 1 || !d.qs || !d.qs.length) throw new Error('bad');
      words = d.words; words.forEach((w, i) => { w._i = i; });
      curModes = d.modes; infinite = !!d.inf;
      qs = d.qs.map(s => {
        const q = { m: s.m, w: words[s.wi], st: s.s || {} };
        if (s.o) q.opts = s.o.map(([wi, ok]) => { const x = words[wi]; return { text: optText(q, x), ok: !!ok, audio: x.audio, wi }; });
        return q;
      });
      if (qs.some(q => !q.w)) throw new Error('bad');
      idx = Math.min(Math.max(0, d.idx | 0), qs.length - 1);
      lastSel = { modes: curModes };
      active = true;
      show('quiz');
      render();
    } catch (e) {
      clearSession(); updateResume();
    }
  }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  /* ---------- 出题 ---------- */
  async function start() {
    const cs = selCourses(), ms = selModes();
    $('mGo').disabled = true;
    try {
      const ids = cs.filter(id => id !== NB_ID);
      words = ids.length ? await fetchWords(ids) : [];
      if (cs.includes(NB_ID)) words = words.concat(notebook.map(w => ({ ...w })));
    } finally { $('mGo').disabled = false; }
    words.forEach((w, i) => { w._i = i; });
    $('modal').hidden = true;
    lastSel = { modes: ms };
    build(ms, infMode);
  }
  // 无限模式：每题从「词 × 题型」里纯随机抽一个，不去重
  function randQ() {
    return {
      m: curModes[Math.floor(Math.random() * curModes.length)],
      w: words[Math.floor(Math.random() * words.length)],
      st: {},
    };
  }
  function build(ms, inf = false) {
    infinite = inf; curModes = ms;
    qs = [];
    if (inf) {
      if (words.length && ms.length) qs.push(randQ());
    } else {
      words.forEach(w => ms.forEach(m => qs.push({ m, w, st: {} })));
      shuffle(qs);
    }
    idx = 0;
    if (!qs.length) return;
    active = true;
    show('quiz');
    render();
  }
  function next() {
    if (infinite && idx === qs.length - 1) qs.push(randQ());
    if (idx < qs.length - 1) { idx++; render(); }
    else { player.pause(); clearSession(); show('done'); }
  }

  /* ---------- 错题重出 / 半对重出 ---------- */
  // where='tail'：有限模式放到题目列表末尾；无限模式随机补在随后 5–10 题之内；where='next'：直接放在下一题。
  // 每一次答错（包括重出的题再答错）都会再重出一份：同一个词、同一种题型、全新的状态；
  // 同一份题只会触发一次（st.req）。记录都在 st 里，会随进度保存。
  function requeue(q, where) {
    if (q.st.req) return;
    const pos = qs.indexOf(q);
    if (pos < 0) return;
    q.st.req = true;
    const c = { m: q.m, w: q.w, st: {} };
    if (where === 'next') qs.splice(pos + 1, 0, c);
    else if (infinite) {
      const at = pos + 5 + Math.floor(Math.random() * 6);   // 随后第 5～10 题
      while (qs.length < at) qs.push(randQ());               // 还没生成到那里就先随机生成
      qs.splice(at, 0, c);
    } else qs.push(c);
    updateNav();
    scheduleSave();
  }
  function updateNav() {
    $('progress').textContent = `${idx + 1} / ${infinite ? '∞' : qs.length}`;
    $('next').textContent = (!infinite && idx === qs.length - 1) ? '完成' : '下一题';
  }
  // 只差一个字母（替换 / 多一个 / 少一个）
  function oneOff(a, b) {
    if (a === b) return false;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    if (la === lb) {
      let d = 0;
      for (let i = 0; i < la; i++) if (a[i] !== b[i] && ++d > 1) return false;
      return d === 1;
    }
    const [s, l] = la < lb ? [a, b] : [b, a];
    let i = 0;
    while (i < s.length && s[i] === l[i]) i++;
    return s.slice(i) === l.slice(i + 1);
  }

  function makeOpts(q) {
    const w = q.w;
    const wantYi = q.m === 4;
    const text = x => wantYi ? (x.pron ? `${x.yi}（${x.pron}）` : x.yi) : x.meaning;
    const correct = text(w);
    const seen = new Set([correct]);
    const pool = [];
    // 错误答案不能为空、不能包含正确答案，也不能被正确答案包含
    const clash = t => !t || t.includes(correct) || correct.includes(t);
    shuffle(words.slice()).forEach(x => {
      if (pool.length >= 3) return;
      const t = text(x);
      if (seen.has(t) || clash(t)) return;
      seen.add(t); pool.push(x);
    });
    const opts = [{ text: correct, ok: true, audio: w.audio, wi: w._i }, ...pool.map(x => ({ text: text(x), ok: false, audio: x.audio, wi: x._i }))];
    return shuffle(opts);
  }

  /* ---------- 渲染 ---------- */
  function speaker(url) {
    const b = el('button', 'spk');
    b.innerHTML = ICON;
    b.type = 'button';
    b.setAttribute('aria-label', '播放读音');
    b.onclick = () => play(url);
    return b;
  }
  function titleBox(w, p) {
    const box = el('div', 'title');
    if (p.yi) box.appendChild(el('div', 'big yi', w.yi));
    if (p.pron) box.appendChild(el('div', p.yi ? 'mid' : 'big', w.pron));
    if (p.meaning) box.appendChild(el('div', p.yi || p.pron ? 'mid' : 'big', w.meaning));
    if (p.hint && w.hint) box.appendChild(el('div', 'sub', w.hint));
    if (p.spk && w.audio) box.appendChild(speaker(w.audio));
    return box;
  }

  function render() {
    player.pause();
    const q = qs[idx];
    updateNav();
    $('prev').disabled = idx === 0;
    $('next').disabled = !q.st.done;
    updateNb();
    const b = $('qbody');
    b.innerHTML = '';
    ({ 1: r1, 2: r3, 3: r2, 4: r4 })[q.m](b, q);
    scheduleSave();
  }

  // (1) 给彝语写读音
  function r1(b, q) {
    const w = q.w;
    b.appendChild(titleBox(w, { yi: 1, hint: 1, spk: 1 }));
    const row = el('div', 'ans');
    const inp = el('input'); inp.type = 'text'; inp.placeholder = '读音';
    inp.autocapitalize = 'off'; inp.autocomplete = 'off'; inp.spellcheck = false;
    const btn = el('button', 'btn', '提交'); btn.type = 'button';
    row.append(inp, btn);
    const res = el('div');
    b.append(row, res);
    const showRes = () => {
      inp.value = q.st.val; inp.disabled = true; btn.hidden = true;
      res.className = 'res ' + (q.st.right ? 'ok' : q.st.half ? 'half' : 'bad');
      res.textContent = q.st.right ? `正确　${w.pron}　${w.meaning}` : `正确读音：${w.pron}　${w.meaning}`;
    };
    const submit = () => {
      if (q.st.done || !inp.value.trim()) return;
      q.st.done = true; q.st.val = inp.value;
      const a = norm(inp.value), c = norm(w.pron);
      q.st.right = a === c;
      q.st.half = !q.st.right && c.length >= 2 && oneOff(a, c);   // 只错一个字母：半对
      showRes();
      $('next').disabled = false;
      if (!q.st.right) requeue(q, q.st.half ? 'next' : 'tail');
      scheduleSave();
      if (w.audio) play(w.audio);   // 提交后自动读出
    };
    btn.onclick = submit;
    inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
    if (q.st.done) showRes();
  }

  // (2)(4) 选择题
  function choice(b, q) {
    if (!q.opts) q.opts = makeOpts(q);
    q.st.wrong = q.st.wrong || [];
    const box = el('div', 'opts');
    const btns = q.opts.map((o, i) => {
      const btn = el('button', 'opt' + (q.m === 4 ? '' : ''), o.text);
      btn.type = 'button';
      if (q.m === 4) btn.classList.add('yi');
      btn.onclick = () => {
        if (q.st.done || q.st.wrong.includes(i)) return;
        const url = (q.m === 4 && o.audio) ? o.audio : null;   // 意思选彝文：选哪个读哪个
        if (url) play(url);
        if (o.ok) {
          q.st.done = true; paint(); scheduleSave();
          $('next').disabled = false;
          const go = () => { if (qs[idx] === q) next(); };
          if (url) {   // 等读完再跳（最多等 4 秒）
            let fired = false;
            const fin = () => { if (!fired) { fired = true; go(); } };
            player.addEventListener('ended', fin, { once: true });
            player.addEventListener('error', fin, { once: true });
            setTimeout(fin, 4000);
          } else setTimeout(go, 450);
        } else { q.st.wrong.push(i); paint(); requeue(q, 'tail'); scheduleSave(); }
      };
      box.appendChild(btn);
      return btn;
    });
    function paint() {
      btns.forEach((btn, i) => {
        btn.classList.toggle('bad', q.st.wrong.includes(i));
        btn.classList.toggle('ok', !!q.st.done && q.opts[i].ok);
      });
    }
    paint();
    b.appendChild(box);
  }
  function r2(b, q) {
    b.appendChild(titleBox(q.w, { yi: 1, pron: 1, hint: 1, spk: 1 }));
    choice(b, q);
  }
  function r4(b, q) {
    b.appendChild(titleBox(q.w, { meaning: 1 }));
    choice(b, q);
  }

  // (3) 给读音写彝语
  function r3(b, q) {
    const w = q.w;
    const revealed = () => !!(q.st.rev || q.st.done);   // 点过“写完了”（兼容旧进度）
    const holder = el('div');
    b.appendChild(holder);
    const fill = () => {
      holder.innerHTML = '';
      if (revealed()) holder.appendChild(titleBox(w, { yi: 1, pron: 1, meaning: 1, hint: 1, spk: 1 }));
      else holder.appendChild(titleBox({ ...w, pron: w.pron || w.meaning }, { pron: 1, hint: 1, spk: 1 }));
    };
    fill();

    const cv = el('canvas', 'pad');
    b.appendChild(cv);
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#4a3a0a';
    if (q.st.img) {
      const im = new Image();
      im.onload = () => ctx.drawImage(im, 0, 0, W, H);
      im.src = q.st.img;
    }
    let drawing = false, lx = 0, ly = 0;
    const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', e => {
      drawing = true; [lx, ly] = pos(e); cv.setPointerCapture(e.pointerId);
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 0.01, ly); ctx.stroke();
    });
    cv.addEventListener('pointermove', e => {
      if (!drawing) return;
      const [x, y] = pos(e);
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(x, y); ctx.stroke();
      lx = x; ly = y;
    });
    const end = () => { if (drawing) { drawing = false; q.st.img = cv.toDataURL(); scheduleSave(); } };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);

    const bar = el('div', 'padbar');
    const clr = el('button', 'btn ghost', '清除'); clr.type = 'button';
    clr.onclick = () => { ctx.clearRect(0, 0, W, H); q.st.img = null; scheduleSave(); };
    const fin = el('button', 'btn', '写完了'); fin.type = 'button';
    const bad = el('button', 'btn ghost', '错误'); bad.type = 'button';
    const good = el('button', 'btn ghost', '正确'); good.type = 'button';
    const syncBar = () => {
      const rv = revealed();
      fin.hidden = rv;
      bad.hidden = good.hidden = !rv;
      bad.disabled = good.disabled = !!q.st.done;
      bad.classList.toggle('bad', q.st.done && q.st.right === false);
      good.classList.toggle('ok', q.st.done && q.st.right === true);
    };
    fin.onclick = () => { q.st.rev = true; fill(); syncBar(); scheduleSave(); };
    const judge = ok => {
      if (q.st.done) return;
      q.st.done = true; q.st.right = ok;
      syncBar();
      $('next').disabled = false;
      if (ok) setTimeout(() => { if (qs[idx] === q) next(); }, 450);
      else requeue(q, 'tail');
      scheduleSave();
    };
    bad.onclick = () => judge(false);
    good.onclick = () => judge(true);
    bar.append(clr, fin, bad, good);
    syncBar();
    b.appendChild(bar);
  }

  init();
})();
