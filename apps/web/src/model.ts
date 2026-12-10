import { type Clip, expired, type Metadata, metadata } from "@klipby/protocol";
import { find } from "linkifyjs";
import type { Change, Draft } from "./local";
export const sensitiveDuration = -2;
export const durations = [
  { value: sensitiveDuration, label: "Sensible · 5 min" },
  { value: 300000, label: "5 minutos" },
  { value: 3600000, label: "1 hora" },
  { value: 86400000, label: "24 horas" },
  { value: 604800000, label: "7 días" },
  { value: 0, label: "Sin caducidad" },
] as const;
export function newChange(
  draft: Omit<Draft, "base"> & { base: Metadata | null },
  user: string,
  now: number,
): Change {
  const { text, base, duration, favorite } = draft;
  return {
    kind: "put",
    text,
    favorite,
    creator: base?.creator ?? user,
    clipId: base?.clipId ?? crypto.randomUUID(),
    baseRevision: base?.revision ?? 0,
    ...(duration === sensitiveDuration ? { sensitive: true as const } : {}),
    expiresAt:
      duration === sensitiveDuration
        ? Math.min(base?.expiresAt ?? Infinity, now + 300000)
        : duration === -1 && base
          ? base.expiresAt
          : duration
            ? now + duration
            : null,
    savedAt: now,
  };
}
export function modify(clip: Clip, now: number, action: "favorite" | "delete"): Change {
  return {
    kind: action === "delete" ? "delete" : "put",
    text: action === "delete" ? "" : clip.text,
    favorite: action === "favorite" ? !clip.favorite : clip.favorite,
    ...(clip.sensitive ? { sensitive: true as const } : {}),
    creator: clip.creator,
    clipId: clip.clipId,
    baseRevision: clip.revision,
    expiresAt: clip.expiresAt,
    savedAt: now,
  };
}
export function baseOf(clip: Clip): Metadata {
  const { text: _text, favorite: _favorite, sensitive: _sensitive, ...meta } = clip;
  return metadata.parse(meta);
}
export type Card = { clip: Clip; createdAt: number; index: string };
export function searchIndex(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u0302\u0308]/g, "")
    .normalize("NFC");
}
export function isLink(text: string) {
  return /^https?:\/\/[^\s]+$/i.test(text) && URL.canParse(text);
}
export function clipLinks(text: string): string[] {
  const matches = find(text, "url", { defaultProtocol: "https" });
  const whole = text.trim();
  if (matches.length <= 1 && isLink(whole)) return [new URL(whole).href];
  const urls = new Set<string>();
  for (const { href } of matches) {
    if (isLink(href)) urls.add(new URL(href).href);
  }
  return [...urls];
}
export type Order = "recent" | "oldest" | "expiry";
export function filterCards(
  cards: Card[],
  query: string,
  favorites: boolean,
  origin: string,
  now: number,
  links = false,
  order: Order = "recent",
) {
  const q = searchIndex(query.trim());
  return cards
    .filter(
      ({ clip, index }) =>
        !expired(clip.expiresAt, now) &&
        (!favorites || clip.favorite) &&
        (!origin || clip.creator === origin) &&
        index.includes(q) &&
        (!links || (!clip.sensitive && clipLinks(clip.text).length > 0)),
    )
    .sort((a, b) => {
      if (order === "expiry" && a.clip.expiresAt !== b.clip.expiresAt)
        return (a.clip.expiresAt ?? Infinity) - (b.clip.expiresAt ?? Infinity);
      return (
        (order === "oldest" ? a.createdAt - b.createdAt : b.createdAt - a.createdAt) ||
        a.clip.clipId.localeCompare(b.clip.clipId)
      );
    });
}
