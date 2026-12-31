// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Confirm, Dialog, DialogActions } from "./Dialog";

afterEach(cleanup);

/** What has the focus: its text, or its label. */
const focused = () => {
  const at = document.activeElement as HTMLElement;
  return at.getAttribute("aria-label") ?? at.textContent;
};
const backdrop = () => document.querySelector(".dialog-backdrop") as HTMLElement;
const buttons = () => screen.getAllByRole("button").map((b) => b.textContent);

/** A page with the button that opens the window, as it has the focus. */
function onPage(window: React.ReactNode) {
  return (
    <main>
      <button type="button">Ouvrir</button>
      {window}
    </main>
  );
}

function openFrom(window: React.ReactNode) {
  const view = render(onPage(null));
  screen.getByRole("button", { name: "Ouvrir" }).focus();
  view.rerender(onPage(window));
  return {
    user: userEvent.setup(),
    show: (next: React.ReactNode) => {
      view.rerender(onPage(next));
    },
  };
}

const plain = (onClose = vi.fn()) => (
  <Dialog title="Envoyer" onClose={onClose}>
    <label>
      <input type="checkbox" aria-label="Tout" /> Tout
    </label>
    <DialogActions
      cancel={{ text: "Annuler", onClick: onClose }}
      action={{ text: "Envoyer", onClick: vi.fn() }}
    >
      <button type="button">Changer</button>
    </DialogActions>
  </Dialog>
);

