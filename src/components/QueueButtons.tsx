import { usePlayback } from "../lib/player";

/**
 * « Lire ensuite » and « Ajouter à la file d'attente » of an album
 * (KAN-166): with another player than Kanade's, only what it can do.
 */
export function QueueButtons({ ids }: { ids: number[] }) {
  const playback = usePlayback();
  if (!playback?.enqueue) return null;
  return (
    <>
      {playback.builtin && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            playback.playNext(ids);
          }}
        >
          Lire ensuite
        </button>
      )}
      <button
        type="button"
        className="btn"
        onClick={() => {
          playback.play(ids, true);
        }}
      >
        {playback.builtin ? "Ajouter à la file d'attente" : `Ajouter à la file de ${playback.name}`}
      </button>
    </>
  );
}
