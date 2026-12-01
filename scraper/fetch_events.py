#!/usr/bin/env python3
"""
Explore 916 (Sacramento events) - aggregator.

Pulls upcoming events from public event feeds around the Sacramento region,
normalizes them, tags them (date night, family, free, ...), remembers when each
event was first seen (so the site can show "New" events), and writes:

    site/data/events.json   (canonical data)
    site/data/events.js     (same data as a script, so the site also works from file://)

Standard library only - no pip install needed.

Optional environment variables:
    TICKETMASTER_API_KEY   free key from https://developer.ticketmaster.com/
                           (adds concerts, sports, theater, family shows)
    DAYS_AHEAD             how far ahead to collect (default 90)
"""

import datetime as dt
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "site", "data")
TZ = ZoneInfo("America/Los_Angeles")
USER_AGENT = "Explore916/1.0 (community events aggregator)"
DAYS_AHEAD = int(os.environ.get("DAYS_AHEAD", "90"))

# Sacramento city center, used for Ticketmaster radius search.
SAC_LATLONG = "38.5816,-121.4944"
SAC_RADIUS_MILES = 40

# ---------------------------------------------------------------------------
# Sources. To add a site that runs "The Events Calendar" WordPress plugin,
# check that https://<site>/wp-json/tribe/events/v1/events returns JSON and
# add it here.
# ---------------------------------------------------------------------------
TRIBE_SOURCES = [
    {"name": "Fairytale Town", "base": "https://www.fairytaletown.org", "default_city": "Sacramento",
     "extra_tags": ["family"], "exclude_tags": ["date-night"]},
    {"name": "Old Sacramento", "base": "https://www.oldsacramento.com", "default_city": "Sacramento"},
    {"name": "Historic Folsom", "base": "https://www.historicfolsom.org", "default_city": "Folsom"},
    {"name": "Downtown Davis", "base": "https://www.davisdowntown.com", "default_city": "Davis"},
    {"name": "Visit Davis", "base": "https://www.visitdavis.org", "default_city": "Davis"},
    {"name": "Sacramento History Museum", "base": "https://www.sachistorymuseum.org", "default_city": "Sacramento"},
    {"name": "Capital Stage", "base": "https://capstage.org", "default_city": "Sacramento",
     "extra_tags": ["arts", "date-night"]},
    # Roseville
    {"name": "Blue Line Arts", "base": "https://www.bluelinearts.org", "default_city": "Roseville"},
    # Only has events during fair week (late June). Skip the livestock judging and
    # sales; keep the crowd events (contests, shows, concerts). robots.txt asks for
    # a 10-second crawl delay between requests.
    {"name": "Placer County Fair", "base": "https://www.placercountyfair.org", "default_city": "Roseville",
     "extra_tags": ["family", "festivals"], "crawl_delay": 10,
     "skip_title": r"\b(swine|sheep|poultry|goats?|rabbits?|cavy|cavies|cattle|beef|dairy|steers?|heifers?|"
                   r"livestock|market animals?|small animals?|large animals?)\b.*\b(show|showmanship|judging|auction|sale)\b"
                   r"|\b(showmanship|judging|auction|weigh-?in|check-?in|technology show)\b"},
]

# CivicPlus city calendars (RSS). Before adding a city, check its /robots.txt:
# only add it if /RSSFeed.aspx is NOT disallowed.
# (Citrus Heights was removed because its robots.txt disallows /RSSFeed.aspx.)
CIVICPLUS_SOURCES = []

# Trumba calendars (public JSON feeds; trumba.com/robots.txt allows all).
#   keep_types: only events whose "Event Type" includes one of these (skips meetings, classes, etc.)
TRUMBA_SOURCES = [
    {"name": "Sac State", "url": "https://www.trumba.com/calendars/sacramento-state-events.json",
     "venue": "Sacramento State", "default_city": "Sacramento",
     "keep_types": {"Concert", "Performance", "Dance", "Movie", "Sporting Event", "Exhibit"},
     "skip_title": r"\b(pop-?up|poster forum|senior show)\b"},
]

# ---------------------------------------------------------------------------
# Opt-outs. If an organizer asks to be removed, add them here and push.
#   BLOCKED_SOURCES:    source names exactly as in the lists above (stops fetching entirely)
#   BLOCKED_EVENT_TEXT: any event whose title or link contains one of these is dropped
# ---------------------------------------------------------------------------
BLOCKED_SOURCES = set()
BLOCKED_EVENT_TEXT = []

