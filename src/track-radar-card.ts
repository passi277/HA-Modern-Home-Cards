import { LitElement, css, html, nothing, svg, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant, TrackRadarCardConfig } from "./types";
import { getLanguage, localize } from "./localize/localize";
import { cardStyles } from "./styles";
import { DOCS_URL } from "./shared";
import { UNAVAILABLE } from "./utils";
import { hotspotLink, isNewTag, monthName, radarEntities, weekdayName, safeLink, shortTitle, supportedTracks, supporterActions, tagText, type AdviceRow, type ChangeRow, type ComboRow, type Contrast, type FollowerRow, type HotspotRow, type MonthRow, type Peers, type PlaceRow, type PlaylistRow, type TagMistake, type TagRow, type TemplateRow, type TrendRow, type ProfileKey, type RadarEntities, type SupporterRow } from "./track-radar-data";
import "./track-radar-editor";

(window as any).customCards = (window as any).customCards || [];
(window as any).customCards.push({
  type: "ha-track-radar-card",
  name: "Modern Track Radar Card",
  description: "SoundCloud-Auswertung zur Integration Track Radar: Follower, Plays, Verlauf, Track-Vergleich, Unterstützer, Superfans, Kommentar-Hotspots Tag-Empfehlungen und Trends aus der Szene, Vorher/Nachher bei Tags, Orte und Playlists – alles automatisch erkannt (HA Modern Home Cards).",
  preview: true,
  documentationURL: DOCS_URL,
});

const ACCENT = "#ff7043";
const RANGES = [7, 30, 90] as const;
const LISTS = ["known_supporters", "new_supporters", "superfans"] as const;
type List = (typeof LISTS)[number];
const SCENE = ["tag_suggestions", "scene_tags", "niche_tags", "tag_combos", "tag_trends", "peers"] as const;
type Scene = (typeof SCENE)[number];
const AUDIENCE = ["known_followers", "cities", "countries"] as const;
type Audience = (typeof AUDIENCE)[number];
type Metric = "followers" | "total_plays";
type Point = { t: number; v: number };

const TILES: { key: ProfileKey; icon: string; color: string }[] = [
  { key: "followers", icon: "mdi:account-group", color: "#ff7043" },
  { key: "total_plays", icon: "mdi:play-circle", color: "#29b6f6" },
  { key: "known_supporters", icon: "mdi:account-star", color: "#ffb300" },
  { key: "superfans", icon: "mdi:account-heart", color: "#ec407a" },
];

