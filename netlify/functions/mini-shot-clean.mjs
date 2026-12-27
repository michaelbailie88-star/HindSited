// Daily: deletes screenshots older than 90 days (with their open counters and live design pages).
import { miniShots } from "../lib/store.mjs";
import { imgKey, cntKey, pageKey, shotExpired } from "../lib/shot.mjs";

export default async () => {
  const st = miniShots(); let gone = 0;
  const { blobs } = await st.list({ prefix: "s/" });
  for (const b of blobs || []) {
    const m = await st.getMetadata(b.key).catch(() => null);
    const at = m && m.metadata && m.metadata.at;
    if (!at || shotExpired(at)) { const id = b.key.slice(2); await st.delete(imgKey(id)).catch(() => {}); await st.delete(cntKey(id)).catch(() => {}); await st.delete(pageKey(id)).catch(() => {}); gone++; }
  }
  for (const b of (await st.list({ prefix: "p/" })).blobs || []) { // where-it-stands records of pictures that are gone by now
    const rec = await st.get(b.key, { type: "json" }).catch(() => null);
    if (!rec || shotExpired(rec.at || rec.startedAt)) await st.delete(b.key).catch(() => {});
  }
  console.log("mini-shot-clean: deleted", gone);
};

export const config = { schedule: "17 6 * * *" };
