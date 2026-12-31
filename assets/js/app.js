"use strict";

// Metro hattı renkleri: hepsi beyaz rakamla ve hem açık hem koyu altlıkta okunur
const PALETTE=["#d81e2c","#0a58ca","#00803b","#7a2e8e","#c2185b","#8a5a00","#00727a","#3d4653"];
// 1.0.x renkleri kayıtlarda ve paylaşım linklerinde duruyor; yeni karşılığıyla gösterilir
const OLD_COLORS={"#ffb020":"#d81e2c","#2dd4bf":"#0a58ca","#ff5a3c":"#00803b","#a78bfa":"#7a2e8e","#38bdf8":"#c2185b","#f472b6":"#8a5a00","#84cc16":"#00727a","#fb923c":"#3d4653"};
const PACES=[4,4.5,5,5.5,6];
const LSKEY="ym_state_v1";
let routes=[], activeId=null, seq=0, pace=5, locDot=null;

const CFG=window.MESAFELER_CONFIG||{};
// Çift tıklama yakınlaştırmaz: çizerken üst üste iki nokta koyup haritayı kaydırıyordu
const map=L.map("map",{zoomControl:false,doubleClickZoom:false}).setView(CFG.defaultCenter||[41.0082,28.9784],CFG.defaultZoom||15);
L.control.scale({position:"bottomright",imperial:false}).addTo(map);

// ---- basemaps ----
// CARTO, basemaps.cartocdn.com altındaki tüm karolar için ücretsiz bir API anahtarı ister
// (anahtarsız karolara "API KEY REQUIRED" filigranı basar). Bu yüzden:
//   - config.js içinde cartoKey doluysa Renkli/Açık/Koyu CARTO'dan gelir,
//   - boşsa Renkli Esri'den, Açık ve Koyu OSM karolarından (renkleri app.css'te ayarlanarak) gelir.
//     Esri'nin gri karoları zoom 16'da bittiği için sokak adları yakında bulanıklaşıyordu.
const A_OSM='© OpenStreetMap', A_CARTO='© OpenStreetMap contributors, © CARTO', A_ESRI='Tiles © Esri';
const CARTO_KEY=String(CFG.cartoKey||"").trim();
const carto=(path)=>L.tileLayer("https://{s}.basemaps.cartocdn.com/"+path+"/{z}/{x}/{y}{r}.png?key="+encodeURIComponent(CARTO_KEY),
  {maxZoom:20,subdomains:"abcd",attribution:A_CARTO});
// maxNativeZoom: Esri'nin gerçek karo derinliği; daha yakın zoom'da karo büyütülür, harita boşalmaz
const esri=(svc,nat,attr)=>L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/"+svc+"/MapServer/tile/{z}/{y}/{x}",
  {maxZoom:19,maxNativeZoom:nat,attribution:attr===undefined?A_ESRI:attr});
const osm=(cls)=>L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:A_OSM,className:cls});
const BASEMAPS={
  detay:{label:"Detay",layers:[osm("t-detay")]},
  renkli:{label:"Renkli",layers:CARTO_KEY?[carto("rastertiles/voyager")]:[esri("World_Street_Map",19)]},
  acik:{label:"Açık",layers:CARTO_KEY?[carto("light_all")]:[osm("t-acik")]},
  koyu:{label:"Koyu",layers:CARTO_KEY?[carto("dark_all")]:[osm("t-koyu")]},
  uydu:{label:"Uydu",layers:[esri("World_Imagery",19),esri("Reference/World_Boundaries_and_Places",19,"")]},
};
let baseKey=null;
function setBasemap(key){
  if(baseKey===key)return;
  if(baseKey) BASEMAPS[baseKey].layers.forEach(l=>map.removeLayer(l));
  BASEMAPS[key].layers.forEach(l=>l.addTo(map));
  baseKey=key;
  map.getContainer().dataset.base=key;
  document.querySelectorAll(".pill").forEach(p=>{ const on=p.dataset.k===key; p.classList.toggle("on",on); p.setAttribute("aria-pressed",on); });
}
(function(){ const box=document.getElementById("layers");
  Object.entries(BASEMAPS).forEach(([k,v])=>{ const b=document.createElement("button"), i=document.createElement("i");
    b.className="pill"; b.dataset.k=k; i.className=v.layers[0].options.className||""; b.append(i,v.label);
    b.onclick=()=>{ setBasemap(k); persist(); showLayers(false); }; box.appendChild(b); });
})();
// Önizlemeler gerçek karodur (Eminönü, z14) ve ancak menü ilk açıldığında yüklenir
function showLayers(open){
  const box=document.getElementById("layers"); if(box.hidden===!open) return;
  box.hidden=!open; document.getElementById("layerBtn").setAttribute("aria-expanded",open);
  if(open) box.querySelectorAll(".pill i").forEach(i=>{ if(i.style.backgroundImage) return;
    const l=BASEMAPS[i.parentNode.dataset.k].layers[0];
    i.style.backgroundImage='url("'+L.Util.template(l._url,{...l.options,s:"a",r:"",z:14,x:9510,y:6142})+'")'; });
}
setBasemap(matchMedia("(prefers-color-scheme:dark)").matches?"koyu":"detay");

