// CouchNight: live choices for plugin settings fields (couchnight-web#10).

import type { ReactNode } from "react";

import type { PluginAdminForm } from "@/api/types";
import {
  usePluginFieldOptions,
  type LiveFieldState,
} from "@/hooks/queries/admin/pluginFieldOptions";
import type { MessageKey } from "@/i18n";

import { effectiveValue, ownValue } from "./schemaFormUtils";

/**
 * Loads the choices of each field in `routes` (field key → plugin route) and
 * hands their state to `children`. It is a component rather than a hook in
 * the form so that a form with no such field never touches the query cache.
 */
export function LiveFieldOptions({
  installationId,
  routes,
  children,
}: {
  installationId: number;
  routes: Record<string, string>;
  children: (state: Record<string, LiveFieldState>) => ReactNode;
}): ReactNode {
  return children(usePluginFieldOptions(installationId, routes));
}

/**
 * The form descriptor and field notes for the live fields' state:
 * - loading: the field stays a text box, locked, with "Loading choices…" under it;
 * - choices: the field becomes a dropdown of them. A non-empty value in `values`
 *   (the form's draft) that the list lacks is added, labelled with itself, so
 *   Save never changes it by accident. An empty value adds nothing, so the
 *   dropdown shows its placeholder;
 * - unavailable: the field stays a text box with the plugin's message, or the
 *   general reason, in the form's error line under it.
 */
export function applyLiveOptions(
  descriptor: PluginAdminForm,
  state: Record<string, LiveFieldState>,
  values: Record<string, unknown>,
  t: (id: MessageKey) => string,
): {
  descriptor: PluginAdminForm;
  lockedKeys: Record<string, string>;
  errors: Record<string, string>;
} {
  const lockedKeys: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const fields = descriptor.fields.map((field) => {
    const live = ownValue(state, field.key);
    if (!live) return field;
    if (live.kind === "loading") {
      lockedKeys[field.key] = t("web.admin.plugins.configForm.optionsLoading");
      return field;
    }
    if (live.kind === "unavailable") {
      errors[field.key] = live.message ?? t("web.admin.plugins.configForm.optionsFailed");
      return field;
    }
    const current = String(effectiveValue(field, values) ?? "");
    const listed = current === "" || live.options.some((option) => option.value === current);
    return {
      ...field,
      control: "SELECT" as const,
      dynamic_options: false,
      // A text box's placeholder is an example value. In a dropdown it would
      // read as the chosen value, so the dropdown shows "Select…" instead.
      placeholder: undefined,
      options: listed ? live.options : [...live.options, { value: current, label: current }],
    };
  });
  return { descriptor: { ...descriptor, fields }, lockedKeys, errors };
}
