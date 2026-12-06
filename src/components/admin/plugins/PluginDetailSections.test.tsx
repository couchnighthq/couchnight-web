// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PluginInstallation } from "@/api/types";

import { PluginSettingsPanels } from "./PluginDetailSections";

const formProps = vi.hoisted(() => [] as { schema: { key: string }; installationId?: number }[]);

vi.mock("./PluginConfigForm", () => ({
  PluginConfigForm: (props: { schema: { key: string }; installationId?: number }) => {
    formProps.push(props);
    return null;
  },
}));

describe("PluginSettingsPanels", () => {
  it("passes the installation id to each settings form", () => {
    const installation = {
      id: 42,
      global_config_schema: [
        { key: "provider", title: "Provider", json_schema: "{}", required: true },
        { key: "model", title: "Model", json_schema: "{}", required: false },
      ],
      global_configs: [],
      capabilities: [],
    } as unknown as PluginInstallation;
    const client = new QueryClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }

    render(<PluginSettingsPanels installation={installation} missingKeys={new Set()} />, {
      wrapper: Wrapper,
    });

    expect(formProps.map((props) => [props.schema.key, props.installationId])).toEqual([
      ["provider", 42],
      ["model", 42],
    ]);
  });
});
