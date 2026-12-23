/** A job a family asked for. Random, so its name is as hard to guess as a visit's keys. */
export const MADE = /^made-[A-Za-z0-9_-]{16,40}$/;
export const isMade = (slug: string) => MADE.test(slug);
