(function () {
  "use strict";

  const TZ = "America/Los_Angeles";
  const PAGE = 60;
  const CATEGORIES = [
    ["free", "Free"], ["music", "Music"], ["arts", "Arts & theater"], ["comedy", "Comedy"],
    ["food-drink", "Food & drink"], ["outdoors", "Outdoors"], ["festivals", "Festivals"],
    ["markets", "Markets"], ["holiday", "Holiday"], ["sports", "Sports"],
  ];
  const TAG_LABEL = Object.fromEntries(CATEGORIES.concat([["date-night", "Date night"], ["family", "Family"]]));
  const EMOJI = { family: "🎈", "date-night": "🍷", music: "🎶", arts: "🎭", comedy: "😂",
    "food-drink": "🍽️", outdoors: "🌿", festivals: "🎪", markets: "🛍️", holiday: "🎄", sports: "🏀" };

  const $ = (s) => document.querySelector(s);
  const data = window.EVENTS_DATA || { events: [] };
  const events = data.events || [];

  // ---------- date helpers (all dates as 'YYYY-MM-DD' strings in Pacific time) ----------
  const ymd = (d) => d.toLocaleDateString("en-CA", { timeZone: TZ });
  const today = ymd(new Date());
  const addDays = (s, n) => {
    const d = new Date(s + "T12:00:00");
    d.setDate(d.getDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const dow = (s) => new Date(s + "T12:00:00").getDay(); // 0 = Sun
  const fmtDay = (s) => {
    const d = new Date(s + "T12:00:00");
    const label = d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    if (s === today) return ["Today", label];
    if (s === addDays(today, 1)) return ["Tomorrow", label];
    return [label, ""];
  };
  const fmtTime = (iso) => {
    const [h, m] = iso.slice(11, 16).split(":").map(Number);
    const ap = h >= 12 ? "pm" : "am";
    const hh = h % 12 || 12;
    return m ? `${hh}:${String(m).padStart(2, "0")}${ap}` : `${hh}${ap}`;
  };
  const shortDate = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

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
      default: return [today, "9999-12-31"];
    }
  }

  // ---------- state (kept in URL hash so filtered views can be shared) ----------
  const state = { who: "all", q: "", when: "week", area: "", free: false, new: false, cats: [], shown: PAGE };
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get("who")) state.who = p.get("who");
    if (p.get("q")) state.q = p.get("q");
    if (p.get("when")) state.when = p.get("when");
    if (p.get("area")) state.area = p.get("area");
    state.free = p.get("free") === "1";
    state.new = p.get("new") === "1";
    state.cats = (p.get("cats") || "").split(",").filter(Boolean);
  }
  function writeHash() {
    const p = new URLSearchParams();
    if (state.who !== "all") p.set("who", state.who);
    if (state.q) p.set("q", state.q);
    if (state.when !== "week") p.set("when", state.when);
    if (state.area) p.set("area", state.area);
    if (state.free) p.set("free", "1");
    if (state.new) p.set("new", "1");
    if (state.cats.length) p.set("cats", state.cats.join(","));
    const h = p.toString();
    history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
  }

  // ---------- filtering ----------
  const norm = (s) => (s || "").toLowerCase();
  events.forEach((e) => {
    e._text = norm([e.title, e.venue, e.city, e.description, (e.tags || []).join(" ")].join(" "));
    e._startDay = e.start.slice(0, 10);
    e._endDay = (e.end || e.start).slice(0, 10);
  });
  const weekAgo = addDays(today, -7);
  const baseline = data.baseline || "";
  const isNewSince = (e, since) => e.first_seen > baseline && e.first_seen >= since;

  function filtered() {
    const [from, to] = range(state.when);
    const words = norm(state.q).split(/\s+/).filter(Boolean);
    return events.filter((e) => {
      if (e._endDay < from || e._startDay > to) return false;
      const tags = e.tags || [];
      if (state.who !== "all" && !tags.includes(state.who)) return false;
      if (state.free && !tags.includes("free")) return false;
      if (state.new && !isNewSince(e, weekAgo)) return false;
      if (state.area && e.city !== state.area) return false;
      if (state.cats.length && !state.cats.some((c) => tags.includes(c))) return false;
      return words.every((w) => e._text.includes(w));
    }).map((e) => {
      // Ongoing / multi-day events are listed on the first day of the window they overlap.
      const day = e._startDay < from ? from : e._startDay;
      return { e, day, ongoing: e._startDay < day };
    }).sort((a, b) => (a.day + (a.ongoing ? "1" : "0") + a.e.start.slice(11)).localeCompare(
      b.day + (b.ongoing ? "1" : "0") + b.e.start.slice(11)));
  }

  // ---------- rendering ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");

  function whenText(item) {
    const e = item.e;
    const multi = e._endDay > e._startDay;
    if (multi && (item.ongoing || e.all_day)) {
      return `${item.ongoing ? "Ongoing" : "Starts today"} · through ${shortDate(e._endDay)}`;
    }
    if (e.all_day) return multi ? `All day · through ${shortDate(e._endDay)}` : "All day";
    let t = fmtTime(e.start);
    if (e.end && e.end.slice(0, 10) === e._startDay && e.end > e.start && e.source !== "Ticketmaster") {
      t += ` – ${fmtTime(e.end)}`;
    }
    return multi ? `${t} · through ${shortDate(e._endDay)}` : t;
  }

  function card(item) {
    const e = item.e;
    const tags = e.tags || [];
    const url = safeUrl(e.url);
    const img = safeUrl(e.image);
    const emoji = EMOJI[tags.find((t) => EMOJI[t])] || "📍";
    const isNew = isNewSince(e, addDays(today, -3));
    const where = [e.venue, e.city].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ");
    const shownTags = tags.filter((t) => t !== "free").slice(0, 4);
    return `<article class="card">
      <div class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span aria-hidden="true">${emoji}</span>
        ${isNew ? '<span class="badge">NEW</span>' : ""}${tags.includes("free") ? '<span class="badge free">FREE</span>' : ""}</div>
      <div class="body">
        <div class="when">${esc(whenText(item))}</div>
        <h3>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : esc(e.title)}</h3>
        ${where ? `<div class="where">📍 ${esc(where)}</div>` : ""}
        ${e.cost && !tags.includes("free") ? `<div class="where">🎟️ ${esc(e.cost)}</div>` : ""}
        ${e.description ? `<p class="desc">${esc(e.description)}</p>` : ""}
        <div class="tags">${shownTags.map((t) => `<span class="tag ${esc(t)}">${esc(TAG_LABEL[t] || t)}</span>`).join("")}</div>
        <div class="actions">
          ${url ? `<a class="primary" href="${esc(url)}" target="_blank" rel="noopener">Details</a>` : ""}
          <button type="button" data-ics="${esc(e.id)}">+ Calendar</button>
          <span class="src">via ${esc(e.source)}</span>
        </div>
      </div>
    </article>`;
  }

  function render() {
    writeHash();
    const list = filtered();
    const shown = list.slice(0, state.shown);
    const out = [];
    let curDay = null;
    shown.forEach((item) => {
      if (item.day !== curDay) {
        if (curDay) out.push("</div></div>");
        curDay = item.day;
        const [a, b] = fmtDay(item.day);
        out.push(`<div class="day"><h2>${esc(a)} ${b ? `<small>${esc(b)}</small>` : ""}</h2><div class="grid">`);
      }
      out.push(card(item));
    });
    if (curDay) out.push("</div></div>");
    if (!list.length) {
      out.push(`<div class="empty"><p>No events match those filters.</p><button type="button" id="reset">Clear filters</button></div>`);
    }
    $("#results").innerHTML = out.join("");
    $("#summary").textContent = list.length
      ? `${list.length} event${list.length === 1 ? "" : "s"} found`
      : "";
    $("#more").hidden = list.length <= state.shown;
    const r = $("#reset");
    if (r) r.onclick = () => {
      Object.assign(state, { who: "all", q: "", when: "any", area: "", free: false, new: false, cats: [], shown: PAGE });
      syncControls(); render();
    };
  }

  // ---------- add to calendar (.ics) ----------
  function icsFor(e) {
    const stamp = (iso) => iso.replace(/[-:]/g, "").slice(0, 13) + "00";
    const escI = (s) => String(s || "").replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SacOutings//EN", "BEGIN:VEVENT",
      `UID:${e.id}@sacoutings`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`];
    if (e.all_day) {
      lines.push(`DTSTART;VALUE=DATE:${e._startDay.replace(/-/g, "")}`);
      lines.push(`DTEND;VALUE=DATE:${addDays(e._endDay, 1).replace(/-/g, "")}`);
    } else {
      lines.push(`DTSTART;TZID=${TZ}:${stamp(e.start)}`);
      lines.push(`DTEND;TZID=${TZ}:${stamp(e.end && e.end > e.start ? e.end : e.start)}`);
    }
    lines.push(`SUMMARY:${escI(e.title)}`);
    const loc = [e.venue, e.address, e.city].filter(Boolean).join(", ");
    if (loc) lines.push(`LOCATION:${escI(loc)}`);
    if (safeUrl(e.url)) lines.push(`URL:${e.url}`);
    lines.push(`DESCRIPTION:${escI((e.description || "").slice(0, 500) + (e.url ? "\n" + e.url : ""))}`);
    lines.push("END:VEVENT", "END:VCALENDAR");
    return lines.join("\r\n");
  }
  $("#results").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-ics]");
    if (!btn) return;
    const e = events.find((x) => x.id === btn.dataset.ics);
    if (!e) return;
    const blob = new Blob([icsFor(e)], { type: "text/calendar" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = e.title.replace(/[^\w\- ]+/g, "").slice(0, 50).trim() + ".ics";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  // ---------- controls ----------
  const areas = [...new Set(events.map((e) => e.city).filter(Boolean))].sort();
  $("#area").insertAdjacentHTML("beforeend", areas.map((a) => `<option>${esc(a)}</option>`).join(""));
  $("#cats").innerHTML = CATEGORIES.filter(([k]) => k !== "free")
    .map(([k, label]) => `<button type="button" class="chip" data-cat="${k}" aria-pressed="false">${esc(label)}</button>`).join("");

  function syncControls() {
    document.querySelectorAll(".who button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.who === state.who)));
    document.querySelectorAll(".chip").forEach((b) => b.setAttribute("aria-pressed", String(state.cats.includes(b.dataset.cat))));
    $("#q").value = state.q; $("#when").value = state.when; $("#area").value = state.area;
    $("#free").checked = state.free; $("#new").checked = state.new;
  }
  const update = (patch) => { Object.assign(state, patch, { shown: PAGE }); syncControls(); render(); };

  document.querySelectorAll(".who button").forEach((b) => b.addEventListener("click", () => update({ who: b.dataset.who })));
  $("#cats").addEventListener("click", (ev) => {
    const b = ev.target.closest(".chip"); if (!b) return;
    const c = b.dataset.cat;
    update({ cats: state.cats.includes(c) ? state.cats.filter((x) => x !== c) : state.cats.concat(c) });
  });
  let t;
  $("#q").addEventListener("input", (ev) => { clearTimeout(t); t = setTimeout(() => update({ q: ev.target.value.trim() }), 180); });
  $("#when").addEventListener("change", (ev) => update({ when: ev.target.value }));
  $("#area").addEventListener("change", (ev) => update({ area: ev.target.value }));
  $("#free").addEventListener("change", (ev) => update({ free: ev.target.checked }));
  $("#new").addEventListener("change", (ev) => update({ new: ev.target.checked }));
  $("#more").addEventListener("click", () => { state.shown += PAGE; render(); });

  // ---------- footer ----------
  if (data.updated) {
    const d = new Date(data.updated);
    $("#updated").textContent = `${events.length} upcoming events · last updated ${d.toLocaleString("en-US",
      { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  }
  $("#sources").textContent = Object.keys(data.source_counts || {}).filter((k) => data.source_counts[k] > 0).join(", ") || "—";

  readHash();
  syncControls();
  render();
  window.addEventListener("hashchange", () => {
    Object.assign(state, { who: "all", q: "", when: "week", area: "", shown: PAGE });
    readHash(); syncControls(); render();
  });
})();