// ---- helpers ----
const $=s=>document.querySelector(s);
function toast(msg,canUndo){
  const t=$("#toast"); t.firstElementChild.textContent=msg; t.lastElementChild.hidden=!canUndo;
  t.classList.add("show"); clearTimeout(t._h); t._h=setTimeout(hideToast,canUndo?6000:2600);
}
function hideToast(){ $("#toast").classList.remove("show"); }
function haversine(a,b){
  const R=6371000,dLat=(b.lat-a.lat)*Math.PI/180,dLng=(b.lng-a.lng)*Math.PI/180;
  const la1=a.lat*Math.PI/180,la2=b.lat*Math.PI/180;
  const h=Math.sin(dLat/2)**2+Math.cos(la1)*Math.cos(la2)*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}
function fmt(m){ if(Math.round(m)<1000) return [Math.round(m).toString(),"m"]; return [(m/1000).toFixed(2).replace(".",","),"km"]; }
function fmtStr(m){ const [v,u]=fmt(m); return v+" "+u; }
function durText(m){
  if(m<1) return "0 dk";
  const mins=Math.round(m/(pace*1000/60));
  if(mins<1) return "1 dk'dan az";
  const h=Math.floor(mins/60), mm=mins%60;
  return h?h+" sa"+(mm?" "+mm+" dk":""):mins+" dk";
}
function escapeXml(s){ return (s||"").replace(/[<>&'"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&apos;','"':'&quot;'}[c])); }
const active=()=>routes.find(r=>r.id===activeId);

function decodePolyline(str,precision){
  let index=0,lat=0,lng=0,coords=[],factor=Math.pow(10,precision||6);
  while(index<str.length){
    let b,shift=0,result=0;
    do{ b=str.charCodeAt(index++)-63; result|=(b&0x1f)<<shift; shift+=5; }while(b>=0x20);
    lat += (result&1)?~(result>>1):(result>>1); shift=0; result=0;
    do{ b=str.charCodeAt(index++)-63; result|=(b&0x1f)<<shift; shift+=5; }while(b>=0x20);
    lng += (result&1)?~(result>>1):(result>>1);
    coords.push([lat/factor,lng/factor]);
  } return coords;
}
function encPoly(coords,precision){
  const factor=Math.pow(10,precision||5); let out="",pLat=0,pLng=0;
  const enc=num=>{ num=num<0?~(num<<1):(num<<1); let s=""; while(num>=0x20){ s+=String.fromCharCode((0x20|(num&0x1f))+63); num=Math.floor(num/32);} s+=String.fromCharCode(num+63); return s; };
  coords.forEach(c=>{ const la=Math.round(c[0]*factor),ln=Math.round(c[1]*factor); out+=enc(la-pLat)+enc(ln-pLng); pLat=la; pLng=ln; });
  return out;
}

// ---- persistence ----
let persistTimer=null;
function persistNow(){
  try{ localStorage.setItem(LSKEY,JSON.stringify({v:1,pace,base:baseKey,a:routes.findIndex(r=>r.id===activeId),m:[map.getCenter().lat,map.getCenter().lng,map.getZoom()],
    r:routes.map(r=>({n:r.name,c:r.color,s:r.snap,p:r.pts,sl:r.snappedLen,lg:r.legs}))})); }catch(_){}
}
function persist(){ clearTimeout(persistTimer); persistTimer=setTimeout(persistNow,300); }
// Sekme kapanırken / arka plana giderken bekleyen kaydı hemen yaz
addEventListener("pagehide",()=>{ clearTimeout(persistTimer); persistNow(); });
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="hidden"){ clearTimeout(persistTimer); persistNow(); } });

// ---- route lifecycle ----
// Rota silinip yenisi eklenince ad ve renk tekrarlanmasın: boştaki ilk ad, en az kullanılan renk
function freeName(){ const used=new Set(routes.map(r=>r.name)); let n=routes.length+1; while(used.has("Rota "+n)) n++; return "Rota "+n; }
function freeColor(){ const uses=c=>routes.filter(r=>r.color===c).length; return PALETTE.reduce((best,c)=>uses(c)<uses(best)?c:best); }
function makeRoute(o){
  // Paylaşım bağlantısından gelen değerler güvenilmezdir: renk yalnızca #rrggbb, ad düz metin ve kısa
  const color=/^#[0-9a-fA-F]{6}$/.test(String(o.color||""))?(OLD_COLORS[o.color.toLowerCase()]||o.color):freeColor();
  const r={id:o.id??++seq,name:String(o.name||freeName()).slice(0,60),color,pts:(o.pts||[]).filter(p=>p&&isFinite(p.lat)&&isFinite(p.lng)).map(p=>({lat:+p.lat,lng:+p.lng})),
    snap:!!o.snap,
    casing:L.polyline([],{color:"#fff",interactive:false}).addTo(map),polyline:L.polyline([],{color,interactive:false}).addTo(map),
    markers:[],snappedLen:o.snappedLen??null,legs:o.legs??null,snapGeom:null,legGeoms:null,snapErr:false,pending:false};
  routes.push(r); rebuildMarkers(r); drawLine(r);
  if(r.snap && r.pts.length>=2) snapRoute(r);
  return r;
}
function newRoute(){ const r=makeRoute({}); activeId=r.id; renderAll(); persist(); }
function addRoute(){ const prev=activeId; newRoute(); pushUndo({added:activeId,prev}); renderPanel(); }
function dropRoute(r){
  cancelSnap(r); map.removeLayer(r.casing); map.removeLayer(r.polyline); r.markers.forEach(m=>map.removeLayer(m));
  routes=routes.filter(x=>x!==r);
}
function delRoute(id){
  const at=routes.findIndex(x=>x.id===id); if(at<0)return;
  const r=routes[at], entry={removed:{id,name:r.name,color:r.color,snap:r.snap,pts:r.pts},at,prev:activeId};
  dropRoute(r); pushUndo(entry); toast('"'+r.name+'" silindi',true);
  if(!routes.length){ newRoute(); entry.filler=activeId; return; }
  if(activeId===id) activeId=routes[routes.length-1].id;
  renderAll(); persist();
}

