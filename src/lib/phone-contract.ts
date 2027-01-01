/**
 * Everything the phone app and this hub have to agree on, in one object:
 * the codes its routes refuse with, the limits, the shapes of the keys, what
 * the app calls itself, the cookie's name, the tabs a notification can open,
 * worked examples of the proof and of a locked notification, and what the
 * wall tells the app when a tablet is a display.
 *
 * `docs/phone-contract.json` is this object written out, and a test fails
 * when the file and the code disagree, so the file can be copied into the
 * app and the remote access service and trusted there. Their tests read
 * their copy: a code the app names that is not in the list, or a limit that
 * moved, fails in the repository that would have broken.
 *
 * Nothing here is new: every value is imported from the code that enforces it.
 */
import { MIN_APP, PHONE_APP_VERSION } from './phone-app';
import { PASS } from './phone-account';
import { KID_PIN, KID_PIN_DIGITS } from './auth';
import { INSTALL_ID, MAX_PHONES, PHONE_BEARER } from './phone-keys';
import { GONE_PHONE_LIFE_MS, HUB_ID, MAX_GONE_PHONES } from './phone-keys-file';
import { NEWS_TAB, NEWS_TABS, TIMER_NEWS_TTL_SECONDS } from './phone-news';
import { CLIENT_ID } from './phone-once';
import { BEFORE_QUIET_MINUTES, MAX_REMINDERS_A_DAY, MAX_REMINDER_CALENDARS, MAX_SUMMARY_EARLY_MINUTES, REMINDER_LATE_MS, REMINDER_MINUTES, SUMMARY_LATE_MS } from './phone-schedule';
import { MAX_SUMMARY_EVENTS, SCHEDULE_TABS } from './phone-schedule-words';
import { GONE_USE, HOME_PROOF_USE, PROOF_NONCE, PROOF_USE, goneAnswer, goneKeyOf, proofForPhone } from './phone-proof';
import { PHONE_REFUSALS } from './phone-refusals';
import { ANDROID_PUSH_TOKEN, MAX_PHONE_NAME, PUSH_TOKEN } from './phone-settings';
import { PUSH_BATCH } from './phone-push-service';
import { REMOTE_OPEN_ROUTES, REMOTE_PHONE_ROUTES } from './remote-door-policy';
import { SIGN_INS_PER_ASK } from './phone-sign-in-check';
import { SESSION_COOKIES } from './session-cookie';
import { WALL_APP_BRIDGE, WALL_APP_WORD, wallAppMessage } from './wall-app';

