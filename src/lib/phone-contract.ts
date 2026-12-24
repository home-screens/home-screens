/**
 * Everything the phone app and this hub have to agree on, in one object:
 * the codes its routes refuse with, the limits, the shapes of the keys, what
 * the app calls itself, the cookie's name, the tabs a notification can open,
 * and worked examples of the proof and of a locked notification.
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
import { INSTALL_ID, MAX_PHONES, PHONE_BEARER } from './phone-keys';
import { NEWS_TAB, NEWS_TABS, TIMER_NEWS_TTL_SECONDS } from './phone-news';
import { CLIENT_ID } from './phone-once';
import { PROOF_NONCE, PROOF_USE, proofForPhone } from './phone-proof';
import { PHONE_REFUSALS } from './phone-refusals';
import { ANDROID_PUSH_TOKEN, MAX_PHONE_NAME, PUSH_TOKEN } from './phone-settings';
import { PUSH_BATCH } from './phone-push-service';
import { REMOTE_OPEN_ROUTES, REMOTE_PHONE_ROUTES } from './remote-door-policy';
import { SIGN_INS_PER_ASK } from './phone-sign-in-check';
import { SESSION_COOKIES } from './session-cookie';

/** The two examples of the proof the apps' own tests work out as well. */
const PROOF_EXAMPLES = [
  { phoneId: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64'), nonce: Buffer.from([...Array(32).keys()]).toString('base64'), host: 'smith.homescreens.link' },
  { phoneId: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64'), nonce: Buffer.from([...Array(32).keys()]).toString('base64'), host: 'Localhost:4803' },
];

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
    },
    limits: {
      phoneNameCharacters: MAX_PHONE_NAME,
      phonesSignedIn: MAX_PHONES,
    },
    routes: {
      /** Open at the remote door with no key. */
      open: REMOTE_OPEN_ROUTES.filter(({ path }) => path.startsWith('/api/phone/')).flatMap(({ methods, path }) => methods.filter((method) => method !== 'HEAD').map((method) => ({ method, path }))),
      /** Opened by the phone's key, with the most each may send. */
      withKey: REMOTE_PHONE_ROUTES.map(({ method, path, maxBodyBytes }) => ({ method, path, maxBodyBytes })),
    },
    /** Every code the app's routes refuse with, and its status. `error` beside it is in the household's language. */
    refusals: Object.fromEntries(Object.entries(PHONE_REFUSALS).map(([code, { status }]) => [code, status]).sort(([a], [b]) => String(a).localeCompare(String(b)))),
    notifications: {
      tabs: NEWS_TABS,
      tabPattern: NEWS_TAB.source,
      timerTtlSeconds: TIMER_NEWS_TTL_SECONDS,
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
    seal: sealVectors,
  };
}
