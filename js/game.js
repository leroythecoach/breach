/* Breach · Night Gate
   Het verloop van het spel: schermen, invoer en wat er wanneer gebeurt.
   De 3D-wereld staat in scene3d.js, de spelregels in rules.js, het geluid in audio.js.
   Een scenario is data (scenarios/*.json). Zie LEES-MIJ.md. */
import { createWorld, DECORS } from './scene3d.js';
import { R, createDefense, stepDefense, mostUrgent, countOf, intruderAt, computeScore, referenceRun } from './rules.js';
import * as snd from './audio.js';
import { CONFIG } from './config.js';
import { createApi } from './api.js';
import * as acc from './account.js';

const PARAMS = new URLSearchParams(location.search);
const app = document.getElementById('app');
const worldEl = document.getElementById('world');
const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
// Aanraken of muis en toetsenbord? Begint als gok op het apparaat en volgt daarna wat de speler
// echt gebruikt, zodat ook een laptop met aanraakscherm of een tablet met toetsenbord klopt.
let touchMode = coarse;
function setTouch(on) {
  if (touchMode === on) return;
  touchMode = on;
  document.body.classList.toggle('touch', on);
  const prompt = document.getElementById('prompt');
  if (prompt) prompt.dataset.key = '';
}
document.body.classList.toggle('touch', touchMode);
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') setTouch(true);
  else if (e.pointerType === 'mouse') setTouch(false);
}, true);
const SPEELBAAR_DAGEN = 7;   // zo lang blijft een scenario na zijn datum te spelen
const RED = 0xff4d4d;
const GREEN = 0x2fd072;

// De rangen zijn afgesteld op een speler die ongeveer een minuut over de aanval doet.
const RANKS = [
  [1150, 'Poortwachter'],
  [950, 'Schildwacht'],
  [600, 'Wachter'],
  [0, 'Voorbijganger']
];

/* ---------- hulpjes ---------- */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
const nl = (n) => Number(n).toLocaleString('nl-NL');
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const shuffle = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* privémodus: dan zonder */ }
  }
};

/* ---------- scenario's laden en controleren ---------- */

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(url + ': niet gevonden (' + res.status + ')');
  try { return await res.json(); }
  catch (e) { throw new Error(url + ': geen geldige JSON (' + e.message + ')'); }
}

// Streng op de dingen die anders stilletjes fout gaan.
function validate(sc, file) {
  const fail = (msg) => { throw new Error(file + ': ' + msg); };
  const need = (obj, keys, where) => keys.forEach((k) => {
    if (obj == null || obj[k] == null || obj[k] === '') fail('veld "' + k + '" ontbreekt in ' + where);
  });
  need(sc, ['id', 'versie', 'decor', 'bedrijf', 'buit', 'opening', 'vooraf', 'deuren', 'verslag'], 'het scenario');
  const decor = DECORS[sc.decor];
  if (!decor) fail('onbekend decor "' + sc.decor + '" (beschikbaar: ' + Object.keys(DECORS).join(', ') + ')');
  need(sc.bedrijf, ['naam', 'branche', 'omvang', 'omschrijving'], '"bedrijf"');
  need(sc.buit, ['aantal', 'label', 'uitleg'], '"buit"');
  if (typeof sc.buit.aantal !== 'number' || sc.buit.aantal <= 0) fail('"buit.aantal" moet een getal groter dan 0 zijn');
  need(sc.opening, ['tijd', 'regel'], '"opening"');
  const order = Object.keys(decor.plekken);
  if (!Array.isArray(sc.deuren) || sc.deuren.length !== order.length) {
    fail('"deuren" moet precies ' + order.length + ' deuren hebben, in de volgorde van het decor: ' + order.join(', '));
  }
  sc.deuren.forEach((d, i) => {
    const where = 'deur ' + (i + 1);
    need(d, ['id', 'plek', 'naam', 'waar', 'scherm', 'gevonden', 'maatregelen'], where);
    if (d.plek !== order[i]) fail(where + ': "plek" moet "' + order[i] + '" zijn (de route door het decor ligt vast)');
    const s = d.scherm;
    need(s, ['knop', 'titel', 'actie', 'uitvoer'], where + ' (scherm)');
    // Eén handeling, of een lijst waaruit per poging geloot wordt.
    (Array.isArray(s.actie) ? s.actie : [s.actie]).forEach((act) => {
      need(act, ['type', 'uitleg'], where + ' (scherm, actie)');
      if (act.type === 'typ') {
        need(act, ['opdracht'], where + ' (scherm, actie)');
        if (!/^[a-z]{2,12}$/.test(act.opdracht)) fail(where + ': "opdracht" moet één gewoon woord zijn, in kleine letters');
      } else if (act.type === 'keuze') {
        if (!Array.isArray(act.opties) || act.opties.length < 2) fail(where + ' (scherm): minstens 2 opties nodig');
        if (act.opties.filter((o) => o.goed === true).length !== 1) fail(where + ' (scherm): precies één optie moet "goed": true hebben');
        act.opties.forEach((o) => { need(o, ['tekst'], where + ' (scherm, optie)'); if (!o.goed) need(o, ['antwoord'], where + ' (scherm, optie)'); });
      } else {
        fail(where + ' (scherm): onbekend type "' + act.type + '" (gebruik "typ" of "keuze")');
      }
    });
    if (!Array.isArray(s.uitvoer) || !s.uitvoer.length) fail(where + ' (scherm): "uitvoer" moet minstens één regel hebben');
    if (!Array.isArray(d.maatregelen) || d.maatregelen.length < 2 || d.maatregelen.length > 4) fail(where + ': 2 tot 4 maatregelen nodig');
    d.maatregelen.forEach((m) => need(m, ['tekst', 'uitleg'], where + ' (maatregel)'));
    if (d.maatregelen.filter((m) => m.juist === true).length !== 1) fail(where + ': precies één maatregel moet "juist": true hebben');
  });
  need(sc, ['verdediging'], 'het scenario');
  const v = sc.verdediging;
  if (!Array.isArray(v.gereedschap) || v.gereedschap.length < 3) fail('"verdediging.gereedschap" moet minstens 3 maatregelen bevatten');
  v.gereedschap.forEach((g) => need(g, ['id', 'tekst', 'helpt'], '"verdediging.gereedschap"'));
  if (!Array.isArray(v.aanvallen) || !v.aanvallen.length) fail('"verdediging.aanvallen" moet minstens één aanval bevatten');
  if (typeof v.per_ronde !== 'number' || v.per_ronde < 1 || v.per_ronde > v.aanvallen.length) fail('"verdediging.per_ronde" moet een aantal zijn, niet groter dan de voorraad aanvallen');
  if (!Array.isArray(v.tempo) || v.tempo.length < v.per_ronde) fail('"verdediging.tempo" moet voor elke aanval van een ronde een starttijd hebben');
  v.aanvallen.forEach((a, i) => {
    const where = 'aanval ' + (i + 1);
    need(a, ['plek', 'melding', 'bewijs', 'oplossing', 'uitleg'], where);
    if (!order.includes(a.plek)) fail(where + ': onbekende plek "' + a.plek + '" (beschikbaar: ' + order.join(', ') + ')');
    if (!Array.isArray(a.bewijs) || !a.bewijs.length) fail(where + ': "bewijs" moet minstens één regel hebben');
    if (!v.gereedschap.some((g) => g.id === a.oplossing)) fail(where + ': de oplossing "' + a.oplossing + '" staat niet in het gereedschap');
  });
  ['vooraf', 'verslag'].forEach((k) => {
    if (!Array.isArray(sc[k]) || !sc[k].length) fail('"' + k + '" moet minstens één zin bevatten');
    sc[k].forEach((z) => need(z, ['tekst'], '"' + k + '"'));
  });
  return sc;
}

/* ---------- toestand ---------- */

const S = {
  list: [],
  sc: null,
  phase: 'start',   // start | vooraf | aanval | verslag | verdediging | eind
  attackTime: 0,
  def: null,        // toestand van de verdediging (rules.js)
  tools: [],        // de gereedschapskist van deze poging, in een vaste volgorde
  hits: [],         // de aanvallen van deze poging, geloot uit de voorraad van het scenario
  acts: [],         // per deur de handeling van deze poging (ronde 1)
  log: [],
  result: null,
  entryId: null,
  voiceDone: false
};
let world = null;
let worldReady = false;
let running = true;
let tmpV = null;

