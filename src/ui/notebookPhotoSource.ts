import type { HeritagePhoto } from "../heritagePhoto";

const COMMONS_VIEWER_WIDTH = 1920; // Standard Wikimedia CDN thumbnail size.
const COMMONS_THUMBNAIL = /^(https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/thumb\/[a-f\d]\/[a-f\d]{2}\/[^/?#]+\/(?:lossy-page[1-9]\d*-)?)([1-9]\d*)px-([^/?#]+(?:[?#].*)?)$/i;
const PASTVU_PREVIEW = /^https:\/\/img\.pastvu\.com\/[dh]\/((?:[a-z\d]+\/){1,4}[a-z\d]+\.(?:jpe?g|png|webp))$/i;

export function notebookPhotoSource({ source, thumbnail }: HeritagePhoto): string {
  if (source === "pastvu") {
    const preview = PASTVU_PREVIEW.exec(thumbnail);
    return preview ? `https://img.pastvu.com/a/${preview[1]}` : thumbnail;
  }

  const commons = COMMONS_THUMBNAIL.exec(thumbnail);
  return commons && Number(commons[2]) < COMMONS_VIEWER_WIDTH
    ? `${commons[1]}${COMMONS_VIEWER_WIDTH}px-${commons[3]}`
    : thumbnail;
}
