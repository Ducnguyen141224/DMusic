import type { CatalogEntry } from "./backend";

export type DiscoverKind = "albums" | "playlists";
export type DiscoverFilter = "all" | DiscoverKind;
export const DISCOVER_SHELF_LIMIT = 8;
export const DISCOVER_FALLBACK_QUERY = "nhạc Việt";

function artistKey(name: string): string {
  return name.normalize("NFC").toLocaleLowerCase("vi").replace(/[.\s]+$/u, "").trim();
}

export function pickDiscoverArtist(
  history: readonly string[],
  library: readonly { id: string; artist: string }[],
): string | undefined {
  const byId = new Map(library.map((track) => [track.id, track.artist]));
  const scores = new Map<string, { name: string; count: number }>();
  for (const id of [...new Set(history.slice(0, 24))]) {
    if (!id.startsWith("ytm:")) continue;
    const name = byId.get(id)?.split(",")[0]?.trim();
    if (!name || name.length > 80) continue;
    const key = artistKey(name);
    if (!key || key === "youtube" || key === "youtube music" || key === "không rõ") continue;
    const existing = scores.get(key);
    if (existing) existing.count++;
    else scores.set(key, { name, count: 1 });
  }
  // Stable sort: recency breaks ties.
  return [...scores.values()].sort((a, b) => b.count - a.count)[0]?.name;
}

export function discoverEntries(
  entries: readonly CatalogEntry[],
  artist?: string,
): CatalogEntry[] {
  const result: CatalogEntry[] = [];
  const seen = new Set<string>();
  const key = artist && artistKey(artist);
  for (const item of entries) {
    if (!item.id.trim() || !item.title.trim() || seen.has(item.id)) continue;
    if (key && !item.subtitle.split(",").some((name) => artistKey(name) === key)) continue;
    seen.add(item.id);
    result.push(item);
    if (result.length === DISCOVER_SHELF_LIMIT) break;
  }
  return result;
}
