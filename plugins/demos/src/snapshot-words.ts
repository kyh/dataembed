import cityRequests from "./city-requests/data.json" with { type: "json" };
import { monthStart, yearBefore } from "./days.ts";
import foodRecalls from "./food-recalls/data.json" with { type: "json" };
import powerProjects from "./power-projects/data.json" with { type: "json" };
import spaceLaunches from "./space-launches/data.json" with { type: "json" };
import startupAwards from "./startup-awards/data.json" with { type: "json" };
import worldEconomy from "./world-economy/data.json" with { type: "json" };

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

const MONTH = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

const NEW_YORK_DAY = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "America/New_York",
});

const dayWords = (day: string) => DAY.format(new Date(day));

const spanOf = (values: readonly string[]) => {
  const sorted = values.toSorted();

  return { first: sorted.at(0) ?? "", last: sorted.at(-1) ?? "" };
};

const cityWords = () => {
  const { first, last } = spanOf(cityRequests.requests.map((request) => request.opened_at));

  return {
    first: NEW_YORK_DAY.format(new Date(first)),
    last: NEW_YORK_DAY.format(new Date(last)),
  };
};

const foodWords = () => {
  const { first, last } = spanOf(foodRecalls.recalls.map((recall) => recall.reported_on));

  return { first: dayWords(first), last: dayWords(last) };
};

const powerWords = () => {
  const { last } = spanOf(powerProjects.project_updates.map((update) => update.reported_on));

  return { report: MONTH.format(new Date(last)), year: last.slice(0, 4) };
};

const spaceWords = () => {
  const { last } = spanOf(spaceLaunches.launches.map((launch) => launch.launched_at.slice(0, 10)));
  const yearStart = monthStart(last, 11);
  const [beforeStart, beforeEnd] = [yearBefore(yearStart), yearBefore(last)];

  return {
    beforeEnd,
    beforeEndWords: dayWords(beforeEnd),
    beforeStart,
    beforeStartWords: dayWords(beforeStart),
    first: dayWords(monthStart(last, 35)),
    last,
    lastWords: dayWords(last),
    yearStart,
    yearStartWords: dayWords(yearStart),
  };
};

const startupWords = () => {
  const { first, last } = spanOf(startupAwards.awards.map((award) => award.awarded_on));
  const nextMonth = monthStart(last, -1);

  return {
    first: dayWords(first),
    last: dayWords(last),
    nextMonth,
    nextMonthWords: MONTH.format(new Date(nextMonth)),
  };
};

const worldWords = () => {
  const { last } = spanOf(worldEconomy.country_years.map((row) => row.year));
  const year = Number(last.slice(0, 4));

  return { year: String(year), yearBefore: String(year - 1) };
};

/** What each demo's template says of its records' dates, read from the records themselves. */
export const SNAPSHOT_WORDS = {
  "city-requests": cityWords(),
  "food-recalls": foodWords(),
  "power-projects": powerWords(),
  "space-launches": spaceWords(),
  "startup-awards": startupWords(),
  "world-economy": worldWords(),
} satisfies Record<string, Record<string, string>>;

/** A template's text with each `{{word}}` filled in. */
export const filled = (text: string, words: Readonly<Record<string, string>>) =>
  text.replaceAll(/\{\{(?<name>\w+)\}\}/gu, (_whole, name: string) => {
    const word = words[name];

    if (word === undefined) {
      throw new Error(`A demo's template names {{${name}}}, which its records don't give`);
    }

    return word;
  });
