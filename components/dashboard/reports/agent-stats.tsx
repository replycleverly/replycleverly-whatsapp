import { Card } from "@/components/ui/card";
import type { ReportsAgentStats } from "@/lib/reports/queries";
import { AgentConversationsChart } from "./agent-conversations-chart";

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "default" | "muted";
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-muted/30 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={
          tone === "muted"
            ? "text-2xl font-semibold text-muted-foreground"
            : "text-2xl font-semibold"
        }
      >
        {value}
      </div>
    </div>
  );
}

function CardTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <div className="text-sm font-medium">{title}</div>
      <div className="text-xs text-muted-foreground">{hint}</div>
    </div>
  );
}

/**
 * Renders the three agent-oriented Reports cards from real, team-scoped data:
 * Open Conversations, Agent status, and Conversations by agents. When the DB
 * isn't configured the report comes back unconfigured and we show honest empty
 * states (zeros / "no agents yet") rather than fabricated numbers.
 */
export function AgentStats({
  report,
  periodLabel,
}: {
  report: ReportsAgentStats;
  /** Human phrase for the selected window, e.g. "last 30 days". */
  periodLabel: string;
}) {
  const { openConversations, agentStatus, byAgent } = report;
  const periodHint =
    periodLabel.charAt(0).toUpperCase() + periodLabel.slice(1);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card className="p-5">
        <CardTitle title="Open Conversations" hint={periodHint} />
        <div className="grid grid-cols-2 gap-3">
          <Metric label="Open" value={openConversations.open} />
          <Metric label="Unattended" value={openConversations.unattended} />
          <Metric label="Unassigned" value={openConversations.unassigned} />
          <Metric
            label="Pending"
            value={openConversations.pending}
            tone="muted"
          />
        </div>
      </Card>

      <Card className="p-5">
        <CardTitle title="Agent status" hint="Right now" />
        <div className="grid grid-cols-3 gap-3">
          <Metric label="Online" value={agentStatus.online} />
          <Metric label="Busy" value={agentStatus.busy} />
          <Metric label="Offline" value={agentStatus.offline} tone="muted" />
        </div>
      </Card>

      <Card className="p-5 lg:col-span-2">
        <CardTitle
          title="Conversations by agents"
          hint={periodHint}
        />
        {byAgent.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No agents yet. Add Live Agents to see their open conversations here.
          </p>
        ) : (
          <div className="flex flex-col gap-5">
            <AgentConversationsChart rows={byAgent} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-4 font-medium">Agent</th>
                    <th className="py-2 pr-4 text-right font-medium">Open</th>
                    <th className="py-2 text-right font-medium">Unattended</th>
                  </tr>
                </thead>
                <tbody>
                  {byAgent.map((row) => (
                    <tr
                      key={row.agentKey}
                      className="border-b border-border/60 last:border-0"
                    >
                      <td className="py-2 pr-4">
                        <div className="font-medium">{row.name}</div>
                        {row.email ? (
                          <div className="text-xs text-muted-foreground">
                            {row.email}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">
                        {row.open}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {row.unattended}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