# Shown descriptions are kept to a short teaser; the full text stays on the organizer's site.
TEASER_CHARS = 160

# Titles matching this are civic business, not things to do.
SKIP_TITLE_RE = re.compile(
    r"\b(closed|closure|council|commission|committee|board of|board meeting|"
    r"public hearing|study session|agenda|holiday - |office hours|parking pass|"
    r"suite pass|season ticket|gift card|deposit)\b",
    re.I,
)

# ---------------------------------------------------------------------------
# Tagging
# ---------------------------------------------------------------------------
TAG_RULES = {
    "family": r"\b(kids?|family|families|child|children|toddlers?|preschool|storytime|story time|"
              r"puppets?|santa|zoo|teens?|youth|all ages|junior|princess|disney|sesame|paw patrol|"
              r"bluey|circus|magic show|petting|pumpkin patch|egg hunt|carnival|lego|crafts? for|"
              r"science|nutcracker|ice rink|ice skating|train ride|playground|baby|babies|tots?)\b",
    "date-night": r"\b(wine|winery|tasting|comedy|comedian|stand-up|jazz|concert|live music|dinner|"
                  r"cocktails?|ballet|symphony|orchestra|theat(re|er)|opera|paint (and|&) sip|"
                  r"sip (and|&) paint|brewery|brew|speakeasy|romantic|couples?|valentine|salsa|"
                  r"swing dance|dancing|candlelight|acoustic|unplugged|wine walk|art walk|"
                  r"second saturday|musical|broadway|cabaret|burlesque|piano bar|rooftop)\b",
    "music": r"\b(concert|live music|band|jazz|blues|symphony|orchestra|dj|acoustic|choir|"
             r"singer|songwriter|rock|hip hop|country music|bluegrass|mariachi|tour)\b",
    "arts": r"\b(art|arts|gallery|museum|exhibit|exhibition|theat(re|er)|ballet|dance|opera|"
            r"film|movie|screening|poetry|author|book|craft|musical|broadway)\b",
    "comedy": r"\b(comedy|comedian|stand-up|standup|improv|laughs)\b",
    "food-drink": r"\b(food|wine|beer|brew|brewery|tasting|dinner|brunch|cocktails?|farmers.? market|"
                  r"food trucks?|chef|culinary|taste of|crab feed|bbq|barbecue|coffee)\b",
    "outdoors": r"\b(hike|hiking|walk|run|5k|10k|marathon|bike|cycling|park|garden|river|lake|"
                r"kayak|nature|trail|outdoor|bird|camp|star ?gazing|farm)\b",
    "holiday": r"\b(holiday|christmas|santa|tree lighting|hanukkah|chanukah|kwanzaa|new year|"
               r"halloween|thanksgiving|easter|valentine|lunar new year|diwali|winter|"
               r"snow|lights?|nutcracker|ugly sweater|menorah)\b",
    "markets": r"\b(market|farmers.? market|craft fair|makers|bazaar|vendors|flea|swap meet|"
               r"artisan|boutique|pop-?up shop)\b",
    "sports": r"\b(kings|river cats|republic fc|game|vs\.?|basketball|baseball|soccer|football|"
              r"hockey|wrestling|monster jam|rodeo|race|racing|tournament)\b",
    "festivals": r"\b(festival|fest|fair|parade|celebration|block party|street fair)\b",
}
TAG_RES = {k: re.compile(v, re.I) for k, v in TAG_RULES.items()}
FREE_RE = re.compile(r"\b(free|no cost|no charge|complimentary)\b", re.I)
NOT_FREE_RE = re.compile(r"\$\s*[1-9]")


# These tags are only trusted from the title + category names; descriptions are too noisy.
TITLE_ONLY_TAGS = {"date-night", "sports", "music", "outdoors", "holiday", "festivals"}
FREE_WITH_ADMISSION_RE = re.compile(r"free with (paid )?(general )?admission|included with admission", re.I)


