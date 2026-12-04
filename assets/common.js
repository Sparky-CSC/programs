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

  DPS.parseDay = (s, endOfDay) => {
    if (!s) return null;
    const [y, m, d] = String(s).split('-').map(Number);
    if (!y || !m || !d) return null;
    return endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
  };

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

  DPS.loadData = async () => {
    const r = await fetch('data/events.json?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('Could not load events (' + r.status + ')');
    return DPS.normalize(await r.json());
  };

  DPS.DOC_LABELS = ['Program', 'Playbill', 'Schedule', 'Cast & Crew', "Director's Notes", 'Who’s Who', 'Sponsors', 'Map'];
})();
