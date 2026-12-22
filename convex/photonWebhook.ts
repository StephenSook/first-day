import { verifyWebhook } from "@photon-ai/api";
import type { ImessageMessageContent } from "@photon-ai/api/2026-07-01";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { photonApi, textingOn } from "./photonSeats";
import { handleKey, normalizeHandle } from "./photonText";

declare const process: { env: Record<string, string | undefined> };

/** Only the fields we read from a signed message. */
type Message = {
  id?: string;
  platform?: string;
  projectId?: string;
  createdAt?: string;
  sentBy?: { id?: string; handle?: string };
  receivedBy?: { id?: string };
  space?: { id?: string; kind?: string };
  content?: ImessageMessageContent;
};

const ok = () => new Response("ok");

export const webhook = httpAction(async (ctx, request) => {
  const secret = process.env.PHOTON_WEBHOOK_SECRET;
  const body = await request.text();
  let message: Message | undefined;
  try {
    if (!secret) return new Response("rejected", { status: 401 });
    const event = verifyWebhook(body, Object.fromEntries(request.headers), { secret });
    if (event.type !== "message.received" || event.apiVersion !== "2026-07-01") return ok();
    message = JSON.parse(body)?.data?.object;
  } catch {
    return new Response("rejected", { status: 401 });
  }

  const key = process.env.FD_PHOTON_HMAC_KEY;
  if (!key || message?.platform !== "imessage" || !message.content) return ok();
  if (message.projectId && message.projectId !== process.env.PHOTON_PROJECT_ID) return ok();
  const from = message.sentBy;
  const senderId = message.receivedBy?.id;
  const spaceId = message.space?.id;
  if (typeof from?.handle !== "string" || (senderId && from.id === senderId)) return ok();
  const handle = normalizeHandle(from.handle);
  if (!handle) return ok();

  // Ignore typing and read receipts. The words never leave this function.
  const parts = message.content.type === "group" ? message.content.parts : [message.content];
  if (!Array.isArray(parts)) return ok();
  const texts = parts.flatMap((p) =>
    p?.type === "text" && typeof p.text === "string" ? [p.text] : [],
  );
  if (!texts.length) return ok();
  const stop = texts.join("").replace(/\s/g, "").toLowerCase() === "stop";
  const api = photonApi();
  const site = process.env.CONVEX_SITE_URL;
  if (
    !stop &&
    (!textingOn() ||
      !api ||
      !site ||
      !message.id ||
      !senderId ||
      !spaceId ||
      (message.space?.kind && message.space.kind !== "direct"))
  )
    return ok();

  const sentAt = Date.parse(message.createdAt ?? "");
  const seat = await ctx.runMutation(internal.photonSeats.receive, {
    handleKey: await handleKey(handle, key),
    stop,
    ...(Number.isFinite(sentAt) ? { sentAt } : {}),
  });
  if (!seat || !api || !senderId || !spaceId) return ok();

  try {
    await api.client.projects.sendMessage({
      path: { id: api.projectId },
      headers: { idempotencyKey: `reply-${message.id}` },
      body: {
        senderId,
        spaceId,
        content: {
          type: "text",
          format: "plain",
          text: `Here is the film from First Day: ${site}/film#${seat.filmKey}`,
        },
      },
    });
  } catch {
    // Photon can retry the same message. Its errors can contain the sender's details.
    await ctx.runMutation(internal.photonSeats.finish, { seatId: seat.seatId, sent: false });
    return new Response("retry", { status: 500 });
  }
  await ctx.runMutation(internal.photonSeats.finish, { seatId: seat.seatId, sent: true });
  return ok();
});
