import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval(
  "release expired text seats",
  { minutes: 10 },
  internal.texting.photonSeats.sweep,
  {},
);
crons.daily("erase old visits", { hourUTC: 9, minuteUTC: 0 }, internal.visits.sweep, {});
crons.daily("erase old family jobs", { hourUTC: 9, minuteUTC: 20 }, internal.work.sweep, {});

export default crons;
