// Daily: deletes screenshots older than 90 days (and their open counters).
import { miniShots } from "../lib/store.mjs";
import { imgKey, cntKey, shotExpired } from "../lib/shot.mjs";

export default async () => {
  const st = miniShots(); let gone = 0;
  const { blobs } = await st.list({ prefix: "s/" });
  for (const b of blobs || []) {
    const m = await st.getMetadata(b.key).catch(() => null);
    const at = m && m.metadata && m.metadata.at;
    if (!at || shotExpired(at)) { const id = b.key.slice(2); await st.delete(imgKey(id)).catch(() => {}); await st.delete(cntKey(id)).catch(() => {}); gone++; }
  }
  console.log("mini-shot-clean: deleted", gone);
};

export const config = { schedule: "17 6 * * *" };
