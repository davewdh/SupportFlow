import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Empty,
  Field,
  QueryError,
  Spinner,
  statusNames,
  titleCase,
} from "../components/ui";
import { api, type Status } from "../lib/api";
import { scope, useWorkspace } from "./workspace";

function dayOffset(day: string, offset: number) {
  return new Date(Date.parse(day) + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
function calendarDay(zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts();
  const field = (name: string) =>
    parts.find(({ type }) => type === name)?.value;
  return `${field("year")}-${field("month")}-${field("day")}`;
}

export default function Analytics() {
  const { organization } = useWorkspace();
  const [end] = useState(() => calendarDay(organization.timeZone));
  const [range, setRange] = useState({
    from: dayOffset(end, -29),
    through: end,
  });
  const data = useQuery({
    queryKey: [...scope(organization.id), "analytics", range],
    queryFn: ({ signal }) =>
      api.dashboard(
        organization.id,
        range.from,
        dayOffset(range.through, 1),
        signal,
      ),
  });
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setRange({
      from: String(values.get("from")),
      through: String(values.get("through")),
    });
  }
  return (
    <section className="analytics">
      <div className="card detail-card">
        <h2>Support analytics</h2>
        <form className="inline-form" onSubmit={apply}>
          <Field label="Created from">
            <input type="date" name="from" required defaultValue={range.from} />
          </Field>
          <Field label="Created through">
            <input
              type="date"
              name="through"
              required
              defaultValue={range.through}
            />
          </Field>
          <button className="button secondary">Apply date range</button>
        </form>
        <p className="secondary-text">
          Ticket creation dates use {organization.timeZone}.
        </p>
      </div>
      {data.isPending ? (
        <Spinner label="Loading analytics" />
      ) : data.isError ? (
        <QueryError error={data.error} retry={() => void data.refetch()} />
      ) : (
        <>
          <div className="analytics-metrics card">
            {[
              ["Created", data.data.total],
              ["Open", data.data.open],
              ["Resolved", data.data.resolved],
              ["Overdue", data.data.overdue],
              [
                "Average resolution",
                duration(data.data.averageResolutionMinutes),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <span className="secondary-text">{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="card detail-card">
            <h2>Ticket volume</h2>
            <ResponsiveContainer width="100%" height={235}>
              <LineChart
                data={data.data.volume}
                accessibilityLayer
                margin={{ left: -15, right: 15, top: 8 }}
              >
                <CartesianGrid vertical={false} stroke="#e3e6ef" />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 12 }}
                  minTickGap={22}
                  tickFormatter={(day: string) => day.slice(5)}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="count"
                  name="Tickets"
                  stroke="#593bd2"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="analytics-grid">
            <Breakdown
              title="Tickets by status"
              values={data.data.statuses.map(({ name, count }) => ({
                name: statusNames[name as Status] ?? titleCase(name),
                count,
              }))}
            />
            <Breakdown
              title="Tickets by priority"
              values={data.data.priorities.map(({ name, count }) => ({
                name: titleCase(name),
                count,
              }))}
            />
          </div>
          <div className="card detail-card">
            <h2>Resolutions by agent</h2>
            {!data.data.agents.length ? (
              <p className="secondary-text">
                No agent resolutions for tickets created in this range.
              </p>
            ) : (
              <ul className="operations-list">
                {data.data.agents.map((agent) => (
                  <li key={agent.memberId}>
                    <span>{agent.name}</span>
                    <strong>{agent.resolved}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function duration(minutes: number | null) {
  if (minutes === null) return "—";
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  return `${(minutes / 60).toFixed(1)} hr`;
}

function Breakdown({
  title,
  values,
}: {
  title: string;
  values: { name: string; count: number }[];
}) {
  return (
    <div className="card detail-card">
      <h2>{title}</h2>
      {!values.length ? (
        <Empty
          title="No tickets in this range"
          description="Choose a different date range to see a breakdown."
        />
      ) : (
        <ResponsiveContainer width="100%" height={225}>
          <BarChart
            data={values}
            accessibilityLayer
            layout="vertical"
            margin={{ right: 12 }}
          >
            <XAxis
              type="number"
              allowDecimals={false}
              tick={{ fontSize: 12 }}
            />
            <YAxis
              dataKey="name"
              type="category"
              width={118}
              tick={{ fontSize: 11 }}
            />
            <Tooltip />
            <Bar
              dataKey="count"
              name="Tickets"
              fill="#704df1"
              radius={[0, 4, 4, 0]}
              maxBarSize={26}
            />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
