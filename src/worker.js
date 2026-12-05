// Traverse server: Google sign-in, saved results, stats and weekly insights, groups, practice bests.
// Everything outside /api/ is served from ./public by the assets binding.

const BOOKS = ["Genesis","Exodus","Leviticus","Numbers","Deuteronomy","Joshua","Judges","Ruth","1 Samuel","2 Samuel","1 Kings","2 Kings","1 Chronicles","2 Chronicles","Ezra","Nehemiah","Esther","Job","Psalms","Proverbs","Ecclesiastes","Song of Solomon","Isaiah","Jeremiah","Lamentations","Ezekiel","Daniel","Hosea","Joel","Amos","Obadiah","Jonah","Micah","Nahum","Habakkuk","Zephaniah","Haggai","Zechariah","Malachi","Matthew","Mark","Luke","John","Acts","Romans","1 Corinthians","2 Corinthians","Galatians","Ephesians","Philippians","Colossians","1 Thessalonians","2 Thessalonians","1 Timothy","2 Timothy","Titus","Philemon","Hebrews","James","1 Peter","2 Peter","1 John","2 John","3 John","Jude","Revelation"];
const CHAPTERS = [50,40,27,36,34,24,21,4,31,24,22,25,29,36,10,13,10,42,150,31,12,8,66,52,5,48,12,14,3,9,1,4,7,3,3,3,2,14,4,28,16,24,21,28,16,16,13,6,6,4,4,5,3,6,4,3,1,13,5,5,3,5,1,1,1,22];

// Sections of the Bible, as Jarrod defined them. Daniel 1-6 counts as Prophecy, 7-12 as Apocalyptic.
const GENRES = ["Narrative", "Wisdom", "Poetry", "Prophecy", "Apocalyptic", "Gospels", "Epistles"];
function genreOf(book, chapter) {
  if (book === 26) return chapter >= 7 ? 4 : 3;
  if (book === 65) return 4;
  if (book >= 39 && book <= 43) return 5;
  if (book >= 44) return 6;
  if (book === 17 || book === 19 || book === 20) return 1;
  if (book === 18 || book === 21 || book === 24) return 2;
  if (book === 31) return 0; // Jonah reads as narrative
  if (book >= 22) return 3;
  return 0;
}

const MAX = [200, 300, 500];
const DAY0 = Date.UTC(2026, 10, 24); // Traverse #1, Tuesday Nov 24 2026
const LIMITS = { owned: 3, joined: 5, members: 20 };
const SESSION_DAYS = 180;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e && e.stack || e);
      return json({ error: "Something went wrong. Try again." }, 500);
    }
  }
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const now = () => Math.floor(Date.now() / 1000);
const serverDay = () => Math.floor((Date.now() - DAY0) / 864e5);

async function api(request, env, url) {
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, "");
  if (method !== "GET" && request.headers.get("x-traverse") !== "1") throw new HttpError(403, "Bad request origin.");
  const body = method === "GET" ? {} : await request.json().catch(() => ({}));
  const db = env.DB;

  if (path === "/api/auth/google" && method === "POST") return signIn(request, env, url, body);
  if (path === "/api/auth/logout" && method === "POST") {
    const tok = cookie(request, "tv_session");
    if (tok) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(tok)).run();
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0, url) });
  }

  const user = await currentUser(request, db);
  if (path === "/api/me" && method === "GET") return json({ user: user ? publicUser(user) : null });
  if (!user) throw new HttpError(401, "Log in first.");

  if (path === "/api/me" && method === "PATCH") {
    const name = cleanName(body.displayName);
    await db.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(name, user.id).run();
    return json({ user: publicUser({ ...user, display_name: name }) });
  }
  if (path === "/api/me" && method === "DELETE") {
    await deleteUser(db, user.id);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0, url) });
  }
  if (path === "/api/results" && method === "POST") {
    await saveResults(db, user.id, [body]);
    return json({ ok: true });
  }
  if (path === "/api/sync" && method === "GET") return json(await syncData(db, user.id));
  if (path === "/api/missed" && method === "POST") { await saveMissed(db, user.id, body.items); return json({ ok: true }); }
  if (path === "/api/practice" && method === "GET") return json(await practiceBests(db, user.id));
  if (path === "/api/practice" && method === "POST") { await savePractice(db, user.id, body.items); return json(await practiceBests(db, user.id)); }
  if (path === "/api/stats" && method === "GET") return json(await stats(db, user, dayParam(url.searchParams.get("today"))));
  if (path === "/api/groups" && method === "GET") return json(await myGroups(db, user, dayParam(url.searchParams.get("today"))));
  if (path === "/api/groups" && method === "POST") return json(await createGroup(db, user, body));
  if (path === "/api/groups/join" && method === "POST") return json(await joinGroup(db, user, body));
  const m = path.match(/^\/api\/groups\/(\d+)(?:\/(leave|delete))?$/);
  if (m && method === "GET" && !m[2]) return json(await groupDetail(db, user, +m[1], url.searchParams));
  if (m && method === "POST" && m[2] === "leave") { await leaveGroup(db, user.id, +m[1]); return json({ ok: true }); }
  if (m && method === "POST" && m[2] === "delete") { await deleteGroup(db, user.id, +m[1]); return json({ ok: true }); }
  throw new HttpError(404, "Not found.");
}

