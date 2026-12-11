/**
 * How a household recovers from a forgotten editor password.
 *
 * Two surfaces show this advice and must show the same thing: `/login`, which
 * is where someone actually is when they're locked out, and the Security
 * settings page, which is behind the very password in question. The names
 * below are literals (commands and a file path), so they are interpolated
 * into the translated sentence rather than being translated themselves.
 */

/** Installed from `scripts/reset-password.sh` by the system setup step, on every image build and update. */
export const RESET_COMMAND = 'home-screens-reset-password';

/** The file that holds the password, for installs without the command. */
export const AUTH_FILE = 'data/auth.json';

/**
 * The same script in the Docker image, run from the folder with the compose
 * file. The image's working folder is `/app`, so the script finds `./data`.
 * Like the command on a Pi it clears only the password: the display key and
 * the allowed networks stay, where deleting `auth.json` would lose them.
 * `home-screens` is the service name in `compose.example.yaml`.
 */
export const DOCKER_RESET_COMMAND = 'docker compose exec home-screens bash scripts/reset-password.sh';
