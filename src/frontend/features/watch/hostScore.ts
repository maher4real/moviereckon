import type { HostHealth } from "@/frontend/api";

/**
 * Success rate with a neutral prior, so a host with no history ranks in the middle.
 * A host counts as failing once it has enough recent checks and almost none passed.
 */
export function hostScore(health: HostHealth | undefined, host: string) {
  const { ok = 0, fail = 0 } = health?.[host] ?? {};
  return { rate: (ok + 1) / (ok + fail + 2), failing: ok + fail >= 6 && ok / (ok + fail) < 0.15 };
}
