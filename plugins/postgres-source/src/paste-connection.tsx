"use client";

import { useId, useState } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";

import type { ConnectionFill } from "./connection-string";
import { parseConnectionString } from "./connection-string";

const FIELD_NAMES = [
  ["host", "host"],
  ["port", "port"],
  ["database", "database"],
  ["username", "user"],
  ["password", "password"],
  ["sslMode", "encryption"],
] as const satisfies readonly (readonly [keyof ConnectionFill, string])[];

const READABLE = "a postgres:// URL, a DATABASE_URL= line or a psql command";

type Reading = { kind: "filled"; names: string } | { kind: "none" } | { kind: "unreadable" };

const namesOf = (fill: ConnectionFill) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(
    FIELD_NAMES.flatMap(([field, name]) => (Object.hasOwn(fill, field) ? [name] : [])),
  );

/**
 * Reads a connection string as it's pasted, or on Enter, into the fields below. It never keeps what
 * it read: the box empties, so a password in it doesn't stay on screen.
 */
export const PasteConnection = ({
  disabled,
  onFill,
}: {
  disabled: boolean;
  onFill: (fill: ConnectionFill) => void;
}) => {
  const id = useId();
  const [text, setText] = useState("");
  const [reading, setReading] = useState<Reading>({ kind: "none" });

  const read = (pasted: string) => {
    const fill = parseConnectionString(pasted);

    if (fill === null) {
      setReading({ kind: "unreadable" });

      return false;
    }

    onFill(fill);
    setText("");
    setReading({ kind: "filled", names: namesOf(fill) });

    return true;
  };

  return (
    <Field data-invalid={reading.kind === "unreadable"} className="gap-1">
      <FieldLabel htmlFor={id}>Connection string (optional)</FieldLabel>
      <Input
        id={id}
        value={text}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        placeholder="postgres://user:password@host:5432/database"
        aria-invalid={reading.kind === "unreadable"}
        aria-describedby={`${id}-note`}
        className="font-mono text-xs md:text-xs"
        onChange={(event) => {
          setText(event.target.value);
          setReading({ kind: "none" });
        }}
        onPaste={(event) => {
          if (read(event.clipboardData.getData("text"))) {
            event.preventDefault();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            read(text);
          }
        }}
      />
      {reading.kind === "unreadable" ? (
        <FieldError id={`${id}-note`}>
          That isn&apos;t one we can read: paste {READABLE}.
        </FieldError>
      ) : (
        <FieldDescription id={`${id}-note`}>
          {reading.kind === "filled"
            ? `Filled the ${reading.names} below. Check them, then test the connection.`
            : `Paste ${READABLE} to fill the fields below.`}
        </FieldDescription>
      )}
    </Field>
  );
};
