/* Digital Program System — shared helpers (viewer + manager) */
(function () {
  const DPS = (window.DPS = {});

  DPS.esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Only allow https links that came from data
  DPS.safeUrl = (u) => (/^https:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');

  // Repo-relative file path (files/...) — never absolute, never ../
  DPS.safePath = (p) => {
    p = String(p || '');
    return /^files\/[A-Za-z0-9._\-\/]+$/.test(p) && !p.includes('..') ? p : '';
  };

  DPS.safeColor = (c, fallback = '#d9a441') => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : fallback);

  // Accepts a full date-time (stored as ISO, e.g. 2027-02-19T19:30:00.000Z) or a bare date (YYYY-MM-DD).
  // A bare date means start of day, or end of day when endOfDay is set.
  DPS.parseDay = (s, endOfDay) => {
    if (!s) return null;
    s = String(s);
    if (s.includes('T')) { const t = new Date(s); return isNaN(t) ? null : t; }
    const [y, m, d] = s.split('-').map(Number);
    if (!y || !m || !d) return null;
    return endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
  };
  DPS.hasTime = (s) => String(s || '').includes('T');

  /** Is an event visible to patrons right now? */
  DPS.availability = (ev, now = new Date()) => {
    if (!ev) return { live: false, reason: 'missing' };
    if (ev.status === 'archived') return { live: false, reason: 'closed' };
    if (ev.status !== 'live') return { live: false, reason: 'draft' };
    const from = DPS.parseDay(ev.showFrom);
    const until = DPS.parseDay(ev.showUntil, true);
    if (from && now < from) return { live: false, reason: 'upcoming', from };
    if (until && now > until) return { live: false, reason: 'closed' };
    return { live: true };
  };

  DPS.slugify = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);

  DPS.fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  DPS.fmtWhen = (d, withTime) =>
    withTime
      ? d.toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : DPS.fmtDay(d);

  // Venues and departments are kept as lists ({id, name}); events and codes point at them by id.
  DPS.venueName = (data, ev) => {
    const v = ev && ev.venueId && (data.venues || []).find((x) => x.id === ev.venueId);
    return v ? v.name : (ev && ev.venue) || '';
  };
  DPS.deptName = (data, id) => ((id && (data.depts || []).find((x) => x.id === id)) || {}).name || '';

  /** Does this event belong on this reusable code? (ticked by hand, or matches the code's venue/department rule) */
  DPS.tagMatches = (data, tag, ev) => {
    if ((tag.events || []).includes(ev.id)) return true;
    if (!tag.venueId && !tag.deptId && !tag.typeId) return false;
    if (tag.venueId && ev.venueId !== tag.venueId) return false;
    if (tag.deptId && ev.deptId !== tag.deptId) return false;
    if (tag.typeId && ev.typeId !== tag.typeId) return false;
    return true;
  };
  DPS.typeName = (data, ev) => ((ev && ev.typeId && (data.types || []).find((x) => x.id === ev.typeId)) || {}).name || '';

  /** Icon for an event: its own, else its event type's, else its department's. An emoji or an uploaded file path. */
  DPS.iconFor = (data, ev) => {
    const t = ev && (data.types || []).find((x) => x.id === ev.typeId);
    const d = ev && (data.depts || []).find((x) => x.id === ev.deptId);
    return (ev && ev.icon) || (t && t.icon) || (d && d.icon) || '🎭';
  };
  /** Icon for a reusable code: its event type's, else its department's. */
  DPS.tagIcon = (data, tag) => {
    const t = (data.types || []).find((x) => x.id === tag.typeId);
    const d = (data.depts || []).find((x) => x.id === tag.deptId);
    return (tag.icon) || (t && t.icon) || (d && d.icon) || '🎭';
  };
  DPS.iconHtml = (icon, alt = '') => {
    const p = DPS.fileUrl(icon);
    if (p) return `<img class="ico-img" src="${DPS.esc(p)}" alt="${DPS.esc(alt)}">`;
    return `<span class="ico-emoji" aria-hidden="true">${DPS.esc(Array.from(String(icon || '🎭')).slice(0, 4).join(''))}</span>`;
  };
  DPS.tagDept = (data, t) => DPS.deptName(data, t.deptId) || t.dept || data.settings.orgName || '';

  /** Events on a reusable code, split into live now and coming up (soonest first). */
  DPS.tagEvents = (data, tag, now = new Date()) => {
    const evs = data.events.filter((e) => DPS.tagMatches(data, tag, e));
    const live = evs.filter((e) => DPS.availability(e, now).live);
    const upcoming = evs
      .map((e) => ({ e, a: DPS.availability(e, now) }))
      .filter((x) => x.a.reason === 'upcoming')
      .sort((x, y) => x.a.from - y.a.from)
      .map((x) => x.e);
    return { live, upcoming };
  };

  DPS.normalize = (d) => {
    d = d && typeof d === 'object' ? d : {};
    return {
      version: 1,
      settings: Object.assign(
        { orgName: 'Culver-Stockton College Theatre', tagline: 'Digital Programs', footer: '', accent: '#d9a441' },
        d.settings || {}
      ),
      events: Array.isArray(d.events) ? d.events : [],
      tags: Array.isArray(d.tags) ? d.tags : [],
      venues: Array.isArray(d.venues) ? d.venues : [],
      depts: Array.isArray(d.depts) ? d.depts : [],
      types: Array.isArray(d.types) ? d.types : [],
      signs: Array.isArray(d.signs) ? d.signs : [],
    };
  };

  // Where data and uploaded files live (Supabase project "theatre-inventory"), and the sign-in setup.
  DPS.API = 'https://hbodfwlvsfykhewbdzpu.supabase.co/functions/v1/programs-api';
  DPS.STORE = 'https://hbodfwlvsfykhewbdzpu.supabase.co/storage/v1/object/public/programs/';
  DPS.GOOGLE_CLIENT_ID = '429266563329-677t97fuhed0v47p5odrfog71qhcqdh6.apps.googleusercontent.com';
  DPS.fileUrl = (p) => (DPS.safePath(p) ? DPS.STORE + DPS.safePath(p) : '');

  DPS.loadData = async () => {
    let r = await fetch(DPS.STORE + 'data/events.json?v=' + Date.now(), { cache: 'no-store' }).catch(() => null);
    if (!r || !r.ok) r = await fetch('data/events.json?v=' + Date.now(), { cache: 'no-store' }); // before the first publish
    if (!r.ok) throw new Error('Could not load events (' + r.status + ')');
    return DPS.normalize(await r.json());
  };

  /** Department line for an event: its own, else its first reusable code's, else the organization name. */
  DPS.deptFor = (data, ev) => {
    const own = ev && (DPS.deptName(data, ev.deptId) || ev.dept);
    if (own) return own;
    const t = ev && data.tags.find((x) => DPS.tagMatches(data, x, ev) && (DPS.deptName(data, x.deptId) || x.dept));
    return (t && (DPS.deptName(data, t.deptId) || t.dept)) || data.settings.orgName || '';
  };

  /**
   * Two-finger pinch on an element (and Ctrl + mouse wheel / trackpad pinch on computers).
   * h.start({x, y}), h.move(scale, {x, y}), h.end(scale), h.wheel(factor, x, y). One finger still scrolls normally.
   */
  DPS.pinch = (el, h) => {
    let g = null;
    const info = (t) => ({
      d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1,
      x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2,
    });
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return;
      g = info(e.touches); g.s = 1;
      h.start && h.start(g);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!g || e.touches.length < 2) return;
      if (e.cancelable) e.preventDefault(); // stop the browser zooming the whole page instead
      const c = info(e.touches);
      g.s = c.d / g.d;
      h.move && h.move(g.s, c);
    }, { passive: false });
    const end = (e) => { if (g && e.touches.length < 2) { const s = g.s; g = null; h.end && h.end(s); } };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    el.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari's own page zoom
    if (h.wheel) el.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      h.wheel(Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100), e.clientX, e.clientY);
    }, { passive: false });
  };

  // Social media a department can link to: [field, label, web address for a bare @handle].
  DPS.SOCIAL = [
    ['facebook', 'Facebook', 'https://www.facebook.com/'],
    ['instagram', 'Instagram', 'https://www.instagram.com/'],
    ['x', 'X (Twitter)', 'https://x.com/'],
    ['youtube', 'YouTube', 'https://www.youtube.com/@'],
    ['tiktok', 'TikTok', 'https://www.tiktok.com/@'],
    ['threads', 'Threads', 'https://www.threads.net/@'],
  ];

  DPS.DOC_LABELS = ['Program', 'Playbill', 'Schedule', 'Cast & Crew', "Director's Notes", 'Who’s Who', 'Sponsors', 'Map'];
})();
