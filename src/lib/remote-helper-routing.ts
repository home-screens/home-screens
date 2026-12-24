/**
 * Where the remote access helper is sending visitors, read from the helper
 * itself.
 *
 * The helper takes its routing from the service, not from this hub. So the
 * hub reads what the helper was told and holds it to one rule: every visitor
 * goes to this hub's own door for outside, on the hub itself, or is turned
 * away with a status. Anything else (the hub's own port, where everyone is
 * taken for someone at home; the router; another computer in the house) is
 * not safe, and neither is an answer the hub cannot make sense of.
 *
 * Pure, so every shape has a test.
 */

/**
 * The one port the service sends visitors to, on the hub itself. The service
 * does not ask where a hub's door is, so a door moved elsewhere
 * (`HS_REMOTE_PORT`) can never be reached through it: the hub refuses to
 * turn remote access on, in place of making a line it would have to stop.
 */
export const SERVICE_DOOR_PORT = 3001;

export function doorIsWhereServiceSends(doorPort: number, servicePort: number = SERVICE_DOOR_PORT): boolean {
  return doorPort === servicePort;
}

/** A rule that answers with a status and sends the visitor nowhere. */
const STATUS_ONLY = /^http_status:\d{3}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether the helper's routing answer (`GET /config` on its status port)
 * sends visitors only to the door on `doorPort`. With no door there is
 * nowhere safe to send anybody.
 */
export function routingIsSafe(answer: unknown, doorPort: number | null): boolean {
  if (!isObject(answer) || !isObject(answer.config)) return false;
  const { ingress } = answer.config;
  const private_ = answer.config['warp-routing'];
  // Reaching into the home network as a whole, past any door.
  if (private_ !== undefined && private_ !== null) {
    if (!isObject(private_)) return false;
    if (private_.enabled !== undefined && private_.enabled !== false) return false;
  }
  // No rules yet (the helper has only just connected) sends visitors nowhere.
  if (ingress === undefined || ingress === null) return true;
  if (!Array.isArray(ingress)) return false;
  const door = doorPort === null ? [] : [`http://127.0.0.1:${doorPort}`, `http://localhost:${doorPort}`];
  return ingress.every((rule) => isObject(rule) && typeof rule.service === 'string' && (door.includes(rule.service) || STATUS_ONLY.test(rule.service)));
}
