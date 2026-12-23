import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { bread } from "../jobs/bread";
import { fence } from "../jobs/fence";
import { App } from "./App";
import { joinLink, keepJob, loadKeys, newKeys } from "./keys";
import type { Visit } from "./useVisit";

// Hold the first screen's write and the second screen's live answer independently.
const { get, erased, write, media, texting, ask, spoken, made } = vi.hoisted(() => ({
  /** The job of their own: whether the door is open, how it is coming, and the job itself. */
  made: {
    door: vi.fn<
      (now: number) => { open: boolean; again: number | null; next: number | null } | undefined
    >(),
    status: vi.fn<(token: string) => unknown>(),
    job: vi.fn<(slug: string) => unknown>(),
  },
  /** The voice file each render asks to play. */
  spoken: vi.fn<(file: string | undefined) => void>(),
  media: vi.fn<(slug: string) => Record<string, string> | null | undefined>(),
  texting: vi.fn(),
  ask: vi.fn(),
  get: vi.fn<(token: string) => Visit | null | undefined>(),
  erased: vi.fn<(token: string) => boolean | undefined>(),
  write: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useQuery: (
      query: Parameters<typeof getFunctionName>[0],
      args: { token: string; slug: string; now: number } | "skip",
    ) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(query);
      if (name === "work:doorAt") return made.door(args.now);
      if (name === "work:status") return made.status(args.token);
      if (name === "work:job") return made.job(args.slug);
      if (name === "hedra:media") return media(args.slug);
      if (name === "texting/photonSeats:status") return texting();
      return name === "visits:erased" ? erased(args.token) : get(args.token);
    },
    useMutation: () => Object.assign(write, { withOptimisticUpdate: () => write }),
    useAction: () => ask,
  };
});
vi.mock("./voice", () => ({
  useVoice: (file: string | undefined) => {
    spoken(file);
    return { quiet: true };
  },
}));
vi.mock("./SecondScreen", () => ({ SecondScreen: () => <button>Copy the link</button> }));
// The microphone itself is not started here. Its callbacks are kept, to hand the page words.
type Heard = { onWords: (words: string) => void; onSentence: (words: string) => void };
const ears = vi.hoisted(() => ({ heard: undefined as Heard | undefined, state: "off" }));
vi.mock("./useEars", () => ({
  useEars: (_keys: unknown, _job: unknown, heard: Heard) => {
    ears.heard = heard;
    return { state: ears.state, start: () => undefined, stop: () => undefined };
  },
}));

const keys = { token: "t".repeat(32), filmKey: "f".repeat(32) };
const join = () => history.replaceState(null, "", joinLink(keys));
const visit = (job: string): Visit => ({
  job,
  step: 0,
  phase: "wrong",
  asides: 0,
  notes: [],
  teacher: undefined,
});
const button = (name: string) => screen.getByRole("button", { name });
const newKeysFor = (letter: string) => ({ token: letter.repeat(32), filmKey: "k".repeat(32) });

beforeEach(() => {
  made.door.mockReturnValue({ open: false, again: null, next: null });
  made.status.mockReturnValue(null);
  get.mockReturnValue(null);
  erased.mockReturnValue(false);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  history.replaceState(null, "", "/");
  sessionStorage.clear();
  localStorage.clear();
});

test("a backend job appears only when ready and plays from storage", ({ onTestFinished }) => {
  // Use the same steps as bread without adding a job to the shipped catalog.
  bread.media = "backend";
  onTestFinished(() => {
    delete bread.media;
  });
  const page = render(<App />);
  expect(button(fence.title)).toBeTruthy();
  expect(screen.queryByText(bread.title)).toBeNull();
  expect(media).toHaveBeenCalledWith(bread.slug);
  media.mockReturnValue(null);
  page.rerender(<App />);
  expect(screen.queryByText(bread.title)).toBeNull();
  const urls: Record<string, string> = { "bread/0-start": "https://storage.test/start" };
  for (const { key } of bread.steps) {
    for (const kind of ["wrong", "right"]) {
      urls[`bread/${key}-${kind}`] = `https://storage.test/${key}-${kind}`;
      urls[`bread/clip-${key}-${kind}`] = `https://storage.test/video-${key}-${kind}`;
    }
  }
  media.mockReturnValue(urls);
  page.rerender(<App />);
  const pick = button(bread.title);
  expect(pick.querySelector("img")?.src).toBe(urls["bread/0-start"]);
  fireEvent.click(pick);
  expect(page.container.querySelector(".stage img")?.getAttribute("src")).toBe(
    urls["bread/1-flour-wrong"],
  );
  expect(bread.media).toBe("backend");
  page.unmount();
  history.replaceState(null, "", "/film#test");
  get.mockReturnValue(visit(bread.slug));
  render(<App />);
  expect(screen.getByAltText(bread.steps[0].fixed).getAttribute("src")).toBe(
    urls["bread/1-flour-right"],
  );
});

