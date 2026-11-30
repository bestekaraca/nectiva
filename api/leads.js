// GET  /api/leads   -> firma listesi (filtreli)   | POST /api/leads -> yeni firma
import { route, listLeads, createLead } from "./_lib/core.js";
export default route(["GET", "POST"], ({ method, query, body }) => (method === "POST" ? createLead(body) : listLeads(query)));
