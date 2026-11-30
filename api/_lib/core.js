// Nectiva API - ortak mantik
// Bu kod SADECE sunucuda (Vercel) calisir. Supabase "service role" anahtari tarayiciya asla gitmez.
// Guvenlik tasarimi:
//   * Her istek NECTIVA_API_KEY ile dogrulanir
//   * Veri her zaman NECTIVA_USER_ID ile sinirlanir (service role RLS'i asar, o yuzden biz filtreleriz)
//   * Silme islemi YOK (asistan yanlislikla veri silemez), sadece okuma / not ekleme / sinirli guncelleme
//   * E-posta ve telefon varsayilan olarak GIZLI (include_contacts=true ile acilir)
import crypto from "node:crypto";

export const STAGES = ["yeni", "iletisimde", "demo", "teklif", "muzakere", "kazanildi", "freeze", "kaybedildi"];
export const ACTIVE_STAGES = ["iletisimde", "demo", "teklif", "muzakere"];
export const NOTE_TYPES = ["note", "call", "email", "meeting", "meeting_planned", "proposal"];
export const ACTIVITY_TYPES = ["call", "email", "meeting", "meeting_planned", "proposal"];
export const TEMPERATURES = ["Sıcak", "Ilık", "Soğuk"];
const STAGE_WEIGHT = { muzakere: 4, teklif: 3, demo: 2, iletisimde: 1 };

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// ---------- yardimcilar ----------
export const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Istanbul" });
const dayDiff = (fromISO, toISO) =>
  Math.round((Date.parse(toISO + "T00:00:00Z") - Date.parse(fromISO + "T00:00:00Z")) / 86400000);
export const addDaysISO = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const mondayOfISO = (iso) => {
  const dow = new Date(iso + "T00:00:00Z").getUTCDay(); // 0=Paz
  return addDaysISO(iso, -((dow + 6) % 7));
};
const norm = (s) =>
  String(s || "")
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const pgArr = (v) => encodeURIComponent(`{"${String(v).replace(/(["\\])/g, "\\$1")}"}`); // PostgREST dizi degeri

function validDate(v, name = "date") {
  if (!DATE.test(String(v)) || Number.isNaN(Date.parse(v))) throw new HttpError(400, `${name} YYYY-AA-GG bicimde olmali`);
  return String(v);
}

// ---------- ortam + Supabase ----------
function cfg() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const uid = process.env.NECTIVA_USER_ID;
  if (!url || !key || !uid) {
    throw new HttpError(500, "Sunucu ayari eksik: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ve NECTIVA_USER_ID (Vercel > Settings > Environment Variables)");
  }
  if (!UUID.test(uid)) throw new HttpError(500, "NECTIVA_USER_ID gecerli bir UUID olmali");
  return { url: url.replace(/\/$/, ""), key, uid };
}

async function sb(method, path, { body, prefer, headers } = {}) {
  const { url, key } = cfg();
  // Eski tip service_role anahtari JWT'dir (eyJ...): apikey + Authorization ikisiyle gider.
  // Yeni tip sb_secret_... anahtari JWT degildir: sadece apikey basligiyla gonderilir.
  const isJwt = key.split(".").length === 3;
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      ...(isJwt ? { Authorization: `Bearer ${key}` } : {}),
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...(headers || {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new HttpError(502, `Supabase hatasi (${res.status}): ${data?.message || text || res.statusText}`);
  return data;
}

// PostgREST tek istekte en fazla 1000 satir verir; sayfa sayfa hepsini al
async function fetchAll(path) {
  const out = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const page = await sb("GET", `${path}&limit=1000&offset=${offset}`);
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

// ---------- yetkilendirme + HTTP ----------
export function authorize(req) {
  const expected = process.env.NECTIVA_API_KEY;
  if (!expected || expected.length < 16) {
    throw new HttpError(500, "Sunucu ayari eksik: NECTIVA_API_KEY (en az 16 karakterlik uzun bir sifre)");
  }
  const h = req.headers || {};
  const bearer = String(h.authorization || "").replace(/^Bearer\s+/i, "");
  const fromUrl = new URL(req.url, "http://localhost").searchParams.get("key");
  const given = bearer || h["x-api-key"] || fromUrl || "";
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  if (!crypto.timingSafeEqual(a, b)) throw new HttpError(401, "Yetkisiz: gecerli bir API anahtari gerekli");
}

export function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(payload === undefined ? "" : JSON.stringify(payload));
}

export async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object") return req.body;
    try {
      return JSON.parse(req.body);
    } catch {
      throw new HttpError(400, "Gecersiz JSON govdesi");
    }
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Gecersiz JSON govdesi");
  }
}