describe("a window (KAN-177)", () => {
  it("is drawn on the page itself, named by its title, « Annuler » before the action", () => {
    openFrom(plain());
    const window = screen.getByRole("dialog", { name: "Envoyer" });
    expect(window.getAttribute("aria-modal")).toBe("true");
    expect(backdrop().parentElement).toBe(document.body);
    expect(buttons()).toEqual(["Ouvrir", "Changer", "Annuler", "Envoyer"]);
    expect(focused()).toBe("Envoyer");
  });

  it("gives the focus to what is asked first, then keeps Tab inside, and gives it back", async () => {
    const { user, show } = openFrom(plain());
    await user.tab();
    expect(focused()).toBe("Tout");
    await user.tab({ shift: true });
    expect(focused()).toBe("Envoyer");
    await user.tab({ shift: true });
    expect(focused()).toBe("Annuler");
    // Gone from the window: brought back, at the end it goes to.
    screen.getByRole("button", { name: "Ouvrir" }).focus();
    await user.tab({ shift: true });
    expect(focused()).toBe("Envoyer");
    show(null);
    expect(focused()).toBe("Ouvrir");
  });

  it("counts a group of choices as one, on the one made", async () => {
    const { user } = openFrom(
      <Dialog title="Taille" onClose={vi.fn()}>
        <input type="radio" name="size" aria-label="Petite" />
        <input type="radio" name="size" aria-label="Grande" defaultChecked data-first />
        <DialogActions action={{ text: "Fermer", onClick: vi.fn() }} />
      </Dialog>,
    );
    expect(focused()).toBe("Grande");
    await user.tab({ shift: true });
    expect(focused()).toBe("Fermer");
    await user.tab();
    expect(focused()).toBe("Grande");
  });

  it("gives the focus again at each step, to itself when there is nothing to answer", async () => {
    const step = (name: string, inside: React.ReactNode) => (
      <Dialog title="Écriture" step={name} busy={inside === null} onClose={vi.fn()}>
        {inside}
      </Dialog>
    );
    const { user, show } = openFrom(step("form", <button type="button">Écrire</button>));
    expect(focused()).toBe("Écrire");
    show(step("running", null));
    const window = screen.getByRole("dialog");
    expect(document.activeElement).toBe(window);
    // Nowhere to go: the page behind is not reached.
    await user.tab();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(window);
    show(step("report", <button type="button">Fermer</button>));
    expect(focused()).toBe("Fermer");
  });

  it("closes on Escape, before the page behind hears it", async () => {
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    const onClose = vi.fn();
    const { user } = openFrom(plain(onClose));
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(heard).not.toHaveBeenCalled();
    await user.keyboard("a");
    expect(heard).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    document.removeEventListener("keydown", heard);
  });

  it("closes on a click beside it, pressed and let go there", () => {
    const onClose = vi.fn();
    openFrom(plain(onClose));
    const window = screen.getByRole("dialog");
    fireEvent.click(window);
    // A text selected from inside, let go outside; then the other way round.
    fireEvent.mouseDown(window);
    fireEvent.click(backdrop());
    fireEvent.mouseDown(backdrop());
    fireEvent.click(window);
    expect(onClose).not.toHaveBeenCalled();
    // The press takes the focus from nothing.
    expect(fireEvent.mouseDown(backdrop())).toBe(false);
    fireEvent.click(backdrop());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("cannot be closed while files are written", async () => {
    const onClose = vi.fn();
    const { user } = openFrom(
      <Dialog title="Écriture" busy onClose={onClose}>
        <DialogActions cancel={{ text: "Arrêter", onClick: vi.fn() }} />
      </Dialog>,
    );
    expect(focused()).toBe("Arrêter");
    await user.keyboard("{Escape}");
    await user.click(backdrop());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps what was typed from a click beside it, not from Escape", async () => {
    const onClose = vi.fn();
    const { user } = openFrom(
      <Dialog title="Tags" onClose={onClose}>
        <form data-unsaved>
          <input aria-label="Titre" />
        </form>
      </Dialog>,
    );
    expect(focused()).toBe("Titre");
    await user.click(backdrop());
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("leaves Escape to a panel open inside", async () => {
    const onClose = vi.fn();
    const { user } = openFrom(
      <Dialog title="Tags" onClose={onClose}>
        <fieldset data-escape>
          <button type="button">Appliquer</button>
        </fieldset>
        <button type="button">Fermer</button>
      </Dialog>,
    );
    expect(focused()).toBe("Appliquer");
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await user.tab();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("answers alone when it is over another, which gets the focus back", async () => {
    const under = vi.fn();
    const over = vi.fn();
    const first = plain(under);
    const { user, show } = openFrom(first);
    show([
      <div key="first">{first}</div>,
      <div key="second">
        <Confirm title="Sûr ?" action="Oui" onConfirm={vi.fn()} onCancel={over}>
          Rien ne revient.
        </Confirm>
      </div>,
    ]);
    expect(focused()).toBe("Oui");
    await user.keyboard("{Escape}");
    expect([over.mock.calls.length, under.mock.calls.length]).toEqual([1, 0]);
  });

  it("gives the focus back to what opened the window it replaces", () => {
    const { show } = openFrom(
      <Confirm key="ask" title="Sûr ?" action="Oui" onConfirm={vi.fn()} onCancel={vi.fn()}>
        Rien ne revient.
      </Confirm>,
    );
    expect(focused()).toBe("Oui");
    show(<div key="done">{plain()}</div>);
    expect(focused()).toBe("Envoyer");
    show(null);
    expect(focused()).toBe("Ouvrir");
  });

  it("gives the focus to nothing when what opened it is gone", () => {
    const view = render(onPage(plain()));
    expect(focused()).toBe("Envoyer");
    view.rerender(<p>Une autre page</p>);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("a question (KAN-177)", () => {
  const ask = (destroys: boolean) => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const opened = openFrom(
      <Confirm
        title="Supprimer la liste « Soir » ?"
        action="Supprimer"
        destroys={destroys}
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        <p>Ses morceaux restent.</p>
      </Confirm>,
    );
    return { ...opened, onConfirm, onCancel };
  };

  it("has the safe answer under the keyboard when it takes something away", async () => {
    const { user, onConfirm, onCancel } = ask(true);
    const question = screen.getByRole("alertdialog", {
      name: "Supprimer la liste « Soir » ?",
      description: "Ses morceaux restent.",
    });
    expect(buttons()).toEqual(["Ouvrir", "Annuler", "Supprimer"]);
    expect(focused()).toBe("Annuler");
    expect(question.querySelector(".btn-danger")?.textContent).toBe("Supprimer");
    await user.keyboard("{Enter}");
    expect([onCancel.mock.calls.length, onConfirm.mock.calls.length]).toEqual([1, 0]);
    await user.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("has its action under the keyboard when nothing is lost", async () => {
    const { user, onConfirm } = ask(false);
    expect(focused()).toBe("Supprimer");
    expect(document.querySelector(".btn-danger")).toBeNull();
    await user.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe("every window of Kanade", () => {
  const sources = import.meta.glob<string>("./*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  });

  // Its own backdrop, focus or keys: one that closes another way (KAN-177).
  it("is made by Dialog.tsx", () => {
    const own = Object.entries(sources).filter(
      ([file, source]) =>
        !/(?:\.test|\/Dialog)\.tsx$/.test(file) &&
        /aria-modal|dialog-backdrop|dialog-actions|role="alertdialog"/.test(source),
    );
    expect(own.map(([file]) => file)).toEqual([]);
  });

  it("has « Annuler » before its action, forms of a page too", () => {
    const after = Object.entries(sources).filter(
      ([file, source]) =>
        !file.includes(".test.") &&
        /type="submit"(?:(?!<\/form>)[^])*>\s*(?:Annuler|Fermer)\s*<\/button>/.test(source),
    );
    expect(after.map(([file]) => file)).toEqual([]);
  });
});
