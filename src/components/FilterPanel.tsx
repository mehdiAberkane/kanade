import { useState, type ReactNode } from "react";
import { count, formatNumber } from "../lib/libraries";
import {
  genresFound,
  GENRES_SHOWN,
  type Choice,
  type Facets,
  type Filters,
  type MinBitrate,
  type MinRating,
  type Recent,
} from "../lib/search";

interface Props {
  facets: Facets;
  filters: Filters;
  onFilters: (filters: Filters) => void;
}

/**
 * A list of boxes, any of which may be ticked; over it what finds some of
 * them, under it what is said of the others.
 */
function Boxes<T extends string | number>({
  legend,
  choices,
  chosen,
  onChosen,
  children,
  foot,
}: {
  legend: string;
  choices: Choice<T>[];
  chosen: T[];
  onChosen: (chosen: T[]) => void;
  children?: ReactNode;
  foot?: ReactNode;
}) {
  if (choices.length === 0 && !children) return null;
  return (
    <fieldset className="filter-group">
      <legend>{legend}</legend>
      {children}
      <ul>
        {choices.map((choice) => (
          <li key={String(choice.value)}>
            <label>
              <input
                type="checkbox"
                checked={chosen.includes(choice.value)}
                onChange={(event) => {
                  onChosen(
                    event.target.checked
                      ? [...chosen, choice.value]
                      : chosen.filter((c) => c !== choice.value),
                  );
                }}
              />{" "}
              {choice.label} <span className="count">{formatNumber(choice.count)}</span>
            </label>
          </li>
        ))}
      </ul>
      {foot}
    </fieldset>
  );
}

/** The genres: the most used ones, and a field to find another (KAN-188). */
function Genres({
  choices,
  chosen,
  onChosen,
}: {
  choices: Choice<string>[];
  chosen: string[];
  onChosen: (chosen: string[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const { shown, more } = genresFound(choices, chosen, typed);
  const searched = choices.length > GENRES_SHOWN;
  return (
    <Boxes
      legend="Genre"
      choices={shown}
      chosen={chosen}
      onChosen={onChosen}
      foot={
        searched && (
          <p className="filter-more" role="status">
            {shown.length === 0
              ? "Aucun genre de ce nom."
              : more > 0 && `Et ${count(more, "autre", "autres")}.`}
          </p>
        )
      }
    >
      {searched && (
        <input
          type="search"
          className="filter-genre"
          aria-label="Chercher un genre"
          placeholder="Chercher un genre…"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      )}
    </Boxes>
  );
}

/** One choice at most, « Tous » for none. */
function Radios<T extends number>({
  legend,
  name,
  choices,
  chosen,
  onChosen,
}: {
  legend: string;
  name: string;
  choices: Choice<T>[];
  chosen: T | null;
  onChosen: (chosen: T | null) => void;
}) {
  return (
    <fieldset className="filter-group">
      <legend>{legend}</legend>
      <ul>
        <li>
          <label>
            <input
              type="radio"
              name={name}
              checked={chosen === null}
              onChange={() => {
                onChosen(null);
              }}
            />{" "}
            Tous
          </label>
        </li>
        {choices.map((choice) => (
          <li key={choice.value}>
            <label>
              <input
                type="radio"
                name={name}
                checked={chosen === choice.value}
                onChange={() => {
                  onChosen(choice.value);
                }}
              />{" "}
              {choice.label} <span className="count">{formatNumber(choice.count)}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/**
 * The filters, each choice with the tracks it would leave. Within a group
 * any choice will do; the groups add up.
 */
export function FilterPanel({ facets, filters, onFilters }: Props) {
  const set =
    <K extends keyof Filters>(key: K) =>
    (value: Filters[K]) => {
      onFilters({ ...filters, [key]: value });
    };
  return (
    <div className="filter-panel-groups">
      <div className="filter-columns">
        <fieldset className="filter-group">
          <legend>Favoris</legend>
          <ul>
            <li>
              <label>
                <input
                  type="checkbox"
                  checked={filters.favorite}
                  onChange={(event) => {
                    set("favorite")(event.target.checked);
                  }}
                />{" "}
                Seulement les favoris <span className="count">{formatNumber(facets.favorite)}</span>
              </label>
            </li>
            <li>
              <label>
                <input
                  type="checkbox"
                  checked={filters.neverPlayed}
                  onChange={(event) => {
                    set("neverPlayed")(event.target.checked);
                  }}
                />{" "}
                Jamais écoutés <span className="count">{formatNumber(facets.neverPlayed)}</span>
              </label>
            </li>
          </ul>
        </fieldset>
        <Radios<MinRating>
          legend="Note"
          name="filter-rating"
          choices={facets.minRating}
          chosen={filters.minRating}
          onChosen={set("minRating")}
        />
        <Genres choices={facets.genres} chosen={filters.genres} onChosen={set("genres")} />
        <Boxes
          legend="Décennie"
          choices={facets.decades}
          chosen={filters.decades}
          onChosen={set("decades")}
        />
        <Boxes
          legend="Format"
          choices={facets.formats}
          chosen={filters.formats}
          onChosen={set("formats")}
        />
        <Boxes
          legend="Qualité"
          choices={facets.quality}
          chosen={filters.quality}
          onChosen={set("quality")}
        />
        <Radios<MinBitrate>
          legend="Débit minimal"
          name="filter-bitrate"
          choices={facets.minBitrate}
          chosen={filters.minBitrate}
          onChosen={set("minBitrate")}
        />
        <Boxes
          legend="Durée"
          choices={facets.durations}
          chosen={filters.durations}
          onChosen={set("durations")}
        />
        <Radios<Recent>
          legend="Ajoutés"
          name="filter-recent"
          choices={facets.recent}
          chosen={filters.recent}
          onChosen={set("recent")}
        />
        <fieldset className="filter-group">
          <legend>À compléter</legend>
          <ul>
            <li>
              <label>
                <input
                  type="checkbox"
                  checked={filters.noCover}
                  onChange={(event) => {
                    set("noCover")(event.target.checked);
                  }}
                />{" "}
                Sans pochette dans les tags{" "}
                <span className="count">{formatNumber(facets.noCover)}</span>
              </label>
            </li>
            <li>
              <label>
                <input
                  type="checkbox"
                  checked={filters.incomplete}
                  onChange={(event) => {
                    set("incomplete")(event.target.checked);
                  }}
                />{" "}
                Tags incomplets (artiste, album, année, n°){" "}
                <span className="count">{formatNumber(facets.incomplete)}</span>
              </label>
            </li>
            <li>
              <label>
                <input
                  type="checkbox"
                  checked={filters.noGain}
                  onChange={(event) => {
                    set("noGain")(event.target.checked);
                  }}
                />{" "}
                Sans ReplayGain (volume à analyser){" "}
                <span className="count">{formatNumber(facets.noGain)}</span>
              </label>
            </li>
          </ul>
        </fieldset>
      </div>
    </div>
  );
}
