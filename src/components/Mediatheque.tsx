// The médiathèque (KAN-66): under the pages, in the left column, the
// libraries and the playlists, each with its picture, on every page. A
// click opens it; the pills show one kind only; « + » makes a playlist.
// Platine (KAN-156) has no column for it: a button of its top bar, named
// after what the page shows, opens it.
import { useMemo, useState } from "react";
import { ALL_MUSIC } from "../lib/libraries";
import { useNavigation, type ChosenList, type Place } from "../lib/navigation";
import {
  createdId,
  nameTaken,
  playlistTree,
  type Playlists,
  type PlaylistTree,
} from "../lib/playlists";
import { useLibraries } from "../lib/useLibraries";
import { usePlaylists } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import { NameForm } from "./NameForm";
import { PopoverButton } from "./PopoverButton";
import { LibraryNav, PlaylistNav } from "./SideLists";

type Shown = "all" | "playlists" | "libraries";

/** Named apart from the pages' buttons, which say the same word. */
const PILLS: { id: Exclude<Shown, "all">; label: string; name: string }[] = [
  { id: "playlists", label: "Listes", name: "Seulement les listes" },
  { id: "libraries", label: "Bibliothèques", name: "Seulement les bibliothèques" },
];

/**
 * The playlist the page shows: on the Listes page with none chosen, its
 * first one.
 */
function listShown(place: Place, tree: PlaylistTree | null): ChosenList | null {
  if (place.page !== "playlists") return null;
  if (place.list) return place.list;
  const first = tree?.folders.flatMap((f) => f.playlists)[0] ?? tree?.loose[0];
  return first ? { kind: "playlist", id: first.id } : null;
}

function nameOf(list: ChosenList, all: Playlists): string | undefined {
  switch (list.kind) {
    case "playlist":
      return all.playlists.find((p) => p.id === list.id)?.name;
    case "folder":
      return all.folders.find((f) => f.id === list.id)?.name;
    case "auto":
      return all.auto.find((a) => a.kind === list.id)?.name;
  }
}

const CHOOSE = "Bibliothèques et listes";

/** Platine's button that opens the médiathèque under it. */
export function MediathequeButton() {
  const { place } = useNavigation();
  const { libraries } = useLibraries();
  const all = usePlaylists()?.playlists ?? null;
  const list = listShown(place, all && playlistTree(all));
  const library =
    place.library === null ? ALL_MUSIC : libraries?.find((l) => l.id === place.library)?.name;
  const shown = place.page === "tracks" ? library : list && all ? nameOf(list, all) : undefined;
  return (
    <PopoverButton
      className="mediatheque-btn"
      content={
        <>
          <Icon name={list ? "playlists" : "libraries"} />
          <span className="mediatheque-btn-text">{shown ?? CHOOSE}</span>
          <Icon name="down" size={16} />
        </>
      }
      name={shown === undefined ? CHOOSE : `${shown} : choisir une bibliothèque ou une liste`}
      label={CHOOSE}
    >
      {(close) => <Mediatheque onChosen={close} />}
    </PopoverButton>
  );
}

/** `onChosen`: once a library or a playlist is opened, or one made. */
export function Mediatheque({ onChosen }: { onChosen?: () => void }) {
  const { place, go } = useNavigation();
  const { libraries } = useLibraries();
  const api = usePlaylists();
  const [shown, setShown] = useState<Shown>("all");
  const [naming, setNaming] = useState(false);
  const all = api?.playlists ?? null;
  const tree = useMemo(() => (all ? playlistTree(all) : null), [all]);
  const total = (libraries ?? []).reduce((n, l) => n + l.tracks, 0);

  // What the page shows is marked.
  const list = listShown(place, tree);

  return (
    <section className="mediatheque" aria-labelledby="mediatheque-title">
      <div className="mediatheque-head">
        <h2 id="mediatheque-title">Médiathèque</h2>
        {api && all && (
          <button
            type="button"
            className="round-btn"
            aria-label="Créer une liste"
            title="Créer une liste"
            aria-expanded={naming}
            onClick={() => {
              setNaming(!naming);
            }}
          >
            <Icon name="plus" />
          </button>
        )}
      </div>
      {naming && api && all && (
        <NameForm
          label="Nom de la nouvelle liste"
          submitLabel="Créer"
          taken={(name) => nameTaken(all.playlists, name)}
          onSubmit={async (name) => {
            const done = await api.edit({ kind: "create", name, folder: null, tracks: [] });
            setNaming(false);
            go({ page: "playlists", list: { kind: "playlist", id: createdId(done) } });
            onChosen?.();
          }}
          onCancel={() => {
            setNaming(false);
          }}
        />
      )}
      <div className="pills" role="group" aria-label="Afficher seulement">
        {PILLS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="pill"
            aria-label={p.name}
            aria-pressed={shown === p.id}
            onClick={() => {
              setShown(shown === p.id ? "all" : p.id);
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="mediatheque-lists">
        {shown !== "playlists" && libraries && (
          <nav className="side-list" aria-label="Bibliothèques suivies">
            <LibraryNav
              libraries={libraries}
              total={total}
              countOf={(l) => l.tracks}
              current={place.page === "tracks" ? place.library : undefined}
              onChoose={(id) => {
                go({ page: "tracks", library: id });
                onChosen?.();
              }}
              rich
            />
          </nav>
        )}
        {shown !== "libraries" && all && tree && (
          <nav className="side-list" aria-label="Listes de lecture">
            {tree.folders.length + tree.loose.length === 0 && (
              <p className="hint">Aucune liste pour l'instant : « + » en crée une.</p>
            )}
            <PlaylistNav
              tree={tree}
              auto={all.auto}
              current={list}
              onChoose={(chosen) => {
                go({ page: "playlists", list: chosen });
                onChosen?.();
              }}
              rich
            />
          </nav>
        )}
      </div>
    </section>
  );
}