export function route(methods, fn) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) throw new HttpError(405, `${req.method} desteklenmiyor (izinli: ${methods.join(", ")})`);
      authorize(req);
      const query = Object.fromEntries(new URL(req.url, "http://localhost").searchParams);
      delete query.key;
      const body = req.method === "GET" ? null : await readBody(req);
      const result = await fn({ method: req.method, query, body });
      send(res, result?._status || 200, result?._status ? { ...result, _status: undefined } : result);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
      console.error("Beklenmeyen hata:", e);
      send(res, 500, { error: "Sunucu hatasi" });
    }
  };
}

// ---------- firma bicimlendirme ----------
const LEAD_COLS =
  "id,company,contact_name,position,sector,stage,temperature,products,tags,value,next_action_date,next_action_note,followup_status,created_at,email,phone";
const NOTE_COLS = "id,date,type,text,created_at";

function shapeLead(row, { contacts = false, notesLimit = 5 } = {}) {
  const today = todayIST();
  const notes = [...(row.notes || [])].sort(
    (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.created_at || "") < (b.created_at || "") ? 1 : -1)
  );
  const acts = notes.filter((n) => ACTIVITY_TYPES.includes(n.type));
  const lastAct = acts[0] || null;
  const baseDate = lastAct?.date || String(row.created_at || today).slice(0, 10);
  const out = {
    id: row.id,
    company: row.company,
    contact: row.contact_name || "",
    position: row.position || "",
    sector: row.sector || "",
    stage: row.stage,
    temperature: row.temperature || "",
    products: row.products || [],
    tags: row.tags || [],
    value: Number(row.value) || 0,
    nextActionDate: row.next_action_date || null,
    nextActionNote: row.next_action_note || "",
    followupStatus: row.followup_status || "",
    createdAt: String(row.created_at || "").slice(0, 10),
    lastActivity: lastAct ? { date: lastAct.date, type: lastAct.type, text: clip(lastAct.text, 200) } : null,
    idleDays: dayDiff(baseDate, today), // son aktiviteden (yoksa olusturmadan) beri gecen gun
    noteCount: notes.length,
    recentNotes: notes.slice(0, notesLimit).map((n) => ({ id: n.id, date: n.date, type: n.type, text: clip(n.text, 400) })),
  };
  if (contacts) {
    out.email = row.email || "";
    out.phone = row.phone || "";
  }
  return out;
}

// firma adi ya da id'sinden tek bir firma bul
async function resolveLead(ref) {
  const r = String(ref || "").trim();
  if (!r) throw new HttpError(400, "firma (ad) ya da id gerekli");
  const { uid } = cfg();
  if (UUID.test(r)) {
    const rows = await sb("GET", `leads?user_id=eq.${uid}&id=eq.${r}&select=id,company,stage`);
    if (!rows.length) throw new HttpError(404, "Firma bulunamadi");
    return rows[0];
  }
  const rows = await fetchAll(`leads?user_id=eq.${uid}&select=id,company,stage&order=created_at.asc`);
  const q = norm(r);
  const pick = (list, why) => {
    if (list.length === 1) return list[0];
    if (list.length > 1)
      throw new HttpError(409, `${why}: tam adi ya da id ver`, {
        options: list.slice(0, 10).map((x) => ({ id: x.id, company: x.company, stage: x.stage })),
      });
    return null;
  };
  return (
    pick(rows.filter((x) => norm(x.company) === q), "Ayni adda birden fazla firma var") ||
    pick(rows.filter((x) => norm(x.company).startsWith(q)), "Birden fazla firma eslesti") ||
    pick(rows.filter((x) => norm(x.company).includes(q)), "Birden fazla firma eslesti") ||
    (() => {
      throw new HttpError(404, `"${r}" adinda firma bulunamadi`);
    })()
  );
}

