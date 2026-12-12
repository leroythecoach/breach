/* Breach · accounts, ranglijst en gesprek inplannen
   Alles wat met de speler als persoon te maken heeft: de keuze op het startscherm,
   inloggen en account maken, de ranglijst en het aanvragen van een gesprek.
   De gegevens zelf lopen via api.js. */
import { CONFIG } from './config.js';

let api = null;
let hooks = { pending: () => null, onChange: () => {} };
const state = { saved: false, mode: 'signup', busy: false };

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl = (n) => Number(n).toLocaleString('nl-NL');
const local = () => api.mode === 'lokaal';

export function init(theApi, theHooks) {
  api = theApi;
  hooks = { ...hooks, ...theHooks };
}
// Een nieuwe ronde: de score van die ronde is nog niet bewaard.
export function resetRound() { state.saved = false; }

/* ---------- het rooster: wanneer staat het volgende scenario klaar? ---------- */

const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
export function releaseDays() {
  const d = CONFIG.releaseDagen.slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((n) => DAGEN[n]);
  return d.length > 1 ? d.slice(0, -1).join(', ') + ' en ' + d[d.length - 1] : d[0];
}
export function nextRelease(from) {
  const d = new Date(from || Date.now());
  for (let i = 1; i <= 7; i++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    if (CONFIG.releaseDagen.includes(t.getDay())) {
      return t.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
    }
  }
  return '';
}
// Het startscherm noemt de datum van het volgende scenario alleen als het ook echt klaarstaat in
// scenarios/index.json. Het eindscherm telt af: naar die datum, of anders naar de eerstvolgende
// dag van het vaste ritme.
let upcoming = '';
let upcomingIso = '';
export function setUpcoming(isoDate) {
  upcomingIso = isoDate || '';
  upcoming = isoDate
    ? new Date(isoDate + 'T00:00:00').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' })
    : '';
}
const rhythm = () => 'Elke ' + releaseDays() + ' staat er een nieuw scenario klaar.' + (upcoming ? ' Het volgende: ' + upcoming + '.' : '');

