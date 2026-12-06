import { useEffect, useId } from "react";

import { StaleApiRequestContextError } from "@/api/client";
import { CUE_CHATTINESS, type CueChattiness } from "@/api/cue/types";
import { Button } from "@/components/ui/button";
import { RadioCardItem, RadioGroup } from "@/components/ui/radio-group";
import { useCueSettings, useSaveCueSettings } from "@/hooks/queries/cue";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useT, type MessageKey } from "@/i18n";

// The option and hint keys for each chattiness value this web knows. Keys are
// built only from this list, never from a value Cue sends.
const OPTION_KEYS: Record<CueChattiness, MessageKey> = {
  brief: "web.cue.settings.chattiness.option.brief",
  normal: "web.cue.settings.chattiness.option.normal",
  chatty: "web.cue.settings.chattiness.option.chatty",
};
const HINT_KEYS: Record<CueChattiness, MessageKey> = {
  brief: "web.cue.settings.chattiness.hint.brief",
  normal: "web.cue.settings.chattiness.hint.normal",
  chatty: "web.cue.settings.chattiness.hint.chatty",
};

function isKnownChattiness(value: string): value is CueChattiness {
  return (CUE_CHATTINESS as readonly string[]).includes(value);
}

interface CueSettingsProps {
  installationId: number;
}

/**
 * Cue's settings for the signed-in profile, shown inside the Cue panel in
 * place of the chat. Cue is CouchNight's chat helper; each profile keeps its
 * own settings in Cue.
 *
 * The view is a vertical list of sections. Today it has one, Chattiness
 * (how much Cue says per answer); later settings such as Cue's personality
 * and look add their own sections below it.
 *
 * Picking a choice saves it at once. The choices are locked while the save
 * runs. A failed save puts the selection back on the saved choice and offers
 * Try again, which sends the picked choice again.
 */
export default function CueSettings({ installationId }: CueSettingsProps) {
  const t = useT();
  const chattinessLabelId = useId();
  const profileId = useCurrentProfile().profile?.id ?? null;
  const settings = useCueSettings(installationId);
  const save = useSaveCueSettings(installationId);
  const { reset } = save;

  // A save belongs to the profile that started it. After a switch to
  // another profile, its "Saved" or failure line must not show here.
  useEffect(() => {
    reset();
  }, [profileId, reset]);

  const saved = settings.data?.chattiness;
  // While a save runs the picked choice shows selected; otherwise the saved
  // one does. An unknown value from a newer Cue selects nothing.
  const shown = save.isPending ? save.variables?.chattiness : saved;
  const selected = shown !== undefined && isKnownChattiness(shown) ? shown : "";
  const locked = !settings.isSuccess || save.isPending;
  // A save that ended because the account or server changed underneath it
  // ends quietly.
  const saveFailed = save.isError && !(save.error instanceof StaleApiRequestContextError);

  const pick = (value: string) => {
    if (!isKnownChattiness(value) || locked) return;
    save.mutate({ chattiness: value });
  };

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
      <p className="text-muted-foreground text-sm">{t("web.cue.settings.subtitle")}</p>

      {settings.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm break-words">{t("web.cue.settings.loadFailed")}</p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void settings.refetch()}
          >
            {t("web.cue.settings.retry")}
          </Button>
        </div>
      ) : null}

      <section aria-labelledby={chattinessLabelId} className="flex flex-col gap-2">
        <h3 id={chattinessLabelId} className="text-sm font-semibold">
          {t("web.cue.settings.chattiness.label")}
        </h3>
        <RadioGroup
          aria-labelledby={chattinessLabelId}
          value={selected}
          onValueChange={pick}
          disabled={locked}
          className="gap-2"
        >
          {CUE_CHATTINESS.map((value) => (
            <RadioCardItem
              key={value}
              value={value}
              label={t(OPTION_KEYS[value])}
              hint={t(HINT_KEYS[value])}
            />
          ))}
        </RadioGroup>
        {/* The status line stays in the page so screen readers announce its
            text when "Saved" appears in it. */}
        <p role="status" className="text-muted-foreground text-sm empty:hidden">
          {save.isSuccess ? t("web.cue.settings.saved") : null}
        </p>
        {saveFailed ? (
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="text-sm break-words">{t("web.cue.settings.saveFailed")}</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (save.variables) save.mutate(save.variables);
              }}
            >
              {t("web.cue.settings.retry")}
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
