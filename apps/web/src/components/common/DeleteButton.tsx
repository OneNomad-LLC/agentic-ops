import { useUi } from "../../state/ui";
import { btnCls } from "./ui";

interface DeleteButtonProps {
  name: string;
  /** What goes with it, as a sentence. */
  loses: string;
  onDelete: () => void;
}

/** Asks once more, because there is no way back. */
export function DeleteButton({ name, loses, onDelete }: DeleteButtonProps) {
  const ask = useUi((s) => s.ask);
  return (
    <button onClick={() => ask({ kind: "delete", name, loses, run: onDelete })} className={btnCls}>
      Delete
    </button>
  );
}
