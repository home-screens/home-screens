import type { FamilyResponse } from '@/types/family';
import type { SetupQuestion } from '@/lib/setup-wizard';
import type { SetupView } from '@/lib/setup-view';

/** What every step of setup is handed by `SetupWizard`. */
export interface SetupStepProps {
  view: SetupView;
  family: FamilyResponse;
  /** The questions this hub is asked, for the progress bar. */
  questions: readonly SetupQuestion[];
  /** A save is on its way: buttons wait. */
  busy: boolean;
  /** What went wrong with the last save, in words. */
  error: string | null;
  setError: (message: string | null) => void;
  /**
   * Do a step's saving, then move on. A failure is said on the page
   * (`failedText`, or the general "that didn't save") and nothing moves.
   */
  run: (work: () => Promise<void>, then?: () => void | Promise<void>, failedText?: string) => Promise<void>;
  /** On to the next page; after the last question this finishes setup. */
  goNext: () => void;
  goBack: () => void;
  /** "Skip setup": finish now and open the hub. */
  skipAll: () => void;
}
