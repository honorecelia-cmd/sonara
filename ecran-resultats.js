// ═══════════════════════════════════════════════════════════════
// SONARA, ecran de fin de partie (#s-res) : affichage seulement.
// doResults() (sonara.js) calcule le classement (tri, ex aequo, scores)
// sans changement, puis appelle SonaraResultats.render(sorted).
// Fond : aplat de l'univers de la partie (--rs-ubg sur html, cadre.css).
// Solo : score en grand. Entre proches : classement de tous les joueurs.
// ═══════════════════════════════════════════════════════════════
(function(){
  'use strict';
  var $=function(id){return document.getElementById(id);};

  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
  function plural(n,one,many){return n+' '+(n>1?many:one);}
  function score(p){return p.me?G.sc:p.s;}
  // Couleur de l'univers de la partie (orange Sonara s'il n'est pas connu)
  function univColor(){
    var key=typeof themeSlug==='function'&&G.theme?themeSlug():null, list=window.UNIVERS||[];
    for(var i=0;i<list.length;i++)if(list[i].slug===key)return list[i].couleur;
    return 'var(--accent)';
  }

  window.SonaraResultats={
    render:function(sorted){
      document.documentElement.style.setProperty('--rs-ubg',univColor());
      if(window.SonaraCadre)SonaraCadre.maj();
      var group=sorted.length>=2;
      $('rs-theme').textContent='Univers '+(G.theme||'')+(group?' · Entre proches':'');
      var pod=$('pod'), solo=$('rs-solo'), rows=$('rtbl');
      pod.hidden=true;pod.innerHTML='';   // plus de podium
      $('rs-group').hidden=!group;
      solo.hidden=group;
      if(!group){
        // Solo : score en grand, titres et artistes trouves
        var h=G.history||[], titles=0, artists=0;
        h.forEach(function(x){
          if(x.found==='both'||x.found==='title')titles++;
          if(x.found==='both'||x.found==='artist')artists++;
        });
        rows.innerHTML='';
        $('rs-solo-score').textContent=G.sc;
        $('rs-solo-found').textContent=plural(titles,'titre','titres')+' et '+plural(artists,'artiste','artistes')+' trouvés';
      }else{
        // Classement de doResults tel quel : ex aequo au meme rang (p.rank)
        rows.innerHTML=sorted.map(function(p,i){
          var rank=p.rank||i+1;
          return '<li class="rs-row'+(i<3?' rs-row--top':'')+(p.me?' is-me':'')+'" data-pid="'+esc(p.id||'')+'">'+
            '<span class="rs-row-rk">'+rank+'</span>'+
            '<span class="rs-row-nm">'+esc(p.n)+(p.me?' (toi)':'')+'</span>'+
            '<em class="rs-host" hidden>Hôte</em>'+
            '<span class="rs-row-sc">'+score(p)+'</span>'+
          '</li>';
        }).join('');
      }
      group_();
    }
  };

  // ── En groupe : l'hote relance ou change d'univers, les invites attendent ──
  function group_(){
    var multi=typeof inRoom==='function'&&inRoom(), guest=multi&&!G_MULTI.isHost;
    $('btn-replay').hidden=guest;$('btn-home').hidden=guest;
    $('btn-leave').hidden=!multi;
    $('rs-wait').hidden=!guest;
    $('rs-wait-t').textContent='L\'hôte choisit la suite…';   // meme phrase pendant tout le choix de l'hote
    // Mention "Hote" sur la ligne de l'hote (suit les changements d'hote)
    [].forEach.call(document.querySelectorAll('#s-res [data-pid]'),function(li){
      var tag=li.querySelector('.rs-host');if(tag)tag.hidden=!(multi&&li.getAttribute('data-pid')===G_MULTI.host);
    });
  }
  window.SonaraGroupe={
    update:group_,
    choosing:function(){group_();}
  };
})();
