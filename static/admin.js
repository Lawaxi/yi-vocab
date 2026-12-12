(() => {
  const $ = id => document.getElementById(id);
  if (!$('wave') || !$('cutModal')) {
    document.body.insertAdjacentHTML('afterbegin',
      '<p style="padding:12px;color:#c0432c">管理页模板还是旧版本：请重启 Flask 进程后强制刷新页面（Ctrl+F5）。</p>');
    return;
  }
  let code = sessionStorage.getItem('yi_admin') || '';
  let books = [], cur = null;
  const player = new Audio();

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const blank = () => ({ id: null, yi: '', pron: '', hint: '', meaning: '', audio: null, clear_audio: false, new_audio: null, new_audio_url: null });
  const cname = c => [c.book, c.title].filter(Boolean).join(' ') || ('(未命名 #' + c.id + ')');
  const fmt = t => (t || 0).toFixed(2);

  // 所有请求都用相对路径（nginx 子路径转发）
  async function api(url, opt = {}) {
    opt.headers = Object.assign({ 'X-Admin-Code': code }, opt.headers || {});
    if (opt.json !== undefined) {
      opt.method = opt.method || 'POST';
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(opt.json);
    }
    const r = await fetch(url, opt);
    if (r.status === 403) { logout(); throw new Error('管理员码错误'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  }
  function logout() {
    sessionStorage.removeItem('yi_admin');
    $('panel').hidden = true; $('login').hidden = false;
  }
  async function login() {
    code = $('codeInput').value;
    try {
      await api('api/admin/check');
      sessionStorage.setItem('yi_admin', code);
      enter();
    } catch (e) { $('loginErr').textContent = e.message; }
  }
  function enter() {
    $('login').hidden = true; $('panel').hidden = false;
    showList();
  }

  /* ---------- 列表 ---------- */
  async function showList() {
    $('editView').hidden = true; $('listView').hidden = false;
    const list = await api('api/admin/courses');
    const box = $('list'); box.innerHTML = '';
    if (!list.length) box.appendChild(el('p', 'small', '还没有课程'));
    list.forEach(c => {
      const row = el('div', 'card crow');
      row.innerHTML = `<div class="grow"><b>${esc(cname(c))}</b><small>${c.word_count}词 · 权重 ${c.sort_weight}</small></div>`;
      const ed = el('button', 'btn ghost', '编辑'); ed.onclick = () => openEditor(c.id);
      const del = el('button', 'btn ghost', '删除');
      del.onclick = async () => {
        if (!confirm(`删除「${cname(c)}」及其全部单词？`)) return;
        await api('api/admin/course/' + c.id, { method: 'DELETE' });
        showList();
      };
      row.append(ed, del);
      box.appendChild(row);
    });
  }

  /* ---------- 编辑 ---------- */
  async function openEditor(id) {
    books = await api('api/admin/books');
    cur = id ? await api('api/admin/course/' + id) : { id: null, book_id: null, title: '', sort_weight: 0, words: [] };
    cur.words.forEach(w => { w.clear_audio = false; w.new_audio = null; w.new_audio_url = null; });
    if (!cur.words.length) cur.words.push(blank());
    $('listView').hidden = true; $('editView').hidden = false;
    $('msg').textContent = '';
    renderMeta(); renderRows();
  }

  function renderMeta() {
    const opts = ['<option value="">（不属于任何书）</option>']
      .concat(books.map(b => `<option value="${b.id}" ${cur.book_id === b.id ? 'selected' : ''}>${esc(b.name)}</option>`))
      .concat('<option value="__new">＋ 添加新书…</option>');
    $('meta').innerHTML = `
      <label>所属书 <select id="fBook">${opts.join('')}</select>
        <input id="fNewBook" placeholder="新书名" hidden></label>
      <label>课程标题（可不填） <input id="fTitle" value="${esc(cur.title)}"></label>
      <label>排序权重（越大越靠前） <input id="fWeight" type="number" value="${cur.sort_weight}"></label>`;
    $('fBook').onchange = e => {
      const v = e.target.value;
      $('fNewBook').hidden = v !== '__new';
      cur.book_id = (v && v !== '__new') ? +v : null;
    };
    $('fTitle').oninput = e => cur.title = e.target.value;
    $('fWeight').oninput = e => cur.sort_weight = e.target.value;
  }

  const audioUrl = w => w.new_audio ? w.new_audio_url : (w.audio && !w.clear_audio ? w.audio : null);

  function renderRows() {
    const rows = $('rows'); rows.innerHTML = '';
    cur.words.forEach((w, i) => {
      const r = el('div', 'wrow');
      r.appendChild(el('span', 'n', i + 1));
      [['yi', '彝语', 'yi'], ['pron', '读音', ''], ['meaning', '意思', ''], ['hint', '提示', '']].forEach(([k, ph, cls]) => {
        const inp = el('input', cls); inp.placeholder = ph; inp.value = w[k] || '';
        inp.oninput = () => { w[k] = inp.value; };
        r.appendChild(inp);
      });
      // 音频
      const url = audioUrl(w);
      if (url) {
        const play = el('button', 'small-btn', '🔊'); play.type = 'button';
        play.onclick = () => { player.pause(); player.src = url; player.play().catch(() => {}); };
        const rm = el('button', 'small-btn', '删音频'); rm.type = 'button';
        rm.onclick = () => { w.new_audio = null; w.new_audio_url = null; w.clear_audio = true; renderRows(); };
        r.append(play, rm);
        if (w.new_audio) r.appendChild(el('span', 'small', '待保存'));
      }
      const lab = el('label', 'fileLabel', url ? '替换音频' : '上传音频');
      const fi = el('input'); fi.type = 'file'; fi.accept = 'audio/*,.mp3,.wav,.m4a,.ogg,.opus,.aac,.flac,.mp4,.amr,.wma';
      fi.onchange = () => { const f = fi.files[0]; fi.value = ''; if (f) openCutter(f, w); };
      lab.appendChild(fi); r.appendChild(lab);
      // 排序 / 删除
      const mk = (t, fn) => { const b = el('button', 'small-btn', t); b.type = 'button'; b.onclick = fn; return b; };
      r.append(
        mk('↑', () => { if (i > 0) { [cur.words[i - 1], cur.words[i]] = [cur.words[i], cur.words[i - 1]]; renderRows(); } }),
        mk('↓', () => { if (i < cur.words.length - 1) { [cur.words[i + 1], cur.words[i]] = [cur.words[i], cur.words[i + 1]]; renderRows(); } }),
        mk('✕', () => { cur.words.splice(i, 1); if (!cur.words.length) cur.words.push(blank()); renderRows(); })
      );
      rows.appendChild(r);
    });
  }

  function bulkAdd() {
    const lines = $('bulkText').value.split('\n').map(s => s.trim()).filter(Boolean);
    while (cur.words.length) {
      const l = cur.words[cur.words.length - 1];
      if (!l.yi && !l.pron && !l.meaning && !l.id && !l.new_audio) cur.words.pop(); else break;
    }
    lines.forEach(l => {
      const p = l.split(/\t|\s*\|\s*/).map(s => s.trim());
      const w = blank(); w.yi = p[0] || ''; w.pron = p[1] || ''; w.meaning = p[2] || ''; w.hint = p[3] || '';
      cur.words.push(w);
    });
    $('bulkText').value = ''; $('bulk').hidden = true;
    renderRows();
  }

  async function save() {
    const sel = $('fBook').value;
    const payload = {
      id: cur.id,
      book_id: (sel && sel !== '__new') ? +sel : null,
      new_book: sel === '__new' ? $('fNewBook').value : '',
      title: cur.title,
      sort_weight: cur.sort_weight,
      words: cur.words.map(w => ({
        id: w.id, yi: w.yi, pron: w.pron, hint: w.hint, meaning: w.meaning,
        clear_audio: w.clear_audio, new_audio: w.new_audio,
      })),
    };
    $('save').disabled = true; $('msg').textContent = '保存中…';
    try {
      const r = await api('api/admin/course', { json: payload });
      await openEditor(r.id);
      $('msg').textContent = '已保存';
    } catch (e) {
      $('msg').textContent = '保存失败：' + e.message;
    } finally { $('save').disabled = false; }
  }

  /* ---------- 音频：在线预览 + 选段剪切 ---------- */
  let cut = null;
  const wave = $('wave');
  const clip = (t, lo, hi) => Math.max(lo, Math.min(hi, t));

  async function openCutter(file, w) {
    cut = {
      w, file, dur: 0, peaks: null, start: 0, end: 0, tmp: null, pending: [], resultName: null,
      url: URL.createObjectURL(file), stopAt: null, raf: 0,
    };
    cut.audio = new Audio(cut.url);
    $('cutName').textContent = file.name;
    $('cResult').hidden = true; $('cMsg').textContent = '正在载入…';
    $('cutModal').hidden = false;
    $('cCut').disabled = true;

    // 后台上传原始文件，供服务器 ffmpeg 使用
    const fd = new FormData(); fd.append('file', file);
    cut.uploadP = api('api/admin/audio/upload', { method: 'POST', body: fd })
      .then(r => { cut.tmp = r.tmp; return r.tmp; });
    cut.uploadP.catch(e => { $('cMsg').textContent = '上传失败：' + e.message; });

    // 解码出波形（失败则只用数字输入）
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      cut.dur = buf.duration;
      const ch = buf.getChannelData(0), N = 1000, step = Math.max(1, Math.floor(ch.length / N));
      cut.peaks = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        let m = 0;
        for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j += Math.max(1, step >> 6)) m = Math.max(m, Math.abs(ch[j]));
        cut.peaks[i] = m;
      }
      ctx.close();
    } catch (e) {
      await new Promise(res => { cut.audio.onloadedmetadata = res; cut.audio.onerror = res; setTimeout(res, 3000); });
      cut.dur = isFinite(cut.audio.duration) ? cut.audio.duration : 0;
    }
    if (!cut) return;
    cut.start = 0; cut.end = cut.dur;
    $('cDur').textContent = cut.dur ? `总长 ${fmt(cut.dur)} 秒` : '无法读取时长，请手动填写起止';
    syncInputs(); draw();
    $('cMsg').textContent = '';
    cut.uploadP.then(() => { if (cut) $('cCut').disabled = false; }).catch(() => {});
  }

  function syncInputs() {
    $('cStart').value = fmt(cut.start); $('cEnd').value = fmt(cut.end);
    $('cStart').max = $('cEnd').max = cut.dur || '';
  }

  function draw() {
    if (!cut) return;
    const dpr = window.devicePixelRatio || 1;
    const W = wave.clientWidth, H = wave.clientHeight;
    if (wave.width !== W * dpr) { wave.width = W * dpr; wave.height = H * dpr; }
    const c = wave.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const x = t => cut.dur ? t / cut.dur * W : 0;
    // 选区
    c.fillStyle = 'rgba(217,165,33,.28)';
    c.fillRect(x(cut.start), 0, x(cut.end) - x(cut.start), H);
    // 波形
    c.strokeStyle = '#8a7433'; c.lineWidth = 1;
    if (cut.peaks) {
      const n = cut.peaks.length;
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const px = i / n * W, h = Math.max(1, cut.peaks[i] * (H - 10));
        c.moveTo(px, H / 2 - h / 2); c.lineTo(px, H / 2 + h / 2);
      }
      c.stroke();
    } else {
      c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke();
    }
    // 选区边缘
    c.strokeStyle = '#d9a521'; c.lineWidth = 2;
    [cut.start, cut.end].forEach(t => { c.beginPath(); c.moveTo(x(t), 0); c.lineTo(x(t), H); c.stroke(); });
    // 播放头
    if (!cut.audio.paused) {
      c.strokeStyle = '#c0432c'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(x(cut.audio.currentTime), 0); c.lineTo(x(cut.audio.currentTime), H); c.stroke();
    }
  }

  // 在波形上拖动：靠近边缘则调边缘，否则新建选区
  let drag = null;
  const tAt = e => { const r = wave.getBoundingClientRect(); return clip((e.clientX - r.left) / r.width, 0, 1) * cut.dur; };
  wave.addEventListener('pointerdown', e => {
    if (!cut || !cut.dur) return;
    const t = tAt(e), px = cut.dur / wave.clientWidth * 10;
    if (Math.abs(t - cut.start) < px) drag = { mode: 'start' };
    else if (Math.abs(t - cut.end) < px) drag = { mode: 'end' };
    else drag = { mode: 'new', anchor: t };
    wave.setPointerCapture(e.pointerId);
    if (drag.mode === 'new') { cut.start = cut.end = t; }
    syncInputs(); draw();
  });
  wave.addEventListener('pointermove', e => {
    if (!drag) return;
    const t = tAt(e);
    if (drag.mode === 'start') cut.start = Math.min(t, cut.end);
    else if (drag.mode === 'end') cut.end = Math.max(t, cut.start);
    else { cut.start = Math.min(drag.anchor, t); cut.end = Math.max(drag.anchor, t); }
    syncInputs(); draw();
  });
  const dragEnd = () => { drag = null; };
  wave.addEventListener('pointerup', dragEnd);
  wave.addEventListener('pointercancel', dragEnd);

  $('cStart').onchange = () => { cut.start = clip(+$('cStart').value || 0, 0, cut.dur || 1e9); if (cut.start > cut.end) cut.end = cut.start; syncInputs(); draw(); };
  $('cEnd').onchange = () => { cut.end = clip(+$('cEnd').value || 0, 0, cut.dur || 1e9); if (cut.end < cut.start) cut.start = cut.end; syncInputs(); draw(); };

  function playRange(from, to) {
    if (!cut) return;
    cut.audio.pause();
    cut.audio.currentTime = from;
    cut.stopAt = to;
    cut.audio.play().catch(() => {});
    cancelAnimationFrame(cut.raf);
    const tick = () => {
      if (!cut) return;
      if (cut.stopAt != null && cut.audio.currentTime >= cut.stopAt) cut.audio.pause();
      draw();
      if (!cut.audio.paused) cut.raf = requestAnimationFrame(tick);
    };
    tick();
  }
  $('cPlaySel').onclick = () => cut && playRange(cut.start, cut.end);
  $('cPlayAll').onclick = () => cut && playRange(0, null);
  $('cStop').onclick = () => { if (cut) { cut.audio.pause(); draw(); } };

  $('cCut').onclick = async () => {
    if (!cut) return;
    if (cut.end - cut.start < 0.05) { $('cMsg').textContent = '选段太短'; return; }
    cut.audio.pause();
    $('cCut').disabled = true; $('cMsg').textContent = '剪切中…';
    try {
      const tmp = await cut.uploadP;
      const r = await api('api/admin/audio/cut', { json: { tmp, start: cut.start, end: cut.end } });
      cut.pending.push(r.name); cut.resultName = r.name; cut.resultUrl = r.url;
      $('cResAudio').src = r.url;
      $('cResult').hidden = false;
      $('cResAudio').play().catch(() => {});
      $('cMsg').textContent = '';
    } catch (e) {
      $('cMsg').textContent = '剪切失败：' + e.message;
    } finally { $('cCut').disabled = false; }
  };
  $('cAgain').onclick = () => { $('cResAudio').pause(); $('cResult').hidden = true; };
  $('cUse').onclick = () => {
    if (!cut || !cut.resultName) return;
    const w = cut.w;
    w.new_audio = cut.resultName; w.new_audio_url = cut.resultUrl; w.clear_audio = false;
    closeCutter(cut.resultName);
    renderRows();
  };
  $('cClose').onclick = () => closeCutter(null);

  function closeCutter(keep) {
    if (!cut) return;
    const c = cut; cut = null;
    cancelAnimationFrame(c.raf);
    c.audio.pause(); URL.revokeObjectURL(c.url);
    $('cResAudio').pause(); $('cResAudio').removeAttribute('src');
    $('cutModal').hidden = true;
    // 清掉服务器上用不到的临时文件
    api('api/admin/audio/discard', { json: { tmp: c.tmp, pending: c.pending.filter(n => n !== keep) } }).catch(() => {});
  }

  /* ---------- 绑定 ---------- */
  $('loginBtn').onclick = login;
  $('codeInput').onkeydown = e => { if (e.key === 'Enter') login(); };
  $('newCourse').onclick = () => openEditor(null);
  $('addRow').onclick = () => { cur.words.push(blank()); renderRows(); };
  $('toggleBulk').onclick = () => { $('bulk').hidden = !$('bulk').hidden; };
  $('bulkAdd').onclick = bulkAdd;
  $('save').onclick = save;
  $('cancel').onclick = showList;
  window.addEventListener('resize', draw);

  if (code) api('api/admin/check').then(enter).catch(() => {});
})();
