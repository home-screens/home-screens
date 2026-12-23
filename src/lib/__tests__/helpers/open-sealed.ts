import { createDecipheriv } from 'node:crypto';

/** What the app does with a locked notification. Throws when it does not open. */
export function openSealed(sealKey: string, phoneId: string, sealed: string): string {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(sealKey, 'base64'), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(phoneId));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8');
}