const defInput = { choose: null, focus: null };

/* ---------- gedeelde stukken HTML ---------- */

const brandHTML = () =>
  '<div class="brand"><img src="assets/favicon.svg" alt=""><span>Night Gate</span><span class="game">Breach</span></div>';
const soundHTML = () =>
  '<button class="sound" type="button" id="sound" aria-pressed="' + snd.isMuted() + '">' + (snd.isMuted() ? 'Geluid uit' : 'Geluid aan') + '</button>';
// Alles wat tijdens het lopen over het beeld ligt.
const walkHTML = () =>
  '<div class="crosshair" aria-hidden="true"></div>' +
  [0, 1, 2, 3].map((k) => '<div class="way" data-w="' + k + '" hidden><i>▲</i><b></b></div>').join('') +
  '<p class="objective" id="objective" aria-live="polite"></p>' +
  '<div class="prompt" id="prompt" hidden></div>' +
  '<p class="lockhint" id="lockhint" hidden>Klik in beeld om rond te kijken</p>' +
  '<div class="stick" id="stick" hidden><i id="stick-knob"></i></div>' +
  '<div class="thumbs" id="thumbs" hidden aria-hidden="true"><span class="thumb-l"><i></i>lopen</span><span class="thumb-r">sleep om rond te kijken</span></div>' +
  '<div class="pc" id="pc" hidden></div>';

function show(html) {
  app.innerHTML = html;
  window.scrollTo(0, 0);
}
function setPhase(p) {
  document.body.classList.remove('pc-open');
  S.phase = p;
  document.body.dataset.phase = p;
}

/* ---------- invoer: lopen en rondkijken ---------- */

const keys = new Set();
const ctl = { used: 0, lookX: 0, lookY: 0, drag: false, lastX: 0, lastY: 0, stickId: null, stickOX: 0, stickOY: 0, stickX: 0, stickY: 0, lookId: null };
const walking = () => (S.phase === 'aanval' || S.phase === 'verdediging') && !PC.open;
const locked = () => world && document.pointerLockElement === world.renderer.domElement;

function requestLock() {
  if (touchMode || !world || locked()) return;
  const el = world.renderer.domElement;
  try {
    const p = el.requestPointerLock && el.requestPointerLock();
    if (p && p.catch) p.catch(() => { /* dan kijkt de speler rond door te slepen */ });
  } catch (e) { /* idem */ }
}
function releaseLock() {
  try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) { /* niets */ }
}

