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

/** The steps over a page opened from the music (KAN-169), itself the last; none without one. */
export const trailOf = ({ screen }: Pick<App, "screen">): string[] =>
  [
    ...(screen
      .queryByRole("navigation", { name: "Fil d'Ariane" })
      ?.querySelectorAll<HTMLElement>("li") ?? []),
  ].map((step) => step.textContent);

/** Goes back to one of these steps. */
export async function backTo({ screen, user }: App, name: string): Promise<void> {
  const trail = screen.getByRole("navigation", { name: "Fil d'Ariane" });
  const steps = [...trail.querySelectorAll("button")];
  await user.click(steps.find((step) => step.textContent === name) as HTMLElement);
}

/** Shows a tab of the music; the page open in the place of the tabs is left first. */
export async function openTab(app: App, name: string): Promise<void> {
  const [music] = trailOf(app);
  if (music) await backTo(app, music);
  await app.user.click(app.screen.getByRole("tab", { name }));
}

/** The player, once it has a track: it is there before (KAN-183). */
export async function playerLoaded({ screen }: Pick<App, "screen">): Promise<HTMLElement> {
  await screen.findAllByRole("button", { name: "Ouvrir la Scène" });
  return screen.getByRole("region", { name: "Lecteur" });
}
