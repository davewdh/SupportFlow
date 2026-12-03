import { Link } from "react-router-dom";
import {
  dateLabel,
  initials,
  PriorityBadge,
  StatusBadge,
} from "../components/ui";
import type { Member, Ticket } from "../lib/api";

export function TicketTable({
  tickets,
  base,
  members,
  timeZone,
}: {
  tickets: Ticket[];
  base: string;
  members?: Member[];
  timeZone: string;
}) {
  const names = new Map(
    members?.map((member) => [member.id, member.user.displayName]),
  );
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Ticket</th>
            <th scope="col">Status</th>
            <th scope="col">Priority</th>
            {members && <th scope="col">Assignee</th>}
            <th scope="col">Created</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((ticket) => {
            const assignee = ticket.assigneeMemberId
              ? names.get(ticket.assigneeMemberId)
              : undefined;
            return (
              <tr key={ticket.id}>
                <td>
                  <Link
                    className="ticket-link"
                    to={`${base}/tickets/${ticket.id}`}
                  >
                    <span className="ticket-ref">#{ticket.number}</span>
                    <strong>{ticket.subject}</strong>
                  </Link>
                  <div className="ticket-meta">
                    {ticket.requesterName}
                    {ticket.tags.map(({ tag }) => (
                      <span className="tag" key={tag.id}>
                        {tag.name}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  <StatusBadge status={ticket.status} />
                </td>
                <td>
                  <PriorityBadge priority={ticket.priority} />
                </td>
                {members && (
                  <td>
                    {assignee ? (
                      <span className="cell-user">
                        <span className="avatar small">
                          {initials(assignee)}
                        </span>
                        {assignee}
                      </span>
                    ) : ticket.assigneeMemberId ? (
                      "Former member"
                    ) : (
                      "Unassigned"
                    )}
                  </td>
                )}
                <td>{dateLabel(ticket.createdAt, timeZone)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
