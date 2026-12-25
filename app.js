"use strict";
const $ = (s) => document.querySelector(s),
  root = $("#app"),
  dialog = $("#dialog");
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll(">", "&gt;");
const uid = () => crypto.randomUUID(),
  enc = new TextEncoder(),
  random = (n) => crypto.getRandomValues(new Uint8Array(n));
let records = new Map(),
  vault,
  key,
  account,
  release,
  undo,
  selected,
  page = "Today",
  date = todayStr(),
  term = "",
  limit = 50,
  filter = "14 days",
  timer,
  flash,
  pending = Promise.resolve();
function notice(s) {
  const t = $("#toast");
  t.textContent = s;
  t.hidden = false;
  clearTimeout(flash);
  flash = setTimeout(() => (t.hidden = true), 4500);
}
function issue(e) {
  if (e.name !== "Error") console.error(e.name);
  const s =
    e.name === "Error"
      ? e.message
      : "Operation failed. Check storage, password and file integrity.";
  if (dialog.open) $("#error").textContent = s;
  else notice(s);
}
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
async function derive(password, salt) {
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function seal(k, obj, id) {
  const iv = random(12);
  return {
    iv,
    bytes: new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: enc.encode(id) },
        k,
        enc.encode(JSON.stringify(obj)),
      ),
    ),
  };
}
async function unseal(k, { iv, bytes }, id) {
  return JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: enc.encode(id) },
        k,
        bytes,
      ),
    ),
  );
}
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function write(rows, replace = false) {
  return new Promise((ok, fail) => {
    const tx = vault.transaction("rows", "readwrite"),
      store = tx.objectStore("rows");
    tx.oncomplete = ok;
    tx.onabort = () => fail(tx.error || Error("Save failed"));
    try {
      if (replace) store.clear();
      for (const [id, value] of rows)
        value ? store.put(value, id) : store.delete(id);
    } catch (e) {
      tx.abort();
      fail(e);
    }
  });
}
async function login(form, create) {
  const name = form.user.value.trim().toLowerCase(),
    pass = form.password.value;
  check(
    name && (!create || pass.length >= 12),
    "Use a username and a password of at least 12 characters.",
  );
  check(
    crypto.subtle && navigator.locks,
    "Open on localhost or HTTPS in a modern browser.",
  );
  await new Promise((ok, fail) =>
    navigator.locks
      .request("dental3-" + name, { ifAvailable: true }, (lock) => {
        if (!lock)
          return fail(Error("Lock the other tab before opening this account."));
        return new Promise((done) => {
          release = done;
          ok();
        });
      })
      .catch(fail),
  );
  try {
    const req = indexedDB.open("dental3-" + name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("rows");
    vault = await request(req);
    const store = vault.transaction("rows").objectStore("rows");
    const [ids, values] = await Promise.all([
      request(store.getAllKeys()),
      request(store.getAll()),
    ]);
    let meta = values[ids.indexOf("meta")];
    if (create) {
      check(!ids.length, "Account already exists. Choose Unlock.");
      const salt = random(16);
      key = await derive(pass, salt);
      meta = { salt, ...(await seal(key, name, "meta")) };
      await write([["meta", meta]]);
    } else {
      check(
        meta,
        "Account unavailable here. Check the address, browser profile and username. For v2, create a new account and restore your backup.",
      );
      key = await derive(pass, meta.salt);
      check((await unseal(key, meta, "meta")) === name, "Incorrect account.");
      const pairs = await Promise.all(
        ids.map(async (id, i) =>
          id === "meta" ? null : [id, await unseal(key, values[i], id)],
        ),
      );
      records = new Map(pairs.filter(Boolean));
      sorted = undefined;
    }
    account = meta;
    resetTimer();
    render();
  } catch (e) {
    vault?.close();
    release();
    key = null;
    throw e;
  }
}
let deadline = 0;
document.addEventListener("visibilitychange", () => {
  if (account && Date.now() >= deadline) lock();
});
dialog.addEventListener("cancel", (e) => {
  if (dialog.inert) e.preventDefault();
});
function resetTimer() {
  if (account) {
    deadline = Date.now() + 600000;
    clearTimeout(timer);
    timer = setTimeout(lock, 600000);
  }
}
for (const event of ["keydown", "pointerdown", "input", "wheel"])
  document.addEventListener(event, resetTimer);
function lock() {
  root.replaceChildren();
  dialog.close();
  dialog.replaceChildren();
  $("#toast").hidden = true;
  pending.finally(() => location.reload());
}
function queue(fn) {
  const result = pending.then(fn);
  pending = result.catch(issue);
  return result;
}
async function save(p, remember = true) {
  const old = records.get(p.id);
  await write([[p.id, await seal(key, p, p.id)]]);
  if (remember) undo = { id: p.id, old };
  else undo = undefined;
  records.set(p.id, p);
  sorted = undefined;
}
async function replace(next) {
  const rows = await Promise.all(
    [...next].map(async ([id, p]) => [id, await seal(key, p, id)]),
  );
  await write([["meta", account], ...rows], true);
  undo = { all: records };
  records = next;
  sorted = undefined;
  selected = null;
}
async function revert() {
  if (!undo) return;
  const { all, id, old } = undo;
  if (all) await replace(all);
  else if (old) {
    await save(old, false);
    if (old.deleted) selected = null;
  } else {
    await write([[id, null]]);
    records.delete(id);
    sorted = undefined;
    selected = null;
  }
  undo = null;
  render();
  notice("Change undone");
}
const empty = (patientId) => ({
  id: uid(),
  patientId,
  notes: "",
  alerts: "",
  phone: "",
  items: [],
});
function legacy(data) {
  const db = sanitizeData(data),
    byId = new Map(
      db.patients.map((p) => [p.id, { ...empty(p.patientId), notes: p.notes }]),
    );
  for (const [type, rows] of [
    ["Treatment", db.treatments],
    ["Recall", db.recalls],
  ])
    for (const r of rows)
      byId.get(r.patientId).items.push({ ...r, id: uid(), type });
  return [...byId.values()];
}
const encode64 = (a) => {
  let b = "";
  for (let i = 0; i < a.length; i += 8192)
    b += String.fromCharCode(...a.subarray(i, i + 8192));
  return btoa(b);
};
const decode64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function backup(password) {
  const salt = random(16),
    box = await seal(
      await derive(password, salt),
      [...records.values()],
      "backup3",
    );
  const a = document.createElement("a");
  a.download = "Midnight-" + todayStr() + ".json";
  a.href = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify({
          version: 3,
          salt: encode64(salt),
          iv: encode64(box.iv),
          bytes: encode64(box.bytes),
        }),
      ],
      { type: "application/json" },
    ),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function restore(file, password) {
  const obj = JSON.parse(await file.text());
  const list =
    obj.version === 3
      ? await unseal(
          await derive(password, decode64(obj.salt)),
          { iv: decode64(obj.iv), bytes: decode64(obj.bytes) },
          "backup3",
        )
      : legacy(obj.data ?? obj);
  const next = new Map(list.map((p) => [p.id, p]));
  check(
    next.size === list.length &&
      list.every(
        (p) =>
          valid(p.id) &&
          Array.isArray(p.items) &&
          p.items.every((i) => valid(i.id)),
      ),
    "Invalid records.",
  );
  if (
    !confirm(
      "Replace all records with " +
        list.length +
        " patients including archived records? Export a backup first. Undo is available until the next edit or lock.",
    )
  )
    return;
  await replace(next);
  page = "Patients";
  term = "";
  notice("Backup restored");
}
const valid = (id) => /^[0-9a-f-]{36}$/.test(id);
const btn = (label, action, id = "", cls = "") =>
  `<button class="${cls}" data-act="${action}" data-id="${id}">${label}</button>`;
