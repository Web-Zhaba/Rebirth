import { effect, signal } from "@preact/signals";
import { h, render } from "preact";
import { sendCmd, visibleArticles } from "../../simClient";
import { PHOTO_SOURCES, type HeritagePhoto } from "../../heritagePhoto";
import { externalLinksAllowed } from "../../platform";
import { Icon } from "../../ui/Icon";
import { articleMapTarget } from "../../ui/articleMapModel";
import { notebookArticleFocus } from "../../ui/notebookFocus";
import { openPanel } from "../../ui/panels";
import type { View, ViewMarker } from "../view";
import { BADGE_MAX_MPP } from "./badges";
import { L } from "../../i18n";

interface MarkerEntry {
  marker: ViewMarker;
  el: HTMLButtonElement;
  key: string;
}

const previews = (photos: readonly HeritagePhoto[] = []): HeritagePhoto[] =>
  PHOTO_SOURCES.flatMap((source) => {
    const photo = photos.find((p) => p.source === source && p.thumbnail) ?? photos.find((p) => p.source === source);
    return photo ? [photo] : [];
  });

const previewLabels = { wikipedia: L("Википедия", "Wikipedia"), archive: L("Архив", "Archive"), pastvu: "PastVu" };

// Each discovery is anchored at the article's map point. The photo strip is replaced by the regular article
// badge once collected, so the entry can still be reopened from its place.
export function attachArticleMarkers(view: View): void {
  const shown = new Map<string, MarkerEntry>();

  // Like the other map badges, gone when zoomed out past BADGE_MAX_MPP (removed, so they cost nothing per frame there).
  const far = signal(view.metersPerPixel() > BADGE_MAX_MPP);
  view.on("moveend", () => (far.value = view.metersPerPixel() > BADGE_MAX_MPP));

  const drop = (id: string) => {
    const entry = shown.get(id);
    if (entry) {
      render(null, entry.el);
      entry.marker.remove();
    }
    shown.delete(id);
  };

  effect(() => {
    const all = far.value ? [] : visibleArticles.value;
    const wanted = new Set<string>();
    for (const article of all) {
      const target = articleMapTarget(article);
      if (!target) continue;
      wanted.add(article.id);
      let entry = shown.get(article.id);
      if (!entry) {
        const el = document.createElement("button");
        el.type = "button";
        el.addEventListener("click", async (e) => {
          e.stopPropagation();
          const current = visibleArticles.peek().find((a) => a.id === article.id);
          if (!current) return;
          if (externalLinksAllowed && current.photos?.length && !current.photosSeen) {
            el.disabled = true;
            try {
              const { at: _at, ...input } = current;
              await sendCmd({ type: "addArticles", articles: [{ ...input, photosSeen: true }] });
            } finally {
              el.disabled = false;
            }
          }
          notebookArticleFocus.value = article.id;
          openPanel("notebook");
        });
        // The renderer positions the holder; the button keeps its own classes.
        const holder = document.createElement("div");
        holder.append(el);
        entry = { marker: view.addMarker({ element: holder, anchor: "bottom" }, target), el, key: "" };
        shown.set(article.id, entry);
      } else {
        entry.marker.setLngLat(target);
      }
      const photos = externalLinksAllowed && !article.photosSeen ? previews(article.photos) : [];
      const pictured = photos.filter((photo) => photo.thumbnail);
      const linked = photos.filter((photo) => !photo.thumbnail);
      const key = JSON.stringify([article.title, photos]);
      if (entry.key === key) continue;
      entry.key = key;
      entry.el.className = `map-badge map-badge-article${pictured.length ? " article-photo-card" : ""}`;
      entry.el.title = `${article.title}. ${photos.length
        ? L("Перенести снимки в тетрадь", "Collect photos in the notebook")
        : L("Открыть в тетради", "Open in the notebook")}`;
      entry.el.setAttribute("aria-label", entry.el.title);
      const label = h("span", { class: "map-badge-in" }, h(Icon, { name: "scroll", size: 12 }), h("span", { class: "map-badge-text" }, article.title));
      render(pictured.length ? [
        h("span", { class: "article-photo-strip", "aria-hidden": "true" }, pictured.map((photo) =>
          h("span", { class: "article-photo-preview", key: photo.url },
            h("span", { class: "article-photo-preview-media" },
              h(Icon, { name: "scroll", size: 15 }),
              h("img", {
                src: photo.thumbnail, alt: "", decoding: "async", loading: "lazy", referrerPolicy: "no-referrer",
                onError: (event: Event) => { (event.currentTarget as HTMLImageElement).hidden = true; },
              })),
            h("span", null, previewLabels[photo.source])))),
        label,
        linked.length > 0 && h("span", { class: "article-photo-linked" }, linked.map((photo) => previewLabels[photo.source]).join(" · ")),
      ] : label, entry.el);
    }
    for (const id of [...shown.keys()]) if (!wanted.has(id)) drop(id);
  });
}