function dayParam(v) {
  const d = parseInt(v, 10), s = serverDay();
  if (!Number.isFinite(d) || d < 0 || d > s + 1) return Math.max(0, s);
  return d;
}

/* ---------- sign-in ---------- */

async function signIn(request, env, url, body) {
  const claims = await verifyGoogleToken(body.credential, env, url);
  const db = env.DB;
  let user = await db.prepare("SELECT * FROM users WHERE google_sub = ?").bind(claims.sub).first();
  let isNew = false;
  if (!user) {
    isNew = true;
    const name = "Player" + String(Math.floor(1000 + Math.random() * 9000));
    const local = body.local || {};
    const hist = Array.isArray(local.history) ? local.history : [];
    const histSum = hist.reduce((s, h) => s + (Number(h.total) || 0), 0);
    const st = local.stats || {};
    const lp = Math.max(0, (Number(st.played) || 0) - hist.length);
    const ls = lp ? Math.max(0, (Number(st.sum) || 0) - histSum) : 0;
    const lb = Math.max(0, Math.min(1000, Number(st.best) || 0));
    user = await db.prepare(
      "INSERT INTO users (google_sub, email, google_name, display_name, created_at, legacy_played, legacy_sum, legacy_best) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *"
    ).bind(claims.sub, claims.email || null, claims.name || null, name, now(), lp, ls, lb).first();
  } else {
    await db.prepare("UPDATE users SET email = ?, google_name = ? WHERE id = ?").bind(claims.email || null, claims.name || null, user.id).run();
  }
  const hist = body.local && Array.isArray(body.local.history) ? body.local.history.slice(0, 400) : [];
  if (hist.length) await saveResults(db, user.id, hist);

  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const exp = now() + SESSION_DAYS * 86400;
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(user.id, now()),
    db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(await sha256(token), user.id, now(), exp)
  ]);
  return json({ user: publicUser(user), isNew, suggestedName: (claims.given_name || "").slice(0, 24) },
    200, { "set-cookie": sessionCookie(token, SESSION_DAYS * 86400, url) });
}

let jwksCache = { keys: null, until: 0 };
async function googleKeys(env, url) {
  // Local testing only: .dev.vars (never deployed) can supply test keys.
  if (env.DEV_LOCAL === "1" && env.DEV_JWKS) return JSON.parse(env.DEV_JWKS).keys;
  if (jwksCache.keys && Date.now() < jwksCache.until) return jwksCache.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs", { cf: { cacheTtl: 3600 } });
  if (!res.ok) throw new HttpError(502, "Couldn't reach Google. Try again.");
  jwksCache = { keys: (await res.json()).keys, until: Date.now() + 3600e3 };
  return jwksCache.keys;
}

async function verifyGoogleToken(token, env, url) {
  if (typeof token !== "string" || token.split(".").length !== 3) throw new HttpError(400, "Missing login token.");
  const [h, p, s] = token.split(".");
  const header = JSON.parse(new TextDecoder().decode(unb64url(h)));
  const claims = JSON.parse(new TextDecoder().decode(unb64url(p)));
  if (header.alg !== "RS256") throw new HttpError(401, "Login failed.");
  const jwk = (await googleKeys(env, url)).find((k) => k.kid === header.kid);
  if (!jwk) { jwksCache.until = 0; throw new HttpError(401, "Login failed. Try again."); }
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64url(s), new TextEncoder().encode(h + "." + p));
  if (!ok) throw new HttpError(401, "Login failed.");
  if (claims.aud !== env.GOOGLE_CLIENT_ID) throw new HttpError(401, "Login failed.");
  if (claims.iss !== "accounts.google.com" && claims.iss !== "https://accounts.google.com") throw new HttpError(401, "Login failed.");
  if (!(claims.exp > now() - 60)) throw new HttpError(401, "Login expired. Try again.");
  if (!claims.sub) throw new HttpError(401, "Login failed.");
  return claims;
}

