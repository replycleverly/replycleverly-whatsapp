import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { AuditEntry } from "@/lib/audit/queries";

const dateTimeFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

/**
 * Fixed table layout so the columns always fit the container width — long
 * values truncate (full text on hover via title) instead of widening the
 * table into a horizontal scroll that hides the Category column.
 */
export function AuditLogTable({ entries }: { entries: AuditEntry[] }) {
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-40">When</TableHead>
          <TableHead className="w-36">Actor</TableHead>
          <TableHead className="w-56">Action</TableHead>
          <TableHead>Details</TableHead>
          <TableHead className="w-32">Category</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => (
          <TableRow key={entry.id}>
            <TableCell className="truncate text-muted-foreground tabular-nums">
              {dateTimeFormat.format(entry.at)}
            </TableCell>
            <TableCell
              className="truncate text-foreground"
              title={entry.actor ?? "System"}
            >
              {entry.actor ?? "System"}
            </TableCell>
            <TableCell
              className="truncate font-medium text-foreground"
              title={entry.action}
            >
              {entry.action}
            </TableCell>
            <TableCell
              className="truncate text-muted-foreground"
              title={entry.detail || undefined}
            >
              {entry.detail || "—"}
            </TableCell>
            <TableCell>
              <Badge variant="secondary" className="max-w-full truncate">
                {entry.category}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
