import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { HeritagePhoto } from "../heritagePhoto";
import { L } from "../i18n";
import { PhotoCredit } from "./HeritagePhotos";
import { Icon } from "./Icon";
import { notebookPhotoSource } from "./notebookPhotoSource";
import "./notebookPhotoViewer.css";

function photoTransform(from: DOMRect, to: DOMRect) {
  const x = from.left - to.left + (from.width - to.width) / 2;
  const y = from.top - to.top + (from.height - to.height) / 2;
  const scale = Math.min(from.width / to.width, from.height / to.height);
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const photoAspect = (image?: HTMLImageElement | null) =>
  image?.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 4 / 3;

export function NotebookPhotoViewer({ photos, index: initialIndex, origin, onClose }: {
  photos: readonly HeritagePhoto[];
  index: number;
  origin: HTMLImageElement;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  const closing = useRef(false);
  const cardRect = useRef<DOMRect | undefined>(undefined);
  const focusViewer = useRef(false);
  const [index, setIndex] = useState(initialIndex);
  const [aspect, setAspect] = useState(() => photoAspect(origin));
  const [loaded, setLoaded] = useState<{ url: string; src: string }>();
  const photo = photos[index];
  const count = photos.length;
  const wrapped = (value: number) => (value + count) % count;
  const cardCount = Math.min(4, count - 1);
  const leftCards = Math.floor(cardCount / 2);
  const cards = Array.from({ length: cardCount }, (_, i) =>
    wrapped(index + i - leftCards + Number(i >= leftCards)));
  const closeLabel = L("Закрыть фотографию", "Close photo");

  useEffect(() => {
    const src = notebookPhotoSource(photo);
    if (src === photo.thumbnail) return;
    const larger = new Image();
    larger.referrerPolicy = "no-referrer";
    larger.onload = () => setLoaded({ url: photo.url, src });
    larger.src = src;
    return () => {
      larger.onload = null;
      if (!larger.complete) larger.removeAttribute("src");
    };
  }, [photo]);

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

  useLayoutEffect(() => {
    const start = cardRect.current;
    cardRect.current = undefined;
    if (focusViewer.current) {
      dialog.current?.querySelector<HTMLButtonElement>(".notebook-photo-next")?.focus({ preventScroll: true });
      focusViewer.current = false;
    }
    if (!start || reducedMotion()) return;
    const enlarged = image.current!;
    const end = enlarged.getBoundingClientRect();
    if (start.width && end.width) {
      animation.current = enlarged.animate([
        { transform: photoTransform(start, end) },
        { transform: "none" },
      ], { duration: 300, easing: "cubic-bezier(.2,.7,.25,1)" });
    }
  }, [index]);

  function select(next: number) {
    if (closing.current || next === index) return;
    const card = dialog.current?.querySelector<HTMLButtonElement>(`[data-photo-index="${next}"]`);
    const thumbnail = card?.querySelector("img");
    cardRect.current = thumbnail?.getBoundingClientRect();
    focusViewer.current = document.activeElement?.classList.contains("notebook-photo-card") ?? false;
    animation.current?.cancel();
    setAspect(photoAspect(thumbnail));
    setIndex(next);
  }

  function close() {
    if (closing.current) return;
    closing.current = true;
    const enlarged = image.current!;
    const current = enlarged.getBoundingClientRect();
    animation.current?.cancel();
    const base = enlarged.getBoundingClientRect();
    const end = index === initialIndex ? origin.getBoundingClientRect() : undefined;
    if (reducedMotion() || !base.width) {
      onClose();
      return;
    }
    dialog.current!.dataset.closing = "true";
    animation.current = enlarged.animate(end?.width ? [
      { transform: photoTransform(current, base) }, { transform: photoTransform(end, base) },
    ] : [
      { transform: photoTransform(current, base) }, { transform: "scale(.96)", opacity: 0 },
    ], { duration: 240, easing: "cubic-bezier(.55,0,.8,.35)", fill: "forwards" });
    animation.current.onfinish = onClose;
  }

  return <dialog ref={dialog} class="notebook-photo-viewer" aria-label={photo.title}
    onClick={e => {
      e.stopPropagation();
      if (e.target === e.currentTarget) close();
    }}
    onKeyDown={e => {
      e.stopPropagation();
      if (count < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      select(wrapped(index + (e.key === "ArrowLeft" ? -1 : 1)));
    }}
    onCancel={e => {
      e.preventDefault();
      e.stopPropagation();
      close();
    }}>
    <button class="notebook-photo-close" type="button" aria-label={closeLabel} title={closeLabel} autoFocus onClick={close}>
      <Icon name="close" size={21} />
    </button>
    {count > 1 && <>
      <button class="notebook-photo-nav notebook-photo-prev" type="button"
        aria-label={L("Предыдущее фото", "Previous photo")} onClick={() => select(wrapped(index - 1))}>
        <Icon name="arrowRight" size={20} />
      </button>
      <button class="notebook-photo-nav notebook-photo-next" type="button"
        aria-label={L("Следующее фото", "Next photo")} onClick={() => select(wrapped(index + 1))}>
        <Icon name="arrowRight" size={20} />
      </button>
    </>}
    <figure class="notebook-photo-view" style={{ "--photo-aspect": aspect }}>
      <img key={photo.url} ref={image} src={loaded?.url === photo.url ? loaded.src : photo.thumbnail}
        alt={photo.title} referrerPolicy="no-referrer" onLoad={e => setAspect(photoAspect(e.currentTarget))}
        onError={() => { if (loaded?.url === photo.url) setLoaded(undefined); }} />
      {cardCount > 0 && <div class="notebook-photo-stack">
        {cards.map((card, i) => {
          const entry = photos[card];
          const x = i - (cardCount - 1) / 2;
          return <button type="button" key={entry.url} class="notebook-photo-card" data-photo-index={card}
            style={{ "--card-x": x, "--card-turn": `${x * 9}deg` }}
            aria-label={L(`Показать фото «${entry.title}»`, `Show photo “${entry.title}”`)}
            onClick={() => select(card)}>
            <img src={entry.thumbnail} alt="" referrerPolicy="no-referrer" />
          </button>;
        })}
      </div>}
      <figcaption class="notebook-photo-caption">
        <h2 class="notebook-photo-heading">
          <a href={photo.url} target="_blank" rel="noopener noreferrer">{photo.title}</a>
        </h2>
        <PhotoCredit photo={photo} />
        {count > 1 && <span class="notebook-photo-position" aria-live="polite">{index + 1} / {count}</span>}
      </figcaption>
    </figure>
  </dialog>;
}
