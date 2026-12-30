// Better Map: world news as dots on a map.
const CATEGORY_STYLE = {
  military:   { label: "Military",    color: "#e5484d" },
  politics:   { label: "Politics",    color: "#3e8ef7" },
  economy:    { label: "Economy",     color: "#e8a800" },
  finance:    { label: "Finance",     color: "#2b8a3e" },
  work:       { label: "Work & Jobs", color: "#9b5de5" },
  health:     { label: "Health",      color: "#f06595" },
  disaster:   { label: "Disasters",   color: "#fd7e14" },
  crime:      { label: "Crime",       color: "#8d5a3b" },
  technology: { label: "Technology",  color: "#15aabf" },
  sports:     { label: "Sports",      color: "#82c91e" },
  other:      { label: "Other",       color: "#adb5bd" },
};
const CATS = Object.keys(CATEGORY_STYLE);
const REFRESH_MS = 5 * 60 * 1000;
const MOOD = { good: a => a.tone > 1, neutral: a => a.tone >= -2 && a.tone <= 1, bad: a => a.tone < -2 };
const DEFAULTS = { cats: CATS, q: "", time: 0, mood: "", country: "", widely: false, images: false, precise: false, sort: "covered", inView: false, view: "big" };

const state = { articles: [], newest: 0, ...structuredClone(DEFAULTS) };
state.cats = new Set(state.cats);
readHash();

// --- Helpers ----------------------------------------------------------------
const $ = id => document.getElementById(id);
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function timeAgo(iso) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
}
function plural(n, one, many = one + "s") { return `${n.toLocaleString()} ${n === 1 ? one : many}`; }
function outletsText(a) { return a.outlets > 1 ? ` · ${a.outlets} outlets` : ""; }
function img(a, cls = "") {
  // Until the links arrive, image is only true/false
  return typeof a.image === "string" && a.image ? `<img class="${cls}" src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : "";
}

// --- Filter state in the URL, so a filtered view can be shared ---------------
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.has("c")) state.cats = new Set(p.get("c").split(",").filter(c => CATEGORY_STYLE[c]));
  if (p.has("q")) state.q = p.get("q");
  if (p.has("t")) state.time = +p.get("t") || 0;
  if (p.has("m") && MOOD[p.get("m")]) state.mood = p.get("m");
  if (p.has("co")) state.country = p.get("co");
  state.widely = p.get("w") === "1";
  state.images = p.get("i") === "1";
  state.precise = p.get("p") === "1";
  if (p.get("s") === "newest") state.sort = "newest";
  // A search or a single country is about stories, so older links to one open there.
  if (p.get("v") === "stories" || state.q || state.country) state.view = "stories";
}
function writeHash() {
  const p = new URLSearchParams();
  if (state.cats.size !== CATS.length) p.set("c", [...state.cats].join(","));
  if (state.q) p.set("q", state.q);
  if (state.time) p.set("t", state.time);
  if (state.mood) p.set("m", state.mood);
  if (state.country) p.set("co", state.country);
  if (state.widely) p.set("w", "1");
  if (state.images) p.set("i", "1");
  if (state.precise) p.set("p", "1");
  if (state.sort !== "covered") p.set("s", state.sort);
  if (state.view === "stories") p.set("v", "stories");
  const s = p.toString();
  history.replaceState(null, "", s ? "#" + s : location.pathname);
  p.delete("v"); p.delete("s");
  $("reset").hidden = !p.toString();
}

// --- Map --------------------------------------------------------------------
const map = L.map("map", { worldCopyJump: true, minZoom: 2, zoomControl: false }).setView([25, 10], 3);
if (state.view === "big" && map.getSize().x < 1200) map.setZoom(2, { animate: false });  // see the whole world at once
L.control.zoom({ position: "bottomright" }).addTo(map);
// Map themes. All free and keyless. Some are a base layer plus a labels layer.
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ESRI_ATTR = 'Tiles &copy; <a href="https://www.esri.com/">Esri</a>';
const NEWS_ATTR = ' · News: <a href="https://www.gdeltproject.org/">GDELT</a>';
const esri = (path, opts = {}) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${path}/MapServer/tile/{z}/{y}/{x}`,
  { attribution: ESRI_ATTR + NEWS_ATTR, maxZoom: 16, ...opts });
