// Tests de la comparaison des reponses (tryGuess dans sonara.js).
// Lancer : npm test
'use strict';
const { chargerSonara } = require('./charger-sonara.js');
const S = chargerSonara();

const tous = [];
for (const k in S.THEMES) (S.THEMES[k].tracks || []).forEach(q => tous.push(q));
function morceau(a, t) {
  const q = tous.find(x => x.a === a && x.t === t);
  if (!q) throw new Error('Morceau introuvable : ' + a + ' / ' + t);
  return q;
}
const inverse = s => s.trim().split(/\s+/).reverse().join(' ');

let ok = 0, ko = 0;
function attendu(nom, q, saisie, art, tit) {
  const r = S.jouer(q, saisie);
  if (r.artiste === art && r.titre === tit) { ok++; return; }
  ko++;
  console.log('ECHEC  ' + nom + ' : « ' + saisie + ' » sur ' + q.a + ' / ' + q.t +
    ' -> artiste=' + r.artiste + ' titre=' + r.titre + ' (attendu ' + art + '/' + tit + ')');
}

const alex = morceau('Alex Catherine', "Fleur d'elle");
const happy = morceau('Vybz Kartel', 'Happy pum pum');
const xrated = morceau('Vybz Kartel ft Kalash', 'Xrated');
const difficiles = morceau('Les Difficiles de Pétion-Ville', 'Espoir');
const backbend = morceau('Subance ft Uncle Ellis', 'Back bend (remix)');
const arly = morceau('Arly Larivière', 'Souvenir');

// ── Retours de la joueuse ──
attendu('artiste inverse', alex, 'Catherine Alex', true, false);
attendu('titre inverse', happy, 'pum pum happy', false, true);

// ── Ordre normal : inchange ──
attendu('artiste normal', alex, 'Alex Catherine', true, false);
attendu('titre normal', happy, 'Happy pum pum', false, true);
attendu('titre alternatif', happy, 'Happy pum pump', false, true);

// ── Pas de validation sur le mauvais champ ──
attendu('artiste inverse ne vaut pas titre', happy, 'Kartel Vybz', true, false);
attendu('titre inverse ne vaut pas artiste', alex, "d'elle Fleur", false, true);

// ── Normalisation conservee (casse, accents, ponctuation, feat, parentheses) ──
attendu('majuscules', happy, 'PUM PUM HAPPY', false, true);
attendu('accents', arly, 'Lariviere Arly', true, false);
attendu('feat inverse (credit complet)', xrated, 'Kalash ft Vybz Kartel', true, false);
attendu('feat inverse (un seul artiste)', xrated, 'Kartel Vybz', true, false);
attendu('parentheses', backbend, '(remix) bend Back', false, true);
attendu('alias inverse', difficiles, 'Difficiles Les', true, false);

// ── Artiste + titre dans la meme saisie, mots inverses ──
attendu('combine inverse', alex, "Catherine Alex Fleur d'elle", true, true);
attendu('combine titre puis artiste', happy, 'pum pum happy Kartel Vybz', true, true);

// ── Non-regression : un seul mot, mot en moins ──
attendu('un seul mot (artiste)', alex, 'Catherine', false, false);
attendu('un seul mot (artiste)', alex, 'Alex', false, false);
attendu('un seul mot (titre)', happy, 'happy', false, false);
attendu('mot en moins (titre)', happy, 'pum happy', false, false);
attendu('mot en moins (titre)', happy, 'pum pum', false, false);
// Deja acceptes avant (tolerance aux fautes sur le titre entier) : inchange
attendu('existant : faute proche', happy, 'happy happy pum', false, true);
attendu('existant : faute proche', happy, 'happy pum', false, true);
attendu('autre artiste', alex, 'Catherine Ringer', false, false);
// Ordre libre = mots exacts : pas de faute toleree en plus du melange
attendu('faute + ordre inverse', alex, 'Catherin Alex', false, false);
// Les tolerances existantes ne changent pas
attendu('faute ordre normal', alex, 'Alex Catherin', true, false);
attendu('faute ordre normal', happy, 'Vybz Kartell', true, false);

// ── Mot en plus : meme resultat qu'avec l'ordre normal ──
// (la regle existante « artiste + autre chose » dans une meme saisie s'applique pareil)
for (const [q, champ] of [[alex, 'a'], [happy, 't'], [xrated, 'a'], [difficiles, 'a']]) {
  const ref = S.jouer(q, q[champ] + ' bonus');
  const r = S.jouer(q, inverse(q[champ]) + ' bonus');
  if (r.artiste === ref.artiste && r.titre === ref.titre) ok++;
  else { ko++; console.log('ECHEC  mot en plus : « ' + inverse(q[champ]) + ' bonus » different de l\'ordre normal'); }
}

console.log('Cas unitaires : ' + ok + ' reussis, ' + ko + ' en echec');

// ── Controle sur tous les morceaux ──
// Artiste et titre acceptes dans l'ordre normal ET dans l'ordre inverse des mots
const echecs = [];
for (const q of tous) {
  const essais = [
    ['artiste', q.a, 'artiste'], ['artiste inverse', inverse(q.a), 'artiste'],
    ['titre', q.t, 'titre'], ['titre inverse', inverse(q.t), 'titre'],
  ];
  for (const [nom, saisie, champ] of essais) {
    const r = S.jouer(q, saisie);
    if (!r[champ]) echecs.push(q.a + ' / ' + q.t + ' : ' + nom + ' « ' + saisie + ' » refuse');
  }
}
console.log('Controle complet : ' + tous.length + ' morceaux testes (' + tous.length * 4 +
  ' saisies), ' + echecs.length + ' echec(s)');
echecs.forEach(e => console.log('  - ' + e));

process.exit(ko || echecs.length ? 1 : 0);
