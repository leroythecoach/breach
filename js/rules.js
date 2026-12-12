/* Breach · spelregels van de verdediging en de score (geen tekenwerk, geen DOM).
   In de verdediging komen er meerdere aanvallen, na elkaar en soms tegelijk, elk op een
   andere plek en met een ander probleem. De speler rent ernaartoe, leest op het scherm
   wat er gebeurt en kiest de maatregel die daarbij past. Goed: na een korte installatie
   is die aanval tegengehouden. Fout: de speler staat een paar seconden stil. Een aanval
   die niet op tijd is tegengehouden, kost een deel van de buit. */

// Eén set getallen voor elk scenario, zodat scores vergelijkbaar blijven.
export const R = {
  PLAYER_SPEED: 4.2,    // loopsnelheid van de speler (meter per seconde)
  REACH: 1.9,           // zo dichtbij moet je staan om een scherm te openen (meter)

  ALARM_SEC: 3,         // aftellen voordat de eerste aanval begint
  ATTACK_SEC: 24,       // zo lang heeft de speler per aanval, van melding tot doorbraak
  WALK_PART: 0.6,       // dit deel van die tijd loopt de indringer; de rest is hij aan het kraken
  APPROACH_M: 12,       // zoveel meter loopt een indringer voordat hij er is
  HANDLE_SEC: 8,        // schatting: zo lang kost lezen, kiezen en plaatsen als je er eenmaal bent
  INSTALL_SEC: 2,       // zo lang duurt het plaatsen van de juiste maatregel
  FREEZE_SEC: 3,        // zo lang staat de speler stil na een verkeerde maatregel

  DEFENSE_POINTS: 900   // maximaal voor de verdediging, naar rato van de tegengehouden aanvallen
};

/* incidents: [{ start }] met de starttijd in seconden na het alarm.
   Per aanval:
     state    wacht | actief | gestopt | door
     p        hoe ver de aanval is (0 = net begonnen, 1 = doorgebroken)
   Verder:
     install  null of { inc, p } terwijl een maatregel geplaatst wordt
     frozen   seconden dat de speler nog stilstaat
*/
export function createDefense(incidents) {
  return {
    t: -R.ALARM_SEC,
    inc: incidents.map((i) => ({ start: i.start, state: 'wacht', p: 0 })),
    install: null,
    frozen: 0,
    mistakes: 0,
    done: false,
    events: []
  };
}

export const countOf = (st, state) => st.inc.filter((i) => i.state === state).length;
// Waar wijzen de pijlen naartoe? Naar de aanval die het eerst doorbreekt, maar alleen als die
// nog te redden is. needFor(k) geeft een schatting van de seconden die de speler nodig heeft
// om er te komen en hem af te handelen. Is er niets meer te redden, dan naar de nieuwste.
export function mostUrgent(st, needFor) {
  let best = -1;
  let fallback = -1;
  st.inc.forEach((i, k) => {
    if (i.state !== 'actief') return;
    if (fallback < 0 || i.p < st.inc[fallback].p) fallback = k;
    const left = (1 - i.p) * R.ATTACK_SEC;
    const mine = st.install && st.install.inc === k;
    if (!mine && left < (needFor ? needFor(k) : R.HANDLE_SEC)) return;
    if (best < 0 || i.p > st.inc[best].p) best = k;
  });
  return best >= 0 ? best : fallback;
}
// Waar is de indringer van een aanval? walk = deel van zijn looproute, hack = hoe ver hij is met kraken.
export function intruderAt(i) {
  return { walk: Math.min(1, i.p / R.WALK_PART), hack: Math.max(0, (i.p - R.WALK_PART) / (1 - R.WALK_PART)) };
}

