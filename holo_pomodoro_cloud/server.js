const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || "CHANGE_ME_DEVICE_TOKEN";
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "pomodoro.json");
const PUBLIC_DIR = path.join(__dirname, "public");

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ sessions: [] }, null, 2), "utf8");
  }
}

function loadLocalDb() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.sessions)) parsed.sessions = [];
    return parsed;
  } catch (err) {
    console.error("[DB] Failed to read local database:", err);
    return { sessions: [] };
  }
}

function saveLocalDb(db) {
  ensureDataFile();
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, DATA_FILE);
}

function toDbRow(s) {
  return {
    event_id: s.eventId,
    device_id: s.deviceId,
    started_at: s.startedAt,
    ended_at: s.endedAt,
    duration_minutes: s.durationMinutes,
    mode: s.mode,
    timezone: s.timezone,
    created_at_unix: s.createdAt
  };
}

function fromDbRow(row) {
  return {
    eventId: row.event_id,
    deviceId: row.device_id,
    startedAt: Number(row.started_at),
    endedAt: Number(row.ended_at),
    durationMinutes: Number(row.duration_minutes),
    mode: Number(row.mode),
    timezone: row.timezone || "Asia/Shanghai",
    createdAt: Number(row.created_at_unix || 0)
  };
}

async function supabaseFetch(pathname, options = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${pathname}`;
  const headers = {
    "apikey": SUPABASE_SERVICE_ROLE_KEY,
    "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    ...options.headers
  };
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Supabase ${res.status}: ${text}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function loadSessions() {
  if (!USE_SUPABASE) {
    return loadLocalDb().sessions;
  }
  const rows = await supabaseFetch("pomodoro_sessions?select=*&order=started_at.asc", {
    method: "GET",
    headers: { "Content-Type": "application/json" }
  });
  return (rows || []).map(fromDbRow);
}

async function insertSession(session) {
  if (!USE_SUPABASE) {
    const db = loadLocalDb();
    const exists = db.sessions.some(s => s.eventId === session.eventId);
    if (!exists) {
      db.sessions.push(session);
      db.sessions.sort((a, b) => a.startedAt - b.startedAt);
      saveLocalDb(db);
    }
    return { duplicate: exists };
  }

  // event_id has a UNIQUE constraint. `resolution=ignore-duplicates` keeps ESP32 retries idempotent.
  const row = toDbRow(session);
  await supabaseFetch("pomodoro_sessions?on_conflict=event_id", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Prefer": "resolution=ignore-duplicates,return=minimal"
    },
    body: JSON.stringify(row)
  });
  return { duplicate: false };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id, X-Device-Token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(text);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1024 * 64) {
        req.destroy();
        reject(new Error("Body too large"));
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function getAuthToken(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.startsWith("Bearer ")) return auth.slice("Bearer ".length).trim();
  return req.headers["x-device-token"] || "";
}

function isAuthorized(req) {
  const token = getAuthToken(req);
  return token && token === DEVICE_TOKEN;
}

function normalizeSession(input) {
  const durationMinutes = Number(input.durationMinutes);
  const mode = Number(input.mode || input.durationMinutes);
  const startedAt = Number(input.startedAt);
  const endedAt = Number(input.endedAt);

  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 240) {
    throw new Error("Invalid durationMinutes");
  }
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    throw new Error("Invalid startedAt");
  }
  if (!Number.isFinite(endedAt) || endedAt <= 0 || endedAt < startedAt) {
    throw new Error("Invalid endedAt");
  }

  const deviceId = String(input.deviceId || "unknown-device").slice(0, 64);
  const eventId = String(
    input.eventId ||
    `${deviceId}-${startedAt}-${durationMinutes}-${crypto.randomBytes(4).toString("hex")}`
  ).slice(0, 160);

  return {
    eventId,
    deviceId,
    startedAt,
    endedAt,
    durationMinutes: Math.round(durationMinutes),
    mode: mode === 25 || mode === 50 ? mode : Math.round(mode),
    timezone: String(input.timezone || "Asia/Shanghai").slice(0, 64),
    createdAt: Math.floor(Date.now() / 1000)
  };
}

function formatDateShanghai(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);
}

function formatHourShanghai(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  return Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    hour: "numeric",
    hour12: false
  }).format(d));
}

function todayShanghai() {
  return formatDateShanghai(Math.floor(Date.now() / 1000));
}

function addDaysShanghai(dateStr, offset) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + offset, 0, 0, 0));
  return utc.toISOString().slice(0, 10);
}

function aggregateByDay(sessions, days) {
  const today = todayShanghai();
  const dates = [];
  for (let i = days - 1; i >= 0; i--) dates.push(addDaysShanghai(today, -i));
  const map = new Map(dates.map(date => [date, { date, minutes: 0, count: 0 }]));
  for (const s of sessions) {
    const date = formatDateShanghai(s.startedAt);
    if (map.has(date)) {
      const row = map.get(date);
      row.minutes += s.durationMinutes;
      row.count += 1;
    }
  }
  return dates.map(d => map.get(d));
}

function computeStreak(sessions) {
  const byDay = new Set(sessions.map(s => formatDateShanghai(s.startedAt)));
  let streak = 0;
  let cursor = todayShanghai();
  while (byDay.has(cursor)) {
    streak += 1;
    cursor = addDaysShanghai(cursor, -1);
  }
  return streak;
}

function computeSummary(sessions) {
  const today = todayShanghai();
  const todaySessions = sessions.filter(s => formatDateShanghai(s.startedAt) === today);
  const totalMinutes = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
  const todayMinutes = todaySessions.reduce((sum, s) => sum + s.durationMinutes, 0);
  const week = aggregateByDay(sessions, 7);
  const weekMinutes = week.reduce((sum, d) => sum + d.minutes, 0);

  const startHours = sessions.map(s => formatHourShanghai(s.startedAt));
  const endHours = sessions.map(s => formatHourShanghai(s.endedAt));
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

  return {
    todayMinutes,
    weekMinutes,
    totalMinutes,
    totalSessions: sessions.length,
    streakDays: computeStreak(sessions),
    averageStartHour: avg(startHours),
    averageEndHour: avg(endHours),
    todaySessionCount: todaySessions.length
  };
}

function computeModeStats(sessions) {
  const result = [
    { mode: "25 min", minutes: 0, count: 0 },
    { mode: "50 min", minutes: 0, count: 0 },
    { mode: "Other", minutes: 0, count: 0 }
  ];
  for (const s of sessions) {
    const row = s.mode === 25 ? result[0] : s.mode === 50 ? result[1] : result[2];
    row.minutes += s.durationMinutes;
    row.count += 1;
  }
  return result.filter(row => row.minutes > 0 || row.count > 0);
}

function computeGameState(sessions) {
  const totalMinutes = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
  const sunlight = sessions.reduce((sum, s) => {
    if (s.durationMinutes >= 50) return sum + 25;
    if (s.durationMinutes >= 25) return sum + 10;
    return sum + Math.max(1, Math.round(s.durationMinutes / 3));
  }, 0);

  const streakDays = computeStreak(sessions);
  const seeds = Math.floor(streakDays / 3);
  const crystals = Math.floor(totalMinutes / 1000);
  const stageThresholds = [
    { name: "Seed", need: 0 },
    { name: "Sprout", need: 20 },
    { name: "Leaf", need: 60 },
    { name: "Bloom", need: 150 },
    { name: "Fruit", need: 300 },
    { name: "Starlight", need: 600 },
    { name: "Glass Garden", need: 1000 }
  ];
  let stageIndex = 0;
  for (let i = 0; i < stageThresholds.length; i++) {
    if (sunlight >= stageThresholds[i].need) stageIndex = i;
  }
  const next = stageThresholds[stageIndex + 1] || null;
  const current = stageThresholds[stageIndex];
  const progress = next
    ? Math.min(100, Math.round(((sunlight - current.need) / (next.need - current.need)) * 100))
    : 100;

  const unlocks = [];
  if (totalMinutes >= 100) unlocks.push("First glass pot");
  if (totalMinutes >= 500) unlocks.push("Rainy greenhouse");
  if (totalMinutes >= 1000) unlocks.push("Moonlight plant");
  if (streakDays >= 7) unlocks.push("Seven-day seed");
  if (sessions.some(s => formatHourShanghai(s.startedAt) < 8)) unlocks.push("Morning dew");

  return {
    sunlight,
    seeds,
    crystals,
    stage: current.name,
    nextStage: next ? next.name : null,
    progress,
    totalMinutes,
    streakDays,
    unlocks
  };
}

function mimeType(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, `http://${req.headers.host}`).pathname);
  if (urlPath === "/") urlPath = "/index.html";
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) return sendText(res, 403, "Forbidden");

  fs.readFile(filePath, (err, data) => {
    if (err) return sendText(res, 404, "Not found");
    res.writeHead(200, {
      "Content-Type": mimeType(filePath),
      "Cache-Control": "no-store"
    });
    res.end(data);
  });
}

