import { useEffect, useState } from "preact/hooks";
import { L } from "../i18n";
import { externalLinksAllowed } from "../platform";
import type { StoredArticle } from "../sim/types";
import { loadWikiHistory, type WikiHistory } from "../world/wikiHistory";
import "./articleHistory.css";

type Article = Pick<StoredArticle, "id" | "title" | "lang" | "wikidata">;

function HistoryBody({ article }: { article: Article }) {
  const [history, setHistory] = useState<WikiHistory | null | undefined>();
  const [failed, setFailed] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  useEffect(() => {
    let active = true;
    loadWikiHistory(article, externalLinksAllowed).then(
      (data) => { if (active) setHistory(data); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [article.id, article.lang, article.wikidata]);

  if (!history) return <p class="article-history-meta" role="status">{failed
    ? L("Сведения пока недоступны", "Details are currently unavailable")
    : history === undefined ? L("Загружаем сведения…", "Loading details…") : L("Архивных сведений пока нет", "No archive details yet")}</p>;
  const { year, designation, image } = history;
  return (
    <>
      {(year !== null || designation) && <dl class="article-history-facts">
        {year !== null && <div>
          <dt>{L("Год появления", "Year established")}</dt>
          <dd>{year > 0 ? year : L(`${-year} до н. э.`, `${-year} BCE`)}</dd>
        </div>}
        {designation && <div>
          <dt>{L("Охранный статус", "Heritage designation")}</dt>
          <dd>{designation}</dd>
        </div>}
      </dl>}
      {image && externalLinksAllowed && !photoFailed && (
        <figure class="article-history-figure">
          <a class="article-history-photo" href={image.file} target="_blank" rel="noopener noreferrer" aria-label={L(`Фото «${article.title}» на Wikimedia Commons`, `Photo of “${article.title}” on Wikimedia Commons`)}>
            <img src={image.src} width={image.width} height={image.height} alt={article.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setPhotoFailed(true)} />
          </a>
          <figcaption class="article-history-meta">
            {image.credit} · <a class="link" href={image.licenseUrl} target="_blank" rel="noopener noreferrer">{image.license}</a> · <a class="link" href={image.file} target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>
          </figcaption>
        </figure>
      )}
      <div class="article-history-meta">{externalLinksAllowed ? <a class="link" href={history.source} target="_blank" rel="noopener noreferrer">{L("Викиданные", "Wikidata")}</a> : L("Викиданные", "Wikidata")}</div>
    </>
  );
}

export function ArticleHistory({ article }: { article: Article }) {
  const [open, setOpen] = useState(false);
  return (
    <details class="article-history" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{L("Архивные сведения", "Archive details")}</summary>
      {open && <HistoryBody article={article} key={article.id} />}
    </details>
  );
}
