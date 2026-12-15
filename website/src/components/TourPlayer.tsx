'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TOUR, TOUR_CHAPTERS } from '@/lib/tour';

const OPEN_EVENT = 'hs-tour-open';

/** Ask the page's one player to open, at `at` seconds. */
function openTour(at = 0) {
  window.dispatchEvent(new CustomEvent<number>(OPEN_EVENT, { detail: at }));
}

/** The hero's button. */
export function TourButton() {
  return (
    <Button variant="outline" type="button" onClick={() => openTour()}>
      <Play className="h-3.5 w-3.5 fill-current" />
      Watch the tour
      <span className="font-medium text-neutral-500">2 min</span>
    </Button>
  );
}

/** The poster in the tour section: the whole picture is the play button. */
export function TourPoster() {
  return (
    <button
      type="button"
      onClick={() => openTour()}
      aria-label="Play the tour"
      className="group relative block aspect-video w-full cursor-pointer overflow-hidden rounded-2xl border border-[#222] bg-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50"
    >
      <img
        src={TOUR.poster}
        alt=""
        width={TOUR.width}
        height={TOUR.height}
        loading="lazy"
        className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.015] group-hover:brightness-110"
      />
      <span className="absolute top-1/2 left-1/2 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-cyan-500 shadow-[0_10px_40px_rgba(6,182,212,0.45),0_0_0_10px_rgba(6,182,212,0.14)] transition-transform group-hover:scale-105">
        <Play className="ml-1 h-8 w-8 fill-[#0a0a0a] text-[#0a0a0a]" />
      </span>
      <span className="absolute bottom-4 left-4 rounded-md border border-[#2a2a2a] bg-[#0a0a0a]/80 px-2.5 py-1 text-xs text-neutral-200">
        {TOUR.length}
      </span>
    </button>
  );
}

/** The chapter links beside the poster. */
export function TourChapters() {
  return (
    <ul className="mt-7 space-y-2.5 text-sm text-neutral-400">
      {TOUR_CHAPTERS.map(({ at, time, label }) => (
        <li key={at}>
          <button
            type="button"
            onClick={() => openTour(at)}
            className="group flex cursor-pointer items-baseline gap-3 text-left focus:outline-none focus-visible:text-white"
          >
            <span className="min-w-[34px] font-mono text-xs font-medium text-cyan-400">{time}</span>
            <span className="transition-colors group-hover:text-white">{label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The player, mounted once on the page. The video file is not fetched until
 * someone opens it (`preload="none"`), so the page loads as it did without it.
 */
export function TourDialog({ children }: { children?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = dialog.current;
      const v = video.current;
      if (!d || !v) return;
      const at = (e as CustomEvent<number>).detail ?? 0;
      if (!d.open) d.showModal();
      const start = () => {
        v.currentTime = at;
        // A browser may refuse to start it; the play button is right there.
        void v.play().catch(() => {});
      };
      if (v.readyState >= 1) start();
      else {
        v.addEventListener('loadedmetadata', start, { once: true });
        v.load();
      }
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  const size = 'w-[min(1280px,100%,calc((100vh-120px)*16/9))]';
  return (
    <dialog
      ref={dialog}
      aria-label="Home Screens tour"
      onClose={() => video.current?.pause()}
      onClick={(e) => {
        // A click on the dark area around the video closes it.
        if (!(e.target instanceof HTMLVideoElement) && !(e.target as HTMLElement).closest('[data-tour-bar]')) dialog.current?.close();
      }}
      className="m-0 h-screen max-h-none w-screen max-w-none bg-transparent p-0 backdrop:bg-black/90 backdrop:backdrop-blur-sm"
    >
      <div className="flex h-full flex-col items-center justify-center gap-3.5 p-6">
        <video
          ref={video}
          src={TOUR.src}
          poster={TOUR.poster}
          controls
          playsInline
          preload="none"
          className={`${size} aspect-video rounded-xl border border-[#222] bg-black`}
        />
        <div data-tour-bar className={`${size} flex items-center gap-4 text-[13px] text-neutral-400`}>
          <span className="mr-auto">Home Screens tour, 2 minutes, no sound</span>
          <Button variant="outline" type="button" onClick={() => dialog.current?.close()}>
            Close
          </Button>
        </div>
      </div>
      {children}
    </dialog>
  );
}
