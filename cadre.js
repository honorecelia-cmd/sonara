// ═══════════════════════════════════════════════════════════════
// SONARA, couleur de la barre du navigateur (meta theme-color) assortie
// au haut de l'ecran affiche. Affichage seulement. Voir cadre.css.
// Pseudo (etape 2) et jeu : couleur de l'univers, lue sur le fond affiche.
// ═══════════════════════════════════════════════════════════════
(function(){
  'use strict';
  var meta=document.querySelector('meta[name="theme-color"]');
  if(!meta)return;
  var SOMBRE='#120706', DEGRADE='#860100', LANDING='#200000';
  function couleur(){
    var on=document.querySelector('.page.on')||document.getElementById('landing');
    if(!on||on.id==='landing')return LANDING;
    // Parcours (etapes 1 et 2) : couleur courante du carrousel, reportee sur
    // html (cadre.css) pour le fond sous les zones sures et au rebond
    if(on.id==='s-parcours'){
      var c=fond(document.querySelector('#s-parcours .uv-bg'));
      if(c)document.documentElement.style.setProperty('--pc-ubg',c);
      return c||DEGRADE;
    }
    // Chargement, jeu, salles, fin de partie : aplat de l'univers
    return fond(on)||SOMBRE;
  }
  // Couleur de fond calculee (rgb) d'un element, en #rrggbb
  function fond(el){
    if(!el)return null;
    var m=getComputedStyle(el).backgroundColor.match(/\d+(\.\d+)?/g);
    if(!m||m.length<3||m[3]==='0')return null;
    return '#'+m.slice(0,3).map(function(x){return ('0'+Math.round(+x).toString(16)).slice(-2);}).join('');
  }
  function maj(){var c=couleur();if(meta.content!==c)meta.content=c;}
  window.SonaraCadre={maj:maj};
  var obs=new MutationObserver(maj);
  [].forEach.call(document.querySelectorAll('.page'),function(el){
    obs.observe(el,{attributes:true,attributeFilter:['class','data-step']});
  });
  var uv=document.querySelector('#s-parcours .uv');
  if(uv)obs.observe(uv,{attributes:true,attributeFilter:['style']});
  maj();
})();
