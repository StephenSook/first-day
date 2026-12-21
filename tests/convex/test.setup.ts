// Every module in convex/ that convexTest() needs, plus _generated so it can find the root.
export const modules = import.meta.glob("../../convex/**/*.ts");
