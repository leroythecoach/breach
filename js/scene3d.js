/* Breach · de 3D-wereld
   Laadt het decor (het kantoor bij nacht), zet licht en camera neer en tekent de
   indringer, de Poortwachter en alles wat er in de ruimte gebeurt. Hier staan geen
   spelregels: game.js vertelt wat er moet gebeuren, dit bestand laat het zien. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Het decor is in Blender gemaakt (z omhoog); in de browser wijst y omhoog.
const B = (x, y, z = 0) => new THREE.Vector3(x, z, -y);

const RED = 0xff4d4d;
const GREEN = 0x2fd072;
const EYE = 1.55;       // ooghoogte van de camera in de aanval
const CUT = 1.45;       // op deze hoogte snijden we het kantoor open in de verdediging

/* Elk decor heeft een vaste set plekken. Een scenario verwijst naar een plek met
   zijn naam ("plek": "receptie"); de posities horen bij het decor, niet bij het scenario. */
export const DECORS = {
  kantoor: {
    file: 'assets/3d/kantoor.glb',
    start: B(-11.3, -4.5),
    overzicht: { pos: B(-10.9, -6.6, 1.7), kijk: B(-2.5, 1.5, 1.2) },
    // Het netwerk van looproutes: knooppunten (Blender-coördinaten) en welke er direct met elkaar
    // verbonden zijn. Hiermee vinden de pijlen en de indringers vanaf elke plek de weg.
    // Een knooppunt met de naam van een plek is waar je bij die plek staat.
    net: {
      punten: {
        ingang: [-11.3, -4.5], hal: [-6.2, -4.3], balie: [-3.7, -2.4], achterbalie: [-1.3, -2.1], receptie: [-0.6, -4.4],
        gang0: [-0.6, 0.3], gang1: [0.75, 0.3], kantoordeur: [0.75, 1.75], werkplek: [1.35, 2.45],
        gang2: [2.4, 0.3], archiefdeur: [2.4, -1.6], kamer1: [3.4, -2.2], kamer2: [9.8, -2.2], partnerbureau: [10.5, -3.0],
        kamer3: [10.6, -5.6], kamer4: [7.2, -6.5], archief: [5.4, -6.6]
      },
      lijnen: [
        ['ingang', 'hal'], ['hal', 'balie'], ['balie', 'achterbalie'], ['achterbalie', 'receptie'], ['achterbalie', 'gang0'],
        ['balie', 'gang0'], ['receptie', 'gang0'], ['gang0', 'gang1'], ['gang1', 'kantoordeur'], ['kantoordeur', 'werkplek'],
        ['gang1', 'gang2'], ['gang2', 'archiefdeur'], ['archiefdeur', 'kamer1'], ['kamer1', 'kamer2'], ['kamer2', 'partnerbureau'],
        ['partnerbureau', 'kamer3'], ['kamer3', 'kamer4'], ['kamer4', 'archief'], ['kamer1', 'archief']
      ]
    },
    plekken: {
      receptie: {
        doel: B(-2.4, -5.2, 1.0), sta: B(-0.6, -4.4), cam: B(-0.35, -4.2, EYE),
        scherm: 'B_Monitor_ScreenGreen_after_hours001',
        // om de balie heen: de computer staat aan de kant van de receptionist
        naar: [[-11.3, -4.5], [-6.2, -4.3], [-3.7, -2.4], [-1.3, -2.1], [-0.6, -4.4]]
      },
      werkplek: {
        doel: B(2.15, 3.6, 1.0), sta: B(1.35, 2.45), cam: B(1.45, 2.2, 1.4),
        scherm: 'B_Monitor_ScreenNeutral_after_hours',
        naar: [[-0.6, -4.4], [-0.6, 0.3], [0.75, 0.3], [0.75, 1.75], [1.35, 2.45]]
      },
      partnerbureau: {
        doel: B(9.0, -4.0, 0.9), sta: B(10.5, -3.0), cam: B(10.4, -2.75, EYE),
        scherm: 'B_Laptop_ScreenNeutral_after_hours',
        naar: [[1.35, 2.45], [0.75, 1.75], [0.75, 0.3], [2.4, 0.3], [2.4, -1.6], [3.4, -2.2], [9.8, -2.2], [10.5, -3.0]]
      },
      archief: {
        doel: B(5.4, -7.6, 0.8), sta: B(5.4, -6.6), cam: B(5.4, -4.7, EYE),
        kasten: true,
        naar: [[10.5, -3.0], [10.6, -5.6], [7.2, -6.5], [5.4, -6.6]]
      }
    }
  }
};

const ease = (u) => u * u * (3 - 2 * u);
const clamp01 = (u) => Math.max(0, Math.min(1, u));