const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: OSM_ATTR + NEWS_ATTR, maxZoom: 19 });
const THEMES = {
  "OpenStreetMap": osm,
  "Streets": esri("World_Street_Map", { maxZoom: 19 }),
  "Dark": L.layerGroup([esri("Canvas/World_Dark_Gray_Base"), esri("Canvas/World_Dark_Gray_Reference")]),
  "Light grey": L.layerGroup([esri("Canvas/World_Light_Gray_Base"), esri("Canvas/World_Light_Gray_Reference")]),
  "Satellite": L.layerGroup([esri("World_Imagery", { maxZoom: 18 }), esri("Reference/World_Boundaries_and_Places", { maxZoom: 18 })]),
  "Terrain": L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { subdomains: "abc", maxZoom: 17,
    attribution: OSM_ATTR + ', <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' + NEWS_ATTR }),
  "Humanitarian": L.tileLayer("https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", { subdomains: "abc", maxZoom: 19,
    attribution: OSM_ATTR + ', <a href="https://www.hotosm.org/">HOT</a>' + NEWS_ATTR }),
  "National Geographic": esri("NatGeo_World_Map"),
  "OSM Night": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: OSM_ATTR + NEWS_ATTR, maxZoom: 19, className: "tiles-dark" }),
};
// Some networks can't reach OpenStreetMap's tile server, which leaves a blank blue map.
// If none of its tiles load, show another map instead (without changing the saved choice).
const FALLBACK = { "OpenStreetMap": "Streets", "OSM Night": "Dark" };
let mapTheme = null;
let fallingBack = false;
for (const [name, other] of Object.entries(FALLBACK)) {
  const layer = THEMES[name];
  let loaded = false, errors = 0, timer;
  const giveUp = () => {
    clearTimeout(timer);
    if (loaded || !map.hasLayer(layer)) return;
    fallingBack = true;
    setMapTheme(other);
    fallingBack = false;
  };
  layer.on("add", () => { loaded = false; errors = 0; clearTimeout(timer); timer = setTimeout(giveUp, 8000); });
  layer.on("remove", () => clearTimeout(timer));
  layer.on("tileload", () => { loaded = true; clearTimeout(timer); });
  layer.on("tileerror", () => { if (!loaded && ++errors === 3) setTimeout(giveUp, 0); });
}
function setMapTheme(name) {
  if (!THEMES[name] || name === mapTheme) return;
  if (mapTheme) map.removeLayer(THEMES[mapTheme]);
  THEMES[name].addTo(map);
  mapTheme = name;
  if (!fallingBack) try { localStorage.setItem("bettermap.map", name); } catch {}
}
const layersControl = L.control.layers(THEMES, null, { position: "bottomright" }).addTo(map);
map.on("baselayerchange", e => {
  mapTheme = e.name;
  if (!fallingBack) try { localStorage.setItem("bettermap.map", e.name); } catch {}
});

// Page theme (light/dark). Defaults to the device setting. Switching it also
// swaps the map between OpenStreetMap and Dark if one of those is showing.
function stored(key) { try { return localStorage.getItem(key); } catch { return null; } }
function setPageTheme(theme, pairMap) {
  document.documentElement.dataset.theme = theme;
  $("themeToggle").textContent = theme === "dark" ? "☀️" : "🌙";
  $("themeToggle").title = theme === "dark" ? "Light mode" : "Dark mode";
  if (pairMap) {
    if (theme === "dark" && (mapTheme === "OpenStreetMap" || mapTheme === "Streets")) setMapTheme("Dark");
    if (theme === "light" && (mapTheme === "Dark" || mapTheme === "OSM Night")) setMapTheme("OpenStreetMap");
    layersControl._update && layersControl._update();
  }
}
const pageTheme = stored("bettermap.theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
setMapTheme(THEMES[stored("bettermap.map")] ? stored("bettermap.map") : (pageTheme === "dark" ? "Dark" : "OpenStreetMap"));
setPageTheme(pageTheme, false);
$("themeToggle").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("bettermap.theme", next); } catch {}
  setPageTheme(next, true);
};