// ---------- islemler ----------
export async function listLeads(p = {}) {
  const { uid } = cfg();
  const f = [];
  if (p.stage) {
    if (!STAGES.includes(p.stage)) throw new HttpError(400, `stage su degerlerden biri olmali: ${STAGES.join(", ")}`);
    f.push(`stage=eq.${p.stage}`);
  }
  if (p.temperature) f.push(`temperature=eq.${encodeURIComponent(p.temperature)}`);
  if (p.product) f.push(`products=cs.${pgArr(p.product)}`);
  if (p.tag) f.push(`tags=cs.${pgArr(p.tag)}`);
  const rows = await fetchAll(
    `leads?user_id=eq.${uid}${f.length ? "&" + f.join("&") : ""}&select=${LEAD_COLS},notes(${NOTE_COLS})&order=created_at.desc`
  );
  const contacts = String(p.include_contacts) === "true";
  let list = rows.map((r) => shapeLead(r, { contacts, notesLimit: 3 }));
  if (p.q) {
    const q = norm(p.q);
    list = list.filter((l) => norm(l.company).includes(q) || norm(l.contact).includes(q));
  }
  if (p.stale_days !== undefined && p.stale_days !== "") {
    const n = Math.max(0, parseInt(p.stale_days, 10) || 0);
    list = list.filter((l) => ACTIVE_STAGES.includes(l.stage) && l.idleDays >= n).sort((a, b) => b.idleDays - a.idleDays);
  }
  const limit = Math.min(200, Math.max(1, parseInt(p.limit, 10) || 50));
  const offset = Math.max(0, parseInt(p.offset, 10) || 0);
  return { total: list.length, returned: Math.min(limit, Math.max(0, list.length - offset)), offset, leads: list.slice(offset, offset + limit) };
}

export async function getLead(p = {}) {
  const { uid } = cfg();
  const lead = await resolveLead(p.firma || p.id);
  const rows = await sb("GET", `leads?user_id=eq.${uid}&id=eq.${lead.id}&select=${LEAD_COLS},notes(${NOTE_COLS})`);
  return shapeLead(rows[0], { contacts: String(p.include_contacts) === "true", notesLimit: 40 });
}

export async function addNote(p = {}) {
  const text = String(p.text || "").trim();
  if (!text) throw new HttpError(400, "text (not metni) gerekli");
  if (text.length > 2000) throw new HttpError(400, "text en fazla 2000 karakter olabilir");
  const type = p.type || "note";
  if (!NOTE_TYPES.includes(type)) throw new HttpError(400, `type su degerlerden biri olmali: ${NOTE_TYPES.join(", ")}`);
  const date = p.date ? validDate(p.date) : todayIST();
  const lead = await resolveLead(p.lead_id || p.firma);
  // Ayni not ayni gun tekrar gonderilirse (yeniden deneme) cift kayit olusmasin
  const dup = await sb(
    "GET",
    `notes?lead_id=eq.${lead.id}&date=eq.${date}&type=eq.${type}&text=eq.${encodeURIComponent(text)}&select=id&limit=1`
  );
  if (dup.length) return { ok: true, duplicate: true, company: lead.company, note: { id: dup[0].id, date, type, text } };
  const base = { lead_id: lead.id, text, type, date };
  let rows;
  try {
    rows = await sb("POST", "notes", { body: { ...base, source: "api" }, prefer: "return=representation" });
  } catch (e) {
    if (!/source/i.test(e.message)) throw e;
    rows = await sb("POST", "notes", { body: base, prefer: "return=representation" }); // source kolonu yoksa onsuz kaydet
  }
  return { _status: 201, ok: true, company: lead.company, note: { id: rows[0].id, date: rows[0].date, type: rows[0].type, text: rows[0].text } };
}

