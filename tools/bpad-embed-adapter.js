/* Steel Canopy Designer — embed adapter for BasePlateAnchorDesigner.html.
   tools/sync-bpad.py appends this script to the designer (after all of its own
   scripts) before the designer is compressed into index.html. It runs inside the
   designer's iframe, after the designer's scripts have been parsed and before
   DOMContentLoaded, so it can replace the designer's global functions.

   - Never reads or writes the designer's saved work (bpad_* localStorage keys):
     the canopy page and the standalone designer can share one browser storage
     (same site), and an anchorage group must not overwrite a standalone project.
   - Every change the user makes in the designer is reported to the canopy page
     (window.parent.__bpadHost.changed), which stores it in the anchorage group.
   - window.BPAD_EMBED is the API the canopy page calls. */
(function(){
  var host=function(){ try{ return (window.parent!==window && window.parent.__bpadHost) || null; }catch(e){ return null; } };
  var quiet=0;
  var clone=function(o){ return JSON.parse(JSON.stringify(o)); };

  /* the designer's autosave hook: report the edit to the canopy page instead */
  window.autosave=function(){
    if(quiet) return;
    var h=host(); if(h && h.changed){ try{ h.changed(JSON.stringify(S)); }catch(e){} }
  };
  /* start from defaults; the canopy page loads the group's inputs */
  window.loadAutosave=function(){ return {ok:true, src:"canopy", name:""}; };

  var css=document.createElement("style");
  css.textContent=
    "#hdrBtns > :not(#btnPrint):not(#btnExportProfis){display:none !important}"+
    "#projMetaBtns,.allToolsLink,#restoreStatus{display:none !important}"+
    /* the designer's own anchor groups (BC-3): the canopy has its anchorage groups, one designer state each */
    "#bpGroupBar{display:none !important}"+
    /* output pop-out windows reopen the page by its address, which the embedded copy does not have */
    ".spPopBtn{display:none !important}"+
    "#bpadEmbedNote{margin:4px 0 2px;padding:5px 8px;border:1px solid #c9b46a;background:#fbf6e3;color:#3d3420;font-size:9pt;border-radius:3px}";
  document.head.appendChild(css);

  /* Plate finite element analysis (off by default, a choice of each group): the designer runs it in a worker after the checks.
     Groups that have it on are analysed one after another, and the canopy page is told when a result arrives. */
  var feaQ={}, hasFea=typeof bpFeaOthers==="function" && typeof bpFeaDone==="function" && typeof bpFeaTick==="function" && typeof bpFeaIn==="function";
  if(hasFea){
    var others0=window.bpFeaOthers, done0=window.bpFeaDone;
    window.bpFeaOthers=function(){ return others0().concat(Object.keys(feaQ).map(function(k){ return function(){ return mergeState(clone(feaQ[k])); }; })); };
    window.bpFeaDone=function(j,r){ var dead=j.dead; done0(j,r); var h=host(); if(!dead && h && h.feaDone){ try{ h.feaDone(); }catch(e){} } };
  }

  /* Speed only, no result changes: a group can have thousands of combinations (partial snow), and the checks ask for the
     same solves again and again. The rigid-plate anchor forces are kept by their inputs (bolt layout, loads, plate, rod,
     force model), so an edit elsewhere does not solve them again; the capacities and the plate check are kept by
     combination while one group is evaluated. */
  var naMemo=new Map(), evalMemo=null, na0=window.naAnchorForces, once={};
  if(typeof na0==="function") window.naAnchorForces=function(g,cb,S_,K_){
    var key; try{ key=JSON.stringify([(g.pts||[]).map(function(q){ return [q.x,q.y]; }), cb.P, cb.Mx, cb.My, S_.plate, S_.anchor, S_.forceModel, K_||0]); }catch(e){ return na0.apply(this,arguments); }
    var v=naMemo.get(key);
    if(v===undefined){ v=na0.apply(this,arguments); if(naMemo.size>20000) naMemo.clear(); naMemo.set(key,v); }
    return v?Object.assign({},v,{T:v.T.slice()},v.plane?{plane:Object.assign({},v.plane)}:{}):v;
  };
  ["comboCapacities","plateBending"].forEach(function(fn){
    var f0=window[fn], swap=fn==="plateBending"; if(typeof f0!=="function") return; once[fn]=f0;
    window[fn]=function(a,b){ var c=swap?a:b, C=swap?b:a, m=evalMemo&&C===CC&&arguments.length===2?evalMemo[fn]:null; if(!m) return f0.apply(this,arguments);
      var v=m.get(c); if(!v){ v=f0.apply(this,arguments); m.set(c,v); } return v; };
  });
  /* demand and capacity of a check at its governing combination, from the designer's own values; left out where they do not
     give the ratio the designer reports */
  function demCap(k, byName){
    var c=byName[k.combo]; if(!c || !isFinite(k.dcr)) return null;
    var q=comboCapacities(CC,c), T1=c.Tmax_anchor!==undefined?c.Tmax_anchor:c.Tu_per, r=null, la;
    switch(k.label){
      case "Base Plate Bending": { var pb=plateBending(c,CC); r=[pb.tReq,pb.tp,"in","required thickness","plate thickness"]; break; }
      case "Bolt Bearing / Tearout (plate)": { var to=plateTearout(c); r=[to.Vu,to.phiRn,"kip","shear on one rod","\u03c6R_n"]; break; }
      case "Steel Tension": r=[T1,q.st.phi*q.st.Nsa1,"kip","tension in one rod","\u03c6N_sa"]; break;
      case "Pullout": r=[T1,q.po.phiNpn,"kip","tension in one rod","\u03c6N_pn"]; break;
      case "Concrete Breakout (T)": r=[c.Tu_group,q.tb.phiNcbg,"kip","tension on the group","\u03c6N_cbg"]; break;
      case "Side-Face Blowout": if(!q.sfb.na) r=[q.sfb.demand!==undefined?q.sfb.demand:sfbEdgeDemand(c,CC.g),q.sfb.phiNsb,"kip","tension near the edge","\u03c6N_sb"]; break;
      case "Steel Shear": r=[c.Vu_per,q.sv.phi*q.sv.Vsa1*q.sv.groutFac,"kip","shear on one rod","\u03c6V_sa"]; break;
      case "Concrete Breakout (V)": r=[q.sbkDem!==undefined?q.sbkDem:c.Vres,q.sbk.phiVcbg,"kip","shear toward the edge","\u03c6V_cbg"]; break;
      case "Pryout": r=[q.pryDem!==undefined?q.pryDem:c.Vres,q.pry.phiVcpg,"kip","shear on the group","\u03c6V_cpg"]; break;
      case "Concrete Bearing": { var br=bearingCheck({bc:CC.bc, combos:[c]}); if(!br.na) r=[br.qmax,br.bc.phiFp,"ksi","peak bearing stress","\u03c6f_p"]; break; }
      case "Combined T\u2013V Interaction": { var it=interaction(q.tDCR(c,q.govTfor(c)),1,q.vDCR(c,q.govVfor(c)),1);
        return Math.abs(it.dcr-k.dcr)<=1e-6*Math.max(1,k.dcr)&&isFinite(it.rN)&&isFinite(it.rV)?{rN:it.rN, rV:it.rV}:null; }
      default: if(/^Stand-off Bending/.test(k.label)){ la=standoffLeverArm(c); if(la) r=[c.Vu_per||0,la.phiVMs,"kip","shear on one rod","\u03c6V_s^M"]; }
    }
    if(!r || !isFinite(r[0]) || !isFinite(r[1]) || !(r[1]>0) || Math.abs(r[0]/r[1]-k.dcr)>1e-6*Math.max(1,k.dcr)) return null;
    return {dem:r[0], cap:r[1], unit:r[2], demTxt:r[3], capTxt:r[4]};
  }
  /* plate bending, rod bearing on the plate and concrete bearing of one combination (the designer's matrix has the anchor
     checks only) */
  function plateRatios(c){ var br=bearingCheck({bc:CC.bc, combos:[c]}); return {bp:plateBending(c,CC).dcr, to:plateTearout(c).dcr, br:br.na?undefined:br.dcr}; }

  /* the anchor layout and shapes, for the canopy page's sketch */
  function geo(){ try{ return {pts:anchorCoords().map(function(q){ return [q.x,q.y]; }), circPlate:bpCircPlate(), circPier:bpCircPier()}; }catch(e){ return null; } }

  window.BPAD_EMBED={
    commit:"__BPAD_COMMIT__",
    ready:false,
    defaults:function(){ return clone(defaultState()); },
    library:function(){ var nm=function(a){ var o={}; (a||[]).forEach(function(g){ o[g.id]=g.name; }); return o; };
      return {w:LIB.wshapes.map(function(s){return s.name;}), hss:LIB.hss.map(function(s){return {name:s.name,kind:s.kind,d:s.d,b:s.b};}),
              plateGrades:nm(LIB.plateGrades), anchorGrades:nm(LIB.anchorGrades), anchorDias:LIB.anchorDias.map(function(d){ return d.d; })}; },
    /* show a group's inputs in the designer */
    load:function(st){
      quiet++;
      try{ S=mergeState(clone(st)); if(typeof buildProjHeader==="function") buildProjHeader(); refreshAll(); }
      finally{ quiet--; }
    },
    get:function(){ return clone(S); },
    /* before and after evaluating every group: which groups need the plate analysis, and start it */
    feaReset:function(){ feaQ={}; },
    feaRun:function(){ if(hasFea) bpFeaTick(); },
    /* run every check for a group's inputs without touching what is on screen */
    evaluate:function(st,id){
      var sS=S, sC=CC, sV=VALIDATION;
      try{
        S=mergeState(clone(st)); S.ui=sS.ui;
        validateInputs();
        var bl=(VALIDATION.blockers||[]).map(function(b){ return (b.code?b.code+" — ":"")+b.msg; });
        var wr=(VALIDATION.warns||[]).map(function(w){ return typeof w==="string"?w:((w.code?w.code+" — ":"")+(w.msg||"")); });
        if(bl.length) return {ok:false, blockers:bl, warns:wr, geo:geo()};
        CC=computeAll();
        evalMemo={comboCapacities:new Map(), plateBending:new Map()};
        var byName={}; (CC.combos||[]).forEach(function(c){ byName[c.name]=c; });
        var fea=null;
        if(hasFea && bpFeaIn().on){ if(id!==undefined) feaQ[id]=clone(st); fea={code:CC.fea?CC.fea.code:"none", msg:CC.fea&&CC.fea.msg||""}; }
        var checks=allChecks().map(function(c){ return {label:c.label, ref:c.ref, dcr:c.dcr, combo:c.combo, na:!!c.na, dc:c.na?null:demCap(c,byName)}; });
        var m=dcrMatrix();
        /* every combination: the ratio of each check (d), plate checks included, and the governing one */
        var rows=(m.rows||[]).map(function(r){ var d=Object.assign(plateRatios(byName[r.combo]),r.dcr), w=-1, wk=null;
          Object.keys(d).forEach(function(k){ if(d[k]===undefined) return; var v=isNaN(d[k])?Infinity:d[k]; if(v>w){ w=v; wk=k; } });
          return {combo:r.combo, worst:w, worstKey:wk, d:d}; });
        var modes=[{key:"bp",label:"Base plate bending"},{key:"to",label:"Bolt bearing / tearout"},{key:"br",label:"Concrete bearing"}].concat(m.modes);
        /* shear on the anchors: the ACI Fig. R17.7.2.1b case each combination used and the largest
           per-anchor shear as a multiple k of an equal share V/n */
        var nA=(anchorGeom().pts||[]).length||1, sh={cases:{}, k:1, combo:"", label:"", Vu:0, Vres:0, n:nA};
        (CC.combos||[]).forEach(function(c){ var Vr=Math.hypot(c.raw.Vx,c.raw.Vy); if(!(Vr>1e-9)) return;
          var id=c.vCase?c.vCase.id:"all"; sh.cases[id]=(sh.cases[id]||0)+1;
          if(c.Vu_per>sh.Vu){ sh.Vu=c.Vu_per; sh.Vres=Vr; sh.k=c.Vu_per/(Vr/nA); sh.combo=c.name; sh.label=c.vCase?c.vCase.label:"all anchors"; } });
        return {ok:true, checks:checks, rows:rows, modes:modes, warns:wr, shear:sh, fea:fea, geo:geo()};
      }catch(e){ return {ok:false, err:String(e&&e.message||e)}; }
      finally{ evalMemo=null; S=sS; CC=sC; VALIDATION=sV; }
    },
    exportProfis:function(){ openProfisExport(); },
    print:function(){ openPrintSettings(); }
  };

  document.addEventListener("DOMContentLoaded",function(){
    /* the designer's init runs 60 ms after DOMContentLoaded */
    setTimeout(function(){
      var hdr=document.getElementById("hdr");
      if(hdr && !document.getElementById("bpadEmbedNote")){
        var n=document.createElement("div"); n.id="bpadEmbedNote";
        n.innerHTML="<b>Anchorage group from the canopy app.</b> The load combinations come from the columns assigned to this group and are replaced whenever the canopy analysis changes (which of them are listed is set above this frame); edit every other input here. Changes are saved to the group (not to this designer's own projects).";
        hdr.appendChild(n);
      }
      window.BPAD_EMBED.ready=true;
      var h=host(); if(h && h.ready){ try{ h.ready(); }catch(e){} }
    },150);
  });
})();
