// MCP (Model Context Protocol) uc noktasi - Claude'a "baglayici (connector)" olarak eklenir.
// Streamable HTTP, JSON-RPC 2.0. Adres:  https://<alan-adin>/api/mcp?key=<NECTIVA_API_KEY>
import { authorize, send, readBody, HttpError } from "./_lib/core.js";
import { TOOLS } from "./_lib/tools.js";

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handleMessage(m) {
  const { id, method, params } = m || {};
  if (id === undefined) return null; // bildirim (notifications/initialized vb.): cevap yok
  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0", id,
        result: {
          protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "nectiva", version: "1.0.0" },
          instructions:
            "Nectiva satis CRM'i. Once action_candidates ve weekly_summary ile durumu gor; kayit eklemeden/guncellemeden once kullaniciya ne yapacagini soyle. Silme yoktur.",
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } };
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return rpcError(id, -32602, `Bilinmeyen arac: ${params?.name}`);
      try {
        const out = await tool.run(params?.arguments || {});
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], isError: false } };
      } catch (e) {
        const detail = e instanceof HttpError ? { error: e.message, ...(e.extra || {}) } : { error: "Sunucu hatasi" };
        if (!(e instanceof HttpError)) console.error("MCP arac hatasi:", e);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(detail, null, 2) }], isError: true } };
      }
    }
    default:
      return rpcError(id, -32601, `Desteklenmeyen yontem: ${method}`);
  }
}

export default async function handler(req, res) {
  try {
    authorize(req);
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new HttpError(405, "Bu uc nokta sadece POST (MCP) kabul eder");
    }
    const msg = await readBody(req);
    if (Array.isArray(msg)) {
      const out = (await Promise.all(msg.map(handleMessage))).filter(Boolean);
      return out.length ? send(res, 200, out) : send(res, 202);
    }
    const out = await handleMessage(msg);
    return out ? send(res, 200, out) : send(res, 202);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error("MCP hatasi:", e);
    send(res, 500, { error: "Sunucu hatasi" });
  }
}
