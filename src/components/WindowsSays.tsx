import { windowsCodes } from "../lib/windowsError";

/**
 * What Windows answered, word for word, folded (KAN-190): for who wants to
 * look it up. Nothing when none of the messages comes from Windows.
 */
export function WindowsSays({ messages }: { messages: (string | null | undefined)[] }) {
  const said = [...new Set(messages.filter((m) => m != null && windowsCodes(m).length > 0))];
  if (said.length === 0) return null;
  return (
    <details className="windows-says">
      <summary>Ce que dit Windows</summary>
      {said.map((message) => (
        <p key={message} className="hint">
          {message}
        </p>
      ))}
    </details>
  );
}
