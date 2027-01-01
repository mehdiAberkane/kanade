// The médiathèque (KAN-66): in the left column, the libraries and the
// playlists, each with its picture, on every page. A click opens it; over
// each kind, its name opens the page where they are managed (KAN-171), « + »
// makes playlists and folders (KAN-186), and it can be folded.
// Platine (KAN-156) has no column for it: a button of its top bar, named
// after what the page shows, opens it.
import { useMemo, type ReactNode } from "react";
import { ALL_MUSIC } from "../lib/libraries";
import { useNavigation, type ChosenList, type Page } from "../lib/navigation";
import { listShown, playlistTree, type Playlists } from "../lib/playlists";
import { useFold } from "../lib/useFold";
import { useLibraries } from "../lib/useLibraries";
import { usePlaylists } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import { MAKE_LISTS, useMakeLists } from "./MakeLists";
import { MenuButton } from "./MenuButton";
import { PopoverButton } from "./PopoverButton";
import { LibraryNav, PlaylistNav } from "./SideLists";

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

/**
 * Platine's button that opens the médiathèque under it; its picture alone in
 * the rail of a narrow window (KAN-192), where it opens beside it.
 */
export function MediathequeButton({ bare }: { bare?: boolean }) {
  const { place } = useNavigation();
  const { libraries } = useLibraries();
  const all = usePlaylists()?.playlists ?? null;
  const list = listShown(place, all && playlistTree(all));
  const library =
    place.library === null ? ALL_MUSIC : libraries?.find((l) => l.id === place.library)?.name;
  const shown = place.page === "tracks" ? library : list && all ? nameOf(list, all) : undefined;
  return (
    <PopoverButton
      className={bare ? "nav-btn nav-bare" : "mediatheque-btn"}
      content={
        <>
          <Icon name={list ? "playlists" : "libraries"} />
          {!bare && (
            <>
              <span className="mediatheque-btn-text">{shown ?? CHOOSE}</span>
              <Icon name="down" size={16} />
            </>
          )}
        </>
      }
      name={shown === undefined ? CHOOSE : `${shown} : choisir une bibliothèque ou une liste`}
      label={CHOOSE}
    >
      {(close) => <Mediatheque onChosen={close} />}
    </PopoverButton>
  );
}

/** Over the libraries or the playlists: their page, what is done from here, the fold. */
function Head(props: {
  title: string;
  page: Page;
  /** What their page is for. */
  hint: string;
  /** What is folded, after « Replier ». */
  the: string;
  folded: boolean;
  onFold: () => void;
  onChosen?: () => void;
  children?: ReactNode;
}) {
  const { place, open } = useNavigation();
  const { page, folded } = props;
  const turn = folded ? "Déplier" : "Replier";
  return (
    <div className="side-head">
      <h2>
        <button
          type="button"
          className="side-title"
          title={props.hint}
          aria-current={place.page === page ? "page" : undefined}
          onClick={() => {
            // There already, it stays on the playlist shown.
            if (place.page !== page) open(page);
            props.onChosen?.();
          }}
        >
          <span>{props.title}</span>
          <Icon name="forward" size={16} />
        </button>
      </h2>
      {props.children}
      <button
        type="button"
        className="round-btn"
        aria-label={`${turn} ${props.the}`}
        title={turn}
        onClick={props.onFold}
      >
        <Icon name={folded ? "down" : "up"} size={16} />
      </button>
    </div>
  );
}

/** `onChosen`: once a library, a playlist or their page is opened, or one made. */
export function Mediatheque({ onChosen }: { onChosen?: () => void }) {
  const { place, go } = useNavigation();
  const { libraries } = useLibraries();
  const all = usePlaylists()?.playlists ?? null;
  const [librariesFolded, foldLibraries] = useFold("libraries", false);
  const [playlistsFolded, foldPlaylists] = useFold("playlists", false);
  const making = useMakeLists(onChosen);
  const tree = useMemo(() => (all ? playlistTree(all) : null), [all]);
  const total = (libraries ?? []).reduce((n, l) => n + l.tracks, 0);

  // What the page shows is marked.
  const list = listShown(place, tree);

  return (
    <section className="mediatheque" aria-label="Médiathèque" data-takes-within="">
      {/* The names are there before what is under them, and without it: their
          pages say what went wrong. */}
      <nav className="side-list" aria-label="Bibliothèques suivies">
        <Head
          title="Bibliothèques"
          page="libraries"
          hint="Ajouter un dossier de musique, le scanner, le retirer"
          the="les bibliothèques"
          folded={librariesFolded}
          onFold={foldLibraries}
          onChosen={onChosen}
        />
        {libraries?.length === 0 && !librariesFolded && (
          <p className="hint">Ton premier dossier de musique s'affichera ici.</p>
        )}
        {libraries && libraries.length > 0 && !librariesFolded && (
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
        )}
      </nav>
      <nav className="side-list" aria-label="Listes de lecture">
        <Head
          title="Listes"
          page="playlists"
          hint="Lire une liste, la renommer, la ranger dans un groupe, l'exporter"
          the="les listes"
          folded={playlistsFolded}
          onFold={foldPlaylists}
          onChosen={onChosen}
        >
          <MenuButton
            className="round-btn"
            name={MAKE_LISTS}
            label={MAKE_LISTS}
            groups={making.groups}
            disabled={!all}
          >
            <Icon name="plus" size={16} />
          </MenuButton>
        </Head>
        {making.form}
        {all && tree && !playlistsFolded && (
          <>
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
          </>
        )}
      </nav>
    </section>
  );
}