def tag_event(ev, extra=(), exclude=()):
    text = " ".join([ev["title"], ev.get("category_text", ""), ev.get("description", "")[:400]])
    title_and_cats = ev["title"] + " " + ev.get("category_text", "")
    tags = set(extra)
    for tag, rx in TAG_RES.items():
        target = title_and_cats if tag in TITLE_ONLY_TAGS else text
        if rx.search(target):
            tags.add(tag)
    cost = (ev.get("cost") or "").strip()
    if FREE_WITH_ADMISSION_RE.search(text):
        cost = cost or "Included with admission"
        ev["cost"] = ev.get("cost") or cost
    if cost and (FREE_RE.search(cost) or cost in ("0", "$0", "$0.00")):
        tags.add("free")
    elif not cost and FREE_RE.search(title_and_cats + " " + ev.get("description", "")[:200]) \
            and not NOT_FREE_RE.search(ev.get("description", "")[:400]):
        tags.add("free")
    # Bars/21+ events are not family events.
    if re.search(r"\b(21\+|21 and over|bar crawl|pub crawl|happy hour)\b", text, re.I):
        tags.discard("family")
        tags.add("date-night")
    if FREE_WITH_ADMISSION_RE.search(text):
        tags.discard("free")
    tags -= set(exclude)
    return sorted(tags)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def log(*a):
    print(*a, file=sys.stderr, flush=True)


def http_get(url, accept="application/json", retries=2):
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = e
            time.sleep(1.5 * (attempt + 1))
    raise last


TAG_STRIP_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def clean_text(s, limit=None):
    if not s:
        return ""
    s = TAG_STRIP_RE.sub(" ", str(s))
    s = html.unescape(s)
    s = WS_RE.sub(" ", s).strip()
    if limit and len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0] + "…"
    return s


def make_id(*parts):
    return hashlib.sha1("|".join(str(p) for p in parts).encode()).hexdigest()[:12]


def iso_local(d):
    """Naive local datetime -> 'YYYY-MM-DDTHH:MM' string."""
    return d.strftime("%Y-%m-%dT%H:%M")


def base_event(**kw):
    ev = {
        "id": "", "title": "", "start": "", "end": "", "all_day": False,
        "venue": "", "address": "", "city": "", "url": "", "image": "",
        "cost": "", "description": "", "source": "", "category_text": "",
    }
    ev.update(kw)
    return ev


# ---------------------------------------------------------------------------
# Source: The Events Calendar (WordPress) REST API
# ---------------------------------------------------------------------------
def fetch_tribe(src, start, end):
    events = []
    params = urllib.parse.urlencode({
        "per_page": 50,
        "start_date": start.strftime("%Y-%m-%d 00:00:00"),
        "end_date": end.strftime("%Y-%m-%d 23:59:59"),
    })
    url = f"{src['base']}/wp-json/tribe/events/v1/events?{params}"
    pages = 0
    skip = re.compile(src["skip_title"], re.I) if src.get("skip_title") else None
    while url and pages < 20:
        if pages and src.get("crawl_delay"):
            time.sleep(src["crawl_delay"])
        data = json.loads(http_get(url))
        pages += 1
        for e in data.get("events", []):
            venue = e.get("venue") if isinstance(e.get("venue"), dict) else {}
            image = e.get("image") if isinstance(e.get("image"), dict) else {}
            cats = ", ".join(c.get("name", "") for c in (e.get("categories") or []) if isinstance(c, dict))
            try:
                s = dt.datetime.strptime(e["start_date"], "%Y-%m-%d %H:%M:%S")
                en = dt.datetime.strptime(e["end_date"], "%Y-%m-%d %H:%M:%S")
            except (KeyError, ValueError):
                continue
            if skip and skip.search(clean_text(e.get("title"))):
                continue
            ev = base_event(
                id=make_id("tribe", src["base"], e.get("id"), e.get("start_date")),
                title=clean_text(e.get("title")),
                start=iso_local(s),
                end=iso_local(en),
                all_day=bool(e.get("all_day")),
                venue=clean_text(venue.get("venue")),
                address=clean_text(venue.get("address")),
                city=clean_text(venue.get("city")) or src.get("default_city", ""),
                url=e.get("url") or e.get("website") or "",
                image=image.get("url", "") if image else "",
                cost=clean_text(e.get("cost")),
                description=clean_text(e.get("description"), 600),
                source=src["name"],
                category_text=cats,
            )
            ev["_extra_tags"] = src.get("extra_tags", [])
            ev["_exclude_tags"] = src.get("exclude_tags", [])
            events.append(ev)
        url = data.get("next_rest_url")
    return events


