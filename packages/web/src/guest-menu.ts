export function mountGuestMenuEscape(target: Window, menu: HTMLDetailsElement) {
  const summary = menu.querySelector<HTMLElement>("summary")!;
  let dismissing = false;
  const consume = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const down = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (dismissing) { consume(event); return; }
    if (!menu.open || event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey
      || menu.ownerDocument.querySelector("dialog[open]")) return;
    dismissing = true;
    consume(event);
    menu.open = false;
    summary.focus({ preventScroll: true });
  };
  const up = (event: KeyboardEvent) => {
    if (event.key === "Escape" && dismissing) { dismissing = false; consume(event); }
  };
  const reset = () => { dismissing = false; };
  target.addEventListener("keydown", down, true);
  target.addEventListener("keyup", up, true);
  target.addEventListener("blur", reset);
  return () => {
    target.removeEventListener("keydown", down, true);
    target.removeEventListener("keyup", up, true);
    target.removeEventListener("blur", reset);
  };
}
