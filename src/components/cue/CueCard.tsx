import { Play } from "lucide-react";
import { useLocation } from "react-router";

import type { CueCard as CueCardData } from "@/api/cue/types";
import { Button } from "@/components/ui/button";
import { useViewTransitionNavigate } from "@/hooks/useViewTransition";
import { useT } from "@/i18n";
import { formatRuntimeMinutes } from "@/lib/mediaFormat";
import { buildMediaPlayHref, isVideoWatchHref } from "@/lib/mediaNavigation";
import { parseWatchHref } from "@/pages/watchRouteHelpers";
import { useWatchPlaybackController } from "@/playback/watchPlaybackContext";

type PlayableType = Parameters<typeof buildMediaPlayHref>[0]["type"];

interface CueCardProps {
  card: CueCardData;
  /** Called when Play is pressed, before playback starts or the page changes. */
  onPlay: () => void;
}

/**
 * One title in Cue's answer: poster, title, year, runtime, age rating and
 * Cue's reason. A library title (kind `play`) has a Play button that works
 * like the Play overlay on other web cards: a movie or episode starts in the
 * player, and a series or season opens its page. A title outside the library
 * (kind `request`) has no button yet.
 */
export default function CueCard({ card, onPlay }: CueCardProps) {
  const t = useT();
  const location = useLocation();
  const navigate = useViewTransitionNavigate();
  const playback = useWatchPlaybackController();
  const runtime = card.runtime_minutes ? formatRuntimeMinutes(card.runtime_minutes) : "";
  const facts = [card.year ? String(card.year) : "", runtime, card.rating ?? ""].filter(Boolean);
  const itemId = card.kind === "play" ? card.item_id : undefined;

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
      </div>
    </article>
  );
}
