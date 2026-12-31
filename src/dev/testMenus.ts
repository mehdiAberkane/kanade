// For the tests of the components: the sub-menus of a right-click menu
// (KAN-172), opened and chosen from as a user does.
import type { Screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

interface App {
  screen: Screen;
  user: Pick<UserEvent, "click">;
}

/** Opens a sub-menu of the menu shown (« Tags »), and gives it. */
export async function openSubMenu({ screen, user }: App, name: string): Promise<HTMLElement> {
  await user.click(screen.getByRole("menuitem", { name }));
  return screen.getByRole("menu", { name });
}

/** Chooses an entry of a sub-menu of the menu shown. */
export async function chooseIn(app: App, name: string, entry: string | RegExp): Promise<void> {
  await openSubMenu(app, name);
  await app.user.click(app.screen.getByRole("menuitem", { name: entry }));
}

/** What entries say, without the key beside each. */
export const labelsOf = (entries: Element[]) =>
  entries.map((entry) => entry.querySelector(".menu-label")?.textContent);
