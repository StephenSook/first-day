import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CopyLink } from "./CopyLink";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "clipboard");
});

const LINK = "https://example.test/film#key";

/** A phone whose share sheet answers with `refusal`. */
function phone(refusal: Error) {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const share = vi.fn().mockRejectedValue(refusal);
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(
    <CopyLink link={LINK} share="The film">
      Send the film
    </CopyLink>,
  );
  return { share, writeText };
}

const send = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send the film" }));
  });

test("a share sheet that fails copies the link instead", async () => {
  const { share, writeText } = phone(new DOMException("Not allowed here", "NotAllowedError"));
  await send();
  expect(share).toHaveBeenCalled();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
  expect(screen.getByRole("status").textContent).toBe("Link copied");
});

test("closing the share sheet without choosing is not an error", async () => {
  const { share, writeText } = phone(new DOMException("Closed", "AbortError"));
  await send();
  expect(share).toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toBe("");
});
