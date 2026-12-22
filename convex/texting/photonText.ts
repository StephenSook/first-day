/** A phone number in international form. US numbers may be written without +1. */
export function normalizeHandle(raw: string): string | null {
  const s = raw.trim();
  if (s.length > 254) return null;
  const compact = s.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  if (/^[2-9]\d{9}$/.test(compact)) return `+1${compact}`;
  if (/^1[2-9]\d{9}$/.test(compact)) return `+${compact}`;
  return null;
}

/** The same number finds its seats without keeping the number. */
export async function handleKey(handle: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(handle));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function messageTime(createdAt: unknown, timestamp: string | null) {
  const sent = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  if (Number.isFinite(sent)) return sent;
  if (!timestamp || !/^\d+$/.test(timestamp)) return undefined;
  const signed = Number(timestamp) * 1000;
  return Number.isSafeInteger(signed) ? signed : undefined;
}
