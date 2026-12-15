import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessToken, setProfileId } from "@/api/client";
import { CUE_PLUGIN_ID } from "@/api/cue/types";
import { resetCueStore } from "@/lib/cue/askStore";
import { installV2Recorder, v2Recorder } from "@/test/v2Recorder";
import CueBubble from "./CueBubble";

vi.mock("@/api/v2/request", async () => (await import("@/test/v2Recorder")).mockV2Request());
installV2Recorder();

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u1" } }),
  useOptionalAuth: () => ({ user: { id: "u1" } }),
}));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: "adult-1" }, hasSelectedProfile: true }),
}));
vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({ startPlayback: vi.fn() }),
}));

const statusCalls: string[] = [];

function installation(id: string, pluginId: string) {
  return {
    id,
    plugin_id: pluginId,
    version: "0.1.0",
    user_config_schema: [],
    routes: [],
    assets: [],
  };
}

function listPlugins(...items: ReturnType<typeof installation>[]) {
  v2Recorder.answer("GET /api/v2/settings/plugins", { items });
}

function answerStatus(response: () => Response) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    statusCalls.push(String(input));
    return response();
  });
}

function renderBubble() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CueBubble />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function bubble() {
  return screen.queryByRole("button", { name: "Ask Cue" });
}

describe("CueBubble", () => {
  beforeEach(() => {
    statusCalls.length = 0;
    setAccessToken("access-1");
    setProfileId("adult-1");
    resetCueStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
    setProfileId(null);
  });

  it("hides the bubble without Cue or a status answer", async () => {
    // Silo lists another plugin but not Cue: no status call, no bubble.
    listPlugins(installation("2", "acme.weather"));
    answerStatus(() => new Response("{}", { status: 200 }));
    renderBubble();
    await waitFor(() => expect(v2Recorder.callsOf("GET /api/v2/settings/plugins")).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(statusCalls).toEqual([]);
    expect(bubble()).not.toBeInTheDocument();
    cleanup();

    // Cue is listed but its status fails (Silo's plain-text 502): no bubble.
    listPlugins(installation("2", "acme.weather"), installation("9", CUE_PLUGIN_ID));
    answerStatus(() => new Response("plugin routes unavailable", { status: 502 }));
    renderBubble();
    await waitFor(() =>
      expect(statusCalls).toEqual(["/api/v2/plugin-content/plugins/9/v1/status"]),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bubble()).not.toBeInTheDocument();
  });

  it("shows the bubble when status answers", async () => {
    // Cue answers without a ready model; exact-title asks still work.
    listPlugins(installation("9", CUE_PLUGIN_ID));
    answerStatus(
      () =>
        new Response(JSON.stringify({ provider_ready: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    renderBubble();
    expect(await screen.findByRole("button", { name: "Ask Cue" })).toBeVisible();
    expect(statusCalls).toEqual(["/api/v2/plugin-content/plugins/9/v1/status"]);
  });

  it("moves focus into the panel and closes it on Escape", async () => {
    listPlugins(installation("9", CUE_PLUGIN_ID));
    answerStatus(
      () =>
        new Response(JSON.stringify({ provider_ready: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    renderBubble();
    const button = await screen.findByRole("button", { name: "Ask Cue" });

    fireEvent.click(button);
    const input = screen.getByRole("textbox", { name: "Your question for Cue" });
    expect(input).toHaveFocus();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    // The close button also hands focus back to the bubble.
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Close Cue" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});
