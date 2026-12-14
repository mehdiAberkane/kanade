// What a page of tracks offers on them, the same on « Musique » and on
// « Listes » (KAN-31): play them, mark them, edit their tags, convert their
// lyrics, tidy their files, send them to the bin. The lists and their menus reach these through the contexts.
import { useCallback, type ReactNode } from "react";
import { BinningContext, useBin } from "../lib/useBinning";
import { CoverEditingContext, useCoverEditor } from "../lib/useCoverEditor";
import { SendingContext, useSender } from "../lib/useSend";
import type { PlayOrigin } from "../lib/audio";
import { MarksContext, type Marker } from "../lib/marks";
import { onlineQuestion, OriginContext, PlayerContext } from "../lib/player";
import { usePlayer } from "../lib/usePlayer";
import { LyricsConvertingContext, useLyricsConverter } from "../lib/useLyricsConvert";
import { TagEditingContext, useTagEditor } from "../lib/useTagEditor";
import { TidyingContext, useTidy } from "../lib/useTidy";
import { BinDialog } from "./BinDialog";
import { CoverWindow } from "./CoverWindow";
import { LyricsConvertDialog } from "./LyricsConvertDialog";
import { PlayElsewhere } from "./PlayElsewhere";
import { SendDialog } from "./SendDialog";
import { TagEditor } from "./TagEditor";
import { TagHistory } from "./TagHistory";
import { TidyDialog } from "./TidyDialog";

export type TrackActions = ReturnType<typeof useTrackActions>;

/** The player, the tag editor and the tidying; `refresh` reads the list again after them. */
export function useTrackActions(refresh: () => Promise<void>) {
  const reread = useCallback(() => void refresh(), [refresh]);
  return {
    player: usePlayer(),
    tagEditor: useTagEditor(reread),
    tidy: useTidy(reread),
    covers: useCoverEditor(),
    send: useSender(),
    lyrics: useLyricsConverter(),
    bin: useBin(),
    reread,
  };
}

/**
 * The contexts the lists and their menus reach; `origin`, the list the page
 * shows, said with what is played from it (KAN-96).
 */
export function TrackContexts({
  actions,
  mark,
  origin,
  children,
}: {
  actions: TrackActions;
  mark: Marker;
  origin: PlayOrigin | null;
  children: ReactNode;
}) {
  return (
    <PlayerContext.Provider value={actions.player.playback}>
      <OriginContext.Provider value={origin}>
        <MarksContext.Provider value={mark}>
          <TagEditingContext.Provider value={actions.tagEditor.editing}>
            <TidyingContext.Provider value={actions.tidy.tidying}>
              <CoverEditingContext.Provider value={actions.covers.editing}>
                <SendingContext.Provider value={actions.send.sending}>
                  <LyricsConvertingContext.Provider value={actions.lyrics.converting}>
                    <BinningContext.Provider value={actions.bin.binning}>
                      {children}
                    </BinningContext.Provider>
                  </LyricsConvertingContext.Provider>
                </SendingContext.Provider>
              </CoverEditingContext.Provider>
            </TidyingContext.Provider>
          </TagEditingContext.Provider>
        </MarksContext.Provider>
      </OriginContext.Provider>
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
          {player.status.leftOut && player.status.leftOut.length > 0 && (
            <PlayElsewhere ids={player.status.leftOut} />
          )}
        </p>
      )}
    </>
  );
}

/** The windows of what is done to the files, when open. */
export function TrackDialogs({ actions }: { actions: TrackActions }) {
  const { tagEditor, tidy, covers, send, lyrics, bin } = actions;
  return (
    <>
      {tagEditor.open && (
        <TagEditor
          tracks={tagEditor.tracks}
          fills={tagEditor.fills}
          ratings={tagEditor.ratings}
          online={tagEditor.online}
          run={tagEditor.run}
          onWrite={tagEditor.write}
          onWriteEach={tagEditor.writeEach}
          onRate={tagEditor.writeRatings}
          onWriteOnline={tagEditor.writeOnline}
          onUndo={tagEditor.undo}
          onCancel={tagEditor.cancel}
          onClose={tagEditor.close}
        />
      )}
      {tagEditor.historyOpen && (
        <TagHistory onUndo={tagEditor.undoChange} onClose={tagEditor.closeHistory} />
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
      {covers.target && (
        <CoverWindow
          tracks={covers.target.tracks}
          title={covers.target.title}
          view={covers.target.view}
          onWritten={actions.reread}
          onClose={covers.close}
        />
      )}
      {send.target && <SendDialog what={send.target} onClose={send.close} />}
      {lyrics.target && (
        <LyricsConvertDialog
          what={lyrics.target}
          onUndo={(change) => {
            lyrics.close();
            tagEditor.undoChange(change);
          }}
          onClose={lyrics.close}
        />
      )}
      {bin.target && <BinDialog bin={bin} tracks={bin.target} />}
    </>
  );
}
