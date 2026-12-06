/**
 * The JSON shapes of Cue's plugin routes. Cue is CouchNight's chat helper,
 * a Silo plugin (plugin id `couchnight.cue`) that the web reaches through
 * Silo at `/api/v2/plugin-content/plugins/{installation_id}`. The contract
 * is written down in couchnight-cue's docs/routes.md.
 *
 * Cue never calls Silo itself. When it needs a library lookup it answers an
 * ask with "steps"; the web runs each step against Silo with the person's
 * own session and posts the results back, so Silo applies the profile's
 * limits.
 */

/** The plugin id Silo lists Cue under in the plugin settings list. */
export const CUE_PLUGIN_ID = "couchnight.cue";

/** The error codes Cue sends as `{"error": "<code>"}` on a failed answer. */
export const CUE_ERROR_CODES = [
  "no_profile",
  "provider_unavailable",
  "ask_expired",
  "wrong_round",
] as const;
export type CueErrorCode = (typeof CUE_ERROR_CODES)[number];

/** `GET /v1/status`. */
export interface CueStatus {
  provider_ready: boolean;
}

/** `POST /v1/asks` answers 202 with this. */
export interface CueAskCreated {
  ask_id: string;
}

export type CueAskStatus = "thinking" | "needs_steps" | "done" | "failed";

/** The Silo lookups Cue can ask for. Each names the Silo call the web makes. */
export type CueStepKind =
  | "search_catalog"
  | "for_you"
  | "watch_tonight"
  | "similar"
  | "request_status"
  | "search_request_media";

/** One lookup Cue asks the web to run. `kind` may be one this web does not know. */
export interface CueStep {
  step_id: string;
  kind: string;
  params?: Record<string, unknown> | null;
}

/** One title the web found, copied from Silo and cut down to these fields. */
export interface CueItem {
  item_id?: string;
  tmdb_id?: number;
  media_type: string;
  title: string;
  year: number | null;
  runtime_minutes: number | null;
  /** The age rating, for example "PG-13"; not a score. */
  rating: string | null;
  genres: string[];
  overview: string | null;
  poster_url: string | null;
  /** The active Silo request's state (pending, approved or processing), when one exists. */
  request_state?: string;
}

/** What the web found for one step. */
export interface CueStepResult {
  step_id: string;
  ok: boolean;
  items?: CueItem[];
  may_request?: boolean;
  error?: "unsupported_step" | "silo_error";
}

/** One title in Cue's answer. */
export interface CueCard {
  kind: "play" | "request";
  item_id?: string;
  tmdb_id?: number;
  media_type: string;
  title: string;
  year?: number | null;
  runtime_minutes?: number | null;
  rating?: string | null;
  poster_url?: string | null;
  reason?: string | null;
  request_state?: string;
}

/** `GET /v1/asks/{ask_id}`: where an ask stands. */
export interface CueAsk {
  status: CueAskStatus;
  round?: number;
  steps?: CueStep[];
  conversation_id: string;
  reply: string;
  cards: CueCard[];
  suggestions: string[];
}

/**
 * How much Cue says per answer, from least to most. Cue stores one of these
 * per profile (couchnight-cue's docs/routes.md, `/v1/profile/settings`).
 */
export const CUE_CHATTINESS = ["brief", "normal", "chatty"] as const;
export type CueChattiness = (typeof CUE_CHATTINESS)[number];

/**
 * `GET` and `PUT /v1/profile/settings`: the active profile's Cue settings.
 * `chattiness` is a plain string, not CueChattiness, because a newer Cue may
 * send a value this web does not list. Later settings (personality, look)
 * arrive as more fields; the web ignores the ones it does not know.
 */
export interface CueProfileSettings {
  chattiness: string;
}

/**
 * The `PUT /v1/profile/settings` body. It carries only the fields the person
 * changed, so Cue keeps every other stored setting as it is.
 */
export interface CueProfileSettingsPatch {
  chattiness?: CueChattiness;
}
