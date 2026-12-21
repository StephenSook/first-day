/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { JOBS } from "../jobs";
import { garden } from "../jobs/garden";

// Read from disk: the test runner hands every imported style sheet over empty.
const css = readFileSync("src/index.css", "utf8");

/** The custom properties set in one rule of the page's style sheet. */
function settings(selector: string) {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return undefined;
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]),
  );
}

/** How bright a colour looks, by the WCAG 2 formula. */
function brightness(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [brightness(a), brightness(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const root = settings(":root")!;
const colours = (slug: string) => ({ ...root, ...settings(`.world[data-job="${slug}"]`) });

describe("each job's page", () => {
  test("the garden's colours are the page's own", () => {
    expect(settings(`.world[data-job="${garden.slug}"]`)).toBeUndefined();
    expect(root).toMatchObject({ "--sky": "#f1e8d4", "--grass": "#a3aa69", "--horizon": "0.56" });
  });

  test.each(JOBS.filter((job) => job !== garden))("$slug has colours of its own", (job) => {
    const own = settings(`.world[data-job="${job.slug}"]`);
    expect(own).toBeDefined();
    expect(Object.keys(own!)).toEqual(expect.arrayContaining(["--sky", "--grass", "--grass-deep"]));
  });

  test.each(JOBS)("$slug: the ground starts inside the picture", (job) => {
    const horizon = Number(colours(job.slug)["--horizon"]);
    expect(horizon).toBeGreaterThan(0.3);
    expect(horizon).toBeLessThan(0.9);
  });

  test.each(JOBS)("$slug: the words stay easy to read on every part of the page", (job) => {
    const page = colours(job.slug);
    for (const part of ["--sky", "--grass", "--grass-deep"]) {
      expect(page[part], part).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrast(page["--ink"], page[part]), part).toBeGreaterThanOrEqual(4.5);
    }
  });
});
