// The « Écoutes » tab of the Statistiques page (KAN-50): the time played
// per day, week and month, the most played over a period, the year's
// review with its card and export, and what the collection has never
// played. Worked out in the interface (src/lib/listening.ts) from the
// history the built-in player keeps (KAN-48).
import { useMemo, useRef, useState, type Ref } from "react";
import { useMarksMemo } from "../lib/useTracks";
import { count, formatNumber } from "../lib/libraries";
import {
  collection,
  compared,
  dayLabel,
  dayShort,
  inPeriod,
  isEmpty,
  listenedText,
  listeningText,
  monthName,
  PERIODS,
  playedBy,
  SPANS,
  topAlbums,
  topArtists,
  topTracks,
  totals,
  yearReview,
  years,
  type Listening,
  type Period,
  type Ranked,
  type Span,
  type YearReview,
} from "../lib/listening";
import type { Filters } from "../lib/search";
import { monthLabel, monthShort, percent } from "../lib/stats";
import { formatDate, type Track } from "../lib/tracks";
import { useListening } from "../lib/useListening";
import { BarList, Columns, Ranking, type Bar } from "./Charts";
import { StatsExport } from "./StatsExport";

/** Rediscoveries shown by name; the count says the rest. */
const REDISCOVER_SHOWN = 10;

export function ListeningStats(props: {
  tracks: Track[] | null;
  now: number;
  show: (filters: Partial<Filters>) => void;
}) {
  const { listening, error } = useListening();
  if (error) {
    return (
      <p className="status status-error" role="alert">
        Impossible de lire les écoutes : {error}
      </p>
    );
  }
  if (!listening) return <p className="hint">Calcul des statistiques…</p>;
  return <Listened listening={listening} {...props} />;
}

/** « 12 écoutes ». */
const playsText = (n: number) => count(n, "écoute", "écoutes");

/** A ranking's lines as bars: « Titre (Artiste) », its listens. */
function rankedBars(list: Ranked[]): Bar[] {
  return list.map((r) => ({
    key: String(r.key),
    label: r.subtitle ? `${r.title} (${r.subtitle})` : r.title,
    value: r.plays,
    text: playsText(r.plays),
  }));
}

