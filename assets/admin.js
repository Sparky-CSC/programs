/* Digital Program System — manager.
   People sign in with their @culver.edu Google account; the programs-api server checks their role
   (admin or editor) and does the saving, so nobody needs a GitHub token. */
(() => {
  const { esc, safeUrl, safeColor, slugify, availability } = DPS;
  const fileUrl = DPS.fileUrl;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const siteBase = () => new URL('./', location.href).href.replace(/^http:\/\/localhost:\d+\//, 'https://sparky-csc.github.io/programs/');

  /* ---------------- state ---------------- */
  let data = DPS.normalize({});
  let version = 0;
  let me = null;             // { email, name, role }
  let dirty = false;
  let pendingDeletes = [];   // stored file paths to remove after the next publish
  let view = 'events';
  let evFilter = 'all';
  let dirtySince = 0, lastSaved = null, publishing = false, autoOff = false;
  const AUTO_KEY = 'dps.autosave';
  const autoMins = () => { try { const v = localStorage.getItem(AUTO_KEY); return v == null ? 5 : +v; } catch { return 5; } };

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
    if (v && !dirtySince) dirtySince = Date.now();
    if (!v) dirtySince = 0;
    $('#saveBtn').disabled = !v;
    paintSaveState();
  }
  function paintSaveState() {
    const m = $('#dirtyMark');
    if (!m) return;
    const mins = autoMins();
    m.classList.toggle('saved', !dirty);
    if (dirty) {
      const left = mins > 0 && !autoOff ? Math.ceil((dirtySince + mins * 60000 - Date.now()) / 60000) : null;
      m.textContent = left == null ? 'Unsaved changes' : left <= 0 ? 'Auto-publishing…' : `Unsaved. Auto-publishes in ${left} min`;
      m.hidden = false;
    } else if (lastSaved) {
      m.textContent = 'Published ' + lastSaved.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      m.hidden = false;
    } else m.hidden = true;
  }
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------------- Google sign-in ---------------- */
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
  };
  let idToken = store.get('dps.idt');
  const tokenExp = (t) => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch { return 0; } };
  const tokenOk = () => idToken && tokenExp(idToken) > Date.now() + 60000;

  let gsiInit = false;
  function gsiReady() {
    if (gsiInit || !(window.google && google.accounts && google.accounts.id)) return;
    gsiInit = true;
    google.accounts.id.initialize({
      client_id: DPS.GOOGLE_CLIENT_ID,
      callback: (resp) => { idToken = resp.credential; store.set('dps.idt', idToken); start(); },
      auto_select: true,
      cancel_on_tap_outside: false,
      itp_support: true,
    });
    google.accounts.id.renderButton($('#gsiBtn'), { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'pill' });
    if (tokenOk()) start(); else google.accounts.id.prompt();
  }
  window.DPSAdmin = { gsiReady };
  gsiReady();

  function showGate(msg, extraHtml = '') {
    $('#app').hidden = true;
    $('#gate').hidden = false;
    $('#gateMsg').innerHTML = msg || 'Use your Culver-Stockton Google account (@culver.edu).';
    $('#gateExtra').innerHTML = extraHtml;
    ['#userPill', '#reloadBtn', '#saveBtn'].forEach((s) => ($(s).hidden = !(me && me.role)));
    $('#signOutBtn').hidden = !me;
  }

  async function api(action, payload = {}) {
    if (!tokenOk()) {
      idToken = null; store.set('dps.idt', null);
      if (window.google) google.accounts.id.prompt();
      showGate('Your sign-in expired. Please sign in again. Your unpublished changes are still here.');
      $('#app').hidden = !me; // keep work visible underneath
      throw new Error('Please sign in again, then try that again.');
    }
    const r = await fetch(DPS.API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
      body: JSON.stringify({ action, ...payload }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { idToken = null; store.set('dps.idt', null); }
    if (!r.ok) { const e = new Error(j.error || 'Error ' + r.status); e.status = r.status; throw e; }
    return j;
  }

  async function start() {
    try {
      me = await api('whoami');
    } catch (e) {
      return showGate(esc(e.message));
    }
    if (!me.role) {
      showGate(
        `Signed in as <b>${esc(me.email)}</b>, but you don’t have access yet.`,
        me.pending
          ? '<p class="muted">Your request is waiting for an admin to approve it.</p>'
          : '<button class="btn primary" id="reqBtn">Request access</button>'
      );
      if ($('#reqBtn')) $('#reqBtn').onclick = async () => {
        try { await api('request_access', { name: me.name }); showGate(`Request sent for <b>${esc(me.email)}</b>.`, '<p class="muted">Once an admin approves it, reload this page.</p>'); }
        catch (e) { toast(e.message, true); }
      };
      return;
    }
    $('#gate').hidden = true;
    $('#app').hidden = false;
    $('#userPill').hidden = $('#signOutBtn').hidden = $('#reloadBtn').hidden = $('#saveBtn').hidden = false;
    $('#userPill').textContent = `${me.name || me.email} · ${me.role === 'admin' ? 'Admin' : 'Editor'}`;
    $('#usersTab').hidden = me.role !== 'admin';
    if (!dirty) await loadData();
    else render();
  }

  async function loadData() {
    const d = await api('get_data');
    data = DPS.normalize(d.data);
    version = d.version;
    pendingDeletes = [];
    autoOff = false;
    const changed = migrate(data);
    setDirty(changed);
    render();
  }

  function uniqueListId(list, name, prefix) {
    const b = slugify(name).slice(0, 30) || prefix;
    let id = b, n = 2;
    while (list.some((x) => x.id === id)) id = b + '-' + n++;
    return id;
  }
  /** Turn older free-typed venue/department text into list entries. Returns true if anything changed. */
  function migrate(d) {
    let changed = false;
    const idFor = (list, name, prefix) => {
      name = String(name || '').trim();
      if (!name) return '';
      let x = list.find((i) => i.name.toLowerCase() === name.toLowerCase());
      if (!x) { x = { id: uniqueListId(list, name, prefix), name }; list.push(x); }
      return x.id;
    };
    if (!d.venues.length && !d.events.some((e) => e.venue || e.venueId)) {
      d.venues.push({ id: 'pac', name: 'Robert W. Brown Performing Arts Center' });
      changed = true;
    }
    d.events.forEach((e) => {
      if (e.venue && !e.venueId) { e.venueId = idFor(d.venues, e.venue, 'venue'); changed = true; }
      if ('venue' in e) { delete e.venue; changed = true; }
      if (e.dept && !e.deptId) { e.deptId = idFor(d.depts, e.dept, 'dept'); changed = true; }
      if ('dept' in e) { delete e.dept; changed = true; }
    });
    d.tags.forEach((t) => {
      if (t.dept && !t.deptId) { t.deptId = idFor(d.depts, t.dept, 'dept'); changed = true; }
      if ('dept' in t) { delete t.dept; changed = true; }
    });
    if (!d.types.length) {
      d.types.push({ id: 'theatre-performance', name: 'Theatre Performance', icon: '🎭' },
        { id: 'concert', name: 'Concert', icon: '🎵' }, { id: 'lecture', name: 'Lecture', icon: '🎓' });
      changed = true;
    }
    d.depts.forEach((x) => {
      if (!('icon' in x)) { x.icon = /music|choir|band/i.test(x.name) ? '🎵' : /theat|drama/i.test(x.name) ? '🎭' : ''; changed = true; }
    });
    return changed;
  }

  async function publish(auto) {
    if (publishing || !dirty) return;
    publishing = true;
    const btn = $('#saveBtn');
    btn.disabled = true; btn.textContent = 'Publishing…';
    try {
      const snapshot = JSON.stringify(data);
      const res = await api('save_data', { data, version });
      version = res.version;
      const dels = pendingDeletes.splice(0);
      if (dels.length) api('delete_files', { paths: dels }).catch(() => {});
      lastSaved = new Date();
      if (JSON.stringify(data) === snapshot) setDirty(false);
      else dirtySince = Date.now(); // more edits came in while saving
      if (!auto) toast('Published. Phones will see it within a minute.');
    } catch (e) {
      if (auto) autoOff = true; // don't keep retrying; the button still works
      toast((auto ? 'Auto-publish stopped: ' : 'Publish failed: ') + e.message, true);
    } finally {
      publishing = false;
      btn.textContent = 'Publish changes'; btn.disabled = !dirty;
      paintSaveState();
    }
  }
  // Auto-publish: every 15 s check whether unsaved changes are older than the chosen interval.
  setInterval(() => {
    if (dirty && !publishing && !autoOff && me && me.role && autoMins() > 0 && tokenOk() &&
        Date.now() - dirtySince >= autoMins() * 60000) publish(true);
    paintSaveState();
  }, 15000);

  /* ---------------- uploads ---------------- */
  const MAX_MB = 45;
  const cleanName = (n) => n.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').slice(-60);
  const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

  async function uploadBlob(evId, blob, name, onStatus) {
    if (blob.size > MAX_MB * 1024 * 1024) throw new Error(`${name} is ${(blob.size / 1048576).toFixed(1)} MB. Keep files under ${MAX_MB} MB (export the PDF at a smaller size).`);
    const path = `files/${evId}/${stamp()}-${cleanName(name)}`;
    onStatus && onStatus(`Uploading ${name}…`);
    const { signedUrl } = await api('upload_url', { path });
    const fd = new FormData();
    fd.append('cacheControl', '3600');
    fd.append('', blob, cleanName(name));
    const r = await fetch(signedUrl, { method: 'PUT', body: fd, headers: { 'x-upsert': 'true' } });
    if (!r.ok) throw new Error(`Upload of ${name} failed (${r.status}).`);
    return path;
  }
  const deleteFiles = (paths) => (paths.length ? api('delete_files', { paths }).catch(() => {}) : Promise.resolve());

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

  /* ---------------- dates ---------------- */
  const fmtShort = (d) => d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInput = (s, endOfDay) => {
    const d = DPS.parseDay(s, endOfDay);
    return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  };
  const fromLocalInput = (v) => (v ? new Date(v).toISOString() : '');
  function windowText(ev) {
    const f = DPS.parseDay(ev.showFrom), u = DPS.parseDay(ev.showUntil, true);
    if (!f && !u) return 'No time limit';
    return (f ? fmtShort(f) : 'now') + ' → ' + (u ? fmtShort(u) : 'no end');
  }
  function statusOf(ev) {
    const a = availability(ev);
    if (a.live) return ['live', 'Live now'];
    if (a.reason === 'upcoming') return ['sched', 'Opens ' + (DPS.hasTime(ev.showFrom) ? fmtShort(a.from) : a.from.toLocaleDateString())];
    if (a.reason === 'closed') return ['closed', ev.status === 'archived' ? 'Archived' : 'Expired'];
    return ['draft', 'Draft'];
  }
  const codesOf = (ev) => data.tags.filter((t) => (t.events || []).includes(ev.id));
  const allCodesOf = (ev) => data.tags.filter((t) => DPS.tagMatches(data, t, ev));
  const eventUrl = (ev) => siteBase() + '?e=' + encodeURIComponent(ev.slug);
  const stationUrl = (t) => siteBase() + '?t=' + encodeURIComponent(t.id);

  /* ---------------- rendering ---------------- */
  function render() {
    $$('.tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
    if (view === 'events') renderEvents();
    else if (view === 'stations') renderStations();
    else if (view === 'tags') renderTags();
    else if (view === 'users') renderUsers();
    else if (view === 'lists') renderLists();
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
        <div class="filters">${chip('all', 'All')}${chip('live', 'Live')}${chip('sched', 'Scheduled')}${chip('draft', 'Drafts')}${chip('closed', 'Expired')}</div>
        <div class="row"><a class="btn" href="${esc(siteBase())}" target="_blank" rel="noopener">View public page ↗</a>
        <button class="btn primary" id="newEv">New event</button></div>
      </div>
      ${evs.length ? `<div class="ev-list">${evs.map((ev) => {
        const [cls, label] = statusOf(ev);
        const cover = fileUrl(ev.cover);
        const docs = (ev.docs || []).map((d) => esc(d.label)).join(', ');
        return `<div class="ev ticket" style="--ev:${safeColor(ev.accent, '#a12b3b')}">
          <div class="stub" ${cover ? `style="background-image:url('${esc(cover)}')"` : ''}>${cover ? '' : DPS.iconHtml(DPS.iconFor(data, ev))}</div>
          <div class="body"><h3>${esc(ev.title)} <span class="badge ${cls}">${esc(label)}</span></h3>
            <div class="sub">${[DPS.typeName(data, ev), DPS.deptFor(data, ev), ev.dates, DPS.venueName(data, ev)].filter(Boolean).map(esc).join('<span class="sep"></span>') || 'No details yet'}</div>
            <div class="sub">${docs ? '<span class="meta-k">Documents</span>' + docs : '<span class="warn-text">No documents yet</span>'}</div>
            <div class="sub"><span class="meta-k">Shows</span>${esc(windowText(ev))}${allCodesOf(ev).length ? '<span class="sep"></span><span class="meta-k">Codes</span>' + allCodesOf(ev).map((t) => esc(t.name)).join(', ') : ''}</div></div>
          <div class="acts">
            <button class="btn sm" data-act="edit" data-id="${esc(ev.id)}">Edit</button>
            <button class="btn sm" data-act="qr" data-id="${esc(ev.id)}">Sign / QR / NFC</button>
            <a class="btn sm" href="${esc(eventUrl(ev))}&preview=1" target="_blank" rel="noopener">Preview</a>
            <button class="btn sm" data-act="dup" data-id="${esc(ev.id)}" title="Copy details and codes (not files) into a new event">Duplicate</button>
            <button class="btn sm danger" data-act="del" data-id="${esc(ev.id)}">Delete</button>
          </div></div>`;
      }).join('')}</div>`
      : `<div class="empty-box">${data.events.length ? 'No events match this filter.' : 'No events yet. Create one and upload its program.'}</div>`}`;
    $$('#view .chip').forEach((c) => (c.onclick = () => { evFilter = c.dataset.f; renderEvents(); }));
    $('#newEv').onclick = () => openEditor(null);
    $$('#view [data-act]').forEach((b) => (b.onclick = () => {
      const ev = data.events.find((e) => e.id === b.dataset.id);
      if (!ev) return;
      if (b.dataset.act === 'edit') openEditor(ev);
      if (b.dataset.act === 'qr') openQr('event', ev);
      if (b.dataset.act === 'dup') {
        const copy = JSON.parse(JSON.stringify(ev));
        Object.assign(copy, { id: uid('e'), title: ev.title + ' (copy)', slug: uniqueSlug(slugify(ev.title + '-copy')), status: 'draft', docs: [], cover: '', oldSlugs: [] });
        data.events.push(copy);
        codesOf(ev).forEach((t) => t.events.push(copy.id));
        setDirty(true); openEditor(copy);
      }
      if (b.dataset.act === 'del') {
        if (!confirm(`Delete “${ev.title}” and its uploaded files?\n\nThis happens when you publish.`)) return;
        pendingDeletes.push(...filesOf(ev));
        data.events = data.events.filter((e) => e !== ev);
        data.tags.forEach((t) => (t.events = (t.events || []).filter((id) => id !== ev.id)));
        setDirty(true); render();
      }
    }));
  }

  const filesOf = (ev) => [ev.cover, ...(ev.docs || []).flatMap((d) => [d.path, d.original, ...(d.pages || [])])].map(DPS.safePath).filter(Boolean);
  function uniqueSlug(base, selfId) {
    base = base || 'event';
    let s = base, n = 2;
    const taken = (x) => data.events.some((e) => e.id !== selfId && (e.slug === x || (e.oldSlugs || []).includes(x)));
    while (taken(s)) s = base + '-' + n++;
    return s;
  }

  /* ---------------- event editor ---------------- */
  let ed = null;
  const DOC_ICON = { pdf: 'PDF', word: 'Word', images: 'Images', link: 'Link', text: 'Text', flipbook: 'Book' };

  function openEditor(ev) {
    const isNew = !ev;
    const start = new Date(); start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 14 * 864e5); end.setHours(23, 59, 0, 0);
    const base = ev ? JSON.parse(JSON.stringify(ev)) : {
      id: uid('e'), title: '', slug: '', subtitle: '', kicker: '', deptId: '', venueId: '', typeId: '', icon: '', dates: '',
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
    const pick = (list, sel, none) => `<option value="">${esc(none)}</option>` + list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    $('#edBody').innerHTML = `
      <fieldset><legend>About the event</legend>
        <div class="grid2">
          <label class="span2">Title *<input id="fTitle" value="${esc(e.title)}" placeholder="Seven Brides for Seven Brothers"></label>
          <label>Department<select id="fDept">${pick(data.depts, e.deptId, 'None')}<option value="__new">Add a department…</option></select></label>
          <label>Event type<select id="fType">${pick(data.types, e.typeId, 'None')}<option value="__new">Add a type…</option></select></label>
          <label class="span2">Icon<span class="row"><button type="button" class="ico-btn" id="fIcon" aria-label="Choose icon"></button><span class="hint" id="fIconHint" style="margin:0"></span></span></label>
          <label>Small heading above title<input id="fKicker" value="${esc(e.kicker)}" placeholder="C-SC Theatre presents"></label>
          <label>Subtitle<input id="fSubtitle" value="${esc(e.subtitle)}" placeholder="A musical in two acts"></label>
          <label>Dates (as shown)<input id="fDates" value="${esc(e.dates)}" placeholder="Feb 19–22, 2027"></label>
          <label class="span2">Venue<select id="fVenue">${pick(data.venues, e.venueId, 'None')}<option value="__new">Add a venue…</option></select></label>
          <label class="span2">Web address name
            <input id="fSlug" value="${esc(e.slug)}" placeholder="seven-brides">
            <span class="hint" id="slugHint"></span></label>
        </div>
        <p class="hint">Department shows at the top of the program page and on signs. Department and venue also decide which reusable QR codes pick this event up automatically. Manage both lists under <b>Venues &amp; Departments</b>.</p>
      </fieldset>
      <fieldset><legend>When patrons can see it</legend>
        <div class="grid2">
          <label>Status<select id="fStatus">
            <option value="draft">Draft: hidden</option>
            <option value="live">Live: visible between the times below</option>
            <option value="archived">Archived: closed</option></select></label>
          <label>Accent color<input id="fAccent" type="color" value="${esc(safeColor(e.accent))}"></label>
          <label>Program opens<input id="fFrom" type="datetime-local" value="${esc(toLocalInput(e.showFrom))}"></label>
          <label>Program expires<input id="fUntil" type="datetime-local" value="${esc(toLocalInput(e.showUntil, true))}"></label>
        </div>
        <div class="row" style="margin-top:8px"><span class="hint" style="margin:0">Expire:</span>
          <button class="btn sm" data-exp="2">2 hrs after it opens</button>
          <button class="btn sm" data-exp="eod">end of that day</button>
          <button class="btn sm" data-exp="clear">never</button></div>
        <p class="hint">Times are Central (this computer's clock). Leave “opens” blank to show it right away. After it expires, the same QR code shows the next program instead.</p>
        <label style="flex-direction:row;align-items:center;gap:8px;color:var(--text);margin-top:6px"><input type="checkbox" id="fNoDl"> Don't offer patrons a PDF download of this program (they can still read it on the page)</label>
      </fieldset>
      <fieldset><legend>Reusable QR codes &amp; NFC tags</legend>
        <p class="hint" style="margin:0 0 8px">Tick the printed codes this program should appear on. While it's live, scanning or tapping that code opens it.</p>
        <div class="st-evs" id="codeList"></div>
        <div class="row" style="margin-top:8px"><input id="newCodeName" placeholder="New code, e.g. Dance Recitals" style="max-width:260px"><button class="btn sm" id="addCode">Add code</button></div>
      </fieldset>
      <fieldset><legend>Documents</legend>
        <div class="docs" id="docList"></div>
        <datalist id="labelList">${labels}</datalist>
        <div class="row">
          <label style="flex:1;min-width:160px">Label for the next document<input id="fNextLabel" list="labelList" placeholder="Program"></label>
        </div>
        <div class="row" style="margin-top:8px">
          <button class="btn primary" id="addFile">Upload file</button>
          <button class="btn primary" id="addFlip">Make a flip book</button>
          <button class="btn" id="addText">Type text</button>
          <button class="btn" id="addLink">Add a link</button>
          <input type="file" id="filePick" hidden multiple accept=".pdf,.docx,.doc,.rtf,.odt,.pages,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.gif,.txt,.md,application/pdf,image/*,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
        </div>
        <p class="hint">PDF (best for designed programs), Word .docx, JPG/PNG/WebP images, or .txt. Each file becomes its own tab, such as Program, Playbill or Schedule. <b>Flip book</b> turns a PDF, Word file or images into pages patrons turn like a printed program, keeping the document’s fonts, colors and layout.</p>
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
    bind('#fSubtitle', 'subtitle'); bind('#fKicker', 'kicker'); bind('#fDates', 'dates');
    bind('#fAccent', 'accent');
    const listSelect = (sel, key, list, what) => ($(sel).onchange = () => {
      let v = $(sel).value;
      if (v === '__new') {
        const name = (prompt(`Name of the new ${what}:`) || '').trim();
        if (name) {
          const hit = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
          v = hit ? hit.id : uniqueListId(list, name, what);
          if (!hit) { list.push({ id: v, name }); setDirty(true); }
          const o = document.createElement('option'); o.value = v; o.textContent = name;
          if (!hit) $(sel).insertBefore(o, $(sel).querySelector('option[value="__new"]'));
        } else v = e[key] || '';
        $(sel).value = v;
      }
      if (key === 'deptId' || key === 'typeId') {
        // Take the department's (or else the type's) color unless this event already has a color of its own.
        const list = key === 'deptId' ? data.depts : data.types;
        const was = (list.find((x) => x.id === e[key]) || {}).color, now = (list.find((x) => x.id === v) || {}).color;
        const deptColor = key === 'typeId' && (data.depts.find((x) => x.id === e.deptId) || {}).color;
        const cur = safeColor(e.accent), site = safeColor(data.settings.accent);
        if (now && !deptColor && (cur === site || (was && cur === safeColor(was)))) { e.accent = safeColor(now); $('#fAccent').value = e.accent; }
      }
      e[key] = v;
      paintCodes();
      paintIcon();
    });
    const paintIcon = () => {
      $('#fIcon').innerHTML = DPS.iconHtml(DPS.iconFor(data, e));
      $('#fIconHint').textContent = e.icon ? 'Chosen for this event. Click to change.' : 'Automatic, from its event type or department. Click to choose or upload your own.';
    };
    paintIcon();
    $('#fIcon').onclick = () => openIconPicker($('#fIcon'), { allowAuto: true, onPick: (v) => { e.icon = v; paintIcon(); } });
    listSelect('#fType', 'typeId', data.types, 'event type');
    listSelect('#fDept', 'deptId', data.depts, 'department');
    listSelect('#fVenue', 'venueId', data.venues, 'venue');
    $('#fFrom').addEventListener('input', () => (e.showFrom = fromLocalInput($('#fFrom').value)));
    $('#fUntil').addEventListener('input', () => (e.showUntil = fromLocalInput($('#fUntil').value)));
    $$('[data-exp]').forEach((b) => (b.onclick = () => {
      const f = DPS.parseDay(e.showFrom) || new Date();
      if (b.dataset.exp === 'clear') e.showUntil = '';
      else if (b.dataset.exp === '2') e.showUntil = new Date(f.getTime() + 2 * 36e5).toISOString();
      else { const d = new Date(f); d.setHours(23, 59, 0, 0); e.showUntil = d.toISOString(); }
      $('#fUntil').value = toLocalInput(e.showUntil, true);
    }));
    $('#fStatus').onchange = () => (e.status = $('#fStatus').value);
    $('#fNoDl').checked = !!e.noDownload;
    $('#fNoDl').onchange = () => { e.noDownload = $('#fNoDl').checked; };
    $('#fSlug').addEventListener('input', () => { ed.slugTouched = true; e.slug = slugify($('#fSlug').value); slugHint(); });
    $('#fSlug').addEventListener('change', () => ($('#fSlug').value = e.slug));
    slugHint();
    paintCodes();
    paintDocs();
    paintCover();
    $('#addCode').onclick = () => {
      const name = $('#newCodeName').value.trim();
      if (!name) return;
      const id = uniqueCodeId(name);
      ed.newCodes.push({ id, name, deptId: '', venueId: '', typeId: '', events: [] });
      ed.codes.add(id);
      $('#newCodeName').value = '';
      paintCodes();
    };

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
    $('#addFlip').onclick = () => openFlipMaker({ label: $('#fNextLabel').value.trim() });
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
      ? all.map((t) => {
          const auto = (t.venueId || t.deptId || t.typeId) && DPS.tagMatches(data, { ...t, events: [] }, ed.ev);
          return `<label title="${auto ? 'Included automatically by its department/venue/type' : ''}"><input type="checkbox" value="${esc(t.id)}" ${auto || ed.codes.has(t.id) ? 'checked' : ''} ${auto ? 'disabled' : ''}> ${esc(t.name)}${auto ? ' <span class="hint" style="margin:0">(automatic)</span>' : ''}</label>`;
        }).join('')
      : '<span class="hint">No reusable codes yet. Add one below.</span>';
    $$('#codeList input').forEach((cb) => (cb.onchange = () => (cb.checked ? ed.codes.add(cb.value) : ed.codes.delete(cb.value))));
  }
  const trackUploads = (d) => ed.uploaded.push(...[d.path, d.original, ...(d.pages || [])].filter(Boolean));

  function slugHint() {
    const e = ed.ev, h = $('#slugHint');
    const clash = e.slug && data.events.some((x) => x.id !== e.id && (x.slug === e.slug || (x.oldSlugs || []).includes(e.slug)));
    const url = siteBase() + '?e=' + (e.slug || '…');
    h.innerHTML = clash ? `<span class="warn-text">Another event already uses “${esc(e.slug)}”.</span>`
      : (ed.orig && ed.orig.slug && ed.orig.slug !== e.slug ? `<span class="warn-text">Changing this changes the event's own link. Old links keep working.</span><br>` : '') + esc(url);
  }
  function paintCover() { const p = fileUrl(ed.ev.cover); $('#coverPrev').style.backgroundImage = p ? `url('${p}')` : ''; $('#coverRm').hidden = !p; }

  function paintDocs() {
    const e = ed.ev, list = $('#docList');
    if (!e.docs.length) { list.innerHTML = '<p class="hint">No documents yet.</p>'; return; }
    list.innerHTML = e.docs.map((d, i) => {
      let extra = '';
      if (d.type === 'pdf') extra = `<div class="file">${esc(d.file || d.path)}</div>`;
      if (d.type === 'word') extra = `<div class="file">${esc(d.file || '')} → shown as a web page${d.convertNote ? ' · ' + esc(d.convertNote) : ''}. Patrons can also download the original. To keep Word’s fonts, colors and layout, make it a flip book.</div>`;
      if (d.type === 'images') extra = `<div class="file">${(d.pages || []).length} image(s)</div>`;
      if (d.type === 'flipbook') extra = `<div class="file">Flip book, ${(d.pages || []).length} page(s)${d.file ? ' from ' + esc(d.file) : ''}${d.convertNote ? ' · ' + esc(d.convertNote) : ''}</div>`;
      if (['pdf', 'word', 'images'].includes(d.type)) extra += `<button class="btn sm flip-it" data-flip="${i}" title="Turn this into a flip book with page-turning">Make it a flip book</button>`;
      if (d.type === 'flipbook') extra += `<button class="btn sm flip-it" data-fedit="${i}" title="Change the page order, remove pages or add more">Rearrange or add pages</button>`;
      if (d.type === 'link') extra = `<input data-k="url" data-i="${i}" value="${esc(d.url)}" placeholder="https://…"><input data-k="note" data-i="${i}" value="${esc(d.note || '')}" placeholder="Short note (optional)">`;
      if (d.type === 'text') extra = `<textarea data-k="body" data-i="${i}" placeholder="Type here. Start a line with '# ' to make a heading. Leave a blank line between paragraphs.">${esc(d.body || '')}</textarea>`;
      return `<div class="doc-row"><div class="kind" title="${esc(d.type)}"><span class="kind-tag">${DOC_ICON[d.type] || 'File'}</span></div>
        <div class="info"><input data-k="label" data-i="${i}" value="${esc(d.label)}" list="labelList" aria-label="Tab label">${extra}</div>
        <div class="ctl">
          <button class="btn sm" data-mv="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
          <button class="btn sm" data-mv="1" data-i="${i}" ${i === e.docs.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          <button class="btn sm danger" data-rm="${i}" aria-label="Remove">✕</button></div></div>`;
    }).join('');
    $$('[data-k]', list).forEach((inp) => inp.addEventListener('input', () => (e.docs[+inp.dataset.i][inp.dataset.k] = inp.value)));
    $$('[data-mv]', list).forEach((b) => (b.onclick = () => { const i = +b.dataset.i, j = i + +b.dataset.mv; [e.docs[i], e.docs[j]] = [e.docs[j], e.docs[i]]; paintDocs(); }));
    $$('[data-rm]', list).forEach((b) => (b.onclick = () => { if (confirm('Remove this document?')) { e.docs.splice(+b.dataset.rm, 1); paintDocs(); } }));
    $$('[data-flip]', list).forEach((b) => (b.onclick = () => flipFromDoc(+b.dataset.flip, b)));
    $$('[data-fedit]', list).forEach((b) => (b.onclick = () => editFlipDoc(+b.dataset.fedit)));
  }

  /* ---------------- Flip Book Maker ---------------- */
  // Files become pages in the browser (DPSFlip.make). Pages can be dragged into a new order, removed, or added to,
  // then they're uploaded as a "flipbook" document: { type: 'flipbook', pages: [paths], sizes: [[w, h]], original?, file? }.
  // A page is { url, w, h, blob } (new, not uploaded yet) or { url, w, h, path } (already stored).
  let fm = null;
  const fmtMB = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

  function openFlipMaker(opts = {}) {
    fm = {
      items: opts.items || [], label: opts.label || '', replace: opts.replace ?? -1, edit: !!opts.edit,
      sources: opts.sources || [], orig: opts.originalPath ? { path: opts.originalPath } : null,
      originalPath: opts.originalPath || '', warnings: 0, view: null, busy: false, focus: 0,
    };
    $('#flipBody').innerHTML = `
      <div class="fbm-drop" id="fbmDrop">
        ${fm.edit ? 'Add pages: drop' : 'Drop'} a PDF, Word (.docx), JPG or PNG here, or <button class="btn sm" id="fbmPickBtn">choose files</button>
        <input type="file" id="fbmPick" hidden multiple accept="${DPSFlip.ACCEPT}">
        <p class="hint">Every page of each file is added to the end of the book. Then drag pages into the order you want.</p></div>
      <div class="fbm-opts">
        <label>Tab label<input id="fbmLabel" list="labelList" placeholder="Program" value="${esc(fm.label)}"></label>
        <label>Sharpness of new pages<select id="fbmQuality"><option value="standard">Standard (smaller, faster on phones)</option><option value="high">High (fine print, larger files)</option></select></label>
        <label>Word files<select id="fbmWord"><option value="exact">Keep the document’s look (fonts, colors, layout)</option><option value="reflow">Reflow the text onto new pages</option></select></label>
        <label id="fbmPaperWrap" hidden>Page size for reflowed text<select id="fbmPaper">${Object.entries(DPSFlip.PAPER).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('')}</select></label>
      </div>
      <div id="fbmStatus" class="hint"></div>
      <div class="fbm-pages-head" id="fbmPagesHead" hidden>
        <h3>Pages <span class="hint" id="fbmCount"></span></h3>
        <span class="hint">Drag a page to move it, or use ‹ ›. The cover shows alone; after that, pages 2–3, 4–5… face each other.</span>
        <button class="btn sm" id="fbmBlank" title="Add an empty white page at the end">Add a blank page</button>
      </div>
      <ol class="fbm-grid" id="fbmGrid" aria-label="Pages"></ol>
      <div class="fbm-preview" id="fbmPreview" hidden></div>`;
    $('#flipMsg').textContent = '';
    $('#flipAdd').textContent = fm.edit ? 'Save pages' : 'Add to event';
    $('#fbmPickBtn').onclick = (ev) => { ev.preventDefault(); $('#fbmPick').click(); };
    $('#fbmPick').onchange = () => { const f = [...$('#fbmPick').files]; $('#fbmPick').value = ''; addFlipFiles(f); };
    const drop = $('#fbmDrop');
    drop.addEventListener('dragover', (ev) => { if (ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); drop.classList.add('over'); } });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); addFlipFiles([...ev.dataTransfer.files]); });
    $('#fbmLabel').oninput = () => (fm.label = $('#fbmLabel').value);
    $('#fbmWord').onchange = () => ($('#fbmPaperWrap').hidden = $('#fbmWord').value !== 'reflow');
    $('#fbmBlank').onclick = addBlankPage;
    bindPageDrag();
    paintFlipPages();
    $('#flipDlg').showModal();
    if (opts.files && opts.files.length) addFlipFiles(opts.files);
  }

  // Convert files and add their pages to the end of the book.
  async function addFlipFiles(files) {
    if (!fm || fm.busy) return;
    const ok = files.filter((f) => DPSFlip.kindOf(f));
    const bad = files.filter((f) => !DPSFlip.kindOf(f));
    if (bad.length) $('#fbmStatus').innerHTML = `<span class="warn-text">${esc(bad.map((f) => f.name).join(', '))}: use PDF, Word (.docx), JPG, PNG, WebP or GIF. Export other formats to PDF first.</span>`;
    if (!ok.length) return;
    fm.busy = true; paintFlipPages();
    const st = (m) => ($('#fbmStatus').innerHTML = esc(m) + '<div class="progress"><i></i></div>');
    const firstNew = fm.items.length;
    try {
      for (const f of ok) {
        const out = await DPSFlip.make([f], { quality: $('#fbmQuality').value, word: $('#fbmWord').value, paper: $('#fbmPaper').value, onStatus: (m) => st('Making pages: ' + m) });
        if (!fm) return;
        fm.items.push(...out.pages.map((p) => ({ blob: p.blob, w: p.w, h: p.h, url: URL.createObjectURL(p.blob) })));
        fm.warnings += out.warnings;
        fm.sources.push(f.name);
        // The source stays downloadable only when the whole book comes from one PDF or Word file.
        fm.orig = fm.sources.length === 1 && DPSFlip.kindOf(f) !== 'image'
          ? (f.__existing && fm.originalPath ? { path: fm.originalPath } : { file: f }) : null;
      }
      const size = fm.items.reduce((a, p) => a + (p.blob ? p.blob.size : 0), 0);
      $('#fbmStatus').textContent = `Added ${fm.items.length - firstNew} page(s)${size ? ` (${fmtMB(size)} to upload)` : ''}.${fm.warnings ? ` ${fm.warnings} Word formatting item(s) were simplified.` : ''}`;
      fm.focus = firstNew;
    } catch (err) {
      $('#fbmStatus').innerHTML = `<span class="warn-text">${esc(err.message || String(err))}</span>`;
    } finally {
      if (fm) { fm.busy = false; paintFlipPages(); refreshFlipPreview(); }
    }
  }

  async function addBlankPage() {
    if (!fm || fm.busy) return;
    const ref = fm.items.find((p) => p.w) || { w: 1035, h: 1600 };
    const c = document.createElement('canvas');
    c.width = ref.w; c.height = ref.h;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    fm.items.push({ blob, w: ref.w, h: ref.h, url: URL.createObjectURL(blob), blank: true });
    fm.focus = fm.items.length - 1;
    paintFlipPages(); refreshFlipPreview();
    $('#fbmStatus').textContent = 'Blank page added at the end. Drag it where you want it.';
  }

  function paintFlipPages() {
    if (!fm) return;
    const n = fm.items.length;
    $('#fbmPagesHead').hidden = !n;
    $('#fbmCount').textContent = n ? `${n} page${n === 1 ? '' : 's'}` : '';
    $('#fbmGrid').innerHTML = fm.items.map((p, i) => `<li class="fbm-pg${i === 0 ? ' cover' : ''}${i % 2 ? ' lft' : ' rgt'}" data-i="${i}">
        <div class="thumb" title="Drag to move"><img src="${esc(p.url)}" alt="Page ${i + 1}" draggable="false" loading="lazy">
          <button class="pg-b rm" data-prm="${i}" title="Remove this page" aria-label="Remove page ${i + 1}">✕</button></div>
        <div class="pg-bar"><button class="pg-b" data-pm="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move page ${i + 1} earlier">‹</button>
        <span class="pg-n">${i === 0 ? 'Cover' : i + 1}</span>
        <button class="pg-b" data-pm="1" data-i="${i}" ${i === n - 1 ? 'disabled' : ''} aria-label="Move page ${i + 1} later">›</button></div></li>`).join('');
    $$('[data-pm]', $('#fbmGrid')).forEach((b) => (b.onclick = () => movePage(+b.dataset.i, +b.dataset.i + +b.dataset.pm)));
    $$('[data-prm]', $('#fbmGrid')).forEach((b) => (b.onclick = () => {
      const i = +b.dataset.prm, p = fm.items[i];
      if (fm.items.length === 1 && !confirm('Remove the only page?')) return;
      fm.items.splice(i, 1);
      if (p.blob) URL.revokeObjectURL(p.url);
      fm.focus = Math.min(i, fm.items.length - 1);
      paintFlipPages(); refreshFlipPreview();
    }));
    $('#fbmBlank').disabled = fm.busy;
    $('#flipAdd').disabled = fm.busy || !n;
  }

  function movePage(from, to) {
    if (!fm || to < 0 || to >= fm.items.length || from === to) return;
    const [p] = fm.items.splice(from, 1);
    fm.items.splice(to, 0, p);
    fm.focus = to;
    paintFlipPages();
    refreshFlipPreview();
    const b = $(`#fbmGrid [data-i="${to}"] .pg-n`);
    b && b.closest('li').scrollIntoView({ block: 'nearest' });
  }

  // Drag a thumbnail to a new spot (mouse, pen or finger).
  function bindPageDrag() {
    const grid = $('#fbmGrid');
    let d = null;
    const clear = () => $$('.drop-before, .drop-after', grid).forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    grid.addEventListener('pointerdown', (e) => {
      const li = e.target.closest('.fbm-pg');
      if (!li || e.target.closest('button') || fm.busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
      d = { li, from: +li.dataset.i, x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
    });
    grid.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
        d.on = true;
        try { grid.setPointerCapture(e.pointerId); } catch {}
        const r = d.li.getBoundingClientRect();
        d.dx = e.clientX - r.left; d.dy = e.clientY - r.top;
        d.ghost = d.li.cloneNode(true);
        d.ghost.className = 'fbm-pg ghost';
        d.ghost.style.width = r.width + 'px';
        $('#flipDlg').appendChild(d.ghost);
        d.li.classList.add('dragging');
      }
      e.preventDefault();
      d.ghost.style.transform = `translate(${e.clientX - d.dx}px, ${e.clientY - d.dy}px)`;
      // Scroll the dialog when dragging near its top or bottom edge.
      const body = $('#flipBody'), br = body.getBoundingClientRect();
      if (e.clientY < br.top + 50) body.scrollTop -= 14; else if (e.clientY > br.bottom - 50) body.scrollTop += 14;
      clear();
      const over = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList && x.classList.contains('fbm-pg') && !x.classList.contains('ghost'));
      d.to = null;
      if (over && over !== d.li) {
        const r = over.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
        over.classList.add(after ? 'drop-after' : 'drop-before');
        let to = +over.dataset.i + (after ? 1 : 0);
        if (to > d.from) to--;
        d.to = to;
      }
    });
    const end = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const x = d; d = null;
      if (!x.on) return;
      x.ghost.remove(); x.li.classList.remove('dragging'); clear();
      if (x.to != null) movePage(x.from, x.to);
    };
    grid.addEventListener('pointerup', end);
    grid.addEventListener('pointercancel', end);
  }

  let previewT;
  function refreshFlipPreview() {
    clearTimeout(previewT);
    previewT = setTimeout(() => {
      if (!fm) return;
      if (fm.view) { fm.view.destroy(); fm.view = null; }
      const box = $('#fbmPreview');
      box.hidden = !fm.items.length;
      if (!fm.items.length) { box.innerHTML = ''; return; }
      fm.view = DPSFlip.view(box, { pages: fm.items.map((p) => p.url), sizes: fm.items.map((p) => [p.w, p.h]), label: fm.label || 'Program', start: fm.focus });
    }, 120);
  }

  async function addFlip() {
    if (!fm || !fm.items.length || !ed || fm.busy) return;
    const e = ed.ev, btn = $('#flipAdd');
    const id = fm.replace >= 0 ? e.docs[fm.replace].id : uid('d');
    btn.disabled = true; $('#flipCancel').disabled = true; fm.busy = true;
    const uploaded = [];
    try {
      const todo = fm.items.filter((p) => p.blob);
      let done = 0, next = 0;
      const worker = async () => {
        while (next < todo.length) {
          const p = todo[next++];
          p.path = await uploadBlob(e.id, p.blob, `${id}-${Math.random().toString(36).slice(2, 8)}.jpg`);
          uploaded.push(p.path);
          $('#flipMsg').textContent = `Uploading page ${++done} of ${todo.length}…`;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      let original = '';
      if (fm.orig) {
        original = fm.orig.path || (await uploadBlob(e.id, fm.orig.file, fm.orig.file.name));
        if (!fm.orig.path) uploaded.push(original);
      }
      const prev = fm.replace >= 0 ? e.docs[fm.replace] : null;
      const label = (fm.label || '').trim() || (prev ? prev.label : (e.docs.length ? 'Program book' : 'Program'));
      const warn = fm.warnings + (prev && prev.type === 'flipbook' && prev.convertNote ? parseInt(prev.convertNote, 10) || 0 : 0);
      const d = { id, type: 'flipbook', label, pages: fm.items.map((p) => p.path), sizes: fm.items.map((p) => [p.w, p.h]),
        ...(original ? { original } : {}), file: fm.sources.filter(Boolean).join(', ').slice(0, 200),
        ...(warn ? { convertNote: `${warn} formatting item(s) simplified` } : {}) };
      if (prev) e.docs[fm.replace] = d; else e.docs.push(d);
      ed.uploaded.push(...uploaded);
      $('#fNextLabel').value = '';
      $('#upStatus').textContent = (fm.edit ? 'Pages saved.' : 'Flip book added.') + ' Click Done, then Publish changes.';
      paintDocs();
      fm.busy = false;
      closeFlip();
    } catch (err) {
      deleteFiles(uploaded);
      fm.items.forEach((p) => { if (p.blob && uploaded.includes(p.path)) delete p.path; });
      fm.busy = false;
      $('#flipMsg').innerHTML = `<span class="warn-text">${esc(err.message)}</span>`;
      btn.disabled = false;
    } finally { $('#flipCancel').disabled = false; }
  }

  function closeFlip() {
    if (!fm || fm.busy) return false;
    clearTimeout(previewT);
    if (fm.view) fm.view.destroy();
    fm.items.forEach((p) => p.blob && URL.revokeObjectURL(p.url));
    fm = null;
    $('#fbmPreview') && ($('#fbmPreview').innerHTML = '');
    $('#flipDlg').close();
    return true;
  }
  $('#flipAdd').onclick = addFlip;
  $('#flipCancel').onclick = () => closeFlip();
  $('#flipDlg').addEventListener('cancel', (ev) => { ev.preventDefault(); if (!document.querySelector('.fb.expanded, .fb-zoom')) closeFlip(); });
  $('#flipDlg .x').onclick = (ev) => { ev.preventDefault(); closeFlip(); };

  // "Make it a flip book" on an uploaded PDF, Word file or images: fetch the stored files and convert them.
  async function flipFromDoc(i, btn) {
    const d = ed.ev.docs[i];
    const grab = async (path, name) => {
      const r = await fetch(fileUrl(path), { cache: 'no-cache' });
      if (!r.ok) throw new Error(`Couldn’t fetch ${name} (${r.status}).`);
      const b = await r.blob();
      const f = new File([b], name, { type: b.type });
      f.__existing = true;
      return f;
    };
    const baseName = (p) => String(p || '').split('/').pop().replace(/^\d{14}-/, '');
    btn.disabled = true; btn.textContent = 'Fetching…';
    try {
      let files = [], originalPath = '';
      if (d.type === 'pdf') { files = [await grab(d.path, d.file || baseName(d.path))]; originalPath = d.path; }
      else if (d.type === 'word') {
        if (!d.original) throw new Error('The original Word file isn’t stored for this document. Upload it again with Make a flip book.');
        files = [await grab(d.original, d.file || baseName(d.original))]; originalPath = d.original;
      } else if (d.type === 'images') files = await Promise.all((d.pages || []).map((p) => grab(p, baseName(p))));
      openFlipMaker({ files, label: d.label, replace: i, originalPath });
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Make it a flip book'; }
  }

  // "Rearrange pages" on a flip book: its stored pages, ready to reorder, remove or add to. Nothing is converted again.
  function editFlipDoc(i) {
    const d = ed.ev.docs[i];
    const items = (d.pages || []).map((p, k) => ({ path: p, url: fileUrl(p), w: (d.sizes && d.sizes[k] && d.sizes[k][0]) || 0, h: (d.sizes && d.sizes[k] && d.sizes[k][1]) || 0 }));
    const sources = d.original ? [d.file || 'original'] : String(d.file || '').split(', ').filter(Boolean);
    openFlipMaker({ items, label: d.label, replace: i, edit: true, sources: d.original ? sources : (sources.length === 1 ? [...sources, ''] : sources), originalPath: d.original || '' });
    $('#fbmStatus').textContent = `${items.length} page(s). Drag to rearrange, press × to remove, or drop more files above to add pages.`;
    refreshFlipPreview();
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
      if (ed.orig) { const keep = new Set(filesOf(e)); pendingDeletes.push(...filesOf(ed.orig).filter((p) => !keep.has(p))); }
      pendingDeletes.push(...ed.uploaded.filter((p) => !new Set(filesOf(e)).has(p)));
      if (ed.orig) {
        // Settings cleared in the editor must be cleared on the saved event too.
        Object.keys(ed.orig).forEach((k) => { if (!(k in e)) delete ed.orig[k]; });
        Object.assign(ed.orig, e);
      } else data.events.push(e);
      data.tags.push(...ed.newCodes);
      data.tags.forEach((t) => {
        t.events = (t.events || []).filter((id) => id !== e.id);
        if (ed.codes.has(t.id)) t.events.push(e.id);
      });
      setDirty(true);
    } else if (ed.uploaded.length) {
      deleteFiles(ed.uploaded.slice()); // discard files uploaded during a cancelled edit
    }
    ed = null;
    $('#editor').close();
    render();
  }
  $('#edDone').onclick = () => closeEditor(true);
  $('#edCancel').onclick = () => closeEditor(false);
  $('#editor').addEventListener('cancel', (ev) => { ev.preventDefault(); closeEditor(false); });
  $('#editor .x').onclick = (ev) => { ev.preventDefault(); closeEditor(false); };

  /* ---------------- reusable codes ---------------- */
  function renderStations() {
    const isLive = (ev) => availability(ev).live;
    const opt = (list, sel, any) => `<option value="">${esc(any)}</option>` + list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    const nowText = (t) => {
      const { live: l, upcoming: u } = DPS.tagEvents(data, t);
      if (l.length === 1) return `Opens now: <b>${esc(l[0].title)}</b>`;
      if (l.length > 1) return `Opens now: a menu of ${l.length} programs`;
      return u.length ? `Nothing live · next: <b>${esc(u[0].title)}</b> at ${esc(fmtShort(availability(u[0]).from))}` : 'Nothing live or scheduled';
    };
    // Group codes by location: one section per venue, then codes that work at any venue.
    const indexed = data.tags.map((t, i) => [t, i]);
    const groups = [];
    data.venues.forEach((v) => {
      const items = indexed.filter(([t]) => t.venueId === v.id);
      if (items.length) groups.push([v.name, items.length + (items.length > 1 ? ' codes' : ' code'), items]);
    });
    const anywhere = indexed.filter(([t]) => !t.venueId || !data.venues.some((v) => v.id === t.venueId));
    if (anywhere.length) groups.push([groups.length ? 'Any location' : 'Reusable codes', groups.length ? 'department or type codes that work everywhere' : '', anywhere]);
    $('#view').innerHTML = `
      <div class="toolbar"><p class="muted" style="margin:0;max-width:680px">Print a <b>reusable code</b> once and keep using it. Set a code to a <b>department</b> (e.g. every Music event), a <b>venue</b> (e.g. everything in the PAC lobby), an <b>event type</b> (e.g. every Lecture), or any mix, and new events land on the right signs by themselves. Tick extra events by hand if you need to. Each program's open/expire times decide what a scan shows right now.</p>
        <div class="row">${data.venues.length ? '<button class="btn" id="perVenue">Codes for every venue</button>' : ''}<button class="btn primary" id="newSt">New code</button></div></div>
      ${data.tags.length ? groups.map(([title, note, items]) => `<h3 class="grp">${esc(title)}${note ? `<span class="hint">${esc(note)}</span>` : ''}</h3><div class="st-list">${items.map(([t, i]) => {
        const rule = t.venueId || t.deptId || t.typeId;
        const auto = rule ? data.events.filter((ev) => DPS.tagMatches(data, { ...t, events: [] }, ev)) : [];
        const autoIds = new Set(auto.map((ev) => ev.id));
        const others = data.events.filter((ev) => !autoIds.has(ev.id));
        return `
        <div class="st"><div class="st-head">
          <div class="grid4" style="flex:1;margin:0">
            <label>Name<input data-tn="${i}" value="${esc(t.name)}"></label>
            <label>Department<select data-tdept="${i}">${opt(data.depts, t.deptId, 'Any department')}</select></label>
            <label>Venue<select data-tven="${i}">${opt(data.venues, t.venueId, 'Any venue')}</select></label>
            <label>Event type<select data-ttype="${i}">${opt(data.types, t.typeId, 'Any type')}</select></label>
          </div>
          <div class="row"><button class="btn sm primary" data-tq="${i}">Sign / QR / NFC</button><a class="btn sm" href="${esc(stationUrl(t))}" target="_blank" rel="noopener">Open ↗</a>
          <button class="btn sm danger" data-td="${i}">Delete</button></div></div>
          <label class="posted"><span>Where it's posted</span><input data-tpost="${i}" value="${esc(t.posted || '')}" placeholder="e.g. Lobby east wall, box office window (2 signs, 2 NFC tags)"></label>
          <p class="hint" style="margin:0 0 6px">${esc(stationUrl(t))} · ${nowText(t)}${(() => { const n = data.signs.filter((s) => s.codeId === t.id).length; return n ? ` · ${n} tag${n > 1 ? 's' : ''} on the Tags tab open this code` : ''; })()}</p>
          <p class="hint" style="margin:0 0 8px">${rule ? `Included automatically (${auto.length}): ${auto.map((ev) => esc(ev.title) + (isLive(ev) ? ' <span class="badge live">live</span>' : '')).join(', ') || 'none yet'}` : 'No department, venue or type chosen, so only the events ticked below are on this code.'}</p>
          <div class="st-evs">${others.length ? `<span class="hint" style="margin:0;width:100%">${rule ? 'Also include:' : 'Events on this code:'}</span>` + others.map((ev) => `<label><input type="checkbox" data-te="${i}" value="${esc(ev.id)}" ${(t.events || []).includes(ev.id) ? 'checked' : ''}> ${esc(ev.title)} ${isLive(ev) ? '<span class="badge live">live</span>' : ''}</label>`).join('') : (data.events.length ? '' : '<span class="muted">Create events first.</span>')}</div>
        </div>`; }).join('')}</div>`).join('') : `<div class="empty-box">No reusable codes yet. Make one per department (Theatre, Music) or per place, or press “Codes for every venue”.</div>`}`;
    if ($('#perVenue')) $('#perVenue').onclick = () => {
      let made = 0;
      data.venues.forEach((v) => {
        if (data.tags.some((t) => t.venueId === v.id && !t.deptId && !t.typeId)) return;
        data.tags.push({ id: uniqueCodeId(v.name), name: v.name, deptId: '', venueId: v.id, typeId: '', events: [], posted: '' });
        made++;
      });
      if (made) setDirty(true);
      toast(made ? `Made ${made} code${made > 1 ? 's' : ''}, one per venue.` : 'Every venue already has its own code.');
      renderStations();
    };
    $$('[data-tpost]').forEach((inp) => inp.addEventListener('input', () => { data.tags[+inp.dataset.tpost].posted = inp.value; setDirty(true); }));
    $('#newSt').onclick = () => {
      const name = prompt('Name for this reusable code (e.g. Music Concerts, PAC Lobby):', '');
      if (!name || !name.trim()) return;
      data.tags.push({ id: uniqueCodeId(name), name: name.trim(), deptId: '', venueId: '', typeId: '', events: [] });
      setDirty(true); renderStations();
    };
    $$('[data-tn]').forEach((inp) => inp.addEventListener('input', () => { data.tags[+inp.dataset.tn].name = inp.value; setDirty(true); }));
    $$('[data-tdept]').forEach((s) => (s.onchange = () => { data.tags[+s.dataset.tdept].deptId = s.value; setDirty(true); renderStations(); }));
    $$('[data-tven]').forEach((s) => (s.onchange = () => { data.tags[+s.dataset.tven].venueId = s.value; setDirty(true); renderStations(); }));
    $$('[data-ttype]').forEach((s) => (s.onchange = () => { data.tags[+s.dataset.ttype].typeId = s.value; setDirty(true); renderStations(); }));
    $$('[data-te]').forEach((cb) => (cb.onchange = () => {
      const t = data.tags[+cb.dataset.te];
      const shown = $$(`[data-te="${cb.dataset.te}"]`).map((c) => c.value);
      const checked = $$(`[data-te="${cb.dataset.te}"]:checked`).map((c) => c.value);
      t.events = [...(t.events || []).filter((id) => !shown.includes(id)), ...checked];
      setDirty(true);
    }));
    $$('[data-tq]').forEach((b) => (b.onclick = () => openQr('tag', data.tags[+b.dataset.tq])));
    $$('[data-td]').forEach((b) => (b.onclick = () => {
      const t = data.tags[+b.dataset.td];
      const n = data.signs.filter((s) => s.codeId === t.id).length;
      if (confirm(`Delete the code “${t.name}”? Signs already printed will show the list of current events instead.${n ? `\n\n${n} tag${n > 1 ? 's' : ''} on the Tags tab open this code; ${n > 1 ? 'they' : 'it'} will show the list of current events too until you pick another code.` : ''}`)) {
        data.signs.forEach((s) => { if (s.codeId === t.id) s.codeId = ''; });
        data.tags.splice(+b.dataset.td, 1); setDirty(true); renderStations();
      }
    }));
  }

  /* ---------------- icon picker ---------------- */
  const ICONS = ['🎭', '🎵', '🎶', '🎼', '🎻', '🎹', '🎺', '🎷', '🥁', '🎸', '🎤', '🎙️', '🩰', '💃', '🎬', '🎞️',
    '🎨', '🖼️', '📚', '🎓', '🗣️', '🔬', '🏛️', '🎟️', '⭐', '✨', '🎉', '🥂', '🕯️', '🎄', '🧸', '🎪',
    '😂', '👻', '🏆', '📣', '📅', '🙏', '🌹', '🎃'];
  function openIconPicker(anchor, { allowAuto, onPick }) {
    closeIconPicker();
    const host = anchor.closest('dialog[open]') || document.body;
    const pop = document.createElement('div');
    pop.className = 'ico-pop'; pop.id = 'icoPop';
    pop.innerHTML = `<div class="ico-grid">${ICONS.map((i) => `<button type="button" data-ico="${i}">${i}</button>`).join('')}</div>
      <div class="row" style="margin-top:8px">
        <label class="btn sm" style="flex-direction:row">Upload image…<input type="file" accept="image/png,image/jpeg,image/webp" hidden id="icoFile"></label>
        <button type="button" class="btn sm" data-ico="">${allowAuto ? 'Automatic' : 'None'}</button>
        <input id="icoCustom" placeholder="type an emoji ↵" style="width:120px" maxlength="8">
      </div><p class="hint" id="icoMsg" style="margin:6px 0 0">PNG/JPG/WebP up to 1 MB; square works best.</p>`;
    host.appendChild(pop);
    // Place it below the button if it fits, else above, else pinned inside the window (it scrolls if still too tall).
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    const below = r.bottom + 6, above = r.top - h - 6;
    pop.style.top = (below + h <= innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, innerHeight - h - 8)) + 'px';
    pop.querySelector('[data-ico]').focus();
    $$('[data-ico]', pop).forEach((b) => (b.onclick = () => { onPick(b.dataset.ico); closeIconPicker(); }));
    $('#icoCustom', pop).onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); const v = ev.target.value.trim(); if (v) { onPick(v); closeIconPicker(); } }
    };
    $('#icoFile', pop).onchange = async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      if (f.size > 1024 * 1024) { $('#icoMsg', pop).textContent = 'Keep icons under 1 MB.'; return; }
      try { $('#icoMsg', pop).textContent = 'Uploading…'; const p = await uploadBlob('icons', f, f.name); onPick(p); closeIconPicker(); }
      catch (err) { $('#icoMsg', pop).textContent = err.message; }
    };
    pop.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); closeIconPicker(); anchor.focus(); } });
    setTimeout(() => document.addEventListener('mousedown', iconOutside, true));
  }
  function iconOutside(ev) { const p = $('#icoPop'); if (p && !p.contains(ev.target)) closeIconPicker(); }
  function closeIconPicker() { const p = $('#icoPop'); if (p) p.remove(); document.removeEventListener('mousedown', iconOutside, true); }

  /* ---------------- venues & departments ---------------- */
  const openRows = new Set(); // "list:id" rows whose details are showing
  // What each list can hold. Field kinds: color, text, url, email, tel, image, social, links, note.
  const LIST_INFO = {
    typeId: {
      title: 'Event types', noun: 'type', icon: true, ph: 'e.g. Recital, Dance Concert, Film Screening',
      hint: 'Choose a type on each event. Its icon is used unless the event has its own, and a reusable QR code can include every event of a type automatically.',
      fields: [
        ['color', 'color', 'Color', 'New events of this type start with this color (a department color comes first).'],
        ['note', 'note', 'Special information', 'Shown on the program page of every event of this type.', 'e.g. Please hold applause until the end of each piece.'],
      ],
    },
    deptId: {
      title: 'Departments', noun: 'department', icon: true, ph: 'e.g. Culver-Stockton College Music',
      hint: 'Choose a department on each event. It prints on signs and shows on the program page; its icon is the fallback when the event type has none. A reusable QR code can include every event in a department automatically.',
      fields: [
        ['color', 'color', 'Color', 'New events in this department start with this color.'],
        ['website', 'url', 'Website', '', 'https://www.culver.edu/…'],
        ['email', 'email', 'Email', '', 'music@culver.edu'],
        ['phone', 'tel', 'Phone', '', '(573) 288-…'],
        ['logo', 'image', 'Logo', 'PNG with a clear background works best, under 1 MB. Shows in the program page header and can go on signs.'],
        ['social', 'social', 'Social media'],
        ['links', 'links', 'More website links'],
        ['note', 'note', 'Special information', 'Shown at the bottom of this department’s program pages.', 'e.g. Tickets at the box office one hour before curtain. Large-print programs are available from the ushers.'],
      ],
    },
    venueId: {
      title: 'Venues', noun: 'venue', icon: false, ph: 'e.g. Robert W. Brown Performing Arts Center, Studio',
      hint: 'Choose a venue on each event. A reusable QR code can include every event at a venue automatically. Its address, directions and notes show on the program page.',
      fields: [
        ['address', 'text', 'Street address', 'Patrons get a Directions button from this.', 'e.g. 1 College Hill, Canton, MO 63435'],
        ['mapUrl', 'url', 'Map link (optional)', 'Use your own map link instead of a search for the address.', 'https://maps.app.goo.gl/…'],
        ['website', 'url', 'Website', '', 'https://www.culver.edu/…'],
        ['phone', 'tel', 'Phone (box office)', '', '(573) 288-…'],
        ['photo', 'image', 'Photo', 'A picture of the building or entrance, under 1 MB.'],
        ['access', 'note', 'Accessibility', 'Wheelchair seating, elevators, hearing loops, accessible entrances.', 'e.g. Accessible entrance on the north side; elevator to the balcony.'],
        ['parking', 'note', 'Parking', '', 'e.g. Free parking in Lot C behind the building.'],
        ['links', 'links', 'More website links'],
        ['note', 'note', 'Special information', 'Shown on the program page of every event at this venue.', 'e.g. Doors open 30 minutes before curtain. No food or drink in the theatre.'],
      ],
    },
  };
  // Web addresses: add https://, and turn a bare @handle into the full social media link.
  const fixUrl = (v, base) => {
    v = String(v || '').trim();
    if (!v) return '';
    if (base && /^@?[A-Za-z0-9._-]+$/.test(v)) return base + v.replace(/^@/, '');
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    return v.replace(/^http:\/\//i, 'https://');
  };
  function infoFields(key, x, i) {
    const at = `data-lk="${key}" data-i="${i}"`;
    const val = (k) => esc(x[k] || '');
    return LIST_INFO[key].fields.map(([k, kind, label, hint, ph]) => {
      const h = hint ? `<span class="hint" style="margin:0">${hint}</span>` : '';
      if (kind === 'color') return `<label>${label}<span class="row" style="gap:6px;flex-wrap:nowrap"><input type="color" data-f="color" ${at} value="${esc(DPS.safeColor(x.color, '#a12b3b'))}"><button class="btn sm" data-fclear="color" ${at} ${x.color ? '' : 'disabled'}>None</button></span>${h}</label>`;
      if (kind === 'text' || kind === 'email' || kind === 'tel') return `<label>${label}<input data-f="${k}" ${at} value="${val(k)}" placeholder="${esc(ph || '')}" ${kind === 'email' ? 'inputmode="email"' : kind === 'tel' ? 'inputmode="tel"' : ''}>${h}</label>`;
      if (kind === 'url') return `<label>${label}<input data-f="${k}" data-url="1" ${at} value="${val(k)}" placeholder="${esc(ph || '')}" inputmode="url">${h}</label>`;
      if (kind === 'image') return `<label>${label}<span class="logo-box">${x[k] ? `<img src="${esc(fileUrl(x[k]))}" alt="">` : ''}<input type="file" data-fimg="${k}" ${at} accept="image/png,image/jpeg,image/webp,image/svg+xml">${x[k] ? `<button class="btn sm" data-fclear="${k}" ${at}>Remove</button>` : ''}</span>${h}</label>`;
      if (kind === 'social') return `<h4>${label}</h4>` + DPS.SOCIAL.map(([s, sl]) => `<label>${sl}<input data-f="${s}" data-social="${esc(s)}" ${at} value="${val(s)}" placeholder="@handle or full link" inputmode="url"></label>`).join('');
      if (kind === 'links') return `<h4>${label}</h4><div class="wide dept-links">
          ${(x.links || []).map((l, j) => `<div class="row"><input data-link="label" data-j="${j}" ${at} value="${esc(l.label || '')}" placeholder="e.g. Buy tickets" style="max-width:220px"><input data-link="url" data-j="${j}" ${at} value="${esc(l.url || '')}" placeholder="https://…" inputmode="url"><button class="btn sm danger" data-linkdel="${j}" ${at} aria-label="Remove link">✕</button></div>`).join('')}
          <div><button class="btn sm" data-linkadd="1" ${at}>Add a link</button></div></div>`;
      if (kind === 'note') return `<label class="wide">${label}${h}<textarea data-f="${k}" ${at} maxlength="1000" placeholder="${esc(ph || '')}">${val(k)}</textarea></label>`;
      return '';
    }).join('');
  }
  function renderLists() {
    const used = (key, id) => data.events.filter((e) => e[key] === id).length + data.tags.filter((t) => t[key] === id).length + data.signs.filter((s) => s[key] === id).length;
    const listOf = (key) => (key === 'venueId' ? data.venues : key === 'typeId' ? data.types : data.depts);
    const filled = (key, x) => LIST_INFO[key].fields.filter(([k, kind]) => (kind === 'social' ? DPS.SOCIAL.some(([s]) => x[s]) : kind === 'links' ? (x.links || []).length : x[k])).length;
    const block = (key) => {
      const L = LIST_INFO[key], list = listOf(key);
      return `<div class="panel"><strong>${L.title}</strong><p class="hint">${L.hint}</p>
        ${list.length ? list.map((x, i) => {
          const open = openRows.has(key + ':' + x.id), n = filled(key, x);
          return `<div class="row lrow">${L.icon ? `<button type="button" class="ico-btn" data-lico="${key}" data-i="${i}" title="Choose icon">${x.icon ? DPS.iconHtml(x.icon) : '<span class="hint" style="margin:0;font-size:.7rem">Icon</span>'}</button>` : ''}<input data-l="${key}" data-i="${i}" value="${esc(x.name)}" aria-label="${L.title} name">
          <span class="hint" style="margin:0;min-width:70px">${used(key, x.id)} in use</span>
          <button class="btn sm" data-more="${key}" data-i="${i}" aria-expanded="${open}">${x.color ? `<span class="dept-swatch" style="background:${esc(DPS.safeColor(x.color, '#888888'))}"></span> ` : ''}Details${n ? ` (${n})` : ''} ${open ? '▴' : '▾'}</button>
          <button class="btn sm danger" data-ldel="${key}" data-i="${i}">Remove</button></div>
          ${open ? `<div class="dept-more">
            <label class="wide">Name<input data-l="${key}" data-i="${i}" value="${esc(x.name)}"></label>
            ${infoFields(key, x, i)}
          </div>` : ''}`;
        }).join('') : '<p class="hint">None yet.</p>'}
        <div class="row" style="margin-top:8px"><input id="new_${key}" placeholder="${L.ph}" style="max-width:420px"><button class="btn sm primary" data-ladd="${key}">Add</button></div></div>`;
    };
    $('#view').innerHTML = block('typeId') + block('deptId') + block('venueId');
    const rec = (el) => listOf(el.dataset.lk || el.dataset.l)[+el.dataset.i];
    $$('[data-lico]').forEach((b) => (b.onclick = () => {
      const x = listOf(b.dataset.lico)[+b.dataset.i];
      openIconPicker(b, { allowAuto: false, onPick: (v) => { x.icon = v; setDirty(true); renderLists(); } });
    }));
    $$('[data-l]').forEach((inp) => inp.addEventListener('input', () => {
      rec(inp).name = inp.value; setDirty(true);
      $$(`[data-l="${inp.dataset.l}"][data-i="${inp.dataset.i}"]`).forEach((o) => { if (o !== inp) o.value = inp.value; });
    }));
    $$('[data-more]').forEach((b) => (b.onclick = () => {
      const id = b.dataset.more + ':' + listOf(b.dataset.more)[+b.dataset.i].id;
      openRows.has(id) ? openRows.delete(id) : openRows.add(id); renderLists();
    }));
    $$('[data-f]').forEach((inp) => {
      const k = inp.dataset.f, x = rec(inp), base = inp.dataset.social ? (DPS.SOCIAL.find((s) => s[0] === k) || [])[2] : null;
      inp.addEventListener('input', () => { const v = inp.value.trim(); if (v) x[k] = v; else delete x[k]; setDirty(true); });
      if (k === 'color') inp.addEventListener('change', () => renderLists());
      if (inp.dataset.url || base) inp.addEventListener('change', () => { const v = fixUrl(inp.value, base); if (v) x[k] = v; else delete x[k]; inp.value = v; setDirty(true); });
    });
    $$('[data-link]').forEach((inp) => {
      const l = rec(inp).links[+inp.dataset.j], k = inp.dataset.link;
      inp.addEventListener('input', () => { l[k] = inp.value.trim(); setDirty(true); });
      if (k === 'url') inp.addEventListener('change', () => { l.url = fixUrl(inp.value); inp.value = l.url; setDirty(true); });
    });
    $$('[data-linkadd]').forEach((b) => (b.onclick = () => { (rec(b).links ||= []).push({ label: '', url: '' }); setDirty(true); renderLists(); }));
    $$('[data-linkdel]').forEach((b) => (b.onclick = () => { const x = rec(b); x.links.splice(+b.dataset.linkdel, 1); if (!x.links.length) delete x.links; setDirty(true); renderLists(); }));
    $$('[data-fclear]').forEach((b) => (b.onclick = () => { delete rec(b)[b.dataset.fclear]; setDirty(true); renderLists(); }));
    $$('[data-fimg]').forEach((inp) => (inp.onchange = async () => {
      const f = inp.files[0], x = rec(inp);
      if (!f) return;
      if (f.size > 1024 * 1024) return toast('Keep pictures under 1 MB.', true);
      try { toast('Uploading picture…'); x[inp.dataset.fimg] = await uploadBlob('icons', f, f.name); setDirty(true); renderLists(); toast('Picture added. Publish to show it.'); }
      catch (err) { toast(err.message, true); }
    }));
    $$('[data-ladd]').forEach((b) => (b.onclick = () => {
      const key = b.dataset.ladd, list = listOf(key), inp = $('#new_' + key);
      const name = inp.value.trim();
      if (!name) return;
      if (list.some((x) => x.name.toLowerCase() === name.toLowerCase())) return toast('That one is already on the list.', true);
      const x = { id: uniqueListId(list, name, LIST_INFO[key].noun), name, ...(LIST_INFO[key].icon ? { icon: '' } : {}) };
      list.push(x); openRows.add(key + ':' + x.id);
      setDirty(true); renderLists();
    }));
    $$('[data-ldel]').forEach((b) => (b.onclick = () => {
      const key = b.dataset.ldel, list = listOf(key), x = list[+b.dataset.i], n = used(key, x.id);
      if (!confirm(n ? `Remove “${x.name}”? ${n} event(s)/code(s) use it and will be left without one.` : `Remove “${x.name}”?`)) return;
      list.splice(+b.dataset.i, 1);
      data.events.forEach((e) => { if (e[key] === x.id) e[key] = ''; });
      data.tags.forEach((t) => { if (t[key] === x.id) t[key] = ''; });
      data.signs.forEach((s) => { if (s[key] === x.id) s[key] = ''; });
      setDirty(true); renderLists();
    }));
  }

  /* ---------------- users (admins only) ---------------- */
  async function renderUsers() {
    if (me.role !== 'admin') { view = 'events'; return render(); }
    $('#view').innerHTML = '<div class="loading">Loading users…</div>';
    let u;
    try { u = await api('users_list'); } catch (e) { $('#view').innerHTML = `<div class="empty-box">${esc(e.message)}</div>`; return; }
    if (view !== 'users') return;
    const roleSel = (email, role, self) => `<select data-role="${esc(email)}" ${self ? 'disabled title="You can’t change your own role"' : ''}>
      <option value="editor" ${role === 'editor' ? 'selected' : ''}>Editor: events, uploads, signs</option>
      <option value="admin" ${role === 'admin' ? 'selected' : ''}>Admin: everything, plus users</option></select>`;
    $('#view').innerHTML = `
      ${u.requests.length ? `<div class="panel"><strong>Waiting for approval</strong>
        <table class="utable">${u.requests.map((r) => `<tr><td><b>${esc(r.name || '—')}</b><div class="hint">${esc(r.email)}</div></td>
          <td class="row" style="justify-content:flex-end">
            <button class="btn sm primary" data-approve="${esc(r.email)}" data-name="${esc(r.name || '')}">Approve as editor</button>
            <button class="btn sm danger" data-deny="${esc(r.email)}">Deny</button></td></tr>`).join('')}</table></div>` : ''}
      <div class="panel"><strong>Add a person</strong>
        <div class="row" style="margin-top:10px">
          <input id="uEmail" type="email" placeholder="name@culver.edu" style="max-width:260px">
          <input id="uName" placeholder="Name" style="max-width:200px">
          <select id="uRole" style="max-width:220px"><option value="editor">Editor</option><option value="admin">Admin</option></select>
          <button class="btn primary" id="uAdd">Add</button>
        </div>
        <p class="hint">Only @culver.edu Google accounts can sign in. Editors can create and change events, upload programs and print signs. Admins can also manage this list. People who sign in without access can press “Request access” and they'll show up above.</p>
      </div>
      <div class="panel"><strong>People with access (${u.users.length})</strong>
        <table class="utable">${u.users.map((x) => `<tr>
          <td><b>${esc(x.name || '—')}</b><div class="hint">${esc(x.email)}</div></td>
          <td>${roleSel(x.email, x.role, x.email === me.email)}</td>
          <td style="text-align:right">${x.email === me.email ? '<span class="hint">you</span>' : `<button class="btn sm danger" data-remove="${esc(x.email)}">Remove</button>`}</td></tr>`).join('')}</table>
      </div>`;
    const act = async (fn, okMsg) => { try { await fn(); toast(okMsg); renderUsers(); } catch (e) { toast(e.message, true); } };
    $('#uAdd').onclick = () => act(() => api('users_save', { email: $('#uEmail').value, name: $('#uName').value, role: $('#uRole').value }), 'Added. They can sign in now.');
    $$('[data-role]').forEach((s) => (s.onchange = () => {
      const x = u.users.find((y) => y.email === s.dataset.role);
      act(() => api('users_save', { email: x.email, name: x.name, role: s.value }), 'Role updated.');
    }));
    $$('[data-remove]').forEach((b) => (b.onclick = () => confirm(`Remove ${b.dataset.remove}?`) && act(() => api('users_remove', { email: b.dataset.remove }), 'Removed.')));
    $$('[data-approve]').forEach((b) => (b.onclick = () => act(() => api('users_save', { email: b.dataset.approve, name: b.dataset.name, role: 'editor' }), 'Approved.')));
    $$('[data-deny]').forEach((b) => (b.onclick = () => act(() => api('request_deny', { email: b.dataset.deny }), 'Request removed.')));
  }

  /* ---------------- settings ---------------- */
  function renderSettings() {
    const s = data.settings;
    $('#view').innerHTML = `
      <div class="panel"><div class="grid2">
        <label>Organization name (default department)<input id="sOrg" value="${esc(s.orgName)}"></label>
        <label>Small heading<input id="sTag" value="${esc(s.tagline)}"></label>
        <label>Footer text<input id="sFoot" value="${esc(s.footer)}" placeholder="Please silence your phone during the performance."></label>
        <label>Default accent color<input id="sAcc" type="color" value="${esc(safeColor(s.accent))}"></label>
      </div></div>
      <div class="panel"><strong>Auto-publish</strong>
        <p class="hint">Publishes your unsaved changes automatically. Draft events stay hidden from patrons either way. This setting is for this browser.</p>
        <label style="max-width:300px">Publish unsaved changes every<select id="sAuto">
          ${[0, 1, 2, 5, 10, 15, 30].map((m) => `<option value="${m}" ${autoMins() === m ? 'selected' : ''}>${m ? m + ' minute' + (m > 1 ? 's' : '') : 'Off: only when I click Publish'}</option>`).join('')}</select></label></div>
      <div class="panel"><strong>Backup</strong><p class="hint">Everything except the uploaded files lives in one small file. Download a copy now and then.</p>
        <div class="row"><button class="btn" id="dlJson">Download events.json</button>
        ${me.role === 'admin' ? `<label class="btn" style="flex-direction:row">Restore from file<input type="file" id="upJson" accept=".json,application/json" hidden></label>` : ''}</div></div>`;
    const bind = (id, k) => $(id).addEventListener('input', () => { s[k] = $(id).value; setDirty(true); });
    bind('#sOrg', 'orgName'); bind('#sTag', 'tagline'); bind('#sFoot', 'footer'); bind('#sAcc', 'accent');
    $('#sAuto').onchange = () => {
      try { localStorage.setItem(AUTO_KEY, $('#sAuto').value); } catch {}
      autoOff = false; paintSaveState();
      toast(+$('#sAuto').value ? `Changes will publish automatically every ${$('#sAuto').value} min.` : 'Auto-publish is off.');
    };
    $('#dlJson').onclick = () => download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'events-' + new Date().toISOString().slice(0, 10) + '.json');
    if ($('#upJson')) $('#upJson').onchange = async () => {
      const f = $('#upJson').files[0]; if (!f) return;
      try { const d = DPS.normalize(JSON.parse(await f.text())); if (!confirm(`Replace current data with ${d.events.length} event(s) from the file?`)) return; data = d; setDirty(true); render(); }
      catch { toast('That file isn’t a valid backup.', true); }
    };
  }

  /* ---------------- QR + sign designer + NFC ---------------- */
  const QR_DEFAULT = { dark: '#000000', light: '#ffffff', eyeColor: '#000000', dots: 'square', eyes: 'square', logo: 'none', logoPath: '', logoSize: 22 };
  const QR_DOTS = { square: 'Squares', rounded: 'Rounded squares', dots: 'Dots', diamond: 'Diamonds' };
  const QR_EYES = { square: 'Square', rounded: 'Rounded', circle: 'Circle' };
  const n3 = (v) => +v.toFixed(3);
  const rr = (x, y, w, h, r) => `M${n3(x + r)} ${n3(y)}h${n3(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n3(h - 2 * r)}a${r} ${r} 0 0 1 -${r} ${r}h-${n3(w - 2 * r)}a${r} ${r} 0 0 1 -${r} -${r}v-${n3(h - 2 * r)}a${r} ${r} 0 0 1 ${r} -${r}z`;
  const ring = (cx, cy, r) => `M${n3(cx)} ${n3(cy - r)}a${r} ${r} 0 1 1 0 ${2 * r}a${r} ${r} 0 1 1 0 -${2 * r}z`;
  /**
   * A QR code as SVG. o: dark/light/eyeColor colors, dots and eyes shapes, and an optional center picture
   * (o.logoData: data URL, or o.logoEmoji). With a picture the code uses the highest error correction.
   */
  function qrSvg(text, px = 240, o = {}) {
    o = { ...QR_DEFAULT, ...o };
    const dark = DPS.safeColor(o.dark, '#000000'), light = DPS.safeColor(o.light, '#ffffff'), eye = DPS.safeColor(o.eyeColor, dark);
    const hasLogo = !!(o.logoData || o.logoEmoji);
    const qr = qrcode(0, hasLogo ? 'H' : 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), q = 4, size = n + q * 2;
    const inEye = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
    let hole = 0;
    if (hasLogo) { hole = Math.round((n * Math.max(12, Math.min(28, +o.logoSize || 22))) / 100); if ((n - hole) % 2) hole++; }
    const h0 = (n - hole) / 2;
    const inHole = (r, c) => hole && r >= h0 && r < h0 + hole && c >= h0 && c < h0 + hole;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c) || inEye(r, c) || inHole(r, c)) continue;
      const x = c + q, y = r + q;
      if (o.dots === 'dots') d += ring(x + 0.5, y + 0.5, 0.43);
      else if (o.dots === 'rounded') d += rr(x + 0.06, y + 0.06, 0.88, 0.88, 0.3);
      else if (o.dots === 'diamond') d += `M${x + 0.5} ${y}l.5 .5l-.5 .5l-.5 -.5z`;
      else d += `M${x} ${y}h1v1h-1z`;
    }
    let e = '';
    [[0, 0], [0, n - 7], [n - 7, 0]].forEach(([r, c]) => {
      const x = c + q, y = r + q;
      if (o.eyes === 'circle') e += ring(x + 3.5, y + 3.5, 3.5) + ring(x + 3.5, y + 3.5, 2.5) + ring(x + 3.5, y + 3.5, 1.5);
      else if (o.eyes === 'rounded') e += rr(x, y, 7, 7, 2) + rr(x + 1, y + 1, 5, 5, 1.3) + rr(x + 2, y + 2, 3, 3, 0.9);
      else e += `M${x} ${y}h7v7h-7z M${x + 1} ${y + 1}v5h5v-5z M${x + 2} ${y + 2}h3v3h-3z`;
    });
    let logo = '';
    if (hasLogo) {
      const lx = h0 + q, pad = Math.max(0.6, hole * 0.08);
      logo = `<rect x="${lx}" y="${lx}" width="${hole}" height="${hole}" rx="${n3(hole * 0.18)}" fill="${light}"/>`;
      if (o.logoData) logo += `<image href="${esc(o.logoData)}" x="${n3(lx + pad)}" y="${n3(lx + pad)}" width="${n3(hole - 2 * pad)}" height="${n3(hole - 2 * pad)}" preserveAspectRatio="xMidYMid meet"/>`;
      else logo += `<text x="${n3(lx + hole / 2)}" y="${n3(lx + hole / 2)}" font-size="${n3(hole * 0.72)}" text-anchor="middle" dominant-baseline="central" font-family="'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif">${esc(Array.from(o.logoEmoji).slice(0, 4).join(''))}</text>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${px}" height="${px}"${o.dots === 'square' ? ' shape-rendering="crispEdges"' : ''}><rect width="${size}" height="${size}" fill="${light}"/><path d="${d}" fill="${dark}"/><path d="${e}" fill="${eye}" fill-rule="evenodd" shape-rendering="geometricPrecision"/>${logo}</svg>`;
  }
  // How well a phone camera can tell the two QR colors apart (WCAG contrast ratio).
  function contrast(a, b) {
    const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const la = lum(a), lb = lum(b);
    return { ratio: (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05), inverted: la > lb };
  }
  // Pictures for QR centers, kept as data URLs so previews, prints and downloads have them at once.
  const logoCache = {};
  async function loadLogo(path) {
    if (logoCache[path]) return logoCache[path];
    const r = await fetch(fileUrl(path));
    if (!r.ok) throw new Error('picture ' + r.status);
    const b = await r.blob();
    return (logoCache[path] = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); }));
  }
  async function logoFor(qs, icon) {
    try {
      if (qs.logo === 'image' && DPS.safePath(qs.logoPath)) return { logoData: await loadLogo(qs.logoPath) };
      if (qs.logo === 'icon' && icon) return DPS.safePath(icon) ? { logoData: await loadLogo(icon) } : { logoEmoji: String(icon) };
    } catch {}
    return {};
  }

  const FONTS = {
    serif: { name: 'Classic serif', css: "Georgia, 'Palatino Linotype', serif" },
    sans: { name: 'Modern sans-serif', css: "system-ui, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" },
    gloock: { name: 'Theatre display (Gloock)', css: "'Gloock', Georgia, serif", g: 'Gloock' },
    playfair: { name: 'Elegant (Playfair Display)', css: "'Playfair Display', Georgia, serif", g: 'Playfair+Display:wght@400;700' },
    oswald: { name: 'Marquee (Oswald)', css: "'Oswald', 'Arial Narrow', sans-serif", g: 'Oswald:wght@400;600' },
    slab: { name: 'Slab (Roboto Slab)', css: "'Roboto Slab', Rockwell, serif", g: 'Roboto+Slab:wght@400;600' },
    script: { name: 'Script (Great Vibes)', css: "'Great Vibes', 'Brush Script MT', cursive", g: 'Great+Vibes' },
  };
  const FRAMES = { none: 'No frame', line: 'Single line', double: 'Double line', inset: 'Line with inner line', rounded: 'Rounded corners', corners: 'Corner brackets', marquee: 'Marquee lights', ticket: 'Ticket (dashed)' };
  const QR_FRAMES = { none: 'No frame', box: 'Box with label below', rounded: 'Rounded box with label', banner: 'Label above', caption: 'Label below only' };
  const STYLE_KEYS = ['font', 'fontBody', 'colors', 'qr', 'frame', 'qrFrame'];
  const LOGO_KEYS = ['logo', 'logoPath', 'logoSize'];
  const styleDefaults = () => ({
    font: 'serif', fontBody: 'sans',
    colors: { bg: '#ffffff', title: '#111111', dept: '#555555', text: '#222222' },
    qr: { ...QR_DEFAULT },
    frame: { style: 'none', color: '#7a1f2c', width: 'medium' },
    qrFrame: { style: 'none', color: '#111111', label: 'Scan me' },
  });
  // Built-in looks. Saved ones live in data.settings.signThemes / signTemplates and are shared by every manager user.
  const BUILTIN_THEMES = [
    { id: 'b-classic', name: 'Classic black & white', style: {} },
    { id: 'b-curtain', name: 'Curtain Call (red & plum)', style: { font: 'playfair', colors: { bg: '#ffffff', title: '#7a1f2c', dept: '#a12b3b', text: '#2a1a24' }, qr: { dark: '#2a1a24', light: '#ffffff', eyeColor: '#a12b3b', dots: 'rounded', eyes: 'rounded' }, frame: { style: 'inset', color: '#a12b3b', width: 'medium' }, qrFrame: { style: 'box', color: '#7a1f2c', label: 'Scan me' } } },
    { id: 'b-velvet', name: 'Velvet & Brass (dark, uses more ink)', style: { font: 'gloock', colors: { bg: '#1c1119', title: '#f2e7da', dept: '#d6a841', text: '#f2e7da' }, qr: { dark: '#1c1119', light: '#f7efe3', eyeColor: '#7a1f2c', dots: 'dots', eyes: 'rounded' }, frame: { style: 'double', color: '#d6a841', width: 'medium' }, qrFrame: { style: 'rounded', color: '#d6a841', label: 'Scan for the program' } } },
    { id: 'b-marquee', name: 'Marquee lights', style: { font: 'oswald', colors: { bg: '#ffffff', title: '#111111', dept: '#b3122e', text: '#111111' }, qr: { dark: '#111111', light: '#ffffff', eyeColor: '#b3122e', dots: 'square', eyes: 'square' }, frame: { style: 'marquee', color: '#d6a841', width: 'thick' }, qrFrame: { style: 'banner', color: '#b3122e', label: 'Scan me' } } },
    { id: 'b-modern', name: 'Modern minimal', style: { font: 'sans', colors: { bg: '#ffffff', title: '#111111', dept: '#6b6b6b', text: '#333333' }, qr: { dark: '#111111', light: '#ffffff', eyeColor: '#111111', dots: 'dots', eyes: 'circle' }, frame: { style: 'none', color: '#111111', width: 'thin' }, qrFrame: { style: 'caption', color: '#111111', label: 'Scan for the program' } } },
  ];
  const BUILTIN_TEMPLATES = [
    { id: 'bt-lobby', name: 'Lobby poster: Curtain Call', design: { layout: 'sign', align: 'center', valign: 'spread', qrSize: 'large', theme: 'b-curtain' } },
    { id: 'bt-tent', name: 'Table tent: Classic', design: { layout: 'tent', align: 'center', valign: 'center', qrSize: 'large', theme: 'b-classic' } },
    { id: 'bt-stickers', name: 'Sticker sheet: Modern', design: { layout: 'stickers', align: 'center', valign: 'center', qrSize: 'large', theme: 'b-modern', show: { icon: false, dept: false, title: true, sub: false, qr: true, call: false, tap: false, url: false } } },
  ];
  const themesAll = () => [...BUILTIN_THEMES, ...(data.settings.signThemes || [])];
  const templatesAll = () => [...BUILTIN_TEMPLATES, ...(data.settings.signTemplates || [])];
  const clone = (o) => JSON.parse(JSON.stringify(o));
  // Put a theme's look onto a design, keeping the design's own QR center picture.
  function applyStyle(dz, style) {
    const s = { ...styleDefaults(), ...clone(style || {}) };
    const keepLogo = Object.fromEntries(LOGO_KEYS.map((k) => [k, dz.qr[k]]));
    dz.font = s.font; dz.fontBody = s.fontBody;
    dz.colors = { ...styleDefaults().colors, ...s.colors };
    dz.qr = { ...QR_DEFAULT, ...s.qr, ...keepLogo };
    dz.frame = { ...styleDefaults().frame, ...s.frame };
    dz.qrFrame = { ...styleDefaults().qrFrame, ...s.qrFrame };
  }
  const TAP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 8.5a5 5 0 0 1 0 7"/><path d="M9.5 6a9 9 0 0 1 0 12"/><path d="M13 3.5a13 13 0 0 1 0 17"/></svg>';
  const PARTS = { icon: 'Icon', logo: 'Department logo', dept: 'Department', title: 'Title', sub: 'Subtitle', qr: 'QR code', call: 'Instruction line', tap: 'NFC “tap here” target', url: 'Web address' };

  function defaultDesign(kind, obj) {
    return {
      layout: 'sign', copies: 1, align: 'center', valign: 'center', qrSize: 'large', font: 'serif',
      order: ['icon', 'logo', 'dept', 'title', 'sub', 'qr', 'call', 'tap', 'url'],
      show: { icon: false, logo: false, dept: true, title: true, sub: true, qr: true, call: true, tap: true, url: false },
      text: {
        dept: '', // blank = follow the code/event department
        title: '', // blank = follow the name/title
        sub: kind === 'tag' ? 'Digital programs' : [obj.dates, DPS.venueName(data, obj)].filter(Boolean).join(' · '),
        call: 'Scan or tap for the digital program',
        tap: 'Tap your phone here',
      },
      ...styleDefaults(),
    };
  }
  function designFor(kind, obj) {
    const d = defaultDesign(kind, obj), s = obj.design || {};
    const saved = Array.isArray(s.order) ? s.order.filter((k) => d.order.includes(k)) : [];
    const order = saved.length ? [...saved, ...d.order.filter((k) => !saved.includes(k))] : d.order;
    return {
      ...d, ...s, show: { ...d.show, ...(s.show || {}) }, text: { ...d.text, ...(s.text || {}) }, order,
      colors: { ...d.colors, ...(s.colors || {}) }, qr: { ...d.qr, ...(s.qr || {}) },
      frame: { ...d.frame, ...(s.frame || {}) }, qrFrame: { ...d.qrFrame, ...(s.qrFrame || {}) },
    };
  }
  const deptOf = (kind, obj) => (kind === 'tag' ? DPS.tagDept(data, obj) : DPS.deptFor(data, obj));

  /** Full printable page for a design. */
  function signHtml(dz, ctx, forPrint) {
    const L = dz.layout;
    const per = { tent: 2, sign: 1, half: 2, cards: 4, stickers: 12 }[L];
    const textOf = (k) => (k === 'dept' ? dz.text.dept || ctx.dept : k === 'title' ? dz.text.title || ctx.title : dz.text[k] || '');
    const big = L === 'sign', mid = L === 'tent' || L === 'half';
    const scale = { small: 0.7, medium: 0.85, large: 1 }[dz.qrSize] || 1;
    const qrIn = (big ? 4.6 : mid ? 2.6 : L === 'cards' ? 2.2 : 1.5) * scale;
    const sz = (b, m, s) => (big ? b : mid ? m : s);
    const C = dz.colors || {}, col = (k, f) => DPS.safeColor(C[k], f);
    const bg = col('bg', '#ffffff'), cTitle = col('title', '#111111'), cDept = col('dept', '#555555'), cText = col('text', '#222222');
    const qf = dz.qrFrame || {}, qfStyle = QR_FRAMES[qf.style] ? qf.style : 'none', qfColor = DPS.safeColor(qf.color, '#111111');
    const qrCode = () => {
      const svg = `<div class="q">${qrSvg(ctx.url, 600, { ...dz.qr, logoData: ctx.logoData, logoEmoji: ctx.logoEmoji })}</div>`;
      const lab = qf.label ? `<div class="qlab">${esc(qf.label)}</div>` : '';
      if (qfStyle === 'none') return `<div class="qf" style="width:${qrIn}in">${svg}</div>`;
      return `<div class="qf ${qfStyle}" style="width:${qrIn}in">${qfStyle === 'banner' ? lab + svg : svg + lab}</div>`;
    };
    const part = (k) => {
      if (!dz.show[k]) return '';
      if (k === 'qr') return qrCode();
      if (k === 'icon') return `<div class="icon">${DPS.iconHtml(ctx.icon)}</div>`;
      if (k === 'logo') return ctx.deptLogoData ? `<div class="dlogo"><img src="${esc(ctx.deptLogoData)}" alt=""></div>` : '';
      const t = textOf(k);
      if (!t && k !== 'tap') return '';
      if (k === 'tap') return `<div class="nfc"><span class="tap">${TAP_ICON}</span>${t ? `<span>${esc(t)}</span>` : ''}</div>`;
      return `<div class="${k}">${esc(t)}</div>`;
    };
    const cell = (flip) => `<div class="c${flip ? ' flip' : ''}">${dz.order.map(part).join('')}</div>`;
    const cells = L === 'tent'
      ? `<div class="tent">${cell(true)}${cell(false)}</div><div class="tent">${cell(true)}${cell(false)}</div>`
      : Array.from({ length: per }, () => cell(false)).join('');
    const grid = { sign: '1fr / 1fr', half: '1fr 1fr / 1fr', cards: '1fr 1fr / 1fr 1fr', stickers: 'repeat(4,1fr) / repeat(3,1fr)', tent: '1fr 1fr / 1fr' }[L];
    const ai = { left: 'flex-start', center: 'center', right: 'flex-end' }[dz.align];
    const jc = { top: 'flex-start', center: 'center', bottom: 'flex-end', spread: 'space-evenly' }[dz.valign];
    const fT = FONTS[dz.font] || FONTS.serif, fB = FONTS[dz.fontBody] || FONTS.sans;
    const gf = [...new Set([fT.g, fB.g].filter(Boolean))];
    const fontLink = gf.length ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${gf.map((g) => 'family=' + g).join('&')}&display=block">` : '';
    // Frame around each sign / card.
    const fr = dz.frame || {}, frStyle = FRAMES[fr.style] ? fr.style : 'none', frC = DPS.safeColor(fr.color, '#7a1f2c');
    const fw = ({ thin: 0.025, medium: 0.05, thick: 0.1 }[fr.width] || 0.05) * sz(1, 0.7, 0.45);
    const in_ = (v) => n3(v) + 'in';
    const cl = 0.7 * sz(1, 0.65, 0.4);
    const frameCss = {
      none: '',
      line: `border: ${in_(fw)} solid ${frC};`,
      double: `border: ${in_(Math.max(fw * 2.4, 0.05))} double ${frC};`,
      inset: `border: ${in_(fw)} solid ${frC}; box-shadow: inset 0 0 0 ${in_(fw * 2.5)} ${bg}, inset 0 0 0 ${in_(fw * 3.2)} ${frC};`,
      rounded: `border: ${in_(fw)} solid ${frC}; border-radius: ${in_(0.3 * sz(1, 0.7, 0.45))};`,
      corners: `background: ${[['top', 'left'], ['top', 'right'], ['bottom', 'left'], ['bottom', 'right']].map(([v, h]) => `linear-gradient(${frC},${frC}) ${v} ${h} / ${in_(cl)} ${in_(fw * 1.4)} no-repeat, linear-gradient(${frC},${frC}) ${v} ${h} / ${in_(fw * 1.4)} ${in_(cl)} no-repeat`).join(', ')};`,
      marquee: `border: ${in_(Math.max(fw * 2.2, 0.06))} dotted ${frC}; box-shadow: inset 0 0 0 ${in_(fw * 1.2)} ${bg}, inset 0 0 0 ${in_(fw * 1.6)} ${frC};`,
      ticket: `border: ${in_(fw)} dashed ${frC}; border-radius: ${in_(0.14 * sz(1, 0.7, 0.45))};`,
    }[frStyle];
    const fpad = frStyle === 'none' ? 0 : fw * 3 + 0.04;
    const css = `
      @page { size: letter; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0; background: ${bg}; }
      body { font-family: ${fB.css}; color: ${cText}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .sheet { display: grid; grid-template: ${grid}; width: 8.5in; height: 11in; padding: .45in; gap: ${L === 'sign' ? 0 : '.1in'}; break-after: page; overflow: hidden; background: ${bg}; }
      .sheet:last-child { break-after: auto; }
      .c { display: flex; flex-direction: column; align-items: ${ai}; justify-content: ${jc}; text-align: ${dz.align}; gap: ${sz('.16in', '.08in', '.04in')}; padding: calc(${sz('.3in', '.2in', '.1in')} + ${in_(fpad)}); overflow: hidden; ${L === 'sign' ? '' : 'outline: 1px dashed #bbb;'} ${frameCss} }
      .tent { display: grid; grid-template-rows: 1fr 1fr; outline: 1px dashed #bbb; }
      .tent .c { outline: none; } .tent .c.flip { transform: rotate(180deg); }
      .dept { font: 600 ${sz(15, 10, 8)}pt ${fB.css}; letter-spacing: .14em; text-transform: uppercase; color: ${cDept}; }
      .title { font-family: ${fT.css}; font-size: ${sz(40, 24, 15) * (dz.font === 'script' ? 1.35 : 1)}pt; line-height: 1.1; color: ${cTitle}; ${dz.font === 'oswald' ? 'text-transform: uppercase; letter-spacing: .02em;' : ''} }
      .sub { font-style: italic; color: ${cDept}; font-size: ${sz(17, 11, 9)}pt; }
      .q svg { width: 100%; height: auto; display: block; }
      .qf { display: flex; flex-direction: column; align-items: stretch; }
      .qlab { font: 700 ${sz(18, 11, 7)}pt ${fB.css}; text-align: center; letter-spacing: .04em; }
      .qf.box, .qf.rounded { border: ${sz('.09in', '.06in', '.035in')} solid ${qfColor}; background: ${qfColor}; }
      .qf.box .q, .qf.rounded .q { background: #fff; }
      .qf.rounded { border-radius: ${sz('.22in', '.14in', '.08in')}; overflow: hidden; }
      .qf.rounded .q { border-radius: ${sz('.14in', '.09in', '.05in')}; overflow: hidden; }
      .qf.box .qlab, .qf.rounded .qlab { color: ${bg === qfColor ? '#ffffff' : bg}; padding: ${sz('.08in', '.05in', '.02in')} 0 ${sz('.02in', '.01in', '0')}; }
      .qf.banner .qlab { align-self: center; background: ${qfColor}; color: ${bg === qfColor ? '#ffffff' : bg}; border-radius: 99px; padding: ${sz('.07in .3in', '.05in .2in', '.02in .1in')}; margin-bottom: ${sz('.1in', '.06in', '.03in')}; }
      .qf.caption .qlab { color: ${qfColor}; margin-top: ${sz('.08in', '.05in', '.02in')}; }
      .call { font: 600 ${sz(20, 12, 8)}pt ${fB.css}; color: ${cText}; }
      .nfc { display: flex; align-items: center; gap: .1in; font: 600 ${sz(16, 10, 7)}pt ${fB.css}; color: ${cText}; }
      .tap { display: grid; place-items: center; flex: none; width: ${sz(1.1, 0.6, 0.35)}in; height: ${sz(1.1, 0.6, 0.35)}in; border: 2px dashed currentColor; border-radius: 50%; }
      .tap svg { width: 60%; height: 60%; }
      .url { font: ${sz(12, 8, 7)}pt ui-monospace, monospace; color: ${cDept}; }
      .icon { font-size: ${sz(60, 34, 18)}pt; line-height: 1; }
      .icon img { width: ${sz(1.3, 0.8, 0.45)}in; height: ${sz(1.3, 0.8, 0.45)}in; object-fit: contain; display: block; }
      .dlogo img { height: ${sz(1.2, 0.7, 0.4)}in; max-width: ${sz(4, 2.4, 1.4)}in; object-fit: contain; display: block; }`;
    const sheets = Array.from({ length: forPrint ? dz.copies : 1 }, () => `<div class="sheet">${cells}</div>`).join('');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(ctx.title)} sign</title>${fontLink}<style>${css}</style></head><body>${sheets}${forPrint ? '<script>onload=()=>(document.fonts ? document.fonts.ready : Promise.resolve()).then(()=>setTimeout(()=>print(),300))<\/script>' : ''}</body></html>`;
  }

  function openQr(kind, obj, opts = {}) {
    const url = opts.url || (kind === 'tag' ? stationUrl(obj) : eventUrl(obj));
    const name = opts.label || (kind === 'tag' ? obj.name : obj.title);
    const dz = designFor(kind, obj);
    let rtLogo = {}; // the QR center picture, ready to draw
    const deptRec = () => data.depts.find((x) => x.id === obj.deptId) || null;
    const ctx = () => ({ url, title: kind === 'tag' ? obj.name : obj.title, dept: deptOf(kind, obj), icon: kind === 'tag' ? DPS.tagIcon(data, obj) : DPS.iconFor(data, obj), ...rtLogo });
    const opts_ = (m, sel) => Object.entries(m).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(typeof v === 'string' ? v : v.name)}</option>`).join('');
    const colorIn = (k, label) => `<label>${label}<input type="color" data-k="${k}"></label>`;
    const nfc = 'NDEFReader' in window;
    $('#qrTitle').textContent = 'Sign, QR & NFC: ' + name;
    $('#qrBody').innerHTML = `
      <div class="designer">
        <div class="dz-controls">
          <details class="dz-sec" open><summary>Template &amp; theme</summary>
            <div class="grid2">
              <label>Template (the whole sign)<select id="dTpl"></select></label>
              <label>Theme (just the look)<select id="dTheme"></select></label>
            </div>
            <div class="row">
              <button class="btn sm" id="dTplSave">Save as template…</button><button class="btn sm danger" id="dTplDel" disabled>Delete template</button>
              <button class="btn sm" id="dThemeSave">Save as theme…</button><button class="btn sm danger" id="dThemeDel" disabled>Delete theme</button>
            </div>
            <p class="hint">A <b>template</b> is the whole sign: paper, lines, alignment and look. A <b>theme</b> is only the look (colors, fonts, QR style, frames), so it fits any layout. Saved ones are shared with everyone who uses the manager once you publish.</p>
          </details>
          <details class="dz-sec" open><summary>Layout</summary>
            <div class="grid2">
              <label>Paper<select id="dLayout">
                <option value="sign">Sign, 1 per page</option>
                <option value="half">Half-page signs, 2 per page</option>
                <option value="tent">Table tents, 2 per page, fold in half</option>
                <option value="cards">Cards, 4 per page</option>
                <option value="stickers">Stickers, 12 per page</option></select></label>
              <label>Copies (pages)<input id="dCopies" type="number" min="1" max="50"></label>
              <label>Text alignment<select id="dAlign"><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
              <label>Position on the page<select id="dValign"><option value="top">Top</option><option value="center">Middle</option><option value="bottom">Bottom</option><option value="spread">Spread out</option></select></label>
              <label>QR code size<select id="dQr"><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label>
            </div>
          </details>
          <details class="dz-sec" open><summary>What's on it, top to bottom</summary>
            <div id="dParts" class="parts"></div>
            <p class="hint">Untick to hide a line. Use ↑ ↓ to move it. Department and Title follow the ${kind === 'tag' ? 'code' : 'event'} unless you type something here.</p>
          </details>
          <details class="dz-sec"><summary>Colors &amp; fonts</summary>
            <div class="grid2">
              ${colorIn('colors.bg', 'Background')}${colorIn('colors.title', 'Title')}
              ${colorIn('colors.dept', 'Department, subtitle &amp; web address')}${colorIn('colors.text', 'Instruction &amp; tap text')}
              <label>Title font<select data-k="font">${opts_(FONTS)}</select></label>
              <label>Other text font<select data-k="fontBody">${opts_(FONTS)}</select></label>
            </div>
            ${deptRec() && deptRec().color ? `<div class="row"><button class="btn sm" id="dUseDept"><span class="dept-swatch" style="background:${esc(DPS.safeColor(deptRec().color, '#888888'))}"></span> Use the department color</button></div>` : ''}
            <p class="hint">A dark background prints a lot of ink; it looks best on a professional or color laser printer.</p>
          </details>
          <details class="dz-sec"><summary>QR code style</summary>
            <div class="grid2">
              ${colorIn('qr.dark', 'Code color')}${colorIn('qr.light', 'Code background')}
              ${colorIn('qr.eyeColor', 'Corner squares color')}
              <label>Dots<select data-k="qr.dots">${opts_(QR_DOTS)}</select></label>
              <label>Corner squares<select data-k="qr.eyes">${opts_(QR_EYES)}</select></label>
              <label>Picture in the middle<select data-k="qr.logo"><option value="none">None</option><option value="icon">The ${kind === 'tag' ? 'code’s' : 'event’s'} icon</option><option value="image">A picture I upload</option></select></label>
              <label id="dLogoUp">Picture (PNG/JPG, under 1 MB)<input type="file" id="dLogoFile" accept="image/png,image/jpeg,image/webp"></label>
              <label id="dLogoSz">Picture size<input type="range" min="12" max="28" step="1" data-k="qr.logoSize"></label>
            </div>
            <p class="dz-warn" id="dQrWarn" hidden></p>
            <p class="hint">Keep the code dark on a light background. Test-scan a printed copy with a couple of phones before printing many.</p>
          </details>
          <details class="dz-sec"><summary>Frames</summary>
            <div class="grid2">
              <label>Frame around the sign<select data-k="frame.style">${opts_(FRAMES)}</select></label>
              ${colorIn('frame.color', 'Sign frame color')}
              <label>Sign frame thickness<select data-k="frame.width"><option value="thin">Thin</option><option value="medium">Medium</option><option value="thick">Thick</option></select></label>
              <label>Frame around the QR code<select data-k="qrFrame.style">${opts_(QR_FRAMES)}</select></label>
              ${colorIn('qrFrame.color', 'QR frame color')}
              <label>QR frame label<input data-k="qrFrame.label" maxlength="40" placeholder="Scan me"></label>
            </div>
          </details>
          <div class="row">
            <button class="btn primary" id="dPrint">Print…</button>
            <button class="btn" id="dSave">Save this layout</button>
            <button class="btn" id="dReset">Reset</button>
          </div>
          <p class="hint">In the print window, turn off <b>Headers and footers</b> if your browser shows that option, and set margins to <b>None/Default</b>.</p>
        </div>
        <div class="dz-preview"><div class="pv-frame"><iframe id="dFrame" title="Sign preview" tabindex="-1"></iframe></div>
          <div class="url-box">${esc(url)}</div>
          <div class="row" style="justify-content:center">
            <button class="btn sm" id="qCopy">Copy link</button>
            <button class="btn sm" id="qPng">QR as PNG</button>
            <button class="btn sm" id="qSvg">QR as SVG</button>
          </div>
        </div>
      </div>
      <fieldset style="margin-top:14px"><legend>NFC tags: write one for each sign</legend>
        ${nfc ? `<p class="hint">${opts.url ? 'Press Start, then touch this tag to the back of this phone. The link belongs to this one tag, so later you can change what it opens on the Tags tab without rewriting it.' : 'Press Start, then touch each blank tag (NTAG213/215/216) to the back of this phone, one after another. Every tag gets this same link.'}</p>
          <label style="flex-direction:row;align-items:center;gap:8px;color:var(--text)"><input type="checkbox" id="nLock"> Lock each tag after writing. This is permanent and stops anyone from rewriting a public sign. The link never needs to change.</label>
          <div class="row" style="margin-top:8px"><button class="btn primary" id="nWrite">Start writing tags</button><button class="btn" id="nStop" hidden>Stop</button></div>
          <p id="nMsg" class="hint" aria-live="polite"></p>`
        : `<p class="hint">Writing tags works in Chrome on an Android phone, so open this manager there. Or use the free <b>NFC Tools</b> app on any phone: Write → Add a record → URL → paste the link (to lock a tag, NFC Tools → Other → Lock tag). Every iPhone XS or newer reads the tags without an app.</p>`}
        <p class="hint">Tips: tags don't read through metal, so use “on-metal” tags on metal signs. Stick the tag behind the printed tap target. Test each sign with a phone before hanging it.</p>
      </fieldset>`;

    const getK = (k) => k.split('.').reduce((o, p) => (o == null ? o : o[p]), dz);
    const setK = (k, v) => { const ps = k.split('.'), last = ps.pop(); ps.reduce((o, p) => (o[p] ||= {}), dz)[last] = v; };
    const setVals = () => {
      $('#dLayout').value = dz.layout; $('#dCopies').value = dz.copies; $('#dAlign').value = dz.align;
      $('#dValign').value = dz.valign; $('#dQr').value = dz.qrSize;
      $$('#qrBody [data-k]').forEach((inp) => { const v = getK(inp.dataset.k); inp.value = v == null ? '' : v; });
      $('#dLogoUp').style.display = dz.qr.logo === 'image' ? '' : 'none';
      $('#dLogoSz').style.display = dz.qr.logo === 'none' ? 'none' : '';
      const c = contrast(DPS.safeColor(dz.qr.dark, '#000000'), DPS.safeColor(dz.qr.light, '#ffffff'));
      const w = $('#dQrWarn');
      w.hidden = !(c.inverted || c.ratio < 4);
      w.textContent = c.inverted ? 'The code is lighter than its background. Many phones can’t scan light-on-dark codes, so swap the two colors.'
        : 'The code and its background are too close in color for some phones to scan. Pick a darker code color or a lighter background.';
    };
    const refreshLogo = async () => {
      const dl = deptRec() && DPS.safePath(deptRec().logo) ? await loadLogo(deptRec().logo).catch(() => '') : '';
      rtLogo = { ...(await logoFor(dz.qr, ctx().icon)), deptLogoData: dl };
      if (!dl && $('#dParts [data-show="logo"]')) $('#dParts [data-show="logo"]').closest('.part').title = 'This department has no logo yet. Add one in Venues & Departments.';
      preview();
    };
    const paintPickers = (tplSel = '', themeSel = '') => {
      const own = (id) => !String(id).startsWith('b');
      $('#dTpl').innerHTML = '<option value="">Choose a template…</option>' + templatesAll().map((t) => `<option value="${esc(t.id)}" ${t.id === tplSel ? 'selected' : ''}>${esc(t.name)}${own(t.id) ? '' : ' (built in)'}</option>`).join('');
      $('#dTheme').innerHTML = '<option value="">Choose a theme…</option>' + themesAll().map((t) => `<option value="${esc(t.id)}" ${t.id === themeSel ? 'selected' : ''}>${esc(t.name)}${own(t.id) ? '' : ' (built in)'}</option>`).join('');
      $('#dTplDel').disabled = !tplSel || !own(tplSel);
      $('#dThemeDel').disabled = !themeSel || !own(themeSel);
    };
    const restyle = () => { setVals(); paintParts(); refreshLogo(); };
    const paintParts = () => {
      const c = ctx();
      $('#dParts').innerHTML = dz.order.map((k, i) => `
        <div class="part">
          <input type="checkbox" data-show="${k}" ${dz.show[k] ? 'checked' : ''} aria-label="Show ${esc(PARTS[k])}">
          <span class="pname">${esc(PARTS[k])}</span>
          ${k === 'logo' ? `<span class="hint" style="margin:0">${deptRec() && deptRec().logo ? 'from the department' : 'add one in Venues &amp; Departments'}</span>` : k === 'qr' ? '<span class="hint" style="margin:0">always shown</span>' : k === 'icon' ? `<span class="hint" style="margin:0">${DPS.iconHtml(ctx().icon)} from the ${kind === 'tag' ? 'code’s type/department' : 'event'}</span>` : k === 'url' ? `<span class="hint" style="margin:0">${esc(url.replace(/^https:\/\//, ''))}</span>`
            : `<input data-text="${k}" value="${esc(dz.text[k] || '')}" placeholder="${esc(k === 'dept' ? c.dept : k === 'title' ? c.title : '')}">`}
          <button class="btn sm" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
          <button class="btn sm" data-down="${i}" ${i === dz.order.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
        </div>`).join('');
      $$('#dParts [data-show]').forEach((cb) => (cb.onchange = () => { dz.show[cb.dataset.show] = cb.checked; preview(); }));
      $$('#dParts [data-text]').forEach((inp) => inp.addEventListener('input', () => { dz.text[inp.dataset.text] = inp.value; preview(); }));
      $$('#dParts [data-up]').forEach((b) => (b.onclick = () => { const i = +b.dataset.up; [dz.order[i - 1], dz.order[i]] = [dz.order[i], dz.order[i - 1]]; paintParts(); preview(); }));
      $$('#dParts [data-down]').forEach((b) => (b.onclick = () => { const i = +b.dataset.down; [dz.order[i + 1], dz.order[i]] = [dz.order[i], dz.order[i + 1]]; paintParts(); preview(); }));
    };
    let pvT;
    const preview = () => { clearTimeout(pvT); pvT = setTimeout(() => { $('#dFrame').srcdoc = signHtml(dz, ctx(), false); }, 120); };
    setVals(); paintParts(); paintPickers(); refreshLogo();
    [['#dLayout', 'layout'], ['#dAlign', 'align'], ['#dValign', 'valign'], ['#dQr', 'qrSize']].forEach(([id, k]) =>
      ($(id).onchange = () => { dz[k] = $(id).value; preview(); }));
    $$('#qrBody [data-k]').forEach((inp) => {
      const on = () => {
        const k = inp.dataset.k;
        setK(k, inp.type === 'range' ? +inp.value : inp.value);
        setVals();
        if (k.startsWith('qr.logo') && k !== 'qr.logoSize') refreshLogo(); else preview();
      };
      inp.addEventListener(inp.tagName === 'SELECT' ? 'change' : 'input', on);
    });
    if ($('#dUseDept')) $('#dUseDept').onclick = () => {
      const c = DPS.safeColor(deptRec().color, '#a12b3b');
      dz.colors.title = c; dz.colors.dept = c; dz.frame.color = c; dz.qrFrame.color = c; dz.qr.eyeColor = c;
      setVals(); preview();
    };
    $('#dLogoFile').onchange = async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      if (f.size > 1024 * 1024) return toast('Keep the picture under 1 MB.', true);
      try { toast('Uploading picture…'); dz.qr.logoPath = await uploadBlob('icons', f, f.name); dz.qr.logo = 'image'; restyle(); toast('Picture added. Test-scan the printed code.'); }
      catch (err) { toast(err.message, true); }
    };
    // Themes: only the look. Templates: the whole sign (the event's own title, department and subtitle stay).
    $('#dTheme').onchange = () => {
      const t = themesAll().find((x) => x.id === $('#dTheme').value);
      if (t) { applyStyle(dz, t.style); restyle(); }
      paintPickers($('#dTpl').value, $('#dTheme').value);
    };
    $('#dTpl').onchange = () => {
      const t = templatesAll().find((x) => x.id === $('#dTpl').value);
      if (t) {
        const base = defaultDesign(kind, obj), d = clone(t.design);
        const keepText = { title: dz.text.title, dept: dz.text.dept, sub: dz.text.sub };
        const theme = d.theme ? (themesAll().find((x) => x.id === d.theme) || {}).style : null;
        Object.assign(dz, { layout: d.layout || base.layout, copies: dz.copies, align: d.align || base.align, valign: d.valign || base.valign, qrSize: d.qrSize || base.qrSize });
        dz.order = Array.isArray(d.order) && d.order.length ? [...d.order.filter((k) => base.order.includes(k)), ...base.order.filter((k) => !d.order.includes(k))] : base.order;
        dz.show = { ...base.show, ...(d.show || {}) };
        dz.text = { ...base.text, ...(d.text || {}), ...keepText };
        applyStyle(dz, theme || Object.fromEntries(STYLE_KEYS.map((k) => [k, d[k]]).filter(([, v]) => v != null)));
        setVals(); paintParts(); refreshLogo();
      }
      paintPickers($('#dTpl').value, '');
    };
    const ask = (q, def) => { const v = prompt(q, def); return v && v.trim() ? v.trim().slice(0, 60) : ''; };
    $('#dThemeSave').onclick = () => {
      const name = ask('Name for this theme (colors, fonts, QR style and frames):', '');
      if (!name) return;
      const style = clone(Object.fromEntries(STYLE_KEYS.map((k) => [k, dz[k]])));
      LOGO_KEYS.forEach((k) => delete style.qr[k]);
      const t = { id: 'th' + Date.now().toString(36), name, style };
      (data.settings.signThemes ||= []).push(t);
      setDirty(true); paintPickers('', t.id); toast(`Theme “${name}” saved. Publish to share it.`);
    };
    $('#dTplSave').onclick = () => {
      const name = ask('Name for this template (the whole sign; each event keeps its own title):', '');
      if (!name) return;
      const d = clone({ layout: dz.layout, align: dz.align, valign: dz.valign, qrSize: dz.qrSize, order: dz.order, show: dz.show, text: { call: dz.text.call, tap: dz.text.tap }, ...Object.fromEntries(STYLE_KEYS.map((k) => [k, dz[k]])) });
      const t = { id: 'tp' + Date.now().toString(36), name, design: d };
      (data.settings.signTemplates ||= []).push(t);
      setDirty(true); paintPickers(t.id, ''); toast(`Template “${name}” saved. Publish to share it.`);
    };
    $('#dThemeDel').onclick = () => {
      const id = $('#dTheme').value, list = data.settings.signThemes || [], t = list.find((x) => x.id === id);
      if (!t || !confirm(`Delete the theme “${t.name}”? Signs already saved keep their look.`)) return;
      data.settings.signThemes = list.filter((x) => x.id !== id); setDirty(true); paintPickers();
    };
    $('#dTplDel').onclick = () => {
      const id = $('#dTpl').value, list = data.settings.signTemplates || [], t = list.find((x) => x.id === id);
      if (!t || !confirm(`Delete the template “${t.name}”? Signs already saved keep their layout.`)) return;
      data.settings.signTemplates = list.filter((x) => x.id !== id); setDirty(true); paintPickers();
    };
    $('#dCopies').oninput = () => (dz.copies = Math.max(1, Math.min(50, +$('#dCopies').value || 1)));
    $('#dPrint').onclick = () => {
      const w = window.open('', '_blank');
      if (!w) return toast('Allow pop-ups to print.', true);
      w.document.write(signHtml(dz, ctx(), true)); w.document.close();
      if (opts.onWrite) opts.onWrite();
    };
    $('#dSave').onclick = () => { obj.design = JSON.parse(JSON.stringify(dz)); setDirty(true); toast('Layout saved. Click Publish changes to keep it.'); };
    $('#dReset').onclick = () => { Object.assign(dz, defaultDesign(kind, obj)); paintPickers(); restyle(); };

    $('#qCopy').onclick = () => navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => toast('Copy failed', true));
    const fname = slugify(name) || 'qr';
    const styledQr = (px) => qrSvg(url, px, { ...dz.qr, ...rtLogo });
    $('#qSvg').onclick = () => download(new Blob([styledQr(1024)], { type: 'image/svg+xml' }), fname + '-qr.svg');
    $('#qPng').onclick = () => {
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 1200; c.getContext('2d').drawImage(img, 0, 0, 1200, 1200); c.toBlob((b) => download(b, fname + '-qr.png')); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(styledQr(1200));
    };
    if (nfc) { $('#nWrite').onclick = () => writeTags(url, opts.onWrite); $('#nStop').onclick = stopTags; }
    $('#qrDlg').showModal();
  }
  $('#qrDlg').addEventListener('close', () => stopTags());
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

  /* ---------------- tags: each physical sign / NFC tag ---------------- */
  let tagFilter = '';
  const signUrl = (s) => siteBase() + '?k=' + encodeURIComponent(s.id);
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const fmtDate = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'never');
  const checkDue = (s) => !s.checked || Date.now() - new Date(s.checked + 'T12:00').getTime() > 30 * 864e5;
  const TAG_KINDS = { both: 'Sign with NFC tag', nfc: 'NFC tag only', qr: 'Printed sign only' };
  function newSignId() {
    let id;
    do { id = Math.random().toString(36).slice(2, 7); } while (!/^[a-z][a-z0-9]{4}$/.test(id) || data.signs.some((s) => s.id === id));
    return id;
  }
  // The code a tag at this venue should open by default: the venue's own code, if there is one.
  const venueCode = (venueId) => (venueId && data.tags.find((t) => t.venueId === venueId && !t.deptId && !t.typeId)) || null;
  function addTags(count, base) {
    const venueId = tagFilter && tagFilter !== '_none' ? tagFilter : '';
    const vc = venueCode(venueId);
    const start = data.signs.filter((s) => s.label.startsWith(base + ' ')).length;
    for (let k = 1; k <= count; k++) {
      data.signs.push({ id: newSignId(), label: `${base} ${start + k}`, venueId, spot: '', kind: 'both', codeId: vc ? vc.id : '', written: '', checked: '', notes: '' });
    }
    setDirty(true); renderTags();
  }
  function renderTags() {
    const opt = (list, sel, any) => `<option value="">${esc(any)}</option>` + list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    const codeName = (id) => (data.tags.find((t) => t.id === id) || {}).name;
    const indexed = data.signs.map((s, i) => [s, i]).filter(([s]) => !tagFilter || (tagFilter === '_none' ? !data.venues.some((v) => v.id === s.venueId) : s.venueId === tagFilter));
    const groups = [];
    data.venues.forEach((v) => { const items = indexed.filter(([s]) => s.venueId === v.id); if (items.length) groups.push([v.name, items]); });
    const loose = indexed.filter(([s]) => !data.venues.some((v) => v.id === s.venueId));
    if (loose.length) groups.push(['No location set', loose]);
    const shown = indexed.map(([s]) => s);
    const due = shown.filter(checkDue).length, unset = shown.filter((s) => !codeName(s.codeId)).length;
    const venueLabel = tagFilter === '_none' ? 'No location set' : tagFilter ? (data.venues.find((v) => v.id === tagFilter) || {}).name : '';
    $('#view').innerHTML = `
      <div class="toolbar"><p class="muted" style="margin:0;max-width:680px">Every physical sign and NFC tag you hang gets its own row and its own link. A tag opens the <b>reusable code</b> you pick here, so you can send it somewhere else later without rewriting or reprinting it. Mark each one checked when you walk the building.</p>
        <div class="row"><label style="flex-direction:row;align-items:center;gap:8px">Show<select id="tFilter">${opt(data.venues, tagFilter, 'All locations')}<option value="_none" ${tagFilter === '_none' ? 'selected' : ''}>No location set</option></select></label>
        <button class="btn" id="tAddMany">Add several</button><button class="btn primary" id="tAdd">Add tag</button></div></div>
      ${shown.length ? `<p class="tg-sum"><span><b>${shown.length}</b> tag${shown.length > 1 ? 's' : ''}${venueLabel ? ' in ' + esc(venueLabel) : ''}</span>
        <span>${due ? `<b>${due}</b> not checked in the last 30 days` : 'All checked in the last 30 days'}</span>
        ${unset ? `<span><b>${unset}</b> not pointed at a code yet</span>` : ''}
        ${due ? '<button class="btn sm" id="tCheckAll">Mark all shown as checked today</button>' : ''}</p>` : ''}
      ${groups.length ? groups.map(([title, items]) => `<h3 class="grp">${esc(title)}<span class="hint">${items.length} tag${items.length > 1 ? 's' : ''}</span></h3><div class="st-list">${items.map(([s, i]) => `
        <div class="tg ${checkDue(s) ? 'due' : ''}">
          <div class="tg-grid">
            <label>Name<input data-sl="${i}" value="${esc(s.label)}"></label>
            <label>Location<select data-sv="${i}">${opt(data.venues, s.venueId, 'No location')}</select></label>
            <label>Spot<input data-ss="${i}" value="${esc(s.spot || '')}" placeholder="e.g. east wall by the box office"></label>
            <label>What it is<select data-sk="${i}">${Object.entries(TAG_KINDS).map(([k, v]) => `<option value="${k}" ${k === (s.kind || 'both') ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
            <label>Opens<select data-sc="${i}">${opt(data.tags, codeName(s.codeId) ? s.codeId : '', 'No code (shows everything playing)')}</select></label>
          </div>
          <label class="posted notes"><span>Notes</span><input data-sn="${i}" value="${esc(s.notes || '')}" placeholder="e.g. on-metal tag, replaced March"></label>
          <div class="tg-foot">
            <p class="hint">${esc(signUrl(s))} · ${s.kind === 'qr' ? 'Printed' : 'Written'}: ${fmtDate(s.written)} · Checked: ${fmtDate(s.checked)} ${checkDue(s) ? '<span class="badge due">check due</span>' : ''}</p>
            <div class="row"><button class="btn sm primary" data-sw="${i}">${s.kind === 'nfc' ? 'Write NFC' : s.kind === 'qr' ? 'Print sign' : 'Print sign / write NFC'}</button>
              <button class="btn sm" data-sok="${i}">Checked today</button>
              <a class="btn sm" href="${esc(signUrl(s))}" target="_blank" rel="noopener">Open ↗</a>
              <button class="btn sm danger" data-sdel="${i}">Delete</button></div>
          </div>
        </div>`).join('')}</div>`).join('')
        : `<div class="empty-box">${data.signs.length ? 'No tags at this location yet.' : 'No tags yet.'} Press “Add tag” for each sign or NFC tag you hang, or “Add several” to make a batch.</div>`}`;
    const t = (sel, fn) => $$(sel).forEach(fn);
    $('#tFilter').onchange = () => { tagFilter = $('#tFilter').value; renderTags(); };
    $('#tAdd').onclick = () => addTags(1, venueLabel && tagFilter !== '_none' ? venueLabel : 'Tag');
    $('#tAddMany').onclick = () => {
      const n = Math.round(+prompt('How many tags or signs are you adding?', '4'));
      if (!n || n < 1) return;
      if (n > 100) return toast('Add up to 100 at a time.', true);
      const base = prompt('Name them (numbers are added on the end):', venueLabel && tagFilter !== '_none' ? venueLabel + ' sign' : 'Sign');
      if (base && base.trim()) addTags(n, base.trim());
    };
    if ($('#tCheckAll')) $('#tCheckAll').onclick = () => { shown.forEach((s) => (s.checked = todayStr())); setDirty(true); renderTags(); toast('Marked as checked today.'); };
    t('[data-sl]', (inp) => inp.addEventListener('input', () => { data.signs[+inp.dataset.sl].label = inp.value; setDirty(true); }));
    t('[data-ss]', (inp) => inp.addEventListener('input', () => { data.signs[+inp.dataset.ss].spot = inp.value; setDirty(true); }));
    t('[data-sn]', (inp) => inp.addEventListener('input', () => { data.signs[+inp.dataset.sn].notes = inp.value; setDirty(true); }));
    t('[data-sk]', (sel) => (sel.onchange = () => { data.signs[+sel.dataset.sk].kind = sel.value; setDirty(true); renderTags(); }));
    t('[data-sc]', (sel) => (sel.onchange = () => { data.signs[+sel.dataset.sc].codeId = sel.value; setDirty(true); renderTags(); }));
    t('[data-sv]', (sel) => (sel.onchange = () => {
      const s = data.signs[+sel.dataset.sv];
      const old = venueCode(s.venueId);
      s.venueId = sel.value;
      // Follow the new location's code, unless this tag was pointed somewhere on purpose.
      const vc = venueCode(s.venueId);
      if (vc && (!s.codeId || (old && s.codeId === old.id))) s.codeId = vc.id;
      setDirty(true); renderTags();
    }));
    t('[data-sok]', (b) => (b.onclick = () => { data.signs[+b.dataset.sok].checked = todayStr(); setDirty(true); renderTags(); }));
    t('[data-sdel]', (b) => (b.onclick = () => {
      const s = data.signs[+b.dataset.sdel];
      if (confirm(`Delete “${s.label}”? If it's still hanging, scanning it will show the list of programs playing now.`)) { data.signs.splice(+b.dataset.sdel, 1); setDirty(true); renderTags(); }
    }));
    t('[data-sw]', (b) => (b.onclick = () => {
      const s = data.signs[+b.dataset.sw];
      const code = data.tags.find((x) => x.id === s.codeId);
      if (!code) return toast('First choose which code this tag opens.', true);
      openQr('tag', code, {
        url: signUrl(s), label: `${s.label} (opens ${code.name})`,
        onWrite: () => { s.written = todayStr(); s.checked = todayStr(); setDirty(true); },
      });
      $('#qrDlg').addEventListener('close', () => { if (view === 'tags') renderTags(); }, { once: true });
    }));
  }

  // Batch NFC writing: keeps going tag after tag until Stop (or the dialog closes).
  let tagRun = null;
  function stopTags() {
    if (!tagRun) return;
    tagRun.ctl.abort();
    tagRun = null;
    const s = $('#nStop'), w = $('#nWrite');
    if (s) s.hidden = true;
    if (w) w.disabled = false;
  }
  async function writeTags(url, onWrite) {
    stopTags();
    const run = (tagRun = { ctl: new AbortController(), n: 0 });
    const m = $('#nMsg'), lock = $('#nLock').checked;
    $('#nWrite').disabled = true; $('#nStop').hidden = false;
    const w = new NDEFReader();
    while (tagRun === run) {
      m.textContent = run.n ? `${run.n} tag${run.n === 1 ? '' : 's'} written. Move that tag away, then touch the next one.` : 'Touch the first tag to the back of the phone.';
      try {
        await w.write({ records: [{ recordType: 'url', data: url }] }, { signal: run.ctl.signal });
        if (lock) await w.makeReadOnly({ signal: run.ctl.signal });
        run.n++;
        if (onWrite) onWrite();
        if (navigator.vibrate) navigator.vibrate(120);
        m.textContent = `${run.n} written${lock ? ' and locked' : ''}. Move it away.`;
        await sleep(2500);
      } catch (e) {
        if (e.name === 'AbortError' || tagRun !== run) break;
        m.textContent = (e.name === 'NotAllowedError' ? 'NFC permission was blocked. Allow NFC for this site in Chrome settings.' : e.message + '. Try that tag again.');
        if (e.name === 'NotAllowedError' || e.name === 'NotSupportedError') break;
        await sleep(2000);
      }
    }
    if (tagRun === run) stopTags();
    m.textContent = `Done. ${run.n} tag${run.n === 1 ? '' : 's'} written${lock && run.n ? ' and locked' : ''}.`;
  }

  /* ---------------- boot ---------------- */
  $('#saveBtn').onclick = () => publish(false);
  $('#reloadBtn').onclick = async () => {
    if (dirty && !confirm('Discard unpublished changes and reload?')) return;
    try { await loadData(); toast('Reloaded'); } catch (e) { toast(e.message, true); }
  };
  $('#signOutBtn').onclick = () => {
    if (dirty && !confirm('You have unpublished changes. Sign out anyway?')) return;
    dirty = false; me = null; idToken = null; store.set('dps.idt', null);
    try { google.accounts.id.disableAutoSelect(); } catch {}
    showGate('Signed out.');
  };
  $$('.tabs .tab').forEach((b) => (b.onclick = () => { view = b.dataset.view; render(); }));
  showGate();
})();