test("Two screens only offers the link once the visit has opened", async () => {
  let finish!: () => void;
  write.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  render(<App />);
  fireEvent.click(button(bread.title));
  fireEvent.click(button("Two screens"));
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ job: bread.slug }));
  expect(screen.queryByText("Copy the link")).toBeNull();
  await act(async () => finish());
  expect(screen.getByText("Copy the link")).toBeTruthy();
});

test("a refused open shows the error without handing out a link", async () => {
  write.mockRejectedValue(new Error("refused"));
  render(<App />);
  fireEvent.click(button(fence.title));
  fireEvent.click(button("Two screens"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText("Copy the link")).toBeNull();
});

test.each([bread, fence])("an early join waits for $slug without offering a rival job", (job) => {
  join();
  const page = render(<App />);
  expect(screen.getByText("Waiting for the other screen to start.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: fence.title })).toBeNull();
  expect(button("Start again")).toBeTruthy();
  get.mockReturnValue(visit(job.slug));
  page.rerender(<App />);
  expect(screen.getByText(job.steps[0].doing)).toBeTruthy();
});

test("the joined screen uses the live job for both kinds of answer", () => {
  keepJob(newKeys(), fence.slug);
  history.replaceState(null, "", "/?job=fence" + new URL(joinLink(keys)).hash);
  get.mockReturnValue(undefined);
  const page = render(<App />);
  expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("true");
  expect(get).toHaveBeenLastCalledWith(keys.token);
  get.mockReturnValue(visit(bread.slug));
  write.mockResolvedValue(null);
  page.rerender(<App />);
  fireEvent.click(button(bread.steps[0].taps[0]));
  fireEvent.click(button("Let him work it out"));
  expect(write).toHaveBeenCalledTimes(2);
  for (const [answer] of write.mock.calls)
    expect(answer).toMatchObject({ ...keys, job: bread.slug });
});

test("an early join reloaded in its own tab still waits", () => {
  join();
  render(<App />).unmount();
  expect(location.hash).toBe("");
  localStorage.clear();
  const page = render(<App />);
  expect(get).toHaveBeenLastCalledWith(keys.token);
  expect(screen.getByText("Waiting for the other screen to start.")).toBeTruthy();
  get.mockReturnValue(visit(bread.slug));
  page.rerender(<App />);
  expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
});

test("a new tab opened later is a screen of its own, not a joined one", () => {
  join();
  render(<App />).unmount();
  sessionStorage.clear();
  const page = render(<App />);
  expect(get).toHaveBeenLastCalledWith(keys.token);
  expect(loadKeys().joined).toBe(false);
  expect(screen.queryByText("Waiting for the other screen to start.")).toBeNull();
  get.mockReturnValue(visit(bread.slug));
  page.rerender(<App />);
  expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
});

test("a screen waiting to join a visit that was erased starts a new one", () => {
  erased.mockImplementation((token) => token === keys.token);
  join();
  render(<App />);
  expect(button(fence.title)).toBeTruthy();
  expect(screen.queryByText("Waiting for the other screen to start.")).toBeNull();
  const held = loadKeys();
  expect(held.keys.token).not.toBe(keys.token);
  expect(held.joined).toBe(false);
});

test.each([undefined, bread.slug])(
  "keys of an erased visit, with job %s, start a new visit before anything is offered",
  (job) => {
    if (job) keepJob(keys, job);
    else localStorage.setItem("first-day", JSON.stringify(keys));
    sessionStorage.clear();
    erased.mockReturnValue(undefined);
    const page = render(<App />);
    // Until the server says whether these keys were erased, nothing can be answered or picked.
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("true");
    erased.mockImplementation((token) => token === keys.token);
    page.rerender(<App />);
    expect(button(fence.title)).toBeTruthy();
    expect(screen.queryByText(bread.steps[0].doing)).toBeNull();
    expect(loadKeys().keys.token).not.toBe(keys.token);
  },
);

test("kept keys show the visit once the server says they were not erased", () => {
  keepJob(keys, bread.slug);
  sessionStorage.clear();
  erased.mockReturnValue(undefined);
  const page = render(<App />);
  expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("true");
  erased.mockReturnValue(false);
  page.rerender(<App />);
  expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
  expect(loadKeys().keys.token).toBe(keys.token);
});

test("a browser stops keeping an erased visit's keys", () => {
  keepJob(keys, bread.slug);
  sessionStorage.clear();
  erased.mockImplementation((token) => token === keys.token);
  render(<App />);
  expect(button(fence.title)).toBeTruthy();
  expect(localStorage.getItem("first-day")).toBeNull();
});

test("Text it to my iPhone only appears when on and opens Messages on the shared line", async () => {
  keepJob(keys, bread.slug);
  get.mockReturnValue({ ...visit(bread.slug), step: 4, phase: "done" });
  texting.mockReturnValue({ on: false });
  const page = render(<App />);
  expect(button("Send the film")).toBeTruthy();
  expect(screen.queryByText("Text it to my iPhone")).toBeNull();
  texting.mockReturnValue({ on: true });
  page.rerender(<App />);
  fireEvent.click(button("Text it to my iPhone"));
  const input = screen.getByLabelText("Your iPhone number");
  expect(input.getAttribute("type")).toBe("tel");
  expect(input.getAttribute("aria-describedby")).toBe("number-hint");
  expect(screen.getByText("Outside the US, start with + and the country code.").id).toBe(
    "number-hint",
  );
  expect(input.getAttribute("autocomplete")).toBe("tel");
  const number = "(212) 555-0123";
  fireEvent.change(input, { target: { value: number } });
  ask.mockResolvedValue({ line: "+14045550100", code: "0042", minutes: 30 });
  fireEvent.click(button("Get the number"));
  const link = await screen.findByRole("link", { name: "Open Messages" });
  expect(ask).toHaveBeenCalledWith({ ...keys, number });
  expect(link.getAttribute("href")).toBe("sms:+14045550100?&body=0042");
  expect(
    screen.getByText("Text 0042 to +14045550100 within 30 minutes. The film comes right back."),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Your iPhone number")).toBeNull();
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain(number);
});

test("Erase all of it leaves no erased keys behind, whichever answer comes first", async () => {
  let finish!: () => void;
  write.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  keepJob(keys, bread.slug);
  get.mockImplementation((token) =>
    token === keys.token ? { ...visit(bread.slug), step: 4, phase: "done" } : null,
  );
  const page = render(<App />);
  fireEvent.click(button("Erase all of it"));
  fireEvent.click(button("Yes, erase it"));
  // The server's live answers beat the reply to the erase itself.
  get.mockReturnValue(null);
  erased.mockImplementation((token) => token === keys.token);
  page.rerender(<App />);
  await act(async () => finish());
  expect(button(fence.title)).toBeTruthy();
  expect(localStorage.getItem("first-day") ?? "").not.toContain(keys.token);
  expect(loadKeys().keys.token).not.toBe(keys.token);
});

test("starting over by itself after an erase keeps another tab's saved visit", () => {
  join();
  const page = render(<App />);
  expect(screen.getByText("Waiting for the other screen to start.")).toBeTruthy();
  // Another tab in this browser starts its own visit and picks a job.
  const other = JSON.stringify({ ...newKeysFor("o"), job: fence.slug });
  localStorage.setItem("first-day", other);
  erased.mockImplementation((token) => token === keys.token);
  page.rerender(<App />);
  expect(button(fence.title)).toBeTruthy();
  expect(localStorage.getItem("first-day")).toBe(other);
  const mine = JSON.parse(sessionStorage.getItem("first-day")!) as { token: string };
  expect(mine.token).not.toBe(keys.token);
  // Once somebody here picks a job, this visit is the one the browser keeps.
  fireEvent.click(button(bread.title));
  expect(JSON.parse(localStorage.getItem("first-day")!)).toMatchObject({
    token: mine.token,
    job: bread.slug,
  });
});

test("only this tab's own copy of the keys can say it joined", () => {
  localStorage.setItem("first-day", JSON.stringify({ ...keys, joined: true, extra: 1 }));
  render(<App />);
  expect(JSON.parse(sessionStorage.getItem("first-day")!)).toEqual({ ...keys });
  expect(loadKeys().joined).toBe(false);
  expect(screen.queryByText("Waiting for the other screen to start.")).toBeNull();
  expect(button(fence.title)).toBeTruthy();
});

test("keeping the keys on the history entry leaves anything else there alone", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  history.replaceState({ other: 1 }, "", joinLink(keys));
  render(<App />);
  expect(history.state).toMatchObject({ other: 1 });
  expect(JSON.parse((history.state as Record<string, string>)["first-day"])).toMatchObject({
    ...keys,
    joined: true,
  });
});

test.each(["link", "localStorage"])(
  "a tab joined via %s keeps its job when another tab changes visits",
  (source) => {
    keepJob(newKeys(), fence.slug);
    const other = localStorage.getItem("first-day")!;
    get.mockImplementation((token) =>
      token === keys.token ? visit(bread.slug) : visit(fence.slug),
    );
    join();
    render(<App />).unmount();
    if (source === "localStorage") {
      sessionStorage.clear();
      const next = render(<App />);
      expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
      next.unmount();
    }
    localStorage.setItem("first-day", other);
    render(<App />);
    expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
  },
);

test.each(["empty", "stale"])("a reload survives refused writes with %s storage", (state) => {
  if (state === "stale") keepJob(newKeys(), fence.slug);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
  join();
  const first = render(<App />);
  expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
  first.unmount();
  expect(location.hash).toBe("");
  // Before the visit answers, the reloaded screen still knows it joined through a link.
  get.mockReturnValue(null);
  const second = render(<App />);
  expect(get).toHaveBeenLastCalledWith(keys.token);
  expect(screen.getByText("Waiting for the other screen to start.")).toBeTruthy();
  get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
  second.rerender(<App />);
  expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
  fireEvent.click(button("Start again"));
  fireEvent.click(button(fence.title));
  expect(loadKeys()).toMatchObject({ job: fence.slug, joined: false });
});

test("Start again leaves the joined visit and remembers the new choice", () => {
  get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
  join();
  render(<App />);
  expect(screen.getByText(bread.steps[0].doing)).toBeTruthy();
  fireEvent.click(button("Start again"));
  fireEvent.click(button(fence.title));
  const held = loadKeys();
  expect(held.keys.token).not.toBe(keys.token);
  expect(held.keys.filmKey).not.toBe(keys.filmKey);
  expect(held).toMatchObject({ job: fence.slug, joined: false });
  expect(screen.getByText(fence.steps[0].doing)).toBeTruthy();
});

test("the notebook's hidden name is one piece of text, so VoiceOver keeps its spaces", () => {
  // iOS VoiceOver dropped the space at each text node's edge: "Openhis notebook.2of5learned."
  keepJob(keys, bread.slug);
  render(<App />);
  const pull = button(`Open his notebook. 0 of ${bread.steps.length} learned.`);
  expect(pull.querySelector(".unseen")?.childNodes).toHaveLength(1);
});

test("the film opens without his last mistake's line", () => {
  // At the end he had said his last step's mistake line, and it played again over the film.
  keepJob(keys, bread.slug);
  get.mockImplementation((token) =>
    token === keys.token
      ? { ...visit(bread.slug), step: bread.steps.length - 1, phase: "done" }
      : null,
  );
  render(<App />);
  expect(button("Send the film")).toBeTruthy();
  expect(spoken).toHaveBeenCalled();
  expect(spoken.mock.lastCall?.[0]).toBeUndefined();
});

test("Erase all of it keeps another tab's saved visit when the erase reply comes first", async () => {
  let finish!: () => void;
  write.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  keepJob(keys, bread.slug);
  get.mockImplementation((token) =>
    token === keys.token ? { ...visit(bread.slug), step: 4, phase: "done" } : null,
  );
  render(<App />);
  // Another tab in this browser has started its own visit since.
  const other = JSON.stringify({ ...newKeysFor("o"), job: fence.slug });
  localStorage.setItem("first-day", other);
  fireEvent.click(button("Erase all of it"));
  fireEvent.click(button("Yes, erase it"));
  await act(async () => finish());
  expect(button(fence.title)).toBeTruthy();
  expect(localStorage.getItem("first-day")).toBe(other);
});

test("speech leaves words somebody typed in the box alone", () => {
  write.mockResolvedValue(undefined);
  keepJob(keys, bread.slug);
  get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
  render(<App />);
  const box = screen.getByLabelText<HTMLInputElement>("What did he get wrong?");
  act(() => ears.heard!.onWords("the flour"));
  expect(box.value).toBe("the flour");
  const sent = write.mock.calls.length;
  fireEvent.change(box, { target: { value: "In the bowl, not on your head" } });
  act(() => ears.heard!.onWords("the flour goes"));
  act(() => ears.heard!.onSentence("The flour goes in the bowl."));
  expect(box.value).toBe("In the bowl, not on your head");
  expect(write.mock.calls.length).toBe(sent);
  expect(ask).not.toHaveBeenCalled();
});

describe("when his word lists miss a sentence", () => {
  const breadVisit = () => {
    keepJob(keys, bread.slug);
    get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
    render(<App />);
    return screen.getByLabelText<HTMLInputElement>("What did he get wrong?");
  };
  const later = () => {
    let answer!: (became: string) => void;
    ask.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    return (became: string) => act(async () => answer(became));
  };

  test("a sentence his lists catch goes straight to him, and the gateway is not asked", () => {
    write.mockResolvedValue(null);
    breadVisit();
    fireEvent.click(button(bread.steps[0].taps[0]));
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ words: bread.steps[0].taps[0] }));
    expect(ask).not.toHaveBeenCalled();
  });

  test("a typed one goes to the gateway, and nobody can send again until it answers", async () => {
    const answer = later();
    const box = breadVisit();
    fireEvent.change(box, { target: { value: "A bit lower, love." } });
    fireEvent.click(button("Tell him"));
    expect(ask).toHaveBeenCalledWith({
      ...keys,
      job: bread.slug,
      step: 0,
      asides: 0,
      words: "A bit lower, love.",
      how: "typed",
      overheard: false,
    });
    expect(write).not.toHaveBeenCalled();
    expect(button("Tell him").hasAttribute("disabled")).toBe(true);
    await answer("asked");
    expect(button("Tell him").hasAttribute("disabled")).toBe(false);
  });

  test("a spoken one waits in the box while he decides, and stays there if it isn't for him", async () => {
    const answer = later();
    const box = breadVisit();
    act(() => ears.heard!.onSentence("Lovely day for it"));
    expect(box.value).toBe("Lovely day for it");
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ words: "Lovely day for it", how: "spoken", overheard: true }),
    );
    // Somebody can still type or talk while he decides.
    expect(button("Tell him").hasAttribute("disabled")).toBe(false);
    await answer("waits");
    expect(box.value).toBe("Lovely day for it");
    expect(write).not.toHaveBeenCalled();
  });

  test("a spoken correction leaves the box once he writes it down", async () => {
    const answer = later();
    const box = breadVisit();
    act(() => ears.heard!.onSentence("A bit lower, love."));
    await answer("acted");
    expect(box.value).toBe("");
  });

  test("words another screen beat to him go back in the box", async () => {
    const answer = later();
    const box = breadVisit();
    fireEvent.change(box, { target: { value: "A bit lower, love." } });
    fireEvent.click(button("Tell him"));
    expect(box.value).toBe("");
    await answer(null as never);
    expect(box.value).toBe("A bit lower, love.");
  });

  test("words that don't reach him go back in the box", async () => {
    ask.mockRejectedValue(new Error("offline"));
    const box = breadVisit();
    fireEvent.change(box, { target: { value: "A bit lower, love." } });
    fireEvent.click(button("Tell him"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(box.value).toBe("A bit lower, love.");
    expect(button("Tell him").hasAttribute("disabled")).toBe(false);
  });
});