// Nearby dots merge into a cluster when zoomed out. A cluster is a ring split
// by category, with the number of stories in the middle.
const clusters = L.markerClusterGroup({
  showCoverageOnHover: false,
  maxClusterRadius: z => (z <= 4 ? 64 : z <= 7 ? 48 : 32),
  spiderfyDistanceMultiplier: 1.8,
  iconCreateFunction: clusterIcon,
});

function storiesIn(markers) {
  return markers.flatMap(m => m.options.group.items);
}

function clusterIcon(cluster) {
  const items = storiesIn(cluster.getAllChildMarkers());
  const counts = {};
  for (const a of items) counts[a.category] = (counts[a.category] || 0) + 1;
  const total = items.length;
  const size = Math.round(Math.min(28 + 7 * Math.log10(total), 48));
  const r = size / 2 - 4, C = 2 * Math.PI * r;
  let offset = 0, rings = "";
  for (const cat of CATS) {
    if (!counts[cat]) continue;
    const len = (counts[cat] / total) * C;
    rings += `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${CATEGORY_STYLE[cat].color}"
      stroke-width="6" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}"/>`;
    offset += len;
  }
  const label = total >= 1000 ? (total / 1000).toFixed(1).replace(/\.0$/, "") + "k" : total;
  return L.divIcon({
    className: "cluster",
    iconSize: [size, size],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle r="${r}" cx="${size / 2}" cy="${size / 2}" class="cluster-bg"/>
      <g transform="rotate(-90 ${size / 2} ${size / 2})">${rings}</g></svg><span>${label}</span>`,
  });
}

// Open hover cards on the side with room, so they never run off the screen.
function placeTip(tooltip, latlng) {
  const p = map.latLngToContainerPoint(latlng), size = map.getSize();
  const o = tooltip.options;
  if (p.x > size.x - 170) { o.direction = "left"; o.offset = [-20, 0]; }
  else if (p.x < 170) { o.direction = "right"; o.offset = [20, 0]; }
  else if (p.y < 330) { o.direction = "bottom"; o.offset = [0, 20]; }
  else { o.direction = "top"; o.offset = [0, -20]; }
  tooltip.update();
}

// Hovering a cluster: what is in it.
function clusterHtml(cluster) {
  const items = storiesIn(cluster.getAllChildMarkers());
  const counts = {}, places = {};
  for (const a of items) {
    counts[a.category] = (counts[a.category] || 0) + 1;
    const p = a.country_name || a.place;
    places[p] = (places[p] || 0) + 1;
  }
  const top = [...items].sort((a, b) => b.outlets - a.outlets || (!!b.image - !!a.image));
  const max = Math.max(...Object.values(counts));
  const bars = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([cat, n]) => `
    <div class="bar"><span class="bl">${CATEGORY_STYLE[cat].label}</span>
      <span class="bt"><i style="width:${(n / max) * 100}%;background:${CATEGORY_STYLE[cat].color}"></i></span>
      <span class="bn">${n}</span></div>`).join("");
  const placeNames = Object.entries(places).sort((a, b) => b[1] - a[1]).slice(0, 3).map(p => esc(p[0])).join(", ");
  return `<div class="card">
    ${img(top[0], "hero")}
    <div class="card-head">${plural(items.length, "story", "stories")} · ${placeNames}</div>
    ${bars}
    <ul class="tops">${top.slice(0, 3).map(a => `<li><span class="dot" style="background:${CATEGORY_STYLE[a.category].color}"></span>${esc(a.title)}</li>`).join("")}</ul>
    <div class="hint">Click to zoom in</div>
  </div>`;
}

clusters.on("clustermouseover", e => {
  e.layer.bindTooltip(clusterHtml(e.layer), { opacity: 1, className: "card-tip" }).openTooltip();
  placeTip(e.layer.getTooltip(), e.layer.getLatLng());
});
clusters.on("clustermouseout clusterclick", e => e.layer.unbindTooltip());

// Hovering a dot: its lead story.
function hoverHtml(g) {
  const a = g.items[0], c = CATEGORY_STYLE[g.category], more = g.items.length - 1;
  return `<div class="card">
    ${img(a, "hero")}
    <div class="title">${esc(a.title)}</div>
    <div class="meta">${esc(a.source)} · ${esc(g.place)} · ${timeAgo(a.time)}${outletsText(a)}</div>
    <span class="tag" style="background:${c.color}">${c.label}</span>
    <div class="hint">${more ? `+${plural(more, "more story", "more stories")} here · ` : ""}click to open</div>
  </div>`;
}

// Clicking a dot: every story in it, as links.
function popupHtml(g) {
  const c = CATEGORY_STYLE[g.category];
  const items = g._focus ? [g._focus, ...g.items.filter(a => a !== g._focus)] : g.items;
  return `<div class="card">
    <div class="card-head"><span class="tag" style="background:${c.color}">${c.label}</span> ${esc(g.place)} · ${plural(g.items.length, "story", "stories")}</div>
    ${img(items[0], "hero")}
    <ol class="stories">${items.slice(0, 60).map(a => `<li>
      <a ${a.url ? `href="${esc(a.url)}"` : ""} target="_blank" rel="noopener">${esc(a.title)}</a>
      <div class="meta">${esc(a.source)} · ${timeAgo(a.time)}${outletsText(a)}</div></li>`).join("")}
    </ol>
  </div>`;
}

// --- Filtering ----------------------------------------------------------------
function passes(a, ignoreCategory = false, ignoreCountry = false) {
  if (!ignoreCategory && !state.cats.has(a.category)) return false;
  if (state.time && state.newest - new Date(a.time) > state.time * 60000) return false;
  if (state.mood && !MOOD[state.mood](a)) return false;
  if (!ignoreCountry && state.country && a.country !== state.country) return false;
  if (state.widely && a.outlets < 3) return false;
  if (state.images && !a.image) return false;
  if (state.precise && !a.precise) return false;
  if (state.q) {
    const q = state.q.toLowerCase();
    if (!(a.title.toLowerCase().includes(q) || a.place.toLowerCase().includes(q) ||
          a.source.toLowerCase().includes(q) || (a.country_name || "").toLowerCase().includes(q))) return false;
  }
  return true;
}

// One dot per place and category, bigger when it holds more stories.
function makeGroups(items) {
  const groups = new Map();
  for (const a of items) {
    const key = a.lat.toFixed(3) + "," + a.lon.toFixed(3) + "," + a.category;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { lat: a.lat, lon: a.lon, place: a.place, category: a.category, items: [] });
    g.items.push(a);
  }
  for (const g of groups.values()) {
    g.items.sort((x, y) => (y.outlets - x.outlets) || (!!y.image - !!x.image) || (new Date(y.time) - new Date(x.time)));
    for (const a of g.items) a._group = g;
  }
  return [...groups.values()];
}

// --- Rendering --------------------------------------------------------------
let visible = [];
let pendingRender = false;

function render() {
  if (map._popup && map.hasLayer(map._popup)) { pendingRender = true; return; }
  pendingRender = false;
  visible = state.articles.filter(a => passes(a));
  // Build clusters off the map: adding markers to a cluster group that is on
  // the map redraws cluster icons after every marker and freezes the page.
  map.removeLayer(clusters);
  clusters.clearLayers();
  const markers = makeGroups(visible).map(g => {
    const n = g.items.length, s = Math.round(Math.min(20 + 3 * Math.log2(n), 34));
    g._marker = L.marker([g.lat, g.lon], {
      group: g,
      icon: L.divIcon({ className: "dot-icon", iconSize: [s, s],
        html: `<span style="background:${CATEGORY_STYLE[g.category].color}">${n > 1 ? n : ""}</span>` }),
    }).bindPopup(() => popupHtml(g), { maxWidth: 340, minWidth: 280 })
      .bindTooltip(() => hoverHtml(g), { opacity: 1, className: "card-tip" })
      .on("tooltipopen", e => {
        // No hover card while this dot's popup is open.
        if (e.target.isPopupOpen()) return e.target.closeTooltip();
        placeTip(e.tooltip, e.target.getLatLng());
      })
      .on("popupopen", e => e.target.closeTooltip())
      .on("popupclose", () => { g._focus = null; });
    return g._marker;
  });
  clusters.addLayers(markers);
  if (state.view === "stories") map.addLayer(clusters);
  renderBig();
  renderChips();
  renderList();
  writeHash();
}
map.on("popupclose", () => { if (pendingRender) setTimeout(render, 0); });

function renderChips() {
  const counts = {};
  for (const a of state.articles) if (passes(a, true)) counts[a.category] = (counts[a.category] || 0) + 1;
  const all = state.cats.size === CATS.length;
  const el = $("chips");
  el.innerHTML = `<button class="chip all ${all ? "on" : ""}" data-cat="*">${all ? "All on" : "Show all"}</button>` +
    CATS.map(cat => `<button class="chip ${state.cats.has(cat) ? "on" : ""}" data-cat="${cat}" title="Click to turn on/off · double-click to show only this">
      <span class="dot" style="background:${CATEGORY_STYLE[cat].color}"></span>${CATEGORY_STYLE[cat].label}<span class="n">${counts[cat] || 0}</span></button>`).join("");
}

// --- Big picture --------------------------------------------------------------
// Each country is coloured by the topic that stands out there: the one taking a
// clearly bigger share of its news than of the world's. This measures what is being
// reported, not real-world rates, so the wording stays with "news".
const PHRASES = {  // [usual, mostly positive reports, mostly negative reports]
  military:   ["Conflict & military"],
  politics:   ["Politics in focus", "Politics upbeat", "Political tension"],
  economy:    ["Economy in focus", "Economy upbeat", "Economic worries"],
  finance:    ["Money & markets", "Markets upbeat", "Market worries"],
  work:       ["Jobs in focus", "Jobs news upbeat", "Job worries"],
  health:     ["Health in focus", "Health news upbeat", "Health worries"],
  disaster:   ["Disasters & accidents"],
  crime:      ["Lots of crime news"],
  technology: ["Tech buzz", "Tech upbeat", "Tech worries"],
  sports:     ["Sport in focus"],
  other:      ["Mixed news"],
};
const MIN_STORIES = 8;
let shapes = null, bigLayer = null, bigStats = new Map();
const bigLabels = L.layerGroup();
map.createPane("bigLabels").style.zIndex = 610;
map.getPane("bigLabels").style.pointerEvents = "none";

function analyse() {
  const world = {}, by = new Map();
  let total = 0;
  for (const a of state.articles) {
    if (a.category === "other" || !passes(a, true, true)) continue;  // "other" says nothing about a topic
    world[a.category] = (world[a.category] || 0) + 1;
    total++;
    if (state.country && a.country !== state.country) continue;
    const code = a.country === "GZ" ? "WE" : a.country;  // Gaza is drawn as part of Palestine
    if (!by.has(code)) by.set(code, []);
    by.get(code).push(a);
  }
  const stats = new Map();
  for (const [code, items] of by) {
    if (items.length < MIN_STORIES) continue;
    const topics = {};
    for (const a of items) (topics[a.category] ||= []).push(a);
    let best = null;
    for (const [cat, list] of Object.entries(topics)) {
      if (!state.cats.has(cat)) continue;
      const expected = items.length * world[cat] / total, lift = list.length / expected;
      const score = (list.length - expected) / Math.sqrt(expected);
      // Several stories from several sources, so one busy website can't colour a country.
      if (list.length < 4 || new Set(list.map(a => a.source)).size < 3 || lift < 1.25 || score < 1.5) continue;
      if (!best || score > best.score) best = { cat, list, lift, score };
    }
    const tone = best ? best.list.reduce((t, a) => t + a.tone, 0) / best.list.length : 0;
    const words = PHRASES[best ? best.cat : "other"];
    stats.set(code, { items, best, phrase: (tone > 1.5 && words[1]) || (tone < -2 && words[2]) || words[0] });
  }
  return stats;
}

function bigStyle(f) {
  const st = bigStats.get(f.properties.c);
  if (!st) return { stroke: false, fillColor: "#868e96", fillOpacity: 0 };
  if (!st.best) return { stroke: true, color: "#868e96", weight: 1, opacity: .5, fillColor: "#868e96", fillOpacity: .2 };
  const color = CATEGORY_STYLE[st.best.cat].color;
  return { stroke: true, color, weight: 1.2, opacity: .9, fillColor: color, fillOpacity: Math.min(.35 + .1 * (st.best.lift - 1), .65) };
}

function bigHtml(f) {
  const st = bigStats.get(f.properties.c);
  if (!st) return `<div class="card"><div class="title">${esc(f.properties.n)}</div><div class="meta">Too few stories right now to say</div></div>`;
  const b = st.best, c = CATEGORY_STYLE[b ? b.cat : "other"];
  const top = [...(b ? b.list : st.items)].sort((x, y) => y.outlets - x.outlets);
  return `<div class="card">
    <div class="title">${esc(f.properties.n)}</div>
    <span class="tag" style="background:${c.color}">${st.phrase}</span>
    <div class="meta why">${b ? `${b.list.length} of ${plural(st.items.length, "story", "stories")} · ${b.lift.toFixed(1)}× the world's usual share` : `${plural(st.items.length, "story", "stories")}, no topic stands out`}</div>
    <ul class="tops">${top.slice(0, 3).map(a => `<li>${esc(a.title)}</li>`).join("")}</ul>
    <div class="hint">Click to see the stories</div>
  </div>`;
}

function openCountry(f) {
  setView("stories");
  // The biggest piece only: French Guiana or Alaska would zoom the map far out.
  const parts = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  const size = b => (b.getEast() - b.getWest()) * (b.getNorth() - b.getSouth());
  const b = parts.map(c => L.geoJSON({ type: "Polygon", coordinates: c }).getBounds()).sort((x, y) => size(y) - size(x))[0];
  map.fitBounds(b, { maxZoom: 6 });
}

function renderBig() {
  const on = state.view === "big";
  for (const b of $("view").children) b.classList.toggle("on", b.dataset.v === state.view);
  $("brief").hidden = !on;
  if (!on || !shapes) {
    if (bigLayer) map.removeLayer(bigLayer);
    map.removeLayer(bigLabels);
    if (on) $("brief").hidden = true;
    return;
  }
  bigStats = analyse();
  if (!bigLayer) {
    bigLayer = L.geoJSON(shapes, {
      style: bigStyle,
      onEachFeature: (f, layer) => layer
        .bindTooltip(() => bigHtml(f), { sticky: true, opacity: 1, className: "card-tip" })
        .on("mouseover", () => bigStats.has(f.properties.c) && layer.setStyle({ weight: 2.5 }))
        .on("mouseout", () => layer.setStyle(bigStyle(f)))
        .on("click", e => { L.DomEvent.stop(e); document.body.classList.remove("panel-open"); layer.closeTooltip(); openCountry(f); }),
    });
  } else bigLayer.setStyle(bigStyle);
  map.addLayer(bigLayer);
  map.addLayer(bigLabels);
  drawLabels();
  renderBrief();
}

// Labels, busiest countries first; one that would cover another is left out until you zoom in.
function drawLabels() {
  bigLabels.clearLayers();
  if (!shapes || state.view !== "big") return;
  const boxes = [];
  const list = shapes.features.filter(f => bigStats.get(f.properties.c)?.best)
    .sort((a, b) => bigStats.get(b.properties.c).items.length - bigStats.get(a.properties.c).items.length);
  for (const f of list) {
    const st = bigStats.get(f.properties.c), p = map.project(f.properties.at);
    const w = Math.max(st.phrase.length * 6.4, f.properties.n.length * 6.8) + 18, h = 36;
    const box = [p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2];
    if (boxes.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
    boxes.push(box);
    L.marker(f.properties.at, { pane: "bigLabels", interactive: false, keyboard: false, icon: L.divIcon({
      className: "big-label", iconSize: [w, h],
      html: `<div style="--c:${CATEGORY_STYLE[st.best.cat].color}"><b>${esc(f.properties.n)}</b><span>${st.phrase}</span></div>` }),
    }).addTo(bigLabels);
  }
}
map.on("zoomend", drawLabels);

// "Right now": the colours' key and a summary in words.
function renderBrief() {
  const names = new Map(shapes.features.map(f => [f.properties.c, f.properties.n]));
  const rows = {};
  for (const [code, st] of bigStats) if (st.best && names.has(code)) (rows[st.best.cat] ||= []).push([names.get(code), st]);
  const list = Object.entries(rows).map(([cat, cs]) => [cat, cs.sort((a, b) => b[1].best.list.length - a[1].best.list.length)])
    .sort((a, b) => b[1].length - a[1].length);
  $("brief").innerHTML = `<summary>What stands out right now</summary>` + (list.map(([cat, cs]) =>
    `<div class="br"><span class="dot" style="background:${CATEGORY_STYLE[cat].color}"></span><div><b>${CATEGORY_STYLE[cat].label}</b>
     ${cs.slice(0, 4).map(c => esc(c[0])).join(", ")}${cs.length > 4 ? ` +${cs.length - 4}` : ""}</div></div>`).join("")
    || `<div class="br">Nothing stands out with these filters.</div>`)
    + `<p>Colour = the topic in the news more than usual for the world. Grey = mixed.</p>`;
}

function setView(v) {
  if (state.view === v) return;
  state.view = v;
  if (v === "stories") map.addLayer(clusters); else { map.closePopup(); map.removeLayer(clusters); }
  renderBig();
  writeHash();
}
$("view").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setView(b.dataset.v); });
if (map.getSize().x < 1200) $("brief").open = false;  // it would cover the Americas
fetch("countries.geojson?v=2").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(d => { shapes = d; renderBig(); })
  .catch(() => setView("stories"));  // no outlines: the dots still work

let chipTimer;
$("chips").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (!b) return;
  const cat = b.dataset.cat;
  if (cat === "*") {
    state.cats = state.cats.size === CATS.length ? new Set() : new Set(CATS);
    return render();
  }
  // Wait a moment so a double-click doesn't toggle twice first.
  clearTimeout(chipTimer);
  if (e.detail > 1) {
    const solo = state.cats.size === 1 && state.cats.has(cat);
    state.cats = solo ? new Set(CATS) : new Set([cat]);
    return render();
  }
  chipTimer = setTimeout(() => {
    state.cats.has(cat) ? state.cats.delete(cat) : state.cats.add(cat);
    render();
  }, 220);
});

function renderList() {
  const bounds = map.getBounds().pad(0.05);
  let items = state.inView ? visible.filter(a => bounds.contains([a.lat, a.lon]) ||
    bounds.contains([a.lat, a.lon + 360]) || bounds.contains([a.lat, a.lon - 360])) : visible;
  items = [...items].sort(state.sort === "newest"
    ? (x, y) => new Date(y.time) - new Date(x.time)
    : (x, y) => (y.outlets - x.outlets) || (new Date(y.time) - new Date(x.time)));
  $("visibleCount").textContent = `(${items.length.toLocaleString()})`;
  const ol = $("list");
  ol.innerHTML = items.length ? "" : `<li class="empty">No stories match. Try turning a filter off.</li>`;
  for (const a of items.slice(0, 200)) {
    const li = document.createElement("li");
    li.innerHTML = `${img(a)}
      <div><span class="t">${esc(a.title)}</span>
      <span class="meta"><span class="dot" style="background:${CATEGORY_STYLE[a.category].color}"></span>
      ${esc(a.place)} · ${esc(a.source)} · ${timeAgo(a.time)}${outletsText(a)}</span></div>`;
    li.addEventListener("click", () => {
      const g = a._group;
      document.body.classList.remove("panel-open");
      setView("stories");
      clusters.zoomToShowLayer(g._marker, () => { g._focus = a; g._marker.openPopup(); });
    });
    ol.appendChild(li);
  }
}
let listTimer;
map.on("moveend", () => { clearTimeout(listTimer); listTimer = setTimeout(() => state.inView && renderList(), 150); });

function renderCountries() {
  const counts = {}, names = {};
  for (const a of state.articles) {
    if (!a.country) continue;
    counts[a.country] = (counts[a.country] || 0) + 1;
    names[a.country] = a.country_name || a.country;
  }
  const sel = $("country");
  const codes = Object.keys(counts).sort((a, b) => names[a].localeCompare(names[b]));
  if (state.country && !counts[state.country]) codes.unshift(state.country);
  sel.innerHTML = `<option value="">All countries</option>` + codes.map(c =>
    `<option value="${esc(c)}">${esc(names[c] || c)} (${counts[c] || 0})</option>`).join("");
  sel.value = state.country;
}

// --- Controls ---------------------------------------------------------------
function syncControls() {
  $("search").value = state.q;
  for (const [id, key] of [["time", "time"], ["mood", "mood"]])
    for (const b of $(id).children) b.classList.toggle("on", b.dataset.v === String(state[key]));
  $("widely").checked = state.widely;
  $("images").checked = state.images;
  $("precise").checked = state.precise;
  $("sort").value = state.sort;
  $("inView").checked = state.inView;
  $("country").value = state.country;
}

let searchTimer;
$("search").addEventListener("input", e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.q = e.target.value.trim(); if (state.q) state.view = "stories"; render(); }, 200);
});
for (const [id, key, num] of [["time", "time", true], ["mood", "mood", false]]) {
  $(id).addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    state[key] = num ? +b.dataset.v : b.dataset.v;
    syncControls(); render();
  });
}
$("country").addEventListener("change", e => {
  state.country = e.target.value;
  if (state.country) state.view = "stories";
  render();
  // Fly to the country's stories.
  if (state.country && visible.length) map.flyToBounds(L.latLngBounds(visible.map(a => [a.lat, a.lon])).pad(0.2), { maxZoom: 6, duration: 0.8 });
});
for (const id of ["widely", "images", "precise"]) $(id).addEventListener("change", e => { state[id] = e.target.checked; render(); });
$("sort").addEventListener("change", e => { state.sort = e.target.value; renderList(); writeHash(); });
$("inView").addEventListener("change", e => { state.inView = e.target.checked; renderList(); });
$("reset").addEventListener("click", () => {
  Object.assign(state, structuredClone(DEFAULTS), { cats: new Set(CATS), view: state.view });
  syncControls(); render();
});
$("togglePanel").onclick = () => document.body.classList.toggle("panel-open");
map.on("click", () => document.body.classList.remove("panel-open"));

// --- Data -------------------------------------------------------------------
async function load() {
  try {
    let res = await fetch("/api/news/map");
    if (res.status === 404) res = await fetch("/api/news");  // older server: everything in one go
    if (!res.ok) throw new Error("error " + res.status);
    const data = await res.json();
    if (data.version && data.version === state.version && data.count) {
      if (!state.linked) loadLinks(data.version, state.all);
      if (!data.updated) setTimeout(load, 10000);
      return;
    }
    state.version = data.version;
    state.all = data.articles;
    state.linked = !data.version;
    state.articles = data.articles.filter(a => CATEGORY_STYLE[a.category]);
    state.newest = Math.max(0, ...state.articles.map(a => +new Date(a.time)));
    $("status").textContent = data.updated
      ? `${plural(data.count, "story", "stories")} from the last ${data.hours} h · updated ${new Date(data.updated).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : "The server is still downloading news. The first load takes a minute or two…";
    renderCountries();
    render();
    if (data.version && data.count) loadLinks(data.version, data.articles);
    if (!data.updated || data.count === 0) setTimeout(load, 10000);
  } catch (e) {
    $("status").textContent = "Can't reach the server: " + e.message;
    setTimeout(load, 10000);
  }
}

// Article links and pictures, fetched after the map is drawn.
async function loadLinks(version, articles) {
  try {
    const res = await fetch("/api/news/links");
    if (!res.ok) throw new Error("error " + res.status);
    const data = await res.json();
    if (state.version !== version) return;
    if (data.version !== version) return void setTimeout(load, 1000);  // news changed in between
    data.links.forEach(([url, image], i) => { articles[i].url = url; articles[i].image = image; });
    state.linked = true;
    renderList();
    if (map._popup && map.hasLayer(map._popup)) map._popup.update();
  } catch (e) {
    setTimeout(() => { if (state.version === version && !state.linked) loadLinks(version, articles); }, 10000);
  }
}

syncControls();
renderChips();
load();
// Don't download in a background tab; catch up when it is opened again.
let lastLoad = Date.now();
function refresh() {
  if (document.hidden || Date.now() - lastLoad < REFRESH_MS) return;
  lastLoad = Date.now();
  load();
}
setInterval(refresh, 30000);
document.addEventListener("visibilitychange", refresh);
