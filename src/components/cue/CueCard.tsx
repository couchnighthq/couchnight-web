import { Play, Plus } from "lucide-react";
import { useLocation } from "react-router";

import type { CueCard as CueCardData } from "@/api/cue/types";
import { Button } from "@/components/ui/button";
import { useViewTransitionNavigate } from "@/hooks/useViewTransition";
import { useT, type MessageKey } from "@/i18n";
import { formatRuntimeMinutes } from "@/lib/mediaFormat";
import { buildMediaPlayHref, isVideoWatchHref } from "@/lib/mediaNavigation";
import { parseWatchHref } from "@/pages/watchRouteHelpers";
import { useWatchPlaybackController } from "@/playback/watchPlaybackContext";
import type { RequestCardMedia } from "./cueRequest";
import type { StoredOutcome } from "./CueRequestOutcomes";
import { useCueRequest } from "./useCueRequest";

type PlayableType = Parameters<typeof buildMediaPlayHref>[0]["type"];

interface CueCardProps {
  card: CueCardData;
  /** Cue's installation id in Silo, for reporting a request's outcome to Cue. */
  installationId: number;
  /** The Cue conversation the card belongs to; Cue adds the outcome's reply to it. */
  conversationId: string;
  /** Called when Play is pressed, before playback starts or the page changes. */
  onPlay: () => void;
}

/** The text a stored outcome shows. A `failed` refusal is never stored. */
function outcomeKey({ outcome, reason }: StoredOutcome): MessageKey {
  if (outcome === "requested") return "web.cue.outcome.requested";
  if (outcome === "waiting_for_approval") return "web.cue.outcome.waiting_for_approval";
  if (reason === "already_requested") return "web.cue.refusal.already_requested";
  if (reason === "quota_exceeded") return "web.cue.refusal.quota_exceeded";
  return "web.cue.outcome.not_allowed";
}

/**
 * The text for a card whose title already has an active Silo request. Cue
 * sends `requested` or `waiting_for_approval`; a Silo state such as
 * `pending` is read the same way, so an unexpected value still shows text.
 */
function requestStateKey(state: string): MessageKey {
  return state === "waiting_for_approval" || state === "pending"
    ? "web.cue.outcome.waiting_for_approval"
    : "web.cue.outcome.requested";
}

/** The card's media when Silo can be asked for it: a movie or series with a TMDB id. */
function requestMedia(card: CueCardData): RequestCardMedia | null {
  if (card.tmdb_id === undefined) return null;
  if (card.media_type !== "movie" && card.media_type !== "series") return null;
  return {
    media_type: card.media_type,
    tmdb_id: card.tmdb_id,
    title: card.title,
    ...(card.year ? { year: card.year } : {}),
  };
}

interface CueRequestActionProps {
  media: RequestCardMedia;
  title: string;
  /** The card's `request_state`: the title already has an active Silo request. */
  requestState?: string;
  installationId: number;
  conversationId: string;
}

/**
 * The Request button of a title outside the library, or the outcome once
 * the person pressed it. Silo decides whether the request is allowed and
 * whether it needs approval; Cue words the outcome.
 */
function CueRequestAction({
  media,
  title,
  requestState,
  installationId,
  conversationId,
}: CueRequestActionProps) {
  const t = useT();
  const { outcome, press, pending, failed } = useCueRequest(media, installationId, conversationId);

  // The outcome of a press here or on another card for this title comes
  // first, then the request the title already had when Cue answered.
  const shown = outcome ? outcomeKey(outcome) : requestState ? requestStateKey(requestState) : null;
  if (shown) {
    return (
      <p role="status" className="text-muted-foreground mt-auto text-xs font-medium">
        {t(shown)}
      </p>
    );
  }
  return (
    <div className="mt-auto flex flex-col items-start gap-1">
      {failed ? (
        <p role="alert" className="text-destructive text-xs">
          {t("requests.error.create")}
        </p>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={t("web.cue.card.requestTitle", { title })}
        disabled={pending}
        onClick={press}
      >
        <Plus aria-hidden="true" />
        {t("web.cue.card.request")}
      </Button>
    </div>
  );
}

/**
 * One title in Cue's answer: poster, title, year, runtime, age rating and
 * Cue's reason. A library title (kind `play`) has a Play button that works
 * like the Play overlay on other web cards: a movie or episode starts in the
 * player, and a series or season opens its page. A title outside the library
 * (kind `request`) has a Request button in the same place, or the state of
 * its active request when it already has one.
 */
export default function CueCard({ card, installationId, conversationId, onPlay }: CueCardProps) {
  const t = useT();
  const location = useLocation();
  const navigate = useViewTransitionNavigate();
  const playback = useWatchPlaybackController();
  const runtime = card.runtime_minutes ? formatRuntimeMinutes(card.runtime_minutes) : "";
  const facts = [card.year ? String(card.year) : "", runtime, card.rating ?? ""].filter(Boolean);
  const itemId = card.kind === "play" ? card.item_id : undefined;
  const media = card.kind === "request" ? requestMedia(card) : null;

  const play = () => {
    if (!itemId) return;
    const href = buildMediaPlayHref({
      contentId: itemId,
      type: card.media_type as PlayableType,
    });
    onPlay();
    const watch = isVideoWatchHref(href) ? parseWatchHref(href) : null;
    if (watch) {
      playback.startPlayback(
        {
          contentId: watch.contentId,
          fileId: watch.fileId,
          libraryId: watch.libraryId,
          restart: watch.restart,
          returnHref: `${location.pathname}${location.search}`,
        },
        "viewer",
      );
      return;
    }
    navigate(href);
  };

  return (
    <article
      aria-label={card.title}
      className="bg-card text-card-foreground border-border/70 flex gap-3 rounded-xl border p-2"
    >
      {card.poster_url ? (
        <img
          src={card.poster_url}
          alt=""
          loading="lazy"
          className="bg-muted h-24 w-16 flex-none rounded-md object-cover"
        />
      ) : (
        <div aria-hidden="true" className="bg-muted h-24 w-16 flex-none rounded-md" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="truncate text-sm font-semibold">{card.title}</h3>
        {facts.length > 0 && (
          <p className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
            {facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </p>
        )}
        {card.reason ? <p className="text-muted-foreground text-xs">{card.reason}</p> : null}
        {itemId ? (
          <Button
            type="button"
            size="sm"
            className="mt-auto self-start"
            aria-label={t("web.cue.card.playTitle", { title: card.title })}
            onClick={play}
          >
            <Play aria-hidden="true" fill="currentColor" />
            {t("web.cue.card.play")}
          </Button>
        ) : null}
        {media ? (
          <CueRequestAction
            media={media}
            title={card.title}
            requestState={card.request_state}
            installationId={installationId}
            conversationId={conversationId}
          />
        ) : null}
      </div>
    </article>
  );
}
