// GET /api/actions?stale_days=14 -> aksiyon ADAYLARI (gecikmis takip, uzun suredir sessiz firmalar, bekleyen teklifler...)
import { route, actionCandidates } from "./_lib/core.js";
export default route(["GET"], ({ query }) => actionCandidates(query));