const primary = (label, action, id) => btn(label, action, id, "primary");
const field = (label, name, value = "", type = "text", attrs = "required") =>
  `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
const area = (label, name, value) =>
  `<label>${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
const select = (label, name, options, current) =>
  `<label>${label}<select name="${name}">${options.map((x) => `<option value="${x}" ${x == current ? "selected" : ""}>${x}</option>`).join("")}</select></label>`;
function modal(title, body, submit, run) {
  dialog.innerHTML = `<form><h2>${title}</h2>${body}<p role="alert" id="error"></p><footer><button type="button" data-act="cancel">Cancel</button><button class="primary">${submit}</button></footer></form>`;
  dialog.showModal();
  dialog.querySelector("form").onsubmit = (e) => {
    e.preventDefault();
    const f = e.target,
      d = Object.fromEntries(new FormData(f));
    dialog.inert = true;
    queue(async () => {
      await run(d);
      dialog.close();
      dialog.replaceChildren();
      render();
    })
      .catch(() => {})
      .finally(() => (dialog.inert = false));
  };
}
const active = () => [...records.values()].filter((p) => !p.deleted);
const patient = () => records.get(selected);
function editPatient(p = empty("")) {
  modal(
    p.patientId ? "Patient details" : "New patient",
    field(
      "Patient ID",
      "patientId",
      p.patientId,
      "text",
      'required maxlength="100"',
    ) +
      field(
        "Phone number (optional)",
        "phone",
        p.phone,
        "tel",
        'maxlength="50"',
      ) +
      area(
        "Medical alerts · allergies, medications, conditions",
        "alerts",
        p.alerts,
      ),
    "Save patient",
    async (d) => {
      d.patientId = d.patientId.trim();
      check(
        d.patientId &&
          ![...records.values()].some(
            (x) => x.id !== p.id && !collator.compare(x.patientId, d.patientId),
          ),
        "Enter a unique patient ID. Check the recycle bin too.",
      );
      await save({ ...p, ...d });
      previous = null;
      timeline = "All";
      window.scrollTo(0, 0);
      selected = p.id;
      page = "Patients";
      term = "";
    },
  );
}
const types = ["Treatment", "Recall", "Visit"];
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function conflict(a, b) {
  if (
    a.type !== "Visit" ||
    b.type !== "Visit" ||
    a.id === b.id ||
    a.date !== b.date ||
    [a.status, b.status].includes("Cancelled")
  )
    return false;
  return (
    minutes(a.time) < minutes(b.time) + Number(b.duration) &&
    minutes(b.time) < minutes(a.time) + Number(a.duration)
  );
}
function editItem(type, i = {}, p = patient()) {
  let body = "";
  if (type === "Treatment")
    body =
      field("Treatment", "treatment", i.treatment) +
      field("Tooth / area", "tooth", i.tooth, "text", "") +
      select("Priority", "priority", PRIORITIES, i.priority || "Medium") +
      select("Status", "status", TREATMENT_STATUSES, i.status) +
      field("Treatment date", "date", i.date || todayStr(), "date") +
      area("Notes", "notes", i.notes);
  if (type === "Recall")
    body =
      select("Recall type", "recallType", RECALL_TYPES, i.recallType) +
      field("Last visit", "lastVisit", i.lastVisit || todayStr(), "date") +
      select(
        "Interval in months",
        "intervalMonths",
        RECALL_INTERVALS,
        i.intervalMonths ?? 6,
      ) +
      field(
        "Due date",
        "nextDue",
        i.nextDue || addMonths(todayStr(), 6),
        "date",
      ) +
      select("Status", "status", RECALL_STATUSES, i.status);
  if (type === "Visit")
    body =
      field("Reason", "reason", i.reason || "Follow-up") +
      field("Visit date", "date", i.date || date, "date") +
      field("Start", "time", i.time || "09:00", "time") +
      field(
        "Minutes",
        "duration",
        i.duration || 30,
        "number",
        'min="1" max="720" required',
      ) +
      select(
        "Status",
        "status",
        ["Booked", "Completed", "Cancelled", "No show"],
        i.status,
      );
  modal(
    (i.id ? "Edit " : "New ") + type.toLowerCase() + " · " + esc(p.patientId),
    body,
    "Save",
    async (d) => {
      const item = { ...d, type, id: i.id || uid() };
      check(parseDate(item.date || item.nextDue), "Choose a valid date.");
      if (type === "Visit") {
        check(
          minutes(item.time) + Number(item.duration) <= 1440,
          "Visit must end by midnight.",
        );
        check(
          !active().some((x) =>
            x.items.some((j) => !j.deleted && conflict(item, j)),
          ),
          "This time overlaps another visit. Choose a different slot.",
        );
      }
      const current = records.get(p.id);
      await save({
        ...current,
        items: [item, ...current.items.filter((j) => j.id !== i.id)],
      });
      if (type === "Visit" && page === "Calendar") date = item.date;
      if (patient()) timeline = "All";
      if (type === "Recall" && page === "Recalls") filter = "All open";
      if (!matchMedia("(max-width:760px)").matches) notice(type + " saved");
      if (
        type === "Treatment" &&
        item.status === "Completed" &&
        i.status !== "Completed" &&
        confirm("Treatment saved. Book a follow-up now?")
      )
        setTimeout(
          () => editItem("Visit", { date: todayStr() }, records.get(p.id)),
          0,
        );
    },
  );
  if (type === "Recall") {
    const f = dialog.querySelector("form").elements;
    f.lastVisit.onchange = f.intervalMonths.onchange = () =>
      (f.nextDue.value = addMonths(f.lastVisit.value, +f.intervalMonths.value));
  }
}
const views = [
  "Today",
  "Patients",
  "Calendar",
  "Recalls",
  "Recycle bin",
];
const paths = [
  "M3 10 12 3l9 7v11h-7v-7h-4v7H3Z",
  "M16 21v-2a6 6 0 0 0-6-6H8a6 6 0 0 0-6 6v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4q6 4 0 7m1 3q4 1 4 7",
  "M4 5h16v16H4Z M4 10h16 M8 3v4 M16 3v4",
  "M4 11a8 8 0 1 1 2 7 M4 5v6h6 M12 8v5l3 2",
];
const icon = (n) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[n]}"/></svg>`;
let previous = null,
  timeline = "All";
