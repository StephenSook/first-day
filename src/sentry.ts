// Only what src/report.ts uses, so the lazily loaded chunk carries no unused parts of Sentry.
export { captureException, init } from "@sentry/react";
