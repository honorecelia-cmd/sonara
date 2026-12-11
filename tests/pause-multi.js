// Banc "Entre proches" a 3 joueurs : sequence des ecrans de chaque client,
// horodatee cote Node, et ecrans restes plus de 8 s sans changement.
// Hote : telephone Android (Chromium). Invite observe : iPhone (WebKit),
// entre par le lien d'invitation (joinRoomAs). Second invite : Android.
//
// Lancer : npm install --no-save playwright && npx playwright install webkit chromium
//          node tests/pause-multi.js [scenario ...]
// Sans argument : tous les scenarios. Le serveur (server.js) est lance en local
// sur un port libre, avec un dossier de donnees temporaire.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
let pw;
try { pw = require('playwright'); } catch (e) {
  console.error('Playwright absent : npm install --no-save playwright && npx playwright install webkit chromium');
  process.exit(2);
}
const { chromium, webkit, devices } = pw;
const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ECRANS = ['cds', 'brksc', 'qsc', 'rvsc'];
const BLOCAGE_MS = 8000;
const NAV = {};

// ── Serveur local ──
function portLibre() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
}
async function lancerServeur() {
  const port = await portLibre();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sonara-banc-'));
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: data }), stdio: ['ignore', 'pipe', 'pipe'] });
  const journal = [];
  proc.stdout.on('data', (b) => journal.push(...String(b).split('\n').filter(Boolean)));
  proc.stderr.on('data', (b) => journal.push(...String(b).split('\n').filter(Boolean)));
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port + '/'); if (r.ok) break; } catch (e) {}
    await sleep(100);
  }
  return { port, base: 'http://127.0.0.1:' + port, proc, journal, stop() { try { proc.kill(); } catch (e) {} } };
}

// ── Script injecte dans chaque page : ecran courant, agent qui repond ──
const INIT = `(() => {
  window.__agent = { mode: 'auto', delai: 1500, faits: {} };
  function ecran() {
    if (typeof G === 'undefined') return 'chargement';
    var on = ${JSON.stringify(ECRANS)}.filter(function (id) { var e = document.getElementById(id); return e && e.classList.contains('on'); });
    var wm = document.getElementById('wmsg'), att = wm && wm.style.display === 'block' && wm.offsetParent !== null && /attente/i.test(wm.textContent);
    var p = G.page === 's-game' ? on.join('+') || 'jeu-vide' : G.page;
    return p + (att && G.page === 's-game' ? '+attente' : '');
  }
  window.__ecran = ecran;
  var dernier = null;
  function signaler() { var e = ecran(); if (e !== dernier) { dernier = e; try { window.__signal && window.__signal(e, typeof G !== 'undefined' ? G.cq : null); } catch (x) {} } }
  document.addEventListener('DOMContentLoaded', function () {
    var mo = new MutationObserver(signaler);
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    signaler();
    // Agent : repond juste (artiste + titre) quand la manche est jouable
    setInterval(function () {
      var a = window.__agent;
      if (a.mode !== 'auto' || typeof G === 'undefined' || G.page !== 's-game') return;
      var q = document.getElementById('qsc'), ani = document.getElementById('ani');
      if (!q || !q.classList.contains('on') || !G._questionActive || ani.disabled || G.ans) return;
      var k = G._round;
      if (a.faits[k]) return;
      a.faits[k] = 1;
      // Artiste puis titre, en deux saisies (comme un joueur)
      function saisir(v) { if (G._round !== k || ani.disabled || G.ans) return; ani.value = v; document.getElementById('ani-form').requestSubmit(); }
      setTimeout(function () { saisir(G.qs[G.cq].a); setTimeout(function () { saisir(G.qs[G.cq].t); }, 400); }, a.delai);
    }, 200);
  });
})();`;

