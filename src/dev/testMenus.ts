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

/** What the entries of a menu say. */
export const entriesOf = (menu: HTMLElement) =>
  labelsOf([...menu.querySelectorAll("[role^=menuitem]")]);

/** Opens a page's « Plus » (KAN-170), and gives its menu. */
export async function openMore({ screen, user }: App): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name: "Plus" }));
  return screen.getByRole("menu", { name: /^Autres actions sur / });
}

/** Chooses an entry of a page's « Plus ». */
export async function chooseMore(app: App, entry: string | RegExp): Promise<void> {
  await openMore(app);
  await app.user.click(app.screen.getByRole("menuitem", { name: entry }));
}

/** Chooses an entry of « Créer ou importer », « + » of the column (KAN-186). */
export async function createOrImport(app: App, entry: string): Promise<void> {
  // The page with no playlist yet has one too, after it.
  await app.user.click(
    (await app.screen.findAllByRole("button", { name: "Créer ou importer" }))[0],
  );
  await app.user.click(app.screen.getByRole("menuitem", { name: entry }));
}

/** Why an entry that cannot serve now is greyed. */
export const whyOf = (entry: HTMLElement): string | null | undefined =>
  document.getElementById(String(entry.getAttribute("aria-describedby")))?.textContent;
