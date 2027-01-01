/**
 * Getting one piece of news to the phones that should hear it: the words, the
 * lock, the service. `tell-phones.ts` is what the rest of the hub calls.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { serverTranslate } from '@/i18n/server-translate';
import { currentSignInMark, phoneBehind } from './auth';
import { claimAllDone, everybodyDone, giveBackAllDone } from './chores-all-done';
import { readConfigCached } from './config-cache';
import { readFamilyData } from './family-data';
import { householdTimezone } from './household-day';
import { logger } from './logger';
import { forgetPushToken } from './phone-keys';
import { phonesUnder, sealKeyInUse, type PhoneEntry } from './phone-keys-file';
import { allDoneWords, newsTtlSeconds, noteWords, phonesListening, phonesToTell, rewardWords, timerWords, type PhoneNews } from './phone-news';
import { PUSH_BATCH, pushToPhones, type PushFetch, type PushMessage } from './phone-push-service';
import { messageText, sealForPhone, type PhoneMessage } from './phone-seal';
import { linkedService } from './remote-access-link';
import { askService } from './remote-service-fetch';
import { wallClockParts } from './timezone';

const log = logger('phone-news');

/** The service may take 20 seconds when Apple or Google is slow. */
const SEND_TIMEOUT_MS = 35_000;
/** How long to stay quiet after "not now". Short enough that notifications work soon after somebody subscribes. */
const NOT_NOW_MS = 15 * 60_000;

/** On `globalThis`, because every route is bundled apart and they share one service. */
interface PauseState { hubKey: string; until: number; code: string }
const pauseKey = Symbol.for('home-screens.phone-news.pause.v1');
const globals = globalThis as typeof globalThis & { [pauseKey]?: PauseState | null };

const realFetch: PushFetch = (url, init) => askService(url, init, SEND_TIMEOUT_MS);

/** The words for this news in the household's language, or null when there is nothing to say after all. */
async function wordsFor(news: PhoneNews) {
  const locale = (await readConfigCached()).settings.locale ?? DEFAULT_LOCALE;
  const t = await serverTranslate(locale, 'core');
  switch (news.kind) {
    case 'reward': return rewardWords(t, news);
    case 'timer': return timerWords(t, news);
    case 'note': {
      const { members } = await readFamilyData();
      return noteWords(t, news.note, members.find((member) => member.id === news.note.authorId)?.name);
    }
    case 'allDone': {
      const names = await everybodyDone(news.date);
      return names && allDoneWords(t, locale, names);
    }
  }
}

/** What a later message about the same thing replaces. An id and nothing more: the service, Apple and Google can read this one. */
function collapseId(news: PhoneNews, id: string): string {
  const about = news.kind === 'reward' ? news.request.id : news.kind === 'timer' ? news.session.id : id;
  return /^[\w-]{1,64}$/.test(about) ? about : id;
}

function sealed(phone: PhoneEntry, text: string, kind: PhoneNews['kind'] | 'today', id: string): PushMessage[] {
  if (!phone.push) return [];
  // Somebody is waiting for these two, and a later one can take an earlier one's place. The others may wait until the phone is awake.
  const ttlSeconds = newsTtlSeconds(kind);
  const isPressing = kind === 'reward' || kind === 'timer';
  try {
    return [{
      token: phone.push.token,
      environment: phone.push.environment,
      sealed: sealForPhone({ id: phone.id, sealKey: sealKeyInUse(phone) }, text),
      // Google keeps only four messages with different ones for a phone that is off, so nothing gets one there that replaces nothing.
      ...(isPressing || phone.push.environment !== 'android' ? { collapseId: id } : {}),
      ...(isPressing ? { urgent: true as const } : {}),
      ...(ttlSeconds === null ? {} : { ttlSeconds }),
    }];
  } catch (error) {
    // One phone with a damaged key does not keep the others from hearing.
    log.error(`could not lock a notification for the phone ${phone.id}`, error);
    return [];
  }
}

