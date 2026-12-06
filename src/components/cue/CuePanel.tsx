import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, SendHorizontal, Settings, X } from "lucide-react";

import type { CueErrorCode } from "@/api/cue/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT, type MessageKey } from "@/i18n";
import {
  CUE_MAX_ASK_CHARS,
  retryLastAsk,
  sendAsk,
  useCueConversation,
  type CueConversationError,
} from "@/lib/cue/askStore";
import { cn } from "@/lib/utils";
import CueCard from "./CueCard";
import CueSettings from "./CueSettings";

const ERROR_KEYS: Record<CueErrorCode, MessageKey> = {
  no_profile: "web.cue.error.no_profile",
  provider_unavailable: "web.cue.error.provider_unavailable",
  ask_expired: "web.cue.error.ask_expired",
  wrong_round: "web.cue.error.wrong_round",
};

interface CuePanelProps {
  installationId: number;
  /** Closes the panel; Play calls it before playback starts. */
  onClose: () => void;
  /** Closes the panel from its close button or Escape; defaults to onClose. */
  onDismiss?: () => void;
  /**
   * True while the bubble sits raised above the background playback bar.
   * The panel then leaves that much more room below it, so its header and
   * close button stay on screen on a short window.
   */
  raised?: boolean;
}

// Room the panel leaves for the bubble below it and a margin above: the
// bubble's bottom offset (1rem, or 8rem / 9rem raised at sm), its 3rem
// height, the 0.75rem gap, and at least 2rem at the top.
const PANEL_MAX_HEIGHT = "max-h-[min(36rem,calc(100dvh-8rem))]";
const RAISED_PANEL_MAX_HEIGHT =
  "max-h-[min(36rem,calc(100dvh-14rem))] sm:max-h-[min(36rem,calc(100dvh-15rem))]";

/**
 * The Cue chat panel: the conversation, "Thinking…" while an ask runs, an
 * error with Try again, and the input. The conversation itself lives in
 * askStore, so closing the panel keeps it.
 *
 * The gear in the header switches the panel to Cue's settings for the
 * signed-in profile, and Back returns to the chat. Which of the two shows is
 * kept here, so the panel always reopens on the chat.
 */
export default function CuePanel({
  installationId,
  onClose,
  onDismiss = onClose,
  raised = false,
}: CuePanelProps) {
  const t = useT();
  const titleId = useId();
  const conversation = useCueConversation();
  const [text, setText] = useState("");
  const [view, setView] = useState<"chat" | "settings">("chat");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const gearRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const switchedView = useRef(false);
  const { turns, pending, error } = conversation;
  const blank = !text.trim();
  const lastCueTurn = turns.reduce((last, turn, index) => (turn.role === "cue" ? index : last), -1);

  // Opening the panel puts the keyboard in the input.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Keep the newest message in view, also when Back brings the chat back.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns.length, pending, error, view]);

  // Opening the settings puts the keyboard on Back; Back returns it to the
  // gear. The first render leaves it in the input.
  useEffect(() => {
    if (!switchedView.current) return;
    (view === "settings" ? backRef : gearRef).current?.focus();
  }, [view]);

  const showView = (next: "chat" | "settings") => {
    switchedView.current = true;
    setView(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (blank || pending) return;
    sendAsk(installationId, text);
    setText("");
  };

  const errorText = (problem: CueConversationError) =>
    problem.kind === "code"
      ? t(ERROR_KEYS[problem.code])
      : problem.kind === "failed" && problem.reply
        ? problem.reply
        : t("web.cue.errorFallback");

  return (
    <section
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onDismiss();
      }}
      className={cn(
        "bg-popover text-popover-foreground border-border flex w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border shadow-2xl",
        raised ? RAISED_PANEL_MAX_HEIGHT : PANEL_MAX_HEIGHT,
      )}
    >
      <header className="border-border/70 flex items-start justify-between gap-3 border-b px-4 py-3">
        {view === "settings" ? (
          <div className="flex min-w-0 items-center gap-2">
            <Button
              ref={backRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("web.cue.settings.back")}
              title={t("web.cue.settings.back")}
              onClick={() => showView("chat")}
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
            <h2 id={titleId} className="text-base font-semibold">
              {t("web.cue.settings.title")}
            </h2>
          </div>
        ) : (
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold">
              {t("web.cue.panel.title")}
            </h2>
            <p className="text-muted-foreground text-xs">{t("web.cue.panel.subtitle")}</p>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {view === "chat" ? (
            <Button
              ref={gearRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("web.cue.settings.entry.ariaLabel")}
              title={t("web.cue.settings.entry.ariaLabel")}
              onClick={() => showView("settings")}
            >
              <Settings aria-hidden="true" />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("web.cue.panel.close")}
            onClick={onDismiss}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </header>

      {view === "settings" ? (
        <CueSettings installationId={installationId} />
      ) : (
        <>
          <div ref={listRef} className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
            {turns.map((turn, index) =>
              turn.role === "person" ? (
                <p
                  key={index}
                  className="bg-primary text-primary-foreground max-w-[85%] self-end rounded-2xl px-3 py-2 text-sm break-words"
                >
                  {turn.text}
                </p>
              ) : (
                <div key={index} className="flex flex-col gap-2">
                  {turn.reply ? <p className="text-sm break-words">{turn.reply}</p> : null}
                  {turn.cards.map((card, cardIndex) => (
                    <CueCard
                      key={`${card.item_id ?? card.tmdb_id}-${cardIndex}`}
                      card={card}
                      installationId={installationId}
                      conversationId={conversation.conversationId ?? ""}
                      onPlay={onClose}
                    />
                  ))}
                  {index === lastCueTurn && turn.suggestions.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {turn.suggestions.map((suggestion) => (
                        <Button
                          key={suggestion}
                          type="button"
                          variant="outline"
                          size="xs"
                          className="h-auto rounded-full py-1 whitespace-normal"
                          disabled={pending}
                          onClick={() => sendAsk(installationId, suggestion)}
                        >
                          {suggestion}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ),
            )}
            {pending ? (
              <p role="status" className="text-muted-foreground text-sm">
                {t("web.cue.thinking")}
              </p>
            ) : null}
            {error && !pending ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <p className="text-sm break-words">{errorText(error)}</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => retryLastAsk(installationId)}
                >
                  {t("web.cue.retry")}
                </Button>
              </div>
            ) : null}
          </div>

          <form onSubmit={submit} className="border-border/70 flex items-center gap-2 border-t p-3">
            <Input
              ref={inputRef}
              value={text}
              onChange={(event) => setText(event.target.value.slice(0, CUE_MAX_ASK_CHARS))}
              maxLength={CUE_MAX_ASK_CHARS}
              placeholder={t("web.cue.input.placeholder")}
              aria-label={t("web.cue.input.label")}
              autoComplete="off"
            />
            <Button
              type="submit"
              size="icon"
              disabled={blank || pending}
              aria-label={t("web.cue.input.send")}
            >
              <SendHorizontal aria-hidden="true" />
            </Button>
          </form>
        </>
      )}
    </section>
  );
}
