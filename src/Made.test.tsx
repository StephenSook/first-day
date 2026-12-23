import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { dollars } from "./ledger";
import { MadePage } from "./Made";

const tally = vi.hoisted(() => vi.fn<() => unknown>());
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(query) === "work:tally" ? tally() : undefined,
  };
});

test("says how a typed job is made before its counts arrive, so the numbers under it stay put", () => {
  tally.mockReturnValue(undefined);
  const page = render(<MadePage />);
  const lead = screen.getByText(/The one exception is a job a family types in/);
  const counts = lead.querySelector("span")!;
  expect(counts.style.visibility).toBe("hidden");

  tally.mockReturnValue({ jobs: 3, ready: 2, dollars: 5.54 });
  page.rerender(<MadePage />);
  expect(screen.getByText(/The one exception is a job a family types in/)).toBe(lead);
  expect(lead.textContent).toContain(
    `So far 3 asked for, 2 made, ${dollars(5.54)} charged by Hedra.`,
  );
  expect(counts.style.visibility).toBe("");
});
