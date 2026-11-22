"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ForeignKeyAction,
  TableConstraint,
  TableIndex,
  TablePolicy,
  TableStructure,
  TableTrigger,
} from "@repo/contract/object/structure-schema";
import { objectSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { ReadFallback } from "@/components/app/read-fallback";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import {
  AddConstraintButton,
  AddIndexButton,
  RenameTableButton,
} from "@/components/schema/alter-dialogs";
import { AlterButton, useMayAlter } from "@/components/schema/schema-alter";
import { Flag } from "@/components/settings/flag";
import { orpc } from "@/orpc/client";

const CONSTRAINT_LABELS = {
  check: "Check",
  exclusion: "Exclusion",
  foreign_key: "Foreign key",
  primary_key: "Primary key",
  unique: "Unique",
} as const satisfies Record<TableConstraint["type"], string>;

const ACTION_LABELS = {
  cascade: "cascade",
  no_action: "no action",
  restrict: "restrict",
  set_default: "set default",
  set_null: "set null",
} as const satisfies Record<ForeignKeyAction, string>;

const TIMING_LABELS = {
  after: "After",
  before: "Before",
  instead_of: "Instead of",
} as const satisfies Record<TableTrigger["timing"], string>;

const Code = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-xs [overflow-wrap:anywhere]">{children}</code>
);

const Part = ({
  action = null,
  children,
  count,
  empty,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  count: number;
  empty: string;
  title: string;
}) => (
  <section className="flex min-w-0 flex-col gap-2">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <h4 className="text-sm font-semibold">
        {title}
        <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{count}</span>
      </h4>
      {action}
    </div>
    {count === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : children}
  </section>
);

const Rows = ({ children }: { children: ReactNode }) => (
  <ul className="divide-y rounded-lg border text-sm">{children}</ul>
);

const Row = ({ children }: { children: ReactNode }) => (
  <li className="flex min-w-0 flex-col gap-1 px-3 py-2">{children}</li>
);

const RowHead = ({
  action = null,
  children,
  name,
}: {
  action?: ReactNode;
  children?: ReactNode;
  name: string;
}) => (
  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
    <span className="font-mono text-xs font-medium [overflow-wrap:anywhere]">{name}</span>
    {children}
    {action === null ? null : <span className="ml-auto">{action}</span>}
  </div>
);

const list = (items: readonly string[]) => items.join(", ");

const IndexRow = ({ action, index }: { action: ReactNode; index: TableIndex }) => (
  <Row>
    <RowHead name={index.name} action={action}>
      {index.primary ? <Flag>Primary key</Flag> : null}
      {index.unique && !index.primary ? <Flag>Unique</Flag> : null}
      {index.predicate === null ? null : <Flag>Partial</Flag>}
      <Flag>{index.method}</Flag>
    </RowHead>
    <p className="text-muted-foreground">
      On <Code>{list(index.columns)}</Code>
      {index.include.length > 0 ? (
        <>
          {" "}
          including <Code>{list(index.include)}</Code>
        </>
      ) : null}
      {index.predicate === null ? null : (
        <>
          {" "}
          where <Code>{index.predicate}</Code>
        </>
      )}
    </p>
  </Row>
);

const ForeignKeyTarget = ({
  constraint,
}: {
  constraint: Extract<TableConstraint, { type: "foreign_key" }>;
}) => {
  const workspace = useWorkspaceSlug();
  const { references } = constraint;
  const target = `${references.schema}.${references.table}`;

  return (
    <p className="text-muted-foreground">
      <Code>{list(constraint.columns)}</Code> references{" "}
      {references.object === null ? (
        <Code>{target}</Code>
      ) : (
        <Link
          href={objectSettingsHref(workspace, references.object)}
          className="text-foreground underline-offset-2 hover:underline"
        >
          <Code>{target}</Code>
        </Link>
      )}{" "}
      (<Code>{list(references.columns)}</Code>) · on update {ACTION_LABELS[constraint.onUpdate]}, on
      delete {ACTION_LABELS[constraint.onDelete]}
    </p>
  );
};

const ConstraintDetail = ({ constraint }: { constraint: TableConstraint }) => {
  switch (constraint.type) {
    case "primary_key":
    case "unique": {
      return (
        <p className="text-muted-foreground">
          On <Code>{list(constraint.columns)}</Code>
        </p>
      );
    }

    case "foreign_key": {
      return <ForeignKeyTarget constraint={constraint} />;
    }

    case "check": {
      return <Code>{constraint.expression}</Code>;
    }

    case "exclusion": {
      return <Code>{constraint.definition}</Code>;
    }

    default: {
      return constraint satisfies never;
    }
  }
};