// ── Clients ──
async function nouveauClient(nav, nom, opts) {
  opts = opts || {};
  const dev = nav === 'webkit' ? devices['iPhone 13'] : devices['Pixel 7'];
  const ctx = await NAV[nav].newContext(Object.assign({}, dev, { locale: 'fr-FR' }));
  if (opts.horloge) await ctx.clock.install();
  if (opts.init) await ctx.addInitScript(opts.init);
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const c = { nom, nav, ctx, page, seq: [], erreurs: [], ws: null, srv: null, filtre: null, fermer: null };
  await page.exposeFunction('__signal', (e, cq) => { c.seq.push({ t: Date.now(), e, cq }); });
  page.on('pageerror', (e) => c.erreurs.push(String(e.message || e)));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  // WebSocket relaye par Playwright : permet de perdre un message ou de fermer
  await page.routeWebSocket('**/ws', (ws) => {
    const srv = ws.connectToServer();
    c.ws = ws; c.srv = srv;
    srv.onMessage((m) => { if (c.filtre && c.filtre(m, 'serveur')) return; ws.send(m); });
    ws.onMessage((m) => { if (c.filtre && c.filtre(m, 'client')) return; srv.send(m); });
  });
  return c;
}
async function entrer(serveur, clients) {
  const [hote, ...invites] = clients;
  await hote.page.goto(serveur.base + '/');
  await hote.page.evaluate(() => { SonaraFlow.toUnivers({ theme: 'zouk' }); SonaraFlow.state.theme = 'zouk'; SonaraFlow.showSonnom(); });
  await sleep(400);
  await hote.page.evaluate((n) => { document.querySelector('[data-sn-mode="multi"]').click(); const i = document.getElementById('sn-name'); i.value = n; i.dispatchEvent(new Event('input')); }, hote.nom);
  await sleep(400);
  await hote.page.evaluate(() => document.getElementById('sn-form').requestSubmit());
  await hote.page.waitForFunction(() => document.querySelector('#s-lobby.on') && document.getElementById('lobby-code').textContent.trim().length === 4, null, { timeout: 20000 });
  const code = await hote.page.evaluate(() => document.getElementById('lobby-code').textContent.trim());
  for (const c of invites) {
    await c.page.goto(serveur.base + '/?salle=' + code);
    await c.page.waitForFunction(() => document.querySelector('#s-parcours.on') && document.getElementById('s-parcours').getAttribute('data-step') === '2', null, { timeout: 20000 });
    await sleep(400);
    await c.page.evaluate((n) => { const i = document.getElementById('sn-name'); i.value = n; i.dispatchEvent(new Event('input')); }, c.nom);
    await sleep(400);
    await c.page.evaluate(() => document.getElementById('sn-form').requestSubmit());
  }
  await hote.page.waitForFunction((n) => document.querySelectorAll('#lobby-players > *').length >= n, clients.length, { timeout: 20000 });
  return code;
}
async function lancer(hote, manches) {
  await hote.page.evaluate((n) => {
    if (!n) { document.getElementById('btn-start-multi').click(); return; }
    WS.send(JSON.stringify({ type: 'start', totalTracks: buildPool(G_MULTI.theme).length, trackCount: n }));
  }, manches || 0);
}
const ecranDe = (c) => c.page.evaluate(() => window.__ecran()).catch(() => '?');
async function attendreEcran(c, re, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 60000)) { if (re.test(await ecranDe(c))) return true; await sleep(50); }
  return false;
}
async function attendreFin(clients, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const e = await Promise.all(clients.map(ecranDe));
    if (e.every((x, i) => x === 's-res' || x === 'ferme' || (clients[i].accueilAttendu && /^landing/.test(x)))) return;
    await sleep(500);
  }
}
// ── Bilan d'un client : ecran final, plus long ecran inchange pendant la partie ──
function bilan(c, tFin) {
  const s = c.seq.filter((x) => x.e !== 'chargement');
  const iDebut = s.findIndex((x) => x.e === 'cds');
  const jeu = iDebut < 0 ? [] : s.slice(iDebut);
  let pire = { d: 0, e: '-', cq: null }, longs = [];
  for (let i = 0; i < jeu.length; i++) {
    if (/^(s-res|s-lobby|landing|s-parcours|s-join)/.test(jeu[i].e)) continue;
    const fin = i + 1 < jeu.length ? jeu[i + 1].t : (c.tParti || tFin);
    const d = fin - jeu[i].t;
    if (d > pire.d) pire = { d, e: jeu[i].e, cq: jeu[i].cq };
    if (d > BLOCAGE_MS) longs.push(jeu[i].e + ' (manche ' + ((jeu[i].cq || 0) + 1) + ') ' + (d / 1000).toFixed(1) + ' s' + (i + 1 < jeu.length || c.tParti ? '' : ' [toujours affiche]'));
  }
  const fin = s.length ? s[s.length - 1].e : '?';
  return { fin, pire, longs };
}
function chronologie(c, t0) {
  return c.seq.filter((x) => x.e !== 'chargement').map((x) => ((x.t - t0) / 1000).toFixed(1) + 's ' + x.e + (x.cq != null ? '#' + (x.cq + 1) : '')).join(' > ');
}

