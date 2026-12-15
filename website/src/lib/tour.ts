/** The two-minute tour video on the home page: where it lives and where its parts start. */
export const TOUR = {
  // The file is too big for git, so it is ignored there and has to be put in
  // public/videos by hand. scripts/check-tour-video.mjs stops a deploy without it.
  src: '/videos/home-screens-tour.mp4',
  poster: '/images/tour-poster.jpg',
  /** Shown on the poster and the hero button. */
  length: '2:06',
  /** ISO 8601, for search engines. */
  duration: 'PT2M6S',
  width: 1920,
  height: 1080,
} as const;

/** Chapter links: each opens the player at `at` seconds. */
export const TOUR_CHAPTERS = [
  { at: 9, time: '0:09', label: 'Full-screen weather' },
  { at: 27, time: '0:27', label: 'Calendar, with events added on the wall' },
  { at: 56, time: '0:56', label: 'Chores and tickets' },
  { at: 67, time: '1:07', label: 'Full-screen news' },
  { at: 91, time: '1:31', label: 'The editor' },
] as const;
