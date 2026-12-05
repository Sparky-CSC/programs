/* Digital Program System — flip books.
   DPSFlip.make(): turns PDF, Word .docx, JPG/PNG/WebP/GIF files into page images (manager only).
   DPSFlip.view(): shows page images as a book with page-turn animation (patron page + manager preview). */
(function () {
  const F = (window.DPSFlip = {});
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    list: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
    zoom: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>'),
    full: svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
    close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
    down: svg('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>'),
    minus: svg('<path d="M5 12h14"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
  };
  const VENDOR = (document.currentScript && document.currentScript.src.replace(/flipbook\.js.*$/, 'vendor/')) || 'assets/vendor/';

  const loaded = {};
  function loadScript(name, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    return (loaded[name] ||= new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = VENDOR + name;
      s.onload = () => res(window[globalName]);
      s.onerror = () => { delete loaded[name]; rej(new Error('Could not load ' + name)); };
      document.head.appendChild(s);
    }));
  }
  async function pdfLib() {
    const lib = await loadScript('pdf.min.js', 'pdfjsLib');
    lib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.js';
    return lib;
  }

  /* ================= converter ================= */

  // Word pages, in CSS pixels at 96 per inch: [width, height, margin]
  F.PAPER = {
    half: { name: 'Program booklet (5.5 × 8.5 in)', w: 528, h: 816, m: 48, font: 14 },
    letter: { name: 'Letter (8.5 × 11 in)', w: 816, h: 1056, m: 72, font: 16 },
    a4: { name: 'A4', w: 794, h: 1123, m: 72, font: 16 },
  };
  F.QUALITY = { standard: 1600, high: 2200 };

  const extOf = (f) => (f.name.split('.').pop() || '').toLowerCase();
  F.kindOf = (f) => {
    const ext = extOf(f);
    if (ext === 'pdf' || f.type === 'application/pdf') return 'pdf';
    if (ext === 'docx') return 'word';
    if (/^image\//.test(f.type) || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
    return '';
  };
  F.ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png,.webp,.gif,application/pdf,image/*,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  const toJpeg = (canvas, q = 0.85) =>
    new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not save a page image.'))), 'image/jpeg', q));
  const whiteCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    return c;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  async function pdfPages(file, maxSide, status) {
    const lib = await pdfLib();
    const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const out = [];
    try {
      for (let i = 1; i <= pdf.numPages; i++) {
        status(`${file.name}: page ${i} of ${pdf.numPages}`);
        const page = await pdf.getPage(i);
        const v1 = page.getViewport({ scale: 1 });
        const scale = Math.min(maxSide / Math.max(v1.width, v1.height), 6);
        const vp = page.getViewport({ scale });
        const c = whiteCanvas(vp.width, vp.height);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: '#ffffff' }).promise;
        out.push({ blob: await toJpeg(c), w: c.width, h: c.height });
        c.width = c.height = 0;
        page.cleanup();
      }
    } finally { pdf.destroy(); }
    return out;
  }

  async function imagePage(file, maxSide, status) {
    status(`${file.name}`);
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode().catch(() => { throw new Error(`${file.name} couldn’t be read as an image.`); });
      const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = whiteCanvas(img.naturalWidth * s, img.naturalHeight * s);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      return [{ blob: await toJpeg(c, 0.88), w: c.width, h: c.height }];
    } finally { URL.revokeObjectURL(url); }
  }

  /* Word: mammoth → HTML, laid out on paper-sized pages, each page drawn to an image. */
  const WORD_CSS = (p) => `
    .fbw-page { position: relative; width: ${p.w}px; height: ${p.h}px; background: #fff; color: #1b1b1b; overflow: hidden;
      font: ${p.font}px/1.5 Georgia, 'Times New Roman', serif; }
    .fbw-box { position: absolute; left: ${p.m}px; top: ${p.m}px; width: ${p.w - 2 * p.m}px; height: ${p.h - 2 * p.m}px; overflow: hidden; }
    .fbw-box > :first-child { margin-top: 0 !important; }
    .fbw-box h1, .fbw-box h2, .fbw-box h3, .fbw-box h4 { font-family: Georgia, serif; line-height: 1.2; margin: .9em 0 .35em; color: #111; }
    .fbw-box h1 { font-size: 1.7em; } .fbw-box h1.title { font-size: 2.2em; text-align: center; margin-bottom: .2em; }
    .fbw-box p.subtitle { text-align: center; font-style: italic; font-size: 1.15em; color: #444; } .fbw-box h2 { font-size: 1.45em; } .fbw-box h3 { font-size: 1.2em; } .fbw-box h4 { font-size: 1.05em; }
    .fbw-box p { margin: 0 0 .6em; }
    .fbw-box ul, .fbw-box ol { margin: 0 0 .6em; padding-left: 1.4em; }
    .fbw-box li { margin: 0 0 .2em; }
    .fbw-box img { max-width: 100%; max-height: ${Math.round((p.h - 2 * p.m) * 0.7)}px; width: auto; height: auto; display: block; margin: .4em auto; }
    .fbw-box table { width: 100%; border-collapse: collapse; margin: .3em 0 .8em; font-size: .92em; }
    .fbw-box td, .fbw-box th { border-bottom: 1px solid #ccc; padding: .3em .4em; vertical-align: top; text-align: left; }
    .fbw-box td p, .fbw-box th p { margin: 0; }
    .fbw-box a { color: inherit; }
    .fbw-num { position: absolute; bottom: ${Math.round(p.m / 2.6)}px; left: 0; right: 0; text-align: center; font: ${Math.round(p.font * 0.75)}px Georgia, serif; color: #888; }`;

  async function wordPages(file, opts, status) {
    const [mammoth, h2c, purify] = await Promise.all([
      loadScript('mammoth.browser.min.js', 'mammoth'),
      loadScript('html2canvas.min.js', 'html2canvas'),
      loadScript('purify.min.js', 'DOMPurify'),
    ]);
    status(`${file.name}: converting`);
    const res = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
      styleMap: ["p[style-name='Title'] => h1.title:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh"],
    });
    const html = purify.sanitize(res.value, { FORBID_TAGS: ['style', 'form', 'input', 'iframe', 'script'], FORBID_ATTR: ['style'] });
    const p = F.PAPER[opts.paper] || F.PAPER.half;

    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:-30000px;top:0;pointer-events:none;';
    host.innerHTML = `<style>${WORD_CSS(p)}</style>`;
    document.body.appendChild(host);
    const src = document.createElement('div');
    src.innerHTML = html;
    // Wait for embedded pictures so their heights are known.
    await Promise.all([...src.querySelectorAll('img')].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));

    const pages = [];
    let box;
    const newPage = () => {
      const pg = document.createElement('div');
      pg.className = 'fbw-page';
      box = document.createElement('div');
      box.className = 'fbw-box';
      pg.appendChild(box);
      host.appendChild(pg);
      pages.push(pg);
    };
    const fits = () => box.scrollHeight <= box.clientHeight + 1;

    // Move as much of `el` as fits into the current page; return the rest (or null).
    const splitInto = (el) => {
      const tag = el.tagName;
      if (tag === 'TABLE') {
        const rows = [...el.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr')];
        const part = el.cloneNode(false);
        const tb = document.createElement('tbody');
        part.appendChild(tb);
        box.appendChild(part);
        let n = 0;
        for (const r of rows) { tb.appendChild(r); if (!fits()) { tb.removeChild(r); break; } n++; }
        if (!n) { box.removeChild(part); return el; }
        if (n === rows.length) return null;
        const rest = el.cloneNode(false), rb = document.createElement('tbody');
        rows.slice(n).forEach((r) => rb.appendChild(r));
        rest.appendChild(rb);
        return rest;
      }
      if (tag === 'UL' || tag === 'OL') {
        const items = [...el.children];
        const part = el.cloneNode(false);
        box.appendChild(part);
        let n = 0;
        for (const li of items) { part.appendChild(li); if (!fits()) { part.removeChild(li); break; } n++; }
        if (!n) { box.removeChild(part); return el; }
        if (n === items.length) return null;
        const rest = el.cloneNode(false);
        if (tag === 'OL') rest.setAttribute('start', String((+el.getAttribute('start') || 1) + n));
        items.slice(n).forEach((li) => rest.appendChild(li));
        return rest;
      }
      // Paragraph-like: move child nodes, splitting text by words.
      const part = el.cloneNode(false);
      box.appendChild(part);
      const kids = [...el.childNodes];
      for (let k = 0; k < kids.length; k++) {
        const node = kids[k];
        part.appendChild(node);
        if (fits()) continue;
        part.removeChild(node);
        let rest = el.cloneNode(false);
        if (node.nodeType === 3) {
          const words = node.textContent.split(/(\s+)/);
          const t = document.createTextNode('');
          part.appendChild(t);
          let lo = 0, hi = words.length;
          while (lo < hi) { const mid = (lo + hi + 1) >> 1; t.textContent = words.slice(0, mid).join(''); if (fits()) lo = mid; else hi = mid - 1; }
          t.textContent = words.slice(0, lo).join('');
          rest.appendChild(document.createTextNode(words.slice(lo).join('').replace(/^\s+/, '')));
        } else rest.appendChild(node);
        kids.slice(k + 1).forEach((n2) => rest.appendChild(n2));
        if (!part.textContent.trim() && !part.querySelector('img')) { box.removeChild(part); return { none: rest }; }
        return rest;
      }
      return null;
    };

    newPage();
    const queue = [...src.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim()));
    let guard = 0;
    while (queue.length && guard++ < 20000) {
      let el = queue.shift();
      if (el.nodeType === 3) { const pEl = document.createElement('p'); pEl.textContent = el.textContent; el = pEl; }
      box.appendChild(el);
      if (fits()) continue;
      box.removeChild(el);
      // Headings stay with what follows them: don't split right after one.
      const last = box.lastElementChild;
      const afterHeading = last && /^H[1-6]$/.test(last.tagName);
      let rest = splitInto(el);
      if (rest && rest.none) { el = rest.none; rest = el; }
      if (rest === el) {
        // Nothing of it fit on this page.
        if (box.childNodes.length) {
          const carry = afterHeading && box.children.length > 1 ? box.removeChild(last) : null;
          newPage();
          queue.unshift(el);
          if (carry) queue.unshift(carry);
          continue;
        }
        box.appendChild(el); // taller than a whole page on its own: let it be cropped rather than loop
        newPage();
        continue;
      }
      newPage();
      if (rest) queue.unshift(rest);
    }
    if (!box.childNodes.length && pages.length > 1) { pages.pop().remove(); }

    const total = pages.length;
    const scale = Math.min(opts.maxSide / Math.max(p.w, p.h), 4);
    const out = [];
    try {
      for (let i = 0; i < total; i++) {
        status(`${file.name}: page ${i + 1} of ${total}`);
        const pg = pages[i];
        if (opts.numbers !== false && total > 1) pg.insertAdjacentHTML('beforeend', `<div class="fbw-num">${i + 1}</div>`);
        const c = await h2c(pg, { scale, backgroundColor: '#ffffff', logging: false, useCORS: true });
        out.push({ blob: await toJpeg(c), w: c.width, h: c.height });
        c.width = c.height = 0;
        await tick();
      }
    } finally { host.remove(); }
    return { pages: out, warnings: res.messages.filter((m) => m.type === 'warning').length };
  }

  /* Word, keeping the document's own look: docx-preview lays it out with the file's page size, margins, fonts,
     colors, alignment, tables, headers and footers, and Word's own page breaks; each page is then drawn to an image.
     Fonts come from the computer doing the converting (plus any fonts embedded in the file). */
  // The page is laid out on a neutral base (not the manager's own fonts), so drawing it elsewhere gives the same result.
  const EXACT_BASE = "font: 16px/normal 'Times New Roman', Times, serif; color: #000; letter-spacing: normal; word-spacing: normal; text-align: left;";
  const EXACT_CSS = `
    .fbx-host, .fbx-host * { box-sizing: border-box; }
    .fbx-host .docx-wrapper { background: none !important; padding: 0 !important; display: block !important; }
    .fbx-host .docx-wrapper > section.docx { box-shadow: none !important; margin: 0 !important; overflow: hidden; }`;

  // Move the leading part of `el` into a copy at the end of `art`, piece by piece, while the page still fits.
  function splitBack(el, art, overflows) {
    const tag = el.tagName;
    const keep = (part) => { if (!part.textContent.trim() && !part.querySelector('img, tr, li')) part.remove(); };
    if (tag === 'TABLE') {
      const part = el.cloneNode(false);
      [...el.children].forEach((c) => { if (c.tagName === 'COLGROUP' || c.tagName === 'CAPTION') part.appendChild(c.cloneNode(true)); });
      const holder = el.querySelector(':scope > tbody') ? part.appendChild(document.createElement('tbody')) : part;
      art.appendChild(part);
      const rows = [...el.querySelectorAll(':scope > tbody > tr, :scope > thead > tr, :scope > tr')];
      for (const r of rows) {
        const from = r.parentNode;
        holder.appendChild(r);
        if (overflows()) { from.insertBefore(r, from.firstChild); break; }
      }
      if (!holder.querySelector('tr')) part.remove();
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      const part = el.cloneNode(false);
      art.appendChild(part);
      let n = 0;
      for (const li of [...el.children]) { part.appendChild(li); if (overflows()) { el.insertBefore(li, el.firstChild); break; } n++; }
      if (tag === 'OL' && n) el.setAttribute('start', String((+el.getAttribute('start') || 1) + n));
      if (!n) part.remove();
      return;
    }
    if (el.querySelector('table, section, article')) return;
    const part = el.cloneNode(false);
    art.appendChild(part);
    for (const node of [...el.childNodes]) {
      part.appendChild(node);
      if (!overflows()) continue;
      el.insertBefore(node, el.firstChild);
      // Split this piece by words: a text node, or an inline element holding only text.
      const textOnly = node.nodeType === 3 || (node.nodeType === 1 && node.childNodes.length === 1 && node.firstChild.nodeType === 3);
      if (textOnly) {
        const words = node.textContent.split(/(\s+)/);
        const piece = node.nodeType === 3 ? document.createTextNode('') : node.cloneNode(false);
        const textOf = (t) => (node.nodeType === 3 ? (piece.textContent = t) : (piece.textContent = t));
        part.appendChild(piece);
        let lo = 0, hi = words.length;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; textOf(words.slice(0, mid).join('')); if (overflows()) hi = mid - 1; else lo = mid; }
        textOf(words.slice(0, lo).join(''));
        if (lo) node.textContent = words.slice(lo).join('').replace(/^\s+/, ''); else piece.remove();
      }
      break;
    }
    keep(part);
    // A paragraph split across pages: the continuation shouldn't indent its first line again.
    if (part.isConnected && el.style) el.style.textIndent = '0';
  }

  // Draw one laid-out page as the browser renders it: the page's HTML and styles go into an SVG image
  // (pictures are data: URLs, fonts are the computer's own), which is painted onto a canvas.
  async function drawNative(sec, css, w, h, scale) {
    const xhtml = new XMLSerializer().serializeToString(sec);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" class="fbx-host" style="${EXACT_BASE}"><style>${css.replace(/<\/style/gi, '')}</style><div class="docx-wrapper">${xhtml}</div></div></foreignObject></svg>`;
    const img = new Image();
    img.decoding = 'sync';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const c = whiteCanvas(w * scale, h * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    if ((sec.textContent || '').trim() || sec.querySelector('img')) {
      // A page with content that came out blank means this browser can't draw it this way.
      const t = document.createElement('canvas'); t.width = 60; t.height = 80;
      const tg = t.getContext('2d'); tg.drawImage(c, 0, 0, 60, 80);
      const px = tg.getImageData(0, 0, 60, 80).data; // also throws if the canvas is unreadable
      let ink = 0;
      for (let k = 0; k < px.length; k += 4) if (px[k] + px[k + 1] + px[k + 2] < 720) ink++;
      if (!ink) throw new Error('blank');
    }
    const blob = await toJpeg(c); // throws if the browser marked the canvas unreadable
    const out = { blob, cw: c.width, ch: c.height };
    c.width = c.height = 0;
    return out;
  }

  /* Before layout: read where each floating picture or text box belongs, and drop Word's saved page break when it
     only repeats a page break the author put there (otherwise every such break gives a blank page). */
  const EMU_PX = 9525; // English Metric Units per CSS pixel
  async function prepareDocx(buf, JSZip) {
    const zip = await JSZip.loadAsync(buf);
    const f = zip.file('word/document.xml');
    if (!f) return { buf, anchors: null };
    let xml = await f.async('string');

    // 1. Saved page breaks that come right after a page or section break, with nothing on the page in between.
    let pending = false, changed = false;
    xml = xml.replace(/<w:br\b[^>]*w:type="page"[^>]*\/>|<\/w:sectPr>|<w:lastRenderedPageBreak\/>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:drawing>|<w:pict>/g, (m, text) => {
      if (m.startsWith('<w:br') || m === '</w:sectPr>') { pending = true; return m; }
      if (m === '<w:lastRenderedPageBreak/>') { if (pending) { pending = false; changed = true; return ''; } return m; }
      if (m === '<w:drawing>' || m === '<w:pict>' || (text && text.trim())) pending = false;
      return m;
    });

    // 2. Every drawing in the body, in order (pictures inside text boxes don't count; for a shape with a
    //    fallback copy, the first copy describes it).
    const bodyXml = xml.replace(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/g, '').replace(/<w:hdr[\s\S]*?<\/w:hdr>|<w:ftr[\s\S]*?<\/w:ftr>/g, '');
    const anchors = [];
    const grab = (d, re) => { const m = d.match(re); return m ? m[1] : ''; };
    const describe = (d) => {
      if (!/<wp:anchor\b/.test(d)) return { inline: true };
      const ph = grab(d, /<wp:positionH\b([\s\S]*?)<\/wp:positionH>/), pv = grab(d, /<wp:positionV\b([\s\S]*?)<\/wp:positionV>/);
      return {
        hRel: grab(ph, /relativeFrom="([^"]+)"/), hAlign: grab(ph, /<wp:align>([^<]+)</), hOff: +grab(ph, /<wp:posOffset>(-?\d+)</) || 0,
        vRel: grab(pv, /relativeFrom="([^"]+)"/), vAlign: grab(pv, /<wp:align>([^<]+)</), vOff: +grab(pv, /<wp:posOffset>(-?\d+)</) || 0,
        cx: +grab(d, /<wp:extent cx="(\d+)"/) || 0, cy: +grab(d, /<wp:extent [^>]*cy="(\d+)"/) || 0,
        free: /<wp:wrapNone\/>/.test(d), behind: /behindDoc="1"/.test(d),
      };
    };
    const re = /<mc:AlternateContent>([\s\S]*?)<\/mc:AlternateContent>|<w:drawing>([\s\S]*?)<\/w:drawing>|<w:pict>([\s\S]*?)<\/w:pict>/g;
    let m;
    while ((m = re.exec(bodyXml))) {
      if (m[1] != null) { const d = (m[1].match(/<w:drawing>[\s\S]*?<\/w:drawing>/) || [''])[0]; anchors.push(d ? describe(d) : { inline: true }); }
      else if (m[2] != null) anchors.push(describe(m[2]));
      else anchors.push({ inline: true, vml: true });
    }
    if (changed) zip.file('word/document.xml', xml);
    return { buf: changed ? await zip.generateAsync({ type: 'arraybuffer' }) : buf, anchors };
  }

  /* After layout: put floating pictures and text boxes where Word puts them (docx-preview keeps their vertical
     offset but always starts them at the left margin). Only free-floating ones ("in front of / behind text"). */
  function placeAnchors(body, anchors) {
    if (!anchors || !anchors.length) return;
    const els = [...body.querySelectorAll('section.docx > article img, section.docx > article svg')]
      .filter((e) => !(e.parentElement && e.parentElement.closest('svg')));
    if (els.length !== anchors.length) return; // can't match them up safely: leave the layout as it is
    const jobs = [];
    els.forEach((el, i) => {
      const a = anchors[i];
      if (a.inline || !a.free || !a.cx) return;
      const sec = el.closest('section.docx');
      const sr = sec.getBoundingClientRect(), er = el.getBoundingClientRect();
      jobs.push({ el, a, sec, top: er.top - sr.top });
    });
    jobs.forEach(({ el, a, sec, top }) => {
      const cs = getComputedStyle(sec);
      const padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0, padT = parseFloat(cs.paddingTop) || 0, padB = parseFloat(cs.paddingBottom) || 0;
      const pageW = sec.offsetWidth, pageH = sec.offsetHeight;
      const w = a.cx / EMU_PX, h = a.cy / EMU_PX;
      const span = { page: [0, pageW], leftMargin: [0, padL], rightMargin: [pageW - padR, padR] }[a.hRel] || [padL, pageW - padL - padR];
      const left = a.hAlign
        ? span[0] + ({ left: 0, inside: 0, center: (span[1] - w) / 2, right: span[1] - w, outside: span[1] - w }[a.hAlign] ?? 0)
        : span[0] + a.hOff / EMU_PX;
      let y = top;
      const vspan = { page: [0, pageH], margin: [padT, pageH - padT - padB], topMargin: [0, padT], bottomMargin: [pageH - padB, padB] }[a.vRel];
      if (vspan) y = a.vAlign ? vspan[0] + ({ top: 0, inside: 0, center: (vspan[1] - h) / 2, bottom: vspan[1] - h, outside: vspan[1] - h }[a.vAlign] ?? 0) : vspan[0] + a.vOff / EMU_PX;
      const holder = document.createElement('div');
      holder.style.cssText = `position:absolute;left:${left}px;top:${y}px;width:${w}px;height:${h}px;z-index:${a.behind ? 0 : 2};`;
      const wrap = el.tagName === 'IMG' ? el.parentElement : null;
      if (el.tagName === 'IMG') el.style.cssText = 'position:static;display:block;width:100%;height:100%;';
      else { el.style.position = 'static'; el.style.margin = '0'; el.style.width = '100%'; el.style.height = '100%'; }
      holder.appendChild(el);
      if (wrap && !wrap.children.length && /inline-block/.test(wrap.getAttribute('style') || '')) wrap.remove();
      sec.style.position = 'relative';
      const art = sec.querySelector(':scope > article');
      if (art && !art.style.position) { art.style.position = 'relative'; art.style.zIndex = '1'; }
      sec.appendChild(holder);
    });
  }

  async function wordPagesExact(file, opts, status) {
    const JSZip = await loadScript('jszip.min.js', 'JSZip');
    const [docx, h2c] = await Promise.all([loadScript('docx-preview.min.js', 'docx'), loadScript('html2canvas.min.js', 'html2canvas')]);
    status(`${file.name}: laying out pages`);
    const host = document.createElement('div');
    host.className = 'fbx-host';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:-30000px;top:0;pointer-events:none;' + EXACT_BASE;
    const styleBox = document.createElement('div');
    const body = document.createElement('div');
    host.append(styleBox, body);
    host.insertAdjacentHTML('afterbegin', `<style>${EXACT_CSS}</style>`);
    document.body.appendChild(host);
    try {
      const prep = await prepareDocx(await file.arrayBuffer(), JSZip);
      await docx.renderAsync(prep.buf, body, styleBox, {
        className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false,
        ignoreWidth: false, ignoreHeight: false, ignoreFonts: false, experimental: true, useBase64URL: true,
        renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
        renderChanges: false, renderComments: false,
      });
      // Scripts or links inside the document are never needed for a picture of it.
      host.querySelectorAll('script, iframe, object, embed').forEach((x) => x.remove());
      await Promise.all([...host.querySelectorAll('img')].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      placeAnchors(body, prep.anchors);

      // A page holds what Word put on it. If text runs past the bottom (fonts differ, or the file has no saved
      // page breaks), the overflow moves to a new page that repeats the header and footer.
      const pages = [...body.querySelectorAll('section.docx')];
      for (let i = 0; i < pages.length && i < 600; i++) {
        const sec = pages[i];
        const cs = getComputedStyle(sec);
        const pageH = parseFloat(cs.minHeight) || 0; // computed, so always in px (the file's own units may be pt)
        if (!pageH) continue;
        sec.style.height = pageH + 'px';
        const art = sec.querySelector(':scope > article');
        const footer = sec.querySelector(':scope > footer');
        const padB = parseFloat(cs.paddingBottom) || 0;
        const overflows = () => {
          const last = art && art.lastElementChild;
          if (!last) return false;
          const bottom = sec.getBoundingClientRect().top + pageH - padB - (footer ? footer.offsetHeight : 0);
          return last.getBoundingClientRect().bottom > bottom + 1;
        };
        if (!art || !overflows()) continue;
        const next = sec.cloneNode(false);
        [...sec.children].forEach((c) => next.appendChild(c === art ? art.cloneNode(false) : c.cloneNode(true)));
        const nextArt = next.querySelector(':scope > article');
        while (art.children.length && overflows()) nextArt.insertBefore(art.lastElementChild, nextArt.firstChild);
        // Bring back as much of the first moved block as fits (table rows, list items, words).
        if (nextArt.firstElementChild) splitBack(nextArt.firstElementChild, art, overflows);
        // Keep a heading with the text that follows it.
        const isHeading = (x) => x && (/^H[1-6]$/.test(x.tagName) || /heading|title/i.test(x.className || ''));
        while (art.children.length > 1 && isHeading(art.lastElementChild)) nextArt.insertBefore(art.lastElementChild, nextArt.firstChild);
        if (!art.children.length && nextArt.firstElementChild) art.appendChild(nextArt.firstElementChild); // taller than a page: cropped
        if (!nextArt.children.length) continue;
        sec.after(next);
        pages.splice(i + 1, 0, next);
      }

      const css = [...host.querySelectorAll('style')].map((x) => x.textContent).join('\n');
      const out = [];
      let native = true; // the browser draws the page itself; html2canvas only if the browser won't allow it
      for (let i = 0; i < pages.length; i++) {
        status(`${file.name}: page ${i + 1} of ${pages.length}`);
        const sec = pages[i];
        const w = sec.offsetWidth, h = sec.offsetHeight;
        const scale = Math.min(opts.maxSide / Math.max(w, h), 4);
        let blob = null, cw = 0, ch = 0;
        if (native) {
          try { ({ blob, cw, ch } = await drawNative(sec, css, w, h, scale)); }
          catch (e) { native = false; }
        }
        if (!blob) {
          const bg = getComputedStyle(sec).backgroundColor;
          const c = await h2c(sec, { scale, backgroundColor: /rgba\(0, 0, 0, 0\)|transparent/.test(bg) ? '#ffffff' : bg, logging: false, useCORS: true, width: w, height: h });
          blob = await toJpeg(c); cw = c.width; ch = c.height;
          c.width = c.height = 0;
        }
        out.push({ blob, w: cw, h: ch });
        await tick();
      }
      if (!out.length) throw new Error(`${file.name} has no pages to show.`);
      return { pages: out, warnings: 0 };
    } finally { host.remove(); }
  }

  /**
   * Convert files (in order) into one flip book's pages.
   * opts: { quality: 'standard'|'high', word: 'exact'|'reflow', paper: 'half'|'letter'|'a4' (reflow only), onStatus(msg) }
   * → { pages: [{blob, w, h}], warnings }
   */
  F.make = async (files, opts = {}) => {
    const maxSide = F.QUALITY[opts.quality] || F.QUALITY.standard;
    const status = opts.onStatus || (() => {});
    const pages = [];
    let warnings = 0;
    for (const f of files) {
      const k = F.kindOf(f);
      if (k === 'pdf') pages.push(...(await pdfPages(f, maxSide, status)));
      else if (k === 'image') pages.push(...(await imagePage(f, maxSide, status)));
      else if (k === 'word') {
        const r = opts.word === 'reflow'
          ? await wordPages(f, { maxSide, paper: opts.paper, numbers: opts.numbers }, status)
          : await wordPagesExact(f, { maxSide }, status);
        pages.push(...r.pages); warnings += r.warnings;
      }
      else throw new Error(`${f.name}: flip books can be made from PDF, Word (.docx), JPG, PNG, WebP or GIF files. Export other formats to PDF first.`);
    }
    if (!pages.length) throw new Error('Those files had no pages.');
    return { pages, warnings };
  };

  /* ================= viewer ================= */

  /**
   * Show a flip book.
   * el: container; o: { pages: [url], sizes: [[w,h]], label, download: url, downloadName, onPage(n) }
   * Returns { destroy(), go(n) }.
   */
  F.view = (el, o) => {
    const urls = (o.pages || []).filter(Boolean);
    const n = urls.length;
    const sizes = o.sizes || [];
    const label = o.label || 'Program';
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    if (!n) { el.innerHTML = '<div class="empty">This flip book has no pages.</div>'; return { destroy() {}, go() {} }; }
    const ratio = sizes[0] && sizes[0][0] ? sizes[0][1] / sizes[0][0] : 1.4142; // height / width of the cover

    el.innerHTML = `
      <div class="fb" tabindex="0" aria-roledescription="flip book" aria-label="${esc(label)}">
        <div class="fb-bar">
          <span class="fb-count" aria-live="polite"></span>
          <span class="fb-tools">
            <button class="fb-btn" data-a="list" title="Show all pages in a list" aria-label="Show all pages in a list">${ICON.list}</button>
            <button class="fb-btn" data-a="zoom" title="Zoom in" aria-label="Zoom in on this page">${ICON.zoom}</button>
            <button class="fb-btn" data-a="full" title="Full screen" aria-label="Full screen">${ICON.full}</button>
            ${o.download ? `<a class="fb-btn" href="${esc(o.download)}" ${o.downloadName ? `download="${esc(o.downloadName)}"` : 'download'} target="_blank" rel="noopener" title="Download" aria-label="Download the original file">${ICON.down}</a>` : ''}
          </span>
        </div>
        <div class="fb-stage">
          <button class="fb-nav prev" data-a="prev" aria-label="Previous page">‹</button>
          <div class="fb-book"></div>
          <button class="fb-nav next" data-a="next" aria-label="Next page">›</button>
        </div>
        <input class="fb-slider" type="range" min="1" max="${n}" value="1" aria-label="Go to page" ${n < 3 ? 'hidden' : ''}>
        <p class="fb-hint">Swipe or tap the edges to turn pages</p>
      </div>`;
    const root = el.querySelector('.fb');
    const book = root.querySelector('.fb-book');
    const stage = root.querySelector('.fb-stage');
    const countEl = root.querySelector('.fb-count');
    const slider = root.querySelector('.fb-slider');

    let cur = Math.max(0, Math.min(n - 1, (o.start | 0)));
    let spread = false, pw = 0, ph = 0, busy = false, dead = false, listMode = false;

    // One <img> per page, created on demand and kept nearby.
    const imgCache = new Map();
    const pageImg = (i) => {
      if (i < 0 || i >= n) return null;
      let im = imgCache.get(i);
      if (!im) {
        im = new Image();
        im.decoding = 'async';
        im.draggable = false;
        im.alt = `${label}, page ${i + 1} of ${n}`;
        im.src = urls[i];
        imgCache.set(i, im);
      }
      return im;
    };
    const preload = () => {
      for (let i = cur - 4; i <= cur + 6; i++) pageImg(i);
      for (const k of [...imgCache.keys()]) if (k < cur - 12 || k > cur + 14) imgCache.delete(k);
    };
    const face = (i, cls) => {
      const d = document.createElement('div');
      d.className = 'fb-page ' + (cls || '');
      if (i == null || i < 0 || i >= n) { d.classList.add('blank'); return d; }
      const im = pageImg(i).cloneNode();
      d.appendChild(im);
      return d;
    };

    // Spread k shows pages [2k-1, 2k]; spread 0 is the cover on the right.
    const spreadOf = (i) => Math.floor((i + 1) / 2);
    const spreadPages = (k) => [2 * k - 1, 2 * k];
    const lastSpread = () => spreadOf(n - 1);

    function size() {
      const expanded = root.classList.contains('expanded');
      const W = stage.clientWidth - (expanded ? 24 : 8);
      const H = expanded ? stage.clientHeight - 8 : Math.max(320, Math.min(window.innerHeight * 0.74, 1000));
      // One page fitted in the space, and two pages side by side.
      const one = Math.min(W, H / ratio);
      const two = Math.min(W / 2, H / ratio);
      spread = n > 1 && W >= 640 && two >= one * 0.72;
      pw = Math.floor(spread ? two : one);
      ph = Math.floor(pw * ratio);
      book.style.width = (spread ? pw * 2 : pw) + 'px';
      book.style.height = ph + 'px';
      book.classList.toggle('spread', spread);
    }

    function paintCount() {
      let txt;
      if (spread) {
        const shown = spreadPages(spreadOf(cur)).filter((i) => i >= 0 && i < n);
        txt = shown.length === 2 ? `Pages ${shown[0] + 1}–${shown[1] + 1} of ${n}` : `Page ${shown[0] + 1} of ${n}`;
      } else txt = `Page ${cur + 1} of ${n}`;
      countEl.textContent = txt;
      slider.value = String(cur + 1);
      const atStart = spread ? spreadOf(cur) === 0 : cur === 0;
      const atEnd = spread ? spreadOf(cur) === lastSpread() : cur === n - 1;
      root.querySelector('.fb-nav.prev').disabled = atStart;
      root.querySelector('.fb-nav.next').disabled = atEnd;
      o.onPage && o.onPage(cur);
    }

    function paint() {
      if (dead) return;
      size();
      book.innerHTML = '';
      if (spread) {
        const k = spreadOf(cur);
        const [l, r] = spreadPages(k);
        const L = face(l, 'left'), R = face(r, 'right');
        if (l < 0) L.classList.add('none');
        if (r >= n) R.classList.add('none');
        book.append(L, R);
        book.classList.toggle('closed-front', k === 0);
        book.classList.toggle('closed-back', r >= n);
      } else {
        book.classList.remove('closed-front', 'closed-back');
        book.append(face(cur, 'single'));
      }
      preload();
      paintCount();
    }

    /* ---- page turn ---- */
    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    let turn = null; // the turn in progress (animated or dragged)

    function beginTurn(dir) {
      if (busy) return null;
      let target, under, leaf;
      if (spread) {
        const k = spreadOf(cur), nk = k + dir;
        if (nk < 0 || nk > lastSpread()) return null;
        const [l, r] = spreadPages(k), [nl, nr] = spreadPages(nk);
        target = nk === 0 ? 0 : Math.min(nl < 0 ? nr : nl, n - 1);
        book.innerHTML = '';
        // What lies underneath during the turn
        if (dir > 0) {
          const L = face(l, 'left'); if (l < 0) L.classList.add('none');
          const R = face(nr, 'right'); if (nr >= n) R.classList.add('none');
          book.append(L, R);
          leaf = mkLeaf('right', face(r, 'front'), face(nl, 'back'));
        } else {
          const L = face(nl, 'left'); if (nl < 0) L.classList.add('none');
          const R = face(r, 'right'); if (r >= n) R.classList.add('none');
          book.append(L, R);
          leaf = mkLeaf('left', face(l, 'front'), face(nr, 'back'));
        }
        book.classList.toggle('closed-front', dir < 0 ? nk === 0 : false);
        book.classList.toggle('closed-back', false);
      } else {
        const t = cur + dir;
        if (t < 0 || t >= n) return null;
        target = t;
        book.innerHTML = '';
        if (dir > 0) {
          book.append(face(t, 'single'));
          leaf = mkLeaf('single', face(cur, 'front'), face(null, 'back paper'));
        } else {
          book.append(face(cur, 'single'));
          leaf = mkLeaf('single', face(t, 'front'), face(null, 'back paper'));
        }
      }
      book.appendChild(leaf.el);
      busy = true;
      turn = { dir, target, leaf, p: 0 };
      setTurn(0);
      return turn;
    }

    function mkLeaf(side, front, back) {
      const el2 = document.createElement('div');
      el2.className = 'fb-leaf ' + side;
      const shF = document.createElement('i'), shB = document.createElement('i');
      shF.className = 'fb-shade'; shB.className = 'fb-shade';
      front.appendChild(shF); back.appendChild(shB);
      el2.append(front, back);
      return { el: el2, side, shF, shB };
    }

    // p: 0 (not turned) … 1 (turned)
    function setTurn(p) {
      if (!turn) return;
      turn.p = p;
      const { leaf, dir } = turn;
      let deg;
      if (leaf.side === 'right') deg = -180 * p;                // spread, forward: right page swings over the spine
      else if (leaf.side === 'left') deg = 180 * p;              // spread, back: left page swings back
      else deg = dir > 0 ? -180 * p : -180 * (1 - p);            // single page: hinged on the left edge
      leaf.el.style.transform = `rotateY(${deg}deg)`;
      const a = Math.abs(Math.sin((deg * Math.PI) / 180));
      leaf.shF.style.opacity = String(a * 0.45);
      leaf.shB.style.opacity = String(a * 0.35);
      if (leaf.side === 'single') leaf.el.style.opacity = String(Math.max(0, Math.min(1, (180 - Math.abs(deg)) / 70)));
    }

    function finishTurn(complete, from) {
      const t = turn;
      if (!t) return Promise.resolve();
      const start = from ?? t.p, end = complete ? 1 : 0;
      const dur = Math.max(140, 560 * Math.abs(end - start)) * (reduceMotion() ? 0 : 1);
      return new Promise((res) => {
        const t0 = performance.now();
        const step = (now) => {
          if (dead) return res();
          const k = dur ? Math.min(1, (now - t0) / dur) : 1;
          setTurn(start + (end - start) * ease(k));
          if (k < 1) requestAnimationFrame(step);
          else {
            if (complete) cur = t.target;
            turn = null; busy = false;
            paint();
            res();
          }
        };
        requestAnimationFrame(step);
      });
    }
    const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

    const go = async (dir) => { if (listMode || !beginTurn(dir)) return; await finishTurn(true, 0); };
    const jump = (i) => { if (busy) return; cur = Math.max(0, Math.min(n - 1, i)); paint(); };

    /* ---- touch / mouse ---- */
    let drag = null;
    let pinchOpened = false;
    if (window.DPS && DPS.pinch) DPS.pinch(book, {
      start: () => { pinchOpened = false; if (drag) { const m = drag.moved; drag = null; if (m) finishTurn(false); } },
      move: (s) => { if (!pinchOpened && s > 1.12 && !busy && !listMode) { pinchOpened = true; openZoom(); } },
      wheel: () => { if (!pinchOpened && !busy && !listMode) { pinchOpened = true; openZoom(); setTimeout(() => (pinchOpened = false), 600); } },
    });
    book.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary) { if (drag) { const m = drag.moved; drag = null; if (m) finishTurn(false); } return; }
      if (busy || listMode || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const r = book.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, side: e.clientX - r.left < r.width / 2 ? -1 : 1, moved: false };
    });
    book.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) {
        if (Math.abs(dx) < 8) return;
        if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // vertical: let the page scroll
        drag.moved = true;
        drag.dir = dx < 0 ? 1 : -1;
        if (!beginTurn(drag.dir)) { drag = null; return; }
        try { book.setPointerCapture(e.pointerId); } catch {}
      }
      const span = spread ? pw * 2 : pw * 1.1;
      setTurn(Math.max(0, Math.min(1, (-dx * drag.dir) / span)));
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      if (!d.moved) {
        // A tap: right side turns forward, left side back.
        if (performance.now() - d.t < 500) go(d.side);
        return;
      }
      const dx = e.clientX - d.x, v = Math.abs(dx) / Math.max(1, performance.now() - d.t);
      finishTurn(turn && (turn.p > 0.33 || v > 0.6));
    };
    book.addEventListener('pointerup', endDrag);
    book.addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.id) { const m = drag.moved; drag = null; if (m) finishTurn(false); } });
    book.addEventListener('dblclick', () => openZoom());

    root.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
      else if (e.key === 'Home') jump(0);
      else if (e.key === 'End') jump(n - 1);
      else if (e.key === 'Escape' && root.classList.contains('expanded')) { e.preventDefault(); e.stopPropagation(); toggleFull(false); }
    });
    slider.addEventListener('input', () => jump(+slider.value - 1));

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]');
      if (!b || !root.contains(b)) return;
      const a = b.dataset.a;
      if (a === 'next') go(1);
      else if (a === 'prev') go(-1);
      else if (a === 'zoom') openZoom();
      else if (a === 'full') toggleFull();
      else if (a === 'list') toggleList();
    });

    /* ---- full screen ---- */
    function toggleFull(on = !root.classList.contains('expanded')) {
      root.classList.toggle('expanded', on);
      document.documentElement.classList.toggle('fb-locked', on);
      root.querySelector('[data-a=full]').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
      root.querySelector('[data-a=full]').innerHTML = on ? ICON.close : ICON.full;
      try {
        if (on && root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => {});
        if (!on && document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
      } catch {}
      paint();
      root.focus({ preventScroll: true });
    }
    const onFs = () => { if (!document.fullscreenElement && root.classList.contains('expanded')) toggleFull(false); };
    document.addEventListener('fullscreenchange', onFs);

    /* ---- list of all pages ---- */
    function toggleList() {
      listMode = !listMode;
      root.classList.toggle('listing', listMode);
      root.querySelector('[data-a=list]').setAttribute('aria-pressed', String(listMode));
      if (listMode) {
        stage.insertAdjacentHTML('afterend', `<div class="fb-list">${urls.map((u, i) =>
          `<img src="${esc(u)}" loading="${Math.abs(i - cur) < 2 ? 'eager' : 'lazy'}" alt="${esc(label)}, page ${i + 1} of ${n}" data-i="${i}">`).join('')}</div>`);
        const list = root.querySelector('.fb-list');
        list.onclick = (e) => { const im = e.target.closest('img'); if (im) { cur = +im.dataset.i; toggleList(); } };
        const at = list.querySelector(`[data-i="${cur}"]`);
        at && at.scrollIntoView({ block: 'start' });
        countEl.textContent = `${n} pages`;
      } else {
        root.querySelector('.fb-list')?.remove();
        paint();
      }
    }

    /* ---- zoom: the page(s) showing, full width, scrollable and pinchable ---- */
    function openZoom() {
      if (listMode) return;
      const shown = spread ? spreadPages(spreadOf(cur)).filter((i) => i >= 0 && i < n) : [cur];
      const z = document.createElement('div');
      z.className = 'fb-zoom';
      z.setAttribute('role', 'dialog');
      z.setAttribute('aria-label', 'Zoomed page');
      let w = 100;
      z.innerHTML = `<div class="fb-zbar"><button class="fb-btn" data-z="-" aria-label="Smaller">${ICON.minus}</button><button class="fb-btn" data-z="+" aria-label="Larger">${ICON.plus}</button><button class="fb-btn" data-z="x" aria-label="Close zoom">${ICON.close}</button></div>
        <div class="fb-zscroll"><div class="fb-zpages">${shown.map((i) => `<img src="${esc(urls[i])}" alt="${esc(label)}, page ${i + 1}">`).join('')}</div></div>`;
      (root.closest('dialog') || document.body).appendChild(z);
      document.documentElement.classList.add('fb-locked');
      const pagesEl = z.querySelector('.fb-zpages');
      const setW = () => (pagesEl.style.width = w + '%');
      w = window.innerWidth < 700 ? 200 : 100; setW();
      const close = () => { z.remove(); if (!root.classList.contains('expanded')) document.documentElement.classList.remove('fb-locked'); document.removeEventListener('keydown', onKey, true); root.focus({ preventScroll: true }); };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
      document.addEventListener('keydown', onKey, true);
      z.onclick = (e) => {
        const b = e.target.closest('[data-z]');
        if (!b) return;
        if (b.dataset.z === 'x') close();
        else { w = Math.max(100, Math.min(500, w + (b.dataset.z === '+' ? 50 : -50))); setW(); }
      };
      const zs = z.querySelector('.fb-zscroll');
      let pz = null, wheelT;
      const pinchStart = (x, y) => {
        const pr = pagesEl.getBoundingClientRect();
        pz = { x, y, ox: x - pr.left, oy: y - pr.top, w0: w, s: 1 };
        pagesEl.classList.add('pinching');
        pagesEl.style.transformOrigin = pz.ox + 'px ' + pz.oy + 'px';
      };
      const pinchMove = (s) => { if (!pz) return; pz.s = Math.max(100 / pz.w0, Math.min(500 / pz.w0, s)); pagesEl.style.transform = 'scale(' + pz.s + ')'; };
      const pinchEnd = () => {
        if (!pz) return;
        const p = pz; pz = null;
        pagesEl.style.transform = ''; pagesEl.classList.remove('pinching');
        w = Math.max(100, Math.min(500, Math.round(p.w0 * p.s))); setW();
        const f = w / p.w0, r = pagesEl.getBoundingClientRect();
        zs.scrollLeft += r.left + p.ox * f - p.x;
        zs.scrollTop += r.top + p.oy * f - p.y;
      };
      if (window.DPS && DPS.pinch) DPS.pinch(zs, {
        start: (g) => pinchStart(g.x, g.y), move: (s) => pinchMove(s), end: () => pinchEnd(),
        wheel: (f, x, y) => { if (!pz) pinchStart(x, y); pinchMove(pz.s * f); clearTimeout(wheelT); wheelT = setTimeout(pinchEnd, 220); },
      });
      z.querySelector('[data-z=x]').focus();
    }

    let rT;
    const onResize = () => { clearTimeout(rT); rT = setTimeout(() => { if (!busy && !listMode) paint(); }, 150); };
    window.addEventListener('resize', onResize);

    paint();
    return {
      go: jump,
      destroy() {
        dead = true;
        window.removeEventListener('resize', onResize);
        document.removeEventListener('fullscreenchange', onFs);
        document.documentElement.classList.remove('fb-locked');
        if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
        imgCache.clear();
      },
    };
  };
})();
