/* Breach · de gegevenslaag
   Eén set functies voor accounts, scores, de ranglijst en gespreksaanvragen, met twee
   uitvoeringen: 'lokaal' (alles op dit apparaat, voor het prototype) en 'supabase'
   (de echte back-end). De rest van het spel weet niet welke van de twee draait. */

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* privémodus */ } },
  del(key) { try { localStorage.removeItem(key); } catch (e) { /* privémodus */ } }
};

class ApiError extends Error {
  constructor(message, code) { super(message); this.code = code || 'fout'; }
}

// Een bedrijfslink mag alleen een gewoon webadres zijn. Geeft het nette adres terug, of null bij leeg.
export function cleanLink(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text); }
  catch (e) { throw new ApiError('Dat is geen geldig webadres. Gebruik bijvoorbeeld https://www.jouwbedrijf.nl', 'link'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ApiError('Een bedrijfslink moet met https:// beginnen.', 'link');
  if (!/\.[a-z]{2,}$/i.test(url.hostname)) throw new ApiError('Dat is geen geldig webadres. Gebruik bijvoorbeeld https://www.jouwbedrijf.nl', 'link');
  url.protocol = 'https:';
  url.username = '';
  url.password = '';
  return url.toString();
}

function checkProfile(p) {
  const naam = String(p.weergavenaam || '').trim();
  const bedrijf = String(p.bedrijf || '').trim();
  if (naam.length < 2 || naam.length > 24) throw new ApiError('Kies een naam van 2 tot 24 tekens voor de ranglijst.', 'naam');
  if (bedrijf.length < 2 || bedrijf.length > 60) throw new ApiError('Vul de naam van je bedrijf in.', 'bedrijf');
  return {
    weergavenaam: naam,
    bedrijf,
    bedrijf_link: cleanLink(p.bedrijfLink),
    rol: p.rol || null,
    bedrijfsgrootte: p.bedrijfsgrootte || null,
    gratis_check: !!p.gratisCheck,
    mail_scenario: !!p.mailScenario
  };
}
function checkLogin(email, wachtwoord) {
  const mail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) throw new ApiError('Vul een geldig e-mailadres in.', 'email');
  if (String(wachtwoord || '').length < 8) throw new ApiError('Het wachtwoord moet minstens 8 tekens hebben.', 'wachtwoord');
  return mail;
}

// De ranglijst telt per speler de beste score van elk scenario bij elkaar op.
function totalOf(rounds) {
  const best = {};
  rounds.forEach((r) => { best[r.scenario] = Math.max(best[r.scenario] || 0, r.score); });
  return Object.values(best).reduce((a, b) => a + b, 0);
}

/* ================= lokaal: het prototype ================= */

// Voorbeeldspelers, zodat de ranglijst in het prototype niet leeg is. Verzonnen namen en bedrijven.
const VOORBEELD = [
  ['valhek', 'Voorbeeld Advocaten', 'https://example.com/', 1262],
  ['wachttoren', 'Demo Administraties', null, 1204],
  ['slotenmaker', 'Testbedrijf Noord', 'https://example.org/', 1147],
  ['brugwachter', 'Voorbeeld Makelaars', null, 1061],
  ['nachtuil', 'Demo Accountants', 'https://example.net/', 993],
  ['lantaarn', 'Proefkantoor Zuid', null, 912],
  ['zegelring', 'Voorbeeld Notarissen', null, 874],
  ['kantel', 'Demo Webwinkel', 'https://example.com/', 801],
  ['torenwachter', 'Testbureau West', null, 745],
  ['sleutelbos', 'Voorbeeld Zorggroep', null, 688],
  ['grendel', 'Demo Installaties', null, 601],
  ['valbrug', 'Proefbedrijf Oost', null, 512]
];

