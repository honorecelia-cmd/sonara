// ═══════════════════════════════════════════════════════════════
// SONARA, affichage des ecrans du coeur du jeu (jeu.css)
// Salle d'attente, manche, revelation. Ce fichier ne fait que LIRE l'etat
// du jeu (G, G_MULTI) pour l'afficher : aucune logique de jeu ici (pas de
// WebSocket, de points, de minuteur ni de classement).
// Charge apres sonara.js et univers.js.
// ═══════════════════════════════════════════════════════════════
(function(){
  'use strict';
  var $=function(id){return document.getElementById(id);};
  var game=$('s-game'), lobby=$('s-lobby');
  if(!game||!lobby)return;
  var reduce=window.matchMedia('(prefers-reduced-motion: reduce)');

  function univ(slug){
    var list=window.UNIVERS||[];
    for(var i=0;i<list.length;i++)if(list[i].slug===slug)return list[i];
    return null;
  }
  function onClass(el,cls,fn){
    var was=el.classList.contains(cls);
    new MutationObserver(function(){
      var is=el.classList.contains(cls);
      if(is&&!was)fn();
      was=is;
    }).observe(el,{attributes:true,attributeFilter:['class']});
  }
  function mmss(s){s=Math.max(0,Math.floor(s));return Math.floor(s/60)+':'+(s%60<10?'0':'')+(s%60);}

  // ── Minuteur : temps ecoule (0:12 / 0:30) et multiplicateur en direct ──
  // Memes paliers que calcPts (sonara.js) : x3 avant 5 s, x2 avant 10 s.
  var mult=$('jg-mult'), tEl=$('jg-t');
  window.SonaraJeu={
    tick:function(t,tot){
      var elapsed=tot-t;
      if(tEl)tEl.textContent=mmss(elapsed);
      var m=elapsed<5?3:elapsed<10?2:1;
      mult.classList.toggle('is-on',m>1);
      mult.textContent=m>1?'×'+m:'';
      mult.setAttribute('aria-label',m>1?'Points multipliés par '+m:'');
      clockW();
    }
  };
  // Largeur reelle du minuteur (avec ou sans la pastille x2 / x3) : le gain de
  // points se place juste a sa gauche quand le clavier est ouvert (jeu.css)
  var clock=document.querySelector('#s-game .jg-clock');
  function clockW(){if(clock&&clock.offsetWidth)game.style.setProperty('--jg-clock-w',clock.offsetWidth+'px');}
  // Gain ajoute par popScore (sonara.js) : clavier ouvert et place libre
  // insuffisante a gauche du minuteur (pastilles larges, petit ecran) : il
  // passe juste au-dessus de la rangee
  new MutationObserver(function(recs){
    if(!game.classList.contains('jg-typing'))return;
    clockW();
    recs.forEach(function(r){[].forEach.call(r.addedNodes,function(n){
      if(!n.classList||!n.classList.contains('spop'))return;
      var chips=$('found-tags').lastElementChild, cl=clock.getBoundingClientRect();
      var libre=cl.left-12-(chips?chips.getBoundingClientRect().right+8:$('found-tags').getBoundingClientRect().left);
      n.classList.toggle('is-above',n.offsetWidth>libre);
    });});
  }).observe($('panch'),{childList:true});

  // ── Un seul vinyle du chargement a la manche ──
  // Chargement (#s-load), compte a rebours, pause et manche montrent le meme
  // vinyle : meme place et meme taille (jeu.css, --jg-vy), meme etiquette (la
  // pochette de l'univers de l'extrait a venir, prechargee) et meme rotation
  // (uvPhase : horloge commune, aucun redemarrage). Seul l'anneau du compte a
  // rebours s'ajoute. Revelation solo : son vinyle neutre garde sa place et sa
  // taille ; on y passe par un glissement avec fondu des etiquettes (morph).
  // Memes durees que doCD (3 x 900 ms + 600 ms) et doBreak (5 s) dans sonara.js :
  // ici on ne fait qu'afficher, le passage a la manche reste a sonara.js.
  var CD_MS=3300, BRK_MS=5000;
  var load=$('s-load'), root=document.documentElement;
  function themeKey(){   // univers de la partie (Mix reste Mix), pas celui de l'extrait
    if(typeof THEMES==='undefined')return null;
    return Object.keys(THEMES).find(function(k){return THEMES[k].n===G.theme;})||null;
  }
  // Fond : aplat de la couleur de l'univers de la partie (orange Sonara s'il
  // n'est pas connu), le meme sur #s-load et #s-game. Variable posee sur html :
  // elle colore aussi les zones sures (cadre.css) et la barre du navigateur.
  function paintBg(){
    var u=univ(themeKey());
    root.style.setProperty('--jg-ubg',u?u.couleur:'var(--accent)');
    var multi=(G.pl||[]).length>1;
    game.classList.toggle('jg-multi',multi);load.classList.toggle('jg-multi',multi);
    if(window.SonaraCadre)SonaraCadre.maj();
  }
  // Univers de l'extrait de la manche i (Mix : celui du morceau)
  function trackUniv(i){
    var q=G.qs&&G.qs[i];
    return univ((q&&q.u)||themeKey())||univ(themeKey())||{nom:'Sonara',couleur:'var(--accent)',image:null};
  }
  // Pochettes de toutes les manches et polices de la revelation, chargees
  // pendant le chargement : rien ne s'affiche en retard ni ne change de police
  function prepare(){
    if(window.uvPrecharger){if(themeKey())uvPrecharger(themeKey());(G.qs||[]).forEach(function(q){if(q&&q.u)uvPrecharger(q.u);});}
    if(document.fonts&&document.fonts.load){
      ['600 23px MuseoModerno','italic 300 23px MuseoModerno','600 100px MuseoModerno'].forEach(function(f){document.fonts.load(f).catch(function(){});});
    }
  }
  // Vinyle a etiquette pochette, grand format (classe vy--grand, jeu.css)
  function bigVinyl(box,u){
    box.innerHTML=uvVinyl(u,true,false);
    var vy=box.querySelector('.vy');vy.classList.add('vy--grand');
    if(window.uvPhase)uvPhase(box);
    return vy;
  }
  // Dernier vinyle affiche et sa place a l'ecran (pour le glissement suivant)
  var last=null;
  function record(vy){
    var r=vy&&vy.getBoundingClientRect();
    last=r&&r.width>0?{el:vy,rect:r}:null;
  }
  function refresh(){if(last&&last.el.isConnected){var r=last.el.getBoundingClientRect();if(r.width>0)last.rect=r;}}
  window.addEventListener('resize',refresh);
  new MutationObserver(refresh).observe(game,{attributes:true,attributeFilter:['class']});
  // Glissement d'un vinyle a l'autre (taille et place) ; l'ancien vinyle,
  // copie posee sur le nouveau et tournant avec lui, s'efface pendant ce temps
  function morph(to){
    var from=last;record(to);
    if(!from||!to||reduce.matches||!from.el.isConnected)return;
    var b=to.getBoundingClientRect(), a=from.rect;
    if(!b.width)return;
    var dx=a.left-b.left, dy=a.top-b.top, sc=a.width/b.width;
    var same=Math.abs(dx)<1&&Math.abs(dy)<1&&Math.abs(sc-1)<.01;
    if(same&&from.el.querySelector('.vy-label').innerHTML===to.querySelector('.vy-label').innerHTML)return;
    var opt={duration:450,easing:'cubic-bezier(.65,0,.35,1)'};
    if(!same)to.animate([{transformOrigin:'0 0',transform:'translate('+dx+'px,'+dy+'px) scale('+sc+')'},{transformOrigin:'0 0',transform:'none'}],opt);
    var ghost=from.el.cloneNode(true);
    ghost.classList.add('jg-vy-ghost');ghost.setAttribute('aria-hidden','true');
    var old=ghost.querySelector('.jg-vy-ghost');if(old)old.remove();
    to.appendChild(ghost);
    if(window.uvPhase)uvPhase(ghost);
    var f=ghost.animate([{opacity:1},{opacity:0}],{duration:450,easing:'ease-in',fill:'forwards'});
    f.onfinish=function(){ghost.remove();};
  }
  function ringFill(box,ms){
    var ring=box.querySelector('.jg-cd-ring-fill');
    ring.getAnimations().forEach(function(a){a.cancel();});
    if(ms)ring.animate([{strokeDashoffset:100},{strokeDashoffset:0}],{duration:ms,easing:'linear',fill:'forwards'});
  }
  // Chargement : decor pose immediatement, avec le fond et le vinyle de la partie
  var fromLoad=false;
  new MutationObserver(function(){
    if(load.classList.contains('on')){
      $('ld-step').textContent='Univers '+(G.theme||'')+' · Manche 1/'+(G.nq||10);
      paintBg();prepare();
      var box=load.querySelector('.jg-cd');
      ringFill(box,0);
      record(bigVinyl(box.querySelector('.jg-cd-disc'),trackUniv(0)));
      fromLoad=true;
    }
  }).observe(load,{attributes:true,attributeFilter:['class']});
  // #lds (sonara.js) : "Univers X" double l'en-tete et reste masque ; les
  // messages (connexion lente, extraits de secours) s'affichent sous le titre
  var lds=$('lds');
  function ldsMsg(){var t=lds.textContent;lds.classList.toggle('jg-cd-msg',!!t&&t.indexOf('Univers ')!==0);}
  new MutationObserver(ldsMsg).observe(lds,{childList:true,characterData:true,subtree:true});
  ldsMsg();
  // Sortie du compte a rebours : pendant les 600 ms de "Top !" (sonara.js,
  // doCD), l'anneau et les textes s'effacent sur les 300 dernieres ms ; la
  // manche part au meme instant qu'avant. Le vinyle ne s'efface jamais.
  var cdFades=[];
  function cdCancel(){cdFades.forEach(function(a){a.cancel();});cdFades=[];}
  new MutationObserver(function(){
    if($('cdn').textContent!=='Top !'||reduce.matches||!$('cds').classList.contains('on'))return;
    cdCancel();
    [].forEach.call($('cds').querySelectorAll('.jg-cd-ring,.jg-cd-th,.jg-cd-t,#cdn'),function(n){
      cdFades.push(n.animate([{opacity:1},{opacity:0}],{duration:300,delay:300,easing:'ease-in',fill:'forwards'}));
    });
  }).observe($('cdn'),{childList:true,characterData:true,subtree:true});
  function runCd(box,ms){
    if(box.id==='cds')cdCancel();   // nouveau compte a rebours : aucun fondu fige
    var continued=fromLoad&&box.id==='cds';fromLoad=false;
    paintBg();prepare();
    var vy=bigVinyl(box.querySelector('.jg-cd-disc'),trackUniv(G.cq));
    morph(vy);
    ringFill(box,ms);
    // Le vinyle reste visible du debut a la fin (aucun fondu sur lui) : seuls
    // les textes et l'anneau apparaissent en fondu. Depuis le chargement : rien,
    // tout est deja a sa place.
    if(!continued&&!reduce.matches){
      [].forEach.call(box.querySelectorAll('.jg-cd-th,.jg-cd-t,.jg-cd-ring'),function(n){
        n.animate([{opacity:0},{opacity:1}],{duration:300,easing:'ease-out'});
      });
    }
  }
  // hideG() retire "on" puis doCD() le remet aussitot : on regarde l'ancienne valeur
  [[$('cds'),CD_MS],[$('brksc'),BRK_MS]].forEach(function(x){
    var el=x[0];
    new MutationObserver(function(recs){
      if(!el.classList.contains('on'))return;
      var off=recs.some(function(r){return !/(^|\s)on(\s|$)/.test(r.oldValue||'');});
      if(off)runCd(el,x[1]);
    }).observe(el,{attributes:true,attributeFilter:['class'],attributeOldValue:true});
  });

  // ── Debut de manche : meme vinyle que la pause, puces, points ──
  var qsc=$('qsc'), rvsc=$('rvsc'), roundStart=0;
  var coverBox=$('jg-cover'), coverImg=$('jg-cover-img');
  // Temps de chaque reponse trouvee (affichage de la revelation) : mesures au
  // moment ou sonara.js passe la puce a "trouve", depuis le debut de la manche (G._t0)
  var foundAt={};
  onClass(qsc,'on',function(){
    // Contenu de la manche (titre, temps, pastilles, champ) en fondu ; le
    // vinyle et l'en-tete restent tels quels
    if(!reduce.matches)qsc.querySelector('.jg-panel').animate([{opacity:0},{opacity:1}],{duration:300,easing:'ease-out'});
    roundStart=G.sc;foundAt={};
    paintBg();   // aussi jg-multi : classement et scores en direct
    var u=trackUniv(G.cq);
    // Vinyle de l'univers de l'extrait, etiquette = pochette de l'univers
    game.style.setProperty('--jg-u',u.couleur);
    coverImg.hidden=true;
    var vy=coverBox.querySelector(':scope > .vy');if(vy)vy.remove();
    coverBox.classList.add('jg-cover--vy');
    var nv=bigVinyl(document.createElement('div'),u);coverBox.appendChild(nv);
    if(window.uvPhase)uvPhase(coverBox);
    morph(nv);
    // Pilules "Artiste" / "Titre" (sonara.js les passe a "trouve" : la pilule se
    // remplit, le libelle affiche reste court, voir jeu.css)
    var ft=$('found-tags');
    if(ft&&!ft.querySelector('[data-k]')){
      ft.innerHTML='<span class="jg-chip" data-k="artist">Artiste</span><span class="jg-chip" data-k="title">Titre</span>';
    }
    if(tEl)tEl.textContent='0:00';
    hint.textContent='';
  });
  new MutationObserver(function(){
    [].forEach.call($('found-tags').querySelectorAll('.jg-chip.is-ok[data-k]'),function(c){
      var k=c.getAttribute('data-k');
      if(foundAt[k]==null&&G._t0)foundAt[k]=Date.now()-G._t0;
    });
  }).observe($('found-tags'),{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
  // Indice au-dessus du champ : "Proche de la bonne reponse" quand sonara.js
  // signale une saisie proche (message "close" de #chat-log, non affiche)
  var hint=document.createElement('span');
  hint.className='jg-hint';
  $('panch').appendChild(hint);
  new MutationObserver(function(){
    var last=$('chat-log').lastElementChild;
    hint.textContent=last&&last.classList.contains('is-close')?'Proche de la bonne réponse':'';
  }).observe($('chat-log'),{childList:true});

  // ── Revelation : points de la manche, classement qui se reordonne ──
  var lastOrder={};
  // Entre proches : au dixieme, comme les temps mesures par le serveur
  function secs(ms){var multi=!!(window.G_MULTI&&G_MULTI.code);return typeof foundTime==='function'?foundTime(ms,multi):String(Math.round((ms||0)/1000));}
  // Une seule ligne : la taille descend par pas de 0,5 px jusqu'a min avant
  // tout retour a la ligne
  function fit(el,max,min){
    el.style.whiteSpace='nowrap';
    var fs=max;el.style.fontSize=fs+'px';
    while(fs>min&&el.scrollWidth>el.clientWidth+.5){fs-=.5;el.style.fontSize=fs+'px';}
    if(el.scrollWidth>el.clientWidth+.5)el.style.whiteSpace='normal';
  }
  var rvLine=document.querySelector('#rvsc .jg-rv-t'), rvTimes=$('jg-rv-times');
  function fitReveal(){
    if(!rvsc.classList.contains('on'))return;
    var big=window.matchMedia('(min-width:1100px)').matches;
    fit(rvLine,big?40:23,16);
    fit(rvTimes,big?16:14,12);
  }
  onClass(rvsc,'on',function(){
    paintBg();
    // Solo : glissement du vinyle de la manche vers celui de la revelation
    // (sonara.js l'a deja pose dans #reva) ; entre proches, pas de vinyle
    var rv=$('reva').querySelector(':scope > .vy');
    if(rv&&!game.classList.contains('jg-multi')){if(window.uvPhase)uvPhase(rv);morph(rv);}
    else last=null;
    var pts=G.sc-roundStart;
    $('jg-rv-pts').innerHTML='<span class="jg-rv-n">'+(pts>0?'+'+pts:'0')+'</span> <span class="jg-rv-u">'+(pts>1?'pts':'pt')+'</span>';
    // Temps de chaque reponse, separes par "|" ; formulations de sonara.js
    // pour ce qui n'est pas trouve. Les deux trouves : le second temps est
    // celui de sonara.js (#rvv, mesure par le serveur entre proches)
    var fA=!!G.foundA, fT=!!G.foundT, v=$('rvv').textContent, m=v.match(/en ([\d,]+) s/);
    var sA=secs(foundAt.artist), sT=secs(foundAt.title);
    if(fA&&fT&&m){if((foundAt.artist||0)>=(foundAt.title||0))sA=m[1];else sT=m[1];}
    rvTimes.textContent='';
    if(!fA&&!fT){rvTimes.textContent=v||'Pas trouvé cette fois';}
    else{
      var a=document.createElement('span'),sep=document.createElement('span'),b=document.createElement('span');
      a.textContent=fT?'Titre trouvé en '+sT+' s':'Titre manqué';
      sep.className='jg-rv-sep';sep.setAttribute('aria-hidden','true');sep.textContent='|';
      b.textContent=fA?'Artiste trouvé en '+sA+' s':'Artiste manqué';
      rvTimes.appendChild(a);rvTimes.appendChild(sep);rvTimes.appendChild(b);
    }
    fitReveal();
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fitReveal);
  });
  window.addEventListener('resize',fitReveal);
  var rnkm=$('rnkm');
  new MutationObserver(function(){
    var rows=[].slice.call(rnkm.querySelectorAll('.rnkr'));
    if(!rows.length)return;
    var order={};
    rows.forEach(function(r,i){order[r.getAttribute('data-n')]=i;});
    if(!reduce.matches&&rows.length>1){
      var step=rows[1].getBoundingClientRect().top-rows[0].getBoundingClientRect().top;
      rows.forEach(function(r,i){
        var before=lastOrder[r.getAttribute('data-n')];
        if(before==null||before===i)return;
        r.animate([{transform:'translateY('+((before-i)*step)+'px)'},{transform:'none'}],
          {duration:600,easing:'cubic-bezier(.65,0,.35,1)'});
      });
    }
    lastOrder=order;
  }).observe(rnkm,{childList:true});

  // ── Salle d'attente : fond de l'univers, lien d'invitation, joueurs en fondu ──
  var seen={}, lastCode='';
  // Lien qui fait entrer directement dans la salle (/?salle=CODE)
  function lobbyLink(){return location.origin+'/?salle='+$('lobby-code').textContent.trim();}
  function paintLobby(){
    if(!lobby.classList.contains('on'))return;
    var u=univ(window.G_MULTI&&G_MULTI.theme);
    $('jg-lobby-univ').textContent=u?u.nom:'';
    document.documentElement.style.setProperty('--lb-ubg',u?u.couleur:'var(--accent)');
    var code=$('lobby-code').textContent.trim();
    if(code!==lastCode){seen={};lastCode=code;}
    $('jg-link-url').textContent=lobbyLink().replace(/^https?:\/\//,'');   // affiche sans https://
    if(window.SonaraCadre)SonaraCadre.maj();
  }
  onClass(lobby,'on',paintLobby);
  new MutationObserver(paintLobby).observe($('lobby-code'),{childList:true,characterData:true,subtree:true});
  new MutationObserver(function(){
    [].forEach.call($('lobby-players').children,function(li){
      var id=li.getAttribute('data-name')||li.getAttribute('data-id');   // pseudo : stable avant et apres l'entree
      if(!seen[id]){seen[id]=1;li.classList.add('is-new');}
    });
  }).observe($('lobby-players'),{childList:true});
  var copyBtn=$('jg-link-copy'), shareBtn=$('jg-share');
  function copyLink(btn,label){
    var link=lobbyLink();
    function ok(){btn.textContent='Lien copié';setTimeout(function(){btn.textContent=label;},1800);}
    function fallback(){var t=document.createElement('textarea');t.value=link;document.body.appendChild(t);t.select();try{document.execCommand('copy');ok();}catch(e){}t.remove();}
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(link).then(ok).catch(fallback);
    else fallback();
  }
  copyBtn.addEventListener('click',function(){copyLink(copyBtn,'Copier');});
  // Partager : feuille de partage du telephone, sinon copie du lien.
  // Lien complet dans text ET dans url : WhatsApp sur iPhone ne garde que l'un des deux
  shareBtn.addEventListener('click',function(){
    var link=lobbyLink();
    if(navigator.share)navigator.share({title:'Sonara',text:'Rejoins ma partie Sonara : '+link,url:link}).catch(function(e){if(e&&e.name!=='AbortError')copyLink(shareBtn,'Partager');});
    else copyLink(shareBtn,'Partager');
  });

  // ── Mobile : clavier ouvert, l'ecran de jeu entier tient dans la zone visible ──
  // iOS (et Chrome Android recent) : le clavier ne reduit pas la page, seulement
  // window.visualViewport, et Safari decale la zone visible pour montrer le
  // champ s'il serait cache. Pendant la saisie, #s-game devient un conteneur
  // fixe a la hauteur de la zone visible (disposition compacte, jeu.css,
  // .jg-typing) ; html et body ne defilent plus.
  // Le toucher du champ reste natif (le navigateur donne le focus et ouvre le
  // clavier) ; la disposition compacte arrive au focus, toucher fini, avec une
  // hauteur estimee (derniere hauteur mesuree, sinon 53 % de la fenetre). Une
  // seule transition (200 ms) de l'ancienne place a la nouvelle, a l'entree
  // comme a la sortie. Ensuite, la hauteur reelle n'est appliquee que si elle
  // differe de 8px au moins et reste stable 120 ms (jeu.css, .jg-kb-adj).
  // Clavier toujours ferme 1200 ms apres l'entree : retour a la disposition
  // normale, le toucher suivant refait un essai.
  var vv=window.visualViewport, ani=$('ani'), root=document.documentElement;
  var phone=window.matchMedia('(pointer:coarse) and (max-width:767px)');
  var KEY='sonara-vvh', typing=false, curH=0, seenKb=false, settle=0, adjT=0, closing=false, closeT=0, grow=false;
  var tapAt=-1e9, noKbT=0, leaveT=0;
  // ── Journal de diagnostic du clavier : seulement avec ?kbdebug=1 (garde pour
  // la session). Sans ce parametre : rien n'est cree ni ecrit ──
  var DBG=(function(){try{
    if(/[?&]kbdebug=1(&|$)/.test(location.search))window.sessionStorage.setItem('sonara-kbdebug','1');
    return window.sessionStorage.getItem('sonara-kbdebug')==='1';
  }catch(e){return false;}})();
  var journal=[], jText=null;
  function log(ev,info){
    if(!DBG)return;
    var a=document.activeElement, ald=$('ald');
    journal.push(Math.round(performance.now())+' ms | '+ev+(info?' ('+info+')':'')+' | kbOpen '+kbOpen()+' | vv '+(vv?Math.round(vv.height):'-')+
      ' | innerH '+window.innerHeight+' | disabled '+ani.disabled+' | actif '+(a&&(a.id||a.tagName))+' | hasFocus '+document.hasFocus()+
      ' | manche '+(window.G&&G.cq!=null?G.cq+1:'-')+' | chargement '+(!!ald&&ald.classList.contains('on'))+' | compact '+typing);
    if(journal.length>80)journal.shift();
    if(jText&&jText.parentNode.style.display!=='none')jText.value=journal.join('\n');
  }
  if(DBG){
    var css=function(el,o){for(var k in o)el.style[k]=o[k];return el;};
    var pill={border:'none',borderRadius:'999px',background:'var(--cream)',color:'var(--ink)',fontFamily:'var(--f-text)',fontSize:'12px',fontWeight:'600',padding:'6px 12px',cursor:'pointer'};
    var jBtn=css(document.createElement('button'),Object.assign({position:'fixed',top:'calc(env(safe-area-inset-top) + 8px)',left:'50%',transform:'translateX(-50%)',zIndex:'9999',opacity:'.85'},pill));
    jBtn.type='button';jBtn.textContent='Journal';
    var jBox=css(document.createElement('div'),{position:'fixed',left:'8px',right:'8px',top:'calc(env(safe-area-inset-top) + 44px)',zIndex:'9999',display:'none',
      background:'var(--cream)',color:'var(--ink)',borderRadius:'16px',padding:'10px',boxShadow:'inset 0 0 0 1.5px var(--ink)'});
    jText=css(document.createElement('textarea'),{width:'100%',height:'40vh',border:'none',background:'transparent',color:'var(--ink)',fontSize:'11px',lineHeight:'1.35',fontFamily:'ui-monospace, Menlo, monospace',resize:'none'});
    jText.readOnly=true;
    var row=css(document.createElement('div'),{display:'flex',gap:'8px',justifyContent:'flex-end',marginTop:'8px'});
    var copy=css(document.createElement('button'),Object.assign({},pill,{background:'var(--ink)',color:'var(--cream)'}));copy.type='button';copy.textContent='Copier';
    var close=css(document.createElement('button'),Object.assign({},pill,{boxShadow:'inset 0 0 0 1.5px var(--ink)'}));close.type='button';close.textContent='Fermer';
    row.appendChild(copy);row.appendChild(close);jBox.appendChild(jText);jBox.appendChild(row);
    document.body.appendChild(jBtn);document.body.appendChild(jBox);
    jBtn.addEventListener('click',function(){var on=jBox.style.display==='none';jBox.style.display=on?'block':'none';if(on)jText.value=journal.join('\n');});
    close.addEventListener('click',function(){jBox.style.display='none';});
    copy.addEventListener('click',function(){
      var t=journal.join('\n');
      var done=function(){copy.textContent='Copié';setTimeout(function(){copy.textContent='Copier';},1500);};
      if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(done,function(){jText.select();});
      else jText.select();
    });
  }
  function stored(){try{var v=+window.sessionStorage.getItem(KEY);return v>200?v:0;}catch(e){return 0;}}
  function remember(h){try{window.sessionStorage.setItem(KEY,String(h));}catch(e){}}
  function estimate(){return stored()||Math.round(window.innerHeight*.53);}
  // Hauteur de reference de la page, mesuree hors saisie : pendant la saisie,
  // html est bloque a la hauteur visible (jg-lock) et ne sert plus de repere
  var fullH=root.clientHeight;
  function refH(){if(!typing)fullH=root.clientHeight;return fullH;}
  function kbOpen(){return !!vv&&vv.height<refH()-120;}
  function playable(){return !ani.disabled&&$('qsc').classList.contains('on');}
  // Une seule transition : chaque bloc part de son ancienne place (FLIP)
  var PARTS=['.jg-top','.jg-step','#jg-cover','#found-tags','.jg-clock','#ani-form'];
  function flip(apply){
    if(reduce.matches){apply();return;}
    var els=PARTS.map(function(sel){return game.querySelector(sel);}).filter(Boolean);
    var before=els.map(function(e){return e.getBoundingClientRect();});
    apply();
    els.forEach(function(e,i){
      var a=before[i], b=e.getBoundingClientRect();
      if(!a.width||!b.width)return;
      var dx=a.left-b.left, dy=a.top-b.top, sc=a.width/b.width;
      if(Math.abs(dx)<1&&Math.abs(dy)<1&&Math.abs(sc-1)<.01)return;
      e.animate([{transformOrigin:'0 0',transform:'translate('+dx+'px,'+dy+'px) scale('+sc+')'},{transformOrigin:'0 0',transform:'none'}],
        {duration:200,easing:'cubic-bezier(.22,1,.36,1)'});   // depart rapide : le champ quitte vite le bas
    });
  }
  function size(h){
    curH=h;
    root.style.setProperty('--jg-vvh',h+'px');
    game.style.height=h+'px';
    game.style.top=(vv?Math.round(vv.offsetTop):0)+'px';   // decalage eventuel de Safari, compense
  }
  // Clavier pas ouvert 1200 ms apres l'entree : on rend le champ et la place normale
  function armNoKb(){
    clearTimeout(noKbT);
    if(seenKb)return;
    noKbT=setTimeout(function(){
      if(!typing||seenKb||kbOpen())return;
      log('minuteur 1200 ms : clavier pas ouvert');
      if(document.activeElement===ani)ani.blur();
      exit('clavier pas ouvert apres 1200 ms');
    },1200);
  }
  function enter(why){
    if(typing||!phone.matches||!playable())return;
    refH();
    typing=true;seenKb=kbOpen();
    log('enter',why);armNoKb();
    var h=seenKb?Math.round(vv.height):estimate();
    flip(function(){
      game.classList.add('jg-typing');root.classList.add('jg-lock');
      size(h);
      if(window.scrollY||window.scrollX)window.scrollTo(0,0);
    });
  }
  function exit(why){
    if(!typing)return;
    log('exit',why);
    typing=false;seenKb=false;closing=false;clearTimeout(settle);clearTimeout(adjT);clearTimeout(closeT);clearTimeout(noKbT);clearTimeout(leaveT);
    flip(function(){
      game.classList.remove('jg-typing','jg-kb-adj');root.classList.remove('jg-lock');
      game.style.top='';game.style.height='';root.style.removeProperty('--jg-vvh');
      if(window.scrollY||window.scrollX)window.scrollTo(0,0);
    });
  }
  // Hauteur reelle de la zone visible, appliquee une fois stable
  function settled(){
    if(!typing)return;
    // Champ quitte, ou clavier referme sans quitter le champ : retour a la
    // disposition normale une fois le clavier entierement ferme (900 ms au plus)
    if(closing||(seenKb&&!kbOpen())){
      if(vv.height>=refH()-8)exit('clavier ferme');
      else if(!closing){closing=true;clearTimeout(closeT);closeT=setTimeout(function(){exit('900 ms apres la fermeture');},900);}
      return;
    }
    if(!kbOpen())return;
    if(!seenKb)log('clavier ouvert');
    seenKb=true;clearTimeout(noKbT);
    var h=Math.round(vv.height);remember(h);
    if(Math.abs(h-curH)<8)return;
    // Zone qui s'agrandit : on attend qu'elle soit stable plus longtemps (la
    // barre d'accessoires de Safari peut encore la reduire) ; qui retrecit :
    // tout de suite, le champ risquerait d'etre cache
    if(h>curH&&!grow){grow=true;clearTimeout(settle);settle=setTimeout(settled,280);return;}
    grow=false;
    if(!reduce.matches){game.classList.add('jg-kb-adj');clearTimeout(adjT);adjT=setTimeout(function(){game.classList.remove('jg-kb-adj');},260);}
    size(h);
  }
  function onViewport(){
    if(!typing){
      // Clavier ouvert autrement que par un toucher du champ
      if(document.activeElement===ani&&kbOpen())enter('clavier ouvert sans toucher');
      return;
    }
    game.style.top=Math.round(vv.offsetTop)+'px';   // decalage de Safari : compense tout de suite
    grow=false;clearTimeout(settle);settle=setTimeout(settled,120);
  }
  if(vv){vv.addEventListener('resize',onViewport);vv.addEventListener('scroll',onViewport);}
  // Toucher du champ : natif (le navigateur donne le focus et ouvre le
  // clavier, le champ reste sous le doigt). On note seulement l'heure du
  // toucher (hors fleche) ; la disposition compacte arrive au focus.
  // Champ deja actif sans clavier : on le libere au debut du toucher, pour
  // que le toucher natif refasse le focus avec le clavier.
  var form=$('ani-form'), touch=null;
  form.addEventListener('touchstart',function(e){
    touch=null;
    if(e.target.closest&&e.target.closest('#vbtn'))return;
    var t=e.touches[0];
    touch={t:Date.now(),x:t.clientX,y:t.clientY,d:0,el:e.target.id||e.target.className};
    if(!phone.matches||!playable())return;
    tapAt=touch.t;
    log('touchstart',touch.el);
    if(document.activeElement===ani&&!kbOpen()){log('champ actif sans clavier : blur');ani.blur();}
  },{passive:true});
  form.addEventListener('touchmove',function(e){
    if(touch){var t=e.touches[0];touch.d=Math.max(touch.d,Math.round(Math.hypot(t.clientX-touch.x,t.clientY-touch.y)));}
  },{passive:true});
  form.addEventListener('touchend',function(e){
    if(!touch)return;
    var t=e.changedTouches[0];
    if(t)touch.d=Math.max(touch.d,Math.round(Math.hypot(t.clientX-touch.x,t.clientY-touch.y)));
    log('touchend',touch.el+', maintien '+(Date.now()-touch.t)+' ms, deplacement '+touch.d+' px');
    touch=null;
  },{passive:true});
  form.addEventListener('touchcancel',function(){touch=null;});
  // Clic sur le formulaire hors du champ et de la fleche : focus du champ
  form.addEventListener('click',function(e){
    if(e.target.closest&&(e.target.closest('#ani')||e.target.closest('#vbtn')))return;
    if(!ani.disabled)ani.focus({preventScroll:true});
  });
  ani.addEventListener('focus',function(){
    var recent=Date.now()-tapAt<700;
    log('focus',recent?'apres un toucher':'sans toucher');
    if(phone.matches&&playable()&&recent){if(typing)armNoKb();else enter('focus apres toucher');}
    else if(kbOpen())enter('focus, clavier ouvert');
  });
  // Champ quitte : la disposition ne change qu'une fois le clavier ferme (sinon le
  // champ redescendrait derriere le clavier qui descend) ; 900 ms au plus.
  // Pendant un toucher du champ (700 ms), on attend : le focus peut revenir.
  function leave(){
    if(!typing||document.activeElement===ani)return;
    var since=Date.now()-tapAt;
    if(since<700){clearTimeout(leaveT);leaveT=setTimeout(leave,700-since+20);return;}
    if(vv&&kbOpen()&&seenKb){closing=true;clearTimeout(closeT);closeT=setTimeout(function(){exit('900 ms apres la fermeture');},900);}
    else exit('champ quitte');
  }
  ani.addEventListener('blur',function(){log('blur');setTimeout(leave,0);});
  ani.addEventListener('focus',function(){if(closing){closing=false;clearTimeout(closeT);}});
  window.addEventListener('scroll',function(){if(typing&&(window.scrollY||window.scrollX))window.scrollTo(0,0);});
  // Navigateur sans overflow:clip : le conteneur ne garde aucun defilement
  game.addEventListener('scroll',function(){if(game.scrollTop)game.scrollTop=0;});
  new MutationObserver(function(){if(!$('qsc').classList.contains('on'))exit('fin de manche');}).observe($('qsc'),{attributes:true,attributeFilter:['class']});
  new MutationObserver(clockW).observe(game,{attributes:true,attributeFilter:['class']});
  // Manche finie pour ce joueur (champ desactive) : le clavier se ferme
  new MutationObserver(function(){if(ani.disabled){if(document.activeElement===ani)ani.blur();setTimeout(leave,0);}}).observe(ani,{attributes:true,attributeFilter:['disabled']});
  // Aucun defilement au doigt pendant la saisie (iOS ignore overflow:hidden)
  document.addEventListener('touchmove',function(e){if(typing)e.preventDefault();},{passive:false});
})();
