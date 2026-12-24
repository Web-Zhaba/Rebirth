import { createContext, type ComponentChildren } from "preact";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";
import { dossierLayout } from "./notebookDossierModel";

type Side = "left" | "right";
export interface Layout {
  index: number;
  single: boolean;
  left: number;
  right: number;
  dossierPhotos?: number;
  chronicle: boolean;
  measure?: (side: Side, columns: number) => void;
}

export const BookLayout = createContext<Layout>({ index: 0, single: false, left: 1, right: 1, chronicle: false });

function contentSpreadCount(layout: Layout) {
  const { left, right, single, chronicle } = layout;
  if (chronicle) return single ? left : Math.ceil(left / 2);
  return single ? left + right : Math.max(left, right);
}

export function spreadCount(layout: Layout) {
  return layout.dossierPhotos === undefined ? contentSpreadCount(layout) :
    dossierLayout(layout.right, layout.dossierPhotos, layout.single).spreads;
}

// CSS column fragmentation measures the actual type, images, translated text and paper size.
// The window clips whole columns. No page is a scrolling container, even when tabbing through links.
export function Leaf({ side, header, children, covered, columnIndex, measureSide }: {
  side: Side; header?: ComponentChildren; children: ComponentChildren; covered?: boolean;
  columnIndex?: number; measureSide?: Side | null;
}) {
  const flow = useRef<HTMLDivElement>(null);
  const { index, single, left, right, chronicle, measure } = useContext(BookLayout);
  const isLeft = side === "left";
  const hidden = columnIndex === undefined && single && (chronicle ? !isLeft : isLeft !== (index < left));
  const column = columnIndex ?? (chronicle ? (single ? index : index * 2 + (isLeft ? 0 : 1)) :
    Math.min((isLeft ? left : right) - 1, Math.max(0, index - (single && !isLeft ? left : 0))));

  useLayoutEffect(() => {
    const node = flow.current!;
    const update = () => {
      const style = getComputedStyle(node);
      const width = parseFloat(style.width);
      if (!width) return;
      const gap = parseFloat(style.columnGap);
      const stride = width + gap;
      const n = Math.max(1, Math.round((node.scrollWidth + gap) / stride));
      if (measureSide !== null) measure?.(measureSide ?? side, n);
      for (const control of node.querySelectorAll<HTMLElement>("button,a")) {
        let x = 0;
        for (let box: HTMLElement | null = control; box && box !== node; box = box.offsetParent as HTMLElement | null)
          x += box.offsetLeft;
        // Offset positions are rounded to whole CSS pixels, column widths need not be.
        control.inert = Math.floor((x + gap / 2) / stride) !== column;
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    const changes = new MutationObserver(update);
    changes.observe(node, { childList: true, subtree: true, characterData: true });
    node.addEventListener("load", update, true);
    node.addEventListener("error", update, true);
    document.fonts.addEventListener("loadingdone", update);
    return () => {
      changes.disconnect();
      observer.disconnect();
      node.removeEventListener("load", update, true);
      node.removeEventListener("error", update, true);
      document.fonts.removeEventListener("loadingdone", update);
    };
  });

  return <section class={"book-leaf book-" + side} inert={hidden || covered} aria-hidden={hidden || covered} data-hidden={hidden} data-covered={covered}>
    <div class="book-content">
      {header && <div class="book-running">{header}</div>}
      <div class="book-window">
        <div class="book-flow" ref={flow} style={{ "--column": column }}>{children}</div>
      </div>
    </div>
  </section>;
}

export function Compass() {
  return <svg viewBox="-110 -110 220 220" class="book-compass" fill="none" stroke="currentColor" aria-hidden="true">
    {[35, 38, 67, 71, 84, 87].map(r => <circle key={r} r={r} strokeWidth={r === 71 ? 1.8 : .7} />)}
    {Array.from({ length: 120 }, (_, i) => <path key={i} d={i % 5 ? "M0 -84v6" : "M0 -84v13"} strokeWidth={i % 5 ? .6 : 1.4} transform={"rotate(" + i * 3 + ")"} />)}
    {[22.5, 45, 0].map((angle, j) => {
      const len = [49, 65, 98][j];
      const width = [7, 9, 12][j];
      return Array.from({ length: j ? 4 : 8 }, (_, i) => <g key={i} transform={"rotate(" + (i * (j ? 90 : 45) + angle) + ")"}>
        <path d={`M0 0 L${-width} -${width} 0 -${len} Z`} fill="currentColor" />
        <path d={`M0 0 L${width} -${width} 0 -${len} Z`} fill="var(--rose-light)" />
      </g>);
    })}
    <circle r="8" fill="var(--rose-light)" /><circle r="4" fill="currentColor" />
  </svg>;
}