# ---------------------------------------------------------------------------
# Source: Trumba calendar JSON
# ---------------------------------------------------------------------------
def fetch_trumba(src, start, end):
    events = []
    skip = re.compile(src["skip_title"], re.I) if src.get("skip_title") else None
    for e in json.loads(http_get(src["url"])):
        if str(e.get("canceled")).lower() == "true":
            continue
        fields = {f.get("label"): clean_text(f.get("value")) for f in (e.get("customFields") or []) if isinstance(f, dict)}
        types = {t.strip() for t in fields.get("Event Type", "").split(",")}
        if src.get("keep_types") and not types & src["keep_types"]:
            continue
        title = clean_text(e.get("title"))
        if not title or (skip and skip.search(title)):
            continue
        try:
            s = dt.datetime.strptime(e["startDateTime"][:19], "%Y-%m-%dT%H:%M:%S")
            en = dt.datetime.strptime((e.get("endDateTime") or e["startDateTime"])[:19], "%Y-%m-%dT%H:%M:%S")
        except (KeyError, ValueError):
            continue
        if en.date() < start.date() or s.date() > end.date():
            continue
        image = e.get("eventImage") if isinstance(e.get("eventImage"), dict) else {}
        ev = base_event(
            id=make_id("trumba", src["url"], e.get("eventID"), e.get("startDateTime")),
            title=title,
            start=iso_local(s),
            end=iso_local(en),
            all_day=str(e.get("allDay")).lower() == "true",
            venue=src.get("venue", ""),
            address=clean_text(e.get("location"))[:120],
            city=src.get("default_city", ""),
            url=e.get("permaLinkUrl") or "",
            image=image.get("url", "") if image else "",
            cost=fields.get("Cost", "")[:60],
            description=clean_text(e.get("description"), 600),
            source=src["name"],
            category_text=", ".join(sorted(types)),
        )
        ev["_extra_tags"] = src.get("extra_tags", [])
        ev["_exclude_tags"] = src.get("exclude_tags", [])
        events.append(ev)
    return events


# ---------------------------------------------------------------------------
# Source: CivicPlus city calendar RSS
# ---------------------------------------------------------------------------
def _parse_civic_date(s):
    s = s.strip()
    for fmt in ("%B %d, %Y", "%b %d, %Y"):
        try:
            return dt.datetime.strptime(s, fmt)
        except ValueError:
            pass
    return None


def _parse_civic_time(s):
    s = s.strip().upper().replace(".", "")
    for fmt in ("%I:%M %p", "%I %p"):
        try:
            return dt.datetime.strptime(s, fmt).time()
        except ValueError:
            pass
    return None


def fetch_civicplus(src, start, end):
    url = f"{src['base']}/RSSFeed.aspx?ModID=58&CID=All-calendar.xml"
    root = ET.fromstring(http_get(url, accept="application/rss+xml, text/xml"))
    events = []
    for item in root.iter("item"):
        fields = {}
        for child in item:
            tag = child.tag.split("}")[-1]
            fields[tag] = (child.text or "").strip()
        dates = [d for d in re.split(r"\s+-\s+", fields.get("EventDates", "")) if d.strip()]
        if not dates:
            continue
        d0 = _parse_civic_date(dates[0])
        d1 = _parse_civic_date(dates[-1]) or d0
        if not d0:
            continue
        times = [t for t in re.split(r"\s+-\s+", fields.get("EventTimes", "")) if t.strip()]
        t0 = _parse_civic_time(times[0]) if times else None
        t1 = _parse_civic_time(times[-1]) if len(times) > 1 else None
        all_day = not t0 or (t0 == dt.time(0, 0) and (t1 is None or t1 >= dt.time(23, 59)))
        s = dt.datetime.combine(d0.date(), t0 or dt.time(0, 0))
        en = dt.datetime.combine(d1.date(), t1 or dt.time(23, 59))
        loc = clean_text(fields.get("Location", ""))
        events.append(base_event(
            id=make_id("civic", src["base"], fields.get("link"), dates[0]),
            title=clean_text(fields.get("title")),
            start=iso_local(s), end=iso_local(en), all_day=all_day,
            venue=loc.split(",")[0] if loc and not loc.startswith(src["default_city"]) else "",
            address=loc,
            city=src["default_city"],
            url=fields.get("link", ""),
            description=clean_text(re.sub(r"(?i)<strong>Event (date|time):?\s*</strong>[^<]*<br>", " ",
                                          html.unescape(fields.get("description", ""))), 600),
            source=src["name"],
        ))
    return events


