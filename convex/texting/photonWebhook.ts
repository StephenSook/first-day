import { ApiError, verifyWebhook } from "@photon-ai/api";
import type { ImessageMessageContent } from "@photon-ai/api/2026-07-01";
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { reportFailure } from "../report";
import { handleKey, messageTime, normalizeHandle, photonApi, textingOn } from "./photonSeats";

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
// Say why a delivery was set aside, never what it said or who sent it.
const skip = (reason: string) => {
  console.log(`photon webhook skipped: ${reason}`);
  return ok();
};
// These say the send will never work. Anything else may work on a retry of the same message.
const refusedForGood = (status: number) =>
  status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);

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
  if (!key) return skip("no texting key");
  if (message?.platform !== "imessage" || !message.content) return skip("not an iMessage");
  const project = process.env.PHOTON_PROJECT_ID;
  if (project && message.projectId !== project) return skip("other project");
  const from = message.sentBy;
  const senderId = message.receivedBy?.id;
  const spaceId = message.space?.id;
  if (typeof from?.handle !== "string" || (senderId && from.id === senderId))
    return skip("own line");
  const handle = normalizeHandle(from.handle);
  if (!handle) return skip("not a phone number");

  // Ignore typing and read receipts. The words never leave this function.
  const parts = message.content.type === "group" ? message.content.parts : [message.content];
  if (!Array.isArray(parts)) return ok();
  const texts = parts.flatMap((p) =>
    p?.type === "text" && typeof p.text === "string" ? [p.text] : [],
  );
  if (!texts.length) return ok();
  const text = texts.join("");
  const stop = text.replace(/\s/g, "").toLowerCase() === "stop";
  const sentAt = messageTime(message.createdAt, request.headers.get("webhook-timestamp"));
  const api = photonApi();
  const site = process.env.CONVEX_SITE_URL;
  if (
    !stop &&
    (!project ||
      sentAt === undefined ||
      !textingOn() ||
      !api ||
      !site ||
      typeof message.id !== "string" ||
      !message.id ||
      !senderId ||
      !spaceId ||
      message.space?.kind !== "direct")
  )
    return skip("missing field, texting off or not a direct chat");

  const seat = await ctx.runMutation(internal.texting.photonSeats.receive, {
    handleKey: await handleKey(handle, key),
    stop,
    sentAt,
    ...(!stop && {
      messageId: message.id,
      codes: [...text.matchAll(/(?:^|\D)(\d{4})(?!\d)/g)].map((m) => m[1]).slice(0, 5),
    }),
  });
  if (!seat || !api || !senderId || !spaceId) return ok();
  const giveUp = async (status?: number) => {
    await reportFailure(ctx, "photon send", status);
    // Only a first attempt is known not to have reached Photon before.
    if (seat !== "hint" && seat.fresh)
      await ctx.runMutation(internal.texting.photonSeats.unsend, {
        seatId: seat.seatId,
        messageId: message.id ?? "",
      });
    return skip("send refused");
  };

  let failed: boolean;
  try {
    const result = await api.client.projects.sendMessage({
      path: { id: api.projectId },
      // One key per message and film. Should a redelivery of a text that held two codes reach
      // the second film after the first seat is gone, it sends that film rather than replaying
      // the first one's result; the sender knew both codes.
      headers: {
        idempotencyKey:
          seat === "hint" ? `reply-${message.id}` : `reply-${message.id}-${seat.seatId}`,
      },
      body: {
        senderId,
        spaceId,
        content: {
          type: "text",
          format: "plain",
          text:
            seat === "hint"
              ? "Please send the 4-digit code from the First Day screen."
              : `Here is the film from First Day: ${site}/film#${seat.filmKey}`,
        },
      },
    });
    failed = result.status === "failed";
  } catch (error) {
    // Photon's errors can contain the sender's details, so only the status is read.
    if (error instanceof ApiError && refusedForGood(error.status))
      return await giveUp(error.status);
    await reportFailure(ctx, "photon send", error instanceof ApiError ? error.status : undefined);
    // Photon retries the same message, and the same key keeps it to one film.
    return new Response("retry", { status: 500 });
  }
  // Outside the try, so a failed clean-up is not reported as a second failed send.
  if (failed) return await giveUp();
  if (seat !== "hint")
    await ctx.runMutation(internal.texting.photonSeats.finish, {
      seatId: seat.seatId,
      messageId: message.id ?? "",
    });
  return ok();
});
