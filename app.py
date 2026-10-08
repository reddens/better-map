"""Better Map - world news as dots on a map, filterable by category.

Production (PM2 + gunicorn, see server-setup-v3.sh):
    gunicorn --bind 127.0.0.1:4002 --workers 1 --threads 4 app:app

Local development:
    python3 app.py            # http://localhost:4002

Run with ONE worker: the news cache lives in process memory and is refreshed
by a background thread, so extra workers would each download GDELT separately.
"""
import os
import threading

from flask import Flask, jsonify, request, send_from_directory

from news import CATEGORIES, NewsStore

NEWS_HOURS = float(os.environ.get("NEWS_HOURS", "3"))

app = Flask(__name__, static_folder="static", static_url_path="")
store = NewsStore(NEWS_HOURS)
threading.Thread(target=store.run_forever, daemon=True, name="news-refresh").start()


@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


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
