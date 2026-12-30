#!/usr/bin/env python3
"""News ingestion for Better Map.

Pulls geolocated news from the GDELT Global Knowledge Graph (updated every
15 minutes, free, no API key) and sorts each article into a category.
"""
import html
import io
import re
import threading
import time
import urllib.request
import zipfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

GDELT_BASE = "https://data.gdeltproject.org/gdeltv2/"
REFRESH_SECONDS = 15 * 60

# --- Categorisation ---------------------------------------------------------
# Each category is scored from GDELT theme codes (prefix match) and from
# keywords in the headline / URL. The highest score wins; no score -> "other".

CATEGORIES = {
    "military": {
        "themes": ["MILITARY", "TAX_MILITARY", "ARMEDCONFLICT", "TAX_WEAPONS", "TERROR",
                   "TAX_TERROR", "WMD", "REBELLION", "CEASEFIRE", "PEACEKEEPING",
                   "SECURITY_SERVICES", "MIL_"],
        "words": ["military", "army", "troops", "soldier", "missile", "drone strike", "airstrike",
                  "war", "navy", "defence", "defense", "pentagon", "nato", "artillery",
                  "ceasefire", "militant", "insurgent", "warship", "fighter jet", "invasion"],
    },
    "economy": {
        "themes": ["ECON_", "EPU_ECONOMY", "TAX_ECON", "WB_442_INFLATION", "WB_1104",
                   "WB_405_BUSINESS", "ECON_TRADE", "WB_698_TRADE", "ECON_TAXATION"],
        "words": ["economy", "economic", "gdp", "inflation", "recession", "tariff", "trade deal",
                  "exports", "imports", "budget", "growth", "prices", "fuel price", "subsidy"],
    },
    "finance": {
        "themes": ["ECON_STOCKMARKET", "ECON_CENTRALBANK", "ECON_WORLDCURRENCIES",
                   "ECON_DEBT", "ECON_INTEREST_RATE", "ECON_CURRENCY", "ECON_BANKRUPTCY",
                   "WB_1920_FINANCIAL", "WB_318_FINANCIAL", "WB_1234_BANKING", "WB_1235_CENTRAL",
                   "WB_336_NON_BANK", "TAX_FNCACT_INVESTOR", "EPU_POLICY_CENTRAL_BANK"],
        "words": ["stock", "shares", "investor", "bank", "bond", "crypto", "bitcoin", "nasdaq",
                  "dow jones", "s&p", "ipo", "interest rate", "fund", "earnings", "dividend",
                  "forex", "exchange rate", "hedge", "dollar", "rupee", "euro", "yen", "currency",
                  "credit", "lenders", "loan", "mortgage", "markets", "fpi", "wall street"],
    },
    "work": {
        "themes": ["WB_2670_JOBS", "WB_855_LABOR", "WB_697_SOCIAL_PROTECTION_AND_LABOR",
                   "WB_2748_EMPLOYMENT", "WB_2745", "WB_2131", "WB_2769", "WB_2689", "WB_2690",
                   "UNGP_JOB", "STRIKE", "ECON_UNEMPLOYMENT", "UNEMPLOYMENT", "LABOR",
                   "TAX_FNCACT_WORKER", "TAX_FNCACT_EMPLOYEE"],
        "words": ["jobs", "job cuts", "layoff", "layoffs", "unemployment", "workers", "strike",
                  "union", "wage", "wages", "salary", "hiring", "employees", "labour", "labor",
                  "minimum wage", "workplace", "redundanc"],
    },
    "sports": {
        "themes": ["SPORT"],
        "words": ["football", "soccer", "premier league", "champions league", "la liga", "nba",
                  "nfl", "mlb", "nhl", "tennis", "cricket", "rugby", "golf", "boxing", "ufc",
                  "formula 1", "f1", "grand prix", "olympic", "fifa", "uefa", "world cup",
                  "match", "tournament", "coach", "striker", "goalkeeper", "playoff", "athlete",
                  "championship", "marathon", "wicket", "quarterback", "transfer window",
                  "midfielder", "winger", "full-back", "hat-trick", "man utd", "man united", "man city",
                  "manchester united", "manchester city", "arsenal", "chelsea fc", "liverpool fc", "tottenham",
                  "spurs", "everton", "aston villa", "newcastle united", "real madrid", "barcelona fc", "juventus",
                  "bayern", "afcon", "cup of nations", "super bowl", "touchdown", "playoffs", "batsman", "innings",
                  "odi", "t20", "hockey", "yacht race"],
        "url": ["/sport", "/sports", "/football", "/soccer", "/cricket", "/tennis", "/nba",
                "/nfl", "/rugby", "/golf", "/f1", "/boxing", "/mma"],
    },
    "politics": {
        "themes": ["ELECTION", "USPEC_POLITICS", "LEGISLATION", "GENERAL_GOVERNMENT",
                   "DEMOCRACY", "TAX_POLITICAL_PARTY", "PROTEST", "IMPEACHMENT", "REFERENDUM"],
        "words": ["election", "president", "parliament", "senate", "congress", "minister",
                  "vote", "campaign", "governor", "opposition", "protest", "policy", "lawmakers"],
    },
    "health": {
        "themes": ["GENERAL_HEALTH", "HEALTH_", "MEDICAL", "WB_621_HEALTH", "WB_635_PUBLIC_HEALTH",
                   "TAX_DISEASE", "UNGP_HEALTHCARE", "EPU_CATS_HEALTHCARE"],
        "words": ["health", "hospital", "virus", "outbreak", "disease", "vaccine", "cancer",
                  "doctors", "patients", "medical", "covid", "flu", "cholera", "mpox"],
    },
    "disaster": {
        "themes": ["NATURAL_DISASTER", "MANMADE_DISASTER_", "CRISISLEX_C01", "ENV_FLOOD"],
        "words": ["earthquake", "flood", "hurricane", "typhoon", "cyclone", "wildfire", "storm",
                  "tsunami", "landslide", "volcano", "explosion", "collapse", "crash", "drought"],
    },
    "crime": {
        "themes": ["SOC_GENERALCRIME", "ARREST", "TRIAL", "KILL", "CRIME", "UNGP_CRIME",
                   "WB_2453_ORGANIZED_CRIME", "DRUG", "CORRUPTION", "TAX_FNCACT_POLICE"],
        "words": ["police", "arrested", "murder", "court", "jail", "prison", "fraud", "robbery",
                  "shooting", "stabbing", "charged", "sentenced", "suspect", "trial", "kidnap"],
    },
    "technology": {
        "themes": ["WB_133_INFORMATION_AND_COMMUNICATION", "TECH_", "CYBER", "SCIENCE",
                   "WB_376_INNOVATION", "SPACE"],
        "words": ["tech", "ai", "artificial intelligence", "software", "app", "smartphone",
                  "apple", "google", "microsoft", "openai", "chip", "semiconductor", "cyber",
                  "hack", "robot", "startup", "space", "nasa", "satellite"],
    },
}

