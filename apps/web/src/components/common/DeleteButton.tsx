import { useState } from "react";
import { Modal } from "./Modal";
import { btnCls } from "./ui";

interface DeleteButtonProps {
  name: string;
  /** What goes with it, as a sentence. */
  loses: string;
  onDelete: () => void;
}

/** Asks once more, because there is no way back. */
export function DeleteButton({ name, loses, onDelete }: DeleteButtonProps) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button onClick={() => setAsking(true)} className={btnCls}>
        Delete
      </button>
      <Modal open={asking} onOpenChange={setAsking} title={`Delete ${name}?`} className="z-[60]">
        <div className="space-y-4 px-5 py-4">
          <p className="text-[13px] text-ink-soft">{loses} This cannot be undone.</p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setAsking(false)} className={btnCls}>
              Keep it
            </button>
            <button
              onClick={() => {
                setAsking(false);
                onDelete();
              }}
              className="rounded-lg bg-bad-bg px-3 py-1.5 text-[12.5px] font-medium text-bad-ink hover:brightness-95"
            >
              Delete for good
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