const ConstraintRow = ({
  action,
  constraint,
}: {
  action: ReactNode;
  constraint: TableConstraint;
}) => (
  <Row>
    <RowHead name={constraint.name} action={action}>
      <Flag>{CONSTRAINT_LABELS[constraint.type]}</Flag>
    </RowHead>
    <ConstraintDetail constraint={constraint} />
  </Row>
);

const TriggerRow = ({ action, trigger }: { action: ReactNode; trigger: TableTrigger }) => (
  <Row>
    <RowHead name={trigger.name} action={action}>
      {trigger.enabled ? null : <Flag tone="warn">Disabled</Flag>}
    </RowHead>
    <p className="text-muted-foreground">
      {TIMING_LABELS[trigger.timing]} {trigger.events.join(" or ").toUpperCase()}, for each{" "}
      {trigger.level}: runs <Code>{trigger.function}()</Code>
    </p>
  </Row>
);

const PolicyRow = ({ policy }: { policy: TablePolicy }) => (
  <Row>
    <RowHead name={policy.name}>
      <Flag>{policy.command === "all" ? "All commands" : policy.command.toUpperCase()}</Flag>
      <Flag>{policy.permissive ? "Permissive" : "Restrictive"}</Flag>
    </RowHead>
    <p className="text-muted-foreground">For {list(policy.roles)}</p>
    {policy.using === null ? null : (
      <p className="text-muted-foreground">
        Using <Code>{policy.using}</Code>
      </p>
    )}
    {policy.withCheck === null ? null : (
      <p className="text-muted-foreground">
        With check <Code>{policy.withCheck}</Code>
      </p>
    )}
  </Row>
);

const securityStatus = ({ enabled, forced }: TableStructure["rowLevelSecurity"]) => {
  if (!enabled) {
    return "Off: every role with access to the table reads all of its rows.";
  }

  return forced
    ? "On, for the table's owner too: rows show only as its policies allow."
    : "On: rows show only as its policies allow, except to the table's owner.";
};

interface Altering {
  attributes: readonly Attribute[];
  object: CrmObject;
}

const tableOf = (object: CrmObject) => `${object.sourceSchema}.${object.sourceTable}`;

const indexAction = ({ object }: Altering, index: TableIndex) =>
  index.primary ? null : (
    <AlterButton
      label="Drop"
      destructive
      object={object}
      ops={[{ name: index.name, op: "dropIndex" }]}
      title={`Drop the index ${index.name}`}
      confirm="Drop index"
      description={`Reads that used it on ${tableOf(object)} go slower; a unique index stops holding its rows to it.`}
    />
  );

const constraintAction = ({ object }: Altering, constraint: TableConstraint) =>
  constraint.type === "primary_key" ? null : (
    <AlterButton
      label="Drop"
      destructive
      object={object}
      ops={[{ name: constraint.name, op: "dropConstraint" }]}
      title={`Drop the constraint ${constraint.name}`}
      confirm="Drop constraint"
      description={`${tableOf(object)} stops holding its rows to it.`}
    />
  );

const triggerAction = ({ object }: Altering, trigger: TableTrigger) => (
  <AlterButton
    label={trigger.enabled ? "Disable" : "Enable"}
    destructive={trigger.enabled}
    object={object}
    ops={[{ enabled: !trigger.enabled, name: trigger.name, op: "setTrigger" }]}
    title={`${trigger.enabled ? "Disable" : "Enable"} the trigger ${trigger.name}`}
    confirm={trigger.enabled ? "Disable trigger" : "Enable trigger"}
    description={
      trigger.enabled
        ? `${trigger.function}() stops running on ${tableOf(object)}'s writes, ours and everyone's.`
        : `${trigger.function}() runs again on ${tableOf(object)}'s writes.`
    }
  />
);

const securityAction = ({ object }: Altering, { enabled }: TableStructure["rowLevelSecurity"]) => (
  <AlterButton
    label={enabled ? "Turn off" : "Turn on"}
    destructive={enabled}
    object={object}
    ops={[{ enabled: !enabled, op: "setRowLevelSecurity" }]}
    title={`Turn row-level security ${enabled ? "off" : "on"}`}
    confirm={enabled ? "Turn off" : "Turn on"}
    description={
      enabled
        ? `Every role with access to ${tableOf(object)} reads and writes all of its rows again, whatever its policies say.`
        : `Rows of ${tableOf(object)} show only as its policies allow, except to its owner: with no policy, other roles, dataembed's included if it isn't the owner, see none.`
    }
  />
);

