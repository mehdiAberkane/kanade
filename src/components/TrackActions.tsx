// What a page of tracks offers on them, the same on « Musique » and on
// « Listes » (KAN-31): play them, mark them, edit their tags, tidy their
// files. The lists and their menus reach these through the contexts.
import { useCallback, type ReactNode } from "react";
import { MarksContext, type Marker } from "../lib/marks";
import { onlineQuestion, PlayerContext } from "../lib/player";
import { usePlayer } from "../lib/usePlayer";
import { TagEditingContext, useTagEditor } from "../lib/useTagEditor";
import { TidyingContext, useTidy } from "../lib/useTidy";
import { TagEditor } from "./TagEditor";
import { TidyDialog } from "./TidyDialog";

export type TrackActions = ReturnType<typeof useTrackActions>;

/** The player, the tag editor and the tidying; `refresh` reads the list again after them. */
export function useTrackActions(refresh: () => Promise<void>) {
  const reread = useCallback(() => void refresh(), [refresh]);
  return { player: usePlayer(), tagEditor: useTagEditor(reread), tidy: useTidy(reread) };
}

/** The contexts the lists and their menus reach. */
export function TrackContexts({
  actions,
  mark,
  children,
}: {
  actions: TrackActions;
  mark: Marker;
  children: ReactNode;
}) {
  return (
    <PlayerContext.Provider value={actions.player.playback}>
      <MarksContext.Provider value={mark}>
        <TagEditingContext.Provider value={actions.tagEditor.editing}>
          <TidyingContext.Provider value={actions.tidy.tidying}>{children}</TidyingContext.Provider>
        </TagEditingContext.Provider>
      </MarksContext.Provider>
    </PlayerContext.Provider>
  );
}

/** The player's question (files on OneDrive) and what it says. */
export function PlayerNotices({ actions }: { actions: TrackActions }) {
  const { player } = actions;
  return (
    <>
      {player.asking && (
        <div className="notice play-ask" role="alertdialog" aria-label="Fichiers sur OneDrive">
          <span>{onlineQuestion(player.asking.online)}</span>
          <button type="button" className="btn" onClick={player.asking.confirm}>
            Les lire
          </button>
          <button type="button" className="btn" onClick={player.asking.cancel}>
            Annuler
          </button>
        </div>
      )}
      {player.status && (
        <p
          className={`status ${player.status.error ? "status-error" : "status-info"}`}
          role={player.status.error ? "alert" : "status"}
        >
          {player.status.text}
        </p>
      )}
    </>
  );
}

/** The tag editor's and the tidying's windows, when open. */
export function TrackDialogs({ actions }: { actions: TrackActions }) {
  const { tagEditor, tidy } = actions;
  return (
    <>
      {tagEditor.open && (
        <TagEditor
          tracks={tagEditor.tracks}
          run={tagEditor.run}
          onWrite={tagEditor.write}
          onUndo={tagEditor.undo}
          onCancel={tagEditor.cancel}
          onClose={tagEditor.close}
        />
      )}
      {tidy.open && (
        <TidyDialog
          tracks={tidy.tracks}
          run={tidy.run}
          templates={tidy.templates}
          template={tidy.template}
          onApply={tidy.apply}
          onUndo={tidy.undo}
          onCancel={tidy.cancel}
          onClose={tidy.close}
        />
      )}
    </>
  );
}
