"use strict";
const PRIORITIES = ["High", "Medium", "Low"];
const TREATMENT_STATUSES = ["Planned", "Scheduled", "In Progress", "Completed", "Referred"];
const RECALL_TYPES = [
  "Perio Maintenance", "Prophy", "POE",
  "PERIAS", "Post-op Follow-up", "Other",
];
const RECALL_INTERVALS = [0, 3, 4, 6, 12, 18, 24, 36];
const RECALL_STATUSES = ["Pending", "Contacted", "Scheduled", "Completed"];
const CLOSED_STATUSES = new Set(["Scheduled", "Completed"]);
const ATTENTION_WINDOW_DAYS = 14;
const PBKDF2_ITERATIONS = 200000;

const PRIORITY_TONE = { High: "red", Medium: "amber", Low: "gray" };
const TREATMENT_TONE = { Planned: "gray", Scheduled: "blue", "In Progress": "amber", Completed: "green", Referred: "gray" };
const RECALL_TONE = { Pending: "gray", Contacted: "blue", Scheduled: "blue", Completed: "green" };

const USERS_KEY = "dpt.users";
const SESSION_KEY = "dpt.session";
const dataKey = (userKey) => `dpt.data.${userKey}`;

// Created once; numeric-aware so "P-2" sorts before "P-10".
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const pad = (n) => String(n).padStart(2, "0");

function emptyDb() {
  return { nextId: 1, patients: [], treatments: [], recalls: [] };
}

/** Dates are "YYYY-MM-DD" strings; parsed values are UTC-midnight Date objects. */
function parseDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date : null;
}

function formatDate(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Add calendar months, clamping to month end (Jan 31 + 1 month = Feb 28/29). */
function addMonths(value, months) {
  const date = parseDate(value);
  if (!date) return "";
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return formatDate(new Date(Date.UTC(y, m, Math.min(date.getUTCDate(), lastDay))));
}

/** Whole days from `fromDate` (a parsed Date) to a date string; null if invalid. */
function daysBetween(fromDate, value) {
  const date = parseDate(value);
  return date && fromDate ? Math.round((date - fromDate) / 86400000) : null;
}

function daysUntil(value) {
  return daysBetween(parseDate(todayStr()), value);
}

function timingText(days) {
  if (days == null) return "";
  if (days < 0) return `Overdue by ${-days} day${days === -1 ? "" : "s"}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
}

function urgency(days, status) {
  if (CLOSED_STATUSES.has(status) || days == null) return { label: "-", tone: "gray" };
  if (days < 0) return { label: "Overdue", tone: "red" };
  if (days <= 30) return { label: "Due soon", tone: "amber" };
  return { label: "Upcoming", tone: "green" };
}

/** Legacy rows may hold Upcoming / Due Soon / Overdue; those are now calculated. */
const normStatus = (status) => (RECALL_STATUSES.includes(status) ? status : "Pending");

const cmpText = (a, b) => {
  const x = a || "";
  const y = b || "";
  return x < y ? -1 : x > y ? 1 : 0;
};

function groupBy(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push(row);
  }
  return groups;
}


// ============================================================
function buildView(db, date = todayStr()) {
  const today = parseDate(date);

  const patients = [...db.patients].sort((a, b) => collator.compare(a.patientId, b.patientId));
  const patientById = new Map(patients.map((p) => [p.id, p]));
  // Sorted by due date once, so every list built from it is already in order.
  const recalls = [...db.recalls].sort((a, b) => cmpText(a.nextDue, b.nextDue));

  const queues = { attention: [], overdue: [], week: [], month: [], high: [], all: [] };

  for (const r of recalls) {
    const status = normStatus(r.status);
    if (CLOSED_STATUSES.has(status)) continue;
    const days = daysBetween(today, r.nextDue);
    if (days == null) continue;

    const item = { ...r, patient: patientById.get(r.patientId).patientId, days };
    queues.all.push(item);
    if (days <= ATTENTION_WINDOW_DAYS) queues.attention.push(item);
    if (days < 0) queues.overdue.push(item);
    else if (days <= 7) queues.week.push(item);
    else if (days <= 30) queues.month.push(item);
  }
  for (const t of db.treatments) {
    if (t.priority === "High" && !["Completed", "Referred"].includes(t.status))
      queues.high.push({ ...t, patient: patientById.get(t.patientId).patientId });
  }
  return {
    patients,
    patientById,
    patientKeys: new Set(patients.map((p) => p.patientId.toLowerCase())),
    treatmentsByPatient: groupBy(db.treatments, (t) => t.patientId),
    recallsByPatient: groupBy(recalls, (r) => r.patientId),
    date, queues,
  };
}

function sanitizeData(raw) {
  if (!raw || !["patients", "treatments", "recalls"].every(key => Array.isArray(raw[key]))) {
    throw new Error("This file doesn't look like a Dental Case Tracker backup.");
  }
  const str = (v) => (v == null ? "" : String(v));
  const int = (v) => {
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0 || n >= Number.MAX_SAFE_INTEGER) throw new Error("The backup file contains an invalid ID.");
    return n;
  };

  const patients = raw.patients.map((p) => ({ id: int(p.id), patientId: str(p.patientId).trim(), notes: str(p.notes) }));
  if (patients.some((p) => !p.patientId)) throw new Error("The backup file has a patient with no ID.");
  if (new Set(patients.map((p) => p.id)).size !== patients.length ||
      new Set(patients.map((p) => p.patientId.toLowerCase())).size !== patients.length) {
    throw new Error("The backup file contains duplicate patients.");
  }
  const known = new Set(patients.map((p) => p.id));

  const treatments = (raw.treatments || [])
    .filter((t) => known.has(Number(t.patientId)))
    .map((t) => ({
      id: int(t.id), patientId: int(t.patientId),
      tooth: str(t.tooth), treatment: str(t.treatment),
      priority: PRIORITIES.includes(t.priority) ? t.priority : "Medium",
      status: TREATMENT_STATUSES.includes(t.status) ? t.status : "Planned",
      notes: str(t.notes),
    }));

  const recalls = (raw.recalls || [])
    .filter((r) => known.has(Number(r.patientId)))
    .map((r) => {
      const intervalMonths = RECALL_INTERVALS.includes(Number(r.intervalMonths)) ? Number(r.intervalMonths) : 6;
      const lastVisit = parseDate(r.lastVisit) ? r.lastVisit : "";
      return {
        id: int(r.id), patientId: int(r.patientId),
        recallType: RECALL_TYPES.includes(r.recallType) ? r.recallType : "Other",
        intervalMonths, lastVisit,
        nextDue: parseDate(r.nextDue) ? r.nextDue : addMonths(lastVisit, intervalMonths),
        status: normStatus(r.status),
      };
    });

  if (treatments.length !== raw.treatments.length || recalls.length !== raw.recalls.length)
    throw new Error("Backup contains records without a matching patient.");
  let maxId = 0;
  for (const table of [patients, treatments, recalls]) {
    const ids = new Set();
    for (const row of table) {
      if (ids.has(row.id)) throw new Error("Duplicate record ID in backup.");
      ids.add(row.id);
      maxId = Math.max(maxId, row.id);
    }
  }
  return { nextId: maxId + 1, patients, treatments, recalls };
}

