import { describe, expect, it } from "vitest";

import { OPTIONS_ROUTE_KEYWORD, parseOptionsRoutes } from "./schemaFormUtils";

function schemaWithRoute(route: unknown, type: unknown = "string"): string {
  return JSON.stringify({
    type: "object",
    properties: { model: { type, [OPTIONS_ROUTE_KEYWORD]: route } },
  });
}

describe("parseOptionsRoutes", () => {
  it.each([
    ["a plain path", "/v1/admin/models", "/v1/admin/models"],
    ["the root path", "/", "/"],
    ["letters, digits and -._~", "/v1/a-b_c.d~e/9", "/v1/a-b_c.d~e/9"],
  ])("reads the options route: %s", (_name, route, expected) => {
    expect(parseOptionsRoutes(schemaWithRoute(route))).toEqual({ model: expected });
  });

  it("reads the options route of each string property and skips the rest", () => {
    const schema = JSON.stringify({
      type: "object",
      properties: {
        model: { type: "string", [OPTIONS_ROUTE_KEYWORD]: "/v1/admin/models" },
        voice: { type: "string", [OPTIONS_ROUTE_KEYWORD]: "/v1/admin/voices" },
        address: { type: "string" },
        limit: { type: "integer", [OPTIONS_ROUTE_KEYWORD]: "/v1/admin/limits" },
      },
    });

    expect(parseOptionsRoutes(schema)).toEqual({
      model: "/v1/admin/models",
      voice: "/v1/admin/voices",
    });
  });

  it.each([
    ["a parent step", "/v1/../admin"],
    ["a trailing parent step", "/v1/.."],
    ["a double slash", "//evil.example/v1"],
    ["a double slash inside", "/v1//models"],
    ["a query", "/v1/models?all=1"],
    ["a fragment", "/v1/models#top"],
    ["a backslash", "/v1\\models"],
    ["no leading slash", "v1/models"],
    ["an absolute URL", "https://example.com/v1/models"],
    ["an encoded character", "/v1/%2e%2e/admin"],
    ["a space", "/v1/my models"],
    ["an empty string", ""],
    ["a number", 7],
    ["null", null],
  ])("ignores an unsafe route: %s", (_name, route) => {
    expect(parseOptionsRoutes(schemaWithRoute(route))).toEqual({});
  });

  it.each([
    ["no schema", undefined],
    ["an empty schema", ""],
    ["bad JSON", "{"],
    ["a schema with no properties", JSON.stringify({ type: "object" })],
    ["an array", "[]"],
  ])("returns no routes for %s", (_name, schema) => {
    expect(parseOptionsRoutes(schema)).toEqual({});
  });
});
