import * as Sentry from "@sentry/react";
import { afterAll, expect, test } from "vitest";
import { LEFT_OUT, NO_MESSAGE, sentryOptions } from "./report";

// The real Sentry package, started with the live page's options, with a transport that keeps
// each envelope here instead of sending it. Nothing leaves this machine.
const sent: string[] = [];
const decode = (body: string | Uint8Array) =>
  typeof body === "string" ? body : new TextDecoder().decode(body);

afterAll(() => Sentry.close());

const token = "e172f70a-921a-44a4-a499-bd2ed7fd4db4";
const filmKey = "B640EA62-4CA4-4ECF-A49D-C4304307AF6A";
const words = "plant the marigold";

const brokenJson = () => {
  try {
    JSON.parse(`{"type":"Turn","transcript":"${words}`);
  } catch (error) {
    return error;
  }
};

test("the real Sentry package sends each error without keys or anyone's words", async () => {
  history.replaceState(null, "", `/film?with=${token}#${filmKey}`);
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

  Sentry.addBreadcrumb({ category: "ui.input", message: words });
  const errors: unknown[] = [
    Object.assign(new Error(`could not open ${token}.${filmKey}`), { words }),
    new Error(words),
    new Error("outer", { cause: new Error(words) }),
    words,
    { [words]: 1 },
    brokenJson(),
    Object.assign(new Error("x"), { name: "marigold" }),
    new AggregateError([new Error(words)], words),
  ];
  for (const error of errors) Sentry.captureException(error, { extra: { words } });
  expect(await Sentry.flush(2000)).toBe(true);

  // Every error was reported, so the checks below look at real envelopes.
  expect(sent).toHaveLength(errors.length);
  const all = sent.join("\n");
  expect(all).toContain(NO_MESSAGE);
  expect(all).toContain("SyntaxError");
  expect(all).toContain("test-build");
  for (const secret of [token, filmKey, filmKey.toLowerCase(), "with=", "marigold"]) {
    expect(all).not.toContain(secret);
  }
});
