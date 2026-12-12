import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import type { ProfileRequestContextSnapshot } from "@/api/client";
import type { CueStep } from "@/api/cue/types";
import { installV2Recorder, v2Recorder } from "@/test/v2Recorder";
import { CUE_STEP_ITEM_LIMITS, runSteps } from "./stepRunner";

// The recorder answers the Silo calls; the wrapper also records the profile
// snapshot each call was sent under, which the recorder itself does not keep.
const sent = vi.hoisted(() => ({ profiles: [] as unknown[] }));
vi.mock("@/api/v2/request", async () => {
  const mocked = await (await import("@/test/v2Recorder")).mockV2Request();
  return {
    ...mocked,
    v2: (operation: string, options: Parameters<typeof mocked.v2>[1] = {}) => {
      sent.profiles.push((options as { profileContext?: unknown }).profileContext);
      return mocked.v2(operation, options);
    },
  };
});
installV2Recorder();

const profile: ProfileRequestContextSnapshot = {
  accessToken: "access-1",
  authContextVersion: 1,
  serverOrigin: "http://localhost:3000",
  profileId: "kid-7",
  profileToken: "pin-proof-7",
};

// A catalog item as Silo answers it, with fields Cue must not receive.
const heat = {
  content_id: "movie:heat-1995",
  type: "movie",
  title: "Heat",
  year: 1995,
  runtime: 170,
  content_rating: "R",
  tmdb_id: "949",
  genres: ["Crime", "Thriller"],
  keywords: ["heist"],
  status: "available",
  overview: "A detective hunts a thief.",
  poster_url: "/img/heat.jpg",
  backdrop_url: "/img/heat-backdrop.jpg",
  library_id: 3,
};

const heatItem = {
  item_id: "movie:heat-1995",
  tmdb_id: 949,
  media_type: "movie",
  title: "Heat",
  year: 1995,
  runtime_minutes: 170,
  rating: "R",
  genres: ["Crime", "Thriller"],
  overview: "A detective hunts a thief.",
  poster_url: "/img/heat.jpg",
};

function step(step_id: string, kind: string, params: Record<string, unknown> = {}): CueStep {
  return { step_id, kind, params };
}

function answerAllLists() {
  v2Recorder.answer("POST /api/v2/catalog/query", {
    items: [heat],
    total: 1,
    total_exact: true,
    window_cursor: "w",
  });
  v2Recorder.answer("GET /api/v2/recommendations/for-you/main", {
    type: "for_you",
    title: "For you",
    items: [heat],
  });
  v2Recorder.answer("GET /api/v2/recommendations/watch-tonight", {
    is_cold: false,
    items: [{ ...heat, watch_tonight_source: "continue" }],
  });
  v2Recorder.answer("GET /api/v2/recommendations/similar/{item_id}", { items: [heat] });
  v2Recorder.answer("GET /api/v2/requests/status", { allowed: true, requests_enabled: true });
  v2Recorder.answer("GET /api/v2/requests/search", {
    page: 1,
    total_pages: 1,
    total_results: 0,
    results: [],
  });
}

interface OpenAPISchema {
  $ref?: string;
  maximum?: number;
  properties?: Record<string, OpenAPISchema>;
}
interface OpenAPIParameter {
  $ref?: string;
  name?: string;
  schema?: OpenAPISchema;
}
interface OpenAPIOperation {
  parameters?: OpenAPIParameter[];
  requestBody?: { $ref?: string; content?: Record<string, { schema?: OpenAPISchema }> };
}
interface OpenAPIDocument {
  paths: Record<string, Record<string, OpenAPIOperation>>;
}

/** Follows a local `#/...` reference in the spec. */
function deref<T extends { $ref?: string }>(
  spec: OpenAPIDocument,
  node: T | undefined,
): T | undefined {
  if (!node?.$ref) return node;
  const target = node.$ref
    .slice(2)
    .split("/")
    .reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], spec) as T;
  return deref(spec, target);
}

/** The `limit` maximum (query parameter or JSON body field) Silo's spec gives an operation. */
function limitMaximum(spec: OpenAPIDocument, operation: string): number | undefined {
  const [method = "", path = ""] = operation.split(" ");
  const op = spec.paths[path]?.[method.toLowerCase()];
  const param = (op?.parameters ?? [])
    .map((parameter) => deref(spec, parameter))
    .find((parameter) => parameter?.name === "limit");
  if (param) return deref(spec, param.schema)?.maximum;
  const body = deref(spec, op?.requestBody);
  const schema = deref(spec, body?.content?.["application/json"]?.schema);
  return deref(spec, schema?.properties?.limit)?.maximum;
}

