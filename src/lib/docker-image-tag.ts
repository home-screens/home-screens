/**
 * Which tag of the Docker image brings a version, as
 * `.github/workflows/publish-container.yml` publishes them: releases under
 * `latest`, release candidates under `rc`, betas under `beta`. Each tag only
 * ever moves to a newer version of its own kind, so `docker compose pull` on
 * `beta` never brings a release candidate or a release.
 */
import { classifyVersion } from './semver';

type DockerImageTag = 'latest' | 'rc' | 'beta';

/** The moving tag that carries `version`, or null for a kind no tag carries (a test build). */
function dockerImageTag(version: string): DockerImageTag | null {
  switch (classifyVersion(version)) {
    case 'stable': return 'latest';
    case 'rc': return 'rc';
    case 'beta': return 'beta';
    default: return null;
  }
}

/**
 * The tag to put in the compose file before pulling `offered`, or null when
 * the tag the running image came from already brings it.
 */
export function dockerTagToSwitchTo(running: string, offered: string): DockerImageTag | null {
  const target = dockerImageTag(offered);
  return target !== null && target !== dockerImageTag(running) ? target : null;
}