test("Text it to my iPhone waits until the server has the finished visit", () => {
  keepJob(keys, bread.slug);
  texting.mockReturnValue({ on: true });
  // The last step's end is shown at once on this screen; the server's film answer is still to come.
  get.mockImplementation((token) =>
    token === keys.token ? { ...visit(bread.slug), step: 4, phase: "done" } : null,
  );
  render(<App />);
  expect(button("Text it to my iPhone").hasAttribute("disabled")).toBe(true);
});

test("a texting code that has run out offers a new one", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    keepJob(keys, bread.slug);
    get.mockReturnValue({ ...visit(bread.slug), step: 4, phase: "done" });
    texting.mockReturnValue({ on: true });
    render(<App />);
    fireEvent.click(button("Text it to my iPhone"));
    fireEvent.change(screen.getByLabelText("Your iPhone number"), {
      target: { value: "(212) 555-0123" },
    });
    ask.mockResolvedValue({ line: "+14045550100", code: "0042", minutes: 2 });
    await act(async () => {
      fireEvent.click(button("Get the number"));
    });
    expect(screen.getByRole("link", { name: "Open Messages" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(2 * 60_000));
    expect(screen.queryByRole("link", { name: "Open Messages" })).toBeNull();
    expect(screen.getByText("That code has run out.")).toBeTruthy();
    fireEvent.click(button("Get a new code"));
    expect(screen.getByLabelText("Your iPhone number")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("words typed while the microphone is on are sent as typed, and kept if they don't arrive", async () => {
  ears.state = "on";
  try {
    write.mockRejectedValue(new Error("offline"));
    keepJob(keys, bread.slug);
    get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
    render(<App />);
    const box = screen.getByLabelText<HTMLInputElement>("What did he get wrong?");
    fireEvent.change(box, { target: { value: "In the bowl, not on your head" } });
    await act(async () => {
      fireEvent.click(button("Tell him"));
    });
    expect(write.mock.lastCall?.[0]).toMatchObject({ how: "typed" });
    // They didn't arrive, so they are back in the box, and the microphone leaves them there.
    expect(box.value).toBe("In the bowl, not on your head");
    act(() => ears.heard!.onWords("the flour"));
    expect(box.value).toBe("In the bowl, not on your head");
  } finally {
    ears.state = "off";
  }
});

test("a box holding only invisible characters still takes the microphone's words", () => {
  keepJob(keys, bread.slug);
  get.mockImplementation((token) => (token === keys.token ? visit(bread.slug) : null));
  render(<App />);
  const box = screen.getByLabelText<HTMLInputElement>("What did he get wrong?");
  fireEvent.change(box, { target: { value: "\u200b" } });
  act(() => ears.heard!.onWords("the flour"));
  expect(box.value).toBe("the flour");
});

describe("a job of their own", () => {
  const slug = "made-abcdefghijklmnopqrst";
  const theirs = { ...bread, slug, title: "How to fix a bike", media: "backend" as const };
  const urls = () => {
    const all: Record<string, string> = { [`${slug}/0-start`]: "https://storage.test/start" };
    for (const { key } of bread.steps)
      for (const kind of ["wrong", "right"]) {
        all[`${slug}/${key}-${kind}`] = `https://storage.test/${key}-${kind}`;
        all[`${slug}/clip-${key}-${kind}`] = `https://storage.test/video-${key}-${kind}`;
      }
    return all;
  };

  test("stays in its place, plainly closed, while the door is shut", async () => {
    render(<App />);
    const box = screen.getByLabelText<HTMLInputElement>("Their job isn't here? Type it.");
    expect(box.disabled).toBe(true);
    expect(button("Teach him").hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("He can't learn a new job right now.")).toBeTruthy();
    // The page still says where a typed job would go.
    expect(screen.getByText(/goes to AssemblyAI's LLM Gateway to write his steps/)).toBeTruthy();
    write.mockClear();
    await act(async () => fireEvent.submit(box.form!));
    expect(write).not.toHaveBeenCalled();
  });

  describe("when it is shut for the day", () => {
    const shut = "He can't learn a new job right now.";
    const at = (date: Date) => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const box = () => screen.getByLabelText<HTMLInputElement>("Their job isn't here? Type it.");
    const shutUntil = (date: Date) => ({
      open: false,
      again: date.getTime(),
      next: date.getTime(),
    });
    const fakeClock = () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 11, 23, 13, 20, 30));
    };

    test("says when it opens, and asks again then with the page's own minute", () => {
      fakeClock();
      const later = new Date(2026, 11, 23, 15, 40);
      made.door.mockReturnValue(shutUntil(later));
      render(<App />);
      expect(made.door).toHaveBeenCalledWith(new Date(2026, 11, 23, 13, 20).getTime());
      expect(screen.getByText(`${shut} Try again after ${at(later)}.`)).toBeTruthy();
      expect(box().disabled).toBe(true);
      // Nothing is asked again before that time.
      act(() => vi.advanceTimersByTime(later.getTime() - Date.now() - 2000));
      expect(made.door).not.toHaveBeenCalledWith(later.getTime());
      made.door.mockReturnValue({ open: true, again: null, next: null });
      act(() => vi.advanceTimersByTime(4000));
      expect(made.door).toHaveBeenLastCalledWith(later.getTime());
      expect(box().disabled).toBe(false);
    });

    test("names tomorrow, or the day, when it opens after today", () => {
      fakeClock();
      const morning = new Date(2026, 11, 24, 9, 5);
      made.door.mockReturnValue(shutUntil(morning));
      const page = render(<App />);
      expect(screen.getByText(`${shut} Try again tomorrow after ${at(morning)}.`)).toBeTruthy();
      const monday = new Date(2026, 11, 28, 0, 5);
      made.door.mockReturnValue(shutUntil(monday));
      page.rerender(<App />);
      const day = monday.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
      expect(screen.getByText(`${shut} Try again ${day}, after ${at(monday)}.`)).toBeTruthy();
    });

    test("keeps the last answer on screen while a newer one loads", () => {
      const later = new Date(Date.now() + 60 * 60 * 1000);
      made.door.mockReturnValue(shutUntil(later));
      const page = render(<App />);
      made.door.mockReturnValue(undefined);
      page.rerender(<App />);
      expect(box().disabled).toBe(true);
      expect(screen.getByText(new RegExp(`^${shut} Try again`))).toBeTruthy();
    });

    test("shows what the door says now over an older refusal", async () => {
      made.door.mockReturnValue({ open: true, again: null, next: null });
      const page = render(<App />);
      fireEvent.change(box(), { target: { value: "fixing bikes" } });
      write.mockRejectedValueOnce(new ConvexError("He can't learn a new job today."));
      await act(async () => fireEvent.click(button("Teach him")));
      expect(screen.getByText("He can't learn a new job today.")).toBeTruthy();
      const later = new Date(Date.now() + 60 * 60 * 1000);
      made.door.mockReturnValue(shutUntil(later));
      page.rerender(<App />);
      expect(screen.queryByText("He can't learn a new job today.")).toBeNull();
      expect(screen.getByText(new RegExp(`^${shut} Try again`))).toBeTruthy();
      // Grok, PR 49: the shut words cover a refusal still held, so open again and look for it.
      made.door.mockReturnValue({ open: true, again: null, next: later.getTime() });
      page.rerender(<App />);
      expect(box().disabled).toBe(false);
      expect(screen.queryByText("He can't learn a new job today.")).toBeNull();
    });

    // Grok, PR 49: a time between minutes made the page ask once at the minute before it, get the
    // same answer, and never ask again.
    test("asks again at a whole minute at or after the time it was given", () => {
      fakeClock();
      const edge = new Date(2026, 11, 23, 13, 40, 15).getTime();
      made.door.mockReturnValue({ open: true, again: null, next: edge });
      render(<App />);
      act(() => vi.advanceTimersByTime(edge - Date.now() + 2000));
      expect(made.door).toHaveBeenLastCalledWith(new Date(2026, 11, 23, 13, 41).getTime());
      expect(made.door).not.toHaveBeenCalledWith(new Date(2026, 11, 23, 13, 40).getTime());
    });

    // Codex, PR 49: a timer waits at most about 24.8 days; a longer wait ran out early, asked as
    // of the far time while it was still before it, and never asked again.
    test("waits in steps for a time further off than one timer can wait", () => {
      fakeClock();
      const far = new Date(2027, 0, 25, 0, 0).getTime();
      made.door.mockReturnValue({ open: true, again: null, next: far });
      render(<App />);
      act(() => vi.advanceTimersByTime(2 ** 31 + 60 * 1000));
      expect(made.door).not.toHaveBeenCalledWith(far);
      act(() => vi.advanceTimersByTime(far - Date.now() + 2000));
      expect(made.door).toHaveBeenLastCalledWith(far);
    });
  });

  test("holds its place while the backend answers, and sends nothing until it has", async () => {
    made.door.mockReturnValue(undefined);
    made.status.mockReturnValue(undefined);
    const page = render(<App />);
    const box = screen.getByLabelText<HTMLInputElement>("Their job isn't here? Type it.");
    expect(box.disabled).toBe(false);
    expect(
      screen.getByText("AI writes his steps and draws them. It takes a few minutes."),
    ).toBeTruthy();
    fireEvent.change(box, { target: { value: "fixing bikes" } });
    write.mockClear();
    await act(async () => fireEvent.click(button("Teach him")));
    expect(write).not.toHaveBeenCalled();
    // The same box, with the same words, once the door is open.
    made.door.mockReturnValue({ open: true, again: null, next: null });
    made.status.mockReturnValue(null);
    page.rerender(<App />);
    expect(screen.getByLabelText<HTMLInputElement>("Their job isn't here? Type it.")).toBe(box);
    expect(box.value).toBe("fixing bikes");
    await act(async () => fireEvent.click(button("Teach him")));
    expect(write).toHaveBeenCalledWith({ token: expect.any(String), words: "fixing bikes" });
  });

  test("is asked for in a few words, with the visit's key", async () => {
    made.door.mockReturnValue({ open: true, again: null, next: null });
    render(<App />);
    expect(screen.getByText(/goes to AssemblyAI's LLM Gateway to write his steps/)).toBeTruthy();
    const box = screen.getByLabelText("Their job isn't here? Type it.");
    fireEvent.change(box, { target: { value: "fixing bikes" } });
    await act(async () => fireEvent.click(button("Teach him")));
    expect(write).toHaveBeenCalledWith({ token: expect.any(String), words: "fixing bikes" });
  });

  test("shows him practising with the real count, then plays it silently with its own pictures", () => {
    made.status.mockReturnValue({
      slug,
      status: "making",
      title: theirs.title,
      done: 7,
      total: 21,
    });
    const page = render(<App />);
    expect(screen.getByText(theirs.title)).toBeTruthy();
    expect(screen.getByText("He's practising: 7 of 21 done.")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("value")).toBe("7");
    made.status.mockReturnValue({
      slug,
      status: "ready",
      title: theirs.title,
      done: 21,
      total: 21,
    });
    made.job.mockReturnValue(theirs);
    media.mockImplementation((asked) => (asked === slug ? urls() : undefined));
    page.rerender(<App />);
    const pick = button(theirs.title);
    expect(pick.querySelector("img")?.src).toBe("https://storage.test/start");
    fireEvent.click(pick);
    expect(page.container.querySelector(".stage img")?.getAttribute("src")).toBe(
      `https://storage.test/${bread.steps[0].key}-wrong`,
    );
    expect(spoken).not.toHaveBeenCalledWith(expect.stringContaining(slug));
  });

  test.each([
    ["not a job", "He can't learn that one. Try a job done with the hands."],
    ["busy", "He couldn't learn it today."],
  ])("says kindly when it failed (%s) and lets them try another", (reason, said) => {
    made.status.mockReturnValue({ slug, status: "failed", done: 0, total: 0, reason, retry: true });
    render(<App />);
    expect(screen.getByText(said)).toBeTruthy();
    expect(button("Try another job")).toBeTruthy();
  });

  test("offers no other job when the backend can't take one in its place", () => {
    // It reached Hedra, or the visit has named all it may: a button would lead nowhere.
    made.status.mockReturnValue({
      slug,
      status: "failed",
      done: 3,
      total: 21,
      reason: "busy",
      retry: false,
    });
    render(<App />);
    expect(screen.getByText("He couldn't learn it today.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try another job" })).toBeNull();
  });

  test("after the last job the writer may turn down, asks for no other", () => {
    made.status.mockReturnValue({
      slug,
      status: "failed",
      done: 0,
      total: 0,
      reason: "not a job",
      retry: false,
    });
    render(<App />);
    expect(screen.getByText("He can't learn that one.")).toBeTruthy();
    expect(screen.queryByText(/Try a job done with the hands/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try another job" })).toBeNull();
  });

  test("Try another job asks again on the same keys, in a box that takes the focus", async () => {
    // The day reads as shut: the job named again keeps the turned-down one's place.
    made.status.mockReturnValue({
      slug,
      status: "failed",
      done: 0,
      total: 0,
      reason: "not a job",
      retry: true,
    });
    const page = render(<App />);
    const token = made.status.mock.calls.at(-1)?.[0];
    fireEvent.click(button("Try another job"));
    const box = screen.getByLabelText("Their job isn't here? Type it.");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "laying bricks" } });
    await act(async () => fireEvent.click(button("Teach him")));
    expect(write).toHaveBeenCalledWith({ token, words: "laying bricks" });
    // No new keys: the page still asks about the same visit's job.
    expect(token).toEqual(expect.any(String));
    expect(made.status).toHaveBeenLastCalledWith(token);
    // The new job is the visit's job now, and the page shows it being written.
    made.status.mockReturnValue({ slug: "made-new", status: "writing", done: 0, total: 0 });
    page.rerender(<App />);
    expect(screen.getByText("Writing his five steps.")).toBeTruthy();
    expect(screen.queryByLabelText("Their job isn't here? Type it.")).toBeNull();
  });
});