function bindWorldInput() {
  const el = world.renderer.domElement;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (e.pointerType === 'touch') {
      const r = el.getBoundingClientRect();
      if (e.clientX - r.left < r.width * 0.45 && ctl.stickId == null) {
        ctl.used |= 1; ctl.stickId = e.pointerId; ctl.stickOX = e.clientX; ctl.stickOY = e.clientY; ctl.stickX = 0; ctl.stickY = 0;
        const stick = $('#stick');
        if (stick) { stick.hidden = false; stick.style.left = (e.clientX - r.left) + 'px'; stick.style.top = (e.clientY - r.top) + 'px'; }
      } else if (ctl.lookId == null) {
        ctl.used |= 2; ctl.lookId = e.pointerId; ctl.lastX = e.clientX; ctl.lastY = e.clientY;
      }
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* niet elk apparaat */ }
      return;
    }
    ctl.drag = true; ctl.lastX = e.clientX; ctl.lastY = e.clientY;
    if (walking()) requestLock();
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      if (e.pointerId === ctl.stickId) {
        ctl.stickX = Math.max(-1, Math.min(1, (e.clientX - ctl.stickOX) / 46));
        ctl.stickY = Math.max(-1, Math.min(1, (e.clientY - ctl.stickOY) / 46));
        const knob = $('#stick-knob');
        if (knob) knob.style.transform = 'translate(' + (ctl.stickX * 30) + 'px,' + (ctl.stickY * 30) + 'px)';
      } else if (e.pointerId === ctl.lookId) {
        ctl.lookX += (e.clientX - ctl.lastX) * 0.006; ctl.lookY += (e.clientY - ctl.lastY) * 0.005;
        ctl.lastX = e.clientX; ctl.lastY = e.clientY;
      }
      return;
    }
    if (locked()) {
      ctl.lookX += (e.movementX || 0) * 0.0023; ctl.lookY += (e.movementY || 0) * 0.0021;
    } else if (ctl.drag) {
      ctl.lookX += (e.clientX - ctl.lastX) * 0.005; ctl.lookY += (e.clientY - ctl.lastY) * 0.004;
      ctl.lastX = e.clientX; ctl.lastY = e.clientY;
    }
  });
  const up = (e) => {
    if (e.pointerType === 'touch') {
      if (e.pointerId === ctl.stickId) {
        ctl.stickId = null; ctl.stickX = 0; ctl.stickY = 0;
        const stick = $('#stick');
        if (stick) stick.hidden = true;
      }
      if (e.pointerId === ctl.lookId) ctl.lookId = null;
      return;
    }
    ctl.drag = false;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

const typing = (e) => /^(input|select|textarea)$/i.test(e.target.tagName);
document.addEventListener('keydown', (e) => {
  if (typing(e)) return;                         // letters in een invoerveld zijn tekst, geen stappen
  if (S.phase !== 'aanval' && S.phase !== 'verdediging') return;
  if (e.code === 'KeyE' && !e.repeat) { e.preventDefault(); interact(); return; }
  if (e.code === 'Escape') { if (PC.open) closeScreen(); return; }
  if (/^(Key[WASD]|Arrow(Up|Down|Left|Right)|Space)$/.test(e.code)) { e.preventDefault(); setTouch(false); }
  keys.add(e.code);
});
document.addEventListener('keyup', (e) => { keys.delete(e.code); });
window.addEventListener('blur', () => { keys.clear(); ctl.drag = false; });
document.addEventListener('pointerlockchange', () => { if (!locked()) ctl.drag = false; });

const held = (...codes) => codes.some((c) => keys.has(c));
const move = { x: 0, z: 0 };
const look = { dx: 0, dy: 0 };
// Eén stap van de speler. canMove = mag lopen (niet als een scherm open is of als je bevroren bent).
function walkStep(dt, canMove) {
  look.dx = ctl.lookX; look.dy = ctl.lookY;
  ctl.lookX = 0; ctl.lookY = 0;
  move.x = 0; move.z = 0;
  if (canMove) {
    move.z = (held('KeyW', 'ArrowUp') ? 1 : 0) - (held('KeyS', 'ArrowDown') ? 1 : 0) - ctl.stickY;
    move.x = (held('KeyD') ? 1 : 0) - (held('KeyA') ? 1 : 0) + ctl.stickX;
    look.dx += ((held('ArrowRight') ? 1 : 0) - (held('ArrowLeft') ? 1 : 0)) * 2.4 * dt;
  }
  if (PC.open) { look.dx = 0; look.dy = 0; }
  return world.stepPlayer(dt, move, look);
}

/* ---------- wegwijzers: pijlen, afstand, de knop om iets te openen ---------- */

const G = { plek: null, color: RED, pathT: 0 };
// De plek waar de pijlen naartoe wijzen. null = geen doel.
function setGoal(plek, color) {
  if (G.plek && G.plek !== plek && S.phase === 'aanval') world.setTarget(G.plek, false);
  G.plek = plek;
  G.color = color || RED;
  G.pathT = 0;
  if (!plek) world.setArrowsPath(null);
  else if (S.phase === 'aanval') world.setTarget(plek, true, G.color);
}
const doorAt = (plek) => S.sc.deuren.find((d) => d.plek === plek);

// Wat kan de speler nu openen? In de aanval het nummer van de deur, in de verdediging het
// nummer van de aanval. -1 = niets.
function reachable() {
  const sc = S.sc;
  if (S.phase === 'aanval') {
    return A.step === 'walk' && world.distanceTo(sc.deuren[A.i].plek) <= R.REACH ? A.i : -1;
  }
  if (S.phase === 'verdediging' && !S.def.done) {
    let best = -1;
    let bestD = R.REACH;
    S.def.inc.forEach((inc, k) => {
      if (inc.state !== 'actief') return;
      const dist = world.distanceTo(S.hits[k].plek);
      if (dist <= bestD) { bestD = dist; best = k; }
    });
    return best;
  }
  return -1;
}

// De markeringen in beeld: in de aanval het ene doel, in de verdediging elke lopende aanval.
function wayPoints() {
  if (S.phase === 'aanval') return G.plek ? [{ plek: G.plek, main: true, green: false }] : [];
  if (S.phase !== 'verdediging') return [];
  const out = [];
  S.def.inc.forEach((inc, k) => {
    if (inc.state !== 'actief') return;
    const plek = S.hits[k].plek;
    out.push({ plek, main: plek === G.plek, green: plek === G.plek, left: Math.ceil((1 - inc.p) * R.ATTACK_SEC) });
  });
  return out;
}

function updateGuides(dt) {
  const prompt = $('#prompt');
  const hint = $('#lockhint');
  if (!prompt) return;
  const can = PC.open ? -1 : reachable();
  if (can >= 0) {
    const plek = S.phase === 'aanval' ? S.sc.deuren[can].plek : S.hits[can].plek;
    const knop = doorAt(plek).scherm.knop;
    const key = can + '|' + S.phase + '|' + touchMode;
    if (prompt.dataset.key !== key) {
      prompt.dataset.key = key;
      // Altijd een knop: tikken of klikken werkt op elk apparaat, E blijft de sneltoets.
      prompt.innerHTML = '<button type="button" class="btn ' + (S.phase === 'aanval' ? 'red' : 'green') + '" id="open">' +
        (touchMode ? '' : '<kbd>E</kbd>') + esc(knop) + '</button>';
    }
    prompt.hidden = false;
  } else {
    prompt.hidden = true;
  }
  if (hint) hint.hidden = touchMode || locked() || PC.open || !walking();
  // Op een aanraakscherm: laten zien waar de duimen horen, tot de speler beide gebruikt heeft.
  const thumbs = $('#thumbs');
  if (thumbs) {
    thumbs.hidden = !touchMode || PC.open || !walking() || ctl.used === 3;
    thumbs.dataset.used = String(ctl.used);
  }

  // de pijlen op de vloer: vanaf waar je staat, om de zoveel tijd opnieuw uitgerekend
  G.pathT -= dt;
  if (G.pathT <= 0) {
    G.pathT = 0.35;
    if (G.plek && !PC.open && world.distanceTo(G.plek) > R.REACH * 0.8) {
      world.setArrowsPath(world.pathTo(world.player.pos, G.plek), G.color);
    } else {
      world.setArrowsPath(null);
    }
  }

  const points = PC.open ? [] : wayPoints();
  document.querySelectorAll('.way').forEach((way, idx) => {
    const wp = points[idx];
    if (!wp) { way.hidden = true; return; }
    const st = world.stations[wp.plek];
    const rel = world.relativeTo(st.sta);
    if (rel.dist <= R.REACH) { way.hidden = true; return; }
    const p = world.toScreen(tmpV.copy(st.sta).setY(2.3));
    const inView = p.front && Math.abs(rel.angle) < 1.1 && p.x > 50 && p.x < p.w - 50 && p.y > 110 && p.y < p.h - 140;
    way.hidden = false;
    way.classList.toggle('side', !inView);
    way.classList.toggle('green', !!wp.green);
    way.classList.toggle('minor', !wp.main);
    const arrow = way.firstElementChild;
    if (inView) {
      way.style.left = Math.round(p.x) + 'px';
      way.style.top = Math.round(p.y) + 'px';
      arrow.textContent = '▼';
    } else {
      const right = rel.angle > 0;
      way.style.left = (right ? p.w - 54 : 54) + 'px';
      way.style.top = Math.round(p.h * (0.36 + 0.12 * idx)) + 'px';
      arrow.textContent = Math.abs(rel.angle) > 2.4 ? '↻' : right ? '▶' : '◀';
    }
    way.lastElementChild.textContent = Math.max(1, Math.round(rel.dist)) + ' m' + (wp.left != null ? ' · ' + wp.left + ' s' : '');
  });
}

function interact() {
  if (PC.open) return;
  const i = reachable();
  if (i >= 0) openScreen(i);
}

/* ---------- het scherm van een computer ---------- */

const PC = { typed: '', open: false, door: -1, mode: '', queue: [], wait: 0, count: null, then: null, solved: false, closeIn: 0, key: '' };

function pcLine(text, cls) {
  const out = $('#pc-out');
  if (!out) return null;
  const p = document.createElement('p');
  if (cls) p.className = cls;
  p.textContent = text;
  out.appendChild(p);
  out.scrollTop = out.scrollHeight;
  return p;
}
// Regels één voor één laten verschijnen. Een regel is tekst, of { tel, eenheid } voor een oplopende teller.
function pcPlay(items, then) {
  PC.queue = items.slice();
  PC.then = then || null;
  PC.wait = 0.15;
}

// In de aanval is i het nummer van de deur, in de verdediging het nummer van de aanval.
function openScreen(i) {
  const attack = S.phase === 'aanval';
  const hit = attack ? null : S.hits[i];
  const door = attack ? S.sc.deuren[i] : doorAt(hit.plek);
  Object.assign(PC, { open: true, door: S.sc.deuren.indexOf(door), inc: attack ? -1 : i, mode: attack ? 'aanval' : 'verdediging', queue: [], wait: 0, count: null, then: null, solved: false, closeIn: 0, key: '' });
  keys.clear();
  releaseLock();
  world.setArrowsPath(null);
  const el = $('#pc');
  el.className = 'pc ' + PC.mode;
  el.innerHTML =
    '<div class="pc-win" role="dialog" aria-label="' + esc(door.scherm.titel) + '">' +
      '<div class="pc-bar"><span class="pc-dots" aria-hidden="true"><i></i><i></i><i></i></span><b>' +
        esc(attack ? door.scherm.titel : 'Melding · ' + door.waar) + '</b>' +
        '<button type="button" id="pc-close">Sluit</button></div>' +
      '<div class="pc-out" id="pc-out" aria-live="polite"></div>' +
      '<div class="pc-act" id="pc-act"></div>' +
    '</div>';
  el.hidden = false;
  document.body.classList.add('pc-open');
  snd.sfx.tick();
  if (attack) {
    pcPlay(door.scherm.begin || [], () => pcAction(door));
  } else {
    // In de verdediging telt elke seconde: het bewijs staat er meteen.
    hit.bewijs.forEach((line) => pcLine(line, 'ev'));
  }
}

function closeScreen() {
  if (!PC.open) return;
  PC.open = false;
  const el = $('#pc');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  document.body.classList.remove('pc-open');
  if (S.phase === 'aanval' && PC.solved) attackNext();
  if (walking()) requestLock();
}

// De handeling op het scherm in de aanval: een woord typen of iets kiezen.
function pcAction(door) {
  const a = S.acts[S.sc.deuren.indexOf(door)];
  const act = $('#pc-act');
  if (!act) return;
  if (a.type === 'typ' && touchMode) {
    const spare = shuffle('tlmdkvwgh'.split('').filter((c) => !a.opdracht.includes(c))).slice(0, 3);
    const letters = shuffle(Array.from(new Set(a.opdracht.split(''))).concat(spare));
    PC.typed = '';
    act.innerHTML =
      '<p class="pc-hint">' + esc(a.uitleg) + '</p>' +
      '<div class="pc-type tap"><span aria-hidden="true">&gt;</span><output id="pc-typed" aria-label="Opdracht"></output>' +
        '<button type="button" class="pc-key" id="pc-back" aria-label="Wis een letter">⌫</button></div>' +
      '<div class="pc-keys">' + letters.map((c) => '<button type="button" class="pc-key" data-key="' + c + '">' + c + '</button>').join('') +
        '<button type="button" class="btn red" id="pc-enter">Enter</button></div>';
  } else if (a.type === 'typ') {
    act.innerHTML =
      '<p class="pc-hint">' + esc(a.uitleg) + '</p>' +
      '<form class="pc-type" id="pc-form" autocomplete="off"><span aria-hidden="true">&gt;</span>' +
      '<input id="pc-in" type="text" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="14" aria-label="Opdracht" placeholder="' + esc(a.opdracht) + '">' +
      '<button type="submit" class="btn red">Enter</button></form>';
    const input = $('#pc-in');
    if (input) input.focus({ preventScroll: true });
  } else {
    act.innerHTML =
      '<p class="pc-hint">' + esc(a.uitleg) + '</p>' +
      '<div class="pc-opts">' + a.opties.map((o, k) =>
        '<button type="button" class="pc-opt" data-opt="' + k + '">' + esc(o.tekst) + '</button>').join('') + '</div>';
  }
}

function pcSolve(door, echo) {
  const act = $('#pc-act');
  if (act) act.innerHTML = '';
  pcLine('> ' + echo, 'echo');
  pcPlay(door.scherm.uitvoer, () => {
    const last = PC.door === S.sc.deuren.length - 1;
    pcLine(door.gevonden, 'found');
    PC.solved = true;
    world.setStation(door.plek, last ? 'copy' : 'breached');
    world.setTarget(door.plek, false);
    world.shake(0.03);
    snd.sfx.breach();
    S.log.push({ fase: 'a', deur: door.id, t: Math.round(A.clock * 10) / 10 });
    const dot = $('#steps i[data-i="' + PC.door + '"]');
    if (dot) dot.classList.add('on');
    const actNow = $('#pc-act');
    if (actNow) {
      actNow.innerHTML = '<button type="button" class="btn red" id="pc-next">' + (last ? 'Weg hier' : 'Verder') + '</button>';
      $('#pc-next').focus({ preventScroll: true });
      // de knop maakt het tekstvak kleiner: zorg dat de uitkomst in beeld blijft
      const out = $('#pc-out');
      if (out) out.scrollTop = out.scrollHeight;
    }
  });
}

function pcTyped(value) {
  const door = S.sc.deuren[PC.door];
  const want = S.acts[PC.door].opdracht;
  const got = String(value).trim().toLowerCase();
  const input = $('#pc-in');
  if (got === want) { pcSolve(door, got); return; }
  if (got) pcLine('> ' + got, 'echo');
  pcLine('Dat kent de tool niet. Typ: ' + want, 'warn');
  snd.sfx.wrong();
  if (input) { input.value = ''; input.focus({ preventScroll: true }); }
  pcKey('');
}
// Een tik op een van de eigen toetsen ('' wist alles, '<' wist één letter).
function pcKey(c) {
  const out = $('#pc-typed');
  if (!out) return;
  PC.typed = c === '' ? '' : c === '<' ? PC.typed.slice(0, -1) : (PC.typed + c).slice(0, 14);
  out.textContent = PC.typed;
  if (c && c !== '<') snd.sfx.tick();
}

function pcPicked(k) {
  const door = S.sc.deuren[PC.door];
  const o = S.acts[PC.door].opties[k];
  if (!o) return;
  if (o.goed) { pcSolve(door, o.tekst); return; }
  pcLine('> ' + o.tekst, 'echo');
  pcLine(o.antwoord, 'warn');
  snd.sfx.wrong();
  const btn = $('.pc-opt[data-opt="' + k + '"]');
  if (btn) btn.disabled = true;
}

function advancePC(dt) {
  if (!PC.open) return;
  if (PC.closeIn > 0) {
    PC.closeIn -= dt;
    if (PC.closeIn <= 0) closeScreen();
    return;
  }
  if (PC.count) {
    const c = PC.count;
    c.t = Math.min(1, c.t + dt / 1.5);
    c.el.textContent = nl(Math.round(c.tel * c.t * c.t)) + ' ' + c.eenheid;
    c.tick -= dt;
    if (c.tick <= 0) { snd.sfx.tick(); c.tick = 0.08; }
    if (c.t >= 1) { PC.count = null; PC.wait = 0.3; }
    return;
  }
  if (!PC.queue.length) {
    if (PC.then) { PC.wait -= dt; if (PC.wait <= 0) { const fn = PC.then; PC.then = null; fn(); } }
    return;
  }
  PC.wait -= dt;
  if (PC.wait > 0) return;
  const item = PC.queue.shift();
  if (typeof item === 'string') {
    pcLine(item);
    snd.sfx.tick();
    PC.wait = 0.45;
  } else {
    PC.count = { el: pcLine('0 ' + item.eenheid, 'count'), tel: item.tel, eenheid: item.eenheid, t: 0, tick: 0 };
  }
}

// Het scherm in de verdediging: de gereedschapskist, afhankelijk van wat er op dat moment kan.
function renderDefenseScreen() {
  if (!PC.open || PC.mode !== 'verdediging' || PC.closeIn > 0) return;
  const st = S.def;
  const k = PC.inc;
  const act = $('#pc-act');
  if (!act) return;
  const busy = !!(st.install && st.install.inc === k);
  const key = [busy, st.frozen > 0, !!st.install, st.inc[k].state].join('|');
  if (key !== PC.key) {
    PC.key = key;
    if (st.inc[k].state !== 'actief') { act.innerHTML = ''; return; }
    act.innerHTML =
      '<p class="pc-hint">Welke maatregel past hierbij?</p>' +
      '<div class="pc-opts tools">' + S.tools.map((tool, n) =>
        '<button type="button" class="pc-opt measure" data-k="' + n + '"' + (st.frozen > 0 || st.install ? ' disabled' : '') + '>' + esc(tool.tekst) + '</button>').join('') + '</div>' +
      '<div class="install" id="install"' + (busy ? '' : ' hidden') + '><i id="install-bar"></i><span>De maatregel wordt geplaatst…</span></div>';
  }
  const bar = $('#install-bar');
  if (bar && busy) bar.style.width = Math.min(100, st.install.p * 100) + '%';
}

/* ---------- startscherm ---------- */

function renderStart() {
  setPhase('start');
  running = true;
  const b = S.sc.bedrijf;
  const chips = S.list.length < 2 ? '' :
    '<div class="chips" role="group" aria-label="Kies een scenario">' + S.list.map((sc) =>
      '<button class="chip" type="button" data-scenario="' + esc(sc.id) + '" aria-pressed="' + (sc === S.sc) + '">' +
      esc(sc.bedrijf.naam) + '</button>').join('') + '</div>';
  show(
    '<header class="bar">' + brandHTML() + soundHTML() + '</header>' +
    '<section class="intro enter">' +
      '<p class="eyebrow">Breach · een spel van Night Gate</p>' +
      '<h1>Eén nacht bij ' + esc(b.naam) + '.</h1>' +
      '<p class="lead">Eerst loop jij er zelf naar binnen. Daarna speel je dezelfde nacht opnieuw, als de Poortwachter die de indringer moet tegenhouden.</p>' +
      chips +
      acc.startBlock(worldReady) +
      '<p class="note">' + (S.sc.tot ? 'Te spelen tot en met ' + S.sc.tot.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' }) + '. ' : '') +
        'Speel zo vaak als je wilt: elke poging is net anders en alleen je beste score telt.</p>' +
      '<p class="note">' + esc(b.branche) + ' · ' + esc(b.omvang) + ' · fictief bedrijf. Duurt ongeveer vier minuten, met geluid.</p>' +
    '</section>'
  );
  acc.mountStart();
  if (worldReady) startDrift();
}

function resetWorld() {
  world.setArrowsPath(null);
  G.plek = null;
  world.order.forEach((id) => { world.setStation(id, 'idle'); world.setTarget(id, false); });
  world.intruders.forEach((f) => { f.visible = false; });
  world.guard.visible = false;
}

function startDrift() {
  world.setView('attack');
  resetWorld();
  const o = world.overview;
  world.moveTo(o.pos, o.kijk, 0.01, () => {
    const far = o.pos.clone().add(new world.THREE.Vector3(1.6, 0.1, -1.2));
    world.moveTo(far, o.kijk, 40);
  });
}

function spokenLine(lines) {
  return (i) => {
    const el = $('#spoken');
    if (!el) return;
    el.textContent = lines[i].tekst;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  };
}

/* ---------- de melding vooraf ---------- */

function renderIntro() {
  snd.unlock(S.sc.vooraf[0].audio);
  S.result = null;
  acc.resetRound();
  setPhase('vooraf');
  const sc = S.sc;
  show(
    '<header class="bar hud">' + brandHTML() + soundHTML() + '</header>' +
    '<section class="report enter">' +
      '<p class="eyebrow">Vooraf</p>' +
      '<h1>Dit is een visualisatie van hoe AI-hackingtools te werk gaan.</h1>' +
      '<p class="spoken" id="spoken" aria-live="polite">&nbsp;</p>' +
      '<ul class="keys">' + (touchMode
        ? '<li><b>Linkerduim</b>lopen</li><li><b>Rechterduim</b>rondkijken</li><li><b>Knop in beeld</b>een scherm openen</li>'
        : '<li><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>lopen</li><li><span><kbd>Muis</kbd></span>rondkijken</li><li><span><kbd>E</kbd></span>een scherm openen</li>') +
      '</ul>' +
      '<div class="start-row"><button class="btn red big" type="button" id="begin">Begin</button>' +
      '<span class="note">Volg de pijlen op de vloer.</span></div>' +
    '</section>'
  );
  S.voiceDone = false;
  snd.speak(sc.vooraf, spokenLine(sc.vooraf), () => { S.voiceDone = true; });
}

/* ---------- ronde 1: de aanval ---------- */

const A = { i: 0, step: 'walk', clock: 0, clockOn: false, endIn: 0, title: 0 };

function startAttack() {
  snd.stopSpeaking();
  snd.unlock();
  snd.setDrone(0.45);
  setPhase('aanval');
  S.log = [];
  S.result = null;
  Object.assign(A, { i: 0, step: 'walk', clock: 0, clockOn: false, endIn: 0, title: 3.2 });
  S.acts = drawActions(S.sc);
  PC.open = false;
  const sc = S.sc;
  show(
    '<header class="bar hud">' + brandHTML() +
      '<div class="clock"><span class="clock-label">Tijd</span><b id="clock" role="timer">0:00</b></div>' +
    '</header>' +
    '<div class="steps" id="steps">' + sc.deuren.map((d, i) => '<i data-i="' + i + '"></i>').join('') + '</div>' +
    '<div class="titlecard small" id="titlecard"><b>' + esc(sc.opening.tijd) + '</b><span>' + esc(sc.bedrijf.naam) + '</span><i>' + esc(sc.opening.regel) + '</i></div>' +
    walkHTML()
  );
  world.setView('attack');
  resetWorld();
  const first = world.stations[sc.deuren[0].plek];
  const from = tmpV.set(0, 0, 0);
  first.walk.getPointAt(0.02, from);
  const ahead = new world.THREE.Vector3();
  first.walk.getPointAt(0.2, ahead);
  world.setPlayer(from, ahead);
  setGoal(sc.deuren[0].plek, RED);
  setObjective();
  requestLock();
}

function setObjective(text, green) {
  const el = $('#objective');
  if (!el) return;
  if (S.phase === 'aanval') {
    el.textContent = A.step === 'walk' ? 'Volg de pijlen naar ' + lowerFirst(S.sc.deuren[A.i].waar) : '';
    el.className = 'objective';
  } else {
    el.textContent = text || '';
    el.className = 'objective' + (green ? ' green' : '');
  }
}

// Na een opengebroken plek: door naar de volgende, of klaar.
function attackNext() {
  const sc = S.sc;
  if (A.i < sc.deuren.length - 1) {
    A.i += 1;
    setGoal(sc.deuren[A.i].plek, RED);
    setObjective();
    return;
  }
  A.step = 'done';
  S.attackTime = A.clock;
  setGoal(null);
  setObjective();
  A.endIn = 1.4;
}

function advanceAttack(dt) {
  if (A.title > 0) {
    A.title -= dt;
    if (A.title <= 0) { const t = $('#titlecard'); if (t) t.classList.add('out'); }
  }
  const speed = walkStep(dt, A.step === 'walk' && !PC.open);
  if (speed > 0.3) A.clockOn = true;
  if (A.clockOn && A.step === 'walk') A.clock += dt;
  const clock = $('#clock');
  if (clock) clock.textContent = fmt(A.clock);
  advancePC(dt);
  updateGuides(dt);
  if (A.step === 'done') {
    A.endIn -= dt;
    if (A.endIn <= 0) renderReport();
  }
}

/* ---------- het verslag, uitgesproken ---------- */

function renderReport() {
  releaseLock();
  setPhase('verslag');
  snd.setDrone(0.2);
  const sc = S.sc;
  // het hele kantoor van bovenaf, met de plekken die open zijn gegaan in het rood
  world.setArrowsPath(null);
  world.setView('defense');
  const mid = new world.THREE.Vector3();
  sc.deuren.forEach((d) => mid.add(world.stations[d.plek].sta));
  mid.multiplyScalar(1 / sc.deuren.length);
  world.followOn(mid);
  show(
    '<header class="bar hud">' + brandHTML() + soundHTML() + '</header>' +
    '<section class="report enter">' +
      '<p class="eyebrow">Verslag van de nacht</p>' +
      '<h1>In <span class="num">' + fmt(S.attackTime) + '</span> stond je bij <span class="num">' + nl(sc.buit.aantal) + '</span> ' + esc(sc.buit.label) + '.</h1>' +
      '<p class="spoken" id="spoken" aria-live="polite">&nbsp;</p>' +
      '<ol class="rules">' +
        '<li><b>' + sc.verdediging.per_ronde + ' aanvallen, steeds een andere truc</b>Ren ernaartoe, lees wat er gebeurt en kies de maatregel die past.</li>' +
        '<li><b>Fout gekozen?</b>Dan sta je ' + R.FREEZE_SEC + ' seconden stil. De aanvallen gaan door.</li>' +
      '</ol>' +
      '<div class="start-row"><button class="btn green big" type="button" id="defend">Word Poortwachter</button></div>' +
    '</section>'
  );
  S.voiceDone = false;
  snd.speak(sc.verslag, spokenLine(sc.verslag), () => { S.voiceDone = true; });
}

/* ---------- loten: zo is elke poging net anders ---------- */

const actionsOf = (door) => (Array.isArray(door.scherm.actie) ? door.scherm.actie : [door.scherm.actie]);
// Ronde 1: per deur één van de handelingen, met de keuzes in een nieuwe volgorde.
function drawActions(sc) {
  return sc.deuren.map((d) => {
    const list = actionsOf(d);
    const a = list[Math.floor(Math.random() * list.length)];
    return a.type === 'keuze' ? { ...a, opties: shuffle(a.opties) } : a;
  });
}
// Ronde 2: een greep uit de voorraad aanvallen, in willekeurige volgorde. Twee aanvallen die
// elkaar in de tijd overlappen, vallen nooit op dezelfde plek.
function drawAttacks(sc) {
  const v = sc.verdediging;
  const n = v.per_ronde;
  const one = () => {
    let pick = [];
    for (let tries = 0; tries < 300; tries++) {
      pick = shuffle(v.aanvallen).slice(0, n);
      let ok = true;
      for (let i = 0; i < n && ok; i++) {
        for (let j = i + 1; j < n; j++) {
          if (pick[i].plek === pick[j].plek && v.tempo[j] - v.tempo[i] < R.ATTACK_SEC + 2) { ok = false; break; }
        }
      }
      if (ok) break;
    }
    return pick;
  };
  // Eerlijk blijven: de ene loting mag niet makkelijker zijn dan de andere, anders kun je opnieuw
  // spelen tot je een makkelijke treft. Een proefspeler rekent elke loting door op drie tempo's;
  // alleen lotingen met de gewone uitkomst voor dit scenario gaan door.
  const weight = (pick) => {
    const hits = pick.map((a, i) => ({ plek: a.plek, start: v.tempo[i] }));
    return REF_PACES.map((sec) => referenceRun(hits, legMeters, sec)).join('-');
  };
  if (!sc._weight) {
    const seen = {};
    for (let i = 0; i < 60; i++) { const w = weight(one()); seen[w] = (seen[w] || 0) + 1; }
    sc._weight = Object.keys(seen).sort((a, b) => seen[b] - seen[a])[0];
  }
  let pick = one();
  for (let tries = 0; tries < 200 && weight(pick) !== sc._weight; tries++) pick = one();
  return pick.map((a, i) => ({ ...a, start: v.tempo[i] }));
}
const REF_PACES = [7, 8, 9];   // seconden lezen en kiezen per aanval: vlot, gewoon, rustig
// Loopafstand tussen twee plekken, of vanaf het startpunt van de speler.
const legs = {};
function legMeters(from, to) {
  const key = S.sc.decor + '|' + from + '>' + to;
  if (legs[key] == null) {
    const start = from === 'start' ? world.netPos.gang1.clone() : world.stations[from].sta.clone();
    legs[key] = from === to ? 0 : world.pathLength(world.pathTo(start, to));
  }
  return legs[key];
}
// De kist van deze poging: wat nodig is, aangevuld met andere maatregelen, door elkaar.
function drawTools(sc, hits) {
  const v = sc.verdediging;
  const needed = v.gereedschap.filter((g) => hits.some((h) => h.oplossing === g.id));
  const extra = shuffle(v.gereedschap.filter((g) => !needed.includes(g)));
  return shuffle(needed.concat(extra.slice(0, Math.max(0, (v.kist || 6) - needed.length))));
}

/* ---------- ronde 2: de verdediging ---------- */

const D = { endIn: 0, beat: 0, alarmBeep: 0, reason: '', lastPick: null, toast: 0, goalT: 0, figs: [], paths: [], cool: {} };

function defToast(text, ok, seconds) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = text;
  toast.className = 'toast' + (ok ? ' ok' : '');
  toast.hidden = false;
  D.toast = seconds || 2.6;
}

function startDefense() {
  snd.stopSpeaking();
  snd.unlock();
  snd.setDrone(0.7);
  setPhase('verdediging');
  const sc = S.sc;
  // Elke poging is anders: andere aanvallen, een andere volgorde en een andere gereedschapskist.
  const hits = drawAttacks(sc);
  S.hits = hits;
  S.def = createDefense(hits);
  // Binnen één ronde blijft de volgorde van de kist wel gelijk: zo leer je waar elke maatregel staat.
  S.tools = drawTools(sc, hits);
  Object.assign(D, { endIn: 0, beat: 0, alarmBeep: 0, reason: '', lastPick: null, toast: 0, goalT: 0, figs: [], paths: [], cool: {} });
  defInput.choose = null;
  PC.open = false;

  show(
    '<header class="bar hud">' + brandHTML() +
      '<div class="clock"><span class="clock-label" id="clock-label">Eerste aanval over</span><b id="clock" role="timer">0:0' + R.ALARM_SEC + '</b></div>' +
    '</header>' +
    '<ol class="alerts" id="alerts" aria-label="De aanvallen">' + hits.map((h, k) =>
      '<li data-k="' + k + '" class="is-wacht"><b>' + esc(doorAt(h.plek).kort || doorAt(h.plek).waar) + '</b><i><u></u></i><span></span></li>').join('') + '</ol>' +
    walkHTML() +
    '<div class="toast" id="toast" hidden></div>' +
    '<div class="frost" id="frost" hidden><b id="frost-n">3</b><span>Verkeerde maatregel. Je staat stil.</span><i id="frost-why"></i></div>'
  );

  world.setView('attack');
  resetWorld();
  // de speler begint midden in het kantoor, in de gang
  world.setPlayer(world.netPos.gang1, world.netPos.gang2);
  setObjective('De eerste aanval komt eraan. Kijk waar de pijlen heen wijzen.', true);
  requestLock();
}

// Schatting van de seconden die de speler nodig heeft voor een aanval: erheen rennen plus afhandelen.
function needFor(k) {
  const plek = S.hits[k].plek;
  return world.pathLength(world.pathTo(world.player.pos, plek)) / R.PLAYER_SPEED + R.HANDLE_SEC;
}

function advanceDefense(dt) {
  const st = S.def;
  const sc = S.sc;
  const hits = S.hits;
  walkStep(dt, !st.done && !PC.open && st.frozen <= 0);
  if (D.endIn > 0) {
    D.endIn -= dt;
    if (D.endIn <= 0) finish();
    return;
  }
  stepDefense(st, dt, defInput);
  defInput.choose = null;

  for (const ev of st.events) {
    const hit = ev.inc != null ? hits[ev.inc] : null;
    const station = hit ? world.stations[hit.plek] : null;
    if (ev.type === 'alert') {
      // een nieuwe indringer, op weg naar deze plek
      const fig = world.intruders.find((f) => !f.visible) || world.intruders[0];
      D.figs[ev.inc] = fig;
      D.paths[ev.inc] = world.approach(hit.plek, R.APPROACH_M);
      fig.visible = true;
      world.tint(fig, null);
      world.placeOnPath(fig, D.paths[ev.inc], 0);
      world.setStation(hit.plek, 'target');
      delete D.cool[hit.plek];
      snd.sfx.alarm();
      defToast('Melding: ' + hit.melding, false, 2.8);
    } else if (ev.type === 'arrive') {
      world.setStation(hit.plek, 'breached');
      snd.sfx.breach();
    } else if (ev.type === 'install') {
      snd.sfx.tick();
    } else if (ev.type === 'stopped') {
      const fig = D.figs[ev.inc];
      if (fig) { world.burst(fig.position, RED); fig.visible = false; }
      world.setStation(hit.plek, 'sealed');
      world.burst(station.sta, GREEN);
      D.cool[hit.plek] = 3;
      snd.sfx.stopped();
      defToast('Tegengehouden bij ' + lowerFirst(doorAt(hit.plek).waar) + '.', true);
      if (PC.open && PC.inc === ev.inc) {
        pcLine(hit.uitleg, 'found ok');
        const act = $('#pc-act');
        if (act) act.innerHTML = '';
        PC.closeIn = 1.3;
      }
    } else if (ev.type === 'breach') {
      const fig = D.figs[ev.inc];
      if (fig) fig.visible = false;
      world.setStation(hit.plek, station.kasten ? 'copy' : 'breached');
      D.cool[hit.plek] = 3;
      world.shake(0.07);
      snd.sfx.lost();
      const share = Math.round(sc.buit.aantal / hits.length);
      defToast('Doorgebroken bij ' + lowerFirst(doorAt(hit.plek).waar) + '. ' + nl(share) + ' ' + sc.buit.label + ' weg.', false, 3.2);
      if (PC.open && PC.inc === ev.inc) closeScreen();
    } else if (ev.type === 'freeze') {
      const good = sc.verdediging.gereedschap.find((g) => g.id === hit.oplossing);
      D.reason = D.lastPick ? D.lastPick.helpt + ' Dat is hier niet wat er speelt.' : '';
      void good;
      world.shake(0.08);
      snd.sfx.wrong();
    } else if (ev.type === 'done') {
      if (PC.open) closeScreen();
      setGoal(null);
      snd.setDrone(0.1);
      D.endIn = 2.8;
    }
  }

  // de indringers in de ruimte
  st.inc.forEach((inc, k) => {
    if (inc.state !== 'actief' || !D.figs[k]) return;
    const at = intruderAt(inc);
    world.placeOnPath(D.figs[k], D.paths[k], at.walk, world.stations[hits[k].plek].doel);
  });
  // een plek die net is afgehandeld, kleurt na een paar seconden weer gewoon
  Object.keys(D.cool).forEach((plek) => {
    D.cool[plek] -= dt;
    if (D.cool[plek] <= 0) {
      delete D.cool[plek];
      if (!st.inc.some((inc, k) => inc.state === 'actief' && hits[k].plek === plek)) world.setStation(plek, 'idle');
    }
  });

  // waar wijzen de pijlen naartoe?
  D.goalT -= dt;
  if (D.goalT <= 0 && !st.done) {
    D.goalT = 0.5;
    const k = PC.open ? PC.inc : mostUrgent(st, needFor);
    const plek = k >= 0 && st.inc[k].state === 'actief' ? hits[k].plek : null;
    if (plek !== G.plek) setGoal(plek, GREEN);
    if (st.t >= 0) setObjective(k >= 0 && plek ? hits[k].melding : 'Even rust. De volgende aanval komt eraan.', true);
  }
  // elke lopende aanval heeft een lichtzuil; die van het doel is groen
  world.order.forEach((plek) => {
    const active = st.inc.some((inc, k) => inc.state === 'actief' && hits[k].plek === plek);
    world.setTarget(plek, active && !st.done, plek === G.plek ? GREEN : RED);
  });

  // geluid: aftellen bij het begin, daarna een hartslag die versnelt als er meer tegelijk loopt
  if (st.t < 0) {
    D.alarmBeep -= dt;
    if (D.alarmBeep <= 0) { snd.sfx.tick(); D.alarmBeep = 1; }
  } else if (!st.done) {
    D.beat -= dt;
    if (D.beat <= 0) { snd.sfx.heartbeat(); D.beat = Math.max(0.5, 1.2 - 0.25 * countOf(st, 'actief')); }
  }

  // wat de speler ziet
  if (D.toast > 0) {
    D.toast -= dt;
    if (D.toast <= 0) $('#toast').hidden = true;
  }
  advancePC(dt);
  renderDefenseScreen();
  updateGuides(dt);
  const label = $('#clock-label');
  const clock = $('#clock');
  if (st.t < 0) {
    label.textContent = 'Eerste aanval over';
    clock.textContent = fmt(Math.ceil(-st.t));
  } else {
    label.textContent = 'Nog binnen';
    clock.textContent = nl(Math.round(sc.buit.aantal * (1 - countOf(st, 'door') / hits.length)));
  }
  document.querySelectorAll('#alerts li').forEach((el) => {
    const inc = st.inc[Number(el.dataset.k)];
    el.className = 'is-' + inc.state + (hits[Number(el.dataset.k)].plek === G.plek && inc.state === 'actief' ? ' is-goal' : '');
    el.querySelector('u').style.width = (inc.state === 'actief' ? (1 - inc.p) * 100 : 0) + '%';
    el.lastElementChild.textContent = inc.state === 'actief' ? Math.ceil((1 - inc.p) * R.ATTACK_SEC) + ' s'
      : inc.state === 'gestopt' ? 'Gestopt' : inc.state === 'door' ? 'Door' : '';
  });
  const frost = $('#frost');
  if (st.frozen > 0) {
    frost.hidden = false;
    $('#frost-n').textContent = Math.ceil(st.frozen);
    $('#frost-why').textContent = D.reason;
  } else if (!frost.hidden) {
    frost.hidden = true;
  }
  document.body.classList.toggle('frozen', st.frozen > 0);
}

/* ---------- score en ranglijst ---------- */

const rankFor = (score) => RANKS.find((r) => score >= r[0])[1];

function finish() {
  const st = S.def;
  const total = S.sc.buit.aantal;
  const attacks = st.inc.length;
  const stopped = countOf(st, 'gestopt');
  const lost = Math.round(total * (attacks - stopped) / attacks);
  const pts = computeScore(S.attackTime, st);
  S.result = {
    attackTime: S.attackTime, total, lost, saved: total - lost, fraction: stopped / attacks,
    stopped, attacks, mistakes: st.mistakes, pts, score: pts.totaal
  };
  S.log.push({ fase: 'v', tegengehouden: stopped, aanvallen: attacks, fouten: st.mistakes, uitkomst: st.inc.map((i) => i.state), t: Math.round(st.t * 10) / 10 });
  snd.setDrone(0);
  document.body.classList.remove('frozen');
  world.intruders.forEach((f) => { f.visible = false; });
  releaseLock();
  renderEnd();
}

/* ---------- eindscherm ---------- */

function renderEnd() {
  setPhase('eind');
  const r = S.result;
  const sc = S.sc;
  const n = sc.deuren.length;
  const all = r.stopped === r.attacks;
  const good = r.stopped * 2 >= r.attacks;
  document.body.dataset.tone = good ? 'goed' : 'fout';
  const eyebrow = all ? 'Alles tegengehouden' : good ? 'De poort hield, maar niet alles' : 'De aanval kwam erdoor';
  const headline = all
    ? 'Je hield alle ' + r.attacks + ' aanvallen tegen.'
    : 'Je hield ' + r.stopped + ' van de ' + r.attacks + ' aanvallen tegen. ' + nl(r.lost) + ' ' + esc(sc.buit.label) + ' liggen op straat.';
  const tile = '<b>' + r.stopped + ' / ' + r.attacks + '</b><span>aanvallen tegengehouden</span>';
  const stat = 'Binnenkomen kostte je ' + fmt(r.attackTime) + '. ' +
    (r.mistakes === 0
      ? 'Als Poortwachter koos je geen enkele keer de verkeerde maatregel.'
      : 'Als Poortwachter koos je ' + r.mistakes + ' keer de verkeerde maatregel. Dat kostte je ' + (r.mistakes * R.FREEZE_SEC) + ' seconden waarin de aanvallen doorgingen.') +
    ' Dit waren er ' + r.attacks + '. In het echt komen ze met duizenden tegelijk.';
  const nextSc = S.list[(S.list.indexOf(sc) + 1) % S.list.length];
  show(
    '<header class="bar">' + brandHTML() + '</header>' +
    '<section class="stage enter">' +
      '<p class="eyebrow">' + eyebrow + '</p>' +
      '<h1>' + headline + '</h1>' +
      '<div class="scoreline"><div class="score" id="score">' + nl(r.score) + '</div>' +
        '<div class="rank"><small>Jouw rang</small><b>' + rankFor(r.score) + '</b></div></div>' +
      '<div class="tiles">' +
        '<div class="tile r"><b>' + fmt(r.attackTime) + '</b><span>binnen als indringer</span></div>' +
        '<div class="tile g">' + tile + '</div>' +
      '</div>' +
      '<p class="sticky-stat">' + stat + '</p>' +
    '</section>' +
    acc.endBlocks() +
    '<section class="card">' +
      '<h2>Zo gaan deze ' + n + ' deuren echt dicht</h2>' +
      '<ul class="doorlist">' + sc.deuren.map((d) => {
        const m = d.maatregelen.find((x) => x.juist);
        return '<li class="closed"><span class="door-body"><b>' + esc(d.naam) + '</b><span>' + esc(m.tekst) + '. ' + esc(m.uitleg) + '</span></span></li>';
      }).join('') + '</ul>' +
      '<div class="actions">' +
        '<button class="btn green" type="button" id="again">Speel dit scenario opnieuw</button>' +
        (S.list.length > 1 ? '<button class="btn" type="button" id="next">Ander scenario: ' + esc(nextSc.bedrijf.naam) + '</button>' : '') +
        '<button class="btn" type="button" id="share">Deel je score</button>' +
      '</div>' +
      '<input class="share-text" id="share-text" readonly hidden aria-label="Tekst om te delen">' +
    '</section>'
  );
  acc.mountEnd();
  // Onder het eindscherm hoeft de 3D-wereld niet door te draaien.
  world.update(0.016);
  running = false;
}

// De ronde zoals die bij een account wordt bewaard. Met het logboek kan de server nagaan
// of een ronde plausibel is, in plaats van alleen het getal te geloven.
function roundPayload() {
  const r = S.result;
  if (!r) return null;
  return {
    scenario: S.sc.id,
    scenario_versie: S.sc.versie,
    score: r.score,
    ronde: {
      aanval_sec: Math.round(r.attackTime * 10) / 10,
      tegengehouden: r.stopped,
      aanvallen: r.attacks,
      fouten: r.mistakes,
      gered_fractie: Math.round(r.fraction * 1000) / 1000,
      logboek: S.log
    }
  };
}

function share() {
  const r = S.result;
  const n = S.sc.deuren.length;
  const url = location.origin + location.pathname;
  const how = 'Als Poortwachter hield ik ' + r.stopped + ' van de ' + r.attacks + ' aanvallen tegen.';
  void n;
  const text = 'Ik stond in ' + fmt(r.attackTime) + ' bij de dossiers van een verzonnen ' + S.sc.bedrijf.branche.toLowerCase() +
    '. ' + how + ' Score: ' + nl(r.score) + '. Hoeveel houd jij er tegen? Breach van Night Gate: ' + url;
  const field = $('#share-text');
  field.value = text;
  field.hidden = false;
  field.select();
  const btn = $('#share');
  const copied = () => { btn.textContent = 'Gekopieerd'; };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(copied, () => { btn.textContent = 'Kopieer de tekst hieronder'; });
  } else {
    btn.textContent = 'Kopieer de tekst hieronder';
  }
}

