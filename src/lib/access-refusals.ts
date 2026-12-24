/**
 * The two answers the hub gives before it has looked at who is asking: the
 * caller's address is not on the household's list of networks, or the write
 * came from another website's page.
 *
 * `reason` is the older word and scripts read it. `code` is what an app reads:
 * every other refusal has one, and without it a phone turned away by the list
 * could say nothing better than "something went wrong".
 */
export const ADDRESS_NOT_ALLOWED = { error: 'Access denied', reason: 'ip_restricted', code: 'access.addressNotAllowed' } as const;
export const CROSS_ORIGIN = { error: 'Access denied', reason: 'cross_origin', code: 'access.crossOrigin' } as const;
