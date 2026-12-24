import { useState } from "preact/hooks";
import { L } from "../i18n";
import type { HeritagePhoto } from "../heritagePhoto";
import "./heritagePhotos.css";

const sourceNames: Record<HeritagePhoto["source"], string> = {
  wikipedia: L("Википедия", "Wikipedia"),
  archive: L("Архив", "Archive"),
  pastvu: "PastVu",
};

export type OpenPhoto = (photo: HeritagePhoto, origin: HTMLImageElement) => void;
export type OpenPhotoAlbum = (photos: readonly HeritagePhoto[], index: number, origin: HTMLImageElement) => void;

export function PhotoCredit({ photo }: { photo: HeritagePhoto }) {
  const license = photo.license?.trim();
  const showLicense = license && !/^(?:public domain(?: mark)?|pdm|cc0)(?: 1\.0(?: universal)?)?$/i.test(license);
  return <div class="heritage-photo-credit">
    {[photo.year, sourceNames[photo.source], photo.credit].filter(Boolean).join(" · ")}
    {showLicense && <> · {photo.licenseUrl
      ? <a class="link" href={photo.licenseUrl} target="_blank" rel="noopener noreferrer">{license}</a>
      : license}</>}
  </div>;
}

export function Photo({ photo, eager = false, onZoom }: { photo: HeritagePhoto; eager?: boolean; onZoom: OpenPhoto }) {
  const [failedThumbnail, setFailedThumbnail] = useState<string>();
  const showImage = photo.thumbnail && failedThumbnail !== photo.thumbnail;
  return (
    <figure class={showImage ? "heritage-photo" : "heritage-photo heritage-photo-link"}>
      {showImage && (
        <button class="heritage-photo-zoom" type="button" aria-haspopup="dialog"
          aria-label={L(`Увеличить фото «${photo.title}»`, `Enlarge photo “${photo.title}”`)}
          onClick={event => {
            const image = event.currentTarget.querySelector("img");
            if (image?.naturalWidth) onZoom(photo, image);
          }}>
          <img src={photo.thumbnail} alt={photo.title} loading={eager ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" onError={() => setFailedThumbnail(photo.thumbnail)} />
        </button>
      )}
      <figcaption>
        <a class="link heritage-photo-title" href={photo.url} target="_blank" rel="noopener noreferrer">{photo.title}</a>
        <PhotoCredit photo={photo} />
      </figcaption>
    </figure>
  );
}