# Themes that show up on almost everything; they count for less.
WEAK_THEMES = ("TAX_FNCACT", "MANMADE_DISASTER_IMPLIED", "LEADER", "GENERAL_GOVERNMENT",
               "EPU_POLICY", "TAX_ECON_PRICE")

KEYWORD_RES = {
    cat: re.compile(r"\b(" + "|".join(re.escape(w) for w in cfg["words"]) + r")\b", re.I)
    for cat, cfg in CATEGORIES.items()
}

# GDELT has no sport themes, so sport is also read from the names an article mentions. Only names that are
# clearly sport: "Liverpool" is also a city.
SPORT_NAMES = re.compile(
    r"premier league|champions league|europa league|conference league|la liga|serie a\b|bundesliga|ligue 1|"
    r"fa cup|carabao cup|efl\b|league (?:one|two)\b|world cup|cup of nations|euro 20\d\d|copa |mls\b|major league|"
    r"football league|football club|football association|\bfc\b|\bfifa\b|\buefa\b|manchester united|manchester city|"
    r"man utd|man city|crystal palace|tottenham|aston villa|real madrid|"
    r"\bnfl\b|\bnba\b|\bmlb\b|\bnhl\b|\bncaa\b|super bowl|national hockey league|national basketball|stanley cup|"
    r"grand prix|formula (?:one|1)\b|grand slam|wimbledon|australian open|french open|us open|\batp\b|\bwta\b|"
    r"pga tour|ryder cup|six nations|super rugby|premiership rugby|the ashes|test cricket|cricket board|cricket club|"
    r"big bash|olympic|commonwealth games|\bufc\b|\bwbc\b|heavyweight", re.I)