export function createWorld(container, decorId) {
  const decor = DECORS[decorId];
  if (!decor) throw new Error('Onbekend decor "' + decorId + '"');

  const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const renderer = new THREE.WebGLRenderer({ antialias: !coarse, powerPreference: 'high-performance' });
  // Scherpte: begint op wat het scherm aankan, en kan tijdens het spelen omlaag (lowerQuality).
  const basePixelRatio = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);
  const QUALITY = [1, 0.8, 0.64, 0.5];
  let quality = 0;
  renderer.setPixelRatio(basePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.localClippingEnabled = true;
  renderer.domElement.className = 'world';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x040506);
  scene.fog = new THREE.FogExp2(0x05070a, 0.03);

  const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 120);
  camera.position.copy(decor.overzicht.pos);
  const lookNow = decor.overzicht.kijk.clone();
  camera.lookAt(lookNow);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.5, 0.86);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* ---------- licht ---------- */

  const hemi = new THREE.HemisphereLight(0xa9bfe6, 0x1a1d22, 1.5);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fb0f0, 0.7);   // door de ramen aan de noordkant
  moon.position.copy(B(4, 20, 9));
  scene.add(moon);
  const fill = new THREE.DirectionalLight(0x9db4d6, 0.0);   // extra licht van boven, alleen in de verdediging
  fill.position.set(2, 18, 10);
  scene.add(fill);
  // Groene gloed van de lichtlijnen in de gang en bij de receptie.
  [[-8, 0.25], [-2, 0.25], [4, 0.25], [10, 0.25], [-2.3, -4.5]].forEach(([x, y]) => {
    const l = new THREE.PointLight(GREEN, 1.6, 8, 1.6);
    l.position.copy(B(x, y, 1.5));
    scene.add(l);
  });

  // Donkere grond rond het gebouw, zodat het kantoor van bovenaf niet in het niets hangt.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.3;
  scene.add(ground);
  const grid = new THREE.GridHelper(160, 80, 0x1a2026, 0x12161b);
  grid.position.y = -0.28;
  scene.add(grid);

  /* ---------- het decor ---------- */

  const office = new THREE.Group();
  scene.add(office);
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), CUT);
  const officeMaterials = new Set();
  const byName = {};
  let cutView = false;
  const solid = [];
  let ceiling = [];

  function tuneMaterial(m) {
    const n = m.name || '';
    if (n.startsWith('NG_Glass')) {
      m.transparent = true; m.opacity = 0.2; m.depthWrite = false;
      m.color.set(0x9fd8cc); m.roughness = 0.1; m.metalness = 0;
      m.emissive = new THREE.Color(0x0c2420); m.emissiveIntensity = 1;
    } else if (n.startsWith('NG_Walnut')) {
      m.color.set(0x3a2314); m.roughness = 0.55;
    } else if (n.startsWith('NG_CityGlow')) {
      m.color.set(0x000000); m.emissive = new THREE.Color(0x0a1838); m.emissiveIntensity = 1; m.fog = false;
    } else if (n.startsWith('NG_Emit')) {
      m.emissiveIntensity = n.includes('Green') ? 2.2 : 1.2;
    } else if (n.startsWith('NG_Screen')) {
      m.emissive = new THREE.Color(n.includes('Green') ? 0x1ea85a : n.includes('Neutral') ? 0x6f8fd0 : 0x000000);
      m.emissiveIntensity = n.includes('Off') ? 0 : 1.1;
    } else if (n.startsWith('NG_FloorStone')) {
      m.color.set(0x1b1f24); m.roughness = 0.9; m.metalness = 0;
    } else if (n.startsWith('NG_Carpet')) {
      m.color.set(0x1a1e23); m.roughness = 0.95; m.metalness = 0;
    } else if (n.startsWith('NG_Ceiling')) {
      m.color.set(0x0c0d10); m.roughness = 1; m.metalness = 0;
    } else if (n.startsWith('NG_Paper') || n.startsWith('NG_FolderCard') || n.startsWith('NG_Ceramic') || n.startsWith('NG_Brass') || n.startsWith('NG_Steel') || n.startsWith('NG_Book')) {
      m.color.multiplyScalar(n.startsWith('NG_Book') ? 3 : 0.45);
    } else {
      // De kleuren zijn afgesteld op een rekenintensieve render waarin licht doorkaatst.
      // Hier tillen we ze op tot een donkergrijs dat in het halfdonker nog vorm laat zien.
      const c = m.color;
      c.multiplyScalar(4);
      c.r = Math.max(c.r, 0.034); c.g = Math.max(c.g, 0.038); c.b = Math.max(c.b, 0.046);
      m.metalness = Math.min(m.metalness, 0.35);
      m.roughness = Math.max(m.roughness, 0.5);
    }
    m.side = THREE.DoubleSide;
  }

  function load(onProgress) {
    const draco = new DRACOLoader();
    draco.setDecoderPath('vendor/three/addons/libs/draco/gltf/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    return new Promise((resolve, reject) => {
      loader.load(decor.file, (gltf) => {
        gltf.scene.traverse((o) => {
          if (o.name) byName[o.name] = o;
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => { if (!officeMaterials.has(m)) { officeMaterials.add(m); tuneMaterial(m); } });
        });
        ceiling = Object.keys(byName).filter((n) => /^B_Ceiling/.test(n)).map((n) => byName[n]);
        // Waar de speler niet doorheen mag: muren, glas en grote meubels. Stoelen en kleine spullen niet,
        // anders blijf je bij een bureau steeds haken.
        const SOLID = /^B_(Walls|Partition|Window|Door|WorkDesk|MeetingTable|ReceptionDesk|ExecDesk|FilingCabinet|Bookshelf|Credenza)/;
        gltf.scene.traverse((o) => {
          if (o.isMesh && (SOLID.test(o.name) || (o.parent && SOLID.test(o.parent.name)))) solid.push(o);
        });
        office.add(gltf.scene);
        office.updateMatrixWorld(true);
        buildStations();
        buildArrows();
        draco.dispose();
        resolve();
      }, (ev) => { if (onProgress && ev.total) onProgress(ev.loaded / ev.total); }, reject);
    });
  }

  /* ---------- plekken: markering, schermen, routes ---------- */

  const stations = {};   // per plek: gegevens uit het decor plus de 3D-onderdelen
  const order = Object.keys(decor.plekken);

  function curveFor(points, endAt) {
    const pts = points.map(([x, y]) => B(x, y, 0));
    if (endAt) pts[pts.length - 1] = endAt.clone().setY(0);
    return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
  }

  function buildStations() {
    order.forEach((id) => {
      const p = decor.plekken[id];
      const st = { id, ...p, state: 'idle', screenMats: [] };
      st.walk = curveFor(p.naar);                 // de weg van de indringer, over de vloer
      st.walkLen = st.walk.getLength();
      st.camPath = curveFor(p.naar, p.cam);       // de weg van de camera in de aanval
      st.camLen = st.camPath.getLength();

      // markering die naar de camera gekeerd blijft
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.3, 0.014, 8, 48),
        new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.9, depthTest: false })
      );
      ring.position.copy(p.doel);
      ring.renderOrder = 10;
      ring.visible = false;
      scene.add(ring);
      st.ring = ring;
      const fillRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.36, 0.03, 8, 64, 0.001),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false })
      );
      fillRing.position.copy(p.doel);
      fillRing.renderOrder = 11;
      fillRing.visible = false;
      scene.add(fillRing);
      st.fillRing = fillRing;

      // schijf op de vloer: in de verdediging van bovenaf te zien
      const pad = new THREE.Mesh(
        new THREE.RingGeometry(0.7, 0.95, 48),
        new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
      );
      pad.rotation.x = -Math.PI / 2;
      pad.position.copy(p.sta).setY(0.03);
      pad.visible = false;
      scene.add(pad);
      st.pad = pad;

      // lichtje bij het doel, kleurt mee met wat er gebeurt
      const glow = new THREE.PointLight(RED, 0, 5, 1.5);
      glow.position.copy(p.doel).add(new THREE.Vector3(0, 0.25, 0));
      scene.add(glow);
      st.glow = glow;

      // groene afsluiting die blijft staan als de plek beveiligd is
      const shield = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 0.95, 1.7, 40, 1, true),
        new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      shield.position.copy(p.sta).setY(0.85);
      shield.visible = false;
      scene.add(shield);
      st.shield = shield;

      // dunne lichtzuil boven de plek, ook door muren heen te zien: daar moet je naartoe
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 2.9, 8, 1, true),
        new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false })
      );
      pillar.position.copy(p.sta).setY(1.45);
      pillar.renderOrder = 9;
      pillar.visible = false;
      scene.add(pillar);
      st.pillar = pillar;

      if (p.scherm && byName[p.scherm]) {
        byName[p.scherm].traverse((o) => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const next = mats.map((m) => {
            if (!/^NG_Screen/.test(m.name)) return m;
            const c = m.clone();
            c.userData.base = { color: c.emissive.clone(), intensity: c.emissiveIntensity };
            st.screenMats.push(c);
            return c;
          });
          o.material = Array.isArray(o.material) ? next : next[0];
        });
      }
      if (p.kasten) buildCabinetFx(st);
      stations[id] = st;
    });
  }

  // Bij de dossierkasten: lades die openschuiven en papieren die wegvliegen.
  function buildCabinetFx(st) {
    st.drawers = [];
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b1f25, emissive: RED, emissiveIntensity: 0.0, roughness: 0.6, metalness: 0.2 });
    st.drawerMat = mat;
    for (let i = 0; i < 9; i++) {
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.27, 0.5), mat);
      const home = B(1.75 + i * 0.92, -7.6, 0.2 + ((i * 2) % 4) * 0.31);
      d.position.copy(home);
      d.userData = { home, out: 0, delay: (i * 7 % 9) * 0.12 };
      d.visible = false;
      scene.add(d);
      st.drawers.push(d);
    }
    const count = 48;
    const geo = new THREE.PlaneGeometry(0.1, 0.14);
    const pm = new THREE.MeshBasicMaterial({ color: 0xf3efe2, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    const papers = new THREE.InstancedMesh(geo, pm, count);
    papers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    papers.visible = false;
    papers.frustumCulled = false;
    scene.add(papers);
    st.papers = papers;
    st.paperSeeds = Array.from({ length: count }, (_, i) => ({ off: i / count, x: 1.6 + Math.random() * 7.8, h: 0.4 + Math.random() * 0.8, spin: Math.random() * 6, side: Math.random() - 0.5 }));
    st.paperFlow = 0;       // 0 = uit, 1 = volle stroom
    st.paperTarget = st.sta.clone().setY(1.2);
  }

  const dummy = new THREE.Object3D();
  function updateCabinet(st, dt, t) {
    if (!st.drawers) return;
    const open = st.state === 'breached' || st.state === 'copy';
    st.drawerMat.emissiveIntensity += ((open ? 0.06 : 0) - st.drawerMat.emissiveIntensity) * Math.min(1, dt * 4);
    st.drawers.forEach((d) => {
      const want = open ? 1 : 0;
      d.userData.out += (want - d.userData.out) * Math.min(1, dt * 3);
      d.visible = d.userData.out > 0.02;
      d.position.copy(d.userData.home);
      d.position.z -= 0.36 * d.userData.out;     // naar het noorden, de kamer in
    });
    st.paperFlow += ((st.state === 'copy' ? 1 : 0) - st.paperFlow) * Math.min(1, dt * 2.5);
    st.papers.visible = st.paperFlow > 0.02;
    if (!st.papers.visible) return;
    st.paperSeeds.forEach((s, i) => {
      const u = (t * 0.45 + s.off) % 1;
      const from = B(s.x, -7.4, s.h);
      const p = from.lerp(st.paperTarget, ease(u));
      p.y += Math.sin(u * Math.PI) * (0.5 + s.h * 0.4);
      p.x += s.side * Math.sin(u * Math.PI) * 0.8;
      dummy.position.copy(p);
      dummy.rotation.set(s.spin + t * 3, s.spin * 2 + t * 2, t * 4 + s.spin);
      const sc = (u < 0.1 ? u / 0.1 : u > 0.85 ? (1 - u) / 0.15 : 1) * st.paperFlow;
      dummy.scale.setScalar(Math.max(0.001, sc));
      dummy.updateMatrix();
      st.papers.setMatrixAt(i, dummy.matrix);
    });
    st.papers.instanceMatrix.needsUpdate = true;
  }

  // state: idle | target (aan de beurt) | breached | copy | sealed
  function setStation(id, state) {
    const st = stations[id];
    if (!st) return;
    st.state = state;
    const red = state === 'breached' || state === 'copy';
    const green = state === 'sealed';
    st.screenMats.forEach((m) => {
      if (red) { m.emissive.set(RED); m.emissiveIntensity = 2.4; }
      else if (green) { m.emissive.set(GREEN); m.emissiveIntensity = 2.0; }
      else { m.emissive.copy(m.userData.base.color); m.emissiveIntensity = m.userData.base.intensity; }
    });
    st.glow.color.set(green ? GREEN : RED);
    st.glow.intensity = red ? (st.kasten ? 4 : 6) : green ? 6 : state === 'target' ? 2.5 : 0;
    st.ring.material.color.set(green ? GREEN : RED);
    st.pad.material.color.set(green ? GREEN : RED);
    // De groene koker is alleen van bovenaf te zien; als je er zelf in staat, vult hij je hele beeld.
    st.shield.visible = green && cutView;
    if (green) { st.shield.material.opacity = 0.9; st.shield.scale.set(0.2, 1, 0.2); }
  }

  /* ---------- figuren ---------- */

  function makeFigure(color, tall) {
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.6, metalness: 0.3, emissive: color, emissiveIntensity: 0.06 });
    const lit = new THREE.MeshBasicMaterial({ color });
    const h = tall ? 1.95 : 1.78;
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.46, h * 0.86, 16, 1, true), dark);
    cloak.position.y = h * 0.43;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, h * 0.5, 6, 12), dark);
    body.position.y = h * 0.52;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), dark);
    head.position.y = h * 0.9;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.04), lit);
    visor.position.set(0, h * 0.91, 0.16);
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.74, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.04;
    const light = new THREE.PointLight(color, 9, 6, 1.6);
    light.position.y = 1.3;
    g.add(cloak, body, head, visor, halo, light);
    if (tall) {
      // de rode lijn langs de cape en het groene embleem van de Poortwachter
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.03, h * 0.8, 0.03), new THREE.MeshBasicMaterial({ color: 0xa01818 }));
      line.position.set(0.28, h * 0.42, 0.22);
      line.rotation.z = 0.2;
      const crest = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.12), lit);
      crest.position.set(0, h * 0.66, 0.215);
      g.add(line, crest);
    }
    g.userData = { dark, lit, halo, light, color: new THREE.Color(color), h };
    g.visible = false;
    scene.add(g);
    return g;
  }
  // Er kunnen meerdere indringers tegelijk in het kantoor zijn. Elk heeft een merkteken
  // boven het hoofd dat ook door muren heen te zien is.
  const intruders = [0, 1, 2, 3].map(() => {
    const f = makeFigure(RED, false);
    const mark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16),
      new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false })
    );
    mark.position.y = 2.25;
    mark.renderOrder = 12;
    f.add(mark);
    f.userData.mark = mark;
    return f;
  });
  const intruder = intruders[0];
  const guard = makeFigure(GREEN, true);

  // rode vonken als de indringer wordt tegengehouden
  const sparkCount = 90;
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sparkCount * 3), 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ color: RED, size: 0.09, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  const sparkVel = Array.from({ length: sparkCount }, () => new THREE.Vector3());
  let sparkLife = 0;
  function burst(at, color) {
    const pos = sparkGeo.attributes.position;
    for (let i = 0; i < sparkCount; i++) {
      pos.setXYZ(i, at.x, at.y + 0.9, at.z);
      sparkVel[i].set(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize().multiplyScalar(1 + Math.random() * 3.2);
    }
    pos.needsUpdate = true;
    sparks.material.color.set(color);
    sparkLife = 1;
  }

  /* ---------- de speler: zelf lopen ---------- */

  const player = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, vel: new THREE.Vector3(), step: 0, radius: 0.32, speed: 4.2 };
  const ray = new THREE.Raycaster();
  const rayFrom = new THREE.Vector3();
  const rayDir = new THREE.Vector3();

  function setPlayer(pos, lookAt) {
    player.pos.copy(pos).setY(0);
    player.vel.set(0, 0, 0);
    player.pitch = -0.04;
    if (lookAt) player.yaw = Math.atan2(-(lookAt.x - pos.x), -(lookAt.z - pos.z));
    cam.mode = 'fp';
  }

  // Staat er binnen 'reach' iets in de weg, gezien vanaf de speler in deze richting?
  function blocked(dx, dz, reach) {
    rayDir.set(dx, 0, dz).normalize();
    const px = -rayDir.z;
    const pz = rayDir.x;
    for (const side of [0, -0.22, 0.22]) {
      // enkelhoogte, net onder een bureaublad (0,75 m) en borsthoogte: zo houdt ook een tafel op dunne poten je tegen
      for (const h of [0.3, 0.73, 1.05]) {
        rayFrom.set(player.pos.x + px * side, h, player.pos.z + pz * side);
        ray.set(rayFrom, rayDir);
        ray.far = reach;
        if (ray.intersectObjects(solid, false).length) return true;
      }
    }
    return false;
  }

  // move: { x: opzij (-1..1), z: vooruit (-1..1) }, look: { dx, dy } in radialen
  function stepPlayer(dt, move, look) {
    player.yaw -= look.dx;
    player.pitch = Math.max(-1.1, Math.min(1.1, player.pitch - look.dy));
    let mx = move.x;
    let mz = move.z;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    const wantX = (-sin * mz + cos * mx) * player.speed;
    const wantZ = (-cos * mz - sin * mx) * player.speed;
    const k = Math.min(1, dt * 12);
    player.vel.x += (wantX - player.vel.x) * k;
    player.vel.z += (wantZ - player.vel.z) * k;
    const stepX = player.vel.x * dt;
    const stepZ = player.vel.z * dt;
    // per as apart, zodat je langs een muur blijft glijden in plaats van vast te lopen
    if (Math.abs(stepX) > 1e-5) {
      if (blocked(Math.sign(stepX), 0, player.radius + Math.abs(stepX))) player.vel.x = 0;
      else player.pos.x += stepX;
    }
    if (Math.abs(stepZ) > 1e-5) {
      if (blocked(0, Math.sign(stepZ), player.radius + Math.abs(stepZ))) player.vel.z = 0;
      else player.pos.z += stepZ;
    }
    const speedNow = Math.hypot(player.vel.x, player.vel.z);
    player.step += speedNow * dt * 2.1;
    return speedNow;
  }

  // Hoe ver is een punt, en hoeveel moet je draaien om het voor je te hebben? (+ is rechts)
  function relativeTo(v) {
    const dx = v.x - player.pos.x;
    const dz = v.z - player.pos.z;
    const want = Math.atan2(-dx, -dz);
    let diff = player.yaw - want;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return { dist: Math.hypot(dx, dz), angle: diff };
  }

  /* ---------- de weg vinden ---------- */

  const net = { pos: {}, links: {} };
  Object.keys(decor.net.punten).forEach((k) => { const [x, y] = decor.net.punten[k]; net.pos[k] = B(x, y, 0); net.links[k] = []; });
  decor.net.lijnen.forEach(([a, b]) => { net.links[a].push(b); net.links[b].push(a); });

  // Is er vrije doorgang in een rechte lijn tussen twee punten?
  function clearLine(a, b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return true;
    rayDir.set(dx / len, 0, dz / len);
    for (const h of [0.3, 0.73, 1.05]) {
      rayFrom.set(a.x, h, a.z);
      ray.set(rayFrom, rayDir);
      ray.far = len;
      if (ray.intersectObjects(solid, false).length) return false;
    }
    return true;
  }

  // Kortste weg over het netwerk tussen twee knooppunten.
  function netRoute(from, to) {
    const dist = {};
    const prev = {};
    const open = new Set(Object.keys(net.pos));
    Object.keys(net.pos).forEach((k) => { dist[k] = Infinity; });
    dist[from] = 0;
    while (open.size) {
      let u = null;
      open.forEach((k) => { if (u === null || dist[k] < dist[u]) u = k; });
      if (u === to || dist[u] === Infinity) break;
      open.delete(u);
      net.links[u].forEach((v) => {
        const d = dist[u] + net.pos[u].distanceTo(net.pos[v]);
        if (d < dist[v]) { dist[v] = d; prev[v] = u; }
      });
    }
    const path = [to];
    while (path[0] !== from && prev[path[0]]) path.unshift(prev[path[0]]);
    return path[0] === from ? path : [to];
  }

  // De weg van een willekeurig punt naar een knooppunt, als rij punten op de vloer.
  function pathTo(from, target) {
    const start = new THREE.Vector3(from.x, 0, from.z);
    const names = Object.keys(net.pos).sort((a, b) => net.pos[a].distanceTo(start) - net.pos[b].distanceTo(start));
    const first = names.find((k) => clearLine(start, net.pos[k])) || names[0];
    const route = netRoute(first, target).map((k) => net.pos[k]);
    // sla punten over waar je in een rechte lijn voorbij kunt
    while (route.length > 1 && clearLine(start, route[1])) route.shift();
    return [start].concat(route);
  }
  const pathLength = (pts) => pts.reduce((sum, p, i) => (i ? sum + p.distanceTo(pts[i - 1]) : 0), 0);
  // De weg van de indringer: de laatste 'meters' van de route vanaf de ingang naar een plek.
  function approach(target, meters) {
    const pts = netRoute('ingang', target).map((k) => net.pos[k].clone());
    let left = meters;
    for (let i = pts.length - 1; i > 0; i--) {
      const d = pts[i].distanceTo(pts[i - 1]);
      if (d >= left) {
        const cut = pts[i].clone().lerp(pts[i - 1], left / d);
        return [cut].concat(pts.slice(i));
      }
      left -= d;
    }
    return pts;
  }
  // Een figuur op een deel (0 tot 1) van een pad zetten, met de neus in de looprichting.
  function placeOnPath(figure, pts, u, face) {
    const total = pathLength(pts);
    let want = clamp01(u) * total;
    for (let i = 1; i < pts.length; i++) {
      const d = pts[i].distanceTo(pts[i - 1]);
      if (want <= d || i === pts.length - 1) {
        const k = d > 0 ? Math.min(1, want / d) : 1;
        figure.position.lerpVectors(pts[i - 1], pts[i], k);
        const to = u >= 0.999 && face ? face : pts[i];
        figure.rotation.y = Math.atan2(to.x - figure.position.x, to.z - figure.position.z);
        figure.position.y = Math.abs(Math.sin(time * 9)) * 0.03;
        return;
      }
      want -= d;
    }
  }
  // Voor het testen: welke verbindingen van het netwerk lopen door een muur of een meubel?
  function checkNet() {
    return decor.net.lijnen.filter(([a, b]) => !clearLine(net.pos[a], net.pos[b])).map(([a, b]) => a + '-' + b);
  }

  /* ---------- pijlen op de vloer ---------- */

  const ARROWS = 48;
  let arrows = null;
  let arrowCount = 0;
  const arrowTint = new THREE.Color(RED);
  const arrowCol = new THREE.Color();

  function buildArrows() {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.24); shape.lineTo(0.24, 0); shape.lineTo(0.24, -0.13); shape.lineTo(0, 0.11); shape.lineTo(-0.24, -0.13); shape.lineTo(-0.24, 0);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);     // plat op de vloer, punt naar voren
    arrows = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }), ARROWS);
    arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    arrows.frustumCulled = false;
    arrows.visible = false;
    arrows.count = 0;
    for (let i = 0; i < ARROWS; i++) arrows.setColorAt(i, arrowCol.set(0x000000));
    scene.add(arrows);
  }

  // Leg pijlen langs de route naar een plek. id null = geen pijlen.
  function setArrows(id, color) {
    if (!arrows) return;
    if (!id) { arrows.visible = false; arrowCount = 0; return; }
    const st = stations[id];
    arrowTint.set(color);
    arrowCount = Math.min(ARROWS, Math.max(2, Math.floor(st.walkLen / 0.85)));
    for (let i = 0; i < arrowCount; i++) {
      const u = 0.04 + 0.93 * (i / (arrowCount - 1));
      st.walk.getPointAt(u, tmp);
      st.walk.getTangentAt(u, tmp2);
      dummy.position.set(tmp.x, 0.035, tmp.z);
      dummy.rotation.set(0, Math.atan2(-tmp2.x, -tmp2.z), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      arrows.setMatrixAt(i, dummy.matrix);
    }
    arrows.count = arrowCount;
    arrows.instanceMatrix.needsUpdate = true;
    arrows.visible = true;
  }

  // Leg pijlen langs een pad (een rij punten). Een leeg pad = geen pijlen.
  function setArrowsPath(pts, color) {
    if (!arrows) return;
    if (!pts || pts.length < 2) { arrows.visible = false; arrowCount = 0; return; }
    arrowTint.set(color);
    let n = 0;
    let carry = 1.1;                 // de eerste pijl ligt iets voor je voeten
    for (let i = 1; i < pts.length && n < ARROWS; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const d = a.distanceTo(b);
      const yaw = Math.atan2(-(b.x - a.x), -(b.z - a.z));
      let at = carry;
      while (at <= d && n < ARROWS) {
        dummy.position.lerpVectors(a, b, at / d).setY(0.035);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        arrows.setMatrixAt(n++, dummy.matrix);
        at += 0.9;
      }
      carry = at - d;
    }
    arrowCount = n;
    arrows.count = n;
    arrows.instanceMatrix.needsUpdate = true;
    arrows.visible = n > 0;
  }

  function updateArrows() {
    if (!arrows || !arrows.visible) return;
    for (let i = 0; i < arrowCount; i++) {
      const wave = Math.max(0, Math.sin(time * 5 - i * 0.55));
      arrows.setColorAt(i, arrowCol.copy(arrowTint).multiplyScalar(0.18 + 0.82 * wave * wave));
    }
    arrows.instanceColor.needsUpdate = true;
  }

  /* ---------- camera ---------- */

  const cam = {
    mode: 'free',            // free | rail | follow
    from: new THREE.Vector3(), to: new THREE.Vector3(), lookFrom: new THREE.Vector3(), lookTo: new THREE.Vector3(),
    t: 0, dur: 1, done: null,
    rail: null,              // { st, u, speed, done }
    follow: new THREE.Vector3(), shake: 0
  };
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();

  // Rustige overgang naar een vast standpunt.
  function moveTo(pos, look, seconds, done) {
    cam.mode = 'free';
    cam.from.copy(camera.position); cam.to.copy(pos);
    cam.lookFrom.copy(lookNow); cam.lookTo.copy(look);
    cam.t = 0; cam.dur = Math.max(0.01, seconds); cam.done = done || null;
  }
  // In de aanval: de camera loopt zelf over de route naar een plek.
  function travelTo(id, speed, done) {
    const st = stations[id];
    cam.mode = 'rail';
    cam.rail = { st, u: 0, speed, done: done || null, startPos: camera.position.clone() };
  }
  function followOn(target) { cam.mode = 'follow'; cam.follow.copy(target); }

  function updateCamera(dt) {
    if (cam.mode === 'free') {
      if (cam.t < 1) {
        cam.t = Math.min(1, cam.t + dt / cam.dur);
        const u = ease(cam.t);
        camera.position.lerpVectors(cam.from, cam.to, u);
        lookNow.lerpVectors(cam.lookFrom, cam.lookTo, u);
        if (cam.t >= 1 && cam.done) { const fn = cam.done; cam.done = null; fn(); }
      }
    } else if (cam.mode === 'rail') {
      const r = cam.rail;
      const len = r.st.camLen;
      // rustig optrekken en afremmen
      const edge = Math.min(1, Math.min(r.u, 1 - r.u) * len / 1.6 + 0.25);
      r.u = Math.min(1, r.u + (r.speed * edge * dt) / len);
      r.st.camPath.getPointAt(r.u, tmp);
      tmp.y = EYE;
      // de eerste meters vloeiend vanaf waar de camera stond
      const blend = clamp01((r.u * len) / 1.5);
      camera.position.lerpVectors(r.startPos, tmp, ease(blend));
      camera.position.y += (r.st.cam.y - EYE) * ease(r.u);
      // eerst vooruit kijken, het laatste stuk naar het doel
      r.st.camPath.getPointAt(Math.min(1, r.u + 2.2 / len), tmp2);
      tmp2.y = 1.35;
      const toGoal = ease(clamp01((r.u - 0.55) / 0.4));
      tmp2.lerp(r.st.doel, toGoal);
      lookNow.lerp(tmp2, Math.min(1, dt * 3.2));
      if (r.u >= 1 && r.done) { const fn = r.done; r.done = null; fn(); }
    } else if (cam.mode === 'fp') {
      const bob = Math.sin(player.step) * 0.035 * Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 2);
      camera.position.set(player.pos.x, EYE + 0.05 + bob, player.pos.z);
      camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
      if (cam.shake > 0) {
        camera.position.x += (Math.random() - 0.5) * cam.shake;
        camera.position.y += (Math.random() - 0.5) * cam.shake;
        cam.shake = Math.max(0, cam.shake - dt * 0.6);
      }
      // onthoud waar we naar keken, voor een vloeiende overgang naar een ander camerastandpunt
      camera.getWorldDirection(tmp);
      lookNow.copy(camera.position).addScaledVector(tmp, 4);
      return;
    } else if (cam.mode === 'follow') {
      // van schuin boven, vanuit het zuiden, met de indringer in beeld
      const aspect = camera.aspect;
      const dist = aspect < 1 ? 25 : 19;
      tmp.copy(cam.follow).add(new THREE.Vector3(0, dist * 0.84, dist * 0.56));
      camera.position.lerp(tmp, Math.min(1, dt * 2.2));
      lookNow.lerp(cam.follow, Math.min(1, dt * 2.6));
    }
    camera.lookAt(lookNow);
    if (cam.shake > 0) {
      camera.position.x += (Math.random() - 0.5) * cam.shake;
      camera.position.y += (Math.random() - 0.5) * cam.shake;
      cam.shake = Math.max(0, cam.shake - dt * 0.6);
    }
  }

  /* ---------- aanzicht: aanval (binnen) of verdediging (opengewerkt) ---------- */

  function setView(view) {
    const cut = view === 'defense';
    cutView = cut;
    officeMaterials.forEach((m) => { m.clippingPlanes = cut ? [cutPlane] : null; m.needsUpdate = true; });
    ceiling.forEach((o) => { o.visible = !cut; });
    applyFov();
    scene.fog.density = cut ? 0.006 : 0.03;
    hemi.intensity = cut ? 3.4 : 1.5;
    fill.intensity = cut ? 1.6 : 0;
    bloom.strength = cut ? 0.45 : 0.55;
    order.forEach((id) => {
      const st = stations[id];
      st.pad.visible = cut;
      st.ring.visible = false;
      st.fillRing.visible = false;
      st.pillar.visible = false;
    });
  }

  /* ---------- per beeld ---------- */

  let time = 0;
  function update(dt) {
    time += dt;
    updateCamera(dt);
    updateArrows();
    intruders.forEach((f) => {
      if (!f.visible) return;
      f.userData.mark.rotation.y = time * 2;
      // Sta je bovenop een indringer, dan zou je dwars door zijn hoofd kijken. Dan valt zijn
      // lijf weg; de ring op de grond, het licht en het teken boven hem blijven.
      const near = !cutView && Math.hypot(camera.position.x - f.position.x, camera.position.z - f.position.z) < 0.85;
      f.children.forEach((c) => { if (c !== f.userData.mark && c !== f.userData.halo && !c.isLight) c.visible = !near; });
    });
    order.forEach((id) => {
      const st = stations[id];
      if (!st) return;
      if (st.ring.visible) {
        st.ring.quaternion.copy(camera.quaternion);
        const s = 1 + 0.12 * Math.sin(time * 5);
        st.ring.scale.setScalar(s);
        st.fillRing.quaternion.copy(camera.quaternion);
      }
      if (st.pad.visible) st.pad.material.opacity = st.state === 'sealed' ? 0.9 : 0.55 + 0.35 * Math.sin(time * 4);
      if (st.shield.visible) {
        const k = Math.min(1, dt * 5);
        st.shield.scale.x += (1 - st.shield.scale.x) * k;
        st.shield.scale.z = st.shield.scale.x;
        st.shield.material.opacity += (0.16 + 0.05 * Math.sin(time * 3) - st.shield.material.opacity) * Math.min(1, dt * 2);
      }
      updateCabinet(st, dt, time);
    });
    intruders.concat(guard).forEach((f) => {
      if (!f.visible) return;
      f.userData.halo.scale.setScalar(1 + 0.1 * Math.sin(time * 6));
    });
    if (sparkLife > 0) {
      sparkLife = Math.max(0, sparkLife - dt * 1.1);
      const pos = sparkGeo.attributes.position;
      for (let i = 0; i < sparkCount; i++) {
        pos.setXYZ(i, pos.getX(i) + sparkVel[i].x * dt, pos.getY(i) + sparkVel[i].y * dt, pos.getZ(i) + sparkVel[i].z * dt);
        sparkVel[i].y -= 2.5 * dt;
      }
      pos.needsUpdate = true;
      sparks.material.opacity = sparkLife;
    }
    composer.render();
  }

  function resize() {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    camera.aspect = w / h;
    applyFov();
  }
  // Op een staand scherm zou je door een smalle kier kijken. Daarom gaat de kijkhoek daar omhoog.
  function applyFov() {
    const base = cutView ? 42 : 68;
    const widen = Math.max(1, Math.min(1.5, 1.3 / camera.aspect));
    camera.fov = 2 * Math.atan(Math.tan(base * Math.PI / 360) * widen) * 180 / Math.PI;
    camera.updateProjectionMatrix();
  }
  // Eén stap minder scherp (en daarna zonder gloed). Geeft false als het niet lager kan.
  function lowerQuality() {
    if (quality >= QUALITY.length - 1) return false;
    quality += 1;
    renderer.setPixelRatio(Math.max(0.5, basePixelRatio * QUALITY[quality]));
    if (quality >= 2) bloom.enabled = false;
    resize();
    return true;
  }

  // Waar staat een punt in beeld? Voor de tekstlabels die over de 3D-wereld liggen.
  function toScreen(v) {
    tmp.copy(v).project(camera);
    const r = renderer.domElement.getBoundingClientRect();
    return { x: (tmp.x * 0.5 + 0.5) * r.width, y: (-tmp.y * 0.5 + 0.5) * r.height, front: tmp.z < 1, w: r.width, h: r.height };
  }

  // De indringer op een punt van zijn route naar een plek zetten (u van 0 tot 1).
  const ahead = new THREE.Vector3();
  function placeOnRoute(figure, id, u) {
    const st = stations[id];
    st.walk.getPointAt(clamp01(u), figure.position);
    st.walk.getPointAt(clamp01(u + 0.02), ahead);
    if (u >= 0.98) ahead.copy(st.doel);
    figure.rotation.y = Math.atan2(ahead.x - figure.position.x, ahead.z - figure.position.z);
    figure.position.y = Math.abs(Math.sin(time * 9)) * 0.03;
  }
  function placeAt(figure, pos, lookAt) {
    figure.position.copy(pos).setY(0);
    if (lookAt) figure.rotation.y = Math.atan2(lookAt.x - pos.x, lookAt.z - pos.z);
  }
  function tint(figure, color) {
    const c = color == null ? figure.userData.color : new THREE.Color(color);
    figure.userData.lit.color.copy(c);
    figure.userData.halo.material.color.copy(c);
    figure.userData.light.color.copy(c);
    figure.userData.dark.emissive.copy(c);
  }

  return {
    THREE, renderer, scene, camera, stations, order, intruder, intruders, guard,
    lowerQuality, get quality() { return quality; },
    pathTo, pathLength, approach, placeOnPath, setArrowsPath, checkNet, netPos: net.pos,
    load, update, resize, setView, setStation, moveTo, travelTo, followOn, toScreen,
    placeOnRoute, placeAt, tint, burst,
    player, setPlayer, stepPlayer, relativeTo, setArrows,
    // de plek waar je naartoe moet: ring om het doel, schijf op de vloer en een lichtzuil
    setTarget(id, on, color) {
      const st = stations[id];
      st.ring.visible = on;
      st.pad.visible = on;
      st.pillar.visible = on;
      if (color != null) { st.ring.material.color.set(color); st.pad.material.color.set(color); st.pillar.material.color.set(color); }
    },
    distanceTo(id) { const st = stations[id]; return Math.hypot(st.sta.x - player.pos.x, st.sta.z - player.pos.z); },
    overview: decor.overzicht,
    setFollow(v) { cam.follow.copy(v); },
    shake(amount) { cam.shake = amount; },
    showRing(id, on) { const st = stations[id]; st.ring.visible = on; st.fillRing.visible = false; },
    // voortgang van het ingedrukt houden, als oplopende boog om het doel
    setHold(id, p) {
      const st = stations[id];
      st.fillRing.visible = p > 0.001;
      if (!st.fillRing.visible) return;
      st.fillRing.geometry.dispose();
      st.fillRing.geometry = new THREE.TorusGeometry(0.36, 0.03, 8, 64, Math.max(0.001, Math.PI * 2 * clamp01(p)));
    },
    routeLength(id) { return stations[id].walkLen; },
    get time() { return time; }
  };
}