describe("runSteps", () => {
  it("each kind calls its Silo operation", async () => {
    answerAllLists();
    sent.profiles = [];
    const results = await runSteps(
      [
        step("s1", "search_catalog", { query: "Heat" }),
        step("s2", "for_you"),
        step("s3", "watch_tonight"),
        step("s4", "similar", { item_id: "movie:heat-1995" }),
        step("s5", "request_status"),
        step("s6", "search_request_media", { query: "Heat" }),
      ],
      profile,
      new AbortController().signal,
    );

    expect(v2Recorder.operations().sort()).toEqual(
      [
        "POST /api/v2/catalog/query",
        "GET /api/v2/recommendations/for-you/main",
        "GET /api/v2/recommendations/watch-tonight",
        "GET /api/v2/recommendations/similar/{item_id}",
        "GET /api/v2/requests/status",
        "GET /api/v2/requests/search",
      ].sort(),
    );
    expect(v2Recorder.callsOf("POST /api/v2/catalog/query")[0]?.body).toEqual({
      q: "Heat",
      limit: 100,
    });
    expect(v2Recorder.callsOf("GET /api/v2/recommendations/for-you/main")[0]?.query).toEqual({
      limit: 50,
    });
    // Silo rejects a watch-tonight limit above 20 with 422.
    expect(v2Recorder.callsOf("GET /api/v2/recommendations/watch-tonight")[0]?.query).toEqual({
      limit: 20,
    });
    const similar = v2Recorder.callsOf("GET /api/v2/recommendations/similar/{item_id}")[0];
    expect(similar?.path).toBe("/api/v2/recommendations/similar/movie:heat-1995");
    expect(similar?.query).toEqual({ limit: 50 });
    expect(v2Recorder.callsOf("GET /api/v2/requests/search")[0]?.query).toEqual({ q: "Heat" });
    // Every call goes out under the profile captured when the person pressed Send.
    expect(sent.profiles).toHaveLength(6);
    expect(sent.profiles.every((sentProfile) => sentProfile === profile)).toBe(true);
    expect(results.map((result) => [result.step_id, result.ok])).toEqual([
      ["s1", true],
      ["s2", true],
      ["s3", true],
      ["s4", true],
      ["s5", true],
      ["s6", true],
    ]);
  });

  it("no step asks for more items than its Silo operation accepts", async () => {
    answerAllLists();
    await runSteps(
      [
        step("s1", "search_catalog", { query: "Heat" }),
        step("s2", "for_you"),
        step("s3", "watch_tonight"),
        step("s4", "similar", { item_id: "movie:heat-1995" }),
        step("s6", "search_request_media", { query: "Heat" }),
      ],
      profile,
      new AbortController().signal,
    );

    // Each operation's limit maximum, read from the vendored Silo contract.
    const spec = JSON.parse(
      readFileSync(
        path.resolve(
          path.dirname(fileURLToPath(import.meta.url)),
          "../../../vendor/silo-contracts/contracts/api/v2/openapi.json",
        ),
        "utf8",
      ),
    ) as OpenAPIDocument;
    const sentLimits = v2Recorder.operations().map((operation) => {
      const call = v2Recorder.callsOf(operation)[0];
      const limit =
        (call?.query as { limit?: number } | undefined)?.limit ??
        (call?.body as { limit?: number } | undefined)?.limit;
      return { operation, limit, maximum: limitMaximum(spec, operation) };
    });

    expect(sentLimits).toHaveLength(5);
    for (const { operation, limit, maximum } of sentLimits) {
      if (limit === undefined) {
        // Request search takes no limit; the step only keeps a page's worth.
        expect(operation).toBe("GET /api/v2/requests/search");
        expect(maximum).toBeUndefined();
        continue;
      }
      expect(maximum, operation).toBeTypeOf("number");
      expect(limit, operation).toBeLessThanOrEqual(maximum as number);
    }
    // The steps use each operation's own maximum, not one shared number.
    expect(sentLimits.map(({ operation, limit }) => [operation, limit]).sort()).toEqual(
      [
        ["POST /api/v2/catalog/query", 100],
        ["GET /api/v2/recommendations/for-you/main", 50],
        ["GET /api/v2/recommendations/watch-tonight", 20],
        ["GET /api/v2/recommendations/similar/{item_id}", 50],
        ["GET /api/v2/requests/search", undefined],
      ].sort(),
    );
    expect(CUE_STEP_ITEM_LIMITS.search_request_media).toBeLessThanOrEqual(20);
  });

  it("items carry only contract fields", async () => {
    v2Recorder.answer("POST /api/v2/catalog/query", {
      items: [
        heat,
        // A title Silo knows little about: every missing field is sent as null.
        {
          content_id: "series:mystery",
          type: "series",
          title: "Mystery",
          genres: [],
          keywords: [],
          status: "available",
        },
      ],
      total: 2,
      total_exact: true,
      window_cursor: "w",
    });

    const [result] = await runSteps(
      [step("s1", "search_catalog", { query: "Heat" })],
      profile,
      new AbortController().signal,
    );

    expect(result).toEqual({
      step_id: "s1",
      ok: true,
      items: [
        heatItem,
        {
          item_id: "series:mystery",
          media_type: "series",
          title: "Mystery",
          year: null,
          runtime_minutes: null,
          rating: null,
          genres: [],
          overview: null,
          poster_url: null,
        },
      ],
    });
  });

  it("request search items carry tmdb id and state", async () => {
    v2Recorder.answer("GET /api/v2/requests/search", {
      page: 1,
      total_pages: 1,
      total_results: 2,
      results: [
        {
          media_type: "movie",
          tmdb_id: 1726,
          title: "Iron Man",
          year: 2008,
          overview: "A billionaire builds a suit.",
          poster_path: "/iron.jpg",
          availability: "unavailable",
          in_watchlist: false,
          request: {
            requestable: false,
            following: true,
            requested_by_viewer: true,
            state: "pending",
            status: "pending",
            request_id: "88",
          },
        },
        {
          media_type: "series",
          tmdb_id: 1399,
          title: "Game of Thrones",
          year: 2011,
          library_content_id: "series:got",
          availability: "available",
          in_watchlist: false,
          request: { requestable: false, following: false, requested_by_viewer: false },
        },
      ],
    });

    const [result] = await runSteps(
      [step("s1", "search_request_media", { query: "Iron" })],
      profile,
      new AbortController().signal,
    );

    expect(result?.items).toEqual([
      {
        tmdb_id: 1726,
        media_type: "movie",
        title: "Iron Man",
        year: 2008,
        runtime_minutes: null,
        rating: null,
        genres: [],
        overview: "A billionaire builds a suit.",
        poster_url: "https://image.tmdb.org/t/p/w342/iron.jpg",
        request_state: "pending",
      },
      {
        item_id: "series:got",
        tmdb_id: 1399,
        media_type: "series",
        title: "Game of Thrones",
        year: 2011,
        runtime_minutes: null,
        rating: null,
        genres: [],
        overview: null,
        poster_url: null,
      },
    ]);
  });

  it("may_request needs allowed and enabled", async () => {
    const mayRequest = async (status: { allowed: boolean; requests_enabled: boolean }) => {
      v2Recorder.answer("GET /api/v2/requests/status", status);
      const [result] = await runSteps(
        [step("s1", "request_status")],
        profile,
        new AbortController().signal,
      );
      return result;
    };

    expect(await mayRequest({ allowed: true, requests_enabled: true })).toEqual({
      step_id: "s1",
      ok: true,
      may_request: true,
    });
    expect((await mayRequest({ allowed: false, requests_enabled: true }))?.may_request).toBe(false);
    expect((await mayRequest({ allowed: true, requests_enabled: false }))?.may_request).toBe(false);
  });

  it("failed and unknown steps still post a result", async () => {
    v2Recorder.answer("GET /api/v2/recommendations/watch-tonight", () => {
      throw new Error("Silo is down");
    });
    v2Recorder.answer("POST /api/v2/catalog/query", {
      items: [heat],
      total: 1,
      total_exact: true,
      window_cursor: "w",
    });

    const results = await runSteps(
      [
        step("s1", "watch_tonight"),
        step("s2", "summon_dragon"),
        step("s3", "search_catalog", { query: "Heat" }),
      ],
      profile,
      new AbortController().signal,
    );

    expect(results).toEqual([
      { step_id: "s1", ok: false, error: "silo_error" },
      { step_id: "s2", ok: false, error: "unsupported_step" },
      { step_id: "s3", ok: true, items: [heatItem] },
    ]);
  });
});