/** The two examples of the proof the apps' own tests work out as well. */
const PROOF_EXAMPLES = [
  { phoneId: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64'), nonce: Buffer.from([...Array(32).keys()]).toString('base64'), host: 'smith.homescreens.link' },
  { phoneId: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64'), nonce: Buffer.from([...Array(32).keys()]).toString('base64'), host: 'Localhost:4803' },
];

/** The same phone and question, asked at a home address. */
const HOME_EXAMPLES = [
  { phoneId: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64'), nonce: Buffer.from([...Array(32).keys()]).toString('base64'), host: '192.168.1.20:3000' },
  { phoneId: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64'), nonce: Buffer.from([...Array(32).keys()]).toString('base64'), host: 'kitchen.local:3000' },
];

/** The parts of the answer to GET /api/phone/hello, by where they are said. The route's tests hold it to this. */
export const PHONE_HELLO = { everywhere: ['app'], atHomeOnly: ['password', 'name'], whenAskedAtHome: ['displayTaken'] } as const;

/** `sealVectors` is `src/lib/__tests__/fixtures/seal-vectors.json`, which the hub's own sealing is tested against. */
export function phoneContract(sealVectors: unknown) {
  return {
    about: 'What the Home Screens phone app and a hub agree on. Written by the hub (src/lib/phone-contract.ts); never edit it by hand. Run `UPDATE_PHONE_CONTRACT=1 npx vitest run src/lib/__tests__/phone-contract.test.ts` in home-screens after a change, then copy the file to the app and the service.',
    app: {
      /** Answered as `app` by /api/phone/hello. */
      version: PHONE_APP_VERSION,
      /** `HomeScreensApp/<n>` below this is refused 426 app.tooOld on every /api/phone/* route. */
      minApp: MIN_APP,
      userAgent: { app: 'HomeScreensApp/<number>', several: 'HomeScreensSeveral/1' },
    },
    /** What GET /api/phone/hello answers with no key: `app` at both doors, the rest at a home address and never through the remote door. `name` is what the household calls this hub, as `hubName` beside a new key is. `displayTaken` comes only with `?display=<short form>`: whether this hub has a display of that name, for a tablet or a TV about to become one. */
    hello: { ...PHONE_HELLO },
    /** The sign-in cookie has a name for each way in to the hub (`session-cookie.ts`). */
    sessionCookie: {
      /** At the hub's address on the home network (plain http). */
      home: SESSION_COOKIES.home,
      /** At the address the home has on the internet (https, through the remote door). Set with Secure, Path=/ and no Domain, which the name needs. */
      remote: SESSION_COOKIES.remote,
      how: 'The hub picks the name by the way a request came in: remote for anything through the remote door (the address the home has on the internet, always https), home for anything else. Take whichever of the two an answer sets, and keep it under that name for that address; the remote one is only kept by a browser with Secure, Path=/ and no Domain, as the hub sends it. A hub ignores the other name at each door.',
    },
    /** Each as JavaScript writes a pattern: `/pattern/flags`. */
    shapes: {
      authorization: String(PHONE_BEARER),
      pass: String(PASS),
      proofNonce: String(PROOF_NONCE),
      installId: String(INSTALL_ID),
      pushToken: String(PUSH_TOKEN),
      androidPushToken: String(ANDROID_PUSH_TOKEN),
      clientId: String(CLIENT_ID),
      /** `hub` in the answer that carries a new key: what this hub calls itself to the phones. */
      hubId: String(HUB_ID),
      /** The household's PIN for leaving kid view, on a hub with no password. */
      kidPin: String(KID_PIN),
    },
    limits: {
      phoneNameCharacters: MAX_PHONE_NAME,
      phonesSignedIn: MAX_PHONES,
      kidPinDigits: { ...KID_PIN_DIGITS },
      /** What is kept of a phone that was taken off the list, to answer it `gone` at home: for how many phones, and for how long. The apps have no number for either. */
      gonePhonesKept: MAX_GONE_PHONES,
      gonePhoneDays: GONE_PHONE_LIFE_MS / (24 * 60 * 60 * 1000),
    },
    /** How kid view is left, as `kidLock` in GET /api/phone/me says it. */
    kidLock: ['password', 'pin', 'none'],
    routes: {
      /** Open at the remote door with no key. */
      open: REMOTE_OPEN_ROUTES.filter(({ path }) => path.startsWith('/api/phone/')).flatMap(({ methods, path }) => methods.filter((method) => method !== 'HEAD').map((method) => ({ method, path }))),
      /** Opened by the phone's key, with the most each may send. */
      withKey: REMOTE_PHONE_ROUTES.map(({ method, path, maxBodyBytes }) => ({ method, path, maxBodyBytes })),
      /** Answered only at a home address, and refused through the remote door. */
      atHomeOnly: [{ method: 'PUT', path: '/api/phone/kid-pin' }],
      /** Answered only through the remote door, to the key for outside. At a home address: 403 phone.onlyFromOutside, whatever key came with it. */
      fromOutsideOnly: [{ method: 'POST', path: '/api/phone/home' }, { method: 'DELETE', path: '/api/phone/home' }],
    },
    /** Every code the app's routes refuse with, and its status. `error` beside it is in the household's language. */
    refusals: Object.fromEntries(Object.entries(PHONE_REFUSALS).map(([code, { status }]) => [code, status]).sort(([a], [b]) => String(a).localeCompare(String(b)))),
    notifications: {
      tabs: NEWS_TABS,
      tabPattern: NEWS_TAB.source,
      timerTtlSeconds: TIMER_NEWS_TTL_SECONDS,
      /**
       * The two a phone asks for at a time of its own, in `summary` and `reminders` of /api/phone/me: kinds `summary`
       * and `event`. Sent to a grown-up's phone only. `tomorrow` opens Today on its other day.
       */
      scheduleTabs: SCHEDULE_TABS,
      summary: {
        about: ['today', 'tomorrow'],
        /** A hub sends up to this many minutes early, the same every day, so that not every hub sends on the hour. */
        earlyMinutesAtMost: MAX_SUMMARY_EARLY_MINUTES,
        /** Missed at its time, it is still sent this long after, and then not at all. */
        lateMinutesAtMost: SUMMARY_LATE_MS / 60_000,
        eventsListed: MAX_SUMMARY_EVENTS,
        quiet: 'Quiet time does not hold a summary back: its time was picked on purpose.',
      },
      reminders: {
        minutes: [...REMINDER_MINUTES],
        calendarsAtMost: MAX_REMINDER_CALENDARS,
        aDayAtMost: MAX_REMINDERS_A_DAY,
        lateMinutesAtMost: REMINDER_LATE_MS / 60_000,
        /** `startsAt` in the message is when the event begins, in milliseconds. From then on a reminder is old news and is not shown. */
        quiet: `A reminder that would fall in the phone's quiet time is sent ${BEFORE_QUIET_MINUTES} minutes before the quiet starts, and says the day and the time in its title.`,
      },
    },
    /** What the hub asks of the remote access service on the phones' behalf. */
    service: {
      pushMessagesPerCall: PUSH_BATCH,
      signInsPerAsk: SIGN_INS_PER_ASK,
    },
    proof: {
      use: PROOF_USE,
      how: 'key = HMAC-SHA256(sealKey bytes, use); proof = base64(HMAC-SHA256(key, nonce + "\\n" + phoneId + "\\n" + lower-case host)). The answer may carry previousProof, made the same way with the seal key the phone had before its last sign-in through the account: a phone takes whichever matches the key it holds.',
      examples: PROOF_EXAMPLES.map((example) => ({ ...example, proof: proofForPhone({ id: example.phoneId, sealKey: example.sealKey }, example.nonce, example.host) })),
    },
    /** The same at a home address: made for another use, by the door a question came through, so neither proof is good in place of the other. */
    proofAtHome: {
      use: HOME_PROOF_USE,
      how: 'As proof, with this use. A hub makes it only for a question that did not come through its remote door, and the one above only for a question that did. A key is good only at the door it was made at.',
      examples: HOME_EXAMPLES.map((example) => ({ ...example, proof: proofForPhone({ id: example.phoneId, sealKey: example.sealKey }, example.nonce, example.host, HOME_PROOF_USE) })),
    },
    /** What a hub at home answers a phone it took off its list, in a 401 phone.unknown. Never through the remote door, and never a proof. */
    gone: {
      use: GONE_USE,
      how: 'goneKey = base64(HMAC-SHA256(sealKey bytes, use)), the one thing the hub keeps of that phone; gone = base64(HMAC-SHA256(goneKey bytes, nonce + "\\n" + phoneId + "\\n" + lower-case host)).',
      examples: HOME_EXAMPLES.map((example) => {
        const goneKey = goneKeyOf(example.sealKey);
        return { ...example, goneKey, gone: goneAnswer(goneKey, example.phoneId, example.nonce, example.host) };
      }),
    },
    seal: sealVectors,
    /** A tablet as a display: the app showing the wall (`/display`) in a web view of its own (`wall-app.ts`). */
    wallDisplay: {
      about: 'The app can show the wall, /display or /display/<name>, full screen in a web view of its own, so a tablet can be a display. The wall page then tells the app its brightness and sleep state, and the app sets the tablet\'s screen brightness.',
      /** Added to the display web view's user agent. Nothing else tells the wall where it is; it never reads the kind of device. */
      userAgent: `${WALL_APP_WORD}/<number>`,
      userAgentHow: 'A whole number with a space or the end after it, starting at 1. Only the display web view says it, and it does not say HomeScreensApp/<number>.',
      message: {
        brightness: 'A number from 0 to 1, in hundredths. 1 is as bright as the tablet\'s screen goes, 0 is its lowest.',
        state: ['active', 'dimmed', 'asleep'],
      },
      /** Exactly how the page sends it. The page uses the first of the two it finds. */
      bridges: {
        ios: `window.webkit.messageHandlers.${WALL_APP_BRIDGE.ios}.postMessage(message)`,
        android: `window.${WALL_APP_BRIDGE.android}.postMessage(JSON.stringify(message))`,
      },
      when: 'Once when the wall opens, once each time brightness or state changes, and once more each time the page comes back into view. The same message can arrive twice.',
      oneWay: 'The message goes one way. The app never answers into the page, and the page listens for nothing from the app.',
      dimming: 'Set the screen to brightness as it arrives; do not dim further for state. Once a message has been taken, the page stops drawing a dim that brightness already carries, so nothing is dimmed twice. The page draws asleep as black by itself, and it draws the dim under its screensaver clock by itself and sends brightness 1 with dimmed for it. If the bridge is missing or throws, the page draws all of its dimming, as on any other wall.',
      signIn: 'The display web view is not signed in as a phone: no key, no phone session, no password, and a store of its own that shares no cookie with the phone pages. It is let in the way every wall is (POST /api/display/claim, then a grown-up lets it in from the editor), and it is listed with the walls, not with the phones.',
      addresses: 'Home addresses only, by the same rule the app has for signing in at home. Never open the wall at the address the home has on the internet: a wall\'s place counts for nothing there, and only a sign-in opens that door.',
      examples: [
        { wall: 'active', message: wallAppMessage({ displayState: 'active', dimOpacity: 0, clockOverContent: false }) },
        { wall: 'brightness set to 60 from a phone', message: wallAppMessage({ displayState: 'dimmed', dimOpacity: 0.4, clockOverContent: false }) },
        { wall: 'dimmed to 20 with nothing drawn over it', message: wallAppMessage({ displayState: 'dimmed', dimOpacity: 0.8, clockOverContent: false }) },
        { wall: 'dimmed to 20 under the screensaver clock', message: wallAppMessage({ displayState: 'dimmed', dimOpacity: 0.8, clockOverContent: true }) },
        { wall: 'asleep', message: wallAppMessage({ displayState: 'asleep', dimOpacity: 1, clockOverContent: false }) },
      ],
    },
  };
}
