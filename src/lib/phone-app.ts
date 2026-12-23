/**
 * Whether a user agent is the Home Screens app: its web view and its own
 * requests both say `HomeScreensApp/<version>`. It only decides what is shown
 * and how little a sign-in is worth, never that more is allowed.
 */
export function isPhoneApp(userAgent: string | null | undefined): boolean {
  return /(?:^|\s)HomeScreensApp\//.test(userAgent ?? '');
}

/** Opens the app's own settings: which Home Screens, kid view, signing this phone out. */
export const PHONE_APP_SETTINGS_URL = 'homescreens://settings';

/** Opens the app where a grown-up types the password to end kid view. */
export const PHONE_APP_KID_VIEW_URL = 'homescreens://kid-view';