# ---------------------------------------------------------------------------
# Source: Ticketmaster Discovery API (optional, needs free API key)
# ---------------------------------------------------------------------------
def fetch_ticketmaster(start, end):
    key = os.environ.get("TICKETMASTER_API_KEY", "").strip()
    if not key:
        log("  (skipped: TICKETMASTER_API_KEY not set)")
        return []
    events = []
    start_utc = start.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    end_utc = end.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for page in range(5):  # Discovery API allows up to 1000 results (size*page)
        params = urllib.parse.urlencode({
            "apikey": key, "latlong": SAC_LATLONG, "radius": SAC_RADIUS_MILES, "unit": "miles",
            "startDateTime": start_utc, "endDateTime": end_utc,
            "size": 199, "page": page, "sort": "date,asc", "locale": "*",
        })
        data = json.loads(http_get(f"https://app.ticketmaster.com/discovery/v2/events.json?{params}"))
        items = data.get("_embedded", {}).get("events", [])
        for e in items:
            dates = e.get("dates", {}).get("start", {})
            if not dates.get("localDate"):
                continue
            t = dates.get("localTime") or "00:00:00"
            s = dt.datetime.strptime(f"{dates['localDate']} {t[:8]}", "%Y-%m-%d %H:%M:%S")
            venue = (e.get("_embedded", {}).get("venues") or [{}])[0]
            cls = (e.get("classifications") or [{}])[0]
            cat_parts = [cls.get(k, {}).get("name", "") for k in ("segment", "genre", "subGenre")]
            cats = ", ".join(p for p in cat_parts if p and p != "Undefined")
            imgs = sorted(e.get("images") or [], key=lambda i: abs((i.get("width") or 0) - 640))
            prices = e.get("priceRanges") or []
            cost = ""
            if prices:
                lo, hi = prices[0].get("min"), prices[0].get("max")
                if lo is not None:
                    cost = f"${lo:,.0f}" + (f"–${hi:,.0f}" if hi and hi != lo else "")
            ev = base_event(
                id=make_id("tm", e.get("id")),
                title=clean_text(e.get("name")),
                start=iso_local(s),
                end=iso_local(s + dt.timedelta(hours=2, minutes=30)),
                all_day=bool(dates.get("dateTBD") or dates.get("noSpecificTime")),
                venue=clean_text(venue.get("name")),
                address=clean_text((venue.get("address") or {}).get("line1")),
                city=clean_text((venue.get("city") or {}).get("name")),
                url=e.get("url", ""),
                image=imgs[0]["url"] if imgs else "",
                cost=cost,
                description=clean_text(e.get("info") or e.get("pleaseNote") or "", 600),
                source="Ticketmaster",
                category_text=cats,
            )
            seg = (cls.get("segment") or {}).get("name", "")
            extra = []
            if seg == "Family":
                extra.append("family")
            if seg == "Sports":
                extra.append("sports")
            if seg in ("Music", "Arts & Theatre"):
                extra.append("date-night")
            ev["_extra_tags"] = extra
            events.append(ev)
        total_pages = data.get("page", {}).get("totalPages", 0)
        if page + 1 >= total_pages:
            break
        time.sleep(0.3)  # stay well under 5 req/sec rate limit
    return events


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def load_previous():
    path = os.path.join(DATA_DIR, "events.json")
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def dedupe(events):
    """Same start time and one title is a prefix of the other = same event listed twice
    (e.g. 'Davis Farmers Market' vs 'Davis Farmers Market – Every Saturday 8am-1pm')."""
    by_slot = {}
    out = []
    for ev in events:
        norm = re.sub(r"[^a-z0-9]", "", ev["title"].lower())
        slot = by_slot.setdefault(ev["start"], [])
        dup = next((k for n, k in slot if n and norm and (n.startswith(norm) or norm.startswith(n))), None)
        if dup:
            if not dup["image"] and ev["image"]:
                dup["image"] = ev["image"]
            if len(ev["description"]) > len(dup["description"]):
                dup["description"] = ev["description"]
            dup["tags"] = sorted(set(dup["tags"]) | set(ev["tags"]))
            if len(ev["title"]) < len(dup["title"]):
                dup["title"] = ev["title"]
            continue
        slot.append((norm, ev))
        out.append(ev)
    return out