SPORT_SITE = re.compile(r"(?<!tran)(?<!pas)sport|football|futbol|soccer|cricket|rugby|golf|tennis|hockey|teamtalk|planetf1|arsenalnews|espn", re.I)
# Words that mean something else in a sports story ("Isak's defence", "shooting", "the opposition")
SPORT_TOO = {"military": {"defence", "defense", "war"}, "crime": {"shooting", "court", "charged"},
             "politics": {"opposition", "campaign"}, "technology": {"app"}, "disaster": {"crash", "collapse"}}
TITLE_RE = re.compile(r"<PAGE_TITLE>(.*?)</PAGE_TITLE>", re.S)


def theme_category(theme):
    """The category whose theme prefix matches most specifically (or None)."""
    best, best_len = None, 0
    for cat, cfg in CATEGORIES.items():
        for prefix in cfg["themes"]:
            if theme.startswith(prefix) and len(prefix) > best_len:
                best, best_len = cat, len(prefix)
    return best


def categorise(themes, title, url, names=""):
    scores = {}
    mentions = len(SPORT_NAMES.findall(names))
    sporty = mentions >= 3
    for t in themes:
        cat = theme_category(t)
        if cat:
            weak = t.startswith(WEAK_THEMES) or t.startswith("WB_")
            scores[cat] = scores.get(cat, 0) + (0.3 if weak else 1.0)
    path = urlparse(url).path.lower()
    for cat, cfg in CATEGORIES.items():
        found = set(m.lower() for m in KEYWORD_RES[cat].findall(title))
        hits = len(found - SPORT_TOO.get(cat, set()) if sporty else found)
        bonus = 4.0 * hits + (4.0 if any(seg in path for seg in cfg.get("url", [])) else 0)
        if bonus:
            scores[cat] = scores.get(cat, 0) + bonus
    host = urlparse(url).netloc
    if sporty or SPORT_SITE.search(host):   # a passing mention or two doesn't make it a sports story
        scores["sports"] = (scores.get("sports", 0) + (min(1.5 * mentions, 9) if sporty else 0)
                            + (4 if SPORT_SITE.search(host) else 0))
    if not any(scores.values()):
        return "other"
    return max(scores, key=scores.get)


# --- Location ---------------------------------------------------------------
# GDELT location types: 1 country, 2 US state, 3 US city, 4 world city, 5 world state.
PRECISION_WEIGHT = {"1": 1.0, "2": 1.5, "5": 1.5, "3": 2.0, "4": 2.0}


def pick_location(v2_locations, v1_locations):
    """Pick the most prominent, most precise place an article talks about."""
    candidates = {}
    for block in filter(None, v2_locations.split(";")):
        p = block.split("#")
        if len(p) >= 8 and p[5] and p[6]:
            key = p[7] or p[1]
            c = candidates.setdefault(key, {"name": p[1], "country": p[2], "lat": p[5],
                                            "lon": p[6], "type": p[0], "n": 0})
            c["n"] += 1
    if not candidates:
        for block in filter(None, v1_locations.split(";")):
            p = block.split("#")
            if len(p) >= 7 and p[4] and p[5]:
                key = p[6] or p[1]
                c = candidates.setdefault(key, {"name": p[1], "country": p[2], "lat": p[4],
                                                "lon": p[5], "type": p[0], "n": 0})
                c["n"] += 1
    if not candidates:
        return None
    best = max(candidates.values(), key=lambda c: c["n"] * PRECISION_WEIGHT.get(c["type"], 1.0))
    try:
        best["lat"], best["lon"] = float(best["lat"]), float(best["lon"])
    except ValueError:
        return None
    best["precise"] = best["type"] != "1"
    return best


# --- GDELT ingestion --------------------------------------------------------