function localApi() {
  const K = { accounts: 'ng_breach_accounts', sessie: 'ng_breach_sessie', rondes: 'ng_breach_rondes', gesprekken: 'ng_breach_gesprekken' };
  const accounts = () => store.get(K.accounts, {});
  const rounds = () => store.get(K.rondes, []);

  // Ook in het prototype bewaren we geen leesbaar wachtwoord: alleen een afgeleide sleutel.
  async function derive(password, saltHex) {
    if (!(window.crypto && crypto.subtle)) throw new ApiError('Accounts werken alleen via https of localhost.', 'crypto');
    const enc = new TextEncoder();
    const salt = saltHex
      ? new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)))
      : crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
    const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return { salt: hex(salt), hash: hex(bits) };
  }

  const view = (email, a) => ({
    id: a.id, email, weergavenaam: a.profiel.weergavenaam, bedrijf: a.profiel.bedrijf,
    bedrijfLink: a.profiel.bedrijf_link, linkStatus: 'goed', mailScenario: !!a.profiel.mail_scenario
  });

  function user() {
    const email = store.get(K.sessie, null);
    const a = email && accounts()[email];
    return a ? view(email, a) : null;
  }

  function board(limit, pending) {
    const me = user();
    const rows = VOORBEELD.map(([naam, bedrijf, link, totaal]) => ({ naam, bedrijf, link, totaal, voorbeeld: true }));
    const all = accounts();
    const byMail = {};
    rounds().forEach((r) => { (byMail[r.email] = byMail[r.email] || []).push(r); });
    Object.keys(all).forEach((email) => {
      const totaal = totalOf(byMail[email] || []);
      if (totaal <= 0) return;
      const p = all[email].profiel;
      rows.push({ naam: p.weergavenaam, bedrijf: p.bedrijf, link: p.bedrijf_link, totaal, ik: !!me && me.email === email });
    });
    rows.sort((a, b) => b.totaal - a.totaal);
    rows.forEach((r, i) => { r.pos = i + 1; });
    const mine = rows.find((r) => r.ik) || null;
    const out = { rows: rows.slice(0, limit), ik: mine ? { pos: mine.pos, totaal: mine.totaal } : null, aantal: rows.length };
    if (pending != null) out.zouZijn = rows.filter((r) => r.totaal > pending).length + 1;
    return out;
  }

  return {
    mode: 'lokaal',
    user,
    async signUp(data) {
      const email = checkLogin(data.email, data.wachtwoord);
      const profiel = checkProfile(data);
      const all = accounts();
      if (all[email]) throw new ApiError('Er is al een account met dit e-mailadres. Log in.', 'bestaat');
      const secret = await derive(data.wachtwoord);
      all[email] = { id: 'l' + Date.now().toString(36), ...secret, profiel, aangemaakt: Date.now() };
      store.set(K.accounts, all);
      store.set(K.sessie, email);
      return { user: user(), bevestigen: false };
    },
    async signIn(emailRaw, wachtwoord) {
      const email = checkLogin(emailRaw, wachtwoord);
      const a = accounts()[email];
      const wrong = new ApiError('Het e-mailadres of het wachtwoord klopt niet.', 'inlog');
      if (!a) throw wrong;
      const secret = await derive(wachtwoord, a.salt);
      if (secret.hash !== a.hash) throw wrong;
      store.set(K.sessie, email);
      return { user: user() };
    },
    async signOut() { store.del(K.sessie); },
    async saveScore(round) {
      const me = user();
      if (!me) throw new ApiError('Log eerst in om je score te bewaren.', 'sessie');
      const list = rounds();
      list.push({ email: me.email, scenario: round.scenario, versie: round.scenario_versie, score: round.score, ts: Date.now() });
      store.set(K.rondes, list.slice(-200));
      return { ok: true };
    },
    async leaderboard(limit = 10, pending) { return board(limit, pending); },
    // Wil de speler een mail als er een nieuw scenario klaarstaat?
    async setMailInvite(on) {
      const email = store.get(K.sessie, null);
      const all = accounts();
      if (!email || !all[email]) throw new ApiError('Log eerst in.', 'sessie');
      all[email].profiel.mail_scenario = !!on;
      store.set(K.accounts, all);
      return { user: user() };
    },
    async requestCall(data) {
      const list = store.get(K.gesprekken, []);
      list.push({ ...data, ts: Date.now() });
      store.set(K.gesprekken, list.slice(-20));
      return { ok: true };
    }
  };
}

/* ================= supabase: de echte back-end =================
   Praat rechtstreeks met de REST-adressen van Supabase, zonder extra bibliotheek.
   Hoort bij backend/schema.sql. Nog niet tegen een echt project getest. */