/** Answers whether any phone was sent its message. */
async function send(messages: readonly PushMessage[], { serviceUrl, hubKey }: { serviceUrl: string; hubKey: string }): Promise<boolean> {
  let reached = false;
  for (let at = 0; at < messages.length; at += PUSH_BATCH) {
    const batch = messages.slice(at, at + PUSH_BATCH);
    const answer = await pushToPhones(serviceUrl, hubKey, batch, realFetch);
    if (!answer.ok) {
      if (answer.reason === 'notNow') {
        if (globals[pauseKey]?.code !== answer.code) log.info(`Phones are not sent notifications for now: ${answer.code}`);
        globals[pauseKey] = { hubKey, until: Date.now() + NOT_NOW_MS, code: answer.code };
      } else {
        log.warn('A notification could not be handed over: the service did not answer.');
      }
      return reached;
    }
    globals[pauseKey] = null;
    reached ||= answer.statuses.includes('sent');
    const gone = batch.filter((_, i) => answer.statuses[i] === 'gone').map(({ token }) => token);
    if (gone.length > 0) await forgetPushToken(gone);
    const missed = answer.statuses.filter((status) => status === 'failed' || status === 'tooMany').length;
    if (missed > 0) log.warn(`${missed} of ${batch.length} notifications were not sent on.`);
    // Not a fault, and it can change any day: the message is dropped and the phone's address stays.
    const early = answer.statuses.filter((status) => status === 'notReady').length;
    if (early > 0) log.info(`${early} of ${batch.length} notifications were for a kind of phone that cannot be reached yet.`);
  }
  return reached;
}

/** The service, unless there is none or it said "not now" a moment ago. */
async function openService() {
  const hub = await linkedService();
  const pause = globals[pauseKey];
  return hub && !(pause?.hubKey === hub.hubKey && Date.now() < pause.until) ? hub : null;
}

/** Tells phones that what their widgets show is no longer right. Says nothing about what changed: the phone asks. */
export async function deliverToday(phones: readonly PhoneEntry[], now = new Date()): Promise<void> {
  const hub = await openService();
  if (!hub) return;
  const id = randomUUID();
  const text = messageText({ v: 1, id, kind: 'today', title: '', body: '', tab: '', sentAt: now.getTime() });
  await send(phones.flatMap((phone) => sealed(phone, text, 'today', id)), hub);
}

/** Whether anything could be sent right now: the hub has a service, and it did not just say "not now". */
export const canDeliver = async (): Promise<boolean> => (await openService()) !== null;

/**
 * One message for one phone, at a time the phone picked: its summary or a
 * reminder (`phone-schedule-watch.ts`). Answers whether it was handed over,
 * for this phone alone, so one that failed can be tried again without the
 * others hearing theirs twice.
 */
export async function deliverToOne(
  phone: PhoneEntry,
  words: Pick<PhoneMessage, 'kind' | 'title' | 'body' | 'tab' | 'startsAt'>,
  how: { urgent: boolean; ttlSeconds: number },
  now = new Date(),
): Promise<boolean> {
  const hub = await openService();
  if (!hub || !phone.push) return false;
  const id = randomUUID();
  const text = messageText({ v: 1, id, ...words, sentAt: now.getTime() });
  try {
    return await send([{
      token: phone.push.token,
      environment: phone.push.environment,
      sealed: sealForPhone({ id: phone.id, sealKey: sealKeyInUse(phone) }, text),
      // Nothing takes the place of one of these, and Google keeps only four with different ones (see `sealed`).
      ...(phone.push.environment === 'android' ? {} : { collapseId: id }),
      ...(how.urgent ? { urgent: true as const } : {}),
      ttlSeconds: how.ttlSeconds,
    }], hub);
  } catch (error) {
    log.error(`could not lock a notification for the phone ${phone.id}`, error);
    return false;
  }
}

/** Tell every phone that should hear it. `request` is what caused it, so the phone behind it is left out. */
export async function deliverNews(news: PhoneNews, request?: Request, now = new Date()): Promise<void> {
  const hub = await openService();
  if (!hub) return;

  const listening = phonesListening(phonesUnder(await currentSignInMark()), news.kind);
  if (listening.length === 0) return;
  const [words, timezone, causedBy] = await Promise.all([wordsFor(news), householdTimezone(), request ? phoneBehind(request) : null]);
  if (!words) return;
  const phones = phonesToTell(listening, news.kind, causedBy, wallClockParts(now, timezone).minuteOfDay);
  if (phones.length === 0) return;
  // Said once a day, so only now that somebody is there to hear it.
  if (news.kind === 'allDone' && !(await claimAllDone(news.date))) return;

  const id = randomUUID();
  const message: PhoneMessage = { v: 1, id, kind: news.kind, ...words, sentAt: now.getTime() };
  const text = messageText(message);
  let reached = false;
  try {
    reached = await send(phones.flatMap((phone) => sealed(phone, text, news.kind, collapseId(news, id))), hub);
  } finally {
    if (news.kind === 'allDone' && !reached) await giveBackAllDone(news.date);
  }
}
