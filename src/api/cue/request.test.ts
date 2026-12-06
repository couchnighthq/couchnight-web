import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  captureProfileRequestContext,
  setAccessToken,
  setProfileId,
  setProfileToken,
} from "@/api/client";
import { CUE_REQUEST_TIMEOUT_MS, CueError, cueRequest } from "./request";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("cueRequest", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    setAccessToken("access-1");
    setProfileId("kid-7");
    setProfileToken("pin-proof-7");
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    setAccessToken(null);
    setProfileId(null);
    setProfileToken(null);
  });

  it("sends the captured profile headers", async () => {
    fetchMock.mockResolvedValue(jsonResponse(202, { ask_id: "a1" }));
    const profile = captureProfileRequestContext();
    expect(profile).not.toBeNull();
    // The person switches to another profile of the same account before the
    // request goes out; it still carries the profile captured at Send.
    setProfileId("adult-1");
    setProfileToken(null);

    const answer = await cueRequest<{ ask_id: string }>(12, "POST", "/v1/asks", {
      body: { text: "Heat" },
      profile: profile!,
    });

    expect(answer).toEqual({ ask_id: "a1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v2/plugin-content/plugins/12/v1/asks");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ text: "Heat" }));
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-1");
    expect(headers["X-Profile-Id"]).toBe("kid-7");
    expect(headers["X-Profile-Token"]).toBe("pin-proof-7");
    expect(headers["Content-Type"]).toBe("application/json");
    // Only Silo sets the identity headers Cue trusts; the web never sends them.
    const names = Object.keys(headers).map((name) => name.toLowerCase());
    expect(names).not.toContain("x-silo-user-id");
    expect(names).not.toContain("x-silo-profile-id");
    expect(names).not.toContain("x-silo-user-role");
  });

  it("ends a stalled request after its deadline", async () => {
    vi.useFakeTimers();
    try {
      // The network never answers; only an abort ends the fetch.
      fetchMock.mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("The operation was aborted.", "AbortError")),
            );
          }),
      );
      const profile = captureProfileRequestContext()!;
      const outcome = cueRequest(12, "GET", "/v1/asks/a1", { profile }).catch(
        (error: unknown) => error,
      );

      await vi.advanceTimersByTimeAsync(CUE_REQUEST_TIMEOUT_MS - 1);
      let settled = false;
      void outcome.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      const error = await outcome;
      expect(error).toBeInstanceOf(CueError);
      expect((error as CueError).code).toBeNull();

      // A caller's own abort is not turned into a CueError.
      const caller = new AbortController();
      const aborted = cueRequest(12, "GET", "/v1/status", {
        profile,
        signal: caller.signal,
      }).catch((reason: unknown) => reason);
      caller.abort();
      expect(await aborted).not.toBeInstanceOf(CueError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the error code from the body", async () => {
    const profile = captureProfileRequestContext()!;
    const failure = async (response: Response) => {
      fetchMock.mockResolvedValueOnce(response);
      return cueRequest(12, "GET", "/v1/asks/a1", { profile }).then(
        () => {
          throw new Error("expected a CueError");
        },
        (error: unknown) => error,
      );
    };

    const expired = await failure(jsonResponse(404, { error: "ask_expired" }));
    expect(expired).toBeInstanceOf(CueError);
    expect((expired as CueError).code).toBe("ask_expired");
    expect((expired as CueError).status).toBe(404);

    const busy = await failure(jsonResponse(409, { error: "wrong_round" }));
    expect((busy as CueError).code).toBe("wrong_round");

    // Silo's own proxy errors are plain text, and Cue's 400 carries no code.
    const proxy = await failure(new Response("plugin routes unavailable", { status: 502 }));
    expect(proxy).toBeInstanceOf(CueError);
    expect((proxy as CueError).code).toBeNull();
    const invalid = await failure(jsonResponse(400, { message: "text is empty" }));
    expect((invalid as CueError).code).toBeNull();
    const unknown = await failure(jsonResponse(404, { error: "not_found" }));
    expect((unknown as CueError).code).toBeNull();

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const network = await cueRequest(12, "GET", "/v1/status", { profile }).catch(
      (error: unknown) => error,
    );
    expect(network).toBeInstanceOf(CueError);
    expect((network as CueError).code).toBeNull();
  });
});
