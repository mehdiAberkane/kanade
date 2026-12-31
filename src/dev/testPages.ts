// For the tests of the components: a page opened by its button, as a user
// does. In the médiathèque, some are under « Entretien » (KAN-171).
import type { Screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

interface App {
  screen: Screen;
  user: Pick<UserEvent, "click">;
}

const UPKEEP = ["Santé", "Doublons", "Statistiques"];

/** Opens the page of this name, « Entretien » unfolded first for those under it. */
export async function openPage({ screen, user }: App, name: string): Promise<void> {
  const folded = screen.queryByRole("button", { name: "Entretien", expanded: false });
  if (folded && UPKEEP.includes(name)) await user.click(folded);
  // « Favoris » says how many there are; a library may be called « Musique » too.
  const buttons = screen.getAllByRole("button", { name: new RegExp(`^${name}[\\s\\d]*$`) });
  await user.click(buttons.find((b) => b.closest("nav, .topbar")) ?? buttons[0]);
}