// gepland = het staat echt klaar in scenarios/index.json. Anders is het de eerstvolgende dag van
// het vaste ritme: dat is een verwachting, geen toezegging.
export function nextMoment(now = new Date()) {
  if (upcomingIso) {
    const d = new Date(upcomingIso + 'T00:00:00');
    if (d > now) return { when: d, gepland: true };
  }
  for (let i = 1; i <= 7; i++) {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (CONFIG.releaseDagen.includes(t.getDay())) return { when: t, gepland: false };
  }
  return null;
}
// "2 dagen en 5 uur", "5 uur en 12 minuten", "12 minuten"
export function countdownText(ms) {
  const min = Math.max(1, Math.ceil(ms / 60000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const n = (v, one, many) => v + ' ' + (v === 1 ? one : many);
  if (d > 0) return n(d, 'dag', 'dagen') + (h ? ' en ' + n(h, 'uur', 'uur') : '');
  if (h > 0) return n(h, 'uur', 'uur') + (m ? ' en ' + n(m, 'minuut', 'minuten') : '');
  return n(m, 'minuut', 'minuten');
}
// Het blok op het eindscherm: wanneer het volgende scenario er is, en de uitnodiging per mail.
function nextHTML(b) {
  const next = nextMoment();
  if (!next) return '';
  const when = next.when;
  // De echte versie telt alleen af naar een scenario dat ook echt is ingepland. Het prototype laat
  // de aftelling altijd zien, als voorbeeld, en zegt dat erbij.
  const count = next.gepland || local();
  const me = api.user();
  const day = when.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
  let mail;
  if (!me) {
    mail = '<p>Maak een account en vink de uitnodiging aan. Dan krijg je een mail zodra het klaarstaat en kun je meteen verder klimmen.</p>';
  } else if (me.mailScenario) {
    mail = '<p>Je krijgt een uitnodiging op <b>' + esc(me.email) + '</b> zodra het klaarstaat.' +
      ' <button class="linkbtn" type="button" data-acc="mail-off">Liever geen mail</button></p>';
  } else {
    mail = '<p>Wil je een mail zodra het klaarstaat?</p>' +
      '<div class="start-row"><button class="btn green" type="button" data-acc="mail-on">Ja, mail me de uitnodiging</button></div>';
  }
  const top = b && b.ik && b.ik.pos <= 10;
  const seen = me
    ? (top
      ? 'Je staat in de top 10. Zolang je daar blijft, ziet elke ondernemer die speelt <b>' + esc(me.bedrijf) + '</b> op de ranglijst.'
      : 'Kom in de top 10 en elke ondernemer die speelt, ziet <b>' + esc(me.bedrijf) + '</b> op de ranglijst.')
    : 'Wie in de top 10 staat, is met zijn bedrijfsnaam zichtbaar voor elke ondernemer die speelt.';
  return '<div class="next">' +
    '<p class="eyebrow">Volgende scenario</p>' +
    (count
      ? '<p class="next-count" id="next-line">Over <b id="next-count" data-at="' + when.getTime() + '">' + countdownText(when - Date.now()) + '</b> staat er een nieuw scenario klaar.</p>' +
        '<p class="note">' + day.charAt(0).toUpperCase() + day.slice(1) + '. Elke ' + releaseDays() + ' komt er een bij.</p>'
      : '<p class="next-count">Elke ' + releaseDays() + ' staat er een nieuw scenario klaar.</p>') +
    mail +
    '<p>' + seen + '</p>' +
    (local()
      ? '<p class="note">Prototype: ' + (next.gepland ? 'er' : 'deze aftelling is een voorbeeld, er staat nog geen volgend scenario ingepland. Er') +
        ' wordt nog geen mail verstuurd. Je score staat alleen op dit apparaat, dus andere spelers zien je nog niet.</p>'
      : '') +
  '</div>';
}
// de aftelling loopt mee zolang het eindscherm open staat
setInterval(() => {
  const el = document.getElementById('next-count');
  if (!el) return;
  const ms = Number(el.dataset.at) - Date.now();
  if (ms > 0) { el.textContent = countdownText(ms); return; }
  const line = document.getElementById('next-line');
  if (line) line.textContent = 'Het nieuwe scenario staat klaar. Ververs de pagina om het te spelen.';
}, 20000);

/* ---------- startscherm ---------- */

export function startBlock(ready) {
  const me = api.user();
  const go = (label) =>
    '<button class="btn red big" type="button" id="go"' + (ready ? '' : ' disabled') + '>' + (ready ? label : 'Kantoor laden…') + '</button>';
  if (me) {
    return '<p class="who">Ingelogd als <b>' + esc(me.weergavenaam) + '</b> · ' + esc(me.bedrijf) +
      ' <button type="button" class="linkbtn" data-acc="logout">Uitloggen</button></p>' +
      '<div class="start-row">' + go('Speel') + '<span class="note" id="acc-standing">Je score wordt bewaard op je account.</span></div>' +
      '<p class="note release">' + rhythm() + '</p>';
  }
  return '<div class="start-row choices">' + go('Speel zonder account') +
      '<button class="btn" type="button" data-acc="login">Inloggen</button>' +
      '<button class="btn" type="button" data-acc="signup">Account maken</button></div>' +
    '<p class="note release">Met een account wordt je score bewaard en kom je op de ranglijst. ' + rhythm() + '</p>';
}

export async function mountStart() {
  const el = $('#acc-standing');
  if (!el || !api.user()) return;
  try {
    const b = await api.leaderboard(10);
    if ($('#acc-standing') && b.ik) $('#acc-standing').textContent = 'Je staat op plek ' + b.ik.pos + ' met ' + nl(b.ik.totaal) + ' punten.';
  } catch (e) { /* de ranglijst is hier een extraatje */ }
}

/* ---------- inloggen en account maken ---------- */

const field = (id, label, attrs, hint) =>
  '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" ' + attrs + '>' +
  (hint ? '<small>' + hint + '</small>' : '') + '</div>';

function authHTML() {
  const signup = state.mode === 'signup';
  const privacy = CONFIG.privacyUrl
    ? '<a href="' + esc(CONFIG.privacyUrl) + '" target="_blank" rel="noopener">privacyverklaring</a>'
    : 'privacyverklaring';
  return '<div class="auth" role="dialog" aria-modal="true" aria-labelledby="auth-title"><div class="auth-win">' +
    '<div class="auth-tabs" role="tablist">' +
      '<button type="button" role="tab" data-acc="tab-signup" aria-selected="' + signup + '">Account maken</button>' +
      '<button type="button" role="tab" data-acc="tab-login" aria-selected="' + !signup + '">Inloggen</button>' +
      '<button type="button" class="auth-x" data-acc="close">Sluit</button>' +
    '</div>' +
    '<h2 id="auth-title">' + (signup ? 'Maak een account' : 'Log in') + '</h2>' +
    '<p class="note">' + (signup
      ? 'Je score wordt bewaard en je komt met je naam en je bedrijf op de ranglijst.'
      : 'Welkom terug. Je score wordt weer op je account bewaard.') + '</p>' +
    '<form class="form" id="auth-form" novalidate>' +
      (signup ? field('a-naam', 'Naam op de ranglijst', 'name="weergavenaam" maxlength="24" required autocomplete="nickname" placeholder="Bijvoorbeeld: brugwachter"') : '') +
      field('a-email', 'Werkmail', 'name="email" type="email" required autocomplete="email" placeholder="naam@bedrijf.nl"') +
      field('a-ww', 'Wachtwoord', 'name="wachtwoord" type="password" required minlength="8" autocomplete="' + (signup ? 'new-password' : 'current-password') + '"', signup ? 'Minstens 8 tekens.' : '') +
      (signup
        ? field('a-bedrijf', 'Bedrijfsnaam', 'name="bedrijf" maxlength="60" required autocomplete="organization"', 'Staat naast je naam op de ranglijst.') +
          field('a-link', 'Link naar de pagina van je bedrijf', 'name="bedrijfLink" type="text" inputmode="url" autocomplete="url" placeholder="https://www.jouwbedrijf.nl"', 'Niet verplicht. Maakt je bedrijfsnaam op de ranglijst aanklikbaar.') +
          '<div class="field"><label for="a-rol">Jouw rol</label><select id="a-rol" name="rol" required>' +
            '<option value="">Kies…</option><option>Eigenaar of directeur</option><option>IT of security</option><option>Management</option><option>Medewerker</option><option>Anders</option></select></div>' +
          '<div class="field"><label for="a-grootte">Aantal medewerkers</label><select id="a-grootte" name="bedrijfsgrootte" required>' +
            '<option value="">Kies…</option><option>1 tot 10</option><option>11 tot 50</option><option>51 tot 250</option><option>Meer dan 250</option></select></div>' +
          '<label class="check wide"><input type="checkbox" name="gratisCheck"><span>Ik wil ook de gratis check: een overzicht van wat er van mijn bedrijf op internet zichtbaar is.</span></label>' +
          '<label class="check wide"><input type="checkbox" name="mailScenario"><span>Mail me een uitnodiging als er een nieuw scenario klaarstaat. Afmelden kan in elke mail.</span></label>' +
          '<label class="check wide"><input type="checkbox" name="akkoord" required><span>Ik ga akkoord met de ' + privacy + '. Mijn naam en bedrijfsnaam komen op de ranglijst.</span></label>'
        : '') +
      '<p class="auth-err wide" id="auth-err" role="alert" hidden></p>' +
      '<div class="form-foot"><p class="note">' + (local() ? 'Prototype: dit account bestaat alleen op dit apparaat.' : '') + '</p>' +
      '<button class="btn green" type="submit">' + (signup ? 'Maak account' : 'Log in') + '</button></div>' +
    '</form></div></div>';
}

function openAuth(mode) {
  state.mode = mode;
  const root = $('#overlay');
  root.innerHTML = authHTML();
  root.hidden = false;
  const first = $('#auth-form input');
  if (first) first.focus({ preventScroll: true });
}
function closeAuth() {
  const root = $('#overlay');
  root.innerHTML = '';
  root.hidden = true;
}
function showError(msg) {
  const el = $('#auth-err');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
}

async function saveIfNeeded() {
  const round = hooks.pending();
  if (!round || state.saved || !api.user()) return;
  await api.saveScore(round);
  state.saved = true;
}

async function submitAuth(form) {
  if (state.busy) return;
  const f = new FormData(form);
  const signup = state.mode === 'signup';
  if (signup && !f.get('akkoord')) { showError('Vink aan dat je akkoord gaat met de privacyverklaring.'); return; }
  if (signup && (!f.get('rol') || !f.get('bedrijfsgrootte'))) { showError('Kies je rol en het aantal medewerkers.'); return; }
  state.busy = true;
  const button = $('button[type="submit"]', form);
  button.disabled = true;
  try {
    if (signup) {
      const res = await api.signUp({
        email: f.get('email'), wachtwoord: f.get('wachtwoord'), weergavenaam: f.get('weergavenaam'), bedrijf: f.get('bedrijf'),
        bedrijfLink: f.get('bedrijfLink'), rol: f.get('rol'), bedrijfsgrootte: f.get('bedrijfsgrootte'), gratisCheck: !!f.get('gratisCheck'), mailScenario: !!f.get('mailScenario')
      });
      if (res.bevestigen) {
        $('.auth-win').innerHTML = '<h2>Bevestig je e-mailadres</h2><p>We hebben je een mail gestuurd. Klik op de link in die mail en log daarna hier in. Je score van deze ronde blijft staan zolang je dit venster open laat.</p>' +
          '<div class="form-foot"><span></span><button class="btn green" type="button" data-acc="tab-login">Naar inloggen</button></div>';
        return;
      }
    } else {
      await api.signIn(f.get('email'), f.get('wachtwoord'));
    }
    closeAuth();
    try { await saveIfNeeded(); } catch (e) { /* het eindscherm meldt het als bewaren niet lukte */ }
    hooks.onChange();
  } catch (err) {
    showError(err && err.message ? err.message : 'Dat lukte niet. Probeer het zo nog eens.');
  } finally {
    state.busy = false;
    if (button.isConnected) button.disabled = false;
  }
}

/* ---------- de ranglijst ---------- */

const MEDAL = ['goud', 'zilver', 'brons'];
function company(r) {
  if (!r.bedrijf) return '';
  // Alleen een goedgekeurde link komt hier binnen. De toevoegingen houden het veilig en eerlijk:
  // geen verwijzer mee, en zoekmachines zien het niet als aanbeveling van Night Gate.
  return r.link
    ? '<a class="co" href="' + esc(r.link) + '" target="_blank" rel="nofollow noopener noreferrer ugc">' + esc(r.bedrijf) + '</a>'
    : '<span class="co">' + esc(r.bedrijf) + '</span>';
}

export function boardHTML(b) {
  if (!b.rows.length) return '<p class="note">Nog niemand op de ranglijst. Wees de eerste.</p>';
  const top = b.rows.slice(0, 3);
  const rest = b.rows.slice(3, 10);
  let html = '<ol class="podium">' + top.map((r, i) =>
    '<li class="' + MEDAL[i] + (r.ik ? ' me' : '') + '"><span class="medal">' + MEDAL[i] + '</span>' +
    '<b class="who-name">' + esc(r.naam) + (r.ik ? ' <small>jij</small>' : '') + '</b>' + company(r) +
    '<span class="pts">' + nl(r.totaal) + '</span></li>').join('') + '</ol>';
  if (rest.length) {
    html += '<ol class="top10" start="4">' + rest.map((r) =>
      '<li class="' + (r.ik ? 'me' : '') + '"><span class="pos">' + r.pos + '</span>' +
      '<span class="who-line"><b class="who-name">' + esc(r.naam) + (r.ik ? ' <small>jij</small>' : '') + '</b>' + company(r) + '</span>' +
      '<span class="pts">' + nl(r.totaal) + '</span></li>').join('') + '</ol>';
  }
  if (b.ik && b.ik.pos > 10) {
    html += '<p class="mine">Jij staat op plek <b>' + b.ik.pos + '</b> met <b>' + nl(b.ik.totaal) + '</b> punten. Nog ' + (b.ik.pos - 10) + ' plekken tot de top 10.</p>';
  }
  return html;
}

/* ---------- eindscherm: score bewaren, ranglijst, gesprek ---------- */

export function endBlocks() {
  const me = api.user();
  const pre = me ? { naam: '', email: me.email, bedrijf: me.bedrijf } : { naam: '', email: '', bedrijf: '' };
  return '<section class="card bridge" id="acc-status"><p class="note">Even kijken…</p></section>' +
    '<section class="card" id="acc-board"><div class="board-head"><h2>Ranglijst</h2>' +
      '<span class="note">' + (local() ? 'Voorbeeldspelers in dit prototype' : 'Totaal van je beste score per scenario') + '</span></div>' +
      '<div id="acc-board-body"><p class="note">Ranglijst laden…</p></div></section>' +
    '<section class="card" id="acc-call">' +
      '<p class="eyebrow">Van spel naar echt</p>' +
      '<h2>Dit was een spel. Je echte buitenkant? Daar kijken we serieus naar.</h2>' +
      '<p>Plan een gesprek. We laten zien wat er van jouw bedrijf op internet zichtbaar is. We kijken alleen naar de buitenkant en komen niet in je systemen of gegevens.</p>' +
      (CONFIG.planLink ? '<p><a class="btn green" href="' + esc(CONFIG.planLink) + '" target="_blank" rel="noopener">Kies zelf een moment</a></p><p class="note">Of laat je gegevens achter, dan nemen wij contact op:</p>' : '') +
      '<form class="form" id="call-form">' +
        field('c-naam', 'Je naam', 'name="naam" required autocomplete="name" value="' + esc(pre.naam) + '"') +
        field('c-email', 'Werkmail', 'name="email" type="email" required autocomplete="email" placeholder="naam@bedrijf.nl" value="' + esc(pre.email) + '"') +
        field('c-bedrijf', 'Bedrijf', 'name="bedrijf" required autocomplete="organization" value="' + esc(pre.bedrijf) + '"') +
        field('c-tel', 'Telefoon', 'name="telefoon" type="tel" autocomplete="tel" placeholder="Niet verplicht"') +
        '<div class="field"><label for="c-wanneer">Wanneer</label><select id="c-wanneer" name="voorkeur" required>' +
          '<option>Zo snel mogelijk</option><option>Deze week</option><option>Volgende week</option><option>Later deze maand</option></select></div>' +
        '<div class="field"><label for="c-dagdeel">Dagdeel</label><select id="c-dagdeel" name="dagdeel" required>' +
          '<option>Maakt niet uit</option><option>Ochtend</option><option>Middag</option></select></div>' +
        '<div class="field wide"><label for="c-bericht">Toelichting</label><textarea id="c-bericht" name="toelichting" rows="2" maxlength="600" placeholder="Niet verplicht"></textarea></div>' +
        '<div class="form-foot"><p class="note">' + (local() ? 'Prototype: dit formulier verstuurt niets.' : 'We gebruiken je gegevens alleen om deze afspraak te maken.') + '</p>' +
        '<button class="btn green" type="submit">Vraag een gesprek aan</button></div>' +
      '</form></section>';
}

function statusHTML(b, score, error) {
  const me = api.user();
  if (!me) {
    return '<p class="eyebrow">Bewaar je score</p>' +
      '<h2>Maak een account en zet je ' + nl(score) + ' punten op de ranglijst.</h2>' +
      '<p>' + (b && b.zouZijn ? 'Met deze score zou je nu op plek <b>' + b.zouZijn + '</b> staan. ' : '') + 'Met elk scenario kun je hoger komen.</p>' +
      '<div class="start-row"><button class="btn green big" type="button" data-acc="signup">Account maken</button>' +
      '<button class="btn" type="button" data-acc="login">Ik heb al een account</button></div>' +
      nextHTML(b);
  }
  if (error) {
    return '<p class="eyebrow">Niet bewaard</p><h2>Je score kon niet worden bewaard.</h2><p>' + esc(error) + '</p>' +
      '<div class="start-row"><button class="btn green" type="button" data-acc="retry">Probeer opnieuw</button></div>';
  }
  const where = b && b.ik ? 'Je staat op plek <b>' + b.ik.pos + '</b> met <b>' + nl(b.ik.totaal) + '</b> punten.' : 'Je score is bewaard.';
  const wait = !local() && me.bedrijfLink && me.linkStatus !== 'goed'
    ? ' De link naar je bedrijf wordt aanklikbaar zodra we hem hebben nagekeken.' : '';
  return '<p class="eyebrow">Opgeslagen · ' + esc(me.weergavenaam) + '</p>' +
    '<h2>' + where + '</h2>' +
    '<p>Met elk scenario kun je hoger komen.' + wait + '</p>' +
    nextHTML(b);
}

export async function mountEnd() {
  const round = hooks.pending();
  const score = round ? round.score : 0;
  let error = '';
  try { await saveIfNeeded(); } catch (e) { error = e && e.message ? e.message : 'Probeer het zo nog eens.'; }
  let b = null;
  try { b = await api.leaderboard(10, api.user() ? undefined : score); } catch (e) { b = null; }
  const status = $('#acc-status');
  const body = $('#acc-board-body');
  if (status) status.innerHTML = statusHTML(b, score, error);
  // Net ingelogd op het eindscherm? Vul dan in het gespreksformulier in wat we al weten.
  const me = api.user();
  if (me) {
    const mail = $('#c-email');
    const co = $('#c-bedrijf');
    if (mail && !mail.value) mail.value = me.email;
    if (co && !co.value) co.value = me.bedrijf;
  }
  if (body) body.innerHTML = b ? boardHTML(b) : '<p class="note">De ranglijst is nu niet te laden.</p>';
}

async function submitCall(form) {
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const f = new FormData(form);
  const round = hooks.pending();
  const button = $('button[type="submit"]', form);
  button.disabled = true;
  try {
    await api.requestCall({
      naam: String(f.get('naam')).trim(), email: String(f.get('email')).trim(), bedrijf: String(f.get('bedrijf')).trim(),
      telefoon: String(f.get('telefoon') || '').trim() || null, voorkeur: f.get('voorkeur'), dagdeel: f.get('dagdeel'),
      toelichting: String(f.get('toelichting') || '').trim() || null,
      scenario: round ? round.scenario : null, score: round ? round.score : null
    });
    const done = document.createElement('p');
    done.className = 'done';
    done.setAttribute('role', 'status');
    done.textContent = local()
      ? 'Aanvraag genoteerd. Prototype: er is niets verstuurd; in de echte versie nemen we contact met je op.'
      : 'Aanvraag ontvangen. We nemen contact met je op om een moment af te spreken.';
    form.replaceWith(done);
  } catch (err) {
    button.disabled = false;
    let el = $('.auth-err', form);
    if (!el) { el = document.createElement('p'); el.className = 'auth-err wide'; el.setAttribute('role', 'alert'); form.insertBefore(el, form.lastElementChild); }
    el.textContent = err && err.message ? err.message : 'Dat lukte niet. Probeer het zo nog eens.';
  }
}

/* ---------- bediening ---------- */

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-acc]');
  if (!t) return;
  const a = t.dataset.acc;
  if (a === 'signup' || a === 'tab-signup') openAuth('signup');
  else if (a === 'login' || a === 'tab-login') openAuth('login');
  else if (a === 'close') closeAuth();
  else if (a === 'logout') api.signOut().then(() => hooks.onChange());
  else if (a === 'retry') mountEnd();
  else if (a === 'mail-on' || a === 'mail-off') {
    t.disabled = true;
    api.setMailInvite(a === 'mail-on').then(() => mountEnd(), () => { t.disabled = false; });
  }
});
document.addEventListener('submit', (e) => {
  if (e.target.id === 'auth-form') { e.preventDefault(); submitAuth(e.target); }
  else if (e.target.id === 'call-form') { e.preventDefault(); submitCall(e.target); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#overlay').hidden) closeAuth();
});
