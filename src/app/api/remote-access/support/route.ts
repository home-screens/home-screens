import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit';
import { collectDiagnostics } from '@/lib/diagnostics-collect';
import { RefusalError } from '@/lib/refusal';
import { remoteAccessRoute } from '@/lib/route-factories';
import { sendSupportFile, type SupportFileProblem } from '@/lib/support-file';

export const dynamic = 'force-dynamic';

const REFUSALS: Record<SupportFileProblem, [number, string]> = {
  notLinked: [409, 'This Home Screens is not linked to an account.'],
  tooMany: [429, 'Several files were sent today already. Try again tomorrow.'],
  unreachable: [503, 'Home Screens Plus could not be reached. Try again in a moment.'],
  notTaken: [502, 'Home Screens Plus did not take the file.'],
};

/**
 * POST: "Send to support". Gathers the diagnostics bundle without the
 * family's setup and sends it to the service this hub is linked to. Answers
 * `{ keptUntil }`, when the service removes it.
 */
export const POST = remoteAccessRoute(async (request) => {
  const sent = await sendSupportFile(async () => {
    const pieces: Uint8Array[] = [];
    for await (const piece of await collectDiagnostics(request, { forSupport: true })) pieces.push(piece as Uint8Array);
    return Buffer.concat(pieces);
  });
  if (!sent.ok) {
    const [status, message] = REFUSALS[sent.problem];
    throw new RefusalError(status, `supportFile.${sent.problem}`, message);
  }
  audit({ action: 'support_file_sent' }, request);
  return NextResponse.json({ keptUntil: sent.keptUntil }, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to send the file to support');
