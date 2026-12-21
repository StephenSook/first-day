// Every module convexTest() needs, plus _generated so it can find the root. No test files.
export const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"] as unknown as string);
