import { randomUUID } from "node:crypto";

import { faker } from "@faker-js/faker";
import { DEFAULT_RATING_MAX } from "@repo/contract/field/select-options";
import type { JsonValue } from "@repo/contract/value/value-schema";

import type { FieldRow } from "../field/field-dto.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const NUMBER_MAX = 10_000;
const INTEGER_TYPE = /\b(?:small|big)?int(?:eger|[248])?\b|serial/u;
const NUMERIC_PRECISION = /numeric\((?<precision>\d+)\s*,\s*(?<scale>\d+)\)/u;
const TEXT_LENGTH = /(?:char(?:acter)?(?: varying)?|varchar|bpchar)\((?<length>\d+)\)/u;

/** What the run knows beyond the field: a reference's existing records, a key's next number. */
export interface SeedContext {
  /** Each run's, so two runs' unique text doesn't collide. */
  nonce: string;
  /** The ids each reference may point at: the first records of its target. */
  referenceIds: ReadonlyMap<string, readonly string[]>;
  /** A numeric key's first free value, after the largest there. */
  nextKey: ReadonlyMap<string, number>;
}

export type SeedField = Pick<FieldRow, "config" | "id" | "slug" | "sourceType" | "type"> & {
  isKey: boolean;
};

const pick = <T>(items: readonly T[]) =>
  items[faker.number.int({ max: Math.max(0, items.length - 1), min: 0 })] ?? null;

const lengthCap = (field: SeedField) => {
  const length = TEXT_LENGTH.exec(field.sourceType)?.groups?.length;

  return length === undefined ? null : Number(length);
};

const capped = (field: SeedField, text: string) => {
  const cap = lengthCap(field);

  return cap === null ? text : text.slice(0, cap);
};

const TEXT_BY_NAME: readonly [RegExp, () => string][] = [
  [/first_?name/u, () => faker.person.firstName()],
  [/last_?name|surname/u, () => faker.person.lastName()],
  [/company|organi[sz]ation|account|employer/u, () => faker.company.name()],
  [/city|town/u, () => faker.location.city()],
  [/country/u, () => faker.location.country()],
  [/state|region|province/u, () => faker.location.state()],
  [/street|address/u, () => faker.location.streetAddress()],
  [/zip|postal|postcode/u, () => faker.location.zipCode()],
  [/industry|sector/u, () => faker.commerce.department()],
  [/job|role|position/u, () => faker.person.jobTitle()],
  [/title|subject|headline/u, () => faker.lorem.sentence({ max: 6, min: 2 }).replace(/\.$/u, "")],
  [/name/u, () => faker.person.fullName()],
  [/description|note|bio|summary|comment|body/u, () => faker.lorem.sentence()],
  [/domain|website|url/u, () => faker.internet.domainName()],
  [/color|colour/u, () => faker.color.human()],
  [/code|sku|ref/u, () => faker.string.alphanumeric({ casing: "upper", length: 8 })],
];

const textFor = (field: SeedField) => {
  const name = field.slug.toLowerCase();
  const fake = TEXT_BY_NAME.find(([pattern]) => pattern.test(name))?.[1];

  return fake ? fake() : faker.lorem.words({ max: 3, min: 1 });
};

const numberFor = (field: SeedField, decimals: number) => {
  const numeric = NUMERIC_PRECISION.exec(field.sourceType)?.groups;
  const whole = numeric ? Number(numeric.precision) - Number(numeric.scale) : null;
  const max = whole === null ? NUMBER_MAX : Math.min(NUMBER_MAX, 10 ** whole - 1);

  if (INTEGER_TYPE.test(field.sourceType) || numeric?.scale === "0") {
    return faker.number.int({ max, min: 0 });
  }

  const scale = numeric ? Math.min(decimals, Number(numeric.scale)) : decimals;

  return faker.number.float({ fractionDigits: scale, max, min: 0 });
};

const dayIn = (from: number, to: number) =>
  faker.date.between({ from: Date.now() + from * DAY_MS, to: Date.now() + to * DAY_MS });

const optionValues = (field: SeedField) =>
  (field.config.options ?? []).map((option) => option.value);

const keyValue = (field: SeedField, context: SeedContext, index: number) => {
  const next = context.nextKey.get(field.id);

  if (next !== undefined) {
    return next + index;
  }

  return field.sourceType === "uuid"
    ? randomUUID()
    : capped(field, `seed-${context.nonce}-${index}`);
};

const generated = (field: SeedField, context: SeedContext, index: number) => {
  switch (field.type) {
    case "text": {
      return capped(field, textFor(field));
    }

    case "long_text": {
      return faker.lorem.paragraph();
    }

    case "email": {
      return capped(
        field,
        `${faker.internet
          .username()
          .toLowerCase()
          .replaceAll(/[^a-z0-9._-]/gu, "")}.${context.nonce}${index}@example.com`,
      );
    }

    case "phone": {
      return faker.phone.number({ style: "international" });
    }

    case "url": {
      return `https://${faker.internet.domainName()}`;
    }

    case "number": {
      return numberFor(field, 2);
    }

    case "currency": {
      return numberFor(field, 2);
    }

    case "rating": {
      return faker.number.int({ max: field.config.max ?? DEFAULT_RATING_MAX, min: 1 });
    }

    case "checkbox": {
      return faker.datatype.boolean();
    }

    case "date": {
      return dayIn(-730, 365).toISOString().slice(0, 10);
    }

    case "timestamp": {
      return dayIn(-730, 0).toISOString();
    }

    case "select": {
      return pick(optionValues(field));
    }

    case "multi_select": {
      const options = optionValues(field);

      return options.length === 0
        ? null
        : faker.helpers.arrayElements(options, { max: Math.min(3, options.length), min: 1 });
    }

    case "record_reference": {
      return pick(context.referenceIds.get(field.id) ?? []);
    }

    case "json": {
      return { label: faker.lorem.word(), score: faker.number.int({ max: 100, min: 0 }) };
    }

    default: {
      return null;
    }
  }
};

/** A value fitting the field, or null when it can't make one (a select with no options). */
export const seedValueFor = (field: SeedField, context: SeedContext, index: number) =>
  (field.isKey
    ? keyValue(field, context, index)
    : generated(field, context, index)) satisfies JsonValue | null;
