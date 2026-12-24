const CATEGORY_STYLE = {
  military:   { label: "Military",   color: "#ff5c5c" },
  economy:    { label: "Economy",    color: "#ffb347" },
  finance:    { label: "Finance",    color: "#f5e050" },
  work:       { label: "Work & Jobs", color: "#c48bff" },
  sports:     { label: "Sports",     color: "#4cd97b" },
  politics:   { label: "Politics",   color: "#5aa9ff" },
  health:     { label: "Health",     color: "#ff8fc7" },
  disaster:   { label: "Disasters",  color: "#ff7f3f" },
  crime:      { label: "Crime",      color: "#b0b8c4" },
  technology: { label: "Technology", color: "#3fe0d0" },
  other:      { label: "Other",      color: "#6b7280" },
};
const REFRESH_MS = 5 * 60 * 1000;

const state = {
  articles: [],
  enabled: new Set(loadEnabled()),
  search: "",
  preciseOnly: false,
};

// --- Map --------------------------------------------------------------------
const map = L.map("map", { preferCanvas: true, worldCopyJump: true, minZoom: 2 }).setView([20, 10], 2);
L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a> · News: <a href="https://www.gdeltproject.org/">GDELT</a>',
  subdomains: "abcd",
  maxZoom: 19,
}).addTo(map);
const dotLayer = L.layerGroup().addTo(map);

// Many stories share one point (e.g. a country's centre), so spread them out a
// little in a deterministic spiral so each dot stays clickable.
function spread(articles) {
  const groups = new Map();
  for (const a of articles) {
    const key = a.lat.toFixed(3) + "," + a.lon.toFixed(3);
    const i = groups.get(key) || 0;
    groups.set(key, i + 1);
    const r = i === 0 ? 0 : 0.15 * Math.sqrt(i) * (a.precise ? 0.4 : 1);
    const angle = i * 2.39996; // golden angle
    a._lat = a.lat + r * Math.sin(angle);
    a._lon = a.lon + r * Math.cos(angle);
  }
}

// --- Helpers ----------------------------------------------------------------
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
}
function loadEnabled() {
  try {
    const saved = JSON.parse(localStorage.getItem("bettermap.categories"));
    if (Array.isArray(saved)) return saved;
  } catch {}
  return Object.keys(CATEGORY_STYLE);
}
function saveEnabled() {
  try { localStorage.setItem("bettermap.categories", JSON.stringify([...state.enabled])); } catch {}
}

function popupHtml(a, hover = false) {
  const c = CATEGORY_STYLE[a.category];
  return `<div class="popup${hover ? " hover" : ""}">
    ${a.image ? `<img src="${esc(a.image)}" alt="" loading="lazy" onerror="this.remove()">` : ""}
    <a class="title" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a>
    <div class="meta">${esc(a.source)} · ${esc(a.place)} · ${timeAgo(a.time)}</div>
    <span class="tag" style="background:${c.color}">${c.label}</span>
    ${hover ? `<div class="hint">Click the dot to open the story</div>` : ""}
  </div>`;
}

// --- Rendering --------------------------------------------------------------
function filtered() {
  const q = state.search.toLowerCase();
  return state.articles.filter(a =>
    state.enabled.has(a.category) &&
    (!state.preciseOnly || a.precise) &&
    (!q || a.title.toLowerCase().includes(q) || a.place.toLowerCase().includes(q) || a.source.toLowerCase().includes(q))
  );
}

function renderCategories() {
  const counts = {};
  for (const a of state.articles) counts[a.category] = (counts[a.category] || 0) + 1;
  const ul = document.getElementById("categories");
  ul.innerHTML = "";
  for (const [key, c] of Object.entries(CATEGORY_STYLE)) {
    const li = document.createElement("li");
    li.innerHTML = `<label>
      <input type="checkbox" value="${key}" ${state.enabled.has(key) ? "checked" : ""}>
      <span class="dot" style="background:${c.color}"></span>
      <span class="name">${c.label}</span>
      <span class="n">${counts[key] || 0}</span>
    </label>`;
    li.querySelector("input").addEventListener("change", e => {
      e.target.checked ? state.enabled.add(key) : state.enabled.delete(key);
      saveEnabled();
      renderCategories();
      renderMap();
    });
    ul.appendChild(li);
  }
}

function renderMap() {
  const items = filtered();
  dotLayer.clearLayers();
  // Draw "other" first so coloured categories sit on top.
  const ordered = [...items].sort((a, b) => (a.category === "other") - (b.category === "other")).reverse();
  for (const a of ordered) {
    const color = CATEGORY_STYLE[a.category].color;
    a._marker = L.circleMarker([a._lat, a._lon], {
      radius: a.precise ? 5 : 4,
      color: "#000",
      weight: 0.5,
      fillColor: color,
      fillOpacity: 0.85,
    }).bindPopup(() => popupHtml(a), { maxWidth: 290 })
      .bindTooltip(() => popupHtml(a, true), { direction: "top", offset: [0, -6], opacity: 1, className: "card-tip" })
      .on("popupopen", e => e.target.closeTooltip())
      .addTo(dotLayer);
  }
  renderList(items);
}

function renderList(items) {
  document.getElementById("visibleCount").textContent = `(${items.length})`;
  const ol = document.getElementById("list");
  ol.innerHTML = "";
  for (const a of items.slice(0, 300)) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="t">${esc(a.title)}</span>
      <span class="meta"><span class="dot" style="background:${CATEGORY_STYLE[a.category].color}"></span>
      ${esc(a.place)} · ${esc(a.source)} · ${timeAgo(a.time)}</span>`;
    li.addEventListener("click", () => {
      map.setView([a._lat, a._lon], Math.max(map.getZoom(), 5));
      a._marker.openPopup();
      document.body.classList.remove("panel-open");
    });
    ol.appendChild(li);
  }
}

// --- Data -------------------------------------------------------------------
async function load() {
  try {
    const res = await fetch("/api/news");
    const data = await res.json();
    state.articles = data.articles.filter(a => CATEGORY_STYLE[a.category]);
    spread(state.articles);
    document.getElementById("status").textContent = data.updated
      ? `${data.count.toLocaleString()} stories from the last ${data.hours} h · updated ${new Date(data.updated).toLocaleTimeString()}`
      : "Server is still downloading news… (first load takes a minute)";
    renderCategories();
    renderMap();
    if (!data.updated || data.count === 0) setTimeout(load, 10000);
  } catch (e) {
    document.getElementById("status").textContent = "Can't reach the server: " + e.message;
    setTimeout(load, 10000);
  }
}

// --- Controls ---------------------------------------------------------------
document.getElementById("all").onclick = e => {
  e.preventDefault();
  state.enabled = new Set(Object.keys(CATEGORY_STYLE));
  saveEnabled(); renderCategories(); renderMap();
};
document.getElementById("none").onclick = e => {
  e.preventDefault();
  state.enabled.clear();
  saveEnabled(); renderCategories(); renderMap();
};
let searchTimer;
document.getElementById("search").addEventListener("input", e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.search = e.target.value.trim(); renderMap(); }, 200);
});
document.getElementById("preciseOnly").addEventListener("change", e => {
  state.preciseOnly = e.target.checked; renderMap();
});
document.getElementById("togglePanel").onclick = () => document.body.classList.toggle("panel-open");

renderCategories();
load();
setInterval(load, REFRESH_MS);
