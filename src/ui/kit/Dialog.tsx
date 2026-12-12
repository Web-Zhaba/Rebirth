import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { IconButton } from "./Button";
import { L } from "../../i18n";

// Modal dialog on the native <dialog> element: focus trap, Esc and inert background come from the browser.
export function Dialog({ title, onClose, children, class: cls }: { title: string; onClose: () => void; children: ComponentChildren; class?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    if (el && !el.open) el.showModal();
    return () => {
      el?.close();
      if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body) opener.focus();
    };
  }, []);
  return (
    <dialog ref={ref} class={cls ? `dialog ${cls}` : "dialog"} aria-label={title} onCancel={onClose}>
      <div class="dialog-head">
        <h2>{title}</h2>
        <IconButton icon="close" label={L("Закрыть", "Close")} onClick={onClose} />
      </div>
      {children}
    </dialog>
  );
}