// ---- undo ----
// Nokta ekleme, sürükleme, temizleme, rota ekleme ve silme yapılış sırasının tersine geri alınır.
// Yığın yalnızca bellektedir; sayfa yenilendikten sonra "Geri al" aktif rotanın son noktasını siler.
const UNDO_MAX=100; let undoStack=[];
function pushUndo(e){ undoStack.push(e); if(undoStack.length>UNDO_MAX) undoStack.shift(); }
function rememberPts(r){ pushUndo({id:r.id,pts:r.pts.slice()}); }
function undo(){
  hideToast();
  const e=undoStack.pop();
  if(e&&e.removed){
    const filler=routes.find(x=>x.id===e.filler); if(filler) dropRoute(filler);
    const r=makeRoute(e.removed); routes.pop(); routes.splice(e.at,0,r);
    activeId=e.prev; renderAll(); persist(); return;
  }
  if(e&&e.added){
    dropRoute(routes.find(x=>x.id===e.added)); activeId=e.prev; renderAll(); persist(); return;
  }
  const r=e?routes.find(x=>x.id===e.id):active();
  if(!r||(!e&&!r.pts.length))return;
  r.pts=e?e.pts:r.pts.slice(0,-1);
  if(activeId!==r.id){ activeId=r.id; renderAll(); }
  rebuildMarkers(r); refresh(r);
}
function insertPoint(r,i,ll){ rememberPts(r); r.pts.splice(i,0,{lat:ll.lat,lng:ll.lng}); rebuildMarkers(r); refresh(r); }
function removePoint(r,i){ rememberPts(r); r.pts.splice(i,1); rebuildMarkers(r); refresh(r); }
function addPoint(latlng){ const r=active(); if(r) insertPoint(r,r.pts.length,latlng); }

