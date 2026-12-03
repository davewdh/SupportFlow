import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MailPlus, Trash2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  dateLabel,
  Empty,
  Field,
  initials,
  PageTitle,
  QueryError,
  Spinner,
  titleCase,
  useToast,
} from "../components/ui";
import { api, type Member, type Role } from "../lib/api";
import { useSession } from "../lib/session";
import { useMembers } from "./tickets";
import { orgsKey, scope, useWorkspace } from "./workspace";

const inviteSchema = z.object({
  email: z.email("Enter a valid email address.").max(254),
  role: z.enum(["ADMIN", "MANAGER", "AGENT"]),
});
type TeamAction =
  | { kind: "role"; memberId: string; role: Role }
  | { kind: "remove" | "transfer" | "revoke"; memberId: string };

export function Team() {
  const { organization, role } = useWorkspace();
  const { id } = organization;
  const owner = role === "OWNER";
  const admin = owner || role === "ADMIN";
  const session = useSession();
  const members = useMembers(id);
  const invitations = useQuery({
    queryKey: [...scope(id), "invitations"],
    queryFn: ({ signal }) => api.invitations(id, signal),
    enabled: admin,
  });
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm<z.infer<typeof inviteSchema>>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { role: "AGENT" },
  });
  const invite = useMutation({
    mutationFn: (input: z.infer<typeof inviteSchema>) => api.invite(id, input),
    onSuccess: async () => {
      form.reset({ email: "", role: "AGENT" });
      await client.invalidateQueries({
        queryKey: [...scope(id), "invitations"],
      });
      toast("Invitation sent.");
    },
  });
  const action = useMutation({
    mutationFn: async (input: TeamAction) => {
      switch (input.kind) {
        case "role":
          await api.changeRole(id, input.memberId, input.role);
          break;
        case "remove":
          await api.removeMember(id, input.memberId);
          break;
        case "transfer":
          await api.transfer(id, input.memberId);
          break;
        case "revoke":
          await api.revokeInvite(id, input.memberId);
          break;
      }
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: scope(id) }),
        client.invalidateQueries({ queryKey: orgsKey }),
      ]);
      toast("Team updated.");
    },
  });
  function canChange(member: Member) {
    return (
      admin &&
      member.user.id !== session.data?.id &&
      member.role !== "OWNER" &&
      (owner || member.role !== "ADMIN")
    );
  }
  return (
    <>
      <PageTitle
        title="Team"
        description="Manage who can access this workspace and what they can do."
      />
      <div className="content-stack">
        {admin && (
          <section className="card detail-card">
            <h2>Invite a teammate</h2>
            <form
              className="invite-form"
              noValidate
              onSubmit={form.handleSubmit((input) => invite.mutate(input))}
            >
              <Field
                label="Email address"
                error={form.formState.errors.email?.message}
              >
                <input
                  type="email"
                  placeholder="name@company.com"
                  {...form.register("email")}
                />
              </Field>
              <Field label="Role">
                <select {...form.register("role")}>
                  <option value="AGENT">Agent</option>
                  <option value="MANAGER">Manager</option>
                  {owner && <option value="ADMIN">Admin</option>}
                </select>
              </Field>
              <button className="button primary" disabled={invite.isPending}>
                <MailPlus size={16} />
                Send invitation
              </button>
            </form>
            {invite.isError && <QueryError error={invite.error} />}
          </section>
        )}
        {action.isError && <QueryError error={action.error} />}
        <section className="card">
          <div className="section-heading">
            <h2>Members</h2>
          </div>
          {members.isPending ? (
            <Spinner label="Loading team" />
          ) : members.isError ? (
            <QueryError
              error={members.error}
              retry={() => void members.refetch()}
            />
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Role</th>
                    <th>Joined</th>
                    {admin && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {members.data.map((member) => (
                    <tr key={member.id}>
                      <td>
                        <span className="cell-user">
                          <span className="avatar">
                            {initials(member.user.displayName)}
                          </span>
                          <span>
                            <strong>{member.user.displayName}</strong>
                            <small>{member.user.email}</small>
                          </span>
                        </span>
                      </td>
                      <td>
                        {canChange(member) ? (
                          <select
                            aria-label={`Role for ${member.user.displayName}`}
                            value={member.role}
                            disabled={action.isPending}
                            onChange={(event) =>
                              action.mutate({
                                kind: "role",
                                memberId: member.id,
                                role: event.target.value as Role,
                              })
                            }
                          >
                            <option value="AGENT">Agent</option>
                            <option value="MANAGER">Manager</option>
                            {owner && <option value="ADMIN">Admin</option>}
                          </select>
                        ) : (
                          titleCase(member.role)
                        )}
                      </td>
                      <td>
                        {dateLabel(member.createdAt, organization.timeZone)}
                      </td>
                      {admin && (
                        <td>
                          {canChange(member) && (
                            <div className="table-actions">
                              <button
                                className="icon-button danger"
                                aria-label={`Remove ${member.user.displayName}`}
                                disabled={action.isPending}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Remove ${member.user.displayName} from this workspace?`,
                                    )
                                  )
                                    action.mutate({
                                      kind: "remove",
                                      memberId: member.id,
                                    });
                                }}
                              >
                                <Trash2 size={16} />
                              </button>
                              {owner && (
                                <button
                                  className="text-button"
                                  disabled={action.isPending}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `Transfer ownership to ${member.user.displayName}? You will become an admin.`,
                                      )
                                    )
                                      action.mutate({
                                        kind: "transfer",
                                        memberId: member.id,
                                      });
                                  }}
                                >
                                  Transfer ownership
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {admin && (
          <section className="card">
            <div className="section-heading">
              <h2>Pending invitations</h2>
            </div>
            {invitations.isPending ? (
              <Spinner label="Loading invitations" />
            ) : invitations.isError ? (
              <QueryError
                error={invitations.error}
                retry={() => void invitations.refetch()}
              />
            ) : !invitations.data?.length ? (
              <Empty
                title="No pending invitations"
                description="New invitations will appear here until they are accepted or expire."
              />
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Email address</th>
                      <th>Role</th>
                      <th>Expires</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invitations.data.map((item) => (
                      <tr key={item.id}>
                        <td>{item.email}</td>
                        <td>{titleCase(item.role)}</td>
                        <td>
                          {dateLabel(item.expiresAt, organization.timeZone)}
                        </td>
                        <td>
                          <button
                            className="text-button"
                            disabled={action.isPending}
                            onClick={() =>
                              action.mutate({
                                kind: "revoke",
                                memberId: item.id,
                              })
                            }
                          >
                            Revoke
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