@customElement("ha-track-radar-card")
export class HaTrackRadarCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: TrackRadarCardConfig;
  @state() private _hist: Partial<Record<Metric, Point[]>> = {};
  @state() private _loaded = false;
  @state() private _metric: Metric = "followers";
  @state() private _days = 30;
  @state() private _list: List = "known_supporters";
  @state() private _sort: "like_rate" | "plays" = "like_rate";
  @state() private _scene: Scene = "tag_suggestions";
  @state() private _audience: Audience = "known_followers";
  @state() private _track?: string;
  @state() private _copied = false;
  @state() private _open: Record<string, boolean> = {};
  private _interval?: number;
  private _loadedKey?: string;

  public static getConfigElement(): HTMLElement {
    return document.createElement("ha-track-radar-card-editor");
  }

  public static getStubConfig(): Partial<TrackRadarCardConfig> {
    return {};
  }

  public setConfig(config: TrackRadarCardConfig): void {
    if (!config) throw new Error("ha-track-radar-card: Konfiguration fehlt");
    this._config = { ...config };
    this._days = RANGES.find((d) => d === Number(config.days)) ?? 30;
    this._loadedKey = undefined;
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._interval = window.setInterval(() => this._load(), 30 * 60_000);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._interval);
  }

  public getCardSize(): number {
    return 16;
  }

  public getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  private _t(key: string, vars: Record<string, string | number> = {}): string {
    return Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), localize(this.hass, `track_radar.${key}`));
  }

  private _entities(): RadarEntities {
    return radarEntities(this.hass!, this._config?.entity);
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!changed.has("hass") || changed.size > 1) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old || old.locale !== this.hass!.locale || old.entities !== this.hass!.entities || old.devices !== this.hass!.devices) return true;
    const e = this._entities();
    const ids = [...Object.values(e.profile), ...e.tracks.flatMap((t) => [t.plays, t.like_rate])];
    return ids.some((id) => id && old.states[id] !== this.hass!.states[id]);
  }

  protected updated(): void {
    if (!this.hass || !this._config) return;
    const { followers, total_plays } = this._entities().profile;
    const key = [followers, total_plays, this._days].join("|");
    if (this._loadedKey !== key) {
      this._loadedKey = key;
      this._load();
    }
  }

  private async _load(): Promise<void> {
    if (!this.hass?.callWS || !this._config || this._config.show_chart === false) return;
    const { followers, total_plays } = this._entities().profile;
    const ids = [followers, total_plays].filter((x): x is string => !!x);
    if (!ids.length) return;
    const days = this._days;
    try {
      const res = await this.hass.callWS<Record<string, { start: number | string; state?: number | null }[]>>({
        type: "recorder/statistics_during_period", start_time: new Date(Date.now() - days * 86_400_000).toISOString(),
        statistic_ids: ids, period: days <= 7 ? "hour" : "day", types: ["state"],
      });
      if (days !== this._days) return;
      const parse = (id?: string): Point[] => ((id && res?.[id]) || [])
        .filter((r) => typeof r.state === "number")
        .map((r) => ({ t: new Date(r.start).getTime(), v: r.state as number }));
      this._hist = { followers: parse(followers), total_plays: parse(total_plays) };
    } catch {
      this._hist = {};
    }
    this._loaded = true;
  }

  private _num(id?: string): number | undefined {
    const st = id ? this.hass!.states[id] : undefined;
    if (!st || UNAVAILABLE.includes(st.state)) return undefined;
    const n = Number(st.state);
    return Number.isFinite(n) ? n : undefined;
  }

  private _rows<T>(id?: string): T[] {
    const rows = id ? this.hass!.states[id]?.attributes.rows : undefined;
    return Array.isArray(rows) ? (rows as T[]) : [];
  }

  private _fmt(v: number | undefined | null, digits = 0): string {
    return v == null ? "–" : v.toLocaleString(getLanguage(this.hass), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  private _moreInfo(id?: string): void {
    if (id) this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: id }, bubbles: true, composed: true }));
  }

  private _max(): number {
    return Math.max(1, Number(this._config?.max_rows) || 5);
  }

  private _more(key: string, total: number) {
    if (total <= this._max()) return nothing;
    const open = !!this._open[key];
    return html`<button class="more" data-more=${key} aria-expanded=${open} @click=${() => { this._open = { ...this._open, [key]: !open }; }}>
      ${open ? this._t("show_less") : this._t("show_all", { n: total })}<ha-icon .icon=${open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button>`;
  }

  private _cut<T>(key: string, rows: T[]): T[] {
    return this._open[key] ? rows : rows.slice(0, this._max());
  }

  private _tiles(e: RadarEntities) {
    return html`<div class="tiles">${TILES.filter((t) => e.profile[t.key]).map((t) => {
      const id = e.profile[t.key];
      const fresh = t.key === "known_supporters" ? this._num(e.profile.new_supporters) : 0;
      return html`<button class="tile" style="--tc:${t.color}" data-key=${t.key} @click=${() => this._moreInfo(id)}>
        <span class="t-icon"><ha-icon .icon=${t.icon}></ha-icon></span>
        <span class="t-val">${this._fmt(this._num(id))}</span>
        <span class="t-name">${this._t(t.key)}</span>
        ${fresh ? html`<span class="badge">+${fresh}</span>` : nothing}
      </button>`;
    })}</div>`;
  }

  private _chart(e: RadarEntities) {
    const current = this._num(e.profile[this._metric]);
    const past = this._hist[this._metric] ?? [];
    const pts = current == null ? past : [...past, { t: Date.now(), v: current }];
    const enough = past.length > 1;
    const diff = enough ? pts[pts.length - 1]!.v - pts[0]!.v : undefined;
    const lang = getLanguage(this.hass);
    let plot: unknown = html`<div class="empty">${this._loaded ? this._t("history_building") : ""}</div>`;
    if (enough) {
      const W = 320, H = 100;
      const t0 = pts[0]!.t, t1 = pts[pts.length - 1]!.t;
      let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
      const min = lo, max = hi;
      const pad = (hi - lo) * 0.12 || 1;
      lo -= pad; hi += pad;
      const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
      const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
      const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
      const date = (t: number) => new Date(t).toLocaleDateString(lang, { day: "numeric", month: "short" });
      plot = html`<div class="plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label=${`${this._t(this._metric)}: ${this._fmt(pts[0]!.v)} → ${this._fmt(pts[pts.length - 1]!.v)}`}>
          ${[max, min].map((v) => svg`<line class="grid" x1="0" x2=${W} y1=${y(v)} y2=${y(v)}></line>`)}
          <path class="area" d=${`${d} L${W},${H} L0,${H} Z`}></path><path class="line" d=${d}></path></svg>
        <span class="lab top">${this._fmt(max)}</span>${max !== min ? html`<span class="lab bottom">${this._fmt(min)}</span>` : nothing}</div>
        <div class="dates"><span>${date(t0)}</span><span>${this._t("now")}</span></div>`;
    }
    return html`<section class="block chart">
      <div class="bar">
        <div class="chips">${(["followers", "total_plays"] as const).map((m) => html`<button class="chip ${m === this._metric ? "on" : ""}" data-metric=${m} aria-pressed=${m === this._metric}
          @click=${() => { this._metric = m; }}>${this._t(m)}</button>`)}</div>
        <div class="chips">${RANGES.map((r) => html`<button class="chip ${r === this._days ? "on" : ""}" data-days=${r} aria-pressed=${r === this._days}
          @click=${() => { this._days = r; }}>${r} ${this._t("days_short")}</button>`)}</div>
      </div>
      ${diff != null ? html`<div class="diff ${diff < 0 ? "down" : ""}"><b>${diff > 0 ? "+" : ""}${this._fmt(diff)}</b> ${this._t("since", { date: new Date(pts[0]!.t).toLocaleDateString(lang, { day: "numeric", month: "long" }) })}</div>` : nothing}
      ${plot}</section>`;
  }

  private _head(icon: string, title: string, right: unknown = nothing) {
    return html`<div class="bar"><h3><ha-icon .icon=${icon}></ha-icon>${title}</h3>${right}</div>`;
  }

  private _tracks(e: RadarEntities) {
    const rows = e.tracks.map((t) => ({ ...t, p: this._num(t.plays), l: this._num(t.like_rate) }));
    if (!rows.length) return nothing;
    const val = (r: (typeof rows)[number]) => (this._sort === "plays" ? r.p : r.l);
    rows.sort((a, b) => (val(b) ?? -1) - (val(a) ?? -1) || a.name.localeCompare(b.name));
    const top = val(rows[0]!) || 1;
    return html`<section class="block tracks">
      ${this._head("mdi:music-box-multiple", this._t("tracks"), html`<div class="chips">${(["like_rate", "plays"] as const).map((s) => html`<button class="chip ${s === this._sort ? "on" : ""}"
        data-sort=${s} aria-pressed=${s === this._sort} @click=${() => { this._sort = s; }}>${this._t(s)}</button>`)}</div>`)}
      ${this._cut("tracks", rows).map((r) => html`<button class="track" @click=${() => this._moreInfo(this._sort === "plays" ? r.plays : r.like_rate)}>
        <span class="tr-top"><span class="tr-name">${shortTitle(r.name)}</span>
          <b>${this._sort === "plays" ? this._fmt(r.p) : r.l == null ? "–" : `${this._fmt(r.l, 1)} %`}</b></span>
        <span class="meter"><i style="width:${Math.max(0, Math.min(100, ((val(r) ?? 0) / top) * 100))}%"></i></span>
        <span class="tr-sub">${this._sort === "plays" ? `${this._t("like_rate")} ${r.l == null ? "–" : `${this._fmt(r.l, 1)} %`}` : `${this._fmt(r.p)} Plays`}</span>
      </button>`)}
      ${this._more("tracks", rows.length)}
    </section>`;
  }

  private _supporters(e: RadarEntities) {
    const id = e.profile[this._list];
    const rows = this._rows<SupporterRow>(id);
    const total = this._num(id);
    // Track-Adressen stehen in den Tag-Empfehlungen
    const urls = new Map(this._rows<AdviceRow>(e.profile.tag_suggestions).map((r) => [r.track, safeLink(r.url)]));
    return html`<section class="block supporters">
      ${this._head("mdi:account-heart", this._t("supporters"))}
      <div class="chips">${LISTS.filter((l) => e.profile[l]).map((l) => html`<button class="chip ${l === this._list ? "on" : ""}" data-list=${l} aria-pressed=${l === this._list}
        @click=${() => { this._list = l; }}>${this._t(`tab_${l}`)}<em>${this._fmt(this._num(e.profile[l]))}</em></button>`)}</div>
      ${rows.length ? this._cut("supporters", rows).map((r) => {
        const key = `p:${r.url ?? r.name}`, open = !!this._open[key], link = safeLink(r.url);
        return html`<div class="supporter"><button class="person" aria-expanded=${open} @click=${() => { this._open = { ...this._open, [key]: !open }; }}>
          <span class="avatar">${[...(r.name ?? "?")][0]?.toUpperCase()}</span>
          <span class="who"><b>${r.name}</b><small>${r.followers == null ? this._t("followers_unknown") : `${this._fmt(r.followers)} ${this._t("followers")}`}</small></span>
          ${r.new_since ? html`<span class="pill new">${this._t("new")}</span>` : nothing}
          <span class="pill">${r.reposted?.length ? html`<ha-icon icon="mdi:repeat"></ha-icon>` : nothing}${supportedTracks(r) === 1 ? this._t("one_track") : this._t("n_tracks", { n: supportedTracks(r) })}</span>
          <ha-icon class="chev" .icon=${open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button>
          ${open ? html`<div class="actions">${supporterActions(r).map((x) => {
            const url = urls.get(x.track);
            return html`<div class="action">${url ? html`<a class="tr-name" href=${url} target="_blank" rel="noopener noreferrer">${shortTitle(x.track)}</a>` : html`<span class="tr-name">${shortTitle(x.track)}</span>`}
              <span class="chips">${x.reposted ? html`<span class="pill did"><ha-icon icon="mdi:repeat"></ha-icon>${this._t("reposted")}</span>` : nothing}${x.liked ? html`<span class="pill did"><ha-icon icon="mdi:heart"></ha-icon>${this._t("liked")}</span>` : nothing}</span></div>`;
          })}
            ${link ? html`<a class="profile" href=${link} target="_blank" rel="noopener noreferrer"><ha-icon icon="mdi:open-in-new"></ha-icon>${this._t("open_profile")}</a>` : nothing}</div>` : nothing}</div>`;
      }) : html`<div class="empty small">${this._t(total == null ? "waiting" : this._list === "new_supporters" ? "no_new" : "none")}</div>`}
      ${this._more("supporters", rows.length)}
      ${this._open.supporters && total != null && total > rows.length ? html`<div class="note">${this._t("top_only", { n: rows.length, total: this._fmt(total) })}</div>` : nothing}
    </section>`;
  }

  private _hotspots(e: RadarEntities) {
    const rows = this._rows<HotspotRow>(e.profile.comment_hotspots);
    if (!rows.length) return nothing;
    const groups = new Map<string, HotspotRow[]>();
    for (const r of rows) groups.set(r.track, [...(groups.get(r.track) ?? []), r]);
    return html`<section class="block hotspots">
      ${this._head("mdi:fire", this._t("hotspots"))}
      <div class="note">${this._t("hotspots_hint")}</div>
      ${this._cut("hotspots", [...groups]).map(([track, spots]) => html`<div class="spot"><span class="tr-name">${shortTitle(track)}</span>
        <span class="chips">${spots.map((s) => {
          const link = hotspotLink(s);
          const body = html`<ha-icon icon="mdi:play"></ha-icon>${s.start}<em>${s.people}</em>`;
          const label = this._t("spot_label", { start: s.start, end: s.end, n: s.people });
          return link ? html`<a class="chip" href=${link} target="_blank" rel="noopener noreferrer" title=${label} aria-label=${label}>${body}</a>` : html`<span class="chip" title=${label}>${body}</span>`;
        })}</span></div>`)}
      ${this._more("hotspots", groups.size)}
    </section>`;
  }

  private async _copy(text: string): Promise<void> {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Ohne https gibt es keine Zwischenablage-API
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;opacity:0";
      document.body.append(area);
      area.select();
      ok = document.execCommand("copy");
      area.remove();
    }
    if (!ok) return;
    this._copied = true;
    window.setTimeout(() => { this._copied = false; }, 2000);
  }

  private _ratio(ratio: number | null): string {
    return ratio == null ? "–" : `${this._fmt(ratio, 1)}×`;
  }

  private _advice(rows: AdviceRow[]) {
    const row = rows.find((r) => r.track === this._track) ?? rows[0]!;
    return html`<div class="chips">${rows.map((r) => html`<button class="chip ${r === row ? "on" : ""}" data-track aria-pressed=${r === row}
        @click=${() => { this._track = r.track; this._copied = false; }}>${shortTitle(r.track)}</button>`)}</div>
      <div class="tags">${row.tags.map((t) => html`<span class="tag ${isNewTag(t) ? "new" : ""}" title=${this._t(`reason_${t.reason}`)}>${isNewTag(t) ? html`<ha-icon icon="mdi:plus"></ha-icon>` : nothing}${t.tag}</span>`)}</div>
      ${row.review.length ? html`<div class="note">${this._t("review")} ${row.review.map((t) => t.tag).join(", ")}</div>` : nothing}
      ${row.enough ? nothing : html`<div class="note">${this._t("few_tags")}</div>`}
      <div class="bar"><span class="note">${this._t("advice_hint")}</span>
        <button class="chip" data-copy @click=${() => this._copy(tagText(row.tags))}><ha-icon .icon=${this._copied ? "mdi:check" : "mdi:content-copy"}></ha-icon>${this._t(this._copied ? "copied" : "copy")}</button></div>`;
  }

  private _tagRows(rows: TagRow[]) {
    return html`<div class="note">${this._t(this._scene === "niche_tags" ? "niche_hint" : "check_hint")}</div>
      ${this._cut("scene", rows).map((r) => html`<div class="tag-row">
        <span class="who"><b>${r.tag}</b><small>${this._fmt(r.tracks)} Tracks${r.own_tracks ? ` · ${this._t("own", { n: r.own_tracks })}` : ""}</small></span>
        ${r.status === "above" || r.status === "below" ? html`<span class="pill ${r.status}">${this._ratio(r.ratio)}</span>` : html`<span class="pill">${this._t("unclear")}</span>`}
      </div>`)}
      ${this._more("scene", rows.length)}`;
  }

  private _combos(rows: ComboRow[]) {
    return html`<div class="note">${this._t("combo_hint")}</div>
      ${this._cut("combos", rows).map((r) => html`<div class="tag-row">
        <span class="who"><b class="wrap">${r.tags.join(" + ")}</b><small>${this._fmt(r.tracks)} Tracks${r.own_tracks ? ` · ${this._t("own", { n: r.own_tracks })}` : ""}</small></span>
        <span class="pill above">${this._ratio(r.ratio)}</span></div>`)}
      ${this._more("combos", rows.length)}`;
  }

  private _trends(id: string | undefined, rows: TrendRow[]) {
    const a = (id && this.hass!.states[id]?.attributes) || {};
    const months = (Array.isArray(a.months) ? a.months : []) as MonthRow[];
    const songs = (Array.isArray(a.templates) ? a.templates : []) as TemplateRow[];
    const lang = getLanguage(this.hass);
    return html`<div class="note">${this._t("trend_hint", { n: a.recent_days ?? 60 })}</div>
      ${rows.length ? this._cut("trends", rows).map((r) => html`<div class="tag-row">
        <span class="who"><b>${r.tag}</b><small>${this._fmt(r.earlier, 1)} % → ${this._fmt(r.recent, 1)} %</small></span>
        <span class="pill ${r.status === "rising" ? "above" : "below"}"><ha-icon .icon=${r.status === "rising" ? "mdi:trending-up" : "mdi:trending-down"}></ha-icon>${this._t(r.status)}</span></div>`)
        : html`<div class="empty small">${this._t("no_trends")}</div>`}
      ${this._more("trends", rows.length)}
      ${months.length ? html`<h4>${this._t("months")}</h4><div class="table months"><span></span><span>Tracks</span><span>BPM</span><span>Edits</span>
        ${months.map((m) => html`<b>${monthName(m.month, lang)}</b><span>${this._fmt(m.tracks)}</span><span>${this._fmt(m.bpm?.value)}</span><span>${m.edits == null ? "–" : `${this._fmt(m.edits)} %`}</span>`)}</div>` : nothing}
      ${songs.length ? html`<h4>${this._t("templates")}</h4>${this._cut("songs", songs).map((x) => html`<div class="tag-row"><span class="who"><b class="wrap">${x.song}</b></span><span class="pill">${x.artists} Artists</span></div>`)}
        ${this._more("songs", songs.length)}` : nothing}`;
  }

  private _peers(peers: Peers) {
    const val = (c: Contrast, v: number | null): string => (v == null ? "–" : c.feature === "tag_count" ? this._fmt(v) : c.feature === "minutes" ? `${this._fmt(v, 1)} min` : `${this._fmt(v)} %`);
    const row = (c: Contrast, name: string) => html`<b class="wrap">${name}${c.status === "different" ? html`<ha-icon icon="mdi:star" title=${this._t("clear")}></ha-icon>` : nothing}</b><span>${val(c, c.top.value)}</span><span>${val(c, c.rest.value)}</span>`;
    const days = peers.weekdays.filter((d) => d.ratio != null);
    const top = Math.max(1, ...days.map((d) => d.ratio!));
    return html`<div class="note">${this._t("peer_hint", { n: peers.artists, top: peers.top_artists })}</div>
      <div class="table peers"><span></span><span>${this._t("peer_top")}</span><span>${this._t("peer_rest")}</span>
        ${peers.features.map((c) => row(c, this._t(`feature_${c.feature}`)))}
        ${this._cut("peers", peers.tags).map((c) => row(c, `#${c.feature}`))}</div>
      ${this._more("peers", peers.tags.length)}
      <div class="note"><ha-icon icon="mdi:star"></ha-icon> ${this._t("clear")}</div>
      ${days.length ? html`<h4>${this._t("weekdays")}</h4><div class="days">${peers.weekdays.map((d) => html`<span class="day ${d.status}">
        <i style="height:${Math.round(((d.ratio ?? 0) / top) * 48)}px"></i><b>${this._ratio(d.ratio)}</b><small>${weekdayName(d.weekday, getLanguage(this.hass))}</small></span>`)}</div>
        <div class="note">${this._t(days.some((d) => d.status === "above" || d.status === "below") ? "days_clear" : "days_unclear")}</div>` : nothing}`;
  }

  private _changes(e: RadarEntities) {
    const id = e.profile.tag_changes;
    if (!id) return nothing;
    const rows = this._rows<ChangeRow>(id);
    const ready = this.hass!.states[id]?.attributes.ready_from;
    const lang = getLanguage(this.hass);
    const date = (x: string): string => new Date(x).toLocaleDateString(lang, { day: "numeric", month: "long" });
    const waiting = !ready || new Date(ready).getTime() > Date.now();
    return html`<section class="block changes">
      ${this._head("mdi:tag-arrow-right", this._t("changes"))}
      ${waiting ? html`<div class="mistake"><ha-icon icon="mdi:timer-sand"></ha-icon><span>${ready ? this._t("changes_wait", { date: date(ready) }) : this._t("waiting")}</span></div>` : nothing}
      ${rows.length ? this._cut("changes", rows).map((r) => html`<div class="change">
        <div class="tag-row"><span class="who"><b>${shortTitle(r.track)}</b><small>${date(r.changed_at)}</small></span>
          <span class="pill ${r.status === "above" || r.status === "below" ? r.status : ""}">${r.status === "above" || r.status === "below" || r.status === "unclear" ? this._ratio(r.ratio) : this._t(`change_${r.status}`)}</span></div>
        <div class="tags">${r.added.map((x) => html`<span class="tag new"><ha-icon icon="mdi:plus"></ha-icon>${x}</span>`)}${r.removed.map((x) => html`<span class="tag gone">${x}</span>`)}</div>
        ${r.before != null && r.after != null ? html`<div class="note">${this._t("change_rate", { a: this._fmt(r.before, 1), b: this._fmt(r.after, 1) })}${r.others != null ? ` ${this._t("change_others", { n: this._ratio(r.others) })}` : ""}${r.final ? "" : ` ${this._t("change_running", { n: r.days })}`}</div>` : nothing}
        ${r.status === "above" || r.status === "below" || r.status === "unclear" ? html`<div class="note"><b>${this._t(`change_${r.status}`)}</b></div>` : nothing}</div>`)
        : waiting ? nothing : html`<div class="empty small">${this._t("no_changes")}</div>`}
      ${this._more("changes", rows.length)}
    </section>`;
  }

  private _audienceBlock(e: RadarEntities) {
    const { known_followers, places } = e.profile;
    if (!known_followers && !places) return nothing;
    const a = (places && this.hass!.states[places]?.attributes) || {};
    const followers = this._rows<FollowerRow>(known_followers);
    const towns = this._audience === "cities" ? this._rows<PlaceRow>(places) : ((Array.isArray(a.countries) ? a.countries : []) as PlaceRow[]);
    const most = Math.max(1, ...towns.map((t) => t.people));
    const known = this._num(known_followers);
    const list = this._audience === "known_followers"
      ? followers.length ? html`${this._cut("audience", followers).map((r) => {
          const link = safeLink(r.url);
          const inner = html`<span class="avatar">${[...(r.name ?? "?")][0]?.toUpperCase()}</span>
            <span class="who"><b>${r.name}</b><small>${this._fmt(r.followers)} ${this._t("followers")}</small></span>
            ${r.tracks ? html`<span class="pill"><ha-icon icon="mdi:heart"></ha-icon>${r.tracks === 1 ? this._t("one_track") : this._t("n_tracks", { n: r.tracks })}</span>` : nothing}`;
          return link ? html`<a class="person" href=${link} target="_blank" rel="noopener noreferrer">${inner}</a>` : html`<div class="person">${inner}</div>`;
        })}${this._more("audience", followers.length)}` : html`<div class="empty small">${this._t(known == null ? "waiting" : "no_followers")}</div>`
      : towns.length ? html`${this._cut("audience", towns).map((t) => html`<div class="track place"><span class="tr-top"><span class="tr-name">${t.place}</span><b>${t.people}</b></span>
          <span class="meter"><i style="width:${(t.people / most) * 100}%"></i></span></div>`)}${this._more("audience", towns.length)}
          <div class="note">${this._t("place_hint", { n: this._fmt(this._audience === "cities" ? a.sample?.with_city : a.sample?.with_country), all: this._fmt(a.sample?.people) })}</div>`
        : html`<div class="empty small">${this._t(this._num(places) == null ? "waiting" : "no_places")}</div>`;
    return html`<section class="block audience">
      ${this._head("mdi:map-marker-account", this._t("audience"))}
      <div class="chips">${AUDIENCE.map((s) => html`<button class="chip ${s === this._audience ? "on" : ""}" data-audience=${s} aria-pressed=${s === this._audience}
        @click=${() => { this._audience = s; this._open = { ...this._open, audience: false }; }}>${this._t(`tab_${s}`)}</button>`)}</div>
      ${list}</section>`;
  }

  private _playlists(e: RadarEntities) {
    const id = e.profile.playlists;
    if (!id) return nothing;
    const rows = this._rows<PlaylistRow>(id);
    return html`<section class="block playlists">
      ${this._head("mdi:playlist-star", this._t("playlists"))}
      <div class="note">${this._t("playlist_hint")}</div>
      ${rows.length ? this._cut("playlists", rows).map((r) => {
        const link = safeLink(r.url);
        const inner = html`<span class="who"><b>${r.title}</b><small>${r.tracks} Tracks${r.likes == null ? "" : ` · ${this._fmt(r.likes)} Likes`}</small></span>
          ${r.own_tracks ? html`<span class="pill new">${this._t("in_there")}</span>` : nothing}<span class="pill">${this._t("fit", { n: r.fit })}</span>`;
        return link ? html`<a class="person" href=${link} target="_blank" rel="noopener noreferrer">${inner}</a>` : html`<div class="person">${inner}</div>`;
      }) : html`<div class="empty small">${this._t(this._num(id) == null ? "waiting" : "no_playlists")}</div>`}
      ${this._more("playlists", rows.length)}
    </section>`;
  }

  private _sceneBlock(e: RadarEntities) {
    const p = e.profile;
    if (!p.scene_tracks) return nothing;
    const used = this._num(p.scene_tracks);
    const a = this.hass!.states[p.scene_tracks]?.attributes ?? {};
    const mistakes = this._rows<TagMistake & { track: string }>(p.tag_mistakes);
    const peers = a.peers as Peers | null | undefined;
    const has = (s: Scene): boolean => (s === "peers" ? !!peers : !!p[s]);
    const rows = this._scene === "peers" ? [] : this._rows<any>(p[this._scene]);
    const date = a.scanned_at ? new Date(a.scanned_at).toLocaleDateString(getLanguage(this.hass), { day: "numeric", month: "long" }) : "";
    return html`<section class="block scene">
      ${this._head("mdi:tag-multiple", this._t("scene"))}
      ${mistakes.map((m) => html`<div class="mistake"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span><b>${shortTitle(m.track)}</b><br>${this._t("mistake", { found: m.found.map((f) => `„${f}“`).join(" + "), tag: m.suggestion })}</span></div>`)}
      ${used == null ? html`<div class="empty small">${this._t("scanning")}</div>` : html`
        <div class="chips">${SCENE.filter(has).map((s) => html`<button class="chip ${s === this._scene ? "on" : ""}" data-scene=${s} aria-pressed=${s === this._scene}
          @click=${() => { this._scene = s; }}>${this._t(`tab_${s}`)}</button>`)}</div>
        ${this._scene === "peers" && peers ? this._peers(peers)
          : this._scene === "tag_trends" ? this._trends(p.tag_trends, rows as TrendRow[])
          : !rows.length ? html`<div class="empty small">${this._t(this._scene === "tag_combos" ? "no_combos" : "no_tags")}</div>`
          : this._scene === "tag_suggestions" ? this._advice(rows as AdviceRow[])
          : this._scene === "tag_combos" ? this._combos(rows as ComboRow[]) : this._tagRows(rows as TagRow[])}
        <div class="note">${this._t("scene_basis", { n: this._fmt(used), date })}${typeof a.coverage === "number" && a.coverage < 100 ? ` ${this._t("coverage", { n: a.coverage })}` : ""}</div>`}
    </section>`;
  }

  protected render() {
    if (!this._config || !this.hass) return nothing;
    const c = this._config;
    const e = this._entities();
    const found = !!e.profile.followers;
    const st = found ? this.hass.states[e.profile.followers!] : undefined;
    const offline = found && (!st || UNAVAILABLE.includes(st.state));
    const fresh = this._num(e.profile.new_supporters) ?? 0;
    const sub = !found ? this._t("not_found") : offline ? this._t("unavailable") : fresh === 1 ? this._t("one_new") : fresh > 1 ? this._t("n_new", { n: fresh })
      : this._t("summary", { n: this._fmt(this._num(e.profile.tracks)) });
    return html`<ha-card class="radar ${offline || !found ? "unavailable" : ""} anim-${c.animations ?? "full"}" style="--hcc-accent-c:${ACCENT}">
      <div class="glow"><div class="blob b1"></div><div class="blob b2"></div></div>
      <div class="head"><span class="h-icon"><ha-icon icon="mdi:radar"></ha-icon></span>
        <span class="head-text"><span class="h-title">${c.title ?? "Track Radar"}</span><span class="h-sub">${sub}</span></span></div>
      ${found ? html`${this._tiles(e)}
        ${c.show_chart === false ? nothing : this._chart(e)}
        ${c.show_tracks === false ? nothing : this._tracks(e)}
        ${c.show_scene === false ? nothing : this._sceneBlock(e)}
        ${c.show_changes === false ? nothing : this._changes(e)}
        ${c.show_supporters === false ? nothing : this._supporters(e)}
        ${c.show_audience === false ? nothing : this._audienceBlock(e)}
        ${c.show_playlists === false ? nothing : this._playlists(e)}
        ${c.show_hotspots === false ? nothing : this._hotspots(e)}
        <div class="note source">${this._t("source")}</div>` : nothing}
    </ha-card>`;
  }

  static styles = [cardStyles, css`
    ha-card.radar { gap: 12px; container-type: inline-size; height: auto; }
    .head { display: flex; align-items: center; gap: 10px; }
    .h-icon { flex: none; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); }
    .head-text { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .h-title { font-size: 17px; font-weight: 600; line-height: 1.2; }
    .h-sub { font-size: 12.5px; font-weight: 600; color: var(--accent); }
    .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    @container (max-width: 480px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .tile { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 0 10px; padding: 10px; border: none; border-radius: 16px; cursor: pointer;
      text-align: left; color: var(--primary-text-color); background: color-mix(in srgb, var(--tc) 10%, transparent); }
    .t-icon { grid-row: span 2; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; color: var(--tc); background: color-mix(in srgb, var(--tc) 18%, transparent); }
    .t-icon ha-icon { --mdc-icon-size: 20px; }
    .t-val { font-size: 20px; font-weight: 700; line-height: 1.15; }
    .t-name { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .badge { position: absolute; top: 8px; right: 8px; padding: 2px 7px; border-radius: 99px; font-size: 11px; font-weight: 700; color: #1b1b1b; background: #66bb6a; }
    .block { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 16px; background: rgba(127,127,127,0.07); min-width: 0; }
    .bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    h3 { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 14.5px; font-weight: 600; }
    h3 ha-icon { --mdc-icon-size: 19px; color: var(--accent); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; box-sizing: border-box; padding: 4px 11px; border: none; border-radius: 99px; cursor: pointer; text-decoration: none;
      font-size: 12.5px; font-weight: 600; color: var(--secondary-text-color); background: rgba(127,127,127,0.13); transition: background 0.25s, color 0.25s; }
    .chip.on { color: var(--primary-text-color); background: color-mix(in srgb, var(--accent) 32%, transparent); }
    .chip em { font-style: normal; font-weight: 700; opacity: 0.75; }
    .chip ha-icon { --mdc-icon-size: 15px; color: var(--accent); }
    button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .diff { font-size: 12.5px; color: var(--secondary-text-color); }
    .diff b { font-size: 17px; color: #66bb6a; } .diff.down b { color: #ef5350; }
    .plot { position: relative; }
    .plot svg { display: block; width: 100%; height: 120px; }
    .plot .grid { stroke: rgba(127,127,127,0.25); stroke-width: 1; stroke-dasharray: 3 4; vector-effect: non-scaling-stroke; }
    .plot .line { fill: none; stroke: var(--accent); stroke-width: 2.4; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
    .plot .area { fill: color-mix(in srgb, var(--accent) 16%, transparent); }
    .lab { position: absolute; left: 0; font-size: 10.5px; color: var(--secondary-text-color); }
    .lab.top { top: -4px; } .lab.bottom { bottom: -2px; }
    .dates { display: flex; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); }
    .empty { min-height: 80px; display: grid; place-items: center; text-align: center; font-size: 12.5px; color: var(--secondary-text-color); }
    .empty.small { min-height: 48px; }
    .track { display: flex; flex-direction: column; gap: 4px; padding: 4px 0; border: none; background: none; cursor: pointer; text-align: left; color: var(--primary-text-color); min-width: 0; }
    .tr-top { display: flex; justify-content: space-between; gap: 10px; font-size: 13.5px; }
    .tr-top b { flex: none; }
    .tr-name { min-width: 0; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tr-sub { font-size: 11.5px; color: var(--secondary-text-color); }
    .meter { height: 6px; border-radius: 3px; background: rgba(127,127,127,0.18); overflow: hidden; }
    .meter i { display: block; height: 100%; border-radius: 3px; background: var(--accent); transition: width 0.6s var(--ease-out); }
    .person { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; min-width: 0; padding: 0; border: none; background: none; cursor: pointer; font: inherit; text-align: left; text-decoration: none; color: var(--primary-text-color); }
    .chev { flex: none; --mdc-icon-size: 18px; color: var(--secondary-text-color); }
    .actions { display: flex; flex-direction: column; gap: 8px; margin: 4px 0 8px 44px; padding-left: 10px; border-left: 2px solid color-mix(in srgb, var(--accent) 40%, transparent); }
    .action { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; min-width: 0; }
    .action .tr-name { max-width: 100%; white-space: normal; color: var(--primary-text-color); text-decoration: none; }
    .pill.did ha-icon { color: var(--accent); }
    .profile { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; min-height: 36px; font-size: 12.5px; font-weight: 600; color: var(--accent); text-decoration: none; }
    .profile ha-icon { --mdc-icon-size: 16px; }
    .avatar { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .who b { font-size: 13.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .who small { font-size: 11.5px; color: var(--secondary-text-color); }
    .pill { flex: none; display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 99px; font-size: 11.5px; font-weight: 600; color: var(--secondary-text-color); background: rgba(127,127,127,0.14); }
    .pill ha-icon { --mdc-icon-size: 13px; }
    .pill.new { color: #1b1b1b; background: #66bb6a; }
    .spot { display: flex; align-items: center; justify-content: space-between; gap: 6px 10px; flex-wrap: wrap; }
    .spot .tr-name { flex: 1 1 140px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .tag { display: inline-flex; align-items: center; gap: 3px; padding: 4px 10px; border-radius: 8px; font-size: 12.5px; background: rgba(127,127,127,0.13); }
    .tag.new { font-weight: 600; background: color-mix(in srgb, #66bb6a 26%, transparent); }
    .tag ha-icon { --mdc-icon-size: 14px; }
    .tag-row { display: flex; align-items: center; gap: 10px; min-height: 40px; }
    .pill.above { color: #1b1b1b; background: #66bb6a; }
    .pill.below { color: #fff; background: #c62828; }
    .tag.gone { text-decoration: line-through; opacity: 0.7; }
    .who b.wrap { white-space: normal; }
    .place { cursor: default; }
    h4 { margin: 8px 0 0; font-size: 13px; font-weight: 600; }
    .table { display: grid; gap: 7px 14px; font-size: 13px; align-items: baseline; }
    .table.months { grid-template-columns: 1fr repeat(3, auto); }
    .table.peers { grid-template-columns: minmax(0, 1fr) repeat(2, auto); }
    .table > span { text-align: right; font-variant-numeric: tabular-nums; }
    .table > b { font-weight: 500; overflow-wrap: anywhere; }
    .table > span:nth-child(-n + 3), .table.months > span:nth-child(4) { font-size: 11.5px; color: var(--secondary-text-color); }
    .table ha-icon, .note ha-icon { --mdc-icon-size: 13px; color: #ffb300; margin-left: 4px; }
    .days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; align-items: end; }
    .day { display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 11.5px; }
    .day i { display: block; width: 60%; border-radius: 4px 4px 0 0; background: rgba(127,127,127,0.4); }
    .day.above i { background: #66bb6a; } .day.below i { background: #c62828; }
    .day b { font-weight: 600; } .day small { color: var(--secondary-text-color); }
    .change { display: flex; flex-direction: column; gap: 6px; }
    .change + .change { padding-top: 8px; border-top: 1px solid rgba(127,127,127,0.2); }
    .mistake { display: flex; gap: 8px; padding: 9px 11px; border-radius: 12px; font-size: 12.5px; line-height: 1.4; background: color-mix(in srgb, #ffb300 18%, transparent); }
    .mistake ha-icon { flex: none; --mdc-icon-size: 19px; color: #ffb300; }
    .more { align-self: center; display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 4px 12px; border: none; background: none; cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--accent); }
    .more ha-icon { --mdc-icon-size: 18px; }
    .note { font-size: 11.5px; color: var(--secondary-text-color); }
    .source { text-align: right; opacity: 0.8; }
  `];
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-track-radar-card": HaTrackRadarCard;
  }
}
