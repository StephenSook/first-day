import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { webhook } from "./texting/photonWebhook";

const http = httpRouter();
http.route({ path: "/photon/webhook", method: "POST", handler: webhook });

/** Answers as soon as the functions are live. The browser tests wait for it. */
http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => Response.json({ ok: true })),
});

export default http;
