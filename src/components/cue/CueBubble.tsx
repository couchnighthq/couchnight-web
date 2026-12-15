import { useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";

import { useCueInstallation } from "@/hooks/queries/cue";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useT } from "@/i18n";
import { syncCueOwner } from "@/lib/cue/askStore";
import { cn } from "@/lib/utils";
import CuePanel from "./CuePanel";
import { CueRequestOutcomesProvider } from "./CueRequestOutcomes";

interface CueBubbleProps {
  /** True while the background playback bar shows; the bubble sits above it. */
  raised?: boolean;
}

/**
 * The round Cue button in the page corner, and the chat panel it opens.
 * Cue is CouchNight's chat helper; the button shows only when Silo lists
 * Cue and Cue answers its status call (see useCueInstallation).
 */
export default function CueBubble({ raised = false }: CueBubbleProps) {
  const t = useT();
  const userId = useOptionalAuth()?.user?.id ?? null;
  const profileId = useCurrentProfile().profile?.id ?? null;
  const installationId = useCueInstallation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Close and Escape hand the keyboard back to the bubble. Play also closes
  // the panel but leaves focus to the player or the page it opens.
  const closeToBubble = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  // A conversation belongs to one account and profile; drop it on a switch.
  useEffect(() => {
    syncCueOwner();
  }, [userId, profileId]);

  if (installationId === null) return null;

  return (
    <div
      className={cn(
        "fixed end-4 z-40 flex flex-col items-end gap-3 sm:end-6",
        raised ? "bottom-32 sm:bottom-36" : "bottom-4 sm:bottom-6",
      )}
    >
      {/* The outcomes stay here while the panel closes, so reopening it keeps them. */}
      <CueRequestOutcomesProvider>
        {open ? (
          <CuePanel
            installationId={installationId}
            raised={raised}
            onClose={() => setOpen(false)}
            onDismiss={closeToBubble}
          />
        ) : null}
      </CueRequestOutcomesProvider>
      <button
        ref={buttonRef}
        type="button"
        aria-label={t("web.cue.bubble.label")}
        title={t("web.cue.bubble.label")}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:ring-ring/60 flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-colors focus-visible:ring-[3px] focus-visible:outline-none active:scale-[0.98]"
      >
        <MessageCircle className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