// input: { choose: { inc, juist } of null }
export function stepDefense(st, dt, input) {
  st.events.length = 0;
  if (st.done) return st;
  st.t += dt;

  // de speler
  if (st.frozen > 0) {
    st.frozen = Math.max(0, st.frozen - dt);
    if (st.frozen === 0) st.events.push({ type: 'thaw' });
  } else if (input.choose && !st.install) {
    const k = input.choose.inc;
    if (st.inc[k] && st.inc[k].state === 'actief') {
      if (input.choose.juist) {
        st.install = { inc: k, p: 0 };
        st.events.push({ type: 'install', inc: k });
      } else {
        st.frozen = R.FREEZE_SEC;
        st.mistakes += 1;
        st.events.push({ type: 'freeze', inc: k });
      }
    }
  }
  if (st.install) {
    st.install.p += dt / R.INSTALL_SEC;
    if (st.install.p >= 1) {
      const k = st.install.inc;
      st.install = null;
      if (st.inc[k].state === 'actief') {
        st.inc[k].state = 'gestopt';
        st.events.push({ type: 'stopped', inc: k });
      }
    }
  }

  // de aanvallen
  st.inc.forEach((i, k) => {
    if (i.state === 'wacht' && st.t >= i.start) {
      i.state = 'actief';
      i.p = 0;
      st.events.push({ type: 'alert', inc: k });
    } else if (i.state === 'actief') {
      const before = i.p;
      i.p = Math.min(1, i.p + dt / R.ATTACK_SEC);
      if (before < R.WALK_PART && i.p >= R.WALK_PART) st.events.push({ type: 'arrive', inc: k });
      if (i.p >= 1) {
        i.state = 'door';
        st.events.push({ type: 'breach', inc: k });
        if (st.install && st.install.inc === k) st.install = null;
      }
    }
  });

  if (st.inc.every((i) => i.state === 'gestopt' || i.state === 'door')) {
    st.done = true;
    st.events.push({ type: 'done' });
  }
  return st;
}

/* Een proefspeler die een ronde doorrekent: hij gaat steeds naar de dringendste aanval die nog
   te redden is, loopt op gewone snelheid, heeft handleSec nodig om te lezen en te kiezen en
   kiest altijd goed. Geeft het aantal aanvallen dat hij tegenhoudt. Hiermee meet het spel hoe
   zwaar een loting is, zodat elke poging even zwaar blijft.
   hits: [{ start, plek }], meters(van, naar) met van = 'start' of een plek. */
export function referenceRun(hits, meters, handleSec) {
  const st = createDefense(hits);
  const dt = 0.1;
  let at = 'start';
  let trav = null;
  let read = null;
  const distTo = (plek) => (trav ? (trav.to === plek ? trav.rem : trav.rem + meters(trav.to, plek)) : meters(at, plek));
  for (let guard = 0; !st.done && guard < 20000; guard++) {
    let choose = null;
    if (!st.install && st.frozen <= 0) {
      const k = mostUrgent(st, (j) => distTo(hits[j].plek) / R.PLAYER_SPEED + handleSec + R.INSTALL_SEC);
      if (k >= 0) {
        const plek = hits[k].plek;
        if (!trav && at === plek) {
          if (!read || read.k !== k) read = { k, left: handleSec };
          read.left -= dt;
          if (read.left <= 0) { choose = { inc: k, juist: true }; read = null; }
        } else {
          read = null;
          if (!trav || trav.to !== plek) trav = { to: plek, rem: distTo(plek) };
          trav.rem -= R.PLAYER_SPEED * dt;
          if (trav.rem <= 0) { at = plek; trav = null; }
        }
      }
    }
    stepDefense(st, dt, { choose });
  }
  return countOf(st, 'gestopt');
}

export function computeScore(attackSec, st) {
  const aanval = Math.max(50, Math.round(620 - 5 * attackSec));
  const verdediging = Math.round(R.DEFENSE_POINTS * countOf(st, 'gestopt') / st.inc.length);
  return { aanval, verdediging, totaal: aanval + verdediging };
}
