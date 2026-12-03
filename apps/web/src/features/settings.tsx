import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  Field,
  PageTitle,
  QueryError,
  Spinner,
  useToast,
} from "../components/ui";
import {
  api,
  type Membership,
  type Organization,
  type Tag,
  type User,
} from "../lib/api";
import { sessionKey, useSession } from "../lib/session";
import { useTags } from "./tickets";
import { orgsKey, scope, useWorkspace, workspaceForm } from "./workspace";

export function SettingsPage() {
  const { organization, role, canManage } = useWorkspace();
  return (
    <>
      <PageTitle
        title="Workspace settings"
        description="Review workspace details and manage ticket tags."
      />
      <div className="content-stack">
        <WorkspaceSettings
          organization={organization}
          editable={role === "OWNER" || role === "ADMIN"}
        />
        {canManage && <Tags />}
      </div>
    </>
  );
}

function WorkspaceSettings({
  organization,
  editable,
}: {
  organization: Organization;
  editable: boolean;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm<z.infer<typeof workspaceForm>>({
    resolver: zodResolver(workspaceForm),
    defaultValues: organization,
  });
  const save = useMutation({
    mutationFn: (input: z.infer<typeof workspaceForm>) =>
      api.settings(organization.id, input),
    onSuccess: (updated) => {
      client.setQueryData<Membership[]>(orgsKey, (items) =>
        items?.map((item) =>
          item.organization.id === updated.id
            ? { ...item, organization: updated }
            : item,
        ),
      );
      form.reset(updated);
      toast("Workspace settings saved.");
    },
  });
  return (
    <section className="card detail-card">
      <h2>General</h2>
      <form
        className="form-stack"
        noValidate
        onSubmit={form.handleSubmit(({ name, timeZone }) => {
          if (editable) save.mutate({ name, timeZone });
        })}
      >
        <div className="form-grid">
          <Field
            label="Workspace name"
            error={form.formState.errors.name?.message}
          >
            <input readOnly={!editable} {...form.register("name")} />
          </Field>
          <Field
            label="Time zone"
            error={form.formState.errors.timeZone?.message}
          >
            <input readOnly={!editable} {...form.register("timeZone")} />
          </Field>
        </div>
        {save.isError && <QueryError error={save.error} />}
        {editable && (
          <button
            className="button primary self-start"
            disabled={save.isPending || !form.formState.isDirty}
          >
            Save settings
          </button>
        )}
      </form>
    </section>
  );
}

const tagSchema = z.object({
  name: z.string().trim().min(1, "Enter a tag name.").max(50),
});
function Tags() {
  const { organization } = useWorkspace();
  const tags = useTags(organization.id);
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm<z.infer<typeof tagSchema>>({
    resolver: zodResolver(tagSchema),
  });
  const add = useMutation({
    mutationFn: ({ name }: z.infer<typeof tagSchema>) =>
      api.addTag(organization.id, name),
    onSuccess: async () => {
      form.reset({ name: "" });
      await client.invalidateQueries({ queryKey: scope(organization.id) });
      toast("Tag added.");
    },
  });
  return (
    <section className="card detail-card">
      <h2>Ticket tags</h2>
      <form
        className="inline-form"
        noValidate
        onSubmit={form.handleSubmit((input) => add.mutate(input))}
      >
        <Field label="New tag" error={form.formState.errors.name?.message}>
          <input placeholder="e.g. Billing" {...form.register("name")} />
        </Field>
        <button className="button secondary" disabled={add.isPending}>
          <Plus size={16} />
          Add tag
        </button>
      </form>
      {add.isError && <QueryError error={add.error} />}
      {tags.isPending ? (
        <Spinner label="Loading tags" />
      ) : tags.isError ? (
        <QueryError error={tags.error} retry={() => void tags.refetch()} />
      ) : tags.data.length ? (
        <ul className="tag-list">
          {tags.data.map((tag) => (
            <TagEditor tag={tag} key={tag.id} />
          ))}
        </ul>
      ) : (
        <p className="subtle">No tags yet.</p>
      )}
    </section>
  );
}

function TagEditor({ tag }: { tag: Tag }) {
  const { organization } = useWorkspace();
  const form = useForm<z.infer<typeof tagSchema>>({
    resolver: zodResolver(tagSchema),
    defaultValues: { name: tag.name },
  });
  const client = useQueryClient();
  const toast = useToast();
  const change = useMutation({
    mutationFn: async (name: string | null) => {
      if (name === null) {
        await api.deleteTag(organization.id, tag.id);
        return null;
      }
      return api.renameTag(organization.id, tag.id, name);
    },
    onSuccess: async (updated) => {
      if (updated) form.reset({ name: updated.name });
      await client.invalidateQueries({ queryKey: scope(organization.id) });
      toast(updated ? "Tag renamed." : "Tag removed.");
    },
  });
  return (
    <li>
      <form
        className="inline-form"
        noValidate
        onSubmit={form.handleSubmit(({ name }) => change.mutate(name))}
      >
        <input
          aria-label={`Name for tag ${tag.name}`}
          {...form.register("name")}
        />
        <button
          className="button secondary"
          disabled={!form.formState.isDirty || change.isPending}
        >
          Rename
        </button>
        <button
          type="button"
          className="icon-button danger"
          aria-label={`Delete tag ${tag.name}`}
          disabled={change.isPending}
          onClick={() => {
            if (
              window.confirm(
                `Delete tag “${tag.name}” and remove it from tickets?`,
              )
            )
              change.mutate(null);
          }}
        >
          <Trash2 size={16} />
        </button>
      </form>
      {form.formState.errors.name?.message && (
        <p className="field-error">{form.formState.errors.name.message}</p>
      )}
      {change.isError && <QueryError error={change.error} />}
    </li>
  );
}

const profileSchema = z.object({
  displayName: z.string().trim().min(1, "Enter your name.").max(100),
});
export function Profile() {
  const session = useSession();
  return (
    <>
      <PageTitle
        title="Your profile"
        description="Update how your name appears to teammates."
      />
      {session.data && <ProfileForm user={session.data} />}
    </>
  );
}
function ProfileForm({ user }: { user: User }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: { displayName: user.displayName },
  });
  const save = useMutation({
    mutationFn: ({ displayName }: z.infer<typeof profileSchema>) =>
      api.saveProfile(displayName),
    onSuccess: (updated) => {
      client.setQueryData(sessionKey, updated);
      void client.invalidateQueries({ queryKey: ["org"] });
      form.reset({ displayName: updated.displayName });
      toast("Profile saved.");
    },
  });
  return (
    <form
      className="card edit-card form-stack"
      noValidate
      onSubmit={form.handleSubmit((input) => save.mutate(input))}
    >
      <Field
        label="Display name"
        error={form.formState.errors.displayName?.message}
      >
        <input autoComplete="name" {...form.register("displayName")} />
      </Field>
      <Field label="Email address">
        <input type="email" value={user.email} readOnly />
      </Field>
      {save.isError && <QueryError error={save.error} />}
      <button
        className="button primary self-start"
        disabled={save.isPending || !form.formState.isDirty}
      >
        Save profile
      </button>
    </form>
  );
}
