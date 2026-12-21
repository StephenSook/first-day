import { garden } from "../convex/jobs/garden";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

const CALM = "(prefers-reduced-motion: reduce)";
const calm = {
  subscribe(change: () => void) {
    const query = matchMedia(CALM);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  },
  now: () => matchMedia(CALM).matches,
};

/** Every clip starts where the one before it stopped, so that picture stands in while it loads. */
function before(clip: string) {
  const at = garden.steps.findIndex(({ key }) => clip.startsWith(key));
  if (clip.endsWith("-right")) return `/clips/${garden.steps[at].key}-wrong.webp`;
  return at > 0 ? `/clips/${garden.steps[at - 1].key}-right.webp` : "/clips/start.webp";
}

type Props = {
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
  clip,
  ahead,
  pause = 0,
  again = 0,
  words,
  onLate,
  onEnd,
  children,
}: Props) {
  const still = useSyncExternalStore(calm.subscribe, calm.now);
  const box = useRef<HTMLDivElement>(null);
  const find = (name: string) =>
    box.current?.querySelector<HTMLVideoElement>(`video[data-clip="${name}"]`) ?? undefined;
  const [shown, setShown] = useState(clip);
  const [blocked, setBlocked] = useState(false);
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
    // The old clip stays on top until this one has really drawn a frame.
    const drawn = () => live && setShown(clip);
    const tick = () => {
      if (video.currentTime > 0.05) drawn();
      if (!late && video.currentTime > 3) {
        late = true;
        told.current.onLate?.();
      }
    };
    const end = () => told.current.onEnd?.();
    video.addEventListener("timeupdate", tick);
    video.addEventListener("ended", end);
    if (video.currentTime) video.currentTime = 0;
    const begin = setTimeout(() => {
      frame = video.requestVideoFrameCallback?.(drawn) ?? 0;
      video.play().then(
        () => live && setBlocked(false),
        (error: DOMException) => live && error.name === "NotAllowedError" && setBlocked(true),
      );
    }, pause);
    return () => {
      live = false;
      clearTimeout(begin);
      if (frame) video.cancelVideoFrameCallback(frame);
      video.removeEventListener("timeupdate", tick);
      video.removeEventListener("ended", end);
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
    <div className="stage">
      <p className="unseen" aria-live="polite">
        {words}
      </p>
      <div className="picture" aria-hidden="true" ref={box}>
        {still ? (
          <img key={clip} src={`/clips/${clip}.webp`} alt="" width={1344} height={768} />
        ) : (
          [...new Set([shown, clip, ...(ahead ? [ahead] : [])])].map((name) => (
            <video
              key={name}
              data-clip={name}
              className={name === shown ? "on" : ""}
              src={`/clips/${name}.mp4`}
              poster={before(name)}
              muted
              playsInline
              preload="auto"
              width={1344}
              height={768}
            />
          ))
        )}
      </div>
      {children}
      {blocked && (
        <button
          className="go"
          onClick={() => {
            setBlocked(false);
            void find(clip)?.play();
          }}
        >
          Start
        </button>
      )}
    </div>
  );
}
