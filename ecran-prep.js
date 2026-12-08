// ═══════════════════════════════════════════════════════════════
// SONARA, affichage des ecrans de preparation (prep.css)
// Creer une salle, rejoindre une salle. Ce fichier ne fait que de
// l'affichage : il ne cree ni ne rejoint aucune salle et ne valide aucun
// code (createRoom, joinRoom et leurs verifications restent dans
// sonara.js). Il prerempli seulement les champs pseudo que ces fonctions
// lisent, et choisit l'univers de la salle (selectMultiTheme).
// Charge apres sonara.js et univers.js.
// ═══════════════════════════════════════════════════════════════
(function(){
  'use strict';
  var $=function(id){return document.getElementById(id);};
  var STORE='sonara-son-nom';
  var root=document.documentElement;

  function storedName(){try{return (window.localStorage.getItem(STORE)||'').trim();}catch(e){return '';}}
  function onShow(el,fn){
    if(!el)return;
    var was=el.classList.contains('on');
    new MutationObserver(function(){
      var is=el.classList.contains('on');
      if(is&&!was)fn();
      was=is;
    }).observe(el,{attributes:true,attributeFilter:['class']});
  }
  // Vinyle de l'univers, etiquette = pochette (ecran pseudo, manche, salles),
  // rotation calee sur les autres vinyles (uvPhase)
  function vinyl(box,u){
    if(!box||!window.uvVinyl||!u)return;
    box.innerHTML=uvVinyl(u,true,false);
    box.firstChild.classList.add('vy--grand');
    if(window.uvPhase)uvPhase(box);
  }
  function prefill(input){
    if(input&&!input.value.trim())input.value=(window.G&&G.ps)||storedName();
  }
  function maj(){if(window.SonaraCadre)SonaraCadre.maj();}

  // ── Creer une salle (#s-create) ──
  // Univers : celui du parcours (ou de la derniere salle), sinon le premier
  // du carrousel. Selecteur : chevrons et glissement sur le vinyle, dans
  // l'ordre du carrousel de l'accueil (UNIVERS), en boucle. Fond, vinyle et
  // nom suivent en direct.
  var create=$('s-create'), idx=0;
  var LIST=window.UNIVERS||[];
  function flowState(){return (window.SonaraFlow&&SonaraFlow.state)||{};}
  function indexOf(slug){for(var i=0;i<LIST.length;i++)if(LIST[i].slug===slug)return i;return -1;}
  function createKey(){   // univers choisi dans le parcours, sinon celui de la derniere salle
    var k=flowState().theme||(window.G_MULTI&&G_MULTI.theme);
    return k&&typeof THEMES!=='undefined'&&THEMES[k]?k:null;
  }
  function paintUniv(){
    var u=LIST[idx];if(!u)return;
    selectMultiTheme(u.slug);
    $('pp-uni-name').textContent=u.nom;
    create.style.setProperty('--pp-ubg',u.couleur);
    root.style.setProperty('--pp-ubg',u.couleur);   // fond sous les zones sures (cadre.css)
    vinyl($('pp-create-deco'),u);
    // Pochettes voisines prechargees : le changement d'univers est immediat
    if(window.uvPrecharger){uvPrecharger(LIST[(idx+1)%LIST.length].slug);uvPrecharger(LIST[(idx+LIST.length-1)%LIST.length].slug);}
    maj();
  }
  function step(d){idx=(idx+d+LIST.length)%LIST.length;paintUniv();}
  function paintCreate(){
    var k=createKey(), i=k?indexOf(k):-1;
    idx=i>=0?i:0;
    paintUniv();
    // Pseudo : rappel s'il est connu, sinon le champ
    var inp=$('multi-pseudo');prefill(inp);
    var v=inp.value.trim();
    $('pp-create-me').hidden=!v;$('pp-create-name').hidden=!!v;
    if(v)$('pp-create-me-name').textContent=v;
  }
  onShow(create,function(){$('pp-create-msg').textContent='';paintCreate();});
  if(create){
    $('pp-uni-prev').addEventListener('click',function(){step(-1);});
    $('pp-uni-next').addEventListener('click',function(){step(1);});
    // Glissement horizontal sur le vinyle : univers suivant ou precedent
    var deco=$('pp-create-deco'), x0=null, y0=0;
    deco.addEventListener('pointerdown',function(e){x0=e.clientX;y0=e.clientY;});
    deco.addEventListener('pointerup',function(e){
      if(x0==null)return;
      var dx=e.clientX-x0, dy=e.clientY-y0;x0=null;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy))step(dx<0?1:-1);
    });
    deco.addEventListener('pointercancel',function(){x0=null;});
    // Pseudo vide : createRoom ne fait rien ; on dit pourquoi
    $('btn-create-room').addEventListener('click',function(){
      if(!$('multi-pseudo').value.trim())$('pp-create-msg').textContent='Choisis un pseudo pour créer la salle.';
    });
    $('multi-pseudo').addEventListener('input',function(){$('pp-create-msg').textContent='';});
    // "Changer" : retour a l'ecran pseudo du parcours, en mode Entre proches
    $('pp-create-change-name').addEventListener('click',function(){
      var f=flowState(), u=LIST[idx];
      if(u)f.theme=u.slug;
      f.mode='multi';f.preset=null;f.shared=false;
      if(window.SonaraFlow&&SonaraFlow.showSonnom)SonaraFlow.showSonnom();
    });
  }

  // ── Rejoindre une salle (#s-join) ──
  // Fond orange Sonara (prep.css), vinyle avec la pochette Mix
  var join=$('s-join'), code=$('join-code'), jbtn=join&&join.querySelector('.bgo'), err=$('join-error');
  var codeBox=join&&join.querySelector('.pp-code');
  // Caracteres des codes de salle (server.js, genCode) ; on ne garde qu'eux
  function clean(v){return String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4);}
  // Code dans un texte colle : "... le code K7MZ ..." ou un mot de 4 caracteres
  function extract(txt){
    var up=String(txt||'').toUpperCase();
    var m=up.match(/CODE\s*:?\s*([A-Z0-9]{4})(?![A-Z0-9])/)||up.match(/(?:^|[^A-Z0-9])([A-Z0-9]{4})(?![A-Z0-9])/);
    return m?m[1]:clean(up);
  }
  function syncJoin(){if(jbtn&&!jbtn.textContent.match(/rification/))jbtn.disabled=code.value.length!==4;}
  function showMe(){
    var v=$('join-pseudo').value.trim();
    $('pp-join-me').hidden=!v;$('pp-join-name').hidden=!!v;
    if(v)$('pp-join-me-name').textContent=v;
  }
  function mix(){for(var i=0;i<LIST.length;i++)if(LIST[i].slug==='mix')return LIST[i];return null;}
  onShow(join,function(){
    if(!codeBox)return;
    prefill($('join-pseudo'));showMe();
    code.value=clean(code.value);syncJoin();
    if(window.uvPrecharger)uvPrecharger('mix');
    vinyl($('pp-join-deco'),mix());
    maj();
  });
  if(join&&codeBox){
    code.addEventListener('input',function(){
      var c=clean(code.value);if(c!==code.value)code.value=c;
      if(err.style.display!=='none')err.style.display='none';
      syncJoin();
    });
    code.addEventListener('paste',function(e){
      var t=(e.clipboardData||window.clipboardData).getData('text');
      e.preventDefault();code.value=extract(t);
      code.dispatchEvent(new Event('input'));
    });
    code.addEventListener('keydown',function(e){if(e.key==='Enter'&&!jbtn.disabled)jbtn.click();});
    // Salle introuvable ou partie commencee : creer sa propre salle (parcours Entre proches)
    var mk=$('join-create');
    if(mk){mk.addEventListener('click',function(){if(window.SonaraFlow)SonaraFlow.toUnivers({mode:'multi',proches:true});});
      code.addEventListener('input',function(){mk.hidden=true;});}
    $('pp-join-change').addEventListener('click',function(){$('pp-join-me').hidden=true;$('pp-join-name').hidden=false;$('join-pseudo').focus();});
    // Erreur affichee par joinRoom : petite secousse du champ, sans rouge
    new MutationObserver(function(){
      if(err.style.display==='block'&&codeBox){codeBox.classList.remove('is-error');void codeBox.offsetWidth;codeBox.classList.add('is-error');}
      syncJoin();
    }).observe(err,{attributes:true,attributeFilter:['style']});
    new MutationObserver(syncJoin).observe(jbtn,{childList:true,characterData:true,subtree:true});
    // Mobile : clavier ouvert, le champ du code et le bouton restent visibles
    if(window.visualViewport)visualViewport.addEventListener('resize',function(){
      if(document.activeElement===code&&visualViewport.height<window.innerHeight*0.8)window.scrollTo(0,0);
    });
  }
})();
