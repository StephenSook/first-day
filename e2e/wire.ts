import type { Page } from "@playwright/test";

/**
 * Sits between the page and the backend. `hold()` keeps back the live updates of the page's
 * queries, so the page has not yet seen an erase when it answers. `release()` lets them through.
 * `holdNextTell()` keeps back the server's reply to the next correction until `held()` is called.
 */
export async function between(page: Page) {
  const state = {
    holding: false,
    tellHeld: false,
    held: undefined as (() => void) | undefined,
    queue: [] as (() => void)[],
  };
  await page.routeWebSocket(/:3210\/api\/.+\/sync/, (ws) => {
    const server = ws.connectToServer();
    const waiting = new Set<number>();
    ws.onMessage((message) => {
      const sent =
        typeof message === "string" && message.startsWith("{") ? JSON.parse(message) : {};
      if (state.tellHeld && sent.type === "Mutation" && /^visits(\.js)?:tell$/.test(sent.udfPath)) {
        state.tellHeld = false;
        waiting.add(sent.requestId);
      }
      server.send(message);
    });
    server.onMessage((message) => {
      const got = typeof message === "string" && message.startsWith("{") ? JSON.parse(message) : {};
      if (got.type === "MutationResponse" && waiting.has(got.requestId)) {
        waiting.delete(got.requestId);
        state.held = () => ws.send(message);
        return;
      }
      if (state.holding && got.type === "Transition")
        return void state.queue.push(() => ws.send(message));
      ws.send(message);
    });
  });
  return {
    hold: () => void (state.holding = true),
    release: () => {
      state.holding = false;
      for (const send of state.queue.splice(0)) send();
    },
    holdNextTell: () => void (state.tellHeld = true),
    held: () => state.held,
  };
}
