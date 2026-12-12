import { signal } from "@preact/signals";
import { L } from "../i18n";
import type { View } from "../view/view";
import { stopFollowing } from "./follow";
import { Dialog } from "./kit";
import { PlaceSearch } from "./PlaceSearch";

export const mapSearchOpen = signal(false);
export const mapSearchTitle = L("Поиск на карте", "Search the map");

export function MapSearchDialog({ view }: { view: View }) {
  if (!mapSearchOpen.value) return null;
  const close = () => { mapSearchOpen.value = false; };
  return (
    <Dialog title={mapSearchTitle} class="map-search-dialog" onClose={close}>
      <PlaceSearch view={view} autoFocus onNavigate={() => { stopFollowing(); close(); }} />
    </Dialog>
  );
}