def teaser(text, limit=TEASER_CHARS):
    """First sentence (or two short ones) of a description, at most `limit` characters."""
    text = (text or "").strip()
    if len(text) <= limit:
        return text
    out = ""
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        if len(out) + len(sentence) + 1 > limit:
            break
        out = (out + " " + sentence).strip()
    if not out:
        out = text[:limit].rsplit(" ", 1)[0].rstrip(",;:-–") + "…"
    return out


def main():
    now = dt.datetime.now(TZ)
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    horizon = today + dt.timedelta(days=DAYS_AHEAD)

    previous = load_previous()
    first_seen = {e["id"]: e.get("first_seen") for e in previous.get("events", []) if e.get("id")}
    prev_source_counts = previous.get("source_counts", {})

    jobs = [(s["name"], lambda s=s: fetch_tribe(s, today, horizon)) for s in TRIBE_SOURCES]
    jobs += [(s["name"], lambda s=s: fetch_civicplus(s, today, horizon)) for s in CIVICPLUS_SOURCES]
    jobs += [(s["name"], lambda s=s: fetch_trumba(s, today, horizon)) for s in TRUMBA_SOURCES]
    jobs.append(("Ticketmaster", lambda: fetch_ticketmaster(now, horizon)))
    jobs = [(name, job) for name, job in jobs if name not in BLOCKED_SOURCES]
    known_sources = {name for name, _ in jobs}

    all_events, source_counts, failures = [], {}, []
    for name, job in jobs:
        log(f"Fetching {name}...")
        try:
            got = job()
            log(f"  {len(got)} events")
            source_counts[name] = len(got)
            all_events.extend(got)
        except Exception as e:  # one broken source must not break the whole run
            log(f"  FAILED: {e!r}")
            failures.append(name)

    # If a source failed this run, keep its still-upcoming events from last time.
    if failures:
        for ev in previous.get("events", []):
            if ev.get("source") in failures:
                all_events.append(ev)
                source_counts[ev["source"]] = source_counts.get(ev["source"], 0) + 1

    today_str = today.strftime("%Y-%m-%d")
    out = []
    for ev in all_events:
        if not ev["title"] or SKIP_TITLE_RE.search(ev["title"]):
            continue
        # Drop removed/blocked sources (also clears their old events from previous runs).
        if ev.get("source") not in known_sources:
            continue
        haystack = (ev["title"] + " " + ev.get("url", "")).lower()
        if any(b.lower() in haystack for b in BLOCKED_EVENT_TEXT):
            continue
        # Drop events that already ended, or start past the horizon.
        if (ev["end"] or ev["start"])[:10] < today_str or ev["start"][:10] > horizon.strftime("%Y-%m-%d"):
            continue
        extra = ev.pop("_extra_tags", None)
        exclude = ev.pop("_exclude_tags", [])
        if "tags" not in ev or extra is not None:
            ev["tags"] = tag_event(ev, extra or [], exclude)
        ev["first_seen"] = first_seen.get(ev["id"]) or ev.get("first_seen") or today_str
        out.append(ev)

    out = dedupe(out)
    for ev in out:
        ev.pop("category_text", None)
        ev["description"] = teaser(ev["description"])
    out.sort(key=lambda e: (e["start"], e["title"]))

    if not out and previous.get("events"):
        log("No events fetched at all - keeping previous data untouched.")
        return 1

    payload = {
        "updated": now.isoformat(timespec="minutes"),
        # Events seen on the very first run aren't "new" - they were just there already.
        "baseline": previous.get("baseline") or today_str,
        "count": len(out),
        "source_counts": source_counts or prev_source_counts,
        "failed_sources": failures,
        "events": out,
    }
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(os.path.join(DATA_DIR, "events.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    with open(os.path.join(DATA_DIR, "events.js"), "w", encoding="utf-8") as f:
        f.write("window.EVENTS_DATA = ")
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    new_today = sum(1 for e in out if e["first_seen"] == today_str)
    log(f"\nWrote {len(out)} events ({new_today} new today). Failed sources: {failures or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
