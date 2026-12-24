const NO_PASTE_MS = 80;

/**
 * Lets the owner paste from their own computer into a bot's screen. The viewer takes every key before the browser can
 * make a paste of it, so that key is held back, and passed on once the text is in the bot's clipboard. The browser hands
 * over the text only on that key, so nothing else on the owner's clipboard is ever read.
 */
export function letPaste(frame: HTMLIFrameElement) {
  // The viewer comes from this server, so its window can be reached.
  const view = frame.contentWindow as (Window & typeof globalThis) | null;
  if (!view) return;
  let held: { key: KeyboardEvent; timer: number } | null = null;
  /** The owner last copied on the bot's screen, and that is what they mean to paste. */
  let copiedThere = false;

  function pass(key: KeyboardEvent) {
    const { code, ctrlKey, metaKey, shiftKey, keyCode } = key;
    for (const type of ["keydown", "keyup"]) key.target?.dispatchEvent(new view!.KeyboardEvent(type, { key: key.key, code, ctrlKey, metaKey, shiftKey, keyCode, bubbles: true, cancelable: true }));
  }
  function release() {
    if (!held) return;
    clearTimeout(held.timer);
    const { key } = held;
    held = null;
    pass(key);
  }

  view.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      if (["KeyC", "KeyX"].includes(event.code)) copiedThere = true;
      if (event.key.toLowerCase() !== "v" || copiedThere) return;
      event.stopImmediatePropagation();
      release();
      // With nothing to paste, some browsers say nothing at all.
      held = { key: event, timer: window.setTimeout(release, NO_PASTE_MS) };
    },
    true,
  );
  view.addEventListener(
    "paste",
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const text = event.clipboardData?.getData("text/plain");
      // Handed over at once, so it is sent before the key is.
      if (text) view.dispatchEvent(new view.MessageEvent("message", { data: { action: "clipboardsnd", value: text } }));
      release();
    },
    true,
  );
  view.addEventListener("blur", () => (copiedThere = false));
}