/* ---------- bediening ---------- */

app.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.scenario) {
    S.sc = S.list.find((sc) => sc.id === t.dataset.scenario) || S.sc;
    return renderStart();
  }
  if (t.dataset.key != null) return pcKey(t.dataset.key);
  if (t.id === 'pc-back') return pcKey('<');
  if (t.id === 'pc-enter') return pcTyped(PC.typed);
  if (t.classList.contains('measure')) {
    const tool = S.tools[Number(t.dataset.k)];
    const hit = S.hits[PC.inc];
    D.lastPick = tool;
    defInput.choose = { inc: PC.inc, juist: tool.id === hit.oplossing };
    return;
  }
  if (t.dataset.opt != null) return pcPicked(Number(t.dataset.opt));
  switch (t.id) {
    case 'go': return renderIntro();
    case 'begin': return startAttack();
    case 'defend': return startDefense();
    case 'open': return interact();
    case 'pc-close':
    case 'pc-next': return closeScreen();
    case 'share': return share();
    case 'sound':
      snd.setMuted(!snd.isMuted());
      t.textContent = snd.isMuted() ? 'Geluid uit' : 'Geluid aan';
      t.setAttribute('aria-pressed', snd.isMuted());
      return;
    case 'again':
      return renderStart();
    case 'next':
      S.sc = S.list[(S.list.indexOf(S.sc) + 1) % S.list.length];
      return renderStart();
  }
});

