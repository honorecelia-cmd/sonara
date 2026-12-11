const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const moderation = require('./moderation');
const PORT = process.env.PORT || 3000;

const rooms = {};

// ── Domaine ──
// Adresse officielle du site (balises canonical et Open Graph, sitemap).
const SITE = 'https://sonarablindtest.fr';
const SITE_HOST = 'sonarablindtest.fr';
// Hotes autorises : le domaine, sa variante www, l'adresse railway.app du
// service, et le poste local. Les autres (en-tete Host forge) ne servent
// jamais a construire la CSP ni a accepter un WebSocket.
function hostOf(req) { return String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase(); }
function bareHost(h) { return String(h || '').toLowerCase().replace(/:\d+$/, ''); }
function isLocalHost(h) { return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(bareHost(h)); }
function hostAllowed(h) {
  const b = bareHost(h);
  return b === SITE_HOST || b === 'www.' + SITE_HOST || /^[a-z0-9-]+\.up\.railway\.app$/.test(b) ||
    b === bareHost(process.env.RAILWAY_PUBLIC_DOMAIN) || isLocalHost(h);
}
// Redirection 301 vers SITE de www.sonarablindtest.fr et de l'adresse
// railway.app. Activee par REDIRECT_CANONICAL=1 (variable Railway), a poser
// une fois le domaine branche et son certificat emis : sinon le site
// deviendrait inaccessible.
function redirectTarget(req) {
  if (process.env.REDIRECT_CANONICAL !== '1') return null;
  const b = bareHost(hostOf(req));
  // Jamais de redirection depuis le domaine officiel lui-meme : si Railway
  // donne ce domaine dans RAILWAY_PUBLIC_DOMAIN, le site bouclerait sur lui-meme
  if (b === SITE_HOST || isLocalHost(b)) return null;
  if (b === 'www.' + SITE_HOST || /\.up\.railway\.app$/.test(b) || (process.env.RAILWAY_PUBLIC_DOMAIN && b === bareHost(process.env.RAILWAY_PUBLIC_DOMAIN))) return SITE + req.url;
  return null;
}

// Tirets conserves (dennery-segment) ; les cles existantes n'en ont pas et
// font 12 caracteres au plus : elles restent identiques
function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '').slice(0, 20) || 'mix'; }
function genCustomCode() {
  let c;
  do { c = crypto.randomBytes(6).toString('base64').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 6); } while (c.length < 6 || store.data.customLinks[c]);
  return c;
}
function readBody(req, cb) {
  let b = '', over = false;
  req.on('data', function (d) { if (over) return; b += d; if (b.length > 8192) { over = true; cb(new Error('trop long')); req.destroy(); } });
  req.on('end', function () { if (over) return; try { cb(null, b ? JSON.parse(b) : {}); } catch (e) { cb(e); } });
  req.on('error', function () {});
}
// Identifiant de joueur tire par le navigateur
function validId(id) { return typeof id === 'string' && /^[a-z0-9]{8,40}$/i.test(id); }
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// ── Limitation des requetes, par adresse IP et par minute ──
// L'adresse n'est ni enregistree ni journalisee : en memoire seulement, sous
// forme d'empreinte (sel aleatoire tire au demarrage), oubliee apres 1 minute.
const LIMITS = { score: 20, effacement: 5, salle: 10, rejoindre: 30, nom: 40, defi: 10 };
const SEL_IP = crypto.randomBytes(16);
const hits = new Map();   // empreinte|famille -> { n, t }
function clientKey(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || (req.socket && req.socket.remoteAddress) || '';
  return crypto.createHmac('sha256', SEL_IP).update(ip).digest('base64').slice(0, 16);
}
function limited(req, kind) {
  const k = clientKey(req) + '|' + kind, now = Date.now();
  let h = hits.get(k);
  if (!h || now - h.t > 60000) { h = { n: 0, t: now }; hits.set(k, h); }
  h.n++;
  return h.n > LIMITS[kind];
}
setInterval(function () {
  const cut = Date.now() - 60000;
  for (const [k, h] of hits) if (h.t < cut) hits.delete(k);
}, 60000).unref();
function tooMany(res) { sendJson(res, 429, { error: 'trop' }); }

