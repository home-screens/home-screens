/**
 * The recovery code as something to keep: one sheet of paper to print, and
 * the same words as a text file. The backup password is a line to write on,
 * never printed.
 */

export interface RecoverySheetWords {
  title: string;
  intro: string;
  madeOn: string;
  passwordLine: string;
  how: string;
  keepSafe: string;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function recoverySheetText(code: string, words: RecoverySheetWords): string {
  return [words.title, '', words.intro, '', code, '', words.madeOn, `${words.passwordLine}: ____________________`, '', words.how, '', words.keepSafe, ''].join('\n');
}

/** A whole page for a hidden frame to print. Its styles are its own: the editor's never reach it. */
export function recoverySheetHtml(code: string, words: RecoverySheetWords): string {
  const w = Object.fromEntries(Object.entries(words).map(([key, value]) => [key, escapeHtml(value)])) as unknown as RecoverySheetWords;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${w.title}</title><style>
body{font:14px/1.5 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#111;margin:48px;max-width:560px}
h1{font-size:22px;margin:0 0 12px}
.code{font:600 24px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.04em;border:2px solid #111;border-radius:10px;padding:18px;text-align:center;margin:24px 0}
.line{display:flex;gap:12px;margin:10px 0}.line span:last-child{flex:1;border-bottom:1px solid #111}
.small{color:#444;margin-top:24px}
</style></head><body>
<h1>${w.title}</h1><p>${w.intro}</p>
<div class="code">${escapeHtml(code)}</div>
<p>${w.madeOn}</p>
<div class="line"><span>${w.passwordLine}</span><span></span></div>
<p class="small">${w.how}</p><p class="small">${w.keepSafe}</p>
</body></html>`;
}
