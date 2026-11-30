(function () {
  "use strict";

  const TZ = "America/Los_Angeles";
  const PAGE = 60;
  const ROW_LIMIT = 15;
  const SAVED_KEY = "sacoutings:saved";

  // Category rail. "topic" is matched against an event's tags.
  const TOPICS = [
    ["", "All", "✨"], ["date-night", "Date night", "💞"], ["family", "Family", "👨‍👩‍👧"], ["free", "Free", "🎁"],
    ["music", "Music", "🎶"], ["arts", "Arts & theater", "🎭"], ["comedy", "Comedy", "😂"],
    ["food-drink", "Food & drink", "🍽️"], ["outdoors", "Outdoors", "🌿"], ["festivals", "Festivals", "🎪"],
    ["markets", "Markets", "🛍️"], ["holiday", "Holiday", "🎄"], ["sports", "Sports", "🏀"],
  ];
  const TOPIC = Object.fromEntries(TOPICS.map(([k, label, emoji]) => [k, { label, emoji }]));
  const EMOJI_ORDER = ["family", "date-night", "music", "arts", "comedy", "food-drink", "outdoors", "festivals", "markets", "holiday", "sports"];

  const $ = (s) => document.querySelector(s);
  const data = window.EVENTS_DATA || { events: [] };
  const events = data.events || [];

  // ---------- dates (all 'YYYY-MM-DD' strings in Pacific time) ----------
  const ymd = (d) => d.toLocaleDateString("en-CA", { timeZone: TZ });
  const today = ymd(new Date());
  const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dow = (s) => new Date(s + "T12:00:00Z").getUTCDay();
  const fmt = (s, opts) => new Date(s + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
  const dayName = (s) => s === today ? "Today" : s === addDays(today, 1) ? "Tomorrow" : fmt(s, { weekday: "short", month: "short", day: "numeric" });
  const fmtTime = (iso) => {
    const [h, m] = iso.slice(11, 16).split(":").map(Number);
    return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h >= 12 ? "pm" : "am"}`;
  };

  function range(when) {
    switch (when) {
      case "today": return [today, today];
      case "tomorrow": { const t = addDays(today, 1); return [t, t]; }
      case "weekend": {
        const d = dow(today);
        if (d === 0) return [today, today];
        if (d === 6) return [today, addDays(today, 1)];
        const fri = addDays(today, 5 - d);
        return [fri, addDays(fri, 2)];
      }
      case "week": return [today, addDays(today, 6)];
      case "month": return [today, addDays(today, 29)];
      case "2weeks": return [today, addDays(today, 13)];
      case "nextdays": return [addDays(today, 1), addDays(today, 7)];
      default: return [today, "9999-12-31"];
    }
  }

  // ---------- saved (hearts), stored only in this browser ----------
  let saved = new Set();
  try { saved = new Set(JSON.parse(localStorage.getItem(SAVED_KEY) || "[]")); } catch (e) { /* private mode */ }
  const persist = () => { try { localStorage.setItem(SAVED_KEY, JSON.stringify([...saved])); } catch (e) { /* ignore */ } };

  // ---------- prepare events ----------
  const norm = (s) => (s || "").toLowerCase();
  const baseline = data.baseline || "";
  const weekAgo = addDays(today, -7);
  const isNewSince = (e, since) => e.first_seen > baseline && e.first_seen >= since;
  events.forEach((e) => {
    e.tags = e.tags || [];
    e._text = norm([e.title, e.venue, e.city, e.description, e.tags.join(" ")].join(" "));
    e._startDay = e.start.slice(0, 10);
    e._endDay = (e.end || e.start).slice(0, 10);
  });

  // ---------- state (kept in the URL hash so views can be shared) ----------
  const DEFAULTS = { topic: "", q: "", when: "", area: "", free: false, new: false, saved: false, title: "" };
  const state = { ...DEFAULTS, shown: PAGE };
  function readHash() {
    Object.assign(state, DEFAULTS, { shown: PAGE });
    const p = new URLSearchParams(location.hash.slice(1));
    state.topic = p.get("topic") || p.get("who") || (p.get("cats") || "").split(",")[0] || "";
    if (!TOPIC[state.topic]) state.topic = "";
    state.q = p.get("q") || "";
    state.when = p.get("when") || "";
    if (state.when === "any") state.when = "";
    state.area = p.get("area") || "";
    state.free = p.get("free") === "1";
    state.new = p.get("new") === "1";
    state.saved = p.get("saved") === "1";
    state.title = p.get("title") || "";
  }
  function writeHash() {
    const p = new URLSearchParams();
    for (const k of ["topic", "q", "when", "area", "title"]) if (state[k]) p.set(k, state[k]);
    for (const k of ["free", "new", "saved"]) if (state[k]) p.set(k, "1");
    const h = p.toString();
    history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
  }
  const isHome = () => !state.topic && !state.q && !state.when && !state.area && !state.free && !state.new && !state.saved;

  // ---------- filtering ----------
  function select(opts) {
    const [from, to] = range(opts.when);
    const words = norm(opts.q).split(/\s+/).filter(Boolean);
    return events.filter((e) => {
      if (e._endDay < from || e._startDay > to) return false;
      if (opts.topic && !e.tags.includes(opts.topic)) return false;
      if (opts.free && !e.tags.includes("free")) return false;
      if (opts.new && !isNewSince(e, weekAgo)) return false;
      if (opts.saved && !saved.has(e.id)) return false;
      if (opts.area && e.city !== opts.area) return false;
      return words.every((w) => e._text.includes(w));
    }).map((e) => {
      const day = e._startDay < from ? from : e._startDay; // ongoing events show on the first day in range
      return { e, day, ongoing: e._startDay < day };
    }).sort((a, b) => (a.day + (a.ongoing ? "1" : "0") + a.e.start.slice(11))
      .localeCompare(b.day + (b.ongoing ? "1" : "0") + b.e.start.slice(11)));
  }
  // For carousels: show each recurring event once (its next occurrence).
  function uniqueTitles(items) {
    const seen = new Set();
    return items.filter(({ e }) => { const k = norm(e.title); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  // ---------- rendering ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");
  const ICON = {
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
    cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M12 13v4M10 15h4"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  };

  function whenText(item, withDay) {
    const e = item.e;
    const multi = e._endDay > e._startDay;
    if (multi && (item.ongoing || e.all_day)) return `Through ${fmt(e._endDay, { month: "short", day: "numeric" })}`;
    let t = e.all_day ? "All day" : fmtTime(e.start);
    if (!e.all_day && e.end && e.end.slice(0, 10) === e._startDay && e.end > e.start && e.source !== "Ticketmaster") t += `–${fmtTime(e.end)}`;
    return withDay ? `${dayName(item.day)} · ${t}` : t;
  }

  function card(item, withDay) {
    const e = item.e;
    const url = safeUrl(e.url);
    const img = safeUrl(e.image);
    const emoji = TOPIC[EMOJI_ORDER.find((t) => e.tags.includes(t))]?.emoji || "📍";
    const where = [e.venue, e.city].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ");
    const free = e.tags.includes("free");
    const price = free ? "Free" : e.cost;
    const isSaved = saved.has(e.id);
    const link = (inner, cls) => url ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="${cls}">${inner}</div>`;
    const badges = [isNewSince(e, addDays(today, -3)) ? '<span class="badge new">New</span>' : "", free ? '<span class="badge">Free</span>' : ""].join("");
    return `<article class="card">
      ${link(`${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span class="ph" aria-hidden="true">${emoji}</span>${badges ? `<span class="badges">${badges}</span>` : ""}`, "media")}
      <div class="info">
        <div class="title-row">
          <h3>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : esc(e.title)}</h3>
          <button type="button" class="icon-btn" data-ics="${esc(e.id)}" aria-label="Add ${esc(e.title)} to calendar" title="Add to calendar">${ICON.cal}</button>
          <button type="button" class="icon-btn" data-save="${esc(e.id)}" aria-pressed="${isSaved}" aria-label="Save ${esc(e.title)}" title="Save">${ICON.heart}</button>
        </div>
        <p class="meta"><strong>${esc(whenText(item, withDay))}</strong>${price ? ` · ${esc(price)}` : ""}</p>
        <p class="meta" title="${esc(e.description || "")}">${esc(where || e.source)}</p>
      </div>
    </article>`;
  }

  // Home: horizontal rows
  const ROWS = [
    { title: "Happening today", sub: () => fmt(today, { weekday: "long", month: "long", day: "numeric" }), opts: { when: "today" } },
    // On Sundays "this weekend" is just today, so look ahead to the week instead.
    dow(today) === 0
      ? { title: "Coming up this week", opts: { when: "nextdays" }, see: { when: "week" } }
      : { title: "This weekend", opts: { when: "weekend" } },
    { title: "Date night ideas", opts: { topic: "date-night", when: "2weeks" }, see: { topic: "date-night", when: "month" } },
    { title: "Family days out", opts: { topic: "family", when: "2weeks" }, see: { topic: "family", when: "month" } },
    { title: "Free things to do", opts: { topic: "free", when: "month" } },
    { title: "Just added", sub: () => "New on Explore 916 this week", opts: { new: true } },
  ];

  function renderHome() {
    const html = ROWS.map((r, i) => {
      const items = uniqueTitles(select({ ...DEFAULTS, ...r.opts })).slice(0, ROW_LIMIT);
      if (!items.length) return "";
      return `<section class="row" data-row="${i}">
        <div class="row-head">
          <h2>${esc(r.title)}</h2>${r.sub ? `<span class="sub">${esc(r.sub())}</span>` : ""}
          <div class="actions">
            <button type="button" class="link" data-see="${i}">See all</button>
            <button type="button" class="arrow" data-dir="-1" aria-label="Scroll ${esc(r.title)} left">${ICON.left}</button>
            <button type="button" class="arrow" data-dir="1" aria-label="Scroll ${esc(r.title)} right">${ICON.right}</button>
          </div>
        </div>
        <div class="track">${items.map((it) => card(it, r.opts.when !== "today")).join("")}</div>
      </section>`;
    }).join("");
    $("#home").innerHTML = html || `<div class="empty"><div class="ico">🌳</div><p>No upcoming events right now — check back tomorrow.</p></div>`;
    document.querySelectorAll("#home .row").forEach(updateArrows);
  }
  function updateArrows(row) {
    const t = row.querySelector(".track");
    const [l, r] = row.querySelectorAll(".arrow");
    if (!t || !l) return;
    l.disabled = t.scrollLeft <= 4;
    r.disabled = t.scrollLeft + t.clientWidth >= t.scrollWidth - 4;
  }

  // List: results grouped by day
  function listTitle() {
    if (state.title) return state.title;
    if (state.saved) return "Saved events";
    if (state.q) return `Results for “${state.q}”`;
    if (state.topic) return TOPIC[state.topic].label;
    const w = $("#when").selectedOptions[0];
    return state.when && w ? w.textContent : "All events";
  }
  function renderList() {
    const list = select(state);
    const shown = list.slice(0, state.shown);
    const out = shown.length ? [`<div class="grid">${shown.map((item) => card(item, true)).join("")}</div>`] : [];
    if (!list.length) {
      out.push(state.saved
        ? `<div class="empty"><div class="ico">🤍</div><p>Nothing saved yet. Tap the heart on any event to keep it here.</p><button type="button" data-reset>Browse events</button></div>`
        : `<div class="empty"><div class="ico">🔍</div><p>No events match those filters.</p><button type="button" data-reset>Clear filters</button></div>`);
    }
    $("#results").innerHTML = out.join("");
    $("#list-title").textContent = listTitle();
    $("#summary").textContent = list.length ? `${list.length} event${list.length === 1 ? "" : "s"}` : "";
    $("#more").hidden = list.length <= state.shown;
  }

  function render() {
    writeHash();
    syncControls();
    const home = isHome();
    $("#home").hidden = !home;
    $("#list").hidden = home;
    if (home) renderHome(); else renderList();
  }

  // ---------- add to calendar (.ics) ----------
  function icsFor(e) {
    const stamp = (iso) => iso.replace(/[-:]/g, "").slice(0, 13) + "00";
    const escI = (s) => String(s || "").replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Explore 916//EN", "BEGIN:VEVENT",
      `UID:${e.id}@explore916`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`];
    if (e.all_day) {
      lines.push(`DTSTART;VALUE=DATE:${e._startDay.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${addDays(e._endDay, 1).replace(/-/g, "")}`);
    } else {
      lines.push(`DTSTART;TZID=${TZ}:${stamp(e.start)}`, `DTEND;TZID=${TZ}:${stamp(e.end && e.end > e.start ? e.end : e.start)}`);
    }
    lines.push(`SUMMARY:${escI(e.title)}`);
    const loc = [e.venue, e.address, e.city].filter(Boolean).join(", ");
    if (loc) lines.push(`LOCATION:${escI(loc)}`);
    if (safeUrl(e.url)) lines.push(`URL:${e.url}`);
    lines.push(`DESCRIPTION:${escI((e.description || "") + (e.url ? "\n" + e.url : ""))}`, "END:VEVENT", "END:VCALENDAR");
    return lines.join("\r\n");
  }
  function downloadIcs(e) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([icsFor(e)], { type: "text/calendar" }));
    a.download = e.title.replace(/[^\w\- ]+/g, "").slice(0, 50).trim() + ".ics";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- controls ----------
  const areas = [...new Set(events.map((e) => e.city).filter(Boolean))].sort();
  $("#area").insertAdjacentHTML("beforeend", areas.map((a) => `<option>${esc(a)}</option>`).join(""));
  $("#cats").innerHTML = TOPICS.map(([k, label, emoji]) =>
    `<button type="button" class="cat" data-topic="${k}" aria-pressed="false"><span class="ico" aria-hidden="true">${emoji}</span>${esc(label)}</button>`).join("");

  function syncControls() {
    document.querySelectorAll(".cat").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.topic === state.topic && (!!state.topic || isHome()))));
    if (document.activeElement !== $("#q")) $("#q").value = state.q;
    $("#when").value = state.when;
    $("#area").value = state.area;
    $("#when").parentElement.classList.toggle("on", !!state.when);
    $("#area").parentElement.classList.toggle("on", !!state.area);
    $("#free").setAttribute("aria-pressed", String(state.free));
    $("#new").setAttribute("aria-pressed", String(state.new));
    $("#saved-btn").setAttribute("aria-pressed", String(state.saved));
    const tab = state.saved ? "saved" : state.q ? "search" : "home";
    document.querySelectorAll(".tabbar [data-tab]").forEach((b) => b.toggleAttribute("aria-current", b.dataset.tab === tab));
    updateSavedCount();
  }
  function updateSavedCount() {
    $("#saved-count").textContent = saved.size;
    const dot = $("#tab-saved-count");
    dot.textContent = saved.size;
    dot.hidden = saved.size === 0;
  }
  const update = (patch) => { Object.assign(state, { title: "" }, patch, { shown: PAGE }); render(); window.scrollTo({ top: 0 }); };
  const reset = () => update({ ...DEFAULTS });

  $("#cats").addEventListener("click", (ev) => {
    const b = ev.target.closest(".cat"); if (!b) return;
    const t = b.dataset.topic;
    update({ topic: t === state.topic ? "" : t });
  });
  let typing;
  $("#q").addEventListener("input", (ev) => { clearTimeout(typing); typing = setTimeout(() => { Object.assign(state, { q: ev.target.value.trim(), title: "", shown: PAGE }); render(); }, 200); });
  $("#when").addEventListener("change", (ev) => update({ when: ev.target.value }));
  $("#area").addEventListener("change", (ev) => update({ area: ev.target.value }));
  $("#free").addEventListener("click", () => update({ free: !state.free }));
  $("#new").addEventListener("click", () => update({ new: !state.new }));
  $("#saved-btn").addEventListener("click", () => update(state.saved ? { ...DEFAULTS } : { ...DEFAULTS, saved: true }));
  $("#clear").addEventListener("click", reset);
  // Phone tab bar
  document.querySelector(".tabbar").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-tab]"); if (!b) return;
    if (b.dataset.tab === "home") reset();
    else if (b.dataset.tab === "saved") update(state.saved ? { ...DEFAULTS } : { ...DEFAULTS, saved: true });
    else { if (state.saved) update({ ...DEFAULTS }); window.scrollTo({ top: 0 }); $("#q").focus(); }
  });
  $("#home-link").addEventListener("click", (ev) => { ev.preventDefault(); reset(); });
  $("#more").addEventListener("click", () => { state.shown += PAGE; renderList(); });

  document.addEventListener("click", (ev) => {
    const ics = ev.target.closest("[data-ics]");
    if (ics) { const e = events.find((x) => x.id === ics.dataset.ics); if (e) downloadIcs(e); return; }
    const sv = ev.target.closest("[data-save]");
    if (sv) {
      const id = sv.dataset.save;
      saved.has(id) ? saved.delete(id) : saved.add(id);
      persist();
      document.querySelectorAll(`[data-save="${CSS.escape(id)}"]`).forEach((b) => b.setAttribute("aria-pressed", String(saved.has(id))));
      updateSavedCount();
      if (state.saved && !saved.has(id)) renderList();
      return;
    }
    if (ev.target.closest("[data-reset]")) { reset(); return; }
    const see = ev.target.closest("[data-see]");
    if (see) { const r = ROWS[+see.dataset.see]; update({ ...DEFAULTS, ...(r.see || r.opts), title: r.title }); return; }
    const arrow = ev.target.closest(".arrow");
    if (arrow) { const t = arrow.closest(".row").querySelector(".track"); t.scrollBy({ left: +arrow.dataset.dir * t.clientWidth * 0.9 }); }
  });
  document.getElementById("home").addEventListener("scroll", (ev) => {
    const row = ev.target.closest && ev.target.closest(".row"); if (row) updateArrows(row);
  }, true);
  window.addEventListener("resize", () => document.querySelectorAll("#home .row").forEach(updateArrows));

  // ---------- footer ----------
  if (data.updated) {
    $("#updated").textContent = `${events.length} upcoming events · last updated ${new Date(data.updated).toLocaleString("en-US",
      { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  }
  $("#sources").textContent = Object.keys(data.source_counts || {}).filter((k) => data.source_counts[k] > 0).join(", ") || "—";

  readHash();
  render();
  window.addEventListener("hashchange", () => { readHash(); render(); });
})();
