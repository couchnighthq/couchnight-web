/**
 * Runs the Silo lookups ("steps") Cue asks for, as the person who asked.
 *
 * Cue never calls Silo itself. Each step names a Silo call; the web makes it
 * with the person's own session and the profile captured when they pressed
 * Send, so Silo filters every answer by that profile's limits (a kid profile
 * never sees a title above its maturity rating). The results are cut down to
 * the fields Cue's contract names before they are posted back.
 */
import type { ProfileRequestContextSnapshot } from "@/api/client";
import type { CueItem, CueStep, CueStepResult } from "@/api/cue/types";
import { v2, type V2Result } from "@/api/v2/request";
import { tmdbImageURL } from "@/lib/mediaRequests";

/**
 * The most items each list step asks Silo for: the smaller of 50 and the
 * largest `limit` its Silo call accepts (the `maximum` in Silo's operation
 * definition). Silo answers a larger limit with 422, so the step would get
 * nothing; 50 keeps the lists that go into Cue's prompt small. Request search
 * takes no limit, and the step keeps at most 50 of its results.
 */
export const CUE_STEP_ITEM_LIMITS = {
  search_catalog: 50, // POST /api/v2/catalog/query, body.limit (Silo maximum 100)
  for_you: 50, // GET /api/v2/recommendations/for-you/main (Silo maximum 50)
  watch_tonight: 20, // GET /api/v2/recommendations/watch-tonight (Silo maximum 20)
  similar: 50, // GET /api/v2/recommendations/similar/{item_id} (Silo maximum 50)
  search_request_media: 50, // GET /api/v2/requests/search (no limit parameter)
} as const satisfies Record<string, number>;

type CatalogItemV2 = V2Result<"POST /api/v2/catalog/query">["items"][number];
type WatchTonightItemV2 = V2Result<"GET /api/v2/recommendations/watch-tonight">["items"][number];
type RequestMediaResultV2 = V2Result<"GET /api/v2/requests/search">["results"][number];

/** Thrown for a step whose params are missing; the step then reports `silo_error`. */
class MissingParamError extends Error {}

function stringParam(step: CueStep, name: string): string {
  const value = step.params?.[name];
  if (typeof value !== "string" || !value.trim()) throw new MissingParamError(name);
  return value;
}

/** Copies a library item from Silo into Cue's item shape; missing fields are null. */
export function toCueItem(item: CatalogItemV2 | WatchTonightItemV2): CueItem {
  const tmdbId = Number(item.tmdb_id);
  return {
    item_id: item.content_id,
    // Silo sends the TMDB id as a string; the contract carries a number.
    ...(item.tmdb_id && Number.isInteger(tmdbId) ? { tmdb_id: tmdbId } : {}),
    media_type: item.type,
    title: item.title,
    year: item.year ?? null,
    runtime_minutes: item.runtime ?? null,
    rating: item.content_rating || null,
    genres: item.genres ?? [],
    overview: item.overview || null,
    poster_url: item.poster_url || null,
  };
}

/** Copies a request search result (a title Silo can request) into Cue's item shape. */
export function toCueRequestItem(result: RequestMediaResultV2): CueItem {
  return {
    ...(result.library_content_id ? { item_id: result.library_content_id } : {}),
    tmdb_id: result.tmdb_id,
    media_type: result.media_type,
    title: result.title,
    year: result.year ?? null,
    runtime_minutes: null,
    rating: null,
    genres: [],
    overview: result.overview || null,
    poster_url: tmdbImageURL(result.poster_path),
    ...(result.request?.state ? { request_state: result.request.state } : {}),
  };
}

async function runStep(
  step: CueStep,
  profileContext: ProfileRequestContextSnapshot,
  signal: AbortSignal,
): Promise<CueStepResult | null> {
  const items = (
    list: Array<CatalogItemV2 | WatchTonightItemV2>,
    limit: number,
  ): CueStepResult => ({
    step_id: step.step_id,
    ok: true,
    items: list.slice(0, limit).map(toCueItem),
  });
  switch (step.kind) {
    case "search_catalog": {
      const limit = CUE_STEP_ITEM_LIMITS.search_catalog;
      const page = await v2("POST /api/v2/catalog/query", {
        body: { q: stringParam(step, "query"), limit },
        profileContext,
        signal,
      });
      return items(page.items, limit);
    }
    case "for_you": {
      const limit = CUE_STEP_ITEM_LIMITS.for_you;
      const row = await v2("GET /api/v2/recommendations/for-you/main", {
        query: { limit },
        profileContext,
        signal,
      });
      return items(row.items, limit);
    }
    case "watch_tonight": {
      const limit = CUE_STEP_ITEM_LIMITS.watch_tonight;
      const answer = await v2("GET /api/v2/recommendations/watch-tonight", {
        query: { limit },
        profileContext,
        signal,
      });
      return items(answer.items, limit);
    }
    case "similar": {
      const limit = CUE_STEP_ITEM_LIMITS.similar;
      const answer = await v2("GET /api/v2/recommendations/similar/{item_id}", {
        path: { item_id: stringParam(step, "item_id") },
        query: { limit },
        profileContext,
        signal,
      });
      return items(answer.items, limit);
    }
    case "request_status": {
      const status = await v2("GET /api/v2/requests/status", { profileContext, signal });
      return {
        step_id: step.step_id,
        ok: true,
        may_request: Boolean(status.allowed && status.requests_enabled),
      };
    }
    case "search_request_media": {
      const page = await v2("GET /api/v2/requests/search", {
        query: { q: stringParam(step, "query") },
        profileContext,
        signal,
      });
      return {
        step_id: step.step_id,
        ok: true,
        items: page.results
          .slice(0, CUE_STEP_ITEM_LIMITS.search_request_media)
          .map(toCueRequestItem),
      };
    }
    default:
      return null;
  }
}

/**
 * Runs one round of steps at the same time and answers one result per step,
 * in the steps' order. It never throws for a step: a Silo call that fails
 * gives `{ok: false, error: "silo_error"}`, and a kind this web does not know
 * gives `{ok: false, error: "unsupported_step"}`, so Cue can answer without it.
 */
export async function runSteps(
  steps: CueStep[],
  profile: ProfileRequestContextSnapshot,
  signal: AbortSignal,
): Promise<CueStepResult[]> {
  return Promise.all(
    steps.map(async (step): Promise<CueStepResult> => {
      try {
        const result = await runStep(step, profile, signal);
        return result ?? { step_id: step.step_id, ok: false, error: "unsupported_step" };
      } catch {
        return { step_id: step.step_id, ok: false, error: "silo_error" };
      }
    }),
  );
}
