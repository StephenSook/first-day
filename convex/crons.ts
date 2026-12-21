import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.daily("erase old visits", { hourUTC: 9, minuteUTC: 0 }, internal.visits.sweep, {});

export default crons;
