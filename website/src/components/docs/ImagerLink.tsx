// Raspberry Pi Imager 2.0.3 and later answers this kind of link. It asks before
// it switches to our list. See website/public/_redirects for where it leads.
const IMAGER_LINK =
  'rpi-imager://open?repo=https://homescreens.dev/imager.json'

export function ImagerLink() {
  return (
    <a
      href={IMAGER_LINK}
      className="not-prose inline-block rounded-full bg-sky-600 px-5 py-2 text-sm font-semibold text-white no-underline hover:bg-sky-500"
    >
      Open in Raspberry Pi Imager
    </a>
  )
}
