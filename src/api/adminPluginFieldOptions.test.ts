import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  captureProfileRequestContext,
  setAccessToken,
  setProfileId,
  setProfileToken,
} from "@/api/client";

import { fetchPluginFieldOptions } from "./adminPluginFieldOptions";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("fetchPluginFieldOptions", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    setAccessToken("admin-access");
    setProfileId("admin-profile");
    setProfileToken("pin-proof");
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    setAccessToken(null);
    setProfileId(null);
    setProfileToken(null);
  });

  it("calls the route through Silo's plugin-content proxy as the admin", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        message: "",
        options: [{ value: "llama3", label: "Llama 3" }],
      }),
    );

    const result = await fetchPluginFieldOptions(
      7,
      "/v1/admin/models",
      captureProfileRequestContext()!,
    );

    expect(result).toEqual({ kind: "options", options: [{ value: "llama3", label: "Llama 3" }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v2/plugin-content/plugins/7/v1/admin/models");
    expect(init?.method).toBe("GET");
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer admin-access");
    expect(headers["X-Profile-Id"]).toBe("admin-profile");
    expect(headers["X-Profile-Token"]).toBe("pin-proof");
  });

  it("returns the message of a failed answer's JSON body", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, { success: false, message: "Only an admin can list models." }),
    );

    const result = await fetchPluginFieldOptions(
      7,
      "/v1/admin/models",
      captureProfileRequestContext()!,
    );

    expect(result).toEqual({ kind: "unavailable", message: "Only an admin can list models." });
  });

  it("refuses to follow a redirect from the plugin", async () => {
    // A browser rejects a fetch made with redirect: "error" when the answer
    // is a redirect. Without that option it would follow the redirect.
    fetchMock.mockImplementation(async (_url, init) => {
      if (init?.redirect === "error") throw new TypeError("Failed to fetch");
      return new Response(null, { status: 302, headers: { Location: "/api/v2/admin/users" } });
    });

    const result = await fetchPluginFieldOptions(
      7,
      "/v1/admin/models",
      captureProfileRequestContext()!,
    );

    expect(result).toEqual({ kind: "unavailable", message: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe("error");
  });

  it("keeps the first of repeated values and labels an unlabeled option by its value", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        message: "",
        options: [
          { value: "llama3", label: "Llama 3" },
          { value: "mistral", label: "" },
          { value: "llama3", label: "Llama 3 again" },
          { value: "qwen" },
        ],
      }),
    );

    const result = await fetchPluginFieldOptions(
      7,
      "/v1/admin/models",
      captureProfileRequestContext()!,
    );

    expect(result).toEqual({
      kind: "options",
      options: [
        { value: "llama3", label: "Llama 3" },
        { value: "mistral", label: "mistral" },
        { value: "qwen", label: "qwen" },
      ],
    });
  });
});