function supabaseApi(cfg) {
  const base = String(cfg.supabaseUrl || '').replace(/\/+$/, '');
  const key = cfg.supabaseAnonKey;
  const K = 'ng_breach_sb';
  let sess = store.get(K, null);   // { access_token, refresh_token, expires_at, user: {...} }

  async function call(path, opts = {}) {
    const headers = { apikey: key, 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (opts.auth !== false && sess) headers.Authorization = 'Bearer ' + sess.access_token;
    else headers.Authorization = 'Bearer ' + key;
    let res;
    try { res = await fetch(base + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined }); }
    catch (e) { throw new ApiError('Geen verbinding. Probeer het zo nog eens.', 'netwerk'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const raw = (data && (data.msg || data.message || data.error_description || data.error)) || '';
      if (/already registered|already exists/i.test(raw)) throw new ApiError('Er is al een account met dit e-mailadres. Log in.', 'bestaat');
      if (/invalid login|invalid credentials/i.test(raw)) throw new ApiError('Het e-mailadres of het wachtwoord klopt niet.', 'inlog');
      if (/not confirmed/i.test(raw)) throw new ApiError('Bevestig eerst je e-mailadres via de mail die je hebt gekregen.', 'bevestigen');
      if (res.status === 429) throw new ApiError('Te veel pogingen. Wacht even en probeer het opnieuw.', 'tempo');
      throw new ApiError('Dat lukte niet. Probeer het zo nog eens.', 'server');
    }
    return data;
  }

  function keep(tokens, profiel) {
    sess = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: tokens.expires_at || Math.floor(Date.now() / 1000) + (tokens.expires_in || 3600),
      user: {
        id: tokens.user.id, email: tokens.user.email,
        weergavenaam: profiel.weergavenaam, bedrijf: profiel.bedrijf,
        bedrijfLink: profiel.bedrijf_link || null, linkStatus: profiel.link_status || 'wacht',
        mailScenario: !!profiel.mail_scenario
      }
    };
    store.set(K, sess);
  }

  async function fresh() {
    if (!sess || sess.expires_at * 1000 > Date.now() + 60000) return;
    try {
      const t = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', auth: false, body: { refresh_token: sess.refresh_token } });
      keep(t, { weergavenaam: sess.user.weergavenaam, bedrijf: sess.user.bedrijf, bedrijf_link: sess.user.bedrijfLink, link_status: sess.user.linkStatus });
    } catch (e) { sess = null; store.del(K); }
  }

  async function loadProfile(tokens) {
    const rows = await call('/rest/v1/profielen?select=weergavenaam,bedrijf,bedrijf_link,link_status,mail_scenario&id=eq.' + tokens.user.id, {
      headers: { Authorization: 'Bearer ' + tokens.access_token }, auth: false
    });
    return (rows && rows[0]) || { weergavenaam: tokens.user.email.split('@')[0], bedrijf: '' };
  }

  return {
    mode: 'supabase',
    user() { return sess ? sess.user : null; },
    async signUp(data) {
      const email = checkLogin(data.email, data.wachtwoord);
      const profiel = checkProfile(data);
      // De database maakt het profiel aan uit deze gegevens (zie de trigger in schema.sql).
      const t = await call('/auth/v1/signup', { method: 'POST', auth: false, body: { email, password: data.wachtwoord, data: profiel } });
      if (!t || !t.access_token) return { user: null, bevestigen: true };   // eerst de bevestigingsmail
      keep(t, { ...profiel, link_status: 'wacht' });
      return { user: sess.user, bevestigen: false };
    },
    async signIn(emailRaw, wachtwoord) {
      const email = checkLogin(emailRaw, wachtwoord);
      const t = await call('/auth/v1/token?grant_type=password', { method: 'POST', auth: false, body: { email, password: wachtwoord } });
      keep(t, await loadProfile(t));
      return { user: sess.user };
    },
    async signOut() {
      try { if (sess) await call('/auth/v1/logout', { method: 'POST' }); } catch (e) { /* lokaal uitloggen is genoeg */ }
      sess = null;
      store.del(K);
    },
    async saveScore(round) {
      await fresh();
      if (!sess) throw new ApiError('Log eerst in om je score te bewaren.', 'sessie');
      await call('/rest/v1/scores', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: {
          scenario: round.scenario, scenario_versie: round.scenario_versie, score: round.score,
          aanval_sec: round.ronde.aanval_sec, tegengehouden: round.ronde.tegengehouden, aanvallen: round.ronde.aanvallen,
          fouten: round.ronde.fouten, gered_fractie: round.ronde.gered_fractie, logboek: round.ronde.logboek
        }
      });
      return { ok: true };
    },
    async leaderboard(limit = 10, pending) {
      await fresh();
      const rows = (await call('/rest/v1/rpc/ranglijst', { method: 'POST', auth: false, body: { max_rijen: limit } })) || [];
      const out = {
        rows: rows.map((r) => ({ pos: r.plek, naam: r.weergavenaam, bedrijf: r.bedrijf, link: r.bedrijf_link, totaal: r.totaal, ik: !!sess && r.profiel_id === sess.user.id })),
        ik: null,
        aantal: rows.length ? Number(rows[0].aantal) : 0
      };
      if (sess) {
        const mine = await call('/rest/v1/rpc/mijn_plek', { method: 'POST', body: {} });
        const m = Array.isArray(mine) ? mine[0] : mine;
        if (m && m.totaal > 0) out.ik = { pos: m.plek, totaal: m.totaal };
      }
      if (pending != null) {
        const p = await call('/rest/v1/rpc/plek_voor', { method: 'POST', auth: false, body: { punten: pending } });
        out.zouZijn = Number(Array.isArray(p) ? p[0] : p);
      }
      return out;
    },
    async setMailInvite(on) {
      await fresh();
      if (!sess) throw new ApiError('Log eerst in.', 'sessie');
      await call('/rest/v1/profielen?id=eq.' + sess.user.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { mail_scenario: !!on } });
      sess.user.mailScenario = !!on;
      store.set(K, sess);
      return { user: sess.user };
    },
    async requestCall(data) {
      await fresh();
      await call('/rest/v1/gesprek_aanvragen', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: data });
      return { ok: true };
    }
  };
}

export function createApi(cfg) {
  if (cfg.backend === 'supabase') {
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error('config.js: voor de back-end "supabase" zijn supabaseUrl en supabaseAnonKey nodig');
    return supabaseApi(cfg);
  }
  return localApi();
}
