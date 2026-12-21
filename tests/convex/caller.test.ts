import { describe, expect, test } from "vitest";
import { homeOf } from "../../convex/caller";

describe("homeOf", () => {
  test("every way of writing one home's addresses gives the same home", () => {
    const home = homeOf("2001:db8:0:0:1:2:3:4");
    expect(homeOf("2001:db8::9:8:7:6")).toBe(home);
    expect(homeOf("2001:0DB8:0000:0000:ffff::1")).toBe(home);
    expect(homeOf("2001:db8::1")).toBe(home);
    expect(homeOf("2001:db8:0:1::1")).not.toBe(home);
  });

  test("keeps the whole of an IPv4 address, however it arrives", () => {
    expect(homeOf("203.0.113.7")).toBe("203.0.113.7");
    expect(homeOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
});