app.addEventListener('submit', (e) => {
  if (e.target.id === 'pc-form') {
    e.preventDefault();
    pcTyped($('#pc-in').value);
    return;
  }
});

/* ---------- de lus ---------- */

let lastTs = 0;
function advance(dt) {
  if (!world || !worldReady) return;
  if (S.phase === 'aanval') advanceAttack(dt);
  else if (S.phase === 'verdediging') advanceDefense(dt);
  world.update(dt);
}
// Haalt het apparaat het niet, dan gaat de beeldkwaliteit een stap omlaag, tot het soepel loopt.
// Alleen gemeten tijdens het lopen, en niet als het tabblad even op de achtergrond stond.
const speed = { slow: 0, wait: 120 };
function watchSpeed(raw) {
  if (!world || !worldReady || !world.lowerQuality || document.hidden) return;
  if (S.phase !== 'aanval' && S.phase !== 'verdediging') return;
  if (raw > 0.25) return;
  if (speed.wait > 0) { speed.wait -= 1; return; }
  speed.slow = raw > 1 / 34 ? speed.slow + 1 : Math.max(0, speed.slow - 2);
  if (speed.slow > 75) {
    speed.slow = 0;
    speed.wait = world.lowerQuality() ? 150 : 1e9;
  }
}

function frame(ts) {
  requestAnimationFrame(frame);
  const raw = lastTs ? (ts - lastTs) / 1000 : 0;
  const dt = Math.min(0.05, raw);
  lastTs = ts;
  if (dt > 0 && running) advance(dt);
  if (raw > 0 && running) watchSpeed(raw);
}
const onResize = () => { if (world) { world.resize(); if (!running && worldReady) world.update(0.016); } };
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
// iOS: knijpen om in te zoomen hoort niet bij het spel
document.addEventListener('gesturestart', (e) => e.preventDefault());