export async function updateLead(p = {}) {
  const { uid } = cfg();
  const lead = await resolveLead(p.lead_id || p.firma);
  const cur = (await sb("GET", `leads?user_id=eq.${uid}&id=eq.${lead.id}&select=stage,tags,temperature,next_action_date,next_action_note,value`))[0];
  const patch = {};
  const changed = [];
  if (p.stage !== undefined) {
    if (!STAGES.includes(p.stage)) throw new HttpError(400, `stage su degerlerden biri olmali: ${STAGES.join(", ")}`);
    if (p.stage !== cur.stage) {
      patch.stage = p.stage;
      changed.push(`asama: ${cur.stage} -> ${p.stage}`);
    }
  }
  if (p.temperature !== undefined) {
    if (p.temperature !== "" && !TEMPERATURES.includes(p.temperature))
      throw new HttpError(400, `temperature su degerlerden biri olmali: ${TEMPERATURES.join(", ")} (bos string = temizle)`);
    patch.temperature = p.temperature;
    changed.push(`sicaklik: ${cur.temperature || "-"} -> ${p.temperature || "-"}`);
  }
  if (p.next_action_date !== undefined) {
    patch.next_action_date = p.next_action_date === null || p.next_action_date === "" ? null : validDate(p.next_action_date, "next_action_date");
    patch.followup_status = "takip_edilecek"; // yeni takip tarihi: tekrar yapilacaklar listesine dussun
    changed.push(`takip tarihi: ${cur.next_action_date || "-"} -> ${patch.next_action_date || "-"}`);
  }
  if (p.next_action_note !== undefined) {
    patch.next_action_note = String(p.next_action_note).slice(0, 500);
    changed.push("takip notu guncellendi");
  }
  if (p.value !== undefined) {
    const v = Number(p.value);
    if (!Number.isFinite(v) || v < 0) throw new HttpError(400, "value 0 veya pozitif bir sayi olmali");
    patch.value = v;
    changed.push(`deger: ${cur.value} -> ${v}`);
  }
  if (p.tags_add !== undefined) {
    const add = (Array.isArray(p.tags_add) ? p.tags_add : [p.tags_add]).map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
    const merged = [...new Set([...(cur.tags || []), ...add])];
    if (merged.length !== (cur.tags || []).length) {
      patch.tags = merged;
      changed.push(`etiket eklendi: ${add.join(", ")}`);
    }
  }
  if (!Object.keys(patch).length) {
    if (changed.length === 0 && Object.keys(p).some((k) => ["stage", "tags_add"].includes(k))) return { ok: true, company: lead.company, unchanged: true };
    throw new HttpError(400, "Guncellenecek alan yok. Izinli alanlar: stage, temperature, next_action_date, next_action_note, value, tags_add");
  }
  const rows = await sb("PATCH", `leads?user_id=eq.${uid}&id=eq.${lead.id}`, { body: patch, prefer: "return=representation" });
  if (patch.stage) {
    // izlenebilirlik: asama degisikligi not olarak da kaydedilir
    const text = `Aşama güncellendi: ${cur.stage} → ${patch.stage} (asistan/API)`;
    await sb("POST", "notes", { body: { lead_id: lead.id, text, type: "note", date: todayIST() } }).catch(() => {});
  }
  return { ok: true, company: lead.company, changed, lead: { id: rows[0].id, stage: rows[0].stage, temperature: rows[0].temperature || "", nextActionDate: rows[0].next_action_date, nextActionNote: rows[0].next_action_note || "", value: Number(rows[0].value) || 0 } };
}