async function currentUser(request, db) {
  const tok = cookie(request, "tv_session");
  if (!tok) return null;
  return db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
    .bind(await sha256(tok), now()).first();
}

const publicUser = (u) => ({ displayName: u.display_name, email: u.email, googleName: u.google_name });

function cleanName(v) {
  const name = String(v || "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 24) throw new HttpError(400, "Use 2 to 24 characters.");
  if (!/^[\p{L}\p{N} ._'-]+$/u.test(name)) throw new HttpError(400, "Use letters, numbers, spaces, dots, dashes or apostrophes.");
  return name;
}

async function deleteUser(db, uid) {
  const owned = await db.prepare("SELECT id FROM groups WHERE owner_id = ?").bind(uid).all();
  const stmts = [];
  for (const g of owned.results) {
    const next = await db.prepare("SELECT user_id FROM group_members WHERE group_id = ? AND user_id != ? ORDER BY joined_at LIMIT 1").bind(g.id, uid).first();
    if (next) stmts.push(db.prepare("UPDATE groups SET owner_id = ? WHERE id = ?").bind(next.user_id, g.id));
    else stmts.push(db.prepare("DELETE FROM groups WHERE id = ?").bind(g.id));
  }
  stmts.push(
    db.prepare("DELETE FROM group_members WHERE user_id = ?").bind(uid),
    db.prepare("DELETE FROM results WHERE user_id = ?").bind(uid),
    db.prepare("DELETE FROM missed WHERE user_id = ?").bind(uid),
    db.prepare("DELETE FROM practice WHERE user_id = ?").bind(uid),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(uid),
    db.prepare("DELETE FROM users WHERE id = ?").bind(uid)
  );
  await db.batch(stmts);
}

/* ---------- practice packs ---------- */

const PACKS = ["foundations", "advent", "epistles"];
const LENGTHS = ["short", "medium", "long"];
async function practiceBests(db, uid) {
  const rows = await db.prepare("SELECT pack, len, best FROM practice WHERE user_id = ?").bind(uid).all();
  const bests = {};
  for (const r of rows.results) bests[r.pack + "-" + r.len] = r.best;
  return { bests };
}
async function savePractice(db, uid, items) {
  const stmts = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 20)) {
    if (!it || typeof it !== "object") continue;
    const pct = parseInt(it.pct, 10);
    if (!PACKS.includes(it.pack) || !LENGTHS.includes(it.len) || !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
    stmts.push(db.prepare(
      "INSERT INTO practice (user_id, pack, len, best, updated_at) VALUES (?, ?, ?, ?, ?) " +
      "ON CONFLICT (user_id, pack, len) DO UPDATE SET best = MAX(best, excluded.best), updated_at = excluded.updated_at"
    ).bind(uid, it.pack, it.len, pct, now()));
  }
  if (stmts.length) await db.batch(stmts);
}

/* ---------- results and stats ---------- */

async function saveResults(db, uid, items) {
  const s = serverDay(), stmts = [];
  for (const it of items) {
    const day = parseInt(it.day, 10);
    const r = Array.isArray(it.r) ? it.r.map((x) => parseInt(x, 10)) : [];
    const ans = Array.isArray(it.answers) ? it.answers : [];
    if (!Number.isFinite(day) || day < 0 || day > s + 1) continue;
    if (r.length !== 3 || r.some((x, i) => !Number.isFinite(x) || x < 0 || x > MAX[i])) continue;
    if (ans.length !== 3 || ans.some((a) => !Array.isArray(a) || !(a[0] >= 0 && a[0] < 66) || !(a[1] >= 1 && a[1] <= CHAPTERS[a[0]]))) continue;
    const answers = ans.map((a) => [a[0] | 0, a[1] | 0, a[2] | 0]);
    const guesses = (Array.isArray(it.guesses) ? it.guesses : []).slice(0, 3).map((g) =>
      g && g.b >= 0 && g.b < 66 ? [g.b | 0, g.c == null ? null : g.c | 0, g.v == null ? null : g.v | 0] : null);
    stmts.push(db.prepare("INSERT OR IGNORE INTO results (user_id, day, r1, r2, r3, total, answers, guesses, played_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(uid, day, r[0], r[1], r[2], r[0] + r[1] + r[2], JSON.stringify(answers), JSON.stringify(guesses), now()));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

// Everything a logged-in player has played, so a new browser or the home screen app can pick up where they left off.
async function syncData(db, uid) {
  const parse = (t) => { try { const v = JSON.parse(t); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const res = (await db.prepare("SELECT day, r1, r2, r3, total, answers, guesses FROM results WHERE user_id = ? ORDER BY day").bind(uid).all()).results;
  const mis = (await db.prepare("SELECT day, guesses FROM missed WHERE user_id = ? ORDER BY day").bind(uid).all()).results;
  return {
    results: res.map((r) => ({ day: r.day, r: [r.r1, r.r2, r.r3], total: r.total, answers: parse(r.answers), guesses: parse(r.guesses) })),
    missed: mis.map((m) => ({ day: m.day, guesses: parse(m.guesses) })),
  };
}

// Missed days only ever move forward: a save with fewer guesses than the one on file is ignored.
async function saveMissed(db, uid, items) {
  const s = serverDay(), stmts = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 400)) {
    const day = parseInt(it && it.day, 10);
    if (!Number.isFinite(day) || day < 0 || day > s) continue;
    const gs = Array.isArray(it.guesses) ? it.guesses.slice(0, 3) : [];
    if (!gs.length) continue;
    const guesses = gs.map((g) => g && g.b >= 0 && g.b < 66 ? [g.b | 0, g.c == null ? null : g.c | 0, g.v == null ? null : g.v | 0] : null);
    stmts.push(db.prepare(
      "INSERT INTO missed (user_id, day, guesses, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT (user_id, day) DO UPDATE SET guesses = excluded.guesses, updated_at = excluded.updated_at " +
      "WHERE json_array_length(excluded.guesses) > json_array_length(missed.guesses)"
    ).bind(uid, day, JSON.stringify(guesses), now()));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

async function stats(db, user, today) {
  const rows = (await db.prepare("SELECT day, r1, r2, r3, total, answers, guesses FROM results WHERE user_id = ? ORDER BY day").bind(user.id).all()).results;
  const played = rows.length + user.legacy_played;
  const sum = rows.reduce((s, r) => s + r.total, 0) + user.legacy_sum;
  const best = Math.max(user.legacy_best, ...rows.map((r) => r.total), 0);
  const days = new Set(rows.map((r) => r.day));
  let streak = 0, d = days.has(today) ? today : today - 1;
  while (days.has(d)) { streak++; d--; }
  return { played, streak, best, average: played ? Math.round(sum / played) : 0, insights: insights(rows, today) };
}

// Insights cover the 14 days ending on the most recent Saturday, so they change once a week, on Sunday.
function insights(rows, today) {
  const weekday = (day) => (2 + day) % 7; // day 0 was a Tuesday; 0 = Sunday
  let end = today - 1;
  while (end >= 0 && weekday(end) !== 6) end--;
  const start = end - 13;
  const out = { from: start, to: end, genres: GENRES.map((name) => ({ name, pct: null, rounds: 0 })), excel: [], study: [], ready: false, games: 0 };
  if (end < 0) return out;
  const win = rows.filter((r) => r.day >= start && r.day <= end);
  out.games = win.length;
  const g = GENRES.map(() => ({ pts: 0, max: 0, rounds: [], rightBook: 0, conf: {}, books: {} }));
  for (const r of win) {
    const ans = JSON.parse(r.answers), gs = JSON.parse(r.guesses), pts = [r.r1, r.r2, r.r3];
    ans.forEach((a, i) => {
      const k = genreOf(a[0], a[1]), x = g[k], guess = gs[i];
      x.pts += pts[i]; x.max += MAX[i];
      const right = guess && guess[0] === a[0];
      if (right) x.rightBook++;
      else if (guess) { const pair = [BOOKS[a[0]], BOOKS[guess[0]]].sort().join("|"); x.conf[pair] = (x.conf[pair] || 0) + 1; }
      const bk = x.books[a[0]] || (x.books[a[0]] = { pts: 0, max: 0, n: 0 });
      bk.pts += pts[i]; bk.max += MAX[i]; bk.n++;
      x.rounds.push({ a, frac: pts[i] / MAX[i], chDist: right && guess[1] != null ? Math.abs(guess[1] - a[1]) : null });
    });
  }
  g.forEach((x, k) => { out.genres[k].rounds = x.rounds.length; out.genres[k].pct = x.max ? Math.round(100 * x.pts / x.max) : null; });
  out.ready = win.length >= 3;
  if (!out.ready) return out;
  const eligible = g.map((x, k) => ({ k, x, pct: out.genres[k].pct })).filter((e) => e.x.rounds.length >= 2).sort((a, b) => b.pct - a.pct);
  const nameOf = (k) => GENRES[k];
  const excel = eligible.filter((e) => e.pct >= 50).slice(0, 2);
  const study = eligible.filter((e) => !excel.includes(e)).slice(-2).reverse();
  out.excel = excel.map(({ k, x, pct }) => {
    const n = x.rounds.length, close = x.rounds.filter((r) => r.chDist != null && r.chDist <= 2).length;
    let text = `You found the right book on ${x.rightBook} of ${n} ${nameOf(k) === "Gospels" ? "Gospel" : nameOf(k).replace(/s$/, "")} verses`;
    text += x.rightBook >= 2 && close * 2 >= x.rightBook ? ", and most landed within two chapters." : ".";
    const top = Object.entries(x.books).filter(([, b]) => b.n >= 2).sort((a, b) => b[1].pts / b[1].max - a[1].pts / a[1].max)[0];
    if (top) text += ` ${BOOKS[top[0]]} is your strongest.`;
    return { genre: nameOf(k), pct, text };
  });
  out.study = study.map(({ k, x, pct }) => {
    const n = x.rounds.length, wrong = n - x.rightBook;
    let text = wrong ? `${wrong} of ${n} ${nameOf(k).replace(/s$/, "").toLowerCase()} verses went to the wrong book` : `You found the book every time, but the chapters were far off`;
    const conf = Object.entries(x.conf).sort((a, b) => b[1] - a[1])[0];
    if (wrong && conf && conf[1] >= 2) { const [p, q] = conf[0].split("|"); text += `, ${conf[1] === 2 ? "twice" : conf[1] + " times"} mixing up ${p} and ${q}`; }
    text += ".";
    const worst = x.rounds.slice().sort((a, b) => a.frac - b.frac)[0];
    if (worst) {
      const b = worst.a[0], c = Math.max(1, Math.min(worst.a[1], CHAPTERS[b] - 2));
      const range = CHAPTERS[b] === 1 ? BOOKS[b] : `${BOOKS[b]} ${c}–${Math.min(CHAPTERS[b], c + 2)}`;
      text += ` Reading ${range} this week would help.`;
    }
    return { genre: nameOf(k), pct, text };
  });
  return out;
}

/* ---------- groups ---------- */

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");

async function counts(db, uid) {
  const r = await db.prepare(
    "SELECT SUM(CASE WHEN g.owner_id = ?1 THEN 1 ELSE 0 END) AS owned, SUM(CASE WHEN g.owner_id != ?1 THEN 1 ELSE 0 END) AS joined FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ?1"
  ).bind(uid).first();
  return { owned: r.owned || 0, joined: r.joined || 0 };
}

async function myGroups(db, user, today) {
  const groups = (await db.prepare(
    "SELECT g.id, g.name, g.owner_id, (SELECT COUNT(*) FROM group_members WHERE group_id = g.id) AS members FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ? ORDER BY m.joined_at"
  ).bind(user.id).all()).results;
  const out = [];
  for (const g of groups) {
    const scores = (await db.prepare("SELECT r.user_id, r.total FROM results r JOIN group_members m ON m.user_id = r.user_id WHERE m.group_id = ? AND r.day = ? ORDER BY r.total DESC").bind(g.id, today).all()).results;
    const mine = scores.findIndex((s) => s.user_id === user.id);
    out.push({ id: g.id, name: g.name, members: g.members, owner: g.owner_id === user.id,
      rank: mine >= 0 ? scores.filter((s) => s.total > scores[mine].total).length + 1 : null,
      points: mine >= 0 ? scores[mine].total : null, playedToday: scores.length });
  }
  return { groups: out, counts: await counts(db, user.id), limits: LIMITS };
}

async function createGroup(db, user, body) {
  const name = String(body.name || "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 40) throw new HttpError(400, "Give the group a name of 2 to 40 characters.");
  const c = await counts(db, user.id);
  if (c.owned >= LIMITS.owned) throw new HttpError(400, `You can create up to ${LIMITS.owned} groups.`);
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    const g = await db.prepare("INSERT OR IGNORE INTO groups (name, code, owner_id, created_at) VALUES (?, ?, ?, ?) RETURNING id").bind(name, code, user.id, now()).first();
    if (g) {
      await db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)").bind(g.id, user.id, now()).run();
      return { id: g.id, code };
    }
  }
  throw new HttpError(500, "Couldn't create the group. Try again.");
}

async function joinGroup(db, user, body) {
  const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const g = await db.prepare("SELECT id, owner_id FROM groups WHERE code = ?").bind(code).first();
  if (!g) throw new HttpError(404, "No group has that code. Check it and try again.");
  const already = await db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?").bind(g.id, user.id).first();
  if (already) return { id: g.id };
  const n = await db.prepare("SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?").bind(g.id).first();
  if (n.n >= LIMITS.members) throw new HttpError(400, `That group is full (${LIMITS.members} people).`);
  const c = await counts(db, user.id);
  if (c.joined >= LIMITS.joined) throw new HttpError(400, `You can join up to ${LIMITS.joined} groups. Leave one to join another.`);
  await db.prepare("INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)").bind(g.id, user.id, now()).run();
  return { id: g.id };
}

async function groupDetail(db, user, id, q) {
  const g = await db.prepare("SELECT g.*, u.display_name AS owner_name FROM groups g JOIN users u ON u.id = g.owner_id WHERE g.id = ?").bind(id).first();
  const member = g && await db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?").bind(id, user.id).first();
  if (!member) throw new HttpError(404, "You're not in that group.");
  const members = (await db.prepare("SELECT u.id, u.display_name FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY m.joined_at").bind(id).all()).results;
  const base = { id: g.id, name: g.name, code: g.code, ownerName: g.owner_name, owner: g.owner_id === user.id, members: members.length, limit: LIMITS.members };
  if (q.get("from") != null) {
    const from = dayParam(q.get("from")), to = Math.max(from, dayParam(q.get("to")));
    const rows = (await db.prepare(
      "SELECT r.user_id, COUNT(*) AS days, SUM(r.total) AS total FROM results r JOIN group_members m ON m.user_id = r.user_id WHERE m.group_id = ? AND r.day BETWEEN ? AND ? GROUP BY r.user_id ORDER BY total DESC"
    ).bind(id, from, to).all()).results;
    const names = Object.fromEntries(members.map((m) => [m.id, m.display_name]));
    return { ...base, month: rows.map((r) => ({ name: names[r.user_id], me: r.user_id === user.id, days: r.days, avg: Math.round(r.total / r.days), total: r.total })) };
  }
  const day = dayParam(q.get("day"));
  const rows = (await db.prepare(
    "SELECT r.user_id, r.r1, r.r2, r.r3, r.total FROM results r JOIN group_members m ON m.user_id = r.user_id WHERE m.group_id = ? AND r.day = ? ORDER BY r.total DESC"
  ).bind(id, day).all()).results;
  const names = Object.fromEntries(members.map((m) => [m.id, m.display_name]));
  return { ...base, day, today: rows.map((r) => ({ name: names[r.user_id], me: r.user_id === user.id, r: [r.r1, r.r2, r.r3], total: r.total })), waiting: members.length - rows.length };
}

// Only the person who started a group can delete it, and it goes for everyone.
async function deleteGroup(db, uid, id) {
  const g = await db.prepare("SELECT owner_id FROM groups WHERE id = ?").bind(id).first();
  if (!g) return;
  if (g.owner_id !== uid) throw new HttpError(403, "Only the person who started this group can delete it.");
  await db.batch([
    db.prepare("DELETE FROM group_members WHERE group_id = ?").bind(id),
    db.prepare("DELETE FROM groups WHERE id = ?").bind(id)
  ]);
}

async function leaveGroup(db, uid, id) {
  const g = await db.prepare("SELECT owner_id FROM groups WHERE id = ?").bind(id).first();
  if (!g) return;
  await db.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").bind(id, uid).run();
  if (g.owner_id === uid) {
    const next = await db.prepare("SELECT user_id FROM group_members WHERE group_id = ? ORDER BY joined_at LIMIT 1").bind(id).first();
    if (next) await db.prepare("UPDATE groups SET owner_id = ? WHERE id = ?").bind(next.user_id, id).run();
    else await db.prepare("DELETE FROM groups WHERE id = ?").bind(id).run();
  }
}

/* ---------- helpers ---------- */

function cookie(request, name) {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}
function sessionCookie(value, maxAge, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `tv_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function b64url(bytes) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function unb64url(s) { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }

