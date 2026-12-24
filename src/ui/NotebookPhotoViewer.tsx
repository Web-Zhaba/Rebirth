import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { HeritagePhoto } from "../heritagePhoto";
import { L } from "../i18n";
import { Icon } from "./Icon";
import "./notebookPhotoViewer.css";

function photoTransform(from: DOMRect, to: DOMRect) {
  const x = from.left - to.left + (from.width - to.width) / 2;
  const y = from.top - to.top + (from.height - to.height) / 2;
  const scale = Math.min(from.width / to.width, from.height / to.height);
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function NotebookPhotoViewer({ photo, origin, credit, onClose }: {
  photo: HeritagePhoto;
  origin: HTMLImageElement;
  credit?: ComponentChildren;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  const closing = useRef(false);
  const aspect = (origin.naturalWidth || origin.width || 1) / (origin.naturalHeight || origin.height || 1);
  const closeLabel = L("Закрыть фотографию", "Close photo");

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const enlarged = image.current!;
    const start = origin.getBoundingClientRect();
    modal.showModal();
    const end = enlarged.getBoundingClientRect();
    if (!reducedMotion() && start.width > 0 && end.width > 0) {
      animation.current = enlarged.animate([
        { transform: photoTransform(start, end) },
        { transform: "none" },
      ], { duration: 340, easing: "cubic-bezier(.2,.7,.25,1)" });
    }
    return () => {
      animation.current?.cancel();
      modal.close();
      if (origin.isConnected && origin.closest<HTMLDialogElement>("dialog")?.open) {
        origin.closest("button")?.focus({ preventScroll: true });
      }
    };
  }, [origin]);

  function close() {
    if (closing.current) return;
    closing.current = true;
    const enlarged = image.current!;
    const current = enlarged.getBoundingClientRect();
    animation.current?.cancel();
    const base = enlarged.getBoundingClientRect();
    const end = origin.getBoundingClientRect();
    if (reducedMotion() || !end.width || !base.width) {
      onClose();
      return;
    }
    dialog.current!.dataset.closing = "true";
    animation.current = enlarged.animate([
      { transform: photoTransform(current, base) },
      { transform: photoTransform(end, base) },
    ], { duration: 240, easing: "cubic-bezier(.55,0,.8,.35)", fill: "forwards" });
    animation.current.onfinish = onClose;
  }

  return <dialog ref={dialog} class="notebook-photo-viewer" aria-label={photo.title}
    onClick={e => {
      e.stopPropagation();
      if (e.target === e.currentTarget) close();
    }}
    onKeyDown={e => e.stopPropagation()}
    onCancel={e => {
      e.preventDefault();
      e.stopPropagation();
      close();
    }}>
    <button class="notebook-photo-close" type="button" aria-label={closeLabel} title={closeLabel} autoFocus onClick={close}>
      <Icon name="close" size={21} />
    </button>
    <figure class="notebook-photo-view" style={{ "--photo-aspect": aspect }}>
      <img ref={image} src={origin.currentSrc || photo.thumbnail} alt={photo.title} referrerPolicy="no-referrer" />
      <figcaption class="notebook-photo-caption">
        <h2 class="notebook-photo-heading">
          <a href={photo.url} target="_blank" rel="noopener noreferrer">{photo.title}</a>
        </h2>
        {credit}
      </figcaption>
    </figure>
  </dialog>;
}
