"""Better Map - world news as dots on a map, filterable by category.

Production (PM2 + gunicorn, see server-setup-v3.sh):
    gunicorn --bind 127.0.0.1:4002 --workers 1 --threads 4 app:app

Local development:
    python3 app.py            # http://localhost:4002

Run with ONE worker: the news cache lives in process memory and is refreshed
by a background thread, so extra workers would each download GDELT separately.
"""
import gzip
import hashlib
import json
import os
import threading

from flask import Flask, Response, jsonify, request

from news import CATEGORIES, NewsStore

NEWS_HOURS = float(os.environ.get("NEWS_HOURS", "3"))

app = Flask(__name__, static_folder="static", static_url_path="")
store = NewsStore(NEWS_HOURS)
threading.Thread(target=store.run_forever, daemon=True, name="news-refresh").start()


# The Pi's upload link is slow, so news is sent gzipped and in two parts: what the map
# needs to draw ("map"), then article links and picture addresses ("links"). Both are
# built once per news update and kept.
_payloads = {}
_payload_lock = threading.Lock()


def payloads():
    with _payload_lock:
        key = (store.last_update, len(store.batches))
        if _payloads.get("key") != key:
            articles = store.articles()
            version = hashlib.sha1(repr((key, [a["id"] for a in articles])).encode()).hexdigest()[:16]
            slim = [{k: v for k, v in a.items() if k not in ("id", "url", "image")}
                    | {"tone": round(a["tone"], 2), "image": bool(a["image"])} for a in articles]
            parts = {
                "map": {"version": version, "updated": store.last_update, "hours": store.hours,
                        "count": len(articles), "articles": slim},
                "links": {"version": version, "links": [[a["url"], a["image"]] for a in articles]},
            }
            bodies = {name: json.dumps(part, separators=(",", ":"), ensure_ascii=False).encode()
                      for name, part in parts.items()}
            _payloads.clear()
            _payloads.update(key=key, version=version, raw=bodies,
                             gz={name: gzip.compress(b, 6) for name, b in bodies.items()})
        return dict(_payloads)


@app.route("/api/news/<any(map, links):part>")
def api_news_part(part):
    p = payloads()
    if f'{p["version"]}-{part}' in request.headers.get("If-None-Match", ""):
        resp = Response(status=304)
    elif "gzip" in request.headers.get("Accept-Encoding", ""):
        resp = Response(p["gz"][part], mimetype="application/json")
        resp.headers["Content-Encoding"] = "gzip"
    else:
        resp = Response(p["raw"][part], mimetype="application/json")
    resp.headers["ETag"] = f'W/"{p["version"]}-{part}"'
    resp.headers["Cache-Control"] = "no-cache"  # keep a copy, but ask if it changed
    resp.headers["Vary"] = "Accept-Encoding"
    return resp


@app.route("/")
def index():
    # Cloudflare tells browsers to keep .js/.css for a year, so their addresses carry the
    # file's modified time: an edited file gets a new address and is fetched again.
    with open(os.path.join(app.static_folder, "index.html"), encoding="utf-8") as f:
        html = f.read()
    for name in ("app.js", "style.css"):
        mtime = int(os.path.getmtime(os.path.join(app.static_folder, name)))
        html = html.replace(f'"{name}"', f'"{name}?v={mtime}"')
    resp = Response(html, mimetype="text/html")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.route("/countries.geojson")
def countries():
    # Country outlines (Natural Earth, public domain). Gzipped here: 165 KB -> 50 KB.
    # Not named .json because Cloudflare blocks those addresses on this site.
    with open(os.path.join(app.static_folder, "countries.geojson"), "rb") as f:
        body = f.read()
    resp = Response(body, mimetype="application/geo+json")
    if "gzip" in request.headers.get("Accept-Encoding", ""):
        resp.set_data(gzip.compress(body, 6))
        resp.headers["Content-Encoding"] = "gzip"
    resp.headers["Cache-Control"] = "public, max-age=86400"
    resp.headers["Vary"] = "Accept-Encoding"
    return resp


@app.route("/api/news")
def api_news():
    articles = store.articles()
    cats = request.args.get("category")
    if cats:
        wanted = set(cats.split(","))
        articles = [a for a in articles if a["category"] in wanted]
    resp = jsonify({"updated": store.last_update, "hours": store.hours,
                    "count": len(articles), "articles": articles})
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/categories")
def api_categories():
    return jsonify(sorted(CATEGORIES) + ["other"])


@app.route("/health")
def health():
    return jsonify({"ok": True, "updated": store.last_update,
                    "articles": len(store.articles())})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "4002")))
