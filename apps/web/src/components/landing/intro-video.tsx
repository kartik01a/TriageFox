"use client";

import { Play } from "lucide-react";
import { useState } from "react";

/**
 * A YouTube video that loads nothing from YouTube until the visitor presses play: the poster is
 * served by us, and the player comes from YouTube's privacy-enhanced domain (youtube-nocookie.com),
 * which the CSP allows on the home page only (src/proxy.ts).
 */
export function IntroVideo({
  videoId,
  title,
  poster,
}: {
  videoId: string;
  title: string;
  poster: string;
}) {
  const [playing, setPlaying] = useState(false);

  return (
    <div className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black shadow-lg">
      {playing ? (
        <iframe
          className="absolute inset-0 size-full"
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`}
          title={title}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          // YouTube refuses to play embeds that send no referrer.
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          className="group absolute inset-0 size-full cursor-pointer"
          aria-label={`Play video: ${title}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a plain poster; no image optimisation needed */}
          <img src={poster} alt="" className="size-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/10 transition-colors group-hover:bg-black/25">
            <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl transition-transform group-hover:scale-110 group-focus-visible:scale-110 sm:size-20">
              <Play className="ml-1 size-7 fill-current sm:size-9" aria-hidden="true" />
            </span>
          </span>
        </button>
      )}
    </div>
  );
}