async function handleApi(req, res) {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/health" && req.method === "GET") {
    const sessions = await loadSessions();
    return sendJson(res, 200, {
      ok: true,
      time: Math.floor(Date.now() / 1000),
      sessions: sessions.length,
      storage: USE_SUPABASE ? "supabase" : "local-file"
    });
  }

  if (url.pathname === "/api/v1/sessions" && req.method === "POST") {
    if (!isAuthorized(req)) return sendJson(res, 401, { ok: false, error: "Unauthorized" });
    try {
      const raw = await parseBody(req);
      const input = raw ? JSON.parse(raw) : {};
      const session = normalizeSession(input);
      const result = await insertSession(session);
      console.log(`[API] Saved session ${session.durationMinutes}min from ${session.deviceId} event=${session.eventId}`);
      return sendJson(res, 200, { ok: true, duplicate: result.duplicate });
    } catch (err) {
      console.error("[API] Bad session:", err);
      return sendJson(res, 400, { ok: false, error: err.message || "Bad request" });
    }
  }

  const sessions = await loadSessions();

  if (url.pathname === "/api/v1/sessions" && req.method === "GET") {
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") || 100)));
    const rows = [...sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
    return sendJson(res, 200, { ok: true, sessions: rows });
  }

  if (url.pathname === "/api/v1/stats/summary" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, summary: computeSummary(sessions) });
  }

  if (url.pathname === "/api/v1/stats/week" && req.method === "GET") {
    const days = Math.max(1, Math.min(14, Number(url.searchParams.get("days") || 7)));
    return sendJson(res, 200, { ok: true, days: aggregateByDay(sessions, days) });
  }

  if (url.pathname === "/api/v1/stats/range" && req.method === "GET") {
    const days = Math.max(7, Math.min(120, Number(url.searchParams.get("days") || 30)));
    return sendJson(res, 200, { ok: true, days: aggregateByDay(sessions, days) });
  }

  if (url.pathname === "/api/v1/stats/mode" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, modes: computeModeStats(sessions) });
  }

  if (url.pathname === "/api/v1/game/state" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, game: computeGameState(sessions) });
  }

  return sendJson(res, 404, { ok: false, error: "API not found" });
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/") || req.url.startsWith("/health")) {
    handleApi(req, res).catch(err => {
      console.error("[SERVER]", err);
      sendJson(res, 500, { ok: false, error: "Internal server error", detail: err.message });
    });
  } else {
    serveStatic(req, res);
  }
});

if (!USE_SUPABASE) ensureDataFile();
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Holo Pomodoro Web running at http://localhost:${PORT}`);
  console.log(`Storage: ${USE_SUPABASE ? "Supabase" : "local file"}`);
  console.log(`Device token: ${DEVICE_TOKEN}`);
  if (!USE_SUPABASE) console.log(`Data file: ${DATA_FILE}`);
});
