import type { HomeAssistant } from "./types";

/** Sensoren des Profils (translation_key der Integration track_radar) */
export const PROFILE_KEYS = ["followers", "tracks", "total_plays", "known_supporters", "new_supporters", "superfans", "comment_hotspots",
  "scene_tracks", "scene_tags", "niche_tags", "tag_suggestions", "tag_mistakes"] as const;
export type ProfileKey = (typeof PROFILE_KEYS)[number];

export interface RadarTrack { device: string; name: string; plays?: string; like_rate?: string }
export interface RadarEntities { profile: Partial<Record<ProfileKey, string>>; tracks: RadarTrack[] }

export interface SupporterRow { name: string; url: string | null; followers: number | null; liked: string[]; reposted: string[]; new_since: string | null }
export interface HotspotRow { track: string; url: string | null; start: string; end: string; people: number }

export type TagStatus = "above" | "below" | "unclear" | "too_little_data";
export interface TagRow { tag: string; tracks: number; artists: number; ratio: number | null; low: number | null; high: number | null; status: TagStatus; own_tracks: number }
export interface TagAdvice { tag: string; reason: string; status: TagStatus; ratio: number | null; tracks: number | null }
export interface TagMistake { found: string[]; suggestion: string }
export interface AdviceRow { track: string; url: string | null; tags: TagAdvice[]; review: TagAdvice[]; mistakes: TagMistake[]; enough: boolean }

/** Tags zum Einfügen bei SoundCloud: mehrteilige in Anführungszeichen */
export const tagText = (tags: TagAdvice[]): string =>
  tags.map(({ tag }) => (/\s/.test(tag) ? `"${tag.replace(/"/g, "")}"` : tag)).join(" ");

/** Neu gegenüber den heutigen Tags des Tracks */
export const isNewTag = (t: TagAdvice): boolean => !t.reason.startsWith("keep");

/** Sammelt die Entitäten der Integration. Bei mehreren Profilen entscheidet `entity`. */
export const radarEntities = (hass: HomeAssistant, entity?: string): RadarEntities => {
  const all = Object.entries(hass.entities ?? {}).filter(([, e]) => (e as any).platform === "track_radar") as [string, any][];
  const wanted = entity ? all.find(([id]) => id === entity)?.[1].device_id : undefined;
  const device = wanted ?? all.find(([, e]) => e.translation_key === "followers")?.[1].device_id;
  const profile: RadarEntities["profile"] = {};
  const tracks = new Map<string, RadarTrack>();
  for (const [id, e] of all) {
    if (!id.startsWith("sensor.")) continue;
    const key = e.translation_key as string;
    if (e.device_id === device) {
      if ((PROFILE_KEYS as readonly string[]).includes(key)) profile[key as ProfileKey] = id;
      continue;
    }
    if (key !== "plays" && key !== "like_rate") continue;
    const dev = hass.devices?.[e.device_id] as any;
    if (dev?.via_device_id && dev.via_device_id !== device) continue;
    const t: RadarTrack = tracks.get(e.device_id) ?? { device: e.device_id, name: dev?.name_by_user ?? dev?.name ?? id };
    t[key] = id;
    tracks.set(e.device_id, t);
  }
  return { profile, tracks: [...tracks.values()] };
};

/** Nur echte Profil-/Track-Adressen verlinken – die Daten stammen von fremden Accounts. */
export const safeLink = (url: unknown): string | undefined => {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && (u.hostname === "soundcloud.com" || u.hostname.endsWith(".soundcloud.com")) ? u.href : undefined;
  } catch {
    return undefined;
  }
};

/** Track-Adresse mit Sprungmarke („1:15“ → #t=1:15) */
export const hotspotLink = (row: HotspotRow): string | undefined => {
  const base = safeLink(row.url);
  return base && /^\d+:\d\d$/.test(row.start) ? `${base.split("#")[0]}#t=${row.start}` : base;
};

/** Anzahl verschiedener Tracks, die ein Account unterstützt */
export const supportedTracks = (r: SupporterRow): number => new Set([...(r.liked ?? []), ...(r.reposted ?? [])]).size;

/** Was ein Account je Track gemacht hat, Reposts zuerst */
export const supporterActions = (r: SupporterRow): { track: string; liked: boolean; reposted: boolean }[] => {
  const liked = new Set(r.liked ?? []), reposted = new Set(r.reposted ?? []);
  return [...new Set([...reposted, ...liked])].map((track) => ({ track, liked: liked.has(track), reposted: reposted.has(track) }));
};

/** „[FREE DL]“ & Co. kosten in Listen nur Platz */
export const shortTitle = (title: string): string =>
  title.replace(/\s*[[(]\s*free\s*(dl|download)\s*[\])]\s*/gi, " ").replace(/\s{2,}/g, " ").trim() || title;
