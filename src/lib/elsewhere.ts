// « Lire avec le lecteur de Windows » (KAN-101), on the notice that says the
// built-in player passed tracks whose format it does not read. It names the
// program they go to: the one Windows opens them with, or the player chosen
// in Réglages › Lecture.
import { invoke } from "@tauri-apps/api/core";
import { say } from "./notices";
import { onlineQuestion, outcomeText, playerInUse, type Outcome, type Players } from "./player";

/** Says `text` under `key`, and offers to play `ids` with that program. */
export async function sayPassed(key: string, text: string, ids: number[]): Promise<void> {
  // Not read: Windows' own player.
  const players = await invoke<Players>("players_list").catch(() => null);
  const { name, other } = playerInUse(players);
  const program = other ?? name;

  /** Files only on OneDrive are asked about before they are downloaded. */
  async function play(allowOnline: boolean) {
    const outcome = await invoke<Outcome>("tracks_play", { ids, enqueue: false, allowOnline });
    if (!outcome.launched && outcome.online > 0) {
      say({
        key,
        text: onlineQuestion(outcome.online),
        action: { label: "Les lire", run: () => play(true) },
      });
    } else {
      say({ key, text: outcomeText(outcome) ?? `C'est parti avec ${program}.` });
    }
  }

  say({ key, text, action: { label: `Lire avec ${program}`, run: () => play(false) } });
}
