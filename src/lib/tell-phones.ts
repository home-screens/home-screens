import { logger } from './logger';
import { deliverNews } from './phone-delivery';
import type { PhoneNews } from './phone-news';

const log = logger('phone-news');

/**
 * "This happened": the one call for anything the family's phones may want to
 * hear about. Call it once the change is saved and outside its transaction.
 * It returns at once and never throws, so nothing waits for a notification
 * or fails because of one. `request` is the one that made the change; the
 * phone behind it is not told what it did itself.
 */
export function tellPhones(news: PhoneNews, request?: Request): void {
  void deliverNews(news, request).catch((error) => log.error(`could not tell the phones about this: ${news.kind}`, error));
}
