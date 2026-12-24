import { render } from "preact";
import { Notebook } from "../src/ui/Notebook";
import { notebookArticleFocus } from "../src/ui/notebookFocus";
import type { NotebookPlace } from "../src/ui/notebookPlaces";
import type { HeritagePhoto } from "../src/heritagePhoto";
import "../src/style.css";

const photos: HeritagePhoto[] = Array.from({ length: 10 }, (_, i) => ({
  source: i === 0 ? "wikipedia" : "archive",
  title: `Stack fixture ${i}`,
  thumbnail: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Stack_fixture_${i}.jpg/400px-Stack_fixture_${i}.jpg`,
  url: `https://commons.wikimedia.org/wiki/File:Stack_fixture_${i}.jpg`,
  year: "1980",
  credit: "Notebook fixture",
}));
const id = "en:15";
const place: NotebookPlace = {
  id, title: "Test place", at: 0, items: [],
  article: { id, title: "Test place", extract: "Notebook fixture", url: "https://en.wikipedia.org/wiki/Test_place",
    lang: "en", lat: 59, lng: 30, at: 0, photos },
};
notebookArticleFocus.value = id;
render(<Notebook places={[place]} chronicle={[]} city={{name:"Fixture", lat:59, lng:30, foundedAt:0}}
  onMap={() => {}} onItem={async () => null} onOpenChange={() => {}} open unseen={0}/>, document.body);