// ---- map drawing ----
// Aktif rota numaralı ve kalın çizilir. Diğerleri ince durur ve tıklamayı haritaya bırakır:
// ortak bir köşeye ya da sokağa denk gelen tıklama aktif rotaya nokta ekler.
const ghost=L.polyline([],{color:"#14202b",weight:3,dashArray:"2 7",interactive:false}).addTo(map); // sürüklerken önizleme
const glow=L.polyline([],{color:"#14202b",weight:16,opacity:.35,interactive:false}).addTo(map);     // listeden seçilen bölüm
const stubs=L.polyline([],{weight:3,dashArray:"1 6",interactive:false}).addTo(map); // yola oturunca nokta ile yol arasındaki bağ
function rebuildMarkers(r){
  r.markers.forEach(m=>map.removeLayer(m)); r.markers=[]; map.closePopup();
  const on=r.id===activeId, last=r.pts.length-1;
  r.pts.forEach((p,i)=>{
    const end=i===0||i===last, size=on?36:16;
    const icon=L.divIcon({className:"numico"+(end?" end":"")+(on?"":" off"),iconSize:[size,size],html:'<div style="--c:'+r.color+'">'+(i+1)+'</div>'});
    const m=L.marker([p.lat,p.lng],{icon,draggable:on,interactive:on,keyboard:on,autoPan:true,alt:(i+1)+". nokta",zIndexOffset:on?(end?2000:1000):0}).addTo(map);
    if(on){
      m.on("dragstart",()=>{ map.closePopup(); rememberPts(r); });
      m.on("drag",e=>{ r.pts[i]={lat:e.latlng.lat,lng:e.latlng.lng}; drawLine(r); if(r.snap) ghost.setLatLngs(r.pts.slice(Math.max(0,i-1),i+2)); renderPanel(); renderLabels(); });
      m.on("dragend",()=>{ ghost.setLatLngs([]); refresh(r); });
      m.on("click",e=>{ if(e.originalEvent.detail<2) openPointMenu(r,i); }); // çift tıklamanın ikincisi yeni noktaya denk gelir
      m.on("keypress",e=>{ if(e.originalEvent.key==="Enter") openPointMenu(r,i).querySelector("button").focus(); });
    }
    r.markers.push(m);
  });
}
const pointPopup=L.popup({closeButton:false,offset:[0,-8],autoPanPaddingTopLeft:[16,70]});
function openPointMenu(r,i){ const box=pointMenu(r,i); pointPopup.setLatLng(r.pts[i]).setContent(box).openOn(map); return box; }
function pointMenu(r,i){
  const box=document.createElement("div"); box.className="pop";
  const t=document.createElement("b"); t.textContent=(i+1)+". nokta"; box.append(t);
  if(i>0){ const d=document.createElement("div"); d.className="sub"; d.textContent="Başlangıçtan "+fmtStr(legLens(r).slice(0,i).reduce((a,b)=>a+b,0)); box.append(d); }
  const btn=(label,fn)=>{ const b=document.createElement("button"); b.className="btn"; b.textContent=label; b.onclick=()=>{ map.closePopup(); fn(); }; box.append(b); };
  if(i<r.pts.length-1) btn("Sonrasına nokta ekle",()=>insertPoint(r,i+1,legPath(r,i).mid));
  btn("Noktayı sil",()=>removePoint(r,i));
  return box;
}
function drawLine(r){
  const on=r.id===activeId, path=r.snap&&r.snapGeom?r.snapGeom:r.pts;
  [[r.casing,on?10:6,on?1:.8],[r.polyline,on?6:3.5,on?1:.75]].forEach(([l,weight,opacity])=>{ l.setLatLngs(path); l.setStyle({weight,opacity}); if(on) l.bringToFront(); });
  if(on){ const g=r.snap&&!r.pending&&r.legGeoms; stubs.setStyle({color:r.color});
    stubs.setLatLngs(g?r.pts.map((p,i)=>[p,i<g.length?g[i][0]:g[i-1][g[i-1].length-1]]):[]); }
}
// i. bölümün çizgisi, ekran uzunluğu ve ortası
function legPath(r,i){
  const own=r.snap&&!r.pending&&r.legGeoms&&r.legGeoms[i], g=(own&&own.length>1?own:[r.pts[i],r.pts[i+1]]).map(p=>L.latLng(p));
  const px=g.map(p=>map.latLngToLayerPoint(p)); let len=0; for(let k=1;k<px.length;k++) len+=px[k].distanceTo(px[k-1]);
  let left=len/2,k=1; while(k<px.length-1&&left>px[k].distanceTo(px[k-1])) left-=px[k].distanceTo(px[k-1]),k++;
  const d=px[k].distanceTo(px[k-1])||1, at=px[k-1].add(px[k].subtract(px[k-1]).multiplyBy(left/d));
  return {g,len,at,mid:map.layerPointToLatLng(at)};
}
// Bölüm uzunluğu çizginin üstünde yazar; etiketi sürüklemek (ya da tıklamak) araya nokta ekler
let labels=[];
function renderLabels(){
  labels.forEach(l=>map.removeLayer(l)); labels=[];
  const r=active(); if(!r||r.pts.length<2) return;
  const placed=[];
  legLens(r).forEach((d,i)=>{
    const {len,at,mid}=legPath(r,i);
    if(len<104||placed.some(q=>Math.abs(q.x-at.x)<74&&Math.abs(q.y-at.y)<26)) return; // sığmıyorsa yazma, yakınlaşınca çıkar
    placed.push(at);
    const m=L.marker(mid,{icon:L.divIcon({className:"leg",iconSize:[74,28],html:'<span style="--c:'+r.color+'">'+fmtStr(d)+'</span>'}),
      draggable:true,autoPan:true,keyboard:false,title:"Araya nokta eklemek için sürükle",zIndexOffset:500}).addTo(map);
    m.on("drag",e=>{ const a=r.pts[i], b=r.pts[i+1]; ghost.setLatLngs([a,e.latlng,b]);
      m.getElement().firstChild.textContent=r.snap?"Yeni nokta":fmtStr(haversine(a,e.latlng)+haversine(e.latlng,b)); });
    m.on("dragend",()=>{ ghost.setLatLngs([]); insertPoint(r,i+1,m.getLatLng()); });
    m.on("click",()=>insertPoint(r,i+1,m.getLatLng()));
    labels.push(m);
  });
}
map.on("zoomend",renderLabels);
map.on("moveend",persist); // sayfa yeniden açılınca harita kaldığı yerden başlar
// Bölüm uzunlukları: yola oturtulmuşsa servisten, değilse (ya da yanıt beklenirken nokta sayısı değiştiyse) düz çizgi
function legLens(r){ return r.snap&&r.legs&&r.legs.length===r.pts.length-1?r.legs:straightData(r).segs.map(s=>s.d); }
function straightData(r){ let total=0; const segs=[]; for(let i=1;i<r.pts.length;i++){ const d=haversine(r.pts[i-1],r.pts[i]); total+=d; segs.push({d,run:total}); } return {total,segs}; }
// Yoldaki isteği geçersiz kılar ve türetilmiş yol verisini siler; geç gelen yanıt silinen rotayı geri getirmesin
function cancelSnap(r){ r._token=null; r.snapGeom=null; r.snappedLen=null; r.legs=null; r.legGeoms=null; r.snapErr=false; r.pending=false; }
async function snapRoute(r){
  if(r.pts.length<2){ cancelSnap(r); drawLine(r); return; }
  const token=Symbol(); r._token=token; r.pending=true;
  try{
    const body={locations:r.pts.map(p=>({lat:p.lat,lon:p.lng})),costing:"pedestrian",directions_options:{units:"kilometers"}};
    const res=await fetch("https://valhalla1.openstreetmap.de/route",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout&&AbortSignal.timeout(20000)});
    if(!res.ok) throw new Error(res.status===400?"yol yok":"http");
    const j=await res.json(); if(r._token!==token) return;
    let geom=[]; const legs=[], legGeoms=[];
    (j.trip.legs||[]).forEach(l=>{ const g=decodePolyline(l.shape,6); geom=geom.concat(g); legGeoms.push(g); legs.push(l.summary.length*1000); });
    r.snapGeom=geom; r.snappedLen=j.trip.summary.length*1000; r.legs=legs; r.legGeoms=legGeoms; r.snapErr=false; r.pending=false;
    drawLine(r); renderLabels(); renderPanel(); renderRoutes(); persist();
  }catch(e){
    if(r._token!==token) return;
    // Tercih açık kalır: geçici bir kopma kullanıcının seçimini silmesin
    const none=e.message==="yol yok"; // servis çalışıyor ama bu noktaları bağlayamıyor (ör. 100 km'den uzun)
    cancelSnap(r); r.snapErr=none?"yok":"ağ"; drawLine(r); renderLabels();
    renderPanel(); renderRoutes(); persist(); toast(none?"Bu noktalar arasında yürüyüş yolu bulunamadı.":"Yol servisine ulaşılamadı, şimdilik düz çizgi.");
  }
}
// Bağlantı gelince ya da sekmeye dönülünce başarısız olanları yeniden dene
function retrySnaps(){ routes.forEach(r=>{ if(r.snap&&r.snapErr==="ağ") snapRoute(r); }); }
addEventListener("online",retrySnaps);
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") retrySnaps(); });
function refresh(r){ if(r.snap) snapRoute(r); drawLine(r); renderLabels(); renderPanel(); renderRoutes(); persist(); }
function routeTotal(r){ if(r.snap && r.snappedLen!=null) return r.snappedLen; return straightData(r).total; }
// Panelin kapladığı alanı hesaba katan sığdırma payı (masaüstü: sol sütun, mobil: üst panel)
// Yanında yeterli harita alanı yoksa (dar pencere, telefon) panel alta iner ve harita arama
// kutusu ile panel arasında kalan alana sığdırılır; aksi halde harita dünya ölçeğine uzaklaşır.
// Eşik app.css'teki @media ile aynıdır.
const isNarrow=()=>innerWidth<690;
function setCollapsed(c){ $("#panel").classList.toggle("collapsed",c); $("#collapseBtn").setAttribute("aria-expanded",!c); syncSheet(); }
function syncSheet(){ document.documentElement.style.setProperty("--sheet",$("#panel").offsetHeight+"px"); }
function fitPad(){
  const pr=$("#panel").getBoundingClientRect();
  if(isNarrow()) return {paddingTopLeft:[30,84],paddingBottomRight:[64,Math.round(innerHeight-pr.top+24)]};
  return {paddingTopLeft:[Math.round(pr.right+40),40],paddingBottomRight:[84,40]};
}
function flyToRoute(r){
  if(!r.pts.length)return;
  if(r.pts.length===1){ map.setView([r.pts[0].lat,r.pts[0].lng],17); return; }
  map.fitBounds(L.latLngBounds(r.pts.map(p=>[p.lat,p.lng])),{...fitPad(),maxZoom:18});
}

