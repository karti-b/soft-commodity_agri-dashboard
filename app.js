/* FieldSignal render layer.
 *
 * Data now arrives from loader.js (data/snapshot.json + content/narrative.json).
 * Everything below this header is unchanged from the static build except the
 * bootstrap at the bottom, which waits for the data before first render.
 */

const grid = document.querySelector("#cropGrid");
const chart = document.querySelector("#changeChart");
const fallback = document.querySelector("#chartFallback");
const chartTitle = document.querySelector("#chartTitle");
const unitNote = document.querySelector("#unitNote");
const overviewView = document.querySelector("#overviewView");
const detailView = document.querySelector("#detailView");
const topbarTitle = document.querySelector("#topbarTitle");

function pct(crop) {
  if (typeof crop.publishedChange === "number") return crop.publishedChange;
  return ((crop.value - crop.prior) / crop.prior) * 100;
}

function formatValue(crop) {
  if (crop.value === null) return "Direction";
  const digits = crop.value >= 1000 ? 1 : crop.value >= 100 ? 1 : 2;
  return crop.value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: crop.value < 100 ? 1 : 0 });
}

function render(region) {
  const data = outlookData[region];
  grid.innerHTML = data.crops.map(crop => {
    const change = pct(crop), direction = change >= 0 ? "up" : "down";
    return `<a class="crop-card" href="${crop.route}" aria-label="Open detailed ${crop.name} outlook">
      <div class="crop-top"><span class="crop-icon" aria-hidden="true">${crop.icon}</span><span class="change ${direction}">${change >= 0 ? "+" : ""}${change.toFixed(1)}%</span></div>
      <h3>${crop.name}</h3>
      <div class="crop-value">${formatValue(crop)} <small>${crop.unit}</small></div>
      <small>${crop.value === null ? "Published direction" : "2026/27 forecast"} <b>View detail &rarr;</b></small>
    </a>`;
  }).join("");
  chartTitle.textContent = data.title;
  unitNote.textContent = data.unit;
  drawChart(data.crops);
}

function renderFamily(id) {
  const f = families[id];
  if (!f) return goHome();
  topbarTitle.textContent = f.title;
  detailView.innerHTML = `<div class="detail-shell">
    ${breadcrumbs([["Overview","#/home"],[f.title,null]])}
    <div class="detail-hero">
      <div><p class="eyebrow">${f.kicker}</p><h2>${f.headline}</h2><p>${f.summary}</p></div>
      <div class="detail-hero-number"><small>2026/27 PRODUCTION</small><strong>${f.value}</strong><span class="${f.tone}">${f.change}</span></div>
    </div>
    <div class="detail-section-head"><div><p class="eyebrow">EXPLORE THE COMPLEX</p><h3>Select a crop for country-level detail</h3></div><span>${f.children.length} markets</span></div>
    <div class="family-grid">${f.children.map(c => `<a class="family-card" href="${c.family ? `#/family/${c.family}` : `#/commodity/${c.id}`}">
      <div class="family-card-top"><span>${initials(c.name)}</span><b>${c.signal}</b></div><h3>${c.name}</h3><strong>${c.value}</strong><em>${c.change}</em><p>${c.note}</p><small>Open full outlook &rarr;</small>
    </a>`).join("")}</div>
    <div class="family-bottom"><article><p class="eyebrow">KEY TAKEAWAYS</p>${f.facts.map(x => `<div class="fact-row"><i></i><span>${x}</span></div>`).join("")}</article>
    <article class="definition-card"><p class="eyebrow">HOW TO READ THIS</p><h3>One family, different markets</h3><p>Crop marketing years, product forms and reporting calendars differ. Open an individual crop to compare countries on a consistent USDA balance-sheet basis.</p></article></div>
    ${sourceBar(f.source, f.sourceLabel)}
  </div>`;
}