const stamp = (i) => i.nextDue || i.date || "";
const title = (i) => i.treatment || i.recallType || i.reason || i.type;
const urgent = (i) =>
  i.type === "Treatment" &&
  i.priority === "High" &&
  !["Completed", "Referred"].includes(i.status);
const openRecall = (i) => i.type === "Recall" && !CLOSED_STATUSES.has(i.status);
const tag = (s, c = "") => `<span class="tag ${c}">${esc(s)}</span>`;
const blank = (s) => `<p class="empty">${s}</p>`;
const alertBox = (p) =>
  p.alerts
    ? `<p class="alert"><strong>Medical alerts</strong> · ${esc(p.alerts)}</p>`
    : "";
function row(p, i, detail = false) {
  const days = daysUntil(i.nextDue),
    late = openRecall(i) && days !== null && days < 0;
  const attrs = i.deleted ? "" : `data-entry="${esc(p.id + i.id)}" tabindex="0" title="Double-click, tap or press Enter to edit"`;
  return `<article ${attrs}><div>${detail ? "" : btn(esc(p.patientId), "open", p.id, "link")} <strong>${esc(title(i))}</strong> ${i.tooth ? " · " + esc(i.tooth) : ""}
 <small>${esc(stamp(i) || "Date unavailable")} ${i.time ? esc(i.time + " · " + i.duration + " min") : ""} ${late ? " · " + -days + " days overdue" : ""}</small>${detail && i.notes ? `<p>${esc(i.notes)}</p>` : ""}</div>
 <footer>${tag([i.priority, i.status].filter(Boolean).join(" · "), urgent(i) || late ? "red" : i.status === "Completed" ? "green" : "")}${i.deleted ? btn("Restore", "recover", p.id + i.id) : (detail ? btn("Remove", "remove", p.id + i.id) : "")}</footer></article>`;
}
function rows(entries, msg = "Nothing due here.") {
  return (
    entries
      .slice(0, limit)
      .map(([p, i]) => row(p, i))
      .join("") + (entries.length > limit ? btn("Show more", "more") : "") ||
    blank(msg)
  );
}
function profile(p) {
  const items = p.items
    .filter((i) => !i.deleted)
    .sort((a, b) => stamp(b).localeCompare(stamp(a)));
  const shown = items.filter((i) => timeline === "All" || i.type === timeline);
  return `<header>${btn("← " + (previous?.term ? "Search results" : previous?.page || "Patients"), "back", "", "plain")}<footer>${btn("Edit details", "details")}${btn("Print summary", "summary")}${btn("Treatment plan", "plan")}</footer></header>
  <h1>${esc(p.patientId)}</h1>${alertBox(p)}
 <footer class="quick">${primary("+ Treatment", "Treatment")}${btn("+ Recall", "Recall")}${btn("+ Follow-up", "Visit")}${btn("Notes ↓", "jump")}</footer>
 <section><header><h2>Timeline</h2><footer class="tabs">${["All", ...types].map((t) => btn(t === "All" ? t : t + "s", "timeline", t, timeline === t ? "active" : "")).join("")}</footer></header>${shown.map((i) => row(p, i, true)).join("") || blank("No entries in this view.")}</section>
 <section><h2>Patient notes</h2><textarea id="notes" aria-label="Patient notes">${esc(p.draft ?? p.notes)}</textarea><footer><small id="hint">${p.draft != null ? "Recovered draft" : "Saved"}</small>${btn("Discard draft", "discard")}${primary("Save notes", "notes")}</footer></section><footer class="archive">${btn("Archive", "archive")}</footer>`;
}
function calendar(visits, counts) {
  const first = parseDate(date.slice(0, 7) + "-01"),
    month = first.getUTCMonth();
  let cells = "<span></span>".repeat((first.getUTCDay() + 6) % 7);
  while (first.getUTCMonth() === month) {
    const day = formatDate(first);
    cells += btn(
      first.getUTCDate() + (counts.has(day) ? " •" + counts.get(day) : ""),
      "day",
      day,
      day === date ? "primary" : "",
    );
    first.setUTCDate(first.getUTCDate() + 1);
  }
  return `<section><header>${btn("‹", "day", addMonths(date, -1))}<h2>${parseDate(date).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" })}</h2>${btn("›", "day", addMonths(date, 1))}</header><div class="grid">${
    "M T W T F S S"
      .split(" ")
      .map((d) => "<small>" + d + "</small>")
      .join("") + cells
  }</div></section><section><header><h2>${date}</h2>${btn("Book this day", "book")}</header>${rows(
    visits,
    "No active visits.",
  )}</section>`;
}
let sorted;
const searchText = new WeakMap();
function sortedPatients() {
  return sorted ??= active().sort((a, b) => collator.compare(a.patientId, b.patientId));
}
// Saves replace patient objects, so old search text expires with its record.
function searchable(p) {
  if (!searchText.has(p)) {
    const fields = [p.patientId, p.notes, p.alerts, p.phone];
    for (const i of p.items)
      if (!i.deleted) fields.push(title(i), i.notes, i.tooth, i.status);
    searchText.set(p, fields.join(" ").toLowerCase());
  }
  return searchText.get(p);
}
function content() {
  if (term || (page === "Patients" && !patient())) {
    const query = term.toLowerCase();
    const list = sortedPatients();
    const matches = query ? list.filter(p => searchable(p).includes(query)) : list;
    return `<h1>${term ? "Search results" : "Patients"}</h1><section><h2>${matches.length} patients</h2>${
      matches
        .slice(0, limit)
        .map(
          (p) =>
            `<article>${btn(esc(p.patientId), "open", p.id, "link")}<footer>${p.alerts ? tag("Medical alert", "red") : ""}${p.draft != null ? tag("Draft") : ""}${btn("Book visit", "direct", p.id)}</footer></article>`,
        )
        .join("") ||
      blank("No patients found. Add a patient or restore a backup.")
    }${matches.length > limit ? btn("Show more", "more") : ""}</section>`;
  }
  if (patient()) return profile(patient());
  const tools = {
    Calendar: btn("Today", "day", todayStr()) + primary("+ Book visit", "book"),
    Recalls: primary("+ Recall", "pickRecall"),
  };
  const head = `<header class="heading"><h1>${page}</h1><footer>${tools[page] || ""}</footer></header>`;
  if (page === "Recycle bin")
    return (
      head +
      "<section>" +
      ([...records.values()]
        .map((p) =>
          p.deleted
            ? `<article>${esc(p.patientId)}${btn("Restore", "recover", p.id)}</article>`
            : p.items
                .filter((i) => i.deleted)
                .map((i) => row(p, i))
                .join(""),
        )
        .join("") || blank("Recycle bin is empty.")) +
      "</section>"
    );
  const today = [], high = [], recalls = [];
  const day = page === "Calendar" ? date : todayStr();
  const counts = new Map();
  for (const p of records.values()) {
    if (p.deleted) continue;
    for (const i of p.items) {
      if (i.deleted) continue;
      if (page !== "Calendar" && openRecall(i)) recalls.push([p, i]);
      if (page === "Recalls") continue;
      if (page === "Today" && urgent(i)) high.push([p, i]);
      if (i.type !== "Visit" || i.status === "Cancelled") continue;
      if (page === "Calendar" && i.date.slice(0, 7) === day.slice(0, 7))
        counts.set(i.date, (counts.get(i.date) || 0) + 1);
      if (i.date === day) today.push([p, i]);
    }
  }
  today.sort((a, b) => a[1].time.localeCompare(b[1].time));
  if (page === "Calendar") return head + calendar(today, counts);
  recalls.sort((a, b) => stamp(a[1]).localeCompare(stamp(b[1])));
  const due = (f) =>
    recalls.filter(([, i]) => {
      const n = daysUntil(i.nextDue);
      return (
        f === "All open" ||
        (n !== null &&
          (f === "Overdue"
            ? n < 0
            : f === "Today"
              ? n === 0
              : n <= parseInt(f)))
      );
    });
  if (page === "Recalls")
    return (
      head +
      `<section><footer>${["Overdue", "Today", "7 days", "14 days", "30 days", "All open"].map((f) => btn(f, "filter", f, filter === f ? "primary" : "")).join("")}</footer><p>Day ranges include overdue recalls.</p>${rows(due(filter))}</section>`
    );
  return `<small class="eyebrow">${new Date().toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" })}</small><header class="heading"><h1>Today</h1><footer>${btn("+ Recall", "pickRecall")}${primary("+ Book visit", "book")}</footer></header>
 <div class="stats">${[
   [today.length, "Visits today", "Calendar"],
   [due("Overdue").length, "Overdue recalls", "late"],
   [high.length, "High priority", "priority"],
 ]
   .map(([n, s, a]) => btn("<b>" + n + "</b>" + s, a))
   .join("")}</div>
 <section><header><h2>Today's schedule</h2>${btn("Calendar →", "Calendar")}</header>${rows(today, "No visits booked for today.")}</section>
 <section id="priority"><h2>High priority treatments</h2>${rows(high, "No high priority treatments.")}</section><section><header><h2>Recalls · next 14 days</h2>${btn("View all →", "allRecalls")}</header>${rows(due("14 days"))}</section>`;
}
function render() {
  root.innerHTML = `<aside><h2><img src="tooth.svg" alt=""> Midnight</h2>
  <nav aria-label="Main">${views
    .slice(0, paths.length)
    .map(
      (v, n) =>
        `<button data-act="${v}" ${v === page ? 'aria-current="page" class="active"' : ""}>${icon(n)}<span>${v}</span></button>`,
    )
    .join("")}</nav>
  <nav class="utilities" aria-label="Tools">${btn("Recycle bin", "Recycle bin", "", page === "Recycle bin" ? "active" : "")}${btn("Backup", "Backup")}${btn("Restore", "Restore")}${btn("Switch theme", "Theme")}${btn("Lock", "Lock")}</nav></aside>
 <main><header class="bar">${btn("☰", "menu").replace("<button ", '<button aria-label="Toggle navigation and tools" ')}<input type="search" id="search" placeholder="Search…" aria-label="Search" value="${esc(term)}">${btn("Undo", "undo")}${primary("+ Patient", "new")}</header><div id="body">${content()}</div></main>`;
  $("#search").oninput = (e) => {
    term = e.target.value.trim();
    window.scrollTo(0, 0);
    limit = 50;
    $("#body").innerHTML = content();
    bindNotes();
  };
  bindNotes();
}
function bindNotes() {
  const n = $("#notes");
  if (!n) return;
  n.oninput = () => {
    const p = patient(),
      draft = n.value,
      h = $("#hint");
    h.textContent = "Saving draft…";
    queue(async () => {
      try {
        await save({ ...records.get(p.id), draft }, false);
        if (n.value === draft) h.textContent = "Draft saved locally";
      } catch (e) {
        h.textContent = "Draft failed to save";
        throw e;
      }
    });
  };
}
function report(p, plan) {
  const list = p.items.filter(
    (i) =>
      !i.deleted &&
      (!plan || (i.type === "Treatment" && i.status !== "Completed")),
  );
  $("#report")?.remove();
  const el = document.createElement("div");
  el.id = "report";
  el.innerHTML = `<h1>${plan ? "Treatment plan" : "Patient summary"}</h1><h2>${esc(p.patientId)} · ${todayStr()}</h2>${plan ? "" : alertBox(p)}${list.map((i) => `<article>${esc([stamp(i), i.time, title(i), i.tooth, i.status, i.priority].filter(Boolean).join(" · "))}<p>${esc(plan ? "" : i.notes)}</p></article>`).join("") || "No entries"}${plan ? "" : "<h2>Saved notes</h2><p>" + esc(p.notes) + "</p>"}`;
  document.body.append(el);
  try {
    window.print();
  } finally {
    el.remove();
  }
}
async function action(a, id) {
  const p = patient(),
    x = records.get(id.slice(0, 36)),
    i = x?.items.find((j) => j.id === id.slice(36));
  if (a !== "menu") document.body.classList.remove("mobile");
  if (views.includes(a)) {
    window.scrollTo(0, 0);
    previous = null;
    page = a;
    selected = null;
    term = "";
    limit = 50;
    date = todayStr();
    document.body.classList.remove("mobile");
  } else if (types.includes(a)) return editItem(a, {}, p);
  else
    switch (a) {
      case "new":
        return editPatient();
      case "details":
        return editPatient(p);
      case "jump":
        $("#notes").focus();
        return $("#notes").scrollIntoView({ block: "center" });
      case "timeline":
        timeline = id;
        break;
      case "direct":
        return editItem("Visit", { date: todayStr() }, x);
      case "allRecalls":
        filter = "All open";
        return action("Recalls", "");
      case "back": {
        const last = previous;
        previous = null;
        selected = null;
        page = last?.page || "Patients";
        term = last?.term || "";
        date = last?.date || todayStr();
        render();
        window.scrollTo(0, last?.y || 0);
        return;
      }
      case "open":
        previous = { page, term, date, y: scrollY };
        timeline = "All";
        window.scrollTo(0, 0);
        selected = id;
        page = "Patients";
        term = "";
        date = todayStr();
        break;
      case "pickRecall":
      case "book": {
        const list = sortedPatients();
        if (!list.length) {
          notice("Add a patient first.");
          return editPatient();
        }
        const title = a === "book" ? "Book a visit" : "Add a recall";
        modal(
          title,
          field("Find patient ID", "find", "", "search", 'autocomplete="off"') +
            select(
              "Patient",
              "who",
              list.map((p) => esc(p.patientId)),
            ),
          "Next",
          (d) => {
            const match = list.find((p) => p.patientId === d.who);
            check(match, "Select a patient.");
            setTimeout(
              () => editItem(a === "book" ? "Visit" : "Recall", {}, match),
              0,
            );
          },
        );
        const f = dialog.querySelector("form").elements;
        f.find.oninput = () => {
          const found = list.filter((p) =>
            p.patientId
              .toLowerCase()
              .includes(f.find.value.trim().toLowerCase()),
          );
          f.who.replaceChildren(
            ...found.map((p) => new Option(p.patientId, p.patientId)),
          );
          $("#error").textContent = found.length ? "" : "No matching patient.";
        };
        return;
      }
      case "item":
        return editItem(i.type, i, x);
      case "archive":
        if (!confirm("Move patient and all entries to the recycle bin?"))
          return;
        await save({ ...p, deleted: true });
        selected = null;
        break;
      case "remove":
      case "recover": {
        const updated = i
          ? {
              ...x,
              items: x.items.map((j) =>
                j === i ? { ...j, deleted: a === "remove" } : j,
              ),
            }
          : { ...x, deleted: false };
        if (a === "recover")
          check(
            !updated.items.some(
              (j) =>
                !j.deleted &&
                active().some((y) =>
                  y.items.some((k) => !k.deleted && conflict(j, k)),
                ),
            ),
            "Resolve overlapping visits before restoring.",
          );
        await save(updated);
        break;
      }
      case "notes":
      case "discard":
        await save({
          ...p,
          notes: a === "notes" ? (p.draft ?? p.notes) : p.notes,
          draft: null,
        });
        break;
      case "day":
        date = id;
        break;
      case "filter":
        filter = id;
        break;
      case "late":
        window.scrollTo(0, 0);
        filter = "Overdue";
        page = "Recalls";
        break;
      case "priority":
        return $("#priority").scrollIntoView();
      case "more":
        limit += 50;
        break;
      case "summary":
      case "plan":
        return report(p, a === "plan");
      case "undo":
        check(undo, "No changes to undo.");
        return revert();
      case "Backup":
        return modal(
          "Encrypted backup",
          field(
            "New backup password",
            "pass",
            "",
            "password",
            'required minlength="12"',
          ) +
            field("Repeat password", "repeat", "", "password") +
            "<small>Store this password safely. It cannot be recovered.</small>",
          "Download",
          (d) => {
            check(d.pass === d.repeat, "Passwords differ.");
            return backup(d.pass);
          },
        );
      case "Restore":
        return modal(
          "Restore backup",
          field("Backup JSON", "file", "", "file") +
            field(
              "Backup password · leave blank for v2",
              "password",
              "",
              "password",
              "",
            ),
          "Review",
          (d) => restore(d.file, d.password),
        );
      case "Theme":
        localStorage.setItem(
          "midnightTheme",
          document.body.classList.toggle("light") ? "light" : "dark",
        );
        return;
      case "menu":
        document.body.classList.toggle(
          matchMedia("(max-width:760px)").matches ? "mobile" : "collapsed",
        );
        return;
      case "Lock":
        return lock();
      default:
        return;
    }
  render();
}
function editEntry(e) {
  const entry = e.target.closest("[data-entry]");
  if (!entry || !account || dialog.open || e.target.closest("button")) return;
  if (e.type === "keydown") e.preventDefault();
  const id = entry.dataset.entry;
  queue(() => action("item", id));
}
root.addEventListener("dblclick", editEntry);
root.addEventListener("click", (e) => {
  if (e.pointerType === "touch") editEntry(e);
});
root.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.repeat) editEntry(e);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const { act, id = "" } = b.dataset;
  if (act === "cancel") {
    dialog.close();
    dialog.replaceChildren();
    return;
  }
  if (account) queue(() => action(act, id));
});
document.addEventListener("keydown", (e) => {
  if (!account || dialog.open || e.target.matches("input,textarea,select"))
    return;
  if (e.key === "/") {
    e.preventDefault();
    $("#search").focus();
  }
  if (e.altKey && e.key.toLowerCase() === "n") {
    e.preventDefault();
    queue(() => editPatient());
  }
});
try {
  document.body.classList.toggle(
    "light",
    localStorage.getItem("midnightTheme") === "light",
  );
} catch {}
root.innerHTML = `<div class="login"><form><img src="tooth.svg" alt=""><small class="eyebrow">Dental Tracker v3.9</small><h1>Midnight</h1>${field("Username", "user", "", "text", 'required pattern="[A-Za-z0-9_.\\-]+" autocomplete="username"')}${field("Password", "password", "", "password", 'required autocomplete="current-password"')}<footer><button class="primary">Unlock</button><button value="create">Create account</button></footer><small>Local to this browser. New accounts require 12+ password characters. Moving from v2? Create an account, then choose Restore. By <a  href="https://nicobeep.github.io/nicolecheng/" rel="author noopener noreferrer" target="_blank">Nicole Cheng</a>.</small></form></div>`;
$("form").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  f.inert = true;
  try {
    await login(f, e.submitter?.value === "create");
  } catch (err) {
    issue(err);
  } finally {
    f.inert = false;
  }
};
