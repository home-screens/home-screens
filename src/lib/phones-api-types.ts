import type { PhoneView } from './phone-session-policy';

/** One phone as `GET /api/phones` describes it. Its keys are never part of an answer. */
export interface PhoneApiEntry {
  id: string;
  name: string;
  /** Whose phone it is, or null when nobody has said. */
  memberId: string | null;
  createdAt: number;
  lastSeenAt: number;
  /** Something is switched on and Apple or Google knows where to find the phone. */
  notifications: boolean;
  /** A grown-up's phone, or one in kid view and for whom. */
  view: PhoneView;
}

export interface PhonesApiResponse {
  phones: PhoneApiEntry[];
}
