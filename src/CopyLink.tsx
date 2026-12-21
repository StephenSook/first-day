import { useState, type ReactNode } from "react";

/** Hands the link to the phone's share sheet when there is one, else copies it. */
export function CopyLink({
  link,
  share,
  ready = true,
  children,
}: {
  link: string;
  /** Title for the share sheet. Leave out to copy only. */
  share?: string;
  /** False until the link would open something. */
  ready?: boolean;
  children: ReactNode;
}) {
  const [said, setSaid] = useState<string>();
  const send = async () => {
    if (share && navigator.share && matchMedia("(pointer: coarse)").matches) {
      // Closing the share sheet without choosing anything is not an error worth showing.
      return navigator.share({ title: share, url: link }).catch(() => undefined);
    }
    try {
      await navigator.clipboard.writeText(link);
      setSaid("Link copied");
    } catch {
      setSaid(link);
    }
  };
  return (
    <>
      <button type="button" disabled={!ready} onClick={() => void send()}>
        {children}
      </button>
      <span className="said" role="status">
        {said}
      </span>
    </>
  );
}
