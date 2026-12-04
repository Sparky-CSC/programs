/* Digital Program System — manager. Publishes to a GitHub Pages repo via the GitHub Contents API. */
(() => {
  const { esc, safePath, safeUrl, safeColor, slugify, availability } = DPS;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------------- local config ---------------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const cfg = Object.assign({ owner: 'Sparky-CSC', repo: 'programs', branch: 'main', site: '', token: '' }, store.get('dps.cfg', {}));
  const siteBase = () => {
    let s = (cfg.site || '').trim();
    if (!s && cfg.owner && cfg.repo) {
      const host = cfg.owner.toLowerCase() + '.github.io';
      s = cfg.repo.toLowerCase() === host ? `https://${host}/` : `https://${host}/${cfg.repo}/`;
    }
    if (!s) s = new URL('./', location.href).href;
    return s.endsWith('/') ? s : s + '/';
  };

  /* ---------------- state ---------------- */
  let data = DPS.normalize({});
  let sha = null;            // sha of data/events.json on GitHub
  let connected = false;
  let dirty = false;
  let pendingDeletes = [];   // repo paths to remove after the next publish
  let view = 'events';
  let evFilter = 'all';

  /* ---------------- ui helpers ---------------- */
  let toastT;
  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.className = ''), err ? 6000 : 2800);
  }
  function setDirty(v) {
    dirty = v;
    $('#dirtyMark').hidden = !v;
    $('#saveBtn').disabled = !v || !connected;
  }
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------------- GitHub ---------------- */
  async function gh(path, opts = {}) {
    const r = await fetch(`https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
      ...opts,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(cfg.token ? { Authorization: 'Bearer ' + cfg.token } : {}),
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (r.status === 404 && opts.allow404) return null;
    if (!r.ok) {
      let m = '';
      try { m = (await r.json()).message; } catch {}
      const e = new Error(`GitHub ${r.status}${m ? ': ' + m : ''}`);
      e.status = r.status;
      throw e;
    }
    return r.status === 204 ? null : r.json();
  }
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
  const b64utf8 = (s) => { const b = new TextEncoder().encode(s); let x = ''; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); };
  const utf8b64 = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  const fileB64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });

  async function putFile(path, b64, message, prevSha) {
    return gh(`/contents/${encPath(path)}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content: b64, branch: cfg.branch, ...(prevSha ? { sha: prevSha } : {}) }),
    });
  }
  async function deleteFile(path) {
    const meta = await gh(`/contents/${encPath(path)}?ref=${encodeURIComponent(cfg.branch)}`, { allow404: true });
    if (!meta || !meta.sha) return;
    await gh(`/contents/${encPath(path)}`, { method: 'DELETE', body: JSON.stringify({ message: 'Remove ' + path, sha: meta.sha, branch: cfg.branch }) });
  }

  async function connect() {
    Object.assign(cfg, {
      owner: $('#cfgOwner').value.trim(), repo: $('#cfgRepo').value.trim(), branch: $('#cfgBranch').value.trim() || 'main',
      site: $('#cfgSite').value.trim(), token: $('#cfgToken').value.trim(),
    });
    store.set('dps.cfg', cfg);
    const msg = $('#connMsg');
    msg.textContent = 'Connecting…';
    try {
      const repo = await gh('');
      if (!repo.permissions || !repo.permissions.push) throw new Error('GitHub accepted this token but it can’t publish here. Make it while signed in as ' + cfg.owner + ', with Repository access → ' + cfg.repo + ' and Contents → Read and write (you can edit the existing token at github.com/settings/personal-access-tokens).');
      await loadFromGitHub();
      connected = true;
      msg.textContent = '';
      $('#setup').open = false;
      toast('Connected to ' + cfg.owner + '/' + cfg.repo);
    } catch (e) {
      connected = false;
      msg.textContent = e.status === 401 ? 'The token was rejected — check it hasn’t expired.' : e.status === 404 ? 'Repository not found, or the token can’t see it.' : e.message;
    }
    paintConn();
  }

  async function loadFromGitHub() {
    const f = await gh(`/contents/data/events.json?ref=${encodeURIComponent(cfg.branch)}`, { allow404: true });
    if (f) { data = DPS.normalize(JSON.parse(utf8b64(f.content))); sha = f.sha; }
    else { data = DPS.normalize({}); sha = null; }
    pendingDeletes = [];
    setDirty(false);
    render();
  }

  async function publish() {
    if (!connected) return toast('Connect first.', true);
    const btn = $('#saveBtn');
    btn.disabled = true; btn.textContent = 'Publishing…';
    try {
      const body = JSON.stringify(data, null, 2) + '\n';
      const res = await putFile('data/events.json', b64utf8(body), 'Update programs', sha);
      sha = res.content.sha;
      const dels = pendingDeletes.splice(0);
      for (const p of dels) { try { await deleteFile(p); } catch (e) { console.warn('delete failed', p, e); } }
      setDirty(false);
      toast('Published. Phones will see it within a few minutes.');
    } catch (e) {
      if (e.status === 409 || e.status === 422)
        toast('Someone else published changes since you loaded. Reload, then make your edits again.', true);
      else toast('Publish failed — ' + e.message, true);
      setDirty(true);
    } finally { btn.textContent = 'Publish changes'; btn.disabled = !dirty; }
  }

  function paintConn() {
    const p = $('#connPill');
    p.textContent = connected ? 'Connected' : cfg.token ? 'Not connected' : 'Read-only';
    p.className = 'pill ' + (connected ? 'ok' : 'warn');
    $('#repoLabel').textContent = connected ? `· ${cfg.owner}/${cfg.repo}` : '';
    $('#saveBtn').disabled = !dirty || !connected;
  }

  /* ---------------- uploads ---------------- */
  const MAX_MB = 45;
  const cleanName = (n) => n.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').slice(-60);
  const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

  async function uploadBlob(evId, blob, name, onStatus) {
    if (!connected) throw new Error('Connect to GitHub before uploading.');
    if (blob.size > MAX_MB * 1024 * 1024) throw new Error(`${name} is ${(blob.size / 1048576).toFixed(1)} MB. Keep files under ${MAX_MB} MB (export the PDF at a smaller size).`);
    const path = `files/${evId}/${stamp()}-${cleanName(name)}`;
    onStatus && onStatus(`Uploading ${name}…`);
    await putFile(path, await fileB64(blob), 'Upload ' + name);
    return path;
  }

  // Word → web page, in the browser (mammoth.js). Original .docx is kept for download.
  let mammothP;
  function loadMammoth() {
    if (window.mammoth) return Promise.resolve(window.mammoth);
    return (mammothP ||= new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'assets/vendor/mammoth.browser.min.js';
      s.onload = () => res(window.mammoth);
      s.onerror = () => { mammothP = null; rej(new Error('Could not load the Word converter.')); };
      document.head.appendChild(s);
    }));
  }

  /** Turn one chosen file into a document entry. */
  async function fileToDoc(evId, file, label, onStatus) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf' || file.type === 'application/pdf') {
      return { id: uid('d'), type: 'pdf', label, path: await uploadBlob(evId, file, file.name, onStatus), file: file.name };
    }
    if (ext === 'docx') {
      onStatus('Converting Word document…');
      const mammoth = await loadMammoth();
      const out = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
      const html = `<!-- converted from ${file.name.replace(/--/g, '')} -->\n` + out.value;
      const htmlPath = await uploadBlob(evId, new Blob([html], { type: 'text/html' }), file.name.replace(/\.docx$/i, '') + '.html', onStatus);
      const original = await uploadBlob(evId, file, file.name, onStatus);
      const warn = out.messages.filter((m) => m.type === 'warning').length;
      return { id: uid('d'), type: 'word', label, path: htmlPath, original, file: file.name, ...(warn ? { convertNote: `${warn} formatting item(s) simplified` } : {}) };
    }
    if (['doc', 'rtf', 'odt', 'pages', 'ppt', 'pptx', 'key', 'pub', 'indd'].includes(ext)) {
      throw new Error(`.${ext} files can’t be shown on phones directly. In that program choose File → Save As (or Export) → PDF, then upload the PDF. Word .docx files upload as-is.`);
    }
    if (/^image\//.test(file.type) || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
      return { id: uid('d'), type: 'images', label, pages: [await uploadBlob(evId, file, file.name, onStatus)] };
    }
    if (['txt', 'md', 'markdown'].includes(ext) || file.type === 'text/plain') {
      const body = (await file.text()).replace(/^#{2,6} /gm, '# ');
      return { id: uid('d'), type: 'text', label, body };
    }
    throw new Error(`${file.name}: unsupported file type. Use PDF, Word (.docx), an image, or a text file.`);
  }

  /* ---------------- rendering ---------------- */
  function statusOf(ev) {
    const a = availability(ev);
    if (a.live) return ['live', 'Live now'];
    if (a.reason === 'upcoming') return ['sched', 'Opens ' + (DPS.hasTime(ev.showFrom) ? fmtShort(a.from) : a.from.toLocaleDateString())];
    if (a.reason === 'closed') return ['closed', ev.status === 'archived' ? 'Archived' : 'Expired'];
    return ['draft', 'Draft'];
  }
  const fmtShort = (d) => d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  // <input type="datetime-local"> works in the browser's local time; we store an exact instant (ISO).
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInput = (s, endOfDay) => {
    const d = DPS.parseDay(s, endOfDay);
    return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  };
  const fromLocalInput = (v) => (v ? new Date(v).toISOString() : '');
  const codesOf = (ev) => data.tags.filter((t) => (t.events || []).includes(ev.id));
  function windowText(ev) {
    const f = DPS.parseDay(ev.showFrom), u = DPS.parseDay(ev.showUntil, true);
    if (!f && !u) return 'No time limit';
    return (f ? fmtShort(f) : 'now') + ' → ' + (u ? fmtShort(u) : 'no end');
  }
  const eventUrl = (ev) => siteBase() + '?e=' + encodeURIComponent(ev.slug);
  const stationUrl = (t) => siteBase() + '?t=' + encodeURIComponent(t.id);

  function render() {
    $$('.tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
    if (view === 'events') renderEvents();
    else if (view === 'stations') renderStations();
    else renderSettings();
  }

  function renderEvents() {
    const order = { live: 0, sched: 1, draft: 2, closed: 3 };
    let evs = data.events.slice().sort((a, b) => order[statusOf(a)[0]] - order[statusOf(b)[0]] || String(a.showFrom || '').localeCompare(String(b.showFrom || '')));
    const counts = { all: evs.length, live: 0, sched: 0, draft: 0, closed: 0 };
    evs.forEach((e) => counts[statusOf(e)[0]]++);
    if (evFilter !== 'all') evs = evs.filter((e) => statusOf(e)[0] === evFilter);
    const chip = (k, l) => `<button class="chip" data-f="${k}" aria-pressed="${evFilter === k}">${l} (${counts[k]})</button>`;
    $('#view').innerHTML = `
      <div class="toolbar">
        <div class="filters">${chip('all', 'All')}${chip('live', 'Live')}${chip('sched', 'Scheduled')}${chip('draft', 'Drafts')}${chip('closed', 'Closed')}</div>
        <div class="row"><a class="btn" href="${esc(siteBase())}" target="_blank" rel="noopener">View public page ↗</a>
        <button class="btn primary" id="newEv">＋ New event</button></div>
      </div>
      ${evs.length ? `<div class="ev-list">${evs.map((ev) => {
        const [cls, label] = statusOf(ev);
        const cover = safePath(ev.cover);
        const docs = (ev.docs || []).map((d) => esc(d.label)).join(', ');
        return `<div class="ev" style="--ev:${safeColor(ev.accent, safeColor(data.settings.accent))}">
          <div class="thumb" ${cover ? `style="background-image:url('${esc(cover)}')"` : ''}>${cover ? '' : '🎭'}</div>
          <div><h3>${esc(ev.title)} <span class="badge ${cls}">${esc(label)}</span></h3>
            <div class="sub">${esc([ev.dates, ev.venue].filter(Boolean).join(' · ') || '—')}</div>
            <div class="sub">${docs ? '📄 ' + docs : '<span class="warn-text">No documents yet</span>'}</div>
            <div class="sub">🕑 ${esc(windowText(ev))}${codesOf(ev).length ? ' · 🔁 ' + codesOf(ev).map((t) => esc(t.name)).join(', ') : ''}</div></div>
          <div class="acts">
            <button class="btn sm" data-act="edit" data-id="${esc(ev.id)}">Edit</button>
            <button class="btn sm" data-act="qr" data-id="${esc(ev.id)}">QR / NFC</button>
            <a class="btn sm" href="${esc(eventUrl(ev))}&preview=1" target="_blank" rel="noopener">Preview</a>
            <button class="btn sm" data-act="dup" data-id="${esc(ev.id)}" title="Copy details (not files) into a new event">Duplicate</button>
            <button class="btn sm danger" data-act="del" data-id="${esc(ev.id)}">Delete</button>
          </div></div>`;
      }).join('')}</div>`
      : `<div class="empty-box">${data.events.length ? 'No events match this filter.' : 'No events yet. Create one, upload its program, then print its QR code.'}</div>`}`;
    $$('#view .chip').forEach((c) => (c.onclick = () => { evFilter = c.dataset.f; renderEvents(); }));
    $('#newEv').onclick = () => openEditor(null);
    $$('#view [data-act]').forEach((b) => (b.onclick = () => {
      const ev = data.events.find((e) => e.id === b.dataset.id);
      if (!ev) return;
      if (b.dataset.act === 'edit') openEditor(ev);
      if (b.dataset.act === 'qr') openQr(ev.title, eventUrl(ev), ev.title, [ev.dates, ev.venue].filter(Boolean).join(' · '));
      if (b.dataset.act === 'dup') {
        const copy = JSON.parse(JSON.stringify(ev));
        Object.assign(copy, { id: uid('e'), title: ev.title + ' (copy)', slug: uniqueSlug(slugify(ev.title + '-copy')), status: 'draft', docs: [], cover: '', oldSlugs: [] });
        data.events.push(copy);
        codesOf(ev).forEach((t) => t.events.push(copy.id)); // the copy goes on the same reusable codes
        setDirty(true); openEditor(copy);
      }
      if (b.dataset.act === 'del') {
        if (!confirm(`Delete “${ev.title}” and its uploaded files?\n\nIts QR codes will show “not found” plus the other current events. This happens when you publish.`)) return;
        pendingDeletes.push(...filesOf(ev));
        data.events = data.events.filter((e) => e !== ev);
        data.tags.forEach((t) => (t.events = (t.events || []).filter((id) => id !== ev.id)));
        setDirty(true); render();
      }
    }));
  }

  const filesOf = (ev) => [ev.cover, ...(ev.docs || []).flatMap((d) => [d.path, d.original, ...(d.pages || [])])].map(safePath).filter(Boolean);
  function uniqueSlug(base, selfId) {
    base = base || 'event';
    let s = base, n = 2;
    const taken = (x) => data.events.some((e) => e.id !== selfId && (e.slug === x || (e.oldSlugs || []).includes(x)));
    while (taken(s)) s = base + '-' + n++;
    return s;
  }

  /* ---------------- event editor ---------------- */
  let ed = null; // { orig, ev, isNew, uploaded: [] }
  const DOC_ICON = { pdf: '📕', word: '📘', images: '🖼️', link: '🔗', text: '📝' };

  function openEditor(ev) {
    const isNew = !ev;
    const start = new Date(); start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 14 * 864e5); end.setHours(23, 59, 0, 0);
    const base = ev ? JSON.parse(JSON.stringify(ev)) : {
      id: uid('e'), title: '', slug: '', subtitle: '', kicker: '', dates: '', venue: '',
      showFrom: start.toISOString(), showUntil: end.toISOString(), status: 'draft',
      accent: safeColor(data.settings.accent), cover: '', docs: [], oldSlugs: [],
    };
    ed = { orig: ev, ev: base, isNew, uploaded: [], slugTouched: !!(ev && ev.slug), codes: new Set(ev ? codesOf(ev).map((t) => t.id) : []), newCodes: [] };
    $('#edTitle').textContent = isNew ? 'New event' : 'Edit event';
    $('#edMsg').textContent = '';
    paintEditor();
    $('#editor').showModal();
  }

  function paintEditor() {
    const e = ed.ev;
    const labels = DPS.DOC_LABELS.map((l) => `<option value="${esc(l)}">`).join('');
    $('#edBody').innerHTML = `
      <fieldset><legend>Event</legend>
        <div class="grid2">
          <label class="span2">Title *<input id="fTitle" value="${esc(e.title)}" placeholder="Seven Brides for Seven Brothers"></label>
          <label>Subtitle<input id="fSubtitle" value="${esc(e.subtitle)}" placeholder="A musical in two acts"></label>
          <label>Small heading above title<input id="fKicker" value="${esc(e.kicker)}" placeholder="C-SC Theatre presents"></label>
          <label>Dates (as shown)<input id="fDates" value="${esc(e.dates)}" placeholder="Feb 19–22, 2027"></label>
          <label>Venue<input id="fVenue" value="${esc(e.venue)}" placeholder="Robert W. Brown Performing Arts Center"></label>
          <label class="span2">Web address name
            <input id="fSlug" value="${esc(e.slug)}" placeholder="seven-brides">
            <span class="hint" id="slugHint"></span></label>
        </div>
      </fieldset>
      <fieldset><legend>When patrons can see it</legend>
        <div class="grid2">
          <label>Status<select id="fStatus">
            <option value="draft">Draft — hidden</option>
            <option value="live">Live — visible between the dates</option>
            <option value="archived">Archived — closed</option></select></label>
          <label>Accent color<input id="fAccent" type="color" value="${esc(safeColor(e.accent))}"></label>
          <label>Program opens<input id="fFrom" type="datetime-local" value="${esc(toLocalInput(e.showFrom))}"></label>
          <label>Program expires<input id="fUntil" type="datetime-local" value="${esc(toLocalInput(e.showUntil, true))}"></label>
        </div>
        <div class="row" style="margin-top:8px"><span class="hint" style="margin:0">Expire:</span>
          <button class="btn sm" data-exp="2">2 hrs after it opens</button>
          <button class="btn sm" data-exp="eod">end of that day</button>
          <button class="btn sm" data-exp="clear">never</button></div>
        <p class="hint">Times are Central (this computer's clock). Leave “opens” blank to show it right away. Patrons who scan after it expires see the next program on the same code instead.</p>
      </fieldset>
      <fieldset><legend>Reusable QR codes &amp; NFC tags</legend>
        <p class="hint" style="margin:0 0 8px">Tick the printed codes this program should appear on. While it's live, scanning that code opens it.</p>
        <div class="st-evs" id="codeList"></div>
        <div class="row" style="margin-top:8px"><input id="newCodeName" placeholder="New code, e.g. Dance Recitals" style="max-width:260px"><button class="btn sm" id="addCode">＋ Add code</button></div>
      </fieldset>
      <fieldset><legend>Documents</legend>
        <div class="docs" id="docList"></div>
        <datalist id="labelList">${labels}</datalist>
        <div class="row">
          <label style="flex:1;min-width:160px">Label for the next document<input id="fNextLabel" list="labelList" placeholder="Program"></label>
        </div>
        <div class="row" style="margin-top:8px">
          <button class="btn primary" id="addFile">＋ Upload file</button>
          <button class="btn" id="addText">＋ Type text</button>
          <button class="btn" id="addLink">＋ Link</button>
          <input type="file" id="filePick" hidden multiple accept=".pdf,.docx,.doc,.rtf,.odt,.pages,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.gif,.txt,.md,application/pdf,image/*,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
        </div>
        <p class="hint">PDF (best for designed programs), Word .docx, JPG/PNG/WebP images, or .txt. Each file becomes its own tab — e.g. Program, Playbill, Schedule. Several images picked together become one multi-page document.</p>
        <div id="upStatus" class="hint"></div>
      </fieldset>
      <fieldset><legend>Cover image (optional)</legend>
        <div class="row"><div class="cover-prev" id="coverPrev"></div>
          <button class="btn" id="coverBtn">Choose image</button><button class="btn danger" id="coverRm">Remove</button>
          <input type="file" id="coverPick" hidden accept="image/*"></div>
      </fieldset>`;
    $('#fStatus').value = e.status || 'draft';
    const bind = (id, key, fn) => $(id).addEventListener('input', () => { e[key] = $(id).value; fn && fn(); });
    bind('#fTitle', 'title', () => { if (!ed.slugTouched) { e.slug = slugify(e.title); $('#fSlug').value = e.slug; } slugHint(); });
    bind('#fSubtitle', 'subtitle'); bind('#fKicker', 'kicker'); bind('#fDates', 'dates'); bind('#fVenue', 'venue');
    bind('#fAccent', 'accent');
    $('#fFrom').addEventListener('input', () => (e.showFrom = fromLocalInput($('#fFrom').value)));
    $('#fUntil').addEventListener('input', () => (e.showUntil = fromLocalInput($('#fUntil').value)));
    $$('[data-exp]').forEach((b) => (b.onclick = () => {
      const f = DPS.parseDay(e.showFrom) || new Date();
      if (b.dataset.exp === 'clear') e.showUntil = '';
      else if (b.dataset.exp === '2') e.showUntil = new Date(f.getTime() + 2 * 36e5).toISOString();
      else { const d = new Date(f); d.setHours(23, 59, 0, 0); e.showUntil = d.toISOString(); }
      $('#fUntil').value = toLocalInput(e.showUntil, true);
    }));
    paintCodes();
    $('#addCode').onclick = () => {
      const name = $('#newCodeName').value.trim();
      if (!name) return;
      const id = uniqueCodeId(name);
      ed.newCodes.push({ id, name, events: [] });
      ed.codes.add(id);
      $('#newCodeName').value = '';
      paintCodes();
    };
    $('#fStatus').onchange = () => (e.status = $('#fStatus').value);
    $('#fSlug').addEventListener('input', () => { ed.slugTouched = true; e.slug = slugify($('#fSlug').value); slugHint(); });
    $('#fSlug').addEventListener('change', () => ($('#fSlug').value = e.slug));
    slugHint();
    paintDocs();
    paintCover();

    $('#addFile').onclick = () => $('#filePick').click();
    $('#filePick').onchange = async () => {
      const files = [...$('#filePick').files];
      $('#filePick').value = '';
      if (!files.length) return;
      const imgs = files.filter((f) => /^image\//.test(f.type));
      const others = files.filter((f) => !/^image\//.test(f.type));
      const st = (m) => ($('#upStatus').innerHTML = esc(m) + '<div class="progress"><i></i></div>');
      try {
        let label = $('#fNextLabel').value.trim();
        const nextLabel = (f) => label || (e.docs.length ? f.name.replace(/\.[^.]+$/, '') : 'Program');
        for (const f of others) {
          const d = await fileToDoc(e.id, f, nextLabel(f), st);
          trackUploads(d); e.docs.push(d); label = ''; paintDocs();
        }
        if (imgs.length) {
          const d = { id: uid('d'), type: 'images', label: label || (e.docs.length ? 'Gallery' : 'Program'), pages: [] };
          for (const f of imgs) d.pages.push(await uploadBlob(e.id, f, f.name, st));
          trackUploads(d); e.docs.push(d); paintDocs();
        }
        $('#fNextLabel').value = '';
        $('#upStatus').textContent = 'Uploaded. Click Done, then Publish changes.';
      } catch (err) { $('#upStatus').innerHTML = `<span class="warn-text">${esc(err.message)}</span>`; }
    };
    $('#addText').onclick = () => { e.docs.push({ id: uid('d'), type: 'text', label: $('#fNextLabel').value.trim() || 'Notes', body: '' }); $('#fNextLabel').value = ''; paintDocs(); };
    $('#addLink').onclick = () => { e.docs.push({ id: uid('d'), type: 'link', label: $('#fNextLabel').value.trim() || 'Tickets', url: 'https://', note: '' }); $('#fNextLabel').value = ''; paintDocs(); };
    $('#coverBtn').onclick = () => $('#coverPick').click();
    $('#coverPick').onchange = async () => {
      const f = $('#coverPick').files[0]; $('#coverPick').value = '';
      if (!f) return;
      try { const p = await uploadBlob(e.id, f, 'cover-' + f.name, (m) => ($('#upStatus').textContent = m)); ed.uploaded.push(p); e.cover = p; paintCover(); $('#upStatus').textContent = ''; }
      catch (err) { $('#upStatus').innerHTML = `<span class="warn-text">${esc(err.message)}</span>`; }
    };
    $('#coverRm').onclick = () => { e.cover = ''; paintCover(); };
  }
  function uniqueCodeId(name) {
    const b = slugify(name) || 'code';
    let id = b, n = 2;
    while (data.tags.some((t) => t.id === id) || (ed && ed.newCodes.some((t) => t.id === id))) id = b + '-' + n++;
    return id;
  }
  function paintCodes() {
    const all = [...data.tags, ...ed.newCodes];
    $('#codeList').innerHTML = all.length
      ? all.map((t) => `<label><input type="checkbox" value="${esc(t.id)}" ${ed.codes.has(t.id) ? 'checked' : ''}> ${esc(t.name)}</label>`).join('')
      : '<span class="hint">No reusable codes yet — add one below.</span>';
    $$('#codeList input').forEach((cb) => (cb.onchange = () => (cb.checked ? ed.codes.add(cb.value) : ed.codes.delete(cb.value))));
  }
  const trackUploads = (d) => ed.uploaded.push(...[d.path, d.original, ...(d.pages || [])].filter(Boolean));

  function slugHint() {
    const e = ed.ev, h = $('#slugHint');
    const clash = e.slug && data.events.some((x) => x.id !== e.id && (x.slug === e.slug || (x.oldSlugs || []).includes(e.slug)));
    const url = siteBase() + '?e=' + (e.slug || '…');
    h.innerHTML = clash ? `<span class="warn-text">Another event already uses “${esc(e.slug)}”.</span>`
      : (ed.orig && ed.orig.slug && ed.orig.slug !== e.slug ? `<span class="warn-text">Changing this changes the link. Old QR codes will keep working (they're redirected).</span><br>` : '') + esc(url);
  }
  function paintCover() { const p = safePath(ed.ev.cover); $('#coverPrev').style.backgroundImage = p ? `url('${p}')` : ''; $('#coverRm').hidden = !p; }

  function paintDocs() {
    const e = ed.ev, list = $('#docList');
    if (!e.docs.length) { list.innerHTML = '<p class="hint">No documents yet.</p>'; return; }
    list.innerHTML = e.docs.map((d, i) => {
      let extra = '';
      if (d.type === 'pdf') extra = `<div class="file">${esc(d.file || d.path)}</div>`;
      if (d.type === 'word') extra = `<div class="file">${esc(d.file || '')} → shown as a web page${d.convertNote ? ' · ' + esc(d.convertNote) : ''}. Patrons can also download the original.</div>`;
      if (d.type === 'images') extra = `<div class="file">${(d.pages || []).length} image(s)</div>`;
      if (d.type === 'link') extra = `<input data-k="url" data-i="${i}" value="${esc(d.url)}" placeholder="https://…"><input data-k="note" data-i="${i}" value="${esc(d.note || '')}" placeholder="Short note (optional)">`;
      if (d.type === 'text') extra = `<textarea data-k="body" data-i="${i}" placeholder="Type here. Start a line with '# ' to make a heading. Leave a blank line between paragraphs.">${esc(d.body || '')}</textarea>`;
      return `<div class="doc-row"><div class="kind" title="${esc(d.type)}">${DOC_ICON[d.type] || '📄'}</div>
        <div class="info"><input data-k="label" data-i="${i}" value="${esc(d.label)}" list="labelList" aria-label="Tab label">${extra}</div>
        <div class="ctl">
          <button class="btn sm" data-mv="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
          <button class="btn sm" data-mv="1" data-i="${i}" ${i === e.docs.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          <button class="btn sm danger" data-rm="${i}" aria-label="Remove">✕</button></div></div>`;
    }).join('');
    $$('[data-k]', list).forEach((inp) => inp.addEventListener('input', () => (e.docs[+inp.dataset.i][inp.dataset.k] = inp.value)));
    $$('[data-mv]', list).forEach((b) => (b.onclick = () => { const i = +b.dataset.i, j = i + +b.dataset.mv; [e.docs[i], e.docs[j]] = [e.docs[j], e.docs[i]]; paintDocs(); }));
    $$('[data-rm]', list).forEach((b) => (b.onclick = () => { if (confirm('Remove this document?')) { e.docs.splice(+b.dataset.rm, 1); paintDocs(); } }));
  }

  function closeEditor(save) {
    if (!ed) return;
    const e = ed.ev;
    if (save) {
      e.title = e.title.trim();
      if (!e.title) { $('#edMsg').textContent = 'Give the event a title.'; return; }
      e.slug = slugify(e.slug || e.title) || 'event';
      if (data.events.some((x) => x.id !== e.id && (x.slug === e.slug || (x.oldSlugs || []).includes(e.slug)))) { $('#edMsg').textContent = 'That web address name is taken.'; return; }
      const fromD = DPS.parseDay(e.showFrom), untilD = DPS.parseDay(e.showUntil, true);
      if (fromD && untilD && untilD <= fromD) { $('#edMsg').textContent = 'The program expires before it opens.'; return; }
      if (untilD && untilD < new Date() && e.status === 'live' && !confirm('That expiration time has already passed, so patrons won’t see this program. Save anyway?')) return;
      const badLink = e.docs.find((d) => d.type === 'link' && !safeUrl(d.url));
      if (badLink) { $('#edMsg').textContent = `“${badLink.label}” needs a link starting with https://`; return; }
      e.docs.forEach((d) => (d.label = (d.label || '').trim() || 'Document'));
      if (ed.orig && ed.orig.slug && ed.orig.slug !== e.slug) e.oldSlugs = [...new Set([...(e.oldSlugs || []), ed.orig.slug])].filter((s) => s !== e.slug);
      if (e.status === 'live' && !e.docs.length && !confirm('This event is Live but has no documents. Save anyway?')) return;
      // files no longer referenced → delete on publish
      if (ed.orig) { const keep = new Set(filesOf(e)); pendingDeletes.push(...filesOf(ed.orig).filter((p) => !keep.has(p))); }
      const unused = ed.uploaded.filter((p) => !new Set(filesOf(e)).has(p));
      pendingDeletes.push(...unused);
      if (ed.orig) Object.assign(ed.orig, e); else data.events.push(e);
      // reusable-code membership
      data.tags.push(...ed.newCodes);
      data.tags.forEach((t) => {
        t.events = (t.events || []).filter((id) => id !== e.id);
        if (ed.codes.has(t.id)) t.events.push(e.id);
      });
      setDirty(true);
    } else if (ed.uploaded.length) {
      // discard files uploaded during a cancelled edit
      const toss = ed.uploaded.slice();
      Promise.all(toss.map((p) => deleteFile(p).catch(() => {})));
    }
    ed = null;
    $('#editor').close();
    render();
  }
  $('#edDone').onclick = () => closeEditor(true);
  $('#edCancel').onclick = () => closeEditor(false);
  $('#editor').addEventListener('cancel', (ev) => { ev.preventDefault(); closeEditor(false); });
  $('#editor .x').onclick = (ev) => { ev.preventDefault(); closeEditor(false); };

  /* ---------------- stations (venue QR/NFC that point to whatever you assign) ---------------- */
  function renderStations() {
    const live = (id) => { const ev = data.events.find((e) => e.id === id); return ev && availability(ev).live; };
    const nowText = (t) => {
      const { live: l, upcoming: u } = DPS.tagEvents(data, t);
      if (l.length === 1) return `Opens now: <b>${esc(l[0].title)}</b>`;
      if (l.length > 1) return `Opens now: a menu of ${l.length} programs`;
      return u.length ? `Nothing live · next: <b>${esc(u[0].title)}</b> at ${esc(fmtShort(availability(u[0]).from))}` : 'Nothing live or scheduled';
    };
    $('#view').innerHTML = `
      <div class="toolbar"><p class="muted" style="margin:0;max-width:640px">Print a <b>reusable code</b> once — e.g. one for all <b>Theatre Performances</b>, one for all <b>Music Concerts</b> — and keep using it. Each program is attached to a code (tick it in the event editor) and has an open and expiration time, so the same code always opens whatever is current. If two overlap, patrons get a short menu.</p>
        <button class="btn primary" id="newSt">＋ New code</button></div>
      ${data.tags.length ? `<div class="st-list">${data.tags.map((t, i) => `
        <div class="st"><div class="st-head">
          <div class="row" style="flex:1"><input data-tn="${i}" value="${esc(t.name)}" aria-label="Code name" style="max-width:280px">
            <span class="muted" style="font-size:.8rem">${esc(stationUrl(t))}</span></div>
          <div class="row"><button class="btn sm" data-tq="${i}">QR / NFC</button><a class="btn sm" href="${esc(stationUrl(t))}" target="_blank" rel="noopener">Open ↗</a>
          <button class="btn sm danger" data-td="${i}">Delete</button></div></div>
          <p class="hint" style="margin:0 0 8px">${nowText(t)}</p>
          <div class="st-evs">${data.events.length ? data.events.map((ev) => `<label><input type="checkbox" data-te="${i}" value="${esc(ev.id)}" ${(t.events || []).includes(ev.id) ? 'checked' : ''}> ${esc(ev.title)} ${live(ev.id) ? '<span class="badge live">live</span>' : ''}</label>`).join('') : '<span class="muted">Create events first.</span>'}</div>
        </div>`).join('')}</div>` : `<div class="empty-box">No reusable codes yet. Make one for each kind of event — Theatre Performances, Music Concerts, Dance — or one for a place like the Lobby.</div>`}`;
    $('#newSt').onclick = () => {
      const name = prompt('Name for this reusable code (e.g. Theatre Performances, Music Concerts, Lobby):', '');
      if (!name || !name.trim()) return;
      data.tags.push({ id: uniqueCodeId(name), name: name.trim(), events: [] });
      setDirty(true); renderStations();
    };
    $$('[data-tn]').forEach((inp) => inp.addEventListener('input', () => { data.tags[+inp.dataset.tn].name = inp.value; setDirty(true); }));
    $$('[data-te]').forEach((cb) => (cb.onchange = () => {
      const t = data.tags[+cb.dataset.te];
      t.events = $$(`[data-te="${cb.dataset.te}"]:checked`).map((c) => c.value);
      setDirty(true);
    }));
    $$('[data-tq]').forEach((b) => (b.onclick = () => { const t = data.tags[+b.dataset.tq]; openQr(t.name, stationUrl(t), t.name, 'Digital programs'); }));
    $$('[data-td]').forEach((b) => (b.onclick = () => {
      const t = data.tags[+b.dataset.td];
      if (confirm(`Delete the code “${t.name}”? Copies already printed will show the list of current events instead.`)) { data.tags.splice(+b.dataset.td, 1); setDirty(true); renderStations(); }
    }));
  }

  /* ---------------- settings ---------------- */
  function renderSettings() {
    const s = data.settings;
    $('#view').innerHTML = `
      <div class="panel"><div class="grid2">
        <label>Organization name<input id="sOrg" value="${esc(s.orgName)}"></label>
        <label>Small heading<input id="sTag" value="${esc(s.tagline)}"></label>
        <label>Footer text<input id="sFoot" value="${esc(s.footer)}" placeholder="Please silence your phone during the performance."></label>
        <label>Default accent color<input id="sAcc" type="color" value="${esc(safeColor(s.accent))}"></label>
      </div></div>
      <div class="panel"><strong>Backup</strong><p class="hint">Everything except the uploaded files lives in one small file. Download a copy now and then.</p>
        <div class="row"><button class="btn" id="dlJson">Download events.json</button>
        <label class="btn" style="flex-direction:row">Restore from file<input type="file" id="upJson" accept=".json,application/json" hidden></label></div></div>`;
    const bind = (id, k) => $(id).addEventListener('input', () => { s[k] = $(id).value; setDirty(true); });
    bind('#sOrg', 'orgName'); bind('#sTag', 'tagline'); bind('#sFoot', 'footer'); bind('#sAcc', 'accent');
    $('#dlJson').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = 'events-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
    };
    $('#upJson').onchange = async () => {
      const f = $('#upJson').files[0]; if (!f) return;
      try { const d = DPS.normalize(JSON.parse(await f.text())); if (!confirm(`Replace current data with ${d.events.length} event(s) from the file?`)) return; data = d; setDirty(true); render(); }
      catch { toast('That file isn’t a valid backup.', true); }
    };
  }

  /* ---------------- QR + NFC + printing ---------------- */
  function qrSvg(text, px = 240) {
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), q = 4, size = n + q * 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }

  function openQr(title, url, cardTitle, cardSub) {
    $('#qrTitle').textContent = 'QR & NFC — ' + title;
    const nfc = 'NDEFReader' in window;
    $('#qrBody').innerHTML = `
      <div class="qr-wrap">${qrSvg(url)}
        <div class="url-box">${esc(url)}</div>
        <div class="row" style="justify-content:center">
          <button class="btn" id="qCopy">Copy link</button>
          <button class="btn" id="qPng">Download PNG</button>
          <button class="btn" id="qSvg">Download SVG</button>
        </div>
      </div>
      <fieldset style="margin-top:16px"><legend>Print</legend>
        <div class="grid2">
          <label>Layout<select id="pLayout">
            <option value="tent">Table tents — 2 per page, fold in half</option>
            <option value="sign">Sign — 1 per page</option>
            <option value="cards">Cards — 4 per page</option>
            <option value="stickers">Stickers — 12 per page</option></select></label>
          <label>Line under the code<input id="pCall" value="Scan or tap for the digital program"></label>
          <label>Copies (pages)<input id="pCopies" type="number" min="1" max="50" value="1"></label>
          <label class="span2" style="flex-direction:row;align-items:center;gap:8px;color:var(--text)"><input type="checkbox" id="pNfc" checked> Show a “Tap your phone here” target (stick the NFC tag on the back, right behind it)</label>
        </div>
        <button class="btn primary" id="pGo">Print…</button>
      </fieldset>
      <fieldset><legend>NFC tags — write as many as you have signs</legend>
        ${nfc ? `<p class="hint">Press Start, then touch each blank tag (NTAG213/215/216) to the back of this phone, one after another. Every tag gets this same link.</p>
          <label style="flex-direction:row;align-items:center;gap:8px;color:var(--text)"><input type="checkbox" id="nLock"> Lock each tag after writing (permanent — stops anyone from rewriting a public sign; the link never needs to change)</label>
          <div class="row" style="margin-top:8px"><button class="btn primary" id="nWrite">Start writing tags</button><button class="btn" id="nStop" hidden>Stop</button></div>
          <p id="nMsg" class="hint" aria-live="polite"></p>`
        : `<p class="hint">Writing tags works in Chrome on an Android phone — open this manager there. Or use the free <b>NFC Tools</b> app on any phone: Write → Add a record → URL → paste the link above (to lock a tag, NFC Tools → Other → Lock tag). Every iPhone XS or newer reads the tags without an app.</p>`}
        <p class="hint">Tips: tags don't read through metal — on metal signs use “on-metal” tags. Stick the tag behind the printed tap target. Test each sign with a phone before hanging it.</p>
      </fieldset>`;
    $('#qCopy').onclick = () => navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => toast('Copy failed', true));
    const fname = slugify(title) || 'qr';
    $('#qSvg').onclick = () => download(new Blob([qrSvg(url, 1024)], { type: 'image/svg+xml' }), fname + '-qr.svg');
    $('#qPng').onclick = () => {
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 1200; c.getContext('2d').drawImage(img, 0, 0, 1200, 1200); c.toBlob((b) => download(b, fname + '-qr.png')); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg(url, 1200));
    };
    $('#pGo').onclick = () => printCards({ url, title: cardTitle, sub: cardSub, layout: $('#pLayout').value, call: $('#pCall').value, nfc: $('#pNfc').checked, copies: Math.max(1, Math.min(50, +$('#pCopies').value || 1)) });
    if (nfc) {
      $('#nWrite').onclick = () => writeTags(url);
      $('#nStop').onclick = stopTags;
    }
    $('#qrDlg').showModal();
  }
  $('#qrDlg').addEventListener('close', () => stopTags());

  // Batch NFC writing: keeps going tag after tag until Stop (or the dialog closes).
  let tagRun = null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function stopTags() {
    if (!tagRun) return;
    tagRun.ctl.abort();
    tagRun = null;
    const s = $('#nStop'), w = $('#nWrite');
    if (s) s.hidden = true;
    if (w) w.disabled = false;
  }
  async function writeTags(url) {
    stopTags();
    const run = (tagRun = { ctl: new AbortController(), n: 0 });
    const m = $('#nMsg'), lock = $('#nLock').checked;
    $('#nWrite').disabled = true; $('#nStop').hidden = false;
    const w = new NDEFReader();
    while (tagRun === run) {
      m.textContent = run.n ? `✅ ${run.n} tag${run.n === 1 ? '' : 's'} written. Move that tag away, then touch the next one…` : 'Touch the first tag to the back of the phone…';
      try {
        await w.write({ records: [{ recordType: 'url', data: url }] }, { signal: run.ctl.signal });
        if (lock) await w.makeReadOnly({ signal: run.ctl.signal });
        run.n++;
        if (navigator.vibrate) navigator.vibrate(120);
        m.textContent = `✅ ${run.n} written${lock ? ' and locked' : ''}. Move it away…`;
        await sleep(2500); // time to swap tags so the same one isn't written twice
      } catch (e) {
        if (e.name === 'AbortError' || tagRun !== run) break;
        m.textContent = '❌ ' + (e.name === 'NotAllowedError' ? 'NFC permission was blocked — allow NFC for this site in Chrome settings.' : e.message + ' — try that tag again.');
        if (e.name === 'NotAllowedError' || e.name === 'NotSupportedError') break;
        await sleep(2000);
      }
    }
    if (tagRun === run) stopTags();
    m.textContent = `Done — ${run.n} tag${run.n === 1 ? '' : 's'} written${lock && run.n ? ' and locked' : ''}.`;
  }
  const TAP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="#222" stroke-width="2" stroke-linecap="round"><path d="M6 8.5a5 5 0 0 1 0 7"/><path d="M9.5 6a9 9 0 0 1 0 12"/><path d="M13 3.5a13 13 0 0 1 0 17"/></svg>';
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

  function printCards({ url, title, sub, layout, call, nfc, copies = 1 }) {
    const org = data.settings.orgName || '';
    const per = { tent: 2, sign: 1, cards: 4, stickers: 12 }[layout];
    const short = url.replace(/^https:\/\//, '');
    const card = (flip) => `<div class="c ${flip ? 'flip' : ''}">
        ${layout !== 'stickers' ? `<div class="org">${esc(org)}</div><div class="t">${esc(title)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}` : ''}
        <div class="q">${qrSvg(url, 600)}</div>
        <div class="call">${esc(call)}</div>
        ${nfc ? `<div class="nfc"><span class="tap">${TAP_ICON}</span><span>Tap your phone here</span></div>` : ''}
        ${layout === 'sign' || layout === 'tent' ? `<div class="u">${esc(short)}</div>` : ''}
      </div>`;
    const cells = layout === 'tent' ? `<div class="tent">${card(true)}${card(false)}</div><div class="tent">${card(true)}${card(false)}</div>` : Array.from({ length: per }, () => card(false)).join('');
    const sheets = Array.from({ length: copies }, () => `<div class="sheet">${cells}</div>`).join('');
    const css = `
      @page { size: letter; margin: 0.4in; }
      body { margin: 0; font-family: Georgia, 'Palatino Linotype', serif; color: #111; }
      .sheet { display: grid; width: 7.7in; height: 10.2in; break-after: page; ${layout === 'sign' ? 'grid-template: 1fr / 1fr;' : layout === 'cards' ? 'grid-template: 1fr 1fr / 1fr 1fr;' : layout === 'stickers' ? 'grid-template: repeat(4,1fr) / repeat(3,1fr);' : 'grid-template: 1fr 1fr / 1fr;'} }
      .c { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: .2in; border: 1px dashed #bbb; overflow: hidden; }
      .tent { display: grid; grid-template-rows: 1fr 1fr; border: 1px dashed #bbb; }
      .tent .c { border: none; } .tent .c.flip { transform: rotate(180deg); border-bottom: 1px dotted #999; }
      .org { font: 600 ${layout === 'sign' ? 14 : 9}pt system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; color: #555; }
      .t { font-size: ${layout === 'sign' ? 40 : layout === 'tent' ? 22 : 16}pt; margin: .06in 0 0; line-height: 1.1; }
      .s { font-style: italic; color: #444; font-size: ${layout === 'sign' ? 16 : 10}pt; }
      .q svg { width: ${layout === 'sign' ? '4.6in' : layout === 'tent' ? '2.6in' : layout === 'cards' ? '2.3in' : '1.6in'}; height: auto; display: block; margin: .12in auto .06in; }
      .call { font: 600 ${layout === 'sign' ? 20 : layout === 'stickers' ? 8 : 11}pt system-ui, sans-serif; }
      .sheet:last-child { break-after: auto; }
      .nfc { display: flex; align-items: center; gap: .1in; font: 600 ${layout === 'sign' ? 16 : 8}pt system-ui, sans-serif; color: #222; margin-top: ${layout === 'sign' ? '.2in' : '.05in'}; }
      .tap { display: grid; place-items: center; width: ${layout === 'sign' ? '1.1in' : layout === 'stickers' ? '.35in' : '.55in'}; height: ${layout === 'sign' ? '1.1in' : layout === 'stickers' ? '.35in' : '.55in'}; border: 2px dashed #333; border-radius: 50%; }
      .tap svg { width: 60%; height: 60%; }
      .u { font: ${layout === 'sign' ? 12 : 8}pt ui-monospace, monospace; color: #666; margin-top: .06in; }`;
    const w = window.open('', '_blank');
    if (!w) return toast('Allow pop-ups to print.', true);
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)} — QR</title><style>${css}</style></head><body>${sheets}<script>onload=()=>setTimeout(()=>print(),250)<\/script></body></html>`);
    w.document.close();
  }

  /* ---------------- boot ---------------- */
  $('#cfgOwner').value = cfg.owner; $('#cfgRepo').value = cfg.repo; $('#cfgBranch').value = cfg.branch; $('#cfgSite').value = cfg.site; $('#cfgToken').value = cfg.token;
  $('#connectBtn').onclick = connect;
  $('#forgetBtn').onclick = () => { cfg.token = ''; $('#cfgToken').value = ''; store.set('dps.cfg', cfg); connected = false; paintConn(); toast('Token removed from this browser.'); };
  $('#saveBtn').onclick = publish;
  $('#reloadBtn').onclick = async () => {
    if (dirty && !confirm('Discard unpublished changes and reload?')) return;
    try { connected ? await loadFromGitHub() : await loadLocal(); toast('Reloaded'); } catch (e) { toast(e.message, true); }
  };
  $$('.tabs .tab').forEach((b) => (b.onclick = () => { view = b.dataset.view; render(); }));
  async function loadLocal() { try { data = await DPS.loadData(); } catch { data = DPS.normalize({}); } setDirty(false); render(); }

  paintConn();
  if (cfg.token) connect(); else { $('#setup').open = true; loadLocal(); }
})();
