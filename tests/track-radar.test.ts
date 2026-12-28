import { describe, expect, it } from "vitest";
import { hotspotLink, isNewTag, monthName, tagText, weekdayName, radarEntities, safeLink, shortTitle, supportedTracks, supporterActions } from "../src/track-radar-data";

const ent = (device_id: string, translation_key: string, platform = "track_radar") => ({ device_id, translation_key, platform });
const hass = {
  states: {},
  entities: {
    "sensor.a_followers": ent("p1", "followers"),
    "event.a_new": ent("p1", "new_supporters"),
    "sensor.a_new": ent("p1", "new_supporters"),
    "sensor.t1_plays": ent("t1", "plays"),
    "sensor.t1_rate": ent("t1", "like_rate"),
    "sensor.t1_likes": ent("t1", "likes"),
    "sensor.b_followers": ent("p2", "followers"),
    "sensor.t2_plays": ent("t2", "plays"),
    "sensor.other": ent("x", "followers", "other"),
  },
  devices: { t1: { name: "Demo One", via_device_id: "p1" }, t2: { name: "Demo Two", via_device_id: "p2" } },
} as any;

describe("Track Radar", () => {
  it("findet Profil- und Track-Sensoren", () => {
    const e = radarEntities(hass);
    expect(e.profile).toEqual({ followers: "sensor.a_followers", new_supporters: "sensor.a_new" });
    expect(e.tracks).toEqual([{ device: "t1", name: "Demo One", plays: "sensor.t1_plays", like_rate: "sensor.t1_rate" }]);
  });
  it("trennt mehrere Profile", () => {
    expect(radarEntities(hass, "sensor.b_followers").tracks.map((t) => t.name)).toEqual(["Demo Two"]);
    expect(radarEntities({ states: {} } as any)).toEqual({ profile: {}, tracks: [] });
  });
  it("verlinkt nur echte Adressen", () => {
    expect(safeLink("https://soundcloud.com/demo")).toBe("https://soundcloud.com/demo");
    for (const bad of ["javascript:alert(1)", "http://soundcloud.com/x", "https://soundcloud.com.evil.example/x", null, ""]) expect(safeLink(bad)).toBeUndefined();
  });
  it("springt zur Stelle", () => {
    const row = { track: "T", url: "https://soundcloud.com/demo/t", start: "1:15", end: "1:20", people: 3 };
    expect(hotspotLink(row)).toBe("https://soundcloud.com/demo/t#t=1:15");
    expect(hotspotLink({ ...row, url: null })).toBeUndefined();
  });
  it("zeigt je Track, was gemacht wurde", () => {
    const r = { name: "", url: null, followers: 1, liked: ["A", "B"], reposted: ["B"], new_since: null };
    expect(supporterActions(r)).toEqual([{ track: "B", liked: true, reposted: true }, { track: "A", liked: true, reposted: false }]);
  });
  it("bereitet Tags zum Einfügen auf", () => {
    const t = (tag: string, reason: string) => ({ tag, reason, status: "unclear" as const, ratio: null, tracks: null });
    expect(tagText([t("Schranz", "keep"), t("Hard Techno", "joined")])).toBe('Schranz "Hard Techno"');
    expect([t("a", "keep"), t("b", "keep_unproven"), t("c", "above")].map(isNewTag)).toEqual([false, false, true]);
  });
  it("nennt Wochentag und Monat in der Sprache der Oberfläche", () => {
    expect([0, 6].map((d) => weekdayName(d, "de"))).toEqual(["Mo", "So"]);
    expect(weekdayName(0, "en")).toBe("Mon");
    expect(monthName("2026-08", "en")).toBe("Aug");
  });
  it("zählt Tracks einmal und kürzt Titel", () => {
    expect(supportedTracks({ name: "", url: null, followers: 1, liked: ["A", "B"], reposted: ["A"], new_since: null })).toBe(2);
    expect(shortTitle("Demo [FREE DL]")).toBe("Demo");
    expect(shortTitle("[FREE DL]")).toBe("[FREE DL]");
  });
});
