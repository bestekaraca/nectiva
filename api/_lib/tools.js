// MCP araclari: Claude'un cagirabilecegi islemler (REST uc noktalariyla ayni mantik)
import { STAGES, NOTE_TYPES, TEMPERATURES, listLeads, getLead, addNote, updateLead, createLead, weeklySummary, actionCandidates } from "./core.js";

const str = (description) => ({ type: "string", description });

export const TOOLS = [
  {
    name: "list_leads",
    description: "Nectiva'daki firmalari (fırsatlari) listeler. Aşama, sıcaklık, ürün, etiket, firma adı ve 'N gündür aktivite yok' ile filtrelenir. E-posta/telefon varsayilan olarak gizlidir.",
    inputSchema: {
      type: "object",
      properties: {
        stage: { type: "string", enum: STAGES, description: "Aşama" },
        q: str("Firma ya da kişi adında arama"),
        temperature: { type: "string", enum: TEMPERATURES },
        product: str("Ürün, örn: RedFlag"),
        tag: str("Etiket, örn: SAP"),
        stale_days: { type: "integer", description: "Aktif aşamadaki ve en az N gündür aktivite görmemiş firmalar" },
        limit: { type: "integer", description: "Varsayılan 50, en fazla 200" },
        include_contacts: { type: "boolean", description: "true ise e-posta/telefon da gelir (sadece gerekirse)" },
      },
    },
    run: (a) => listLeads({ ...a, include_contacts: String(!!a?.include_contacts) }),
  },
  {
    name: "get_lead",
    description: "Tek firmanın tüm bilgisi ve not geçmişi (son 40 not). 'firma' alanına firma adı ya da id ver.",
    inputSchema: { type: "object", properties: { firma: str("Firma adı ya da id"), include_contacts: { type: "boolean" } }, required: ["firma"] },
    run: (a) => getLead({ ...a, include_contacts: String(!!a?.include_contacts) }),
  },
  {
    name: "add_note",
    description: "Firmanın not geçmişine kayıt ekler (Pipeline'da görünür). type: call=arama, email=mail, meeting=toplantı yapıldı, meeting_planned=toplantı planlandı, proposal=teklif, note=genel not. Tarih verilmezse bugün.",
    inputSchema: {
      type: "object",
      properties: { firma: str("Firma adı ya da id"), text: str("Ne oldu"), type: { type: "string", enum: NOTE_TYPES }, date: str("YYYY-AA-GG (opsiyonel)") },
      required: ["firma", "text"],
    },
    run: (a) => addNote(a),
  },
  {
    name: "update_lead",
    description: "Firmayı sınırlı alanlarda günceller: stage, temperature, next_action_date (takip tarihi, null = temizle), next_action_note, value, tags_add. Silme yoktur. Aşama değişince otomatik not düşülür.",
    inputSchema: {
      type: "object",
      properties: {
        firma: str("Firma adı ya da id"),
        stage: { type: "string", enum: STAGES },
        temperature: { type: "string", enum: [...TEMPERATURES, ""] },
        next_action_date: { type: ["string", "null"], description: "YYYY-AA-GG" },
        next_action_note: str("Sonraki adım notu"),
        value: { type: "number", description: "Fırsat değeri (EUR)" },
        tags_add: { type: "array", items: { type: "string" } },
      },
      required: ["firma"],
    },
    run: (a) => updateLead(a),
  },
  {
    name: "create_lead",
    description: "Yeni firma ekler (aynı adda firma varsa hata verir).",
    inputSchema: {
      type: "object",
      properties: { company: str("Firma adı"), contact_name: str("Kişi"), position: str("Ünvan"), sector: str("Sektör"), stage: { type: "string", enum: STAGES }, products: { type: "array", items: { type: "string" } }, tags: { type: "array", items: { type: "string" } }, note: str("İlk not") },
      required: ["company"],
    },
    run: (a) => createLead(a),
  },
  {
    name: "weekly_summary",
    description: "Haftanın aktivite özeti: arama/mail/toplantı/teklif sayıları, firma bazlı yapılanlar ve pipeline aşama dağılımı. week_start verilmezse bu hafta (Pazartesi başlangıçlı).",
    inputSchema: { type: "object", properties: { week_start: str("Haftanın başlangıcı YYYY-AA-GG (opsiyonel)") } },
    run: (a) => weeklySummary(a),
  },
  {
    name: "action_candidates",
    description: "Aksiyon önerisi için kural tabanlı aday listeleri: takibi geçmiş firmalar, uzun süredir sessiz firmalar, sıcak ama dokunulmamışlar, bekleyen teklifler, yapıldığı teyit edilmemiş toplantılar. Öneriyi sen oluştur.",
    inputSchema: { type: "object", properties: { stale_days: { type: "integer", description: "Varsayılan 14" } } },
    run: (a) => actionCandidates(a),
  },
];
