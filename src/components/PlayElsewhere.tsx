import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "../lib/libraries";
import {
  onlineQuestion,
  outcomeText,
  playerInUse,
  type Outcome,
  type Players,
} from "../lib/player";
import { SettingsLinks } from "./SettingsLinks";

/**
 * « Lire avec le lecteur de Windows » (KAN-101), after the line that says
 * the built-in player passed `ids`, whose format it does not read. It names
 * the program they go to: the one Windows opens them with, or the player
 * chosen in Réglages › Lecture.
 */
export function PlayElsewhere({ ids }: { ids: number[] }) {
  const [players, setPlayers] = useState<Players | null>(null);
  /** Files only on OneDrive: asked about before they are downloaded. */
  const [online, setOnline] = useState(0);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    invoke<Players>("players_list").then(setPlayers, () => {
      // Not read: Windows' own player.
    });
  }, []);
  const { name, other } = playerInUse(players);
  const program = other ?? name;

  const play = () => {
    invoke<Outcome>("tracks_play", { ids, enqueue: false, allowOnline: online > 0 }).then(
      (outcome) => {
        if (!outcome.launched && outcome.online > 0) setOnline(outcome.online);
        else setSaid(outcomeText(outcome) ?? `C'est parti avec ${program}.`);
      },
      (e: unknown) => {
        setSaid(errorText(e));
      },
    );
  };

  if (said) {
    return (
      <>
        {" "}
        <SettingsLinks>{said}</SettingsLinks>
      </>
    );
  }
  return (
    <>
      {" "}
      {online > 0 && `${onlineQuestion(online)} `}
      <button type="button" className="link-btn" onClick={play}>
        {online > 0 ? "Les lire" : `Lire avec ${program}`}
      </button>
    </>
  );
}