// ── Scenarios ──
// Chaque scenario recoit { serveur, hote, iphone, android } et agit pendant la partie.
const pauseDe = (c) => attendreEcran(c, /^brksc/, 90000);
const SCENARIOS = {
  'nominal': { manches: 10, async jouer() {} },
  'hors ligne pendant la pause': { async jouer({ iphone }) { await pauseDe(iphone); await sleep(1500); await horsLigne(iphone, 10000); } },
  'hors ligne pendant la manche': { async jouer({ iphone }) { await pauseDe(iphone); await attendreEcran(iphone, /^qsc/); await sleep(800); await horsLigne(iphone, 10000); } },
  'hors ligne pendant la revelation': { async jouer({ iphone }) { await attendreEcran(iphone, /^rvsc/, 90000); await sleep(1000); await horsLigne(iphone, 10000); } },
  'socket ferme cote serveur puis retour': { async jouer({ iphone }) {
    await pauseDe(iphone); await sleep(1500);
    try { iphone.srv.close(); } catch (e) {} try { iphone.ws.close({ code: 1006 }); } catch (e) {}
    await sleep(3000); await iphone.page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('focus')); });
  } },
  'next_question perdu (invite iPhone)': { async jouer({ iphone }) { await attendreEcran(iphone, /^rvsc/, 90000); let n = 0; iphone.filtre = (m, d) => d === 'serveur' && /"type":"next_question"/.test(m) && n++ === 0; } },
  'reveal_now perdu (invite iPhone)': { async jouer({ iphone }) { await pauseDe(iphone); let n = 0; iphone.filtre = (m, d) => d === 'serveur' && /"type":"reveal_now"/.test(m) && n++ === 0; } },
  'arriere-plan pendant la pause (10 s, socket ouvert)': { horloge: true, async jouer({ iphone }) { await gel(iphone, 10000, false); } },
  'verrouillage pendant la pause, retour 3 s': { horloge: true, async jouer({ iphone }) { await gel(iphone, 3000, true); } },
  'verrouillage pendant la pause, retour 10 s': { horloge: true, async jouer({ iphone }) { await gel(iphone, 10000, true); } },
  // Place gardee 60 s (GRACE_MS) : retour reussi a 20 et 45 s, joueur retire a 70 s.
  // Les autres ne doivent jamais attendre plus de 8 s sur un ecran pendant l'absence.
  'verrouillage pendant la pause, retour 20 s': { horloge: true, async jouer({ iphone }) { await gel(iphone, 20000, true); }, attendu: retourReussi },
  'verrouillage pendant la pause, retour 45 s': { horloge: true, manches: 10, async jouer({ iphone }) { await gel(iphone, 45000, true); }, attendu: retourReussi },
  'verrouillage pendant la pause, retour 70 s': { horloge: true, manches: 10, async jouer({ iphone }) {
    iphone.accueilAttendu = true;
    await gel(iphone, 70000, true);
    const t = Date.now(); iphone.notif = null;
    while (Date.now() - t < 8000 && !iphone.notif) { iphone.notif = await iphone.page.evaluate(() => { const n = document.querySelector('.notif'); return n && n.textContent; }).catch(() => null); await sleep(100); }
  }, attendu: joueurRetire },
  'extrait tres lent (8 s) pour l invite': { route: 'lent', async jouer() {} },
  'extrait en erreur pour l invite': { route: 'erreur', async jouer() {} },
  'audio : play() jamais resolu': { init: `HTMLMediaElement.prototype.play = function () { return new Promise(function () {}); };`, async jouer() {} },
  'audio : play() refuse (NotAllowedError)': { init: `HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('refuse', 'NotAllowedError')); };`, async jouer() {} },
  'audio : canplaythrough jamais declenche': { init: `Object.defineProperty(HTMLMediaElement.prototype, 'oncanplaythrough', { set: function () {}, get: function () { return null; }, configurable: true });`, mesureRepli: true, async jouer() {} },
  'reponses done pendant la pause (avant roundOpen)': { async jouer({ hote, iphone, android }) {
    await pauseDe(iphone); await sleep(500);
    await Promise.all([hote, iphone, android].map((c) => c.page.evaluate(() => { WS.send(JSON.stringify({ type: 'answer', points: 0, done: true, index: G.cq })); }).catch(() => {})));
  } },
  'un invite quitte pendant la pause': { async jouer({ android }) { await pauseDe(android); await sleep(1000); await android.page.evaluate(() => document.getElementById('btn-quit').click()); android.tParti = Date.now(); await sleep(500); android.parti = true; } },
  'l hote quitte pendant la pause': { async jouer({ hote }) { await pauseDe(hote); await sleep(1000); hote.tParti = Date.now(); await hote.page.close(); hote.parti = true; } },
  '3 reponses a la meme milliseconde': { async jouer({ hote, iphone, android }) {
    const tous = [hote, iphone, android];
    await Promise.all(tous.map((c) => c.page.evaluate(() => { window.__agent.mode = 'off'; })));
    await Promise.all(tous.map((c) => attendreEcran(c, /^qsc/, 90000)));
    for (const c of tous) await c.page.waitForFunction(() => G._questionActive && !document.getElementById('ani').disabled, null, { timeout: 20000 });
    const T = Date.now() + 1500;
    await Promise.all(tous.map((c) => c.page.evaluate((T) => new Promise((r) => { (function f() { const d = T - Date.now(); if (d > 2) setTimeout(f, d - 2); else { while (Date.now() < T) {} const a = document.getElementById('ani'); a.value = G.qs[G.cq].a + ' ' + G.qs[G.cq].t; document.getElementById('ani-form').requestSubmit(); r(); } })(); }), T)));
    await Promise.all(tous.map((c) => c.page.evaluate(() => { window.__agent.mode = 'auto'; })));
  } },
  'clavier ouvert quand le serveur termine la manche': { clavier: true, async jouer({ iphone, serveur }) {
    await attendreEcran(iphone, /^qsc/, 90000);
    await iphone.page.evaluate(() => { window.__agent.mode = 'off'; });
    await iphone.page.waitForFunction(() => G._questionActive && !document.getElementById('ani').disabled, null, { timeout: 20000 });
    const b = await iphone.page.locator('#ani').boundingBox();
    await iphone.page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await sleep(300);
    await iphone.page.evaluate(() => { __vv.height = Math.round(innerHeight * 0.55); __vv.dispatchEvent(new Event('resize')); });
    await sleep(800);
    iphone.clavierAvant = await iphone.page.evaluate(() => ({ typing: document.getElementById('s-game').classList.contains('jg-typing'), lock: document.documentElement.classList.contains('jg-lock'), focus: document.activeElement.id }));
    // La manche se termine par le serveur (fin du temps) : l'invite ne repond pas
    await attendreEcran(iphone, /^rvsc/, 60000);
    await attendreEcran(iphone, /^brksc/, 20000); await sleep(300);
    iphone.pause = await iphone.page.evaluate(() => { const r = document.querySelector('#brksc .jg-cd-t').getBoundingClientRect(), v = document.querySelector('#brksc .jg-cd-vy').getBoundingClientRect(), g = document.getElementById('s-game');
      return { typing: g.classList.contains('jg-typing'), lock: document.documentElement.classList.contains('jg-lock'), hauteurJeu: g.style.height || 'auto',
        titre: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], titreDansEcran: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
        ecartCentreX: Math.round(r.left + r.width / 2 - innerWidth / 2), vinyleVisible: v.width > 0, fenetre: [innerWidth, innerHeight] }; });
    await iphone.page.waitForFunction(() => document.querySelector('#qsc.on'), null, { timeout: 15000 }).then(() => { iphone.mancheSuivante = true; }).catch(() => { iphone.mancheSuivante = false; });
    await iphone.page.evaluate(() => { window.__agent.mode = 'auto'; });
  } },
  'reveal_now avant le debut de l extrait (_pendingReveal)': { route: 'lent', async jouer({ iphone }) {
    // next_question retenu ~31 s : l'invite commence sa manche juste avant le reveal_now
    await attendreEcran(iphone, /^rvsc/, 90000);
    let tenu = null;
    iphone.filtre = (m, d) => { if (d === 'serveur' && /"type":"next_question"/.test(m) && !tenu) { tenu = m; setTimeout(() => { try { iphone.ws.send(m); } catch (e) {} }, 31500); return true; } return false; };
    await attendreEcran(iphone, /^qsc/, 60000);
    await sleep(6000);
    iphone.etatPendant = await iphone.page.evaluate(() => ({ ecran: window.__ecran(), pending: G._pendingReveal, actif: G._questionActive, champ: document.getElementById('ani').disabled ? 'desactive' : 'actif' }));
    // fin de la pause suivante : etat de l'ecran, du champ et du minuteur de manche
    await attendreEcran(iphone, /^brksc/, 40000); await attendreEcran(iphone, /^qsc/, 15000); await sleep(6500);
    iphone.etatFin = await iphone.page.evaluate(() => { const t0 = G.tl; return new Promise((r) => setTimeout(() => r({ ecran: window.__ecran(), manche: G.cq + 1, pending: G._pendingReveal, actif: G._questionActive, champ: document.getElementById('ani').disabled ? 'desactive' : 'actif', minuteurTourne: G.tl < t0 }), 2100)); });
  } },
};
// Verifications des verrouillages longs
function autresJamaisBloques(r) {
  return r.lignes.filter((l) => !/Iphone/.test(l.client) && l.pire.d > BLOCAGE_MS).map((l) => l.client + ' bloque ' + (l.pire.d / 1000).toFixed(1) + ' s sur ' + l.pire.e);
}
function retourReussi(r, iphone) {
  const e = autresJamaisBloques(r), l = r.lignes.find((x) => /Iphone/.test(x.client));
  if (l.fin !== 's-res') e.push('iPhone termine sur ' + l.fin);
  const s = iphone.seq.map((x) => x.e), i = s.indexOf('cds');
  if (s.slice(i).some((x) => /^(landing|s-parcours|s-join)/.test(x))) e.push('iPhone passe par l accueil');
  if (!r.diag.some((d) => / retour( |$)/.test(d))) e.push('pas de retour note par le serveur');
  return e;
}
function joueurRetire(r, iphone) {
  const e = autresJamaisBloques(r), l = r.lignes.find((x) => /Iphone/.test(x.client));
  if (!/^landing/.test(l.fin)) e.push('iPhone termine sur ' + l.fin);
  if (iphone.notif !== 'Connexion perdue : la partie a continué sans toi.') e.push('message absent : ' + iphone.notif);
  if (!r.diag.some((d) => / grace_fin/.test(d))) e.push('pas de fin de grace notee');
  return e;
}
// Reseau coupe : setOffline (HTTP, audio) et WebSocket muet dans les deux sens,
// sans fermeture (Playwright relaie le WebSocket : setOffline seul ne le coupe pas)
async function horsLigne(c, ms) {
  await c.ctx.setOffline(true); c.filtre = () => true;
  await sleep(ms);
  c.filtre = null; await c.ctx.setOffline(false);
  await c.page.evaluate(() => { window.dispatchEvent(new Event('online')); }).catch(() => {});
}
// Ecran verrouille ou autre appli : minuteurs geles, page cachee, socket coupe (option)
async function gel(c, ms, couper) {
  await pauseDe(c); await sleep(1200);
  const now = await c.page.evaluate(() => Date.now());
  await c.page.clock.pauseAt(now + 50);
  await c.page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pagehide')); });
  if (couper) { try { c.srv.close(); } catch (e) {} try { c.ws.close({ code: 1006 }); } catch (e) {} }
  await sleep(ms);
  await c.page.clock.fastForward(ms);
  await c.page.clock.resume();
  await c.page.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow')); window.dispatchEvent(new Event('focus')); });
}
const VIS = `Object.defineProperty(document, 'visibilityState', { get: function () { return window.__vis || 'visible'; }, configurable: true });
Object.defineProperty(document, 'hidden', { get: function () { return (window.__vis || 'visible') === 'hidden'; }, configurable: true });`;
const FAUX_VV = `(function(){var vv=new EventTarget();Object.assign(vv,{width:innerWidth,height:innerHeight,offsetTop:0,offsetLeft:0,pageTop:0,pageLeft:0,scale:1});Object.defineProperty(window,'visualViewport',{value:vv,configurable:true});window.__vv=vv;})();`;

