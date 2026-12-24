export const PHOTO_SOURCES = ["wikipedia", "archive", "pastvu"] as const;

export interface HeritagePhoto {
  source: (typeof PHOTO_SOURCES)[number];
  title: string;
  url: string;
  thumbnail: string; // Empty when the source provides no usable image URL.
  credit?: string;
  license?: string;
  licenseUrl?: string;
  year?: string;
  coordinates?: [number, number]; // longitude, latitude
}
