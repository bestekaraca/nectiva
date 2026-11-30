// GET /api/lead?firma=Bellona  -> tek firma + notlari | PATCH /api/lead -> sinirli guncelleme
import { route, getLead, updateLead } from "./_lib/core.js";
export default route(["GET", "PATCH"], ({ method, query, body }) => (method === "PATCH" ? updateLead(body) : getLead(query)));