// ---- render ----
function renderPanel(){
  const r=active(); if(!r)return;
  const n=r.pts.length, total=routeTotal(r), [v,u]=fmt(total), panel=$("#panel");
  panel.classList.add("tone"); panel.style.setProperty("--c",r.color);
  $("#hero").classList.toggle("pending",r.pending);
  $("#actName").textContent=r.name;
  $("#snap").classList.toggle("on",r.snap); $("#snap").setAttribute("aria-checked",r.snap);
  $("#distVal").textContent=v; $("#distUnit").textContent=u; $("#durVal").textContent=durText(total);
  $("#ptCount").textContent=n===0?"Haritada başlangıç noktanı işaretle":n===1?"Şimdi sıradaki köşeyi işaretle"
    :!r.snap?n+" nokta, köşeler arası düz çizgi":r.snapErr?(r.snapErr==="yok"?"Yürüyüş yolu yok, düz çizgi gösteriliyor":"Yola oturtulamadı, düz çizgi gösteriliyor"):r.pending?"Yola oturtuluyor…":n+" nokta, yola oturtuldu";
  $("#legs").hidden=n<2;
  if(n>=2){
    let run=0;
    keepFocus($("#segs"),box=>{
      box.innerHTML='<div class="seg th"><span>Noktalar</span><span>Uzunluk</span><span>Toplam</span></div>'+
        legLens(r).map((d,i)=>{ run+=d; return '<button class="seg" data-fk="'+i+'"><span>'+(i+1)+' – '+(i+2)+'</span><span class="d">'+fmtStr(d)+'</span><span class="run">'+fmtStr(run)+'</span></button>'; }).join("");
    });
  }
  $("#undoBtn").disabled=n===0&&!undoStack.length; $("#clearBtn").disabled=n===0;
  syncSheet();
}
// Liste yeniden çizilince klavye odağı kaybolmasın
function keepFocus(box,draw){
  const el=document.activeElement, k=box.contains(el)?el.dataset.fk:null, sel=k&&el.selectionStart!=null?[el.selectionStart,el.selectionEnd]:null;
  draw(box);
  const to=k&&box.querySelector('[data-fk="'+k+'"]'); if(to){ to.focus({preventScroll:true}); if(sel) to.setSelectionRange(...sel); }
}
// Bölüm satırına gelince haritada ve hat şemasında o bölüm belirir, tıklayınca harita oraya gider
function markLeg(i){
  const r=active(), bar=$(".rrow.active .bar"); if(bar) bar.querySelectorAll("b").forEach(b=>b.remove());
  if(i==null||!r||i>r.pts.length-2){ glow.setLatLngs([]); return; }
  glow.setLatLngs(legPath(r,i).g); glow.bringToFront(); r.casing.bringToFront(); r.polyline.bringToFront();
  const L_=legLens(r), t=L_.reduce((a,b)=>a+b,0)||1, from=L_.slice(0,i).reduce((a,b)=>a+b,0);
  if(bar){ const b=document.createElement("b"); b.style.left=from/t*100+"%"; b.style.width=L_[i]/t*100+"%"; bar.append(b); }
}
const segAt=e=>{ const b=e.target.closest("button.seg"); return b?+b.dataset.fk:null; };
["mouseover","focusin"].forEach(n=>$("#segs").addEventListener(n,e=>markLeg(segAt(e))));
["mouseleave","focusout"].forEach(n=>$("#segs").addEventListener(n,()=>markLeg(null)));
$("#segs").addEventListener("click",e=>{ const i=segAt(e); if(i!=null) map.fitBounds(L.latLngBounds(legPath(active(),i).g),{...fitPad(),maxZoom:18}); });

