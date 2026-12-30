import { release } from "./ending.ts";
import type { Resource } from "./resource.ts";

/** One that was already closed stays closed: the request only arrived again. */
export function openEpisode(
  resource: Resource,
  episode: string,
): { readonly aggregate: Resource; readonly answer: { readonly kind: "opened" | "another-open" } } {
  const { open, closed } = resource.episodes;
  if (open === episode || closed.includes(episode)) {
    return { aggregate: resource, answer: { kind: "opened" } };
  }
  if (open !== null) return { aggregate: resource, answer: { kind: "another-open" } };
  return {
    aggregate: { ...resource, episodes: { open: episode, closed } },
    answer: { kind: "opened" },
  };
}

export function closeEpisode(resource: Resource, episode: string): Resource {
  const { open, closed } = resource.episodes;
  if (open !== episode) return resource;
  return { ...resource, episodes: { open: null, closed: [...closed, episode] } };
}

export const hasEpisode = ({ episodes }: Resource, episode: string): boolean =>
  episodes.open === episode || episodes.closed.includes(episode);

/** The team accepted to lose what the open episode holds, and nothing else: of another one, nobody saw what would be lost. */
export function discard(
  resource: Resource,
  given: Resource["discards"][number],
  now: string,
): {
  readonly aggregate: Resource;
  readonly answer: { readonly kind: "released" | "episode-closed" };
} {
  // It was given before, and who lost the progress may have closed the episode since then.
  if (resource.discards.some(({ episode }) => episode === given.episode)) {
    return { aggregate: resource, answer: { kind: "released" } };
  }
  if (resource.episodes.open !== given.episode) {
    return { aggregate: resource, answer: { kind: "episode-closed" } };
  }
  const discarded = { ...resource, discards: [...resource.discards, given] };
  return { aggregate: release(discarded, "preservation", now), answer: { kind: "released" } };
}
