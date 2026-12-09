"use client";

import type { Scope } from "@repo/contract/access";
import { SCOPE_INFOS, scopeInfo } from "@repo/contract/access";
import type {
  WorkspacePluginDetail,
  WorkspacePluginSummary,
  WorkspaceSkill,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  MAX_WORKSPACE_SKILL_BODY,
  MAX_WORKSPACE_SKILL_DESCRIPTION,
  workspacePluginCopyOf,
  workspacePluginManifestSchema,
  workspaceSkillSchema,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { orpc } from "#/orpc/client.ts";

const SKILLS_PLUGIN_ID = "ws-skills";

const manifestOf = (plugin: WorkspacePluginDetail | null, skills: readonly WorkspaceSkill[]) =>
  plugin === null
    ? {
        description: "Procedures the copilot and connected agents follow, one task each.",
        icon: "list-checks",
        id: SKILLS_PLUGIN_ID,
        name: "Skills",
        skills: [...skills],
      }
    : { ...workspacePluginCopyOf(plugin, plugin), skills: [...skills] };

const SCOPE_OPTIONS = SCOPE_INFOS.map(({ id, label }) => ({ label, value: id }));

const skillId = contractRule(
  workspaceSkillSchema.shape.id,
  "Lowercase letters, digits and hyphens, starting with a letter.",
);

const skillDescription = contractRule(
  workspaceSkillSchema.shape.description,
  `Say when to use it, in one line of at most ${MAX_WORKSPACE_SKILL_DESCRIPTION} characters.`,
);

const skillBody = contractRule(
  workspaceSkillSchema.shape.body,
  `Write its steps, in at most ${MAX_WORKSPACE_SKILL_BODY.toLocaleString()} characters.`,
);

interface SkillDraft {
  body: string;
  description: string;
  id: string;
  scope: Scope | null;
}

const NO_SKILL: SkillDraft = { body: "", description: "", id: "", scope: "write" };

interface SkillDialogProps {
  editing: WorkspaceSkill | null;
  onOpenChange: (open: boolean) => void;
  onSave: (skill: WorkspaceSkill) => Promise<void>;
  open: boolean;
  taken: readonly string[];
}

const SkillDialog = ({ editing, onOpenChange, onSave, open, taken }: SkillDialogProps) => {
  const save = useMutation({
    meta: { errorToast: false },
    mutationFn: onSave,
    onSuccess: () => {
      onOpenChange(false);
    },
  });

  const busy = save.isPending;

  const form = useAppForm({
    defaultValues: editing ?? NO_SKILL,
    onSubmit: ({ value }) => {
      save.mutate({
        body: value.body.trim(),
        description: value.description.trim(),
        id: value.id.trim(),
        scope: value.scope ?? "write",
      });
    },
  });

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      onClose={() => {
        form.reset();
        save.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title={editing === null ? "New skill" : `Edit ${editing.id}`}
      description="Agents see its name and when to use it, and load its steps only when a task needs them."
      submit={
        <form.Subscribe
          selector={(state) =>
            state.values.id.trim() !== "" &&
            state.values.description.trim() !== "" &&
            state.values.body.trim() !== "" &&
            !taken.includes(state.values.id.trim())
          }
        >
          {(filled) => (
            <Button type="submit" disabled={!filled} loading={busy}>
              Save skill
            </Button>
          )}
        </form.Subscribe>
      }
    >
      <FieldGroup>
        <form.AppField name="id" validators={{ onChange: skillId }}>
          {(field) => (
            <field.TextField
              label="Name"
              maxLength={48}
              placeholder="weekly-review"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
            />
          )}
        </form.AppField>
        <form.AppField name="description" validators={{ onChange: skillDescription }}>
          {(field) => (
            <field.TextField
              label="When to use it"
              maxLength={MAX_WORKSPACE_SKILL_DESCRIPTION}
              placeholder="Review last week's deals: what moved, what's stuck. Use when someone asks how the week went."
              disabled={busy}
            />
          )}
        </form.AppField>
        <form.AppField name="body" validators={{ onChange: skillBody }}>
          {(field) => (
            <field.TextareaField
              label="Steps"
              maxLength={MAX_WORKSPACE_SKILL_BODY}
              placeholder={
                "1. List the deals updated in the last 7 days with records_list.\n2. Group them by stage with records_aggregate.\n3. Report a table, linking each deal."
              }
              description="Markdown. Name the tools to call and what to report."
              textareaClassName="min-h-40 resize-y font-mono text-xs"
              disabled={busy}
            />
          )}
        </form.AppField>
        <form.AppField name="scope">
          {(field) => (
            <field.SelectField
              label="Needs"
              description="The least scope its steps call tools with. A read-only key doesn't get a write skill."
              options={SCOPE_OPTIONS}
              disabled={busy}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => taken.includes(state.values.id.trim())}>
          {(clash) => (clash ? <FieldError>Another skill here has that name.</FieldError> : null)}
        </form.Subscribe>
        {save.error ? <FieldError>{save.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};

const VERSION_NOTES = {
  built_in: null,
  everyone: "Everyone's: every member's agents get these.",
  mine: "Only your agents get these until an owner or admin saves them for everyone.",
  mine_over_everyone: "Your agents get your version; everyone else's get everyone's.",
} as const satisfies Record<WorkspacePluginSummary["version"], string | null>;

const OwnSkills = ({ plugin }: { plugin: WorkspacePluginDetail | null }) => {
  const skills = plugin?.skills ?? [];
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayWrite = useMayCall(["plugins", "create"]);
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);
  const [dialog, setDialog] = useState<{ editing: WorkspaceSkill | null } | null>(null);

  const onWritten =
    (what: string) =>
    ({ activityIds }: { activityIds: readonly string[] }) => {
      offerUndo(what, activityIds);
    };

  const create = useMutation(orpc.plugins.create.mutationOptions({ meta: { errorToast: false } }));

  const update = useMutation(orpc.plugins.update.mutationOptions({ meta: { errorToast: false } }));

  const remove = useMutation(orpc.plugins.update.mutationOptions());

  const share = useMutation(
    orpc.plugins.saveForEveryone.mutationOptions({
      onSuccess: onWritten("Skills saved for everyone"),
    }),
  );

  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({ onSuccess: onWritten("Skills reset") }),
  );

  const write = async (next: readonly WorkspaceSkill[], what: string) => {
    const input = { manifest: manifestOf(plugin, next), workspace };

    const written =
      plugin === null ? await create.mutateAsync(input) : await update.mutateAsync(input);

    offerUndo(what, written.activityIds);
  };

  const version = plugin?.version ?? null;
  const mine = version === "mine" || version === "mine_over_everyone";
  const ref = { pluginId: SKILLS_PLUGIN_ID, workspace };
  const pending = [create, update, remove, share, reset].some(({ isPending }) => isPending);
  const editing = dialog?.editing ?? null;

  const keepsPlugin =
    skills.length > 1 || workspacePluginManifestSchema.safeParse(manifestOf(plugin, [])).success;

  return (
    <div className="flex flex-col gap-3">
      {skills.length === 0 ? null : (
        <ul className="flex flex-col divide-y rounded-md border">
          {skills.map((skill) => (
            <li key={skill.id} className="flex items-start gap-3 px-3 py-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm">{skill.id}</span>
                  <Badge variant="outline">{scopeInfo(skill.scope).label}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">{skill.description}</p>
              </div>
              {mayWrite ? (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      setDialog({ editing: skill });
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending || (!keepsPlugin && version !== "mine")}
                    title={
                      !keepsPlugin && version !== "mine"
                        ? "The last skill goes with the Skills plugin: delete it in Plugins"
                        : undefined
                    }
                    onClick={() => {
                      const manifest = manifestOf(
                        plugin,
                        skills.filter(({ id }) => id !== skill.id),
                      );

                      if (keepsPlugin) {
                        remove.mutate(
                          { manifest, workspace },
                          { onSuccess: onWritten(`${skill.id} removed`) },
                        );
                      } else {
                        reset.mutate(ref);
                      }
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {mayWrite ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setDialog({ editing: null });
            }}
          >
            <PlusIcon />
            New skill
          </Button>
        ) : null}
        <span className="flex-1" />
        {mine ? (
          <JustMeChip
            label={version === "mine" ? "Just me" : "Mine over everyone's"}
            pending={pending}
            onReset={() => {
              reset.mutate(ref);
            }}
            onSaveForEveryone={
              mayShare
                ? () => {
                    share.mutate(ref);
                  }
                : undefined
            }
          />
        ) : null}
      </div>
      {version === null || VERSION_NOTES[version] === null ? null : (
        <p className="text-xs text-muted-foreground">{VERSION_NOTES[version]}</p>
      )}
      <SkillDialog
        key={editing?.id ?? "new"}
        editing={editing}
        open={dialog !== null}
        taken={skills.flatMap(({ id }) => (id === editing?.id ? [] : [id]))}
        onOpenChange={(open) => {
          if (!open) {
            setDialog(null);
          }
        }}
        onSave={async (skill) => {
          const next =
            editing === null
              ? [...skills, skill]
              : skills.map((held) => (held.id === editing.id ? skill : held));

          await write(next, `${skill.id} saved`);
        }}
      />
    </div>
  );
};

const OwnSkillsOf = ({ plugin }: { plugin: WorkspacePluginSummary }) => {
  const workspace = useWorkspaceSlug();

  const read = readStateOf(
    useQuery(orpc.plugins.get.queryOptions({ input: { pluginId: plugin.id, workspace } })),
  );

  if (read.kind === "loading") {
    return <Skeleton className="h-24" />;
  }

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const { plugin: detail } = read.data;

  return detail.origin === "workspace" ? <OwnSkills plugin={detail} /> : null;
};

/**
 * The workspace's own skills for agents: the `skills` of one workspace plugin, layered like any
 * other, with the skills other workspace plugins add listed beside them.
 */
export const WorkspaceSkills = () => {
  const workspace = useWorkspaceSlug();
  const read = readStateOf(useQuery(orpc.plugins.list.queryOptions({ input: { workspace } })));

  if (read.kind === "loading") {
    return <Skeleton className="h-24" />;
  }

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const workspacePlugins = read.data.plugins.flatMap((plugin) =>
    plugin.origin === "workspace" ? [plugin] : [],
  );

  const plugin = workspacePlugins.find(({ id }) => id === SKILLS_PLUGIN_ID) ?? null;

  const others = workspacePlugins.filter(
    ({ id, skills }) => id !== SKILLS_PLUGIN_ID && skills.length > 0,
  );

  return (
    <div className="flex flex-col gap-3">
      {plugin === null ? <OwnSkills plugin={null} /> : <OwnSkillsOf plugin={plugin} />}
      {others.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          Also from{" "}
          {others.map(({ id, name, skills }, index) => (
            <span key={id}>
              {index > 0 ? ", " : null}
              <Link className="underline" href={pluginSettingsHref(workspace, id)}>
                {name}
              </Link>{" "}
              ({skills.map((skill) => skill.id).join(", ")})
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
};