// Hat şeması: çubuğun boyu en uzun rotaya, durakların yeri bölüm uzunluklarına oranlıdır
function strip(r,longest){
  const t=routeTotal(r); if(r.pts.length<2||!longest||!t) return "";
  const lens=legLens(r), sum=lens.reduce((a,b)=>a+b,0)||1; let run=0;
  const stops=[0,...lens.map(d=>(run+=d)/sum*100)], dense=stops.length>24;
  return '<div class="strip" aria-hidden="true"><div class="bar" style="width:'+(t/longest*100).toFixed(2)+'%">'+
    stops.map((x,i)=>{ const end=i===0||i===stops.length-1; return dense&&!end?"":'<i class="'+(end?"end":"")+'" style="left:'+x.toFixed(2)+'%"></i>'; }).join("")+'</div></div>';
}
function renderRoutes(){
  const measured=routes.filter(r=>r.pts.length>=2).map(routeTotal);
  const longest=Math.max(0,...measured), baseline=measured.length>=2?Math.min(...measured):null;
  keepFocus($("#routeList"),list=>{
    list.innerHTML="";
    routes.forEach(r=>{
      const on=r.id===activeId, t=routeTotal(r), div=document.createElement("div");
      div.className="rrow tone"+(on?" active":""); div.style.setProperty("--c",r.color);
      let note="";
      if(baseline!=null&&r.pts.length>=2){ const dd=t-baseline, pct=Math.round(dd/baseline*100);
        note=dd<0.5?'<span class="rmin">en kısa</span>':'<span class="rdelta">+'+fmtStr(dd)+(pct?", %"+pct+" uzun":"")+'</span>'; }
      div.innerHTML='<button class="rgo" data-fk="go'+r.id+'"></button>'+
        '<div class="rtop"><span class="dot"></span><input data-fk="n'+r.id+'" aria-label="Rota adı" spellcheck="false" maxlength="60"'+(on?'':' readonly tabindex="-1"')+'/>'+
        (r.pts.length>1?'<span class="rd">'+fmtStr(t)+'</span>':'')+
        '<button class="rx" data-fk="x'+r.id+'" title="Rotayı sil"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>'+
        strip(r,longest)+'<div class="rmeta"><span>'+(r.pts.length>1?durText(t):"Henüz çizilmedi")+'</span>'+note+'</div>';
      const inp=div.querySelector("input"), go=div.querySelector(".rgo"), x=div.querySelector(".rx");
      inp.value=r.name; // düz metin olarak atanır, HTML olarak ayrıştırılmaz
      go.setAttribute("aria-label",r.name+(on?", haritada göster":" rotasını seç")); go.setAttribute("aria-pressed",on);
      x.setAttribute("aria-label",r.name+" rotasını sil");
      go.addEventListener("click",()=>{ activeId=r.id; renderAll(); flyToRoute(r); });
      x.addEventListener("click",()=>delRoute(r.id));
      inp.addEventListener("input",()=>{ r.name=inp.value||"Rota"; if(r.id===activeId)$("#actName").textContent=r.name; persist(); });
      inp.addEventListener("keydown",e=>{ if(e.key==="Enter") inp.blur(); });
      list.appendChild(div);
    });
  });
}
function renderAll(){
  routes.forEach(r=>{ rebuildMarkers(r); if(r.id!==activeId) drawLine(r); }); if(active()) drawLine(active());
  renderLabels(); renderPanel(); renderRoutes();
}

