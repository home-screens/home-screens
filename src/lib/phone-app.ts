/**
 * Whether a user agent is the Home Screens app: its web view and its own
 * requests both say `HomeScreensApp/<version>`. It only decides what is shown
 * and how little a sign-in is worth, never that more is allowed.
 */
export function isPhoneApp(userAgent: string | null | undefined): boolean {
  return /(?:^|\s)HomeScreensApp\//.test(userAgent ?? '');
}

/**
 * Which version of the phone app's own routes this hub speaks, answered as
 * `app` by `/api/phone/hello`. Goes up when an app could no longer work with
 * an older hub, so the app can say "this Home Screens needs an update".
 */
export const PHONE_APP_VERSION = 1;

/**
 * The oldest app this hub still works with, as the number the app sends in
 * `HomeScreensApp/<number>`. It goes up when an older app could no longer
 * work with this hub at all, and the app is then told to update
 * (`426 app.tooOld`, `phone-answer.ts`).
 */
export const MIN_APP = 1;

/** The number an app says it is, or null for anything that is not the app or does not say. */
function appNumber(userAgent: string | null | undefined): number | null {
  const match = /(?:^|\s)HomeScreensApp\/(\d{1,9})(?=[\s.]|$)/.exec(userAgent ?? '');
  return match ? Number(match[1]) : null;
}

/** Whether this is an app older than the hub works with. Something that is not the app never is. */
export function appTooOld(userAgent: string | null | undefined, min: number = MIN_APP): boolean {
  const number = appNumber(userAgent);
  return number !== null && number < min;
}

/**
 * What an app too old for this hub is told, with `426`. The hub's routes,
 * the remote door and the proxy all say this one, and say it before any
 * other refusal: an old app told its key is unknown would forget a good key.
 */
export function appTooOldBody(): { error: string; code: 'app.tooOld'; params: { min: number } } {
  return { error: 'This version of the Home Screens app is too old for this Home Screens. Update the app.', code: 'app.tooOld', params: { min: MIN_APP } };
}
export const APP_TOO_OLD_STATUS = 426;

/** Whether a request is one an app too old for this hub made to the app's own routes: the one case where too old is the answer whatever else is wrong. */
export function tooOldForPhoneRoutes(pathname: string, userAgent: string | null | undefined): boolean {
  return pathname.startsWith('/api/phone/') && appTooOld(userAgent);
}

/**
 * Whether the app has more than one Home Screens on this phone: its web view
 * then adds `HomeScreensSeveral/1`. Never said on a phone in kid view.
 */
export function phoneAppHasSeveral(userAgent: string | null | undefined): boolean {
  return isPhoneApp(userAgent) && /(?:^|\s)HomeScreensSeveral\//.test(userAgent ?? '');
}

/** Opens the app's own settings: which Home Screens, notifications, signing this phone out. */
export const PHONE_APP_SETTINGS_URL = 'homescreens://settings';

/** Opens the app where kid view is turned on, or where a grown-up types the password to end it. */
export const PHONE_APP_KID_VIEW_URL = 'homescreens://kid-view';

/**
 * What the app calls its own buttons, for the steps the hub's settings give
 * ("On your phone"). The app has one language, so these are said as the app
 * says them whatever the hub's language is. They are the app's
 * (`docs/words.json` in its repo): change them there first.
 */
export const PHONE_APP_BUTTONS = {
  useAtHome: 'Use it at home',
  typeAddress: 'Type its address',
  addIt: 'Add it',
} as const;

const HOME_NAME_PART = /^[a-z0-9-]+$/;

function isHomeIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part))) return false;
  const [a, b, c, d] = parts.map(Number);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function isLocalName(host: string): boolean {
  const parts = host.split('.');
  return parts.length >= 2 && parts[parts.length - 1] === 'local' && parts.every((part) => HOME_NAME_PART.test(part));
}

/**
 * An address at home as the app takes one, as its origin, or null for
 * anything else. The rule is the app's (its `docs/vectors/addresses.json`,
 * "home"): plain http only; then a private IPv4 address written without a
 * zero in front, or a name whose last part is "local"; then nothing or a port
 * from 1 to 65535. No name or password before it. A path, a query and a
 * fragment are dropped. The hub only shows a code or an address the app would
 * take, so this must not be looser than the app's.
 */
function homeAddress(text: string): string | null {
  const match = /^http:\/\/([^/?#@\s\\]+)(?:[/?#].*)?$/i.exec(text);
  if (!match) return null;
  const [host, port, ...more] = match[1].toLowerCase().split(':');
  if (more.length > 0) return null;
  if (port !== undefined && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) return null;
  if (!isHomeIpv4(host) && !isLocalName(host)) return null;
  return `http://${host}${port === undefined ? '' : `:${port}`}`;
}

/**
 * What the code in the hub's settings holds: `homescreens://join?at=<a home
 * address>`, which opens the app at "add this Home Screens". It carries no
 * secret and proves nothing: the app asks the address who it is before it
 * believes it. Null for an address the app would not take.
 */
export function phoneAppJoinLink(address: string): string | null {
  const at = homeAddress(address);
  return at ? `homescreens://join?at=${at}` : null;
}

/**
 * A home address as a person types it into the app, and as the app shows its
 * example: "192.168.1.20:3000", without the "http://" in front.
 */
export function homeAddressInWords(address: string): string {
  return address.replace(/^http:\/\//i, '');
}

/**
 * The home addresses to show for the app out of every address the page knows
 * of: only those the app takes, each once, a number before a name. A number
 * is what the app's own example looks like, and it works on every phone.
 */
export function homeAddressesForApp(candidates: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const address = candidate ? homeAddress(candidate) : null;
    if (address) seen.add(address);
  }
  const isName = (address: string) => /\.local(:\d+)?$/.test(address);
  return [...seen].sort((a, b) => Number(isName(a)) - Number(isName(b)));
}
