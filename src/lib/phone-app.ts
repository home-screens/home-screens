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