function renderCommodity(id) {
  const c = commodities[id];
  if (!c) return goHome();
  const family = families[c.family];
  topbarTitle.textContent = c.title;
  detailView.innerHTML = `<div class="detail-shell">
    ${breadcrumbs([["Overview","#/home"],[family ? family.title : "Markets", family ? `#/family/${c.family}` : "#/home"],[c.title,null]])}
    <div class="commodity-head"><div><p class="eyebrow">${c.kicker}</p><h2>${c.title}</h2><p>${c.summary}</p></div><span class="commodity-status">${c.status}</span></div>
    <div class="metric-grid">${c.metrics.map((m,i) => `<article><small>${m[0]}</small><strong>${m[1]}</strong><span class="${deltaClass(m[2])}">${m[2]}</span><i style="width:${65+i*8}%"></i></article>`).join("")}</div>
    <div class="detail-section-head"><div><p class="eyebrow">COUNTRY BALANCE SHEETS</p><h3>Who is producing, using and trading it</h3></div><span>${c.unit}</span></div>
    <div class="country-table-wrap"><table class="country-table"><thead><tr><th>Country / region</th><th>Production</th><th>YoY</th><th>Imports</th><th>Domestic use</th><th>Exports</th><th>Ending stocks</th><th></th></tr></thead>
      <tbody>${c.countries.map((r,i) => countryRow(r,i,c.countries)).join("")}</tbody></table></div>
    <p class="table-help">Select any country row to reveal the local read-through. Values use ${c.unit.toLowerCase()}.</p>
    <div class="detail-section-head"><div><p class="eyebrow">OUTLOOK DRIVERS</p><h3>What could move the balance</h3></div></div>
    <div class="driver-grid">${c.drivers.map((d,i) => `<article><span class="driver-index">0${i+1}</span><span class="tag ${d[0] === "positive" ? "green" : d[0] === "negative" ? "red" : "amber"}">${d[0]}</span><h3>${d[1]}</h3><p>${d[2]}</p></article>`).join("")}</div>
    <div class="analyst-note"><div><p class="eyebrow">ANALYST LENS</p><h3>Forecast, not final harvest</h3></div><p>These figures combine survey data, trend yields, weather assumptions and official country information. They can change substantially as harvests progress. Country marketing years are not always aligned.</p></div>
    ${sourceBar(c.source, c.sourceLabel, c.source2)}
  </div>`;
  detailView.querySelectorAll(".country-main-row").forEach(row => row.addEventListener("click", () => {
    const note = row.nextElementSibling;
    const isOpen = !note.hidden;
    detailView.querySelectorAll(".country-note-row").forEach(n => n.hidden = true);
    detailView.querySelectorAll(".country-main-row").forEach(n => n.classList.remove("expanded"));
    note.hidden = isOpen;
    row.classList.toggle("expanded", !isOpen);
  }));
}

function countryRow(r, index, all) {
  const [name,prod,prior,imports,use,exports,stocks,note] = r;
  const change = prior ? (prod-prior)/prior*100 : null;
  const maxProd = Math.max(...all.map(x => x[1] || 0));
  const bar = prod && maxProd ? Math.max(3, prod/maxProd*100) : 0;
  return `<tr class="country-main-row" tabindex="0" role="button" aria-label="Show ${name} outlook"><td><strong>${name}</strong><i style="width:${bar}%"></i></td><td>${num(prod)}</td><td class="${change >= 0 ? "positive-text" : "negative-text"}">${change === null ? "-" : `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`}</td><td>${num(imports)}</td><td>${num(use)}</td><td>${num(exports)}</td><td>${num(stocks)}</td><td><button aria-label="Expand ${name}">+</button></td></tr>
    <tr class="country-note-row" hidden><td colspan="8"><div><b>${name} outlook</b><span>${note}</span></div></td></tr>`;
}

function breadcrumbs(items) {
  return `<nav class="breadcrumbs" aria-label="Breadcrumb">${items.map((i,n) => `${n ? '<span>/</span>' : ''}${i[1] ? `<a href="${i[1]}">${i[0]}</a>` : `<strong>${i[0]}</strong>`}`).join("")}</nav>`;
}
function sourceBar(url,label,url2) { return `<div class="detail-source"><div><span class="source-logo usda">US</span><p><small>PRIMARY SOURCE</small><strong>${label}</strong></p></div><div><a href="${url}" target="_blank" rel="noreferrer">Open report &nearr;</a>${url2 ? `<a href="${url2}" target="_blank" rel="noreferrer">Analysis &nearr;</a>` : ""}</div></div>`; }
function initials(s) { return s.split(/[ /]/).filter(Boolean).slice(0,2).map(x=>x[0]).join("").toUpperCase(); }
function deltaClass(s) { return String(s).trim().startsWith("+") ? "positive-text" : String(s).trim().startsWith("-") ? "negative-text" : ""; }
function num(n) { return n === null || n === undefined ? "-" : Number(n).toLocaleString("en-US",{maximumFractionDigits:2}); }

function route() {
  const hash = location.hash;
  if (!hash.startsWith("#/")) return showOverview();
  const parts = hash.slice(2).split("/");
  if (parts[0] === "home") return showOverview(true);
  overviewView.hidden = true; detailView.hidden = false; document.body.classList.add("detail-mode");
  if (parts[0] === "family") renderFamily(parts[1]); else if (parts[0] === "commodity") renderCommodity(parts[1]); else return showOverview();
  window.scrollTo(0,0);
}

function showOverview(resetHash=false) {
  overviewView.hidden = false; detailView.hidden = true; detailView.innerHTML = ""; document.body.classList.remove("detail-mode"); topbarTitle.textContent = "Harvest outlook";
  if (resetHash) history.replaceState(null,"",location.pathname+location.search+"#overview");
}
function goHome(){ location.hash = "#overview"; }

function drawChart(crops) {
  const ctx = chart.getContext("2d"), ratio = window.devicePixelRatio || 1, cssWidth = chart.clientWidth || 600, cssHeight = 290;
  chart.width = cssWidth * ratio; chart.height = cssHeight * ratio; ctx.scale(ratio, ratio); ctx.clearRect(0,0,cssWidth,cssHeight);
  const values = crops.map(pct), maxAbs = Math.max(10, Math.ceil(Math.max(...values.map(Math.abs))/5)*5);
  const left=105,right=35,top=10,bottom=25,plotW=cssWidth-left-right,rowH=(cssHeight-top-bottom)/crops.length,zeroX=left+plotW/2;
  const styles=getComputedStyle(document.body),ink=styles.getPropertyValue("--ink").trim(),muted=styles.getPropertyValue("--muted").trim(),line=styles.getPropertyValue("--line").trim(),green=styles.getPropertyValue("--green").trim(),red=styles.getPropertyValue("--red").trim();
  ctx.font='11px "DM Sans", sans-serif';ctx.textBaseline="middle";
  for(let i=0;i<=4;i++){const x=left+plotW*i/4;ctx.strokeStyle=line;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,cssHeight-bottom);ctx.stroke();ctx.fillStyle=muted;ctx.textAlign="center";ctx.fillText(`${-maxAbs+2*maxAbs*i/4}%`,x,cssHeight-9)}
  crops.forEach((crop,index)=>{const value=values[index],y=top+index*rowH+rowH/2,barW=Math.abs(value)/(2*maxAbs)*plotW;ctx.fillStyle=ink;ctx.textAlign="right";ctx.fillText(crop.name,left-12,y);ctx.fillStyle=value>=0?green:red;const x=value>=0?zeroX:zeroX-barW;roundedRect(ctx,x,y-7,Math.max(barW,2),14,4);ctx.fill();ctx.textAlign=value>=0?"left":"right";ctx.fillText(`${value>=0?"+":""}${value.toFixed(1)}%`,value>=0?x+barW+6:x-6,y)});
  fallback.innerHTML=crops.map(c=>`<span>${c.name}: ${pct(c).toFixed(1)}%</span>`).join("; ");
}
function roundedRect(ctx,x,y,width,height,radius){const r=Math.min(radius,Math.abs(width)/2,height/2);ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+width,y,x+width,y+height,r);ctx.arcTo(x+width,y+height,x,y+height,r);ctx.arcTo(x,y+height,x,y,r);ctx.arcTo(x,y,x+width,y,r);ctx.closePath()}

document.querySelectorAll(".region-button").forEach(button=>button.addEventListener("click",()=>{document.querySelectorAll(".region-button").forEach(b=>b.classList.remove("active"));button.classList.add("active");render(button.dataset.region)}));
document.querySelector("#themeToggle").addEventListener("click",()=>{document.body.classList.toggle("dark");if(!overviewView.hidden){const active=document.querySelector(".region-button.active").dataset.region;drawChart(outlookData[active].crops)}});
document.querySelector(".brand").addEventListener("click",e=>{if(document.body.classList.contains("detail-mode")){e.preventDefault();goHome()}});
const navLinks=[...document.querySelectorAll(".nav-link")],sections=navLinks.map(link=>document.querySelector(link.getAttribute("href"))).filter(Boolean);
const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting)navLinks.forEach(link=>link.classList.toggle("active",link.getAttribute("href")===`#${entry.target.id}`))}),{rootMargin:"-30% 0px -60% 0px"});sections.forEach(section=>observer.observe(section));
let resizeTimer;window.addEventListener("resize",()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!overviewView.hidden){const r=document.querySelector(".region-button.active").dataset.region;drawChart(outlookData[r].crops)}},100)});
window.addEventListener("hashchange",route);
detailView.addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.matches(".country-main-row")){e.preventDefault();e.target.click()}});
loadData()
  .then(mode => {
    render("world");
    route();
    renderFreshness(mode);
    renderRevisions();
  })
  .catch(err => {
    document.querySelector("#cropGrid").innerHTML =
      `<p class="load-error">Could not load the data snapshot (${err.message}). ` +
      `The published figures are unavailable; nothing is being estimated in their place.</p>`;
    console.error(err);
  });
