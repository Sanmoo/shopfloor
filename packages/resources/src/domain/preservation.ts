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
