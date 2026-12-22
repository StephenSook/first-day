import * as Sentry from "@sentry/react";
import { afterAll, expect, test } from "vitest";
import { LEFT_OUT, sentryOptions } from "./report";

// The real Sentry package, started with the live page's options, with a transport that keeps
// each envelope here instead of sending it. Nothing leaves this machine.
const sent: string[] = [];
const decode = (body: string | Uint8Array) =>
  typeof body === "string" ? body : new TextDecoder().decode(body);

afterAll(() => Sentry.close());

const token = "e172f70a-921a-44a4-a499-bd2ed7fd4db4";
const filmKey = "B640EA62-4CA4-4ECF-A49D-C4304307AF6A";

test("the real Sentry package sends the error without keys or anyone's words", async () => {
  history.replaceState(null, "", `/film#${filmKey}`);
  Sentry.init({
    ...sentryOptions("test-build"),
    transport: (options) =>
      Sentry.createTransport(options, async (request) => {
        sent.push(decode(request.body));
        return {};
      }),
  });
  const names =
    Sentry.getClient()
      ?.getOptions()
      .integrations.map(({ name }) => name) ?? [];
  expect(names).toContain("GlobalHandlers");
  for (const name of LEFT_OUT) expect(names).not.toContain(name);

  Sentry.addBreadcrumb({ category: "ui.input", message: "turn the shovel over" });
  const error = Object.assign(new Error(`could not open ${token}.${filmKey}`), {
    words: "turn the shovel over",
  });
  Sentry.captureException(error, { extra: { words: "turn the shovel over" } });
  expect(await Sentry.flush(2000)).toBe(true);

  const all = sent.join("\n");
  expect(all).toContain("could not open [key].[key]");
  expect(all).toContain("test-build");
  for (const secret of [token, filmKey, filmKey.toLowerCase(), "with=", "turn the shovel"]) {
    expect(all).not.toContain(secret);
  }
});
