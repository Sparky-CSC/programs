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

  /** Events on a reusable code, split into live now and coming up (soonest first). */
  DPS.tagEvents = (data, tag, now = new Date()) => {
    const evs = (tag.events || []).map((id) => data.events.find((e) => e.id === id)).filter(Boolean);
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
    if (ev && ev.dept) return ev.dept;
    const t = ev && data.tags.find((x) => (x.events || []).includes(ev.id) && x.dept);
    return (t && t.dept) || data.settings.orgName || '';
  };

  DPS.DOC_LABELS = ['Program', 'Playbill', 'Schedule', 'Cast & Crew', "Director's Notes", 'Who’s Who', 'Sponsors', 'Map'];
})();