/* ---------- opstarten ---------- */

function fatal(title, message) {
  setPhase('eind');
  show('<section class="card error"><p class="eyebrow">Het spel kan niet starten</p><h2>' + esc(title) + '</h2><pre>' + esc(message) + '</pre></section>');
}

async function boot() {
  try {
    const index = await getJSON('scenarios/index.json');
    if (!index || !Array.isArray(index.scenarios) || !index.scenarios.length) {
      throw new Error('scenarios/index.json: de lijst "scenarios" is leeg of ontbreekt');
    }
    // Een scenario doet mee vanaf zijn datum ("vanaf": "2026-12-14"). Zo kan er een hele reeks klaarstaan
    // die vanzelf op maandag, woensdag en vrijdag verschijnt. Met ?alles in het adres zie je ze nu al.
    const today = new Date();
    const stamp = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    // Een scenario is te spelen vanaf zijn datum en blijft dat zeven dagen. Het nieuwste blijft
    // altijd staan, ook als er een week niets nieuws is verschenen.
    const DAG = 86400000;
    const todayMs = Date.parse(stamp + 'T00:00:00');
    const out = index.scenarios.filter((entry) => !entry.vanaf || entry.vanaf <= stamp)
      .sort((a, b) => String(a.vanaf || '').localeCompare(String(b.vanaf || '')));
    let live = out.filter((entry) => !entry.vanaf || todayMs - Date.parse(entry.vanaf + 'T00:00:00') <= SPEELBAAR_DAGEN * DAG);
    if (!live.length && out.length) live = [out[out.length - 1]];
    if (PARAMS.has('alles')) live = index.scenarios.slice().sort((a, b) => String(a.vanaf || '').localeCompare(String(b.vanaf || '')));
    if (!live.length) throw new Error('scenarios/index.json: er is nog geen scenario dat vandaag al mag verschijnen');
    acc.setUpcoming(index.scenarios.map((entry) => entry.vanaf).filter((d) => d && d > stamp).sort()[0] || '');
    S.list = await Promise.all(live.map(async (entry) => {
      const sc = validate(await getJSON('scenarios/' + entry.bestand), entry.bestand);
      if (entry.vanaf) {
        sc.vanaf = entry.vanaf;
        sc.tot = new Date(Date.parse(entry.vanaf + 'T00:00:00') + SPEELBAAR_DAGEN * DAG);
      }
      return sc;
    }));
    const wanted = PARAMS.get('scenario');
    // Zonder keuze: het nieuwste scenario.
    S.sc = S.list.find((sc) => sc.id === wanted) || S.list[S.list.length - 1];
    acc.init(createApi(CONFIG), {
      pending: roundPayload,
      onChange() { if (S.phase === 'start') renderStart(); else if (S.phase === 'eind') acc.mountEnd(); }
    });
  } catch (err) {
    const viaFile = location.protocol === 'file:';
    return fatal(viaFile ? 'Open het spel via een webserver' : 'Er klopt iets niet in een scenario',
      viaFile ? 'De bestanden kunnen niet geladen worden vanaf een losse map. Zie LEES-MIJ.md voor het startcommando.' : err.message);
  }
  renderStart();
  try {
    world = createWorld(worldEl, S.sc.decor);
  } catch (err) {
    return fatal('Dit apparaat kan de 3D-wereld niet tonen', 'De browser ondersteunt geen WebGL, of het staat uit. Probeer een andere browser of een ander apparaat.');
  }
  tmpV = new world.THREE.Vector3();
  world.resize();
  bindWorldInput();
  requestAnimationFrame(frame);
  try {
    await world.load();
  } catch (err) {
    return fatal('Het kantoor kon niet geladen worden', String(err && err.message ? err.message : err));
  }
  worldReady = true;
  if (S.phase === 'start') renderStart();
}

// Alleen met ?debug in het adres: het spel stap voor stap aansturen om te testen.
if (PARAMS.has('debug')) {
  window.__breach = {
    S, A, D, R, PC, G, keys, ctl, defInput, snd,
    get world() { return world; },
    drawAttacks, legMeters, setTouch, get touchMode() { return touchMode; },
    stop() { running = false; },
    tick(dt, n) { for (let i = 0; i < (n || 1); i++) advance(dt || 1 / 60); }
  };
}

boot();
