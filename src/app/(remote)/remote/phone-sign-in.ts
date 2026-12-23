'use client';

import { createContext, useContext } from 'react';

/**
 * How the phone showing these pages came in, as the server saw it.
 *
 * - `inApp`: the page is inside the Home Screens app, which has its own
 *   settings and signs the phone out itself.
 * - `byKey`: signed in with the phone's own key, not the password. The hub
 *   refuses such a sign-in on what outlasts a lost phone
 *   (`phone-session-policy.ts`), so those parts are left out of the page and
 *   one row leads to the password.
 */
export interface PhoneSignIn {
  inApp: boolean;
  byKey: boolean;
}

export const PhoneSignInContext = createContext<PhoneSignIn>({ inApp: false, byKey: false });

export const usePhoneSignIn = () => useContext(PhoneSignInContext);
