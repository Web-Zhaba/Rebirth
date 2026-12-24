import { useLayoutEffect, useRef } from "preact/hooks";
import { L } from "../i18n";
import { drawRestoredSketch, restoredSketchMesh, SKETCH_HEIGHT, SKETCH_WIDTH } from "../map/restoredSketch";
import { siteTitle } from "../sim/heritage";
import type { Building, FoundFoundation } from "../sim/types";

export function RestoredSketch({ site, building }: { site: FoundFoundation; building: Building }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const { model, front } = restoredSketchMesh(site, building);
    ctx.putImageData(new ImageData(drawRestoredSketch(model, front), SKETCH_WIDTH, SKETCH_HEIGHT), 0, 0);
  }, [site.cls, building.template, building.asItWas, building.foundationId, building.height, building.footprint, building.level, !!building.upgrade, building.lot, building.side, building.door]);

  const title = siteTitle(site);
  return (
    <canvas
      ref={canvas}
      class="restored-sketch"
      width={SKETCH_WIDTH}
      height={SKETCH_HEIGHT}
      style={{ display: "block", width: "100%", height: "auto" }}
      role="img"
      aria-label={L(`Архитектурная зарисовка — ${title}`, `Architectural sketch — ${title}`)}
    />
  );
}
