"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";
import { formatCount } from "@repo/contract/text";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { isPlace } from "@repo/ui/lib/map-area";
import { lazy, useMemo, useState } from "react";

import { DotsFrame, FieldPicker } from "./dots-frame.tsx";
import { canColor, colorFieldOf, numberOf, paintOf } from "./dots.ts";
import type { mapOptions } from "./manifest.ts";
import { DOT_SIZE_TYPES } from "./manifest.ts";
import { useViewDots } from "./use-view-dots.ts";

type MapViewProps = ViewTypeProps<typeof mapOptions>;

const DotMap = lazy(async () => {
  const charts = await import("@repo/ui/components/charts/dot-map");

  return { default: charts.DotMap };
});

const isNumber = (field: Field) => field.type === "number" && isVisibleField(field);

const RecordMap = ({
  fields,
  Header,
  latitude,
  longitude,
  object,
  onOptionsChange,
  options,
  query,
}: MapViewProps & { latitude: Field; longitude: Field }) => {
  const sizeField = fields.find((field) => field.id === options?.sizeBy) ?? null;
  const colorField = colorFieldOf(fields, options?.colorBy);

  const view = useViewDots({
    cardFields: [colorField, sizeField].filter((field) => field !== null),
    drawnFields: [latitude, longitude],
    object,
    objectFields: fields,
    query: sizeField ? { ...query, sorts: [{ direction: "desc", field: sizeField.id }] } : query,
  });

  const { handleOpen, records, titleOf } = view;

  const dots = useMemo(() => {
    const paint = paintOf(colorField);

    return records.flatMap((record) => {
      const place = {
        latitude: numberOf(record.values[latitude.id]),
        longitude: numberOf(record.values[longitude.id]),
      };

      if (place.latitude === null || place.longitude === null) {
        return [];
      }

      const at = { latitude: place.latitude, longitude: place.longitude };

      return isPlace(at)
        ? [
            {
              ...at,
              ...paint(record),
              id: record.id,
              label: titleOf(record),
              size: sizeField ? numberOf(record.values[sizeField.id]) : null,
            },
          ]
        : [];
    });
  }, [colorField, latitude, longitude, records, sizeField, titleOf]);

  const lost = records.length - dots.length;
  const noun = object.labelPlural.toLowerCase();

  return (
    <>
      <Header>
        <FieldPicker
          fields={fields.filter(canColor)}
          label="Color"
          value={colorField?.id}
          onPick={(colorBy) => {
            onOptionsChange({
              ...options,
              colorBy,
              latitude: latitude.id,
              longitude: longitude.id,
            });
          }}
        />
        <FieldPicker
          fields={fields.filter(
            (field) =>
              DOT_SIZE_TYPES.includes(field.type) &&
              isVisibleField(field) &&
              field !== latitude &&
              field !== longitude,
          )}
          label="Size"
          none="All the same"
          value={sizeField?.id}
          onPick={(sizeBy) => {
            onOptionsChange({ ...options, latitude: latitude.id, longitude: longitude.id, sizeBy });
          }}
        />
      </Header>
      <DotsFrame
        colorField={colorField}
        dots={dots}
        missing={
          lost > 0 ? `${formatCount(lost)} without a valid place aren't on the map.` : undefined
        }
        noun={noun}
        object={object}
        view={view}
      >
        {(room) => (
          <DotMap
            {...room}
            ariaLabel={`${object.labelPlural} on a map`}
            describe={view.describe}
            dots={dots}
            sized={sizeField !== null}
            onOpen={handleOpen}
          />
        )}
      </DotsFrame>
    </>
  );
};

const MissingPlace = ({
  fields,
  onOptionsChange,
  options,
}: Pick<MapViewProps, "fields" | "onOptionsChange" | "options">) => {
  const [picked, setPicked] = useState<{ latitude?: string; longitude?: string }>({});
  const numbers = fields.filter(isNumber);

  const pick = (part: "latitude" | "longitude") => (fieldId: string | undefined) => {
    const latitude = part === "latitude" ? fieldId : picked.latitude;
    const longitude = part === "longitude" ? fieldId : picked.longitude;

    if (latitude !== undefined && longitude !== undefined) {
      onOptionsChange({ ...options, latitude, longitude });
    } else {
      setPicked({ latitude, longitude });
    }
  };

  return (
    <span className="flex flex-wrap items-center gap-2">
      This map needs a latitude and a longitude.
      <FieldPicker
        fields={numbers}
        label="Latitude"
        value={picked.latitude}
        onPick={pick("latitude")}
      />
      <FieldPicker
        fields={numbers}
        label="Longitude"
        value={picked.longitude}
        onPick={pick("longitude")}
      />
    </span>
  );
};

export const MapView = (props: MapViewProps) => {
  const { fields, options, Original } = props;
  const latitude = fields.find((field) => field.id === options?.latitude);
  const longitude = fields.find((field) => field.id === options?.longitude);

  return latitude && longitude ? (
    <RecordMap {...props} latitude={latitude} longitude={longitude} />
  ) : (
    <Original notice={<MissingPlace {...props} />} />
  );
};
