// Charge sonara.js dans Node (sans navigateur) pour tester tryGuess sur le vrai code.
// Tout ce qui touche au DOM, au son ou au réseau est remplacé par des objets inertes.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function inerte() {
  const f = function () { return inerte(); };
  return new Proxy(f, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'length') return 0;
      return inerte();
    },
    set() { return true; },
    apply() { return inerte(); },
    construct() { return inerte(); },
    has() { return true; },
  });
}

function chargerSonara() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'sonara.js'), 'utf8');
  const base = { console, Math, JSON, Date, String, Array, Object, Number, RegExp, Boolean,
    parseInt, parseFloat, isNaN, Promise, Set, Map, Symbol, Error,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0 };
  const ctx = new Proxy(base, {
    has() { return true; },
    get(t, k) { return k in t ? t[k] : (typeof k === 'symbol' ? undefined : inerte()); },
    set(t, k, v) { t[k] = v; return true; },
  });
  base.window = ctx; base.self = ctx; base.globalThis = ctx;
  const context = vm.createContext(base);
  // le Proxy sert de portée globale : les noms inconnus deviennent inertes
  vm.runInContext('with(__p){' + src + '\n;__p.__exp={THEMES:THEMES,tryGuess:tryGuess,normalize:normalize}}',
    Object.assign(context, { __p: ctx }));
  const exp = base.__exp;

  // Joue une saisie sur un morceau ; renvoie {artiste, titre} trouvés
  function jouer(q, saisies) {
    const G = { qs: [q], cq: 0, foundA: false, foundT: false, pl: [], ps: 'test' };
    base.G = G;
    base.WS = null;
    for (const s of [].concat(saisies)) exp.tryGuess(s, false);
    return { artiste: G.foundA, titre: G.foundT };
  }
  return Object.assign({ jouer }, exp);
}
module.exports = { chargerSonara };