// ---- events ----
// Açık bir menü varken haritaya tıklamak yalnızca menüyü kapatır, nokta eklemez
let dismissed=false;
map.on("popupclose",()=>{ dismissed=true; setTimeout(()=>dismissed=false); });
map.on("click",e=>{
  if(e.originalEvent&&e.originalEvent.detail>1) return; // çift tıklamanın ikincisi
  const open=resEl.classList.contains("show")||!$("#layers").hidden||dismissed;
  hideResults(); showLayers(false); if(open) return;
  if(isNarrow()) setCollapsed(true);
  addPoint(e.latlng);
});
$("#collapseBtn").addEventListener("click",()=>setCollapsed(!$("#panel").classList.contains("collapsed")));
// Telefonda paneli yukarı/aşağı kaydırarak aç, kapat
(function(){ let y=null; const h=$("#hero");
  h.addEventListener("pointerdown",e=>{ y=isNarrow()?e.clientY:null; });
  addEventListener("pointerup",e=>{ if(y!=null&&Math.abs(e.clientY-y)>30) setCollapsed(e.clientY>y); y=null; });
})();
addEventListener("resize",syncSheet);
$("#layerBtn").addEventListener("click",()=>showLayers($("#layers").hidden));
$("#zoomIn").addEventListener("click",()=>map.zoomIn());
$("#zoomOut").addEventListener("click",()=>map.zoomOut());
$("#toast button").addEventListener("click",undo);
$("#snap").addEventListener("click",()=>{
  const r=active(); r.snap=!r.snap;
  if(r.snap){ if(r.pts.length>=2) snapRoute(r); }
  else { cancelSnap(r); drawLine(r); }
  renderLabels(); renderPanel(); renderRoutes(); persist();
});
PACES.forEach(p=>$("#pace").add(new Option(String(p).replace(".",",")+" km/sa",p)));
$("#pace").addEventListener("change",e=>{ pace=+e.target.value; renderPanel(); renderRoutes(); persist(); });
$("#undoBtn").addEventListener("click",undo);
$("#clearBtn").addEventListener("click",()=>{
  const r=active(); rememberPts(r); r.pts=[]; cancelSnap(r);
  rebuildMarkers(r); refresh(r); toast("Noktalar temizlendi",true);
});
$("#addRoute").addEventListener("click",addRoute);
$("#shareBtn").addEventListener("click",shareLink);
$("#gpxBtn").addEventListener("click",exportGPX);
document.addEventListener("keydown",e=>{
  // Yazı alanındayken ⌘/Ctrl+Z ve Backspace metne aittir, rotaya dokunmaz
  const typing=/^(INPUT|SELECT)$/.test(document.activeElement.tagName);
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="z"&&!typing){ e.preventDefault(); undo(); }
  if(e.key==="Backspace"&&!typing){ e.preventDefault(); undo(); }
  if(e.key==="Escape"){ hideResults(); showLayers(false); map.closePopup(); }
});
$("#locBtn").addEventListener("click",()=>{
  if(!navigator.geolocation){ toast("Konum desteklenmiyor."); return; }
  toast("Konum alınıyor…");
  navigator.geolocation.getCurrentPosition(p=>{
    const ll=[p.coords.latitude,p.coords.longitude]; map.setView(ll,17);
    if(locDot) locDot.setLatLng(ll); else locDot=L.circleMarker(ll,{radius:8,color:"#fff",weight:3,interactive:false,fillColor:"#1a73e8",fillOpacity:1}).addTo(map);
  },()=>toast("Konuma erişilemedi."),{enableHighAccuracy:true,timeout:8000});
});

// ---- share ----
function shareLink(){
  const withPts=routes.filter(r=>r.pts.length);
  if(!withPts.length){ toast("Önce rota çiz."); return; }
  const d={v:1,r:withPts.map(r=>({n:encodeURIComponent(r.name),c:r.color,s:r.snap?1:0,p:encPoly(r.pts.map(p=>[p.lat,p.lng]),5)}))};
  const b64=btoa(unescape(encodeURIComponent(JSON.stringify(d))));
  const url=location.origin+location.pathname+"#s="+b64;
  const fallback=()=>{ try{ history.replaceState(null,"","#s="+b64); }catch(_){} toast("Bağlantı adres çubuğunda, oradan kopyalayabilirsin"); };
  if(navigator.share&&matchMedia("(pointer:coarse)").matches){
    navigator.share({title:"Mesafeler",url}).catch(e=>{ if(e.name!=="AbortError") fallback(); }); return;
  }
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(url).then(()=>toast("Bağlantı kopyalandı")).catch(fallback);
  }else fallback();
}

// ---- GPX export ----
function exportGPX(){
  const r=active(); if(!r||r.pts.length<1){ toast("Önce rota çiz."); return; }
  const coords=(r.snap && r.snapGeom && r.snapGeom.length)? r.snapGeom : r.pts.map(p=>[p.lat,p.lng]);
  const now=new Date().toISOString();
  let g='<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Mesafeler" xmlns="http://www.topografix.com/GPX/1/1">\n';
  g+='<metadata><name>'+escapeXml(r.name)+'</name><time>'+now+'</time></metadata>\n';
  r.pts.forEach((p,i)=>{ g+='<wpt lat="'+p.lat+'" lon="'+p.lng+'"><name>'+(i+1)+'</name></wpt>\n'; });
  g+='<trk><name>'+escapeXml(r.name)+'</name><trkseg>\n';
  coords.forEach(c=>{ g+='<trkpt lat="'+c[0]+'" lon="'+c[1]+'"></trkpt>\n'; });
  g+='</trkseg></trk>\n</gpx>\n';
  const blob=new Blob([g],{type:"application/gpx+xml"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob);
  a.download=(r.name||"rota").replace(/[^0-9A-Za-z._-]+/g,"_")+".gpx";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000); // Safari indirmeden önce onay sorar
  toast("GPX dosyası hazır");
}