export async function createLead(p = {}) {
  const { uid } = cfg();
  const company = String(p.company || "").trim();
  if (!company) throw new HttpError(400, "company (firma adi) gerekli");
  const stage = p.stage || "yeni";
  if (!STAGES.includes(stage)) throw new HttpError(400, `stage su degerlerden biri olmali: ${STAGES.join(", ")}`);
  const existing = (await fetchAll(`leads?user_id=eq.${uid}&select=id,company,stage`)).filter((r) => norm(r.company) === norm(company));
  if (existing.length) throw new HttpError(409, "Bu firma zaten var", { existing: existing.map((x) => ({ id: x.id, company: x.company, stage: x.stage })) });
  const row = {
    user_id: uid,
    company,
    contact_name: String(p.contact_name || "").slice(0, 200),
    position: String(p.position || "").slice(0, 200),
    sector: String(p.sector || "").slice(0, 200),
    stage,
    value: 0,
    products: Array.isArray(p.products) ? p.products.map(String).slice(0, 10) : [],
    tags: Array.isArray(p.tags) ? p.tags.map(String).slice(0, 10) : [],
  };
  const rows = await sb("POST", "leads", { body: row, prefer: "return=representation" });
  if (p.note) await addNote({ lead_id: rows[0].id, text: p.note, type: "note" });
  return { _status: 201, ok: true, lead: { id: rows[0].id, company: rows[0].company, stage: rows[0].stage } };
}

export async function weeklySummary(p = {}) {
  const { uid } = cfg();
  const start = p.week_start ? validDate(p.week_start, "week_start") : mondayOfISO(todayIST());
  const end = addDaysISO(start, 6);
  const types = ACTIVITY_TYPES.join(",");
  const rows = await fetchAll(
    `leads?user_id=eq.${uid}&select=id,company,stage,notes!inner(date,type,text)&notes.date=gte.${start}&notes.date=lte.${end}&notes.type=in.(${types})`
  );
  const logs = await sb("GET", `activity_logs?user_id=eq.${uid}&date=gte.${start}&date=lte.${end}&select=type,note,date&order=date.asc`);
  const totals = Object.fromEntries(ACTIVITY_TYPES.map((t) => [t, 0]));
  const byCompany = rows
    .map((r) => {
      const items = [...r.notes].sort((a, b) => (a.date < b.date ? -1 : 1));
      for (const n of items) totals[n.type]++;
      return { company: r.company, stage: r.stage, items: items.map((n) => ({ date: n.date, type: n.type, text: clip(n.text, 300) })) };
    })
    .sort((a, b) => b.items.length - a.items.length);
  for (const l of logs) if (totals[l.type] !== undefined) totals[l.type]++;
  const stageRows = await fetchAll(`leads?user_id=eq.${uid}&select=stage`);
  const byStage = {};
  for (const s of stageRows) byStage[s.stage] = (byStage[s.stage] || 0) + 1;
  return {
    week: { start, end },
    totals: { ...totals, companiesTouched: byCompany.length },
    byCompany,
    generalLog: logs.map((l) => ({ date: l.date, type: l.type, text: clip(l.note, 300) })),
    pipeline: { total: stageRows.length, byStage },
  };
}

