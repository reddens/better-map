# Better Map — map.cyriloaks.com

A world map that shows recent news stories as coloured dots on OpenStreetMap, by category
(Military, Politics, Economy, Finance, Work & Jobs, Health, Disasters, Crime, Technology,
Sports, Other).

- **Big picture** (default view): each country is coloured and labelled by the topic that takes a
  clearly bigger share of its news than of the world's. It measures news coverage, not real-world
  rates. Click a country, or switch to **Stories**, for the individual stories.
- Nearby stories merge into clusters when zoomed out: a ring split by category with the
  story count. Hover a cluster for a summary, click to zoom in.
- Hover a dot for a card with the picture and headline; click it for every story there.
- Category chips over the map: click to turn one on/off, double-click to show only it.
- Filters: search, time (30 min / 1 h / all), mood (GDELT tone), country, widely covered
  (3+ outlets), with a picture, city-level only. Filters are kept in the URL, so a
  filtered view can be shared.
- The same story from many outlets is shown once, with the number of outlets.

News comes from the [GDELT Project](https://www.gdeltproject.org/), which publishes
geolocated world news every 15 minutes. It's free and needs no API key.

## Stack

- **Backend:** Flask (`app.py`) plus GDELT ingestion and categorisation (`news.py`)
- **Frontend:** static Leaflet + Leaflet.markercluster map in `static/`, OpenStreetMap tiles (no key)
- **Deployment:** PM2 → gunicorn on `127.0.0.1:4002` → Apache vhost → Cloudflare,
  configured by `server-setup-v3.sh` (`setup_better_map`)

## Local development

    python3 -m venv venv && venv/bin/pip install -r requirements.txt
    venv/bin/python app.py                 # http://localhost:4002

## Production

    gunicorn --bind 127.0.0.1:4002 --workers 1 --threads 4 app:app

Keep it to **one worker**. The news cache lives in memory and a background thread
refreshes it, so extra workers would each download GDELT separately.

Environment variables:

| Variable     | Default | Meaning                                             |
|--------------|---------|-----------------------------------------------------|
| `NEWS_HOURS` | `3`     | Hours of news to keep (~25 MB download per hour)    |
| `PORT`       | `4002`  | Port for `python app.py` (dev only)                 |

## API

- `GET /api/news`: all stories (`?category=sports,finance` to filter)
- `GET /api/categories`: list of category keys
- `GET /health`: status and article count

To tune the categories, edit the `CATEGORIES` dict at the top of `news.py`.
