# Better Map — map.cyriloaks.com

A world map that shows recent news stories as coloured dots, filterable by category
(Military, Economy, Finance, Work & Jobs, Sports, Politics, Health, Disasters, Crime,
Technology, Other).

News comes from the [GDELT Project](https://www.gdeltproject.org/), which publishes
geolocated world news every 15 minutes. It's free and needs no API key.

## Stack

- **Backend:** Flask (`app.py`) plus GDELT ingestion and categorisation (`news.py`)
- **Frontend:** static Leaflet map in `static/`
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