const TableActions = ({ altering }: { altering: Altering }) => (
  <div className="flex flex-wrap items-center gap-2">
    <RenameTableButton object={altering.object} />
    <AlterButton
      label="Drop table"
      destructive
      object={altering.object}
      ops={[{ op: "dropTable" }]}
      title={`Drop the table ${tableOf(altering.object)}`}
      confirm="Drop table"
      description={`Every row of ${tableOf(altering.object)} is deleted with it, for good. Its object stays, marked missing, until you delete its fields.`}
    />
  </div>
);

const StructureBody = ({
  altering,
  structure,
}: {
  altering: Altering | null;
  structure: TableStructure;
}) => (
  <div className="flex flex-col gap-6">
    {altering ? <TableActions altering={altering} /> : null}
    <Part
      title="Indexes"
      count={structure.indexes.length}
      empty={structure.kind === "view" ? "A view has no indexes." : "No indexes."}
      action={
        altering ? (
          <AddIndexButton attributes={altering.attributes} object={altering.object} />
        ) : null
      }
    >
      <Rows>
        {structure.indexes.map((index) => (
          <IndexRow
            key={index.name}
            index={index}
            action={altering ? indexAction(altering, index) : null}
          />
        ))}
      </Rows>
    </Part>
    <Part
      title="Constraints"
      count={structure.constraints.length}
      empty="No constraints."
      action={
        altering ? (
          <AddConstraintButton attributes={altering.attributes} object={altering.object} />
        ) : null
      }
    >
      <Rows>
        {structure.constraints.map((constraint) => (
          <ConstraintRow
            key={constraint.name}
            constraint={constraint}
            action={altering ? constraintAction(altering, constraint) : null}
          />
        ))}
      </Rows>
    </Part>
    <Part title="Triggers" count={structure.triggers.length} empty="No triggers.">
      <Rows>
        {structure.triggers.map((trigger) => (
          <TriggerRow
            key={trigger.name}
            trigger={trigger}
            action={altering ? triggerAction(altering, trigger) : null}
          />
        ))}
      </Rows>
    </Part>
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold">
          Row-level security
          <Flag tone={structure.rowLevelSecurity.enabled ? "muted" : "warn"}>
            {structure.rowLevelSecurity.enabled ? "On" : "Off"}
          </Flag>
        </h4>
        {altering ? securityAction(altering, structure.rowLevelSecurity) : null}
      </div>
      <p className="text-sm text-muted-foreground">{securityStatus(structure.rowLevelSecurity)}</p>
      {structure.rowLevelSecurity.policies.length > 0 ? (
        <Rows>
          {structure.rowLevelSecurity.policies.map((policy) => (
            <PolicyRow key={policy.name} policy={policy} />
          ))}
        </Rows>
      ) : null}
    </section>
    <Part title="Enums" count={structure.enums.length} empty="No field holds an enum.">
      <Rows>
        {structure.enums.map((column) => (
          <Row key={column.column}>
            <RowHead name={column.column}>
              <Flag>{column.type}</Flag>
            </RowHead>
            <p className="flex flex-wrap gap-1">
              {column.values.map((value) => (
                <span key={value} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
                  {value}
                </span>
              ))}
            </p>
          </Row>
        ))}
      </Rows>
    </Part>
  </div>
);

const StructureSkeleton = () => (
  <div className="flex flex-col gap-3" aria-hidden>
    <Skeleton className="h-5 w-24" />
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-5 w-28" />
    <Skeleton className="h-24 w-full" />
  </div>
);

/** The table as its database defines it, read live: never for a table already known gone. */
export const ObjectStructure = ({
  attributes,
  object,
}: {
  attributes: readonly Attribute[];
  object: CrmObject;
}) => {
  const workspace = useWorkspaceSlug();
  const mayAlter = useMayAlter(object);

  const structure = readStateOf(
    useQuery(
      orpc.objects.structure.queryOptions({
        enabled: !object.missing,
        input: { object: object.slug, workspace },
      }),
    ),
  );

  return (
    <section aria-labelledby="object-structure" className="flex min-w-0 flex-col gap-4">
      <div>
        <h3 id="object-structure" className="text-sm font-semibold">
          Structure
        </h3>
        <p className="text-xs text-muted-foreground">
          How the database defines {object.sourceSchema}.{object.sourceTable}, read from it now.
        </p>
      </div>
      {object.missing ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          The table is gone from its database, so there is no structure to read until a sync finds
          it again.
        </p>
      ) : null}
      {!object.missing && structure.kind === "ready" ? (
        <StructureBody
          structure={structure.data}
          altering={mayAlter && structure.data.kind !== "view" ? { attributes, object } : null}
        />
      ) : null}
      {!object.missing && structure.kind !== "ready" ? (
        <ReadFallback read={structure} loading={<StructureSkeleton />} />
      ) : null}
    </section>
  );
};
