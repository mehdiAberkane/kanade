import { NameForm } from "./NameForm";
import { useKeys } from "../lib/useKeys";

interface Props {
  name: string;
  /** The name being changed: the form is in its place. */
  renaming: boolean;
  /** What the form asks. */
  label: string;
  taken: (name: string) => boolean;
  onRename: () => void;
  onRenamed: (name: string) => Promise<void>;
  onCancel: () => void;
}

/** The name of a playlist or of a folder of them, over its page: F2 or a double click changes it (KAN-186). */
export function NamedHeading(props: Props) {
  const { name } = props;
  const keys = useKeys();
  return props.renaming ? (
    <NameForm
      label={props.label}
      initial={name}
      taken={props.taken}
      onSubmit={props.onRenamed}
      onCancel={props.onCancel}
    />
  ) : (
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- a shortcut for the mouse: F2 and « Renommer… » do it from the keyboard
    <h1 title={keys.hint("Double clic : renommer", "rename")} onDoubleClick={props.onRename}>
      {name}
    </h1>
  );
}
