// The médiathèque (KAN-66): under the pages, in the left column, the
// libraries and the playlists, each with its picture, on every page. A
// click opens it; the pills show one kind only; « + » makes a playlist.
import { useMemo, useState } from "react";
import { useNavigation } from "../lib/navigation";
import { createdId, nameTaken, playlistTree } from "../lib/playlists";
import { useLibraries } from "../lib/useLibraries";
import { usePlaylists } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import { NameForm } from "./NameForm";
import { LibraryNav, PlaylistNav } from "./SideLists";

type Shown = "all" | "playlists" | "libraries";

/** Named apart from the pages' buttons, which say the same word. */
const PILLS: { id: Exclude<Shown, "all">; label: string; name: string }[] = [
  { id: "playlists", label: "Listes", name: "Seulement les listes" },
  { id: "libraries", label: "Bibliothèques", name: "Seulement les bibliothèques" },
];

export function Mediatheque() {
  const { place, go } = useNavigation();
  const { libraries } = useLibraries();
  const api = usePlaylists();
  const [shown, setShown] = useState<Shown>("all");
  const [naming, setNaming] = useState(false);
  const all = api?.playlists ?? null;
  const tree = useMemo(() => (all ? playlistTree(all) : null), [all]);
  const total = (libraries ?? []).reduce((n, l) => n + l.tracks, 0);

  // What the page shows is marked: on the Listes page with none chosen,
  // its first playlist.
  const first = tree ? (tree.folders.flatMap((f) => f.playlists)[0] ?? tree.loose[0]) : undefined;
  const list =
    place.page !== "playlists"
      ? null
      : (place.list ?? (first ? { kind: "playlist" as const, id: first.id } : null));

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
              }}
              rich
            />
          </nav>
        )}
      </div>
    </section>
  );
}
