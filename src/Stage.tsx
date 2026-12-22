import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Job } from "../jobs/types";
import { clipFile, pictureFile } from "./assets";
import { grow } from "./entrance";

const CALM = "(prefers-reduced-motion: reduce)";
const calm = {
  subscribe(change: () => void) {
    const query = matchMedia(CALM);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  },
  now: () => matchMedia(CALM).matches,
};

/** A clip that has not moved for this long is not going to. */
const STUCK = 8000;

/** The new clip fades in over the old one's last frame for this long. Matches --t-base. */
export const FADE = 300;

/** Every clip starts where the one before it stopped, so that picture stands in while it loads. */
function before(job: Job, clip: string) {
  const at = job.steps.findIndex(({ key }) => clip.startsWith(key));
  if (clip.endsWith("-right")) return pictureFile(job, `${job.steps[at].key}-wrong`);
  return pictureFile(job, at > 0 ? `${job.steps[at - 1].key}-right` : "start");
}

type Props = {
  /** The job the clips come from. */
  job: Job;
  /** Clip to play now, for example "1-dig-wrong". */
  clip: string;
  /** Clip to fetch ahead, so the cut between them never waits. */
  ahead?: string;
  /** Milliseconds he stands still before the clip starts. */
  pause?: number;
  /** Change this to make him do the last part of the clip again. */
  again?: number;
  /** What the clip shows, for anyone who cannot see it. */
  words: string;
  onLate?: () => void;
  onEnd?: () => void;
  children?: ReactNode;
};

/** Plays one clip after another as a single picture. The old frame stays until the new one draws. */
export function Stage({
  job,
  clip,
  ahead,
  pause = 0,
  again = 0,
  words,
  onLate,
  onEnd,
  children,
}: Props) {
  const [lost, setLost] = useState(false);
  const still = useSyncExternalStore(calm.subscribe, calm.now) || lost;
  const box = useRef<HTMLDivElement>(null);
  // The card that was picked grows into this picture.
  useLayoutEffect(() => {
    if (box.current) grow(box.current);
  }, []);
  const find = (name: string) =>
    box.current?.querySelector<HTMLVideoElement>(`video[data-clip="${name}"]`) ?? undefined;
  // The clip that was showing stays under the new one until the new one has faded in. Both change
  // in one update: a clip dropped for even one render comes back as a new video with no frame.
  const [{ shown, was }, setView] = useState<{ shown: string; was?: string }>({ shown: clip });
  useEffect(() => {
    if (!was) return;
    const gone = setTimeout(() => setView((view) => ({ shown: view.shown })), FADE);
    return () => clearTimeout(gone);
  }, [was]);
  // A clip of him getting it wrong that has ended: he is waiting to be told, so the scene breathes.
  const [waiting, setWaiting] = useState<string>();
  const idle = waiting === clip && !still;
  const told = useRef({ onLate, onEnd });
  useEffect(() => {
    told.current = { onLate, onEnd };
  });

  useEffect(() => {
    if (still) {
      const late = setTimeout(() => told.current.onLate?.(), pause + 1200);
      const end = setTimeout(() => told.current.onEnd?.(), pause + 3200);
      return () => {
        clearTimeout(late);
        clearTimeout(end);
      };
    }
    const video = find(clip);
    if (!video) return;
    let live = true;
    let late = false;
    let frame = 0;
    let stuck = 0;
    // Pictures take over when a clip can't play, so a visit never stops halfway.
    const lose = () => live && setLost(true);
    const watch = () => {
      clearTimeout(stuck);
      stuck = window.setTimeout(() => (document.hidden ? watch() : lose()), pause + STUCK);
    };
    // The old clip stays on top until this one has really drawn a frame.
    const drawn = () =>
      live && setView((view) => (view.shown === clip ? view : { shown: clip, was: view.shown }));
    const tick = () => {
      watch();
      if (video.currentTime > 0.05) drawn();
      if (!late && video.currentTime > 3) {
        late = true;
        told.current.onLate?.();
      }
    };
    const end = () => {
      clearTimeout(stuck);
      if (live && clip.endsWith("-wrong")) setWaiting(clip);
      told.current.onEnd?.();
    };
    const playing = () => live && setWaiting(undefined);
    watch();
    video.addEventListener("error", lose);
    video.addEventListener("timeupdate", tick);
    video.addEventListener("ended", end);
    video.addEventListener("playing", playing);
    if (video.currentTime) video.currentTime = 0;
    const begin = setTimeout(() => {
      frame = video.requestVideoFrameCallback?.(drawn) ?? 0;
      video.play().catch((error: DOMException) => {
        if (!live || error.name === "AbortError") return;
        lose();
        // Some browsers let clips play once somebody has touched the page.
        if (error.name === "NotAllowedError") {
          addEventListener("pointerup", () => setLost(false), { once: true });
        }
      });
    }, pause);
    return () => {
      live = false;
      clearTimeout(begin);
      clearTimeout(stuck);
      video.removeEventListener("error", lose);
      if (frame) video.cancelVideoFrameCallback(frame);
      video.removeEventListener("timeupdate", tick);
      video.removeEventListener("ended", end);
      video.removeEventListener("playing", playing);
      video.pause();
    };
  }, [clip, pause, still]);

  useEffect(() => {
    const video = find(clip);
    if (!again || !video) return;
    video.currentTime = Math.max(0, (video.duration || 5) - 2);
    video.play().catch(() => undefined);
  }, [again, clip]);

  return (
    <div className="stage" data-idle={idle ? "" : undefined}>
      <p className="unseen" aria-live="polite">
        {words}
      </p>
      <div className="picture" aria-hidden="true" ref={box}>
        {still ? (
          <img key={clip} src={pictureFile(job, clip)} alt="" width={1344} height={768} />
        ) : (
          [...new Set([...(was ? [was] : []), shown, clip, ...(ahead ? [ahead] : [])])].map(
            (name) => (
              <video
                key={name}
                data-clip={name}
                className={name === shown ? "on" : name === was ? "was" : ""}
                src={clipFile(job, name)}
                poster={before(job, name)}
                muted
                playsInline
                preload="auto"
                width={1344}
                height={768}
              />
            ),
          )
        )}
      </div>
      {children}
    </div>
  );
}