// ---- search ----
// Nominatim kullanım politikası yazarken otomatik tamamlamaya izin vermez: yalnızca Enter (ya da
// ipucu satırına dokunma) ile arar. Yazarken görünen ipucu satırı bunun nedenini kullanıcıya hissettirir.
const qEl=$("#q"), resEl=$("#results"); let searchSeq=0;
function hideResults(){ resEl.classList.remove("show"); resEl.innerHTML=""; }
function rowMsg(text,cls){
  resEl.innerHTML=""; const d=document.createElement(cls==="hint"?"button":"div"); d.className="res "+cls;
  const t=document.createElement("div"); t.className="r1"; t.textContent=text; d.appendChild(t);
  resEl.appendChild(d); resEl.classList.add("show"); return d;
}
async function runSearch(q){
  const b=map.getBounds(), vb=[b.getWest(),b.getNorth(),b.getEast(),b.getSouth()].join(",");
  const url="https://nominatim.openstreetmap.org/search?format=jsonv2&limit=20&countrycodes=tr&accept-language=tr&addressdetails=1&dedupe=1&viewbox="+vb+"&bounded=0&q="+encodeURIComponent(q);
  const r=await fetch(url); if(!r.ok) throw new Error("http "+r.status);
  return r.json();
}
function goToResult(it,main){
  hideResults(); qEl.value=main;
  qEl.blur(); if(isNarrow()) setCollapsed(true); // harita görünsün
  if(it.boundingbox){ const bb=it.boundingbox.map(Number);
    map.fitBounds([[bb[0],bb[2]],[bb[1],bb[3]]],{...fitPad(),maxZoom:17});
  }else map.setView([+it.lat,+it.lon],16);
}
// Servis yakındaki dükkânları öne alır ("Moda" yazınca önce mağazalar gelir). Adı yazılanla aynı olanlar
// başa geçer, bir caddenin OSM'deki parçaları tek satırda toplanır, ilk altısı gösterilir.
const RESULTS_MAX=6, plain=s=>s.toLocaleLowerCase("tr").trim();
function showResults(items,q){
  if(!items.length){ rowMsg("Sonuç bulunamadı. Mahalle ya da cadde adıyla dene.","msg"); return; }
  resEl.innerHTML=""; const seen=new Set(), exact=it=>plain(String(it.name||""))===plain(q);
  [...items.filter(exact),...items.filter(it=>!exact(it))].forEach(it=>{
    const parts=String(it.display_name||"").split(", "), main=String(it.name||parts[0]||"");
    const sub=parts.slice(main===parts[0]?1:0).slice(0,4).join(", ");
    if(seen.size>=RESULTS_MAX||seen.has(main+"|"+sub)) return; seen.add(main+"|"+sub);
    const d=document.createElement("button"); d.className="res";
    const r1=document.createElement("div"); r1.className="r1"; r1.textContent=main;   // textContent: HTML olarak yorumlanmaz
    const r2=document.createElement("div"); r2.className="r2"; r2.textContent=sub;
    d.append(r1,r2); d.onclick=()=>goToResult(it,main); resEl.appendChild(d);
  });
  resEl.classList.add("show");
}
async function doSearch(){
  const q=qEl.value.trim(); if(q.length<2) return;
  const my=++searchSeq; rowMsg("Aranıyor…","msg");
  try{ const items=await runSearch(q); if(my===searchSeq) showResults(items,q); }
  catch(_){ if(my===searchSeq) rowMsg("Arama servisi şu an yanıt vermiyor. Biraz sonra tekrar dene.","msg"); }
}
qEl.addEventListener("input",()=>{
  const q=qEl.value.trim(); searchSeq++;
  if(q.length<2){ hideResults(); return; }
  rowMsg("\u201c"+q+"\u201d için ara","hint").onclick=doSearch;
});
qEl.addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); doSearch(); } });
document.addEventListener("click",e=>{ if(!e.target.closest(".qwrap,#map")) hideResults(); if(!e.target.closest("#tools,#map")) showLayers(false); });

// ---- init / load ----
// Kayıtlı rotalar önce yüklenir. Paylaşılan bağlantıdaki rotalar bunların YANINA eklenir;
// aynı noktalara sahip rota zaten varsa tekrar eklenmez. Böylece link açmak kayıtları ezmez.
function routeKey(pts){ return encPoly(pts.map(p=>[p.lat,p.lng]),5); }
function loadStored(){
  try{ const raw=localStorage.getItem(LSKEY); if(!raw) return false;
    const d=JSON.parse(raw); if(PACES.includes(d.pace))pace=d.pace; if(d.base&&BASEMAPS[d.base])setBasemap(d.base);
    if(d.r&&d.r.length){ d.r.forEach(x=>makeRoute({name:x.n,color:x.c,snap:!!x.s,pts:x.p||[],snappedLen:x.sl,legs:x.lg}));
      activeId=(routes[d.a]||routes[0]).id; }
    // Görünümü saklamayan eski kayıtlarda harita aktif rotaya gider
    if(Array.isArray(d.m)&&d.m.length===3&&d.m.every(Number.isFinite)) map.setView([d.m[0],d.m[1]],d.m[2],{animate:false});
    else if(active()) flyToRoute(active());
    return routes.length>0;
  }catch(_){}
  return false;
}
function loadShared(){
  const h=location.hash||""; const idx=h.indexOf("s="); if(idx<0) return 0;
  let added=[];
  try{
    const d=JSON.parse(decodeURIComponent(escape(atob(h.slice(idx+2)))));
    const known=new Set(routes.filter(r=>r.pts.length).map(r=>routeKey(r.pts)));
    (d.r||[]).forEach(x=>{
      const pts=decodePolyline(x.p,5).map(c=>({lat:c[0],lng:c[1]}));
      if(!pts.length||known.has(routeKey(pts))) return;
      let nm=decodeURIComponent(x.n); if(!/\(paylaşılan\)$/.test(nm)) nm+=" (paylaşılan)";
      added.push(makeRoute({name:nm,color:x.c,snap:!!x.s,pts}));
    });
  }catch(_){}
  try{ history.replaceState(null,"",location.pathname+location.search); }catch(_){}
  if(added.length){
    activeId=added[0].id; flyToRoute(added[0]);
    toast(added.length===1?"Paylaşılan rota eklendi":added.length+" paylaşılan rota eklendi");
    persist();
  }
  return added.length;
}
setCollapsed(isNarrow()); // telefonda harita önce gelir
loadStored();
loadShared();
if(!routes.length) newRoute();
$("#pace").value=pace;
renderAll();
// Uygulama açıkken adres çubuğuna paylaşım linki yapıştırılırsa sayfa yenilenmez; bunu yakala
addEventListener("hashchange",()=>{ if(loadShared()) renderAll(); });
