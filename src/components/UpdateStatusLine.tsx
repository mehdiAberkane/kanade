import type { statusLine } from "../lib/updater";
import { Icon } from "./Icon";

/** How the search or the installation of an update went (KAN-206). */
export function UpdateStatusLine({ line }: { line: NonNullable<ReturnType<typeof statusLine>> }) {
  return (
    <span className={`status status-${line.tone}`} title={line.detail} role="status">
      {line.tone !== "info" && <Icon name={line.tone === "ok" ? "check" : "warning"} size={16} />}{" "}
      {line.text}
    </span>
  );
}
