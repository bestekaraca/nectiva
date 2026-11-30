// POST /api/note -> firmaya not / aktivite ekle (arama, mail, toplanti...)
import { route, addNote } from "./_lib/core.js";
export default route(["POST"], ({ body }) => addNote(body));