function Listened({
  listening,
  tracks,
  now,
  show,
}: {
  listening: Listening;
  tracks: Track[] | null;
  now: number;
  show: (filters: Partial<Filters>) => void;
}) {
  const [span, setSpan] = useState<Span>("days");
  const [period, setPeriod] = useState<Period>("month");
  const [chosen, setChosen] = useState<number | null>(null);
  const card = useRef<SVGSVGElement>(null);

  const yearList = useMemo(() => years(listening), [listening]);
  // A year no longer in the history (data imported): the latest one.
  const year =
    chosen !== null && yearList.includes(chosen)
      ? chosen
      : yearList.length > 0
        ? yearList[0]
        : null;
  const sums = useMemo(() => totals(listening.days, now), [listening, now]);
  const columns = useMemo(() => playedBy(listening.days, span, now), [listening, span, now]);
  const ranked = useMemo(() => {
    const plays = inPeriod(listening.plays, period, now);
    return {
      plays: plays.length,
      tracks: topTracks(listening, plays),
      artists: topArtists(listening, plays),
      albums: topAlbums(listening, plays),
    };
  }, [listening, period, now]);
  const review = useMemo(
    () => (year === null ? null : yearReview(listening, year)),
    [listening, year],
  );
  // Favourites and listens change on the tracks in place (KAN-86).
  const kept = useMarksMemo(() => (tracks ? collection(tracks, now) : null), [tracks, now]);

  const collectionSection = kept && kept.tracks > 0 && (
    <section className="card stats-section" aria-labelledby="listening-collection">
      <h2 id="listening-collection">Collection</h2>
      <BarList
        label="Morceaux écoutés"
        bars={[
          {
            key: "never",
            label: "Jamais écoutés",
            value: kept.neverPlayed,
            text: `${count(kept.neverPlayed, "morceau", "morceaux")} · ${percent(kept.neverPlayed, kept.tracks)}`,
            onShow: () => {
              show({ neverPlayed: true });
            },
          },
          {
            key: "played",
            label: "Déjà écoutés",
            value: kept.tracks - kept.neverPlayed,
            text: `${count(kept.tracks - kept.neverPlayed, "morceau", "morceaux")} · ${percent(kept.tracks - kept.neverPlayed, kept.tracks)}`,
          },
        ]}
      />
      <h3>À redécouvrir</h3>
      {kept.rediscover.length === 0 ? (
        <p className="hint">Aucun favori oublié : chacun a été écouté ce mois-ci.</p>
      ) : (
        <>
          <p className="hint">
            {count(
              kept.rediscover.length,
              "favori n'a pas été écouté",
              "favoris n'ont pas été écoutés",
            )}{" "}
            depuis un mois ou plus.{" "}
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                show({ favorite: true });
              }}
            >
              Voir les favoris
            </button>
          </p>
          <ul className="rediscover" aria-label="Favoris à redécouvrir">
            {kept.rediscover.slice(0, REDISCOVER_SHOWN).map((t) => (
              <li key={t.id}>
                <span className="rediscover-title">
                  {t.title}
                  {t.artist ? ` (${t.artist})` : ""}
                </span>
                <span className="rediscover-when">
                  {t.playedMs === null ? "jamais écouté" : `écouté le ${formatDate(t.playedMs)}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );

  if (isEmpty(listening)) {
    return (
      <>
        <p className="card empty">
          Aucune écoute pour l'instant. Le lecteur intégré compte une écoute après 30 secondes
          entendues, ou la moitié d'un morceau plus court ; un morceau lu avec un autre lecteur
          n'est pas vu.
        </p>
        {collectionSection && <div className="stats-grid">{collectionSection}</div>}
      </>
    );
  }

  return (
    <>
      {review && (
        <>
          <div className="stats-year">
            <label>
              Bilan de l'année{" "}
              <select
                value={review.year}
                onChange={(event) => {
                  setChosen(Number(event.target.value));
                }}
              >
                {yearList.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ReviewCard ref={card} review={review} now={now} />
          <StatsExport text={() => listeningText(sums, review, now)} card={card} />
        </>
      )}

      <div className="stats-grid">
        <section className="card stats-section wide" aria-labelledby="listening-time">
          <h2 id="listening-time">Temps d'écoute</h2>
          <dl className="stats-figures">
            {(
              [
                ["Aujourd'hui", sums.today],
                ["Cette semaine", sums.week],
                ["Ce mois-ci", sums.month],
                ["Cette année", sums.year],
                ["En tout", sums.all],
              ] as const
            ).map(([label, ms]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{listenedText(ms)}</dd>
              </div>
            ))}
          </dl>
          <label className="stats-choice">
            Temps écouté{" "}
            <select
              value={span}
              onChange={(event) => {
                setSpan(event.target.value as Span);
              }}
            >
              {(Object.keys(SPANS) as Span[]).map((s) => (
                <option key={s} value={s}>
                  {SPANS[s].label.toLowerCase()}
                </option>
              ))}
            </select>
          </label>
          <Columns
            label={`Temps écouté ${SPANS[span].label.toLowerCase()}, du plus ancien au plus récent`}
            every={span === "days" ? 5 : span === "weeks" ? 4 : 3}
            columns={columns.map((c) => {
              const label = span === "months" ? monthShort(c.key) : dayShort(c.key);
              const when =
                span === "months"
                  ? monthLabel(c.key)
                  : span === "weeks"
                    ? `Semaine du ${dayLabel(c.key)}`
                    : dayLabel(c.key);
              return {
                key: c.key,
                label,
                value: c.ms,
                title: `${when} : ${listenedText(c.ms)}`,
              };
            })}
          />
        </section>

        <section className="card stats-section" aria-labelledby="listening-top">
          <h2 id="listening-top">Les plus écoutés</h2>
          <label className="stats-choice">
            Période{" "}
            <select
              value={period}
              onChange={(event) => {
                setPeriod(event.target.value as Period);
              }}
            >
              {(Object.keys(PERIODS) as Period[]).map((p) => (
                <option key={p} value={p}>
                  {PERIODS[p]}
                </option>
              ))}
            </select>
          </label>
          {ranked.plays === 0 ? (
            <p className="hint">Aucune écoute sur cette période.</p>
          ) : (
            <>
              <p className="hint">{playsText(ranked.plays)} sur cette période.</p>
              <Ranking title="Morceaux" items={rankedBars(ranked.tracks)} />
              <Ranking title="Artistes" items={rankedBars(ranked.artists)} />
              <Ranking title="Albums" items={rankedBars(ranked.albums)} />
            </>
          )}
        </section>

        {review && <ReviewSection review={review} />}
        {collectionSection}
      </div>
    </>
  );
}

/** The year's review, in full. */
function ReviewSection({ review }: { review: YearReview }) {
  const year = String(review.year);
  return (
    <section className="card stats-section" aria-labelledby="listening-review">
      <h2 id="listening-review">Bilan {year}</h2>
      <dl className="stats-facts">
        <div>
          <dt>Temps écouté</dt>
          <dd>
            {listenedText(review.listenedMs)}
            {review.previousMs !== null && (
              <span className="hint">
                {" "}
                ({compared(review.listenedMs, review.previousMs)} par rapport à{" "}
                {String(review.year - 1)})
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>Écoutes</dt>
          <dd>{formatNumber(review.plays)}</dd>
        </div>
        <div>
          <dt>Morceaux différents</dt>
          <dd>{formatNumber(review.tracks)}</dd>
        </div>
        <div>
          <dt title="Morceaux écoutés pour la première fois depuis le début de l'historique">
            Découvertes
          </dt>
          <dd>{formatNumber(review.discoveries)}</dd>
        </div>
        {review.busiest && (
          <div>
            <dt>Jour le plus écouté</dt>
            <dd>
              {dayLabel(review.busiest.day)} ({listenedText(review.busiest.ms)})
            </dd>
          </div>
        )}
      </dl>
      <Ranking title="Morceaux les plus écoutés" items={rankedBars(review.topTracks)} />
      <Ranking title="Artistes les plus écoutés" items={rankedBars(review.topArtists)} />
      <Ranking title="Albums les plus écoutés" items={rankedBars(review.topAlbums)} />
      {review.listenedMs > 0 && (
        <>
          <h3>Temps écouté par mois</h3>
          <BarList
            label={`Temps écouté par mois en ${year}`}
            bars={review.months.map((ms, i) => ({
              key: String(i),
              label: monthName(i),
              value: ms,
              text: listenedText(ms),
            }))}
          />
        </>
      )}
    </section>
  );
}

/** A text cut to `length` characters, an ellipsis at its end. */
const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/** « 1. Titre (Artiste) », for the card. */
const cardLine = (r: Ranked, i: number) =>
  cut(`${String(i + 1)}. ${r.subtitle ? `${r.title} (${r.subtitle})` : r.title}`, 44);

/** The year's review as a card: what the picture export saves. */
function ReviewCard({
  ref,
  review,
  now,
}: {
  ref: Ref<SVGSVGElement>;
  review: YearReview;
  now: number;
}) {
  const figures: [string, string][] = [
    [formatNumber(review.plays), review.plays > 1 ? "écoutes" : "écoute"],
    [formatNumber(review.tracks), review.tracks > 1 ? "morceaux différents" : "morceau"],
    [formatNumber(review.discoveries), review.discoveries > 1 ? "découvertes" : "découverte"],
  ];
  const most = Math.max(1, ...review.months);
  const lists: [string, Ranked[]][] = [
    ["Morceaux les plus écoutés", review.topTracks.slice(0, 3)],
    ["Artistes les plus écoutés", review.topArtists.slice(0, 3)],
  ];
  return (
    <svg
      ref={ref}
      className="summary-card"
      viewBox="0 0 800 360"
      role="img"
      aria-label={`Bilan ${String(review.year)} : ${listenedText(review.listenedMs)}, ${playsText(review.plays)}`}
    >
      <rect className="summary-bg" x={0} y={0} width={800} height={360} rx={16} />
      <text className="summary-title" x={32} y={48}>
        Bilan {review.year}
      </text>
      <text className="summary-muted" x={768} y={48} textAnchor="end">
        Kanade · {new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(now))}
      </text>
      <text className="summary-duration" x={32} y={98}>
        {listenedText(review.listenedMs)}
      </text>
      <text className="summary-muted" x={32} y={124}>
        {review.previousMs === null
          ? "de musique écoutée"
          : `de musique écoutée · ${compared(review.listenedMs, review.previousMs)} par rapport à ${String(review.year - 1)}`}
      </text>
      {review.months.map((ms, i) => {
        const height = (ms / most) * 70;
        return (
          <g key={i}>
            <rect
              className="summary-fill"
              x={520 + i * 21}
              y={150 - height}
              width={17}
              height={height}
              rx={3}
            />
            <text className="summary-muted" x={528.5 + i * 21} y={170} textAnchor="middle">
              {monthName(i).slice(0, 1).toUpperCase()}
            </text>
          </g>
        );
      })}
      {figures.map(([value, label], i) => (
        <g key={label}>
          <text className="summary-figure" x={32 + i * 170} y={200}>
            {value}
          </text>
          <text className="summary-muted" x={32 + i * 170} y={224}>
            {label}
          </text>
        </g>
      ))}
      {lists.map(([title, list], column) => (
        <g key={title}>
          <text className="summary-muted" x={32 + column * 390} y={264}>
            {title}
          </text>
          {list.map((r, i) => (
            <text key={r.key} className="summary-label" x={32 + column * 390} y={290 + i * 24}>
              {cardLine(r, i)}
            </text>
          ))}
        </g>
      ))}
    </svg>
  );
}
