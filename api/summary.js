// GET /api/summary?week_start=2026-11-02 -> haftalik aktivite ozeti + pipeline durumu
import { route, weeklySummary } from "./_lib/core.js";
export default route(["GET"], ({ query }) => weeklySummary(query));
