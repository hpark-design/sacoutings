# Explore 916 — things to do around Sacramento

Live at **https://explore916.com** (domain registered at Porkbun; DNS points to GitHub Pages).

A free website that collects upcoming events in Sacramento and nearby (Davis, Folsom, Roseville,
and — with a Ticketmaster key — the whole region within 40 miles) and
makes it easy to find **date night** ideas, **family & kids** outings, and **free** events.

- `scraper/fetch_events.py` — pulls events from public calendars, tags them, remembers
  when each one first appeared (for the "NEW" badge), and writes `site/data/`.
  Standard-library Python only; nothing to install.
- `site/` — the website (plain HTML/CSS/JS, no build step).
- `.github/workflows/update-and-deploy.yml` — runs the scraper twice a day and
  publishes the site to GitHub Pages, so new events keep showing up on their own.

## Run it on your computer

```bash
python3 scraper/fetch_events.py
python3 -m http.server 8123 --directory site
```

Then open http://localhost:8123

## Publish it live (free, on GitHub Pages)

1. Create a free account at https://github.com and a new **public** repository
   (e.g. `sacoutings`). Don't add a README.
2. Push this folder to it:
   ```bash
   git remote add origin https://github.com/<your-username>/sacoutings.git
   git push -u origin main
   ```
3. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Actions** tab → "Update events and deploy site" → **Run workflow**.
   When it finishes, the site is live at `https://<your-username>.github.io/sacoutings/`.

From then on it refreshes automatically every morning and afternoon.

### Optional: many more events via Ticketmaster (recommended)

Concerts, Kings games, theater, Disney on Ice, etc. come from the free Ticketmaster
Discovery API.

1. Sign up at https://developer-acct.ticketmaster.com/user/register and copy your
   **Consumer Key**.
2. In your GitHub repo: **Settings → Secrets and variables → Actions → New repository
   secret**. Name: `TICKETMASTER_API_KEY`, value: your key.
3. Run the workflow again.

### Custom domain (set up)

`explore916.com` is set in **Settings → Pages → Custom domain**, with **Enforce HTTPS** on,
and verified under the GitHub account's **Settings → Pages → Verified domains**.
DNS at Porkbun: four `A` records on the bare domain (185.199.108.153, .109.153, .110.153,
.111.153), a `CNAME` for `www` → `hpark-design.github.io`, and the `_github-pages-challenge-hpark-design`
`TXT` verification record. Keep auto-renew on at Porkbun.

## Adding more event sources

Many local organizations use the WordPress "The Events Calendar" plugin. If
`https://<their-site>/wp-json/tribe/events/v1/events` shows JSON, add the site to
`TRIBE_SOURCES` at the top of `scraper/fetch_events.py`. City calendars built on
CivicPlus can be added to `CIVICPLUS_SOURCES` if their
`/RSSFeed.aspx?ModID=58&CID=All-calendar.xml` feed loads.

## Removal requests and good-citizen rules

- **Organizer asks to be removed?** In `scraper/fetch_events.py`, add the source name to
  `BLOCKED_SOURCES` (stops fetching it entirely) or a word from the event's title/link to
  `BLOCKED_EVENT_TEXT` (drops just that event). Commit and push; the next update applies it.
  Requests arrive as GitHub Issues on the repository (linked in the site footer).
- **Before adding a new source**, check its `/robots.txt` and terms of use. Only add it if
  the feed path isn't disallowed and the terms don't forbid automated access.
- Descriptions are trimmed to a short teaser (`TEASER_CHARS`), with "Details" linking to
  the organizer's own page.

## Notes

- GitHub pauses scheduled workflows in repositories with no activity for 60 days; the
  bot's daily data commits normally count as activity, but if updates ever stop, open
  the Actions tab and re-enable the workflow.
- If one source is down, the scraper keeps that source's events from the previous run.