def parse_gkg(raw_zip):
    articles = []
    with zipfile.ZipFile(io.BytesIO(raw_zip)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8", "replace")
    for line in text.splitlines():
        f = line.split("\t")
        if len(f) < 27 or f[2] != "1":  # 1 = web news article
            continue
        m = TITLE_RE.search(f[26])
        if not m:
            continue
        title = html.unescape(m.group(1)).strip()
        loc = pick_location(f[10], f[9])
        if not title or not loc:
            continue
        themes = [t for t in f[7].split(";") if t]
        url = f[4]
        articles.append({
            "id": f[0],
            "title": title,
            "url": url,
            "source": f[3],
            "time": datetime.strptime(f[1], "%Y%m%d%H%M%S")
                    .replace(tzinfo=timezone.utc).isoformat(),
            "image": f[18] or None,
            "category": categorise(themes, title, url, f[23]),
            "place": loc["name"],
            "country": loc["country"],
            "lat": loc["lat"],
            "lon": loc["lon"],
            "precise": loc["precise"],
            "tone": float(f[15].split(",")[0]) if f[15] else 0.0,
        })
    return articles


def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "better-map/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def country_names(articles):
    """GDELT country code -> country name, read from city-level place names
    ("Lagos, Lagos, Nigeria" -> NG: Nigeria). Adjectives like "Nigerian" only
    count when no city-level name exists."""
    full, loose = {}, {}
    for a in articles:
        if "," in a["place"]:
            name = a["place"].rsplit(",", 1)[1].strip()
            full.setdefault(a["country"], Counter())[name] += 1
        elif a["country"]:
            loose.setdefault(a["country"], Counter())[a["place"]] += 1
    names = {code: c.most_common(1)[0][0] for code, c in loose.items()}
    names.update({code: c.most_common(1)[0][0] for code, c in full.items()})
    return names


class NewsStore:
    def __init__(self, hours):
        self.hours = hours
        self.batches = {}  # timestamp string -> list of articles
        self.lock = threading.Lock()
        self.last_update = None

    def latest_timestamp(self):
        text = fetch(GDELT_BASE + "lastupdate.txt", timeout=30).decode()
        m = re.search(r"/(\d{14})\.gkg\.csv\.zip", text)
        return datetime.strptime(m.group(1), "%Y%m%d%H%M%S")

    def refresh(self):
        latest = self.latest_timestamp()
        wanted = [(latest - timedelta(minutes=15 * i)).strftime("%Y%m%d%H%M%S")
                  for i in range(int(self.hours * 4))]
        for ts in wanted:
            if ts in self.batches:
                continue
            try:
                arts = parse_gkg(fetch(f"{GDELT_BASE}{ts}.gkg.csv.zip"))
                print(f"[better-map] loaded {ts}: {len(arts)} articles", flush=True)
            except Exception as e:  # GDELT occasionally skips a slot
                print(f"[better-map] skipped {ts}: {e}", flush=True)
                arts = []
            with self.lock:
                self.batches[ts] = arts
        with self.lock:
            for ts in list(self.batches):
                if ts not in wanted:
                    del self.batches[ts]
            self.last_update = datetime.now(timezone.utc).isoformat()

    def articles(self):
        """Every story once, newest first.

        The same wire story is often published by dozens of outlets, so repeats
        (same URL or same headline) are merged and counted in "outlets".
        Country-level places are named after the country ("Chinese" -> "China").
        """
        with self.lock:
            batches = [self.batches[ts] for ts in sorted(self.batches, reverse=True)]
        names = country_names(a for b in batches for a in b)
        by_key, out = {}, []
        for batch in batches:
            for a in batch:
                key = re.sub(r"\W+", " ", a["title"].lower()).strip()
                first = by_key.get(a["url"]) or by_key.get(key)
                if first:
                    first["outlets"] += 1
                    continue
                item = dict(a, outlets=1, country_name=names.get(a["country"], a["country"]))
                if not a["precise"] and a["country"] in names:
                    item["place"] = names[a["country"]]
                if item["image"] and item["image"].startswith("http:"):
                    item["image"] = "https:" + item["image"][5:]
                by_key[a["url"]] = by_key[key] = item
                out.append(item)
        return out

    def run_forever(self):
        while True:
            try:
                self.refresh()
            except Exception as e:
                print(f"[better-map] refresh failed: {e}", flush=True)
            time.sleep(REFRESH_SECONDS)
