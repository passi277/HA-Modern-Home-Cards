import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant, TrackRadarCardConfig } from "./types";
import { CARD_VERSION } from "./const";
import { localize } from "./localize/localize";

const SHOW = ["chart", "tracks", "scene", "changes", "supporters", "audience", "playlists", "hotspots"] as const;

/** Visueller Editor: Titel, Profil, Zeitraum, Zeilen, Bereiche. */
@customElement("ha-track-radar-card-editor")
export class HaTrackRadarCardEditor extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: TrackRadarCardConfig;

  public setConfig(config: TrackRadarCardConfig): void {
    this._config = config;
  }

  private _t(key: string): string {
    return localize(this.hass, `track_radar_editor.${key}`);
  }

  private _schema() {
    return [
      { name: "title", selector: { text: {} } },
      { name: "entity", selector: { entity: { filter: { domain: "sensor", integration: "track_radar" } } } },
      { type: "grid", name: "", schema: [
        { name: "days", selector: { select: { mode: "dropdown", options: ["7", "30", "90"] } } },
        { name: "max_rows", selector: { number: { min: 1, max: 25, mode: "box" } } },
      ] },
      { type: "grid", name: "", schema: SHOW.map((k) => ({ name: `show_${k}`, selector: { boolean: {} } })) },
    ];
  }

  private _computeLabel = (s: { name: string }): string => this._t(s.name);

  private _valueChanged(ev: CustomEvent): void {
    const v = ev.detail.value as Record<string, unknown>;
    const config: TrackRadarCardConfig = { ...this._config! };
    if (v.title) config.title = String(v.title); else delete config.title;
    if (v.entity) config.entity = String(v.entity); else delete config.entity;
    const days = Number(v.days), rows = Number(v.max_rows);
    if (days === 7 || days === 90) config.days = days; else delete config.days;
    if (rows > 0 && rows !== 5) config.max_rows = rows; else delete config.max_rows;
    for (const k of SHOW) { if (v[`show_${k}`] === false) config[`show_${k}`] = false; else delete config[`show_${k}`]; }
    this._config = config;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
  }

  protected render() {
    if (!this.hass || !this._config) return nothing;
    const c = this._config;
    const data: Record<string, unknown> = { title: c.title, entity: c.entity, days: String(c.days ?? 30), max_rows: c.max_rows ?? 5 };
    for (const k of SHOW) data[`show_${k}`] = c[`show_${k}`] !== false;
    return html`<ha-form .hass=${this.hass} .data=${data} .schema=${this._schema()}
      .computeLabel=${this._computeLabel} @value-changed=${this._valueChanged}></ha-form>
      <p class="hint">${this._t("hint")}</p>
      <div class="version">HA Modern Home Cards v${CARD_VERSION}</div>`;
  }

  static styles = css`
    :host { display: block; }
    .hint { font-size: 12px; color: var(--secondary-text-color); margin: 8px 2px 0; }
    .version { margin-top: 12px; text-align: right; font-size: 11px; color: var(--secondary-text-color); opacity: 0.7; }
  `;
}
