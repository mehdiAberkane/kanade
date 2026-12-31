import { useCallback, useState } from "react";
import { messageOf } from "./libraries";
import { say } from "./notices";

/** What a button did takes the place of what the one before did. */
const KEY = "action";

/**
 * A button whose work ends with a word (an export, an import, a try): `run`
 * says what `action` answers, or why it could not, in a notice (KAN-176).
 * Nothing is said for null: a dialog closed.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const text = await action();
      if (text) say({ key: KEY, text });
    } catch (e) {
      say({ key: KEY, text: messageOf(e), error: true });
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, run };
}