async function lancerScenario(nom, serveur) {
  const sc = SCENARIOS[nom];
  const hote = await nouveauClient('chromium', 'Hote');
  const iphone = await nouveauClient('webkit', 'InviteIphone', { horloge: sc.horloge, init: [VIS, sc.init || '', sc.clavier ? FAUX_VV : ''].join('\n') });
  const android = await nouveauClient('chromium', 'InviteAndroid');
  if (sc.route) {
    await iphone.page.route('**/audio/**', async (route) => {
      if (sc.route === 'erreur') return route.abort('failed');
      await sleep(8000); return route.continue();
    });
  }
  const clients = [hote, iphone, android];
  let t0 = Date.now(), note = '';
  try {
    await entrer(serveur, clients);
    t0 = Date.now();
    await lancer(hote, sc.manches || 4);
    await Promise.race([
      (async () => {
        await sc.jouer({ serveur, hote, iphone, android });
        await attendreFin(clients.filter((c) => !c.parti), sc.manches === 10 ? 200000 : 75000);
      })(),
      sleep(sc.manches === 10 ? 300000 : 200000).then(() => { throw new Error('delai du scenario depasse'); }),
    ]);
  } catch (e) { note = 'ERREUR banc : ' + String(e.message || e).split('\n')[0]; }
  const tFin = Date.now();
  const lignes = clients.map((c) => {
    const b = bilan(c, tFin);
    return { client: c.nom + (c.parti ? ' (parti)' : ''), fin: c.parti ? 'parti' : b.fin, pire: b.pire, longs: b.longs, erreurs: c.erreurs, chrono: chronologie(c, t0) };
  });
  const extra = {};
  if (iphone.clavierAvant) extra.clavierAvant = iphone.clavierAvant;
  if (iphone.pause) extra.pauseApresClavier = iphone.pause;
  if (iphone.mancheSuivante != null) extra.mancheSuivanteDemarre = iphone.mancheSuivante;
  if (iphone.etatPendant) extra.etatPendantPending = iphone.etatPendant;
  if (iphone.etatFin) extra.etatFinPauseSuivante = iphone.etatFin;
  if (sc.mesureRepli) {
    const s = iphone.seq.filter((x) => x.e.startsWith('qsc'));
    extra.repli = 'voir chronologie (manche jouable environ 5 s apres son affichage attendu)';
  }
  for (const c of clients) { try { await c.ctx.close(); } catch (e) {} }
  const diag = serveur.journal.filter((l) => l.startsWith('[diag]'));
  const r = { nom, lignes, note, extra, diag };
  if (iphone.notif !== undefined) extra.message = iphone.notif;
  if (sc.attendu) { const e = sc.attendu(r, iphone).concat(note ? [note] : []); r.verdict = e.length ? 'ECHEC : ' + e.join(' ; ') : 'OK'; }
  return r;
}

(async () => {
  NAV.chromium = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  NAV.webkit = await webkit.launch();
  const demandes = process.argv.slice(2);
  const noms = demandes.length ? Object.keys(SCENARIOS).filter((n) => demandes.some((d) => n.includes(d))) : Object.keys(SCENARIOS);
  const sauf = (process.env.SAUF || '').split(',').filter(Boolean);
  for (let i = noms.length - 1; i >= 0; i--) if (sauf.some((x) => noms[i].includes(x))) noms.splice(i, 1);
  const sortie = process.env.SORTIE;
  for (const nom of noms) {
    const serveur = await lancerServeur();
    const r = await lancerScenario(nom, serveur);
    serveur.stop();
    const txt = JSON.stringify(r);
    console.log(txt);
    if (sortie) fs.appendFileSync(sortie, txt + '\n');
  }
  await NAV.chromium.close(); await NAV.webkit.close();
  process.exit(0);
})();