// ── En-tetes de securite (toutes les reponses) ──
// CSP : tout vient du site lui-meme. Les scripts en ligne des pages HTML sont
// autorises par leur empreinte (calculee a l'envoi), pas par 'unsafe-inline'.
// Les styles en ligne (attributs style, variables CSS posees par le JS) restent permis.
function securityHeaders(req, res) {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('X-Frame-Options', 'DENY');
}
function csp(req, html) {
  // WebSocket vers l'hote de la page, s'il est autorise (sinon le domaine) ;
  // ws:// (sans chiffrement) seulement en local
  const h = hostOf(req), host = hostAllowed(h) ? h : SITE_HOST;
  const hashes = [];
  String(html).replace(/<script>([\s\S]*?)<\/script>/g, function (m, code) {
    hashes.push("'sha256-" + crypto.createHash('sha256').update(code).digest('base64') + "'");
  });
  return ["default-src 'self'", "script-src 'self' " + hashes.join(' '), "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self'",
    "connect-src 'self' wss://" + host + (isLocalHost(host) ? ' ws://' + host : ''), "manifest-src 'self'", "object-src 'none'",
    "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
}
// ── Pages : titre, description, adresse canonique (balises <head>) ──
// Les fichiers HTML portent deja ces balises ; le serveur y met les valeurs
// de la page demandee (sonara.html sert l'accueil, /a-propos et /comment-jouer).
const PAGES = {
  '/': { file: 'sonara.html', title: 'Sonara · THE Blind test caribéen',
    desc: "Sonara, le blind test antillais et caribéen gratuit : zouk, kompa, dancehall, soca, shatta… Trouve l'artiste et le titre, seul ou entre proches." },
  '/a-propos': { file: 'sonara.html', title: 'À propos · Sonara',
    desc: "L'histoire de Sonara, le blind test caribéen né d'une soirée entre frère et sœur : transmettre, rassembler, faire découvrir les sons de la Caraïbe et s'amuser." },
  '/comment-jouer': { file: 'sonara.html', title: 'Comment jouer · Sonara',
    desc: "Les règles de Sonara : choisis ton univers et ton pseudo, écoute l'extrait, trouve l'artiste et le titre. Jusqu'à 90 points par morceau, ×3 si tu réponds vite." },
  '/mentions-legales': { file: 'mentions-legales.html', title: 'Mentions légales · Sonara',
    desc: "Mentions légales de Sonara, le blind test musical caribéen gratuit : éditeur du site, hébergeur, propriété intellectuelle des extraits et moyens de contact." },
  '/politique-de-confidentialite': { file: 'politique-confidentialite.html', title: 'Politique de confidentialité · Sonara',
    desc: "Politique de confidentialité de Sonara : ce que le blind test garde sur toi, pourquoi, combien de temps et comment tout effacer. Sans compte, sans cookie." }
};
// Donnees structurees de l'accueil (JSON-LD) : site et application web de jeu
const LD_ACCUEIL = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': SITE + '/#site', name: 'Sonara', url: SITE + '/', inLanguage: 'fr', description: PAGES['/'].desc },
    { '@type': 'WebApplication', '@id': SITE + '/#app', name: 'Sonara', url: SITE + '/', inLanguage: 'fr',
      applicationCategory: 'GameApplication', genre: 'Blind test musical', operatingSystem: 'Tous (navigateur web)',
      isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      description: PAGES['/'].desc, isPartOf: { '@id': SITE + '/#site' } }
  ]
}).replace(/</g, '\\u003c');
function escAttr(v) { return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function withMeta(html, page, pathname) {
  const url = SITE + (pathname === '/' ? '/' : pathname), t = escAttr(page.title), d = escAttr(page.desc);
  return html
    .replace(/<title>[^<]*<\/title>/, '<title>' + t + '</title>')
    .replace(/(<meta (?:name|property)="(?:description|og:description|twitter:description)" content=")[^"]*"/g, '$1' + d + '"')
    .replace(/(<meta (?:name|property)="(?:og:title|twitter:title)" content=")[^"]*"/g, '$1' + t + '"')
    .replace(/(<meta property="og:url" content=")[^"]*"/, '$1' + url + '"')
    .replace(/(<link rel="canonical" href=")[^"]*"/, '$1' + url + '"')
    .replace('</head>', pathname === '/' ? '<script type="application/ld+json">' + LD_ACCUEIL + '</script>\n</head>' : '</head>');
}
function sendHtml(req, res, file, opts) {
  opts = opts || {};
  fs.readFile(path.join(__dirname, file), 'utf8', function (err, html) {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    if (opts.page) html = withMeta(html, opts.page, opts.pathname);
    html = versionAssets(html);
    // HTML jamais garde en cache sans verification : une mise a jour est vue tout de suite
    res.writeHead(opts.status || 200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp(req, html), 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : html);
  });
}
function sendPage(req, res, pathname) { const pg = PAGES[pathname]; sendHtml(req, res, pg.file, { page: pg, pathname: pathname }); }
function send404(req, res) { sendHtml(req, res, '404.html', { status: 404 }); }

// ── Fichiers statiques : adresse -> fichier, type, cache ──
const CODE_FILES = ['/sonara.css', '/sonara.js', '/landing.css', '/landing.js', '/univers.css', '/univers.js', '/footer.js', '/entete.js',
  '/anim-pages.js', '/sonara-kit.css', '/sonara-kit.js', '/ecrans.css', '/ecran-univers.js', '/ecran-sonnom.js', '/ecran-resultats.js',
  '/jeu.css', '/ecran-jeu.js', '/prep.css', '/ecran-prep.js', '/cadre.css', '/cadre.js', '/rgpd.js', '/legal.css'];
const ICONS = { '/favicon.ico': 'image/x-icon', '/favicon-96.png': 'image/png', '/apple-touch-icon.png': 'image/png',
  '/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/site.webmanifest': 'application/manifest+json' };
const IMG_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
const UN_AN = 'public, max-age=31536000';
function staticFile(pathname) {
  if (CODE_FILES.indexOf(pathname) >= 0)
    return { file: path.join(__dirname, pathname), type: (pathname.endsWith('.css') ? 'text/css' : 'application/javascript') + '; charset=utf-8', kind: 'code' };
  if (ICONS[pathname]) return { file: path.join(__dirname, 'icons', pathname), type: ICONS[pathname], kind: 'icon' };
  if (/^\/fonts\/[a-z0-9-]+\.(woff2|css)$/.test(pathname))
    return { file: path.join(__dirname, pathname), type: pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'font/woff2', kind: pathname.endsWith('.css') ? 'code' : 'font' };
  const m = /^\/img\/([\w\/-]+\.([a-z]+))$/i.exec(pathname);
  if (m && IMG_TYPES[m[2].toLowerCase()] && m[1].indexOf('..') < 0)
    return { file: path.join(__dirname, 'img', m[1]), type: IMG_TYPES[m[2].toLowerCase()], kind: 'img' };
  return null;
}
// Images, polices : un an (noms stables ; une pochette modifiee change de
// parametre ?v=, univers.js). Code et icones : un an avec ?v= (pose par le
// serveur dans le HTML), sinon verification a chaque fois (code) ou 1 jour.
function cacheFor(kind, versioned) {
  if (versioned) return UN_AN + ', immutable';
  if (kind === 'img' || kind === 'font') return UN_AN;
  if (kind === 'icon') return 'public, max-age=86400';
  return 'no-cache';
}
// Parametre de version des fichiers cites par le HTML : empreinte du contenu
// (recalculee si le fichier change), une mise a jour change donc l'adresse
const versions = new Map();
function versionOf(pathname) {
  const sf = staticFile(pathname);
  if (!sf) return null;
  let st;
  try { st = fs.statSync(sf.file); } catch (e) { return null; }
  const c = versions.get(pathname);
  if (c && c.m === st.mtimeMs && c.s === st.size) return c.v;
  const v = crypto.createHash('sha256').update(fs.readFileSync(sf.file)).digest('hex').slice(0, 10);
  versions.set(pathname, { m: st.mtimeMs, s: st.size, v: v });
  return v;
}
function versionAssets(html) {
  return html.replace(/(\s(?:href|src)=")(\/[\w\/.-]+\.(?:css|js|png|ico|svg|webp|jpg|webmanifest))"/g, function (all, pre, url) {
    const v = versionOf(url);
    return v ? pre + url + '?v=' + v + '"' : all;
  });
}
function sendStatic(req, res, sf, versioned) {
  fs.readFile(sf.file, function (err, data) {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': sf.type, 'Cache-Control': cacheFor(sf.kind, versioned) });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

// Le kit de design (kit.html) n'est servi qu'en local, jamais en production
const PROD = process.env.NODE_ENV === 'production' || !!process.env.RAILWAY_ENVIRONMENT || !!process.env.RAILWAY_ENVIRONMENT_NAME;

// Indexation de tout le site, sauf les routes techniques : API, WebSocket,
// extraits audio, salles de jeu (?salle=) et liens de Defi (/custom-xxxx)
const ROBOTS = 'User-agent: *\nAllow: /\n' + ['/ws', '/room/', '/name/', '/score', '/leaderboard', '/custom', '/fr/custom', '/audio/', '/*?salle=', '/*&salle=']
  .map(function (r) { return 'Disallow: ' + r + '\n'; }).join('') + '\nSitemap: ' + SITE + '/sitemap.xml\n';
const SITEMAP = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  ['/', '/a-propos', '/comment-jouer', '/mentions-legales', '/politique-de-confidentialite'].map(function (u) {
    return '  <url><loc>' + SITE + u + '</loc></url>\n';
  }).join('') + '</urlset>\n';

// ── Classement : 10 meilleurs scores par univers, 12 mois au plus ──
// Champs stockes : son-nom, score, univers, date, empreinte du code d'effacement.
const TOP = 10;
function hashKey(k) { return crypto.createHash('sha256').update(String(k)).digest('hex'); }
function validKey(k) { return typeof k === 'string' && /^[a-f0-9]{32,64}$/.test(k); }
function publicTop(list) { return list.slice(0, TOP).map(function (e) { return { name: e.name, score: e.score }; }); }
function themeList(theme) {
  return store.data.leaderboard.filter(function (e) { return e.theme === theme; }).sort(function (a, b) { return b.score - a.score || a.at - b.at; });
}
// Garde les 10 premiers de chaque univers ; le reste est supprime
function trimTop() {
  const byTheme = {};
  store.data.leaderboard.slice().sort(function (a, b) { return b.score - a.score || a.at - b.at; }).forEach(function (e) {
    (byTheme[e.theme] = byTheme[e.theme] || []).push(e);
  });
  const kept = [];
  Object.keys(byTheme).forEach(function (t) { kept.push.apply(kept, byTheme[t].slice(0, TOP)); });
  const removed = store.data.leaderboard.length - kept.length;
  store.data.leaderboard = kept;
  return removed;
}
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[crypto.randomInt(chars.length)];
  return rooms[code] ? genCode() : code;
}

const MAX_FRAME = 16384;
// Lit UNE trame WebSocket au debut de buf. Renvoie null si elle est
// incomplete ; sinon { opcode, payload, size } (size = octets consommes).
// Plusieurs trames peuvent arriver collees dans un meme paquet TCP.
function parseWsFrame(buf) {
  if (buf.length < 2) return null;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); offset = 4; }
  else if (len === 127) { if (buf.length < 10) return null; len = Number(buf.readBigUInt64BE(2)); offset = 10; }
  if (len > MAX_FRAME) return { opcode: -1, payload: '', size: buf.length };   // trame trop grande : connexion coupee
  if (buf.length < offset + (masked ? 4 : 0) + len) return null;
  const mask = masked ? buf.slice(offset, offset + 4) : null;
  if (masked) offset += 4;
  const payload = Buffer.from(buf.slice(offset, offset + len));
  if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  return { opcode: buf[0] & 0x0f, payload: payload.toString(), size: offset + len };
}

function makeWsFrame(data) {
  const payload = Buffer.from(JSON.stringify(data));
  const len = payload.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[0] = 0x81; header[1] = len; }
  else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  return Buffer.concat([header, payload]);
}

function wsSend(socket, data) { try { socket.write(makeWsFrame(data)); } catch(e) {} }

function broadcastAll(code, data) {
  if (!rooms[code]) return;
  rooms[code].players.forEach(function(p) { if (p.socket) wsSend(p.socket, data); });
}

// ── Deroulement d'une partie multijoueur : decide uniquement par le serveur ──
// Les navigateurs appliquent : game_start, reveal_now {index}, next_question {index}.
// Durees alignees sur le navigateur (sonara.js) :
const COUNTDOWN_MS = 3300;   // decompte 3-2-1 avant la 1re manche (doCD)
const BREAK_MS     = 5000;   // pause entre deux manches (doBreak)
const QUESTION_MS  = 30000;  // temps de reponse (G.td = 30 s)
const AUDIO_GRACE  = 5000;   // marge de chargement de l'extrait (= AUDIO_MAX)
// ── Points : c'est le serveur qui decide ──
// Le temps de chaque joueur part du moment ou SON extrait commence : son telephone
// l'annonce (audio_start) et le serveur note l'heure de reception. La reponse est
// datee a sa reception : la latence du reseau s'annule entre les deux messages.
// Annonce plausible : entre l'ouverture de la manche et AUDIO_MAX apres (sinon
// ramenee dans cet intervalle ; sans annonce, le temps part de l'ouverture).
// Artiste ou titre : 15 points x3 avant 5 s, x2 avant 10 s, x1 ensuite (les deux
// d'un coup : 2 x 15). Chaque element ne compte qu'une fois. Deux reponses a moins
// de TIE_MS d'ecart (temps de chacun) recoivent le meme multiplicateur.
const AUDIO_MAX = 5000, TIE_MS = 100, BASE = 15;
function multFor(ms) { return ms < 5000 ? 3 : ms < 10000 ? 2 : 1; }
const REVEAL_MS    = 5000;   // revelation (4 s pour la derniere manche)
// Connexion perdue en partie commencee : le joueur garde sa place GRACE_MS
// (meme identifiant, nouveau socket), puis il est retire. Il ne bloque
// personne pendant ce temps (compte comme ayant repondu).
const GRACE_MS     = 60000;
// Journal de diagnostic (evenements techniques des telephones) : une ligne par
// evenement, code de salle et identifiant de session aleatoire, aucun son-nom
const DIAG_EVENTS = /^(ws_close|ws_error|cache|premier_plan|surveillance_pause|surveillance_revelation|surveillance_attente|sync_recu|reconnexion|reconnexion_ok|reconnexion_echec|ping_perdu|grace_debut|grace_fin|retour)$/;
let diagMinute = 0, diagCount = 0;
function diagLog(code, sid, ev, extra) {
  const now = Date.now();
  if (now - diagMinute > 60000) { diagMinute = now; diagCount = 0; }
  if (++diagCount > 600 || !DIAG_EVENTS.test(ev)) return;
  let line = '[diag] salle ' + String(code || '-').replace(/[^A-Z0-9]/g, '').slice(0, 4) + ' session ' + (/^[a-z0-9]{6,16}$/.test(sid || '') ? sid : '-') + ' ' + ev;
  ['code', 'ms', 'idx', 'n'].forEach(function (k) { if (extra && typeof extra[k] === 'number' && isFinite(extra[k])) line += ' ' + k + '=' + Math.round(extra[k]); });
  console.log(line);
}
// Un joueur part : si tous les joueurs restants ont fini, on revele
function checkAllDone(code) {
  var room = rooms[code];
  if (room && room.phase === 'question' && room.players.length && room.players.every(function(x){ return x.answered || !x.socket; })) revealQuestion(code);
}
// Salles en memoire seulement. Supprimees : des que le dernier joueur part,
// 2 min apres la creation si personne n'y entre, apres 2 h sans activite.
const ROOM_TTL = 7200000, EMPTY_TTL = 120000;
function dropRoom(code) {
  var r = rooms[code]; if (!r) return;
  clearRoomTimer(r); clearTimeout(r.expire);
  r.players.forEach(function(pl){ clearTimeout(pl.graceT); try { if (pl.socket) pl.socket.end(); } catch(e) {} });
  delete rooms[code];
}
function keepRoom(code, ms) {
  var room = rooms[code]; if (!room) return;
  clearTimeout(room.expire);
  room.expire = setTimeout(function(){ dropRoom(code); }, ms || ROOM_TTL);
}
function playerList(room) { return room.players.map(function(pl){ return { id: pl.id, name: pl.name, score: pl.score }; }); }
// Un joueur part : s'il etait l'hote, le premier joueur restant le remplace
function removePlayer(code, playerId) {
  var room = rooms[code]; if (!room) return;
  var before = room.players.length;
  room.players.forEach(function(pl){ if (pl.id === playerId) clearTimeout(pl.graceT); });
  room.players = room.players.filter(function(pl){ return pl.id !== playerId; });
  if (room.players.length === before) return;
  if (!room.players.length) { dropRoom(code); return; }
  if (room.host === playerId && room.players.length) room.host = room.players[0].id;
  checkAllDone(code);
  broadcastAll(code, { type: 'player_left', id: playerId, host: room.host, players: playerList(room) });
}
function clearRoomTimer(room) { if (room.questionTimer) { clearTimeout(room.questionTimer); room.questionTimer = null; } }
// Ouvre la manche room.question ; filet de securite si un joueur ne repond jamais
function startQuestion(code, delayBefore) {
  var room = rooms[code]; if (!room) return;
  clearRoomTimer(room);
  room.phase = 'question';
  room.players.forEach(function(x){ x.answered = false; });
  room.roundOpen = Date.now() + delayBefore;   // fin de la pause : les telephones lancent l'extrait
  room.rs = {};                                 // par joueur : debut de l'extrait, elements trouves
  room.questionTimer = setTimeout(function(){ revealQuestion(code); }, delayBefore + QUESTION_MS + AUDIO_GRACE);
}
// Revele la manche en cours (une seule fois), puis enchaine la suivante
// Debut de l'extrait d'un joueur pour la manche en cours (ramene dans l'intervalle plausible)
function roundStart(room, id, now) {
  var r = room.rs[id] = room.rs[id] || {};
  if (r.start == null) r.start = Math.min(Math.max(now, room.roundOpen), room.roundOpen + AUDIO_MAX);
  return r;
}
// Element trouve (artist ou title) : temps mesure par le serveur, egalite a moins de TIE_MS
function award(room, pl, key, ms) {
  var r = room.rs[pl.id], mult = multFor(ms);
  room.players.forEach(function(o){
    var e = o.id !== pl.id && room.rs[o.id] && room.rs[o.id][key];
    if (!e || Math.abs(e.ms - ms) >= TIE_MS) return;
    if (e.mult > mult) mult = e.mult;
    else if (e.mult < mult) { o.score += BASE * (mult - e.mult); e.pts += BASE * (mult - e.mult); e.mult = mult; }
  });
  r[key] = { ms: ms, mult: mult, pts: BASE * mult };
  pl.score = (pl.score || 0) + BASE * mult;
  return BASE * mult;
}
// Recapitulatif de la manche : temps de reponse (dernier element trouve) et points
function roundRecap(room) {
  return room.players.map(function(pl){
    var r = (room.rs || {})[pl.id] || {}, els = [r.artist, r.title].filter(Boolean);
    return { id: pl.id, name: pl.name, ms: els.length ? Math.max.apply(null, els.map(function(e){ return e.ms; })) : null,
      pts: els.reduce(function(s, e){ return s + e.pts; }, 0),
      found: r.artist && r.title ? 'both' : r.artist ? 'artist' : r.title ? 'title' : 'none' };
  });
}
// Classement final decide par le serveur, identique sur tous les ecrans :
// rang partage en cas d'egalite (1, 1, 3), phrase du ou des gagnants.
function finalStandings(room) {
  var list = room.players.map(function(pl){ return { id: pl.id, name: pl.name, score: pl.score || 0 }; })
    .sort(function(a, b){ return b.score - a.score; });
  list.forEach(function(e, i){ e.rank = i && e.score === list[i - 1].score ? list[i - 1].rank : i + 1; });
  var top = list.filter(function(e){ return e.rank === 1; });
  var phrase = top.length === 1 ? top[0].name + ' a tout déchiré !'
    : top.length === 2 ? top[0].name + ' et ' + top[1].name + ' à égalité !'
    : 'Égalité parfaite !';
  return { ranking: list, phrase: phrase, leaders: top.length };
}
// Etat de la partie pour un joueur qui revient ou qui le demande : manche,
// phase (pause, question, revelation, fin), temps restant dans la phase, scores
function syncMsg(room, pl) {
  var now = Date.now(), m = { type: 'sync', index: room.question || 0, host: room.host, players: scoreList(room), answered: !!(pl && pl.answered) };
  if (!room.started) { m.phase = 'lobby'; m.players = playerList(room); return m; }
  m.trackOrder = room.trackOrder || null;
  if (room.phase === 'done') { m.phase = 'done'; m.final = finalStandings(room); return m; }
  if (room.phase === 'reveal') { m.phase = 'reveal'; m.remaining = Math.max(0, (room.phaseEnd || now) - now); m.recap = roundRecap(room); return m; }
  if (now < room.roundOpen) { m.phase = 'pause'; m.remaining = room.roundOpen - now; return m; }
  m.phase = 'question'; m.remaining = Math.max(0, room.roundOpen + QUESTION_MS - now);
  return m;
}
function scoreList(room) { return room.players.map(function(x){ return { id: x.id, name: x.name, score: x.score, done: !!x.answered }; }); }
function revealQuestion(code) {
  var room = rooms[code]; if (!room || room.phase !== 'question') return;
  clearRoomTimer(room);
  room.phase = 'reveal';
  var idx = room.question, isLast = idx >= room.trackCount - 1;
  room.phaseEnd = Date.now() + (isLast ? REVEAL_MS - 1000 : REVEAL_MS);
  broadcastAll(code, { type: 'reveal_now', index: idx, recap: roundRecap(room) });
  room.questionTimer = setTimeout(function(){
    var r = rooms[code]; if (!r) return;
    r.question = idx + 1;
    var fin = r.question >= r.trackCount;
    broadcastAll(code, fin ? { type: 'next_question', index: r.question, final: finalStandings(r) } : { type: 'next_question', index: r.question });
    if (r.question >= r.trackCount) { r.phase = 'done'; r.questionTimer = null; }
    else startQuestion(code, BREAK_MS);
  }, isLast ? REVEAL_MS - 1000 : REVEAL_MS);
}

function handleRequest(req, res) {
  let p;
  try {
    const u = new URL(req.url, 'http://localhost');
    p = { pathname: u.pathname, query: Object.fromEntries(u.searchParams) };
  } catch (e) { res.writeHead(400); res.end(); return; }
  securityHeaders(req, res);
  const to = redirectTarget(req);
  if (to) { res.writeHead(301, { Location: to, 'Cache-Control': 'public, max-age=3600' }); res.end(); return; }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');   // API ; fichiers : voir cacheFor

  // ── Salles (en memoire) : creer, verifier avant d'entrer ──
  // Le code circule dans le corps de la requete, jamais dans l'URL (journaux).
  if (p.pathname === '/room/create' && req.method === 'POST') {
    if (limited(req, 'salle')) { tooMany(res); return; }
    readBody(req, function (err, data) {
      if (err || !data || !validId(data.playerId) || !/^(?=.{2,20}$)[a-z]+(?:-[a-z]+)*$/.test(String(data.theme || ''))) { sendJson(res, 400, {}); return; }
      const code = genCode();
      rooms[code] = { code, theme: data.theme, host: data.playerId, players: [], started: false, phase: 'lobby', question: 0 };
      keepRoom(code, EMPTY_TTL);
      sendJson(res, 200, { code });
    });
    return;
  }
  if (p.pathname === '/room/info' && req.method === 'POST') {
    if (limited(req, 'rejoindre')) { tooMany(res); return; }
    readBody(req, function (err, data) {
      const room = !err && data && rooms[String(data.code || '').toUpperCase()];
      if (!room) { sendJson(res, 404, {}); return; }
      // Son-noms seulement : aucun identifiant de joueur
      const host = room.players.find(function(pl){ return pl.id === room.host; });
      sendJson(res, 200, {
        code: room.code, theme: room.theme, started: room.started, phase: room.phase || 'lobby',
        hostName: host ? host.name : '',
        players: room.players.map(function(pl){ return { name: pl.name, host: pl.id === room.host }; })
      });
    });
    return;
  }

  // ── Son-nom : forme et filtre, avant de jouer ──
  if (p.pathname === '/name/check' && req.method === 'POST') {
    if (limited(req, 'nom')) { tooMany(res); return; }
    readBody(req, function (err, data) {
      if (err || !data) { sendJson(res, 400, {}); return; }
      const v = moderation.verifie(data.name);
      sendJson(res, 200, v.ok ? { ok: true, name: v.nom } : { ok: false, reason: v.raison });
    });
    return;
  }

  // ── Lien de Defi : le mode n'existe plus, on ne peut plus en creer ──
  // Les anciens liens restent resolus (GET ci-dessous) et purges 12 mois
  // apres leur derniere utilisation (purgeLinks).
  if (p.pathname === '/custom' && req.method === 'POST') {
    sendJson(res, 410, { error: 'gone' });
    return;
  }
  if (p.pathname.indexOf('/custom/') === 0 && req.method === 'GET') {
    const code = p.pathname.slice(8).replace(/[^a-z0-9]/gi, '').slice(0, 12);
    const rec = store.data.customLinks[code];
    if (!rec) { sendJson(res, 404, {}); return; }
    // Derniere utilisation (jour) : le lien est supprime 12 mois apres
    const today = new Date().toISOString().slice(0, 10);
    if (rec.used !== today) { rec.used = today; store.save(); }
    sendJson(res, 200, { theme: rec.theme, themeName: rec.themeName || '' });
    return;
  }

  // ── Classement : enregistre seulement si le score entre dans le top 10 ──
  // key : code d'effacement tire par le navigateur ; seule son empreinte est gardee.
  if (p.pathname === '/score' && req.method === 'POST') {
    if (limited(req, 'score')) { tooMany(res); return; }
    readBody(req, function (err, data) {
      if (err || !data) { sendJson(res, 400, {}); return; }
      const v = moderation.verifie(data.name);
      if (!v.ok) { sendJson(res, 400, { error: 'nom', reason: v.raison }); return; }
      const theme = slug(data.theme);
      const entry = { name: v.nom, score: Math.max(0, Math.min(100000, parseInt(data.score, 10) || 0)), theme: theme, at: Date.now() };
      if (validKey(data.key)) entry.eh = hashKey(data.key);
      store.data.stats.gamesPlayed = (store.data.stats.gamesPlayed || 0) + 1;
      let list = themeList(theme);
      const entre = entry.score > 0 && (list.length < TOP || entry.score > list[TOP - 1].score);
      if (entre) {
        store.data.leaderboard.push(entry);
        trimTop();
        list = themeList(theme);
      }
      store.save();
      const rank = entre ? list.indexOf(entry) + 1 : 0;
      sendJson(res, 200, { rank: rank, saved: entre, gamesPlayed: store.data.stats.gamesPlayed, top: publicTop(list) });
    });
    return;
  }
  // ── Droit a l'effacement : supprime les scores dont l'empreinte correspond ──
  if (p.pathname === '/score/delete' && req.method === 'POST') {
    if (limited(req, 'effacement')) { tooMany(res); return; }
    readBody(req, function (err, data) {
      const keys = !err && data && Array.isArray(data.keys) ? data.keys.filter(validKey).slice(0, 500) : [];
      if (!keys.length) { sendJson(res, 200, { deleted: 0 }); return; }
      const hs = new Set(keys.map(hashKey));
      const before = store.data.leaderboard.length;
      store.data.leaderboard = store.data.leaderboard.filter(function (e) { return !(e.eh && hs.has(e.eh)); });
      const deleted = before - store.data.leaderboard.length;
      if (deleted) store.save();
      sendJson(res, 200, { deleted: deleted });
    });
    return;
  }
  if (p.pathname === '/leaderboard' && req.method === 'GET') {
    const th = p.query.theme ? slug(p.query.theme) : null;
    const list = th ? themeList(th) : store.data.leaderboard.slice().sort(function (a, b) { return b.score - a.score; });
    sendJson(res, 200, { top: publicTop(list), gamesPlayed: store.data.stats.gamesPlayed || 0 });
    return;
  }

  // Fichiers statiques : code, images, icones, polices
  const sf = staticFile(p.pathname);
  if (sf) { sendStatic(req, res, sf, !!p.query.v); return; }

  // Pages
  if (req.method === 'GET' || req.method === 'HEAD') {
    const page = p.pathname.length > 1 ? p.pathname.replace(/\/+$/, '') : '/';
    if (PAGES[page]) { sendPage(req, res, page); return; }
    // Lien de Defi : /custom-xxxx ou /fr/custom-xxxx (accueil, univers preselectionne)
    if (/^\/(?:fr\/)?custom-[a-z0-9]{4,12}\/?$/i.test(p.pathname)) { sendPage(req, res, '/'); return; }
    if (p.pathname === '/kit.html' && !PROD) { sendHtml(req, res, 'kit.html'); return; }
    if (p.pathname === '/robots.txt' || p.pathname === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': p.pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      res.end(p.pathname === '/robots.txt' ? ROBOTS : SITEMAP);
      return;
    }
  }

  // Audio : Safari sur iPhone charge les extraits par morceaux (en-tete Range)
  // et refuse de les lire si le serveur ne repond pas 206 avec la taille.
  if (p.pathname.startsWith('/audio/')) {
    var audioName;
    try { audioName = path.basename(decodeURIComponent(p.pathname)); } catch (e) { res.writeHead(400); res.end(); return; }
    // noms des extraits : lettres, chiffres, _ . - (un octet nul ou tout autre
    // caractere faisait planter fs.stat, donc tout le serveur)
    if (!/^[A-Za-z0-9_.-]+\.mp3$/.test(audioName)) { res.writeHead(404); res.end('Not found'); return; }
    var audioFile = path.join(__dirname, 'audio', audioName);
    fs.stat(audioFile, function(err, st) {
      if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
      var size = st.size, range = req.headers.range, m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
      // extraits : noms jamais reutilises, un an de cache
      var head = {'Content-Type':'audio/mpeg', 'Accept-Ranges':'bytes', 'Cache-Control': UN_AN};
      if (m && (m[1] || m[2])) {
        var start = m[1] ? parseInt(m[1], 10) : Math.max(0, size - parseInt(m[2], 10));
        var end = m[1] && m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1;
        if (start >= size || start > end) { head['Content-Range'] = 'bytes */' + size; res.writeHead(416, head); res.end(); return; }
        head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
        head['Content-Length'] = end - start + 1;
        res.writeHead(206, head);
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(audioFile, {start: start, end: end}).pipe(res);
        return;
      }
      head['Content-Length'] = size;
      res.writeHead(200, head);
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(audioFile).pipe(res);
    });
    return;
  }

  // Toute autre adresse : vraie page 404
  if (req.method === 'GET' || req.method === 'HEAD') { send404(req, res); return; }
  res.writeHead(404); res.end();
}
// Filet de securite : une erreur imprevue dans une requete repond 500 et
// est journalisee, sans arreter le serveur (salles en cours preservees)
const server = http.createServer(function (req, res) {
  try { handleRequest(req, res); }
  catch (e) {
    console.error('[requete] erreur', req.method, String(req.url).slice(0, 200), e && e.stack || e);
    try { if (!res.headersSent) res.writeHead(500); res.end(); } catch (e2) {}
  }
});

// ── WebSocket : le premier message { type:'join', code, id, name } fait entrer
// dans la salle. Rien de personnel dans l'URL (journaux de l'hebergeur).
server.on('upgrade', function(req, socket) {
  socket.on('error', function(){});
  let pathname = '';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch (e) {}
  const key = req.headers['sec-websocket-key'];
  // Meme site seulement (l'en-tete Origin est toujours envoye par les navigateurs)
  const origin = req.headers.origin, hosts = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).map(function(h){ return String(h).split(',')[0].trim(); });
  let originOk = !origin;
  try { if (origin) { const oh = new URL(origin).host; originOk = hostAllowed(oh) && hosts.indexOf(oh) >= 0; } } catch (e) {}
  if (pathname !== '/ws' || !key || !originOk || limited(req, 'rejoindre')) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  let code = null, playerId = null, joined = false, diagReset = 0, diagNb = 0;
  const now0 = Date.now;
  function refuse(reason, extra) {
    wsSend(socket, Object.assign({ type: 'join_refused', reason: reason }, extra || {}));
    setTimeout(function(){ try { socket.end(); } catch(e) {} }, 50);
  }
  const joinTimer = setTimeout(function(){ if (!joined) socket.destroy(); }, 10000);
  function join(msg) {
    const c = String(msg.code || '').toUpperCase(), room = rooms[c];
    if (!room) { refuse('missing'); return; }
    // Retour d'un joueur deja dans la salle (connexion perdue puis retrouvee) :
    // meme place, nouveau socket, etat de la partie renvoye
    const back = msg.rejoin && validId(msg.id) && room.players.find(function(x){ return x.id === msg.id; });
    if (back) {
      clearTimeout(joinTimer); clearTimeout(back.graceT); back.graceT = null;
      const old = back.socket;
      back.socket = socket; back.sid = msg.sid;
      code = c; playerId = msg.id; joined = true;
      if (old && old !== socket) { try { old.destroy(); } catch(e) {} }
      keepRoom(code);
      diagLog(code, back.sid, 'retour');
      wsSend(socket, syncMsg(room, back));
      if (!room.started) broadcastAll(code, { type: 'player_joined', host: room.host, players: playerList(room) });
      return;
    }
    if (room.started) { refuse('started'); return; }
    if (!validId(msg.id) || room.players.some(function(x){ return x.id === msg.id; })) { refuse('id'); return; }
    const v = moderation.verifie(msg.name);
    if (!v.ok) { refuse('name', { detail: v.raison }); return; }
    clearTimeout(joinTimer);
    code = c; playerId = msg.id; joined = true;
    room.players.push({ id: playerId, name: v.nom, socket, score: 0, sid: msg.sid });
    keepRoom(code);
    broadcastAll(code, { type: 'player_joined', host: room.host, players: playerList(room) });
  }
  let pending = Buffer.alloc(0);
  socket.on('data', function(buf) {
    pending = Buffer.concat([pending, buf]);
    if (pending.length > 4 * MAX_FRAME) { socket.destroy(); return; }
    let frame;
    while ((frame = parseWsFrame(pending))) {
      pending = pending.slice(frame.size);
      if (frame.opcode === -1) { socket.destroy(); return; }
      if (!joined) {
        if (frame.opcode === 8) { socket.destroy(); return; }
        let msg = null;
        try { msg = frame.opcode === 1 ? JSON.parse(frame.payload) : null; } catch (e) {}
        if (msg && msg.type === 'join') join(msg); else if (frame.opcode === 1) { socket.destroy(); return; }
        continue;
      }
      if (rooms[code]) keepRoom(code);   // activite : la salle reste ouverte
      handleFrame(frame);
    }
  });
  // Onglet ferme, reseau coupe, telephone verrouille : en partie commencee, le
  // joueur garde sa place GRACE_MS (retour possible), sinon il quitte la salle.
  // Depart volontaire : message 'leave'.
  function gone() {
    const room = rooms[code]; if (!room) return;
    const pl = room.players.find(function(x){ return x.id === playerId; });
    if (!pl || pl.socket !== socket) return;   // deja remplace par une nouvelle connexion
    if (!room.started) { removePlayer(code, playerId); return; }
    pl.socket = null;
    diagLog(code, pl.sid, 'grace_debut');
    clearTimeout(pl.graceT);
    const c = code, id = playerId;
    pl.graceT = setTimeout(function(){
      const r = rooms[c], p2 = r && r.players.find(function(x){ return x.id === id; });
      if (p2 && !p2.socket) { diagLog(c, p2.sid, 'grace_fin'); removePlayer(c, id); }
    }, GRACE_MS);
    checkAllDone(code);
  }
  socket.on('close', function(){ clearTimeout(joinTimer); if (joined) gone(); });
  function handleFrame(frame) {
    try {
      if (frame.opcode === 8) { gone(); try { socket.end(); } catch(e) {} return; }
      if (frame.opcode !== 1) return;
      const msg = JSON.parse(frame.payload);
      const me = rooms[code] && rooms[code].players.find(function(x){ return x.id === playerId; });
      if (!me || me.socket !== socket) return;   // ancienne connexion de ce joueur
      if (msg.type === 'ping') { wsSend(socket, { type: 'pong' }); return; }
      if (msg.type === 'sync_req') { wsSend(socket, syncMsg(rooms[code], me)); return; }
      if (msg.type === 'leave') { removePlayer(code, playerId); try { socket.end(); } catch(e) {} return; }
      if (msg.type === 'diag') {
        if (now0() - diagReset > 60000) { diagReset = now0(); diagNb = 0; }
        if (++diagNb <= 30 && typeof msg.ev === 'string') diagLog(code, typeof msg.sid === 'string' ? msg.sid : me.sid, msg.ev, msg);
        return;
      }
      if (msg.type === 'start' && rooms[code].host === playerId && !rooms[code].started) {
        rooms[code].started = true;
        rooms[code].players.forEach(function(x){ x.score = 0; x.answered = false; });
        keepRoom(code);
        var trackCount = Math.max(1, Math.min(50, parseInt(msg.trackCount, 10) || 10));
        var totalTracks = Math.max(trackCount, Math.min(500, parseInt(msg.totalTracks, 10) || trackCount));
        var indices = [];
        for (var ti = 0; ti < totalTracks; ti++) indices.push(ti);
        for (var ti = indices.length - 1; ti > 0; ti--) {
          var tj = Math.floor(Math.random() * (ti + 1));
          var tmp = indices[ti]; indices[ti] = indices[tj]; indices[tj] = tmp;
        }
        var trackOrder = indices.slice(0, trackCount);
        rooms[code].trackCount = trackOrder.length;
        rooms[code].trackOrder = trackOrder;
        rooms[code].question = 0;
        broadcastAll(code, { type: 'game_start', theme: rooms[code].theme, trackOrder: trackOrder });
        startQuestion(code, COUNTDOWN_MS);
      }
      var rq = rooms[code], now = Date.now();
      // Manche ouverte seulement a la fin de la pause (roundOpen) : avant, rien ne compte
      var live = rq && rq.started && rq.phase === 'question' && msg.index === rq.question && now >= rq.roundOpen;
      // Debut de l'extrait sur ce telephone
      if (msg.type === 'audio_start' && live) roundStart(rq, playerId, now);
      // Artiste, titre ou les deux trouves : le serveur date la reponse et compte les points
      if (msg.type === 'found' && live && /^(artist|title|both)$/.test(msg.what)) {
        var fp = rq.players.find(function(x){ return x.id === playerId; });
        var fr = roundStart(rq, playerId, now), ms = now - fr.start, gain = 0;
        if (fp && ms <= QUESTION_MS + 500) {
          (msg.what === 'both' ? ['artist', 'title'] : [msg.what]).forEach(function(k){ if (!fr[k]) gain += award(rq, fp, k, ms); });
          if (gain) wsSend(fp.socket, { type: 'points', index: rq.question, what: msg.what, points: gain, ms: ms, total: fp.score });
          broadcastAll(code, { type: 'score_update', players: scoreList(rq) });
        }
      }
      if (msg.type === 'answer') {
        var pl = rooms[code].players.find(function(x){ return x.id === playerId; });
        // reponse d'une autre manche (message en retard) : ignoree
        var staleAnswer = typeof msg.index === 'number' && msg.index !== rooms[code].question;
        // Reponse recue pendant la pause (avant l'ouverture de la manche) : ignoree
        if (rooms[code].phase === 'question' && now < rooms[code].roundOpen) staleAnswer = true;
        if (pl && !staleAnswer) {
          // Les points annonces par le telephone ne comptent plus (voir 'found')
          if (msg.done) pl.answered = true;
          broadcastAll(code, { type: 'score_update', players: scoreList(rooms[code]) });
          if (msg.done && rooms[code].phase === 'question') {
            var allDone = rooms[code].players.every(function(x){ return x.answered || !x.socket; });
            if (allDone) revealQuestion(code);   // sinon : fin du temps (filet du serveur)
          }
        }
      }
      // ── Meme groupe, nouvelle partie (fin de partie, hote seulement) ──
      var room = rooms[code], isHost = room && room.host === playerId, over = room && (!room.started || room.phase === 'done');
      // L'hote choisit le prochain univers : les invites l'attendent
      if ((msg.type === 'choosing' || msg.type === 'choosing_end') && isHost && over) {
        broadcastAll(code, { type: msg.type === 'choosing' ? 'host_choosing' : 'host_choosing_end' });
      }
      // Retour de tout le groupe dans la salle (meme code, memes joueurs), scores a zero
      if (msg.type === 'new_game' && isHost && over) {
        if (typeof msg.theme === 'string' && /^(?=.{2,20}$)[a-z]+(?:-[a-z]+)*$/.test(msg.theme)) room.theme = msg.theme;
        clearRoomTimer(room);
        room.started = false; room.phase = 'lobby'; room.question = 0;
        room.players.forEach(function(x){ x.score = 0; x.answered = false; });
        keepRoom(code);
        broadcastAll(code, { type: 'back_to_lobby', theme: room.theme, host: room.host, players: playerList(room) });
      }
      // 'reveal_done' (ancien client) : ignore, le serveur enchaine seul les manches
    } catch(e) {}
  }
});

// ── Conservation des scores : 12 mois apres la partie, 10 par univers ──
// Au demarrage puis une fois par jour. Retire aussi tout ce qui ne respecte
// pas les regles : champs en trop, son-nom refuse, score hors du top 10.
// Un score sans date (ancien format) recoit la date du jour.
const CHAMPS = ['name', 'score', 'theme', 'at', 'eh'];
function purgeScores() {
  var now = Date.now();
  var limit = new Date(now); limit.setMonth(limit.getMonth() - 12);
  var cutoff = limit.getTime();
  var list = Array.isArray(store.data.leaderboard) ? store.data.leaderboard : [];
  var before = JSON.stringify(list);
  var kept = [];
  list.forEach(function (e) {
    if (!e || typeof e !== 'object') return;
    var v = moderation.verifie(e.name);
    if (!v.ok) return;
    var c = { name: v.nom, score: Math.max(0, Math.min(100000, parseInt(e.score, 10) || 0)), theme: slug(e.theme), at: Number(e.at) || now };
    if (typeof e.eh === 'string' && /^[a-f0-9]{64}$/.test(e.eh)) c.eh = e.eh;
    if (c.at >= cutoff && c.score > 0) kept.push(c);
  });
  store.data.leaderboard = kept;
  trimTop();
  var removed = list.length - store.data.leaderboard.length;
  if (JSON.stringify(store.data.leaderboard) !== before) store.save();
  return removed;
}

// ── Retrait d'un son-nom par l'administration (scripts/retirer-son-nom.js) ──
// La commande depose DATA_DIR/retraits.json ; le serveur l'applique en memoire,
// enregistre, puis supprime le fichier. Aucune route publique.
const RETRAITS = path.join(store.DATA_DIR, 'retraits.json');
function normName(n) { return moderation.nettoie(n).toLocaleLowerCase('fr'); }
function applyRetraits() {
  var names;
  try { names = JSON.parse(fs.readFileSync(RETRAITS, 'utf8')); } catch (e) { return; }
  try { fs.unlinkSync(RETRAITS); } catch (e) {}
  if (!Array.isArray(names) || !names.length) return;
  var set = new Set(names.map(normName));
  var before = store.data.leaderboard.length;
  store.data.leaderboard = store.data.leaderboard.filter(function (e) { return !set.has(normName(e.name)); });
  if (store.data.leaderboard.length !== before) store.save();
  console.log('[classement] retrait administratif : ' + (before - store.data.leaderboard.length) + ' score(s) supprime(s)');
}

// ── Liens Defi : supprimes 12 mois apres leur derniere utilisation ──
// (creation, ou derniere ouverture du lien) ; meme purge quotidienne.
function purgeLinks() {
  var limit = new Date(); limit.setMonth(limit.getMonth() - 12);
  var cutoff = limit.getTime(), links = store.data.customLinks || {}, removed = 0;
  Object.keys(links).forEach(function (k) {
    var e = links[k] || {}, last = Math.max(Number(e.at) || 0, e.used ? Date.parse(e.used) || 0 : 0);
    if (!last) { e.at = Date.now(); return; }   // ancien format sans date : 12 mois a partir d'aujourd'hui
    if (last < cutoff) { delete links[k]; removed++; }
  });
  if (removed) store.save();
  return removed;
}
function dailyPurge() { purgeScores(); purgeLinks(); }

dailyPurge();
applyRetraits();
setInterval(dailyPurge, 24 * 60 * 60 * 1000).unref();
setInterval(applyRetraits, 5000).unref();

module.exports = { purgeScores: purgeScores };

server.listen(PORT, function(){ console.log('SONARA on port ' + PORT); });
