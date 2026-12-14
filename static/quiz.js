(() => {
  const $ = id => document.getElementById(id);
  const MODES = {
    1: '写拼音',
    2: '写彝文',
    3: '彝文选意思',
    4: '意思选彝文',
  };
  let courses = [], words = [], qs = [], idx = 0, lastSel = null;
  let infinite = false, curModes = [], infMode = false;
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
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const norm = s => (s || '').normalize('NFC').replace(/\s+/g, '').toLowerCase();

  /* ---------- 首页 ---------- */
  function selCourses() { return [...document.querySelectorAll('#courseList input:checked')].map(i => +i.value); }
  function selModes() { return [...document.querySelectorAll('#modeList input:checked')].map(i => +i.value); }

  function wordCount() {
    const cs = selCourses();
    return courses.filter(c => cs.includes(c.id)).reduce((s, c) => s + c.word_count, 0);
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
    updateView();
    persist();
  }

  async function openList(id) {
    const c = courses.find(x => x.id === id);
    $('listTitle').textContent = c ? courseName(c) : '';
    const g = $('wordGrid');
    g.innerHTML = '';
    show('list');
    const ws = await (await fetch('api/words?courses=' + id)).json();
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
        b.onclick = () => { player.pause(); player.src = w.audio; player.play().catch(() => {}); };
        p.appendChild(b);
      }
      g.appendChild(p);
      g.appendChild(el('div', 'wm', w.meaning));
    });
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

  async function init() {
    courses = await (await fetch('api/courses')).json();
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('yi_sel') || '{}'); } catch (e) {}
    const cbox = $('courseList');
    if (!courses.length) cbox.appendChild(el('div', 'info', '还没有课程'));
    courses.forEach(c => {
      const card = el('div', 'card check');
      card.dataset.cid = c.id;
      const lab = el('label');
      bindLong(lab, c.id);
      const cb = el('input'); cb.type = 'checkbox'; cb.value = c.id;
      cb.checked = (saved.c || []).includes(c.id);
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
    $('viewWords').onclick = () => { const t = viewTarget(); if (t != null) openList(t); };
    $('listBack').onclick = () => { player.pause(); show('home'); };
    $('quit').onclick = () => { player.pause(); show('home'); };
    $('back').onclick = () => show('home');
    $('again').onclick = () => build(lastSel.modes);
    $('prev').onclick = () => { if (idx > 0) { idx--; render(); } };
    $('next').onclick = next;
    updateInfo();
  }

  /* ---------- 出题 ---------- */
  async function start() {
    const cs = selCourses(), ms = selModes();
    $('mGo').disabled = true;
    try {
      words = await (await fetch('api/words?courses=' + cs.join(','))).json();
    } finally { $('mGo').disabled = false; }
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
    show('quiz');
    render();
  }
  function next() {
    if (infinite && idx === qs.length - 1) qs.push(randQ());
    if (idx < qs.length - 1) { idx++; render(); }
    else { player.pause(); show('done'); }
  }

  function makeOpts(q) {
    const w = q.w;
    const wantYi = q.m === 4;
    const text = x => wantYi ? (x.pron ? `${x.yi}（${x.pron}）` : x.yi) : x.meaning;
    const correct = text(w);
    const seen = new Set([correct]);
    const pool = [];
    shuffle(words.slice()).forEach(x => {
      const t = text(x);
      if (!seen.has(t) && pool.length < 3) { seen.add(t); pool.push(x); }
    });
    const opts = [{ text: correct, ok: true, audio: w.audio }, ...pool.map(x => ({ text: text(x), ok: false, audio: x.audio }))];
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
    $('progress').textContent = `${idx + 1} / ${infinite ? '∞' : qs.length}`;
    $('prev').disabled = idx === 0;
    $('next').textContent = (!infinite && idx === qs.length - 1) ? '完成' : '下一题';
    $('next').disabled = !q.st.done;
    const b = $('qbody');
    b.innerHTML = '';
    ({ 1: r1, 2: r3, 3: r2, 4: r4 })[q.m](b, q);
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
      res.className = 'res ' + (q.st.right ? 'ok' : 'bad');
      res.textContent = q.st.right ? `正确　${w.pron}　${w.meaning}` : `正确读音：${w.pron}　${w.meaning}`;
    };
    const submit = () => {
      if (q.st.done || !inp.value.trim()) return;
      q.st.done = true; q.st.val = inp.value;
      q.st.right = norm(inp.value) === norm(w.pron);
      showRes();
      $('next').disabled = false;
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
          q.st.done = true; paint();
          $('next').disabled = false;
          const go = () => { if (qs[idx] === q) next(); };
          if (url) {   // 等读完再跳（最多等 4 秒）
            let fired = false;
            const fin = () => { if (!fired) { fired = true; go(); } };
            player.addEventListener('ended', fin, { once: true });
            player.addEventListener('error', fin, { once: true });
            setTimeout(fin, 4000);
          } else setTimeout(go, 450);
        } else { q.st.wrong.push(i); paint(); }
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
    const holder = el('div');
    b.appendChild(holder);
    const fill = () => {
      holder.innerHTML = '';
      if (q.st.done) holder.appendChild(titleBox(w, { yi: 1, pron: 1, meaning: 1, hint: 1, spk: 1 }));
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
    const end = () => { if (drawing) { drawing = false; q.st.img = cv.toDataURL(); } };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);

    const bar = el('div', 'padbar');
    const clr = el('button', 'btn ghost', '清除'); clr.type = 'button';
    clr.onclick = () => { ctx.clearRect(0, 0, W, H); q.st.img = null; };
    const fin = el('button', 'btn', '写完了'); fin.type = 'button';
    fin.hidden = !!q.st.done;
    fin.onclick = () => { q.st.done = true; fin.hidden = true; fill(); $('next').disabled = false; };
    bar.append(clr, fin);
    b.appendChild(bar);
  }

  init();
})();
