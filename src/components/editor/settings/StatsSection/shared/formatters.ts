import type { SemanticColor } from './types';

export function shortenUrl(url: string): string {
  const qIndex = url.indexOf('?');
  return qIndex >= 0 ? url.slice(0, qIndex) : url;
}

export function percentColor(percent: number): SemanticColor {
  if (percent > 90) return 'danger';
  if (percent > 70) return 'warning';
  return 'success';
}

export function colorVar(c: SemanticColor): string {
  return `var(--hs-${c})`;
}