export async function actionCandidates(p = {}) {
  const { uid } = cfg();
  const staleDays = Math.max(1, parseInt(p.stale_days, 10) || 14);
  const today = todayIST();
  const rows = await fetchAll(`leads?user_id=eq.${uid}&stage=in.(yeni,iletisimde,demo,teklif,muzakere)&select=${LEAD_COLS},notes(${NOTE_COLS})&order=created_at.desc`);
  const leads = rows.map((r) => shapeLead(r, { notesLimit: 0 }));
  const raw = new Map(rows.map((r) => [r.id, r]));
  const slim = (l, extra = {}) => ({
    id: l.id, company: l.company, contact: l.contact, stage: l.stage, temperature: l.temperature, value: l.value,
    idleDays: l.idleDays, nextActionDate: l.nextActionDate, nextActionNote: clip(l.nextActionNote, 160),
    lastActivity: l.lastActivity, ...extra,
  });
  const prio = (a, b) =>
    (STAGE_WEIGHT[b.stage] || 0) - (STAGE_WEIGHT[a.stage] || 0) ||
    (b.temperature === "Sıcak") - (a.temperature === "Sıcak") ||
    b.value - a.value ||
    b.idleDays - a.idleDays;
  const sorted = (arr) => arr.sort(prio);
  const open = leads.filter((l) => ACTIVE_STAGES.includes(l.stage) || l.stage === "yeni");
  const pending = (l) => l.nextActionDate && l.followupStatus !== "arandi";

  const overdue = sorted(open.filter((l) => pending(l) && l.nextActionDate < today).map((l) => slim(l, { overdueDays: dayDiff(l.nextActionDate, today) })));
  const dueToday = sorted(open.filter((l) => pending(l) && l.nextActionDate === today).map((l) => slim(l)));
  const stale = sorted(leads.filter((l) => ACTIVE_STAGES.includes(l.stage) && l.idleDays >= staleDays).map((l) => slim(l)));
  const hotIdle = sorted(leads.filter((l) => l.temperature === "Sıcak" && ["yeni", "iletisimde", "demo"].includes(l.stage) && l.idleDays >= 7).map((l) => slim(l)));
  const proposalsWaiting = sorted(
    leads
      .filter((l) => l.stage === "teklif")
      .map((l) => {
        const props = (raw.get(l.id).notes || []).filter((n) => n.type === "proposal").sort((a, b) => (a.date < b.date ? 1 : -1));
        const since = props[0] ? dayDiff(props[0].date, today) : null;
        return { l, since };
      })
      .filter((x) => x.since === null || x.since >= 7)
      .map((x) => slim(x.l, { daysSinceProposal: x.since }))
  );
  const plannedMeetingsToConfirm = sorted(
    leads
      .map((l) => {
        const ns = raw.get(l.id).notes || [];
        const planned = ns.filter((n) => n.type === "meeting_planned").sort((a, b) => (a.date < b.date ? 1 : -1))[0];
        if (!planned) return null;
        const doneAfter = ns.some((n) => n.type === "meeting" && n.date >= planned.date);
        const age = dayDiff(planned.date, today);
        return !doneAfter && age >= 3 && age <= 30 ? { l, planned, age } : null;
      })
      .filter(Boolean)
      .map((x) => slim(x.l, { plannedNote: clip(x.planned.text, 160), plannedLoggedDaysAgo: x.age }))
  );
  const untouchedNew = leads.filter((l) => l.stage === "yeni" && !l.lastActivity).length;

  const N = 15;
  return {
    today,
    staleDays,
    howToRead:
      "Bunlar kural tabanli ADAY listeleridir (her liste en fazla " + N + " kayit; counts tam sayiyi gosterir). Oncelik: asama (muzakere > teklif > demo > iletisimde), sicaklik, deger, bekleme suresi. " +
      "overdue: takip tarihi gecmis. stale: aktif asamada uzun suredir aktivite yok. hotIdle: Sicak ama 7+ gundur dokunulmamis. " +
      "proposalsWaiting: teklif asamasinda, son teklif 7+ gun once. plannedMeetingsToConfirm: toplanti planlandi ama yapildi diye kayit yok.",
    counts: { overdue: overdue.length, dueToday: dueToday.length, stale: stale.length, hotIdle: hotIdle.length, proposalsWaiting: proposalsWaiting.length, plannedMeetingsToConfirm: plannedMeetingsToConfirm.length, untouchedNew },
    overdue: overdue.slice(0, N),
    dueToday: dueToday.slice(0, N),
    stale: stale.slice(0, N),
    hotIdle: hotIdle.slice(0, N),
    proposalsWaiting: proposalsWaiting.slice(0, N),
    plannedMeetingsToConfirm: plannedMeetingsToConfirm.slice(0, N),
  };
}
