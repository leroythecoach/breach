/* Breach · geluid
   De stem (vooraf opgenomen zinnen die na elkaar worden afgespeeld) en een paar
   sobere geluiden die in de browser zelf worden opgewekt. Alles is met één knop uit te zetten. */

const LS_MUTE = 'ng_breach_geluid_uit';
let muted = false;
try { muted = localStorage.getItem(LS_MUTE) === '1'; } catch (e) { /* dan gewoon aan */ }

let ctx = null;
let master = null;
let drone = null;
const player = new Audio();
player.preload = 'auto';
let queue = [];
let onLine = null;
let onEnd = null;
let speaking = false;

export const isMuted = () => muted;
// Voor het testen: wat doet de stem op dit moment?
export const voiceState = () => ({ speaking, src: player.currentSrc.split('/').pop(), paused: player.paused, time: Math.round(player.currentTime * 10) / 10, muted: player.muted, wachtrij: queue.length });

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem(LS_MUTE, muted ? '1' : '0'); } catch (e) { /* niet erg */ }
  if (master) master.gain.value = muted ? 0 : 0.9;
  player.muted = muted;
}

// Moet gebeuren tijdens een tik van de speler, anders blijft geluid op telefoons geblokkeerd.
export function unlock(firstClip) {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 0.9;
        master.connect(ctx.destination);
      }
    }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    // De speler voor de stem alvast "wakker" maken met een stille start van de eerste zin.
    // Zonder bron telt dat op een iPhone niet, en blijft het verslag daar stil.
    if (firstClip) player.src = firstClip;
    player.muted = true;
    const p = player.play();
    if (p && p.then) p.then(() => { player.pause(); player.currentTime = 0; player.muted = muted; }).catch(() => { player.muted = muted; });
  } catch (e) { /* geluid is een extra, geen voorwaarde */ }
}

/* ---------- de stem ---------- */

// lines: [{ tekst, audio }]. onLine(index) bij elke nieuwe zin, onEnd() na de laatste.
export function speak(lines, lineCb, endCb) {
  stopSpeaking();
  queue = lines.map((l, i) => ({ ...l, i }));
  onLine = lineCb || null;
  onEnd = endCb || null;
  speaking = true;
  nextLine();
}

function nextLine() {
  if (!speaking) return;
  const line = queue.shift();
  if (!line) {
    speaking = false;
    if (onEnd) onEnd();
    return;
  }
  if (onLine) onLine(line.i);
  // Zonder opname (of met het geluid uit) houden we de zin even in beeld op leestempo.
  const readMs = Math.max(1600, line.tekst.length * 62);
  let timer = null;
  const go = () => { clearTimeout(timer); player.onended = null; player.onerror = null; nextLine(); };
  if (!line.audio || muted) { timer = setTimeout(go, readMs); pending = timer; return; }
  player.src = line.audio;
  player.muted = muted;
  player.onended = () => { timer = setTimeout(go, 220); pending = timer; };
  player.onerror = () => { timer = setTimeout(go, readMs); pending = timer; };
  const p = player.play();
  if (p && p.catch) p.catch(() => { timer = setTimeout(go, readMs); pending = timer; });
}
let pending = null;

export function stopSpeaking() {
  speaking = false;
  queue = [];
  clearTimeout(pending);
  player.onended = null;
  player.onerror = null;
  try { player.pause(); } catch (e) { /* niets */ }
}

/* ---------- geluiden ---------- */

function tone(freq, dur, type, gain, slideTo) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain || 0.2, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

export const sfx = {
  tick() { tone(880, 0.05, 'square', 0.05); },
  breach() { tone(180, 0.5, 'sawtooth', 0.16, 60); tone(90, 0.7, 'sine', 0.3, 40); },
  seal() { tone(392, 0.16, 'triangle', 0.2); setTimeout(() => tone(587, 0.3, 'triangle', 0.22), 110); },
  wrong() { tone(140, 0.45, 'square', 0.16, 90); },
  alarm() { tone(660, 0.18, 'square', 0.1); setTimeout(() => tone(520, 0.22, 'square', 0.1), 200); },
  stopped() { tone(262, 0.2, 'triangle', 0.22); setTimeout(() => tone(392, 0.2, 'triangle', 0.22), 150); setTimeout(() => tone(523, 0.5, 'triangle', 0.24), 300); },
  lost() { tone(220, 0.9, 'sawtooth', 0.18, 55); },
  heartbeat() { tone(58, 0.14, 'sine', 0.5, 40); setTimeout(() => tone(52, 0.16, 'sine', 0.38, 36), 170); }
};

// Een lage, zachte toon onder het spel. level 0 = uit.
export function setDrone(level) {
  if (!ctx) return;
  if (!drone) {
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    o1.type = 'sawtooth'; o1.frequency.value = 55;
    o2.type = 'sawtooth'; o2.frequency.value = 55.7;
    f.type = 'lowpass'; f.frequency.value = 180;
    g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(master);
    o1.start(); o2.start();
    drone = { g, f };
  }
  const t = ctx.currentTime;
  drone.g.gain.cancelScheduledValues(t);
  drone.g.gain.linearRampToValueAtTime(0.07 * level, t + 0.6);
  drone.f.frequency.linearRampToValueAtTime(140 + 240 * level, t + 0.6);
}
