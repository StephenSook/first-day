import { describe, expect, test } from "vitest";
import { landsOn } from "../../convex/listen";
import { isJob, jobFor, JOBS } from "../../jobs";
import { garden } from "../../jobs/garden";

describe("the jobs", () => {
  test("start with the garden, and each has its own name and title", () => {
    expect(JOBS.map((job) => job.slug)).toEqual(["garden", "bread", "fence"]);
    expect(new Set(JOBS.map((job) => job.title)).size).toBe(JOBS.length);
  });

  test.each(JOBS)("$slug has five steps, each with its own key in order", ({ steps }) => {
    expect(steps).toHaveLength(5);
    expect(new Set(steps.map((step) => step.key)).size).toBe(5);
    steps.forEach((step, i) => expect(step.key).toMatch(new RegExp(`^${i + 1}-[a-z]+$`)));
  });

  test.each(JOBS)("$slug: every tap lands on its own step", ({ steps }) => {
    for (const step of steps) {
      expect(step.taps.length).toBeGreaterThan(1);
      for (const tap of step.taps)
        expect([step.key, tap, landsOn(step, tap)]).toEqual([step.key, tap, true]);
    }
  });
});

describe("finding a job", () => {
  test("knows the three jobs and nothing else", () => {
    for (const job of JOBS) expect([job.slug, isJob(job.slug)]).toEqual([job.slug, true]);
    for (const slug of ["", "pottery", "Garden", "__proto__", "toString"]) {
      expect([slug, isJob(slug)]).toEqual([slug, false]);
    }
  });

  test("falls back to the garden for a visit it does not know", () => {
    expect(jobFor("bread").slug).toBe("bread");
    expect(jobFor("pottery")).toBe(garden);
    expect(jobFor(undefined)).toBe(garden);
  });
});
