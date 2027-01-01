import { Fragment, useEffect, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { albumLine, coverOf, missingTracks, VARIOUS_ARTISTS, type Album } from "../lib/albums";
import { goToRow, useFollows } from "../lib/follow";
import { useOpenedPage } from "../lib/keptScroll";
import { albumGroup } from "../lib/groups";
import { formatNumber } from "../lib/libraries";
import { namesOf, tidyNames } from "../lib/names";
import { useKeptState, useNavigation, type Step } from "../lib/navigation";
import { OriginContext } from "../lib/player";
import { usePlaying } from "../lib/playing";
import { useGoTo } from "../lib/reveal";
import { formatSize, formatTotalDuration, type Context } from "../lib/tracks";
import { useAction } from "../lib/useAction";
import { Cover } from "./AlbumGrid";
import { AlbumTracks } from "./AlbumTracks";
import { useGroupEntries } from "./groupEntries";
import { GroupActions, GroupHeader } from "./GroupHeader";
import { Trail } from "./Trail";

/**
 * Tracks drawn at first, then as many more on demand (KAN-86): « Sans
 * album » of an unknown artist may hold tens of thousands of them.
 */
const PAGE = 500;

/** Folders named under the album, and in what the mouse shows of them. */
const FOLDERS = 3;
const LISTED = 20;

/** Tracks drawn at most to go to the one playing (KAN-163): beyond, it stays undrawn. */
const FOLLOWED = 5_000;

interface Props {
  album: Album;
  /** Libraries offline: their tracks are greyed. */
  offline: Set<number>;
  context: Context;
  /** Over it: the albums, or the artist it was opened from, the last one, that Escape goes back to. */
  trail: Step[];
}

/**
 * One album: its cover, what it is made of, its tracks disc by disc, and
 * the numbers missing among them.
 */
export function AlbumPage({ album, offline, context, trail }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { run } = useAction();
  const goTo = useGoTo();
  const missing = useMemo(() => missingTracks(album), [album]);
  const discs = useMemo(() => new Set(album.tracks.map((t) => t.disc)).size, [album]);
  const [drawn, setDrawn] = useKeptState("tracks", PAGE);
  const playing = usePlaying();
  const follows = useFollows();
  const at = follows ? album.tracks.findIndex((t) => t.track.id === playing.id) : -1;
  // As far as the track playing, when the page goes to it (KAN-163).
  const reached = at < FOLLOWED ? Math.ceil((at + 1) / PAGE) * PAGE : 0;
  const limit = Math.max(reached, drawn);
  const more = Math.min(PAGE, album.tracks.length - limit);
  // What is played from here comes from the album (KAN-96).
  const { name: title, origin } = useMemo(() => albumGroup(album), [album]);
  // In the album's order: the tags' tools number them so (KAN-53).
  const tracks = useMemo(() => album.tracks.map((t) => t.track), [album]);
  const entries = useGroupEntries(tracks, title);
  // Each track's artist, unless the album's says it all.
  const showArtists =
    album.artist === VARIOUS_ARTISTS ||
    album.tracks.some((t) => tidyNames(t.track.artist ?? album.artist) !== album.artist);

  const page = useRef<HTMLElement>(null);
  useOpenedPage(page, heading, trail);

  // The page goes to each new track of the album, as the lists do (KAN-163);
  // not back to one it already went to, when it is gone back to.
  const { kept, keep } = useNavigation();
  useEffect(() => {
    const row = follows ? page.current?.querySelector<HTMLElement>(".current-track") : null;
    if (!row || kept("followed", true) === playing.id) return;
    keep("followed", playing.id);
    goToRow(row);
  }, [follows, playing.id, album.key, kept, keep]);

  const reveal = async () => {
    await invoke("track_reveal", { id: album.tracks[0].track.id });
    return null;
  };

  const facts = [
    formatTotalDuration(album.durationMs),
    formatSize(album.size),
    [album.format, album.bitrateKbps === null ? null : `${album.bitrateKbps} kb/s`]
      .filter(Boolean)
      .join(" · "),
  ].filter(Boolean);
  // « Sans album » may come from hundreds of them: some, then how many more.
  const others = album.folders.length - FOLDERS;
  const folders =
    others > 1
      ? [...album.folders.slice(0, FOLDERS), `et ${formatNumber(others)} autres`]
      : album.folders;

  return (
    <OriginContext.Provider value={origin}>
      <Trail steps={trail} name={title} />
      <article ref={page} className="album-page" aria-labelledby="album-heading">
        <GroupHeader
          picture={<Cover album={album} size="var(--picture)" large />}
          tint={coverOf(album)}
          heading={
            <h1 id="album-heading" ref={heading} tabIndex={-1}>
              {title}
            </h1>
          }
          actions={
            <GroupActions
              tracks={tracks}
              name={title}
              more={[
                entries.queue,
                [entries.editTags, entries.lookupTags, entries.writeRatings],
                [entries.changeCover, entries.lightenCovers],
                entries.send,
                [
                  entries.analyse,
                  {
                    label: "Afficher dans l'Explorateur",
                    icon: "folder",
                    run: () => void run(reveal),
                  },
                ],
              ]}
            />
          }
        >
          {/* Each of its artists opens their page. */}
          <p className="album-page-artist">
            {namesOf(album.artist).map((name, i) => (
              <Fragment key={name}>
                {i > 0 && "; "}
                <button
                  type="button"
                  className="link-btn link-quiet"
                  title="Aller à l'artiste"
                  onClick={() => {
                    goTo.open("artist", album.tracks[0].track.id, name);
                  }}
                >
                  {name}
                </button>
              </Fragment>
            ))}
          </p>
          <p className="hint">{[albumLine(album), ...facts].join(" · ")}</p>
          {album.yearsVary && (
            <p className="hint">L'année n'est pas la même sur toutes les pistes.</p>
          )}
          <p className="hint group-path" title={album.folders.slice(0, LISTED).join("\n")}>
            {album.folders.length > 1 ? "Dossiers" : "Dossier"} : {folders.join(" ; ")}
          </p>
        </GroupHeader>
        <AlbumTracks
          label={`Pistes de « ${title} »`}
          tracks={album.tracks}
          limit={limit}
          missing={missing}
          discs={discs > 1}
          artists={showArtists}
          offline={offline}
          context={context}
        />
        {more > 0 && (
          <button
            type="button"
            className="btn album-more"
            onClick={() => {
              setDrawn(limit + PAGE);
            }}
          >
            Afficher {formatNumber(more)} de plus ({formatNumber(album.tracks.length - limit)}{" "}
            restants)
          </button>
        )}
      </article>
    </OriginContext.Provider>
  );
}
