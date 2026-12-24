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
const params = new URLSearchParams(location.search);
const restored = params.has("restored");
const noCover = params.has("noCover");
const textLength = Number(params.get("words") ?? 200);
const archiveCount = Number(params.get("archives") ?? 9);
const id = "en:15";
const cover = { ...photos[0], title: restored ? "Усадьба Гальских. Главный дом, вид с набережной" : photos[0].title,
  credit: restored ? "Фотография архитектурного памятника. Автор: длинное имя автора и сведения из исторического архива. " : photos[0].credit };
const footprint: [number, number][] = [[13,30],[38,30],[38,49],[13,49]];
const placeName = restored ? "Усадьба Гальских" : "Test place";
const place: NotebookPlace = {
  id, title: placeName, at: 0, items: restored ? Array.from({length: 3}, (_, n) => ({
    id: "find:"+n, name: "Artifact "+n, source: "Fixture", fate:"returned" as const, hasPlace: true, returnWhy:null,
    usable:false, beyond:false, item:{kind:"sign" as const,x:0,y:0,place:"manor"}, hall:null, exhibitionComplete:false,
  })) : [],
  ...(restored ? { site: { id: "manor", ring: footprint, cls: "school", area: 631, height: 8, digId: 1, at: 0, state: "restored" as const },
    building: { id: 1, template: "school" as const, zone: "placed" as const, lot: {cx:25.5,cy:39.5,angle:0,w:25,d:19}, side:1 as const,
      footprint, height: 8, state: "active" as const, labor: 60, done: 60, created: 0, paid: true, level: 2, streak: 0, foundationId: "manor", asItWas: true } } : {}),
  article: { id, title: placeName, extract: restored ? "StartExcerpt " + Array.from({length: textLength}, (_, i) => ["дворянская усадьба", "памятник истории", "историческая архитектура", "здание", "краеведческий музей"][i % 5]).join(" ") + " EndExcerpt" : "Notebook fixture", url: "https://en.wikipedia.org/wiki/Test_place",
    lang: "en", lat: 59, lng: 30, at: 0, photos: [...(noCover ? [] : [cover]), ...photos.slice(1, archiveCount+1)] },
};
notebookArticleFocus.value = id;
render(<Notebook places={[place]} chronicle={[]} city={{name:"Fixture", lat:59, lng:30, foundedAt:0}}
  onMap={() => {}} onItem={async () => null} onOpenChange={() => {}} open unseen={0}/>, document.body);
