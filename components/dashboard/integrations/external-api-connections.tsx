"use client";

import { UpgradeNotice, type PlanLock } from "./plan-lock";
import { useEffect, useState, useTransition } from "react";
import {
  Activity,
  Eye,
  EyeOff,
  FileUp,
  Info,
  Pencil,
  Play,
  Plug,
  Plus,
  Trash2,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  ConnectionView,
  OperationView,
} from "@/lib/integrations/api-config";
import {
  createConnectionAction,
  deleteConnectionAction,
  deleteOperationAction,
  replaceConnectionCredentialAction,
  setConnectionActiveAction,
  setOperationActiveAction,
  testConnectionAction,
  updateConnectionAction,
} from "@/lib/integrations/external-api-actions";
import { validateBaseUrl } from "@/lib/integrations/external-api-validation";
import type { ExternalApiTestResult } from "@/lib/integrations/external-api-worker";

import {
  ExternalApiOperationDialog,
  HeaderRowsEditor,
} from "./external-api-operation-dialog";
import { ExternalApiOpenApiImportDialog } from "./external-api-openapi-import-dialog";
import {
  ExternalApiTestDialog,
  OUTCOME_LABELS,
  TestResultView,
} from "./external-api-test-dialog";

type AuthType = "NONE" | "BEARER" | "HEADER" | "BASIC";
type Notice = { kind: "success" | "error"; text: string } | null;
type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  action: () => void;
} | null;

const AUTH_LABELS: Record<string, string> = {
  NONE: "No auth",
  BEARER: "Bearer token",
  HEADER: "Custom header",
  BASIC: "Basic auth",
};

function NoticeBanner({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <Alert
      variant={notice.kind === "error" ? "destructive" : "default"}
      role={notice.kind === "error" ? "alert" : "status"}
    >
      <AlertDescription>{notice.text}</AlertDescription>
    </Alert>
  );
}

function SecretInput({
  value,
  onChange,
  placeholder,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  id?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        className="pr-10"
      />
      <button
        type="button"
        aria-label={show ? "Hide credential" : "Show credential"}
        onClick={() => setShow((s) => !s)}
        className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function AuthFields({
  authType,
  authHeader,
  authValue,
  onChange,
}: {
  authType: AuthType;
  authHeader: string;
  authValue: string;
  onChange: (
    patch: Partial<{
      authType: AuthType;
      authHeader: string;
      authValue: string;
    }>,
  ) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Select
        value={authType}
        onValueChange={(v) => onChange({ authType: v as AuthType })}
      >
        <SelectTrigger
          aria-label="Select authentication type"
          className="w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(AUTH_LABELS).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {authType === "HEADER" && (
        <Input
          value={authHeader}
          onChange={(e) => onChange({ authHeader: e.target.value })}
          placeholder="Header name (e.g. X-Api-Key)"
        />
      )}
      {authType !== "NONE" && (
        <SecretInput
          value={authValue}
          onChange={(v) => onChange({ authValue: v })}
          placeholder={authType === "BASIC" ? "user:password" : "token / value"}
        />
      )}
    </div>
  );
}

function lastTestBadge(c: ConnectionView) {
  if (!c.lastTestAt) return null;
  const when = new Date(c.lastTestAt).toLocaleString();
  if (c.lastTestMessage === "auth_error") {
    return (
      <Badge variant="destructive" title={when}>
        Credential rejected
      </Badge>
    );
  }
  if (!c.lastTestStatus) {
    return (
      <Badge variant="destructive" title={when}>
        Unreachable
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" title={when}>
      Reachable · {c.lastTestStatus}
    </Badge>
  );
}

function lastCallBadge(op: OperationView) {
  if (!op.lastOutcome) return null;
  const ok = op.lastOutcome === "success" || op.lastOutcome === "empty";
  const when = op.lastCalledAt
    ? new Date(op.lastCalledAt).toLocaleString()
    : "";
  return (
    <Badge
      variant={ok ? "outline" : "destructive"}
      title={`Last call ${when}${op.lastStatus ? ` · HTTP ${op.lastStatus}` : ""}`}
    >
      {OUTCOME_LABELS[op.lastOutcome] ?? op.lastOutcome}
    </Badge>
  );
}

/* ───────────────────────── Connection edit dialog ───────────────────────── */

function ConnectionEditDialog({
  connection,
  onOpenChange,
  onNotice,
}: {
  connection: ConnectionView | null;
  onOpenChange: (open: boolean) => void;
  onNotice: (n: Notice) => void;
}) {
  const [form, setForm] = useState({ name: "", baseUrl: "", description: "" });
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);
  const [auth, setAuth] = useState<{
    authType: AuthType;
    authHeader: string;
    authValue: string;
  }>({
    authType: "NONE",
    authHeader: "",
    authValue: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!connection) return;
    setForm({
      name: connection.name,
      baseUrl: connection.baseUrl,
      description: connection.description ?? "",
    });
    setHeaders(connection.defaultHeaders);
    setAuth({
      authType: connection.authType as AuthType,
      authHeader: connection.authHeader ?? "",
      authValue: "",
    });
    setError(null);
  }, [connection]);

  if (!connection) return null;
  const hostChanged = (() => {
    try {
      return new URL(form.baseUrl).host !== new URL(connection.baseUrl).host;
    } catch {
      return false;
    }
  })();

  function saveSettings() {
    if (!connection) return;
    const url = validateBaseUrl(form.baseUrl);
    if (!url.ok) {
      setError(url.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await updateConnectionAction(connection.id, {
        ...form,
        defaultHeaders: headers,
      });
      if (res.ok) {
        onNotice({ kind: "success", text: "Connection saved." });
        onOpenChange(false);
      } else setError(res.error);
    });
  }

  function replaceCredential() {
    if (!connection) return;
    setError(null);
    startTransition(async () => {
      const res = await replaceConnectionCredentialAction(connection.id, auth);
      if (res.ok) {
        onNotice({ kind: "success", text: "Authentication updated." });
        onOpenChange(false);
      } else setError(res.error);
    });
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit connection</DialogTitle>
          <DialogDescription>
            Settings shared by every operation of this connection.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="conn-name">Name</Label>
              <Input
                id="conn-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="conn-url">Base URL</Label>
              <Input
                id="conn-url"
                value={form.baseUrl}
                onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              />
            </div>
          </div>
          {hostChanged && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              You&apos;re changing the host. The stored credential will be sent
              to the new host from now on — make sure you trust it.
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="conn-desc">Description</Label>
            <Textarea
              id="conn-desc"
              rows={2}
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label>Headers sent on every call</Label>
            <HeaderRowsEditor headers={headers} onChange={setHeaders} />
          </div>
          <div className="flex justify-end">
            <Button onClick={saveSettings} disabled={pending}>
              Save settings
            </Button>
          </div>
        </div>

        <div className="space-y-3 border-t border-border pt-4">
          <div>
            <p className="text-sm font-medium">Authentication</p>
            <p className="text-xs text-muted-foreground">
              Currently{" "}
              {AUTH_LABELS[connection.authType] ?? connection.authType}
              {connection.authValueMasked
                ? ` (${connection.authValueMasked})`
                : ""}
              . The credential is stored encrypted and is never shown again;
              enter a new one to replace it.
            </p>
          </div>
          <AuthFields
            authType={auth.authType}
            authHeader={auth.authHeader}
            authValue={auth.authValue}
            onChange={(patch) => setAuth((a) => ({ ...a, ...patch }))}
          />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Close
          </Button>
          <Button
            variant="secondary"
            onClick={replaceCredential}
            disabled={pending}
          >
            Replace authentication
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────────────────── Card ───────────────────────── */

export function ExternalApiConnections({
  connections,
  lock,
}: {
  connections: ConnectionView[];
  /** Plan gate for API integrations; locked hides the "Add a connection" form. */
  lock: PlanLock;
}) {
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [conn, setConn] = useState({
    name: "",
    baseUrl: "",
    authType: "NONE" as AuthType,
    authValue: "",
    authHeader: "",
    description: "",
  });
  const [editing, setEditing] = useState<ConnectionView | null>(null);
  const [opDialog, setOpDialog] = useState<{
    connection: ConnectionView;
    operation: OperationView | null;
  } | null>(null);
  const [importing, setImporting] = useState<ConnectionView | null>(null);
  const [testing, setTesting] = useState<OperationView | null>(null);
  const [connTest, setConnTest] = useState<{
    id: string;
    result: ExternalApiTestResult;
  } | null>(null);

  function run(
    fn: () => Promise<{ ok: boolean; error?: string }>,
    success: string,
  ) {
    setNotice(null);
    startTransition(async () => {
      const res = await fn();
      setNotice(
        res.ok
          ? { kind: "success", text: success }
          : { kind: "error", text: res.error ?? "Something went wrong." },
      );
    });
  }

  function validateNew(): string | null {
    if (!conn.name.trim()) return "Enter a name.";
    const url = validateBaseUrl(conn.baseUrl);
    if (!url.ok) return url.error;
    if (conn.authType === "HEADER" && !conn.authHeader.trim()) {
      return "Enter the header name for custom-header auth.";
    }
    if (conn.authType !== "NONE" && !conn.authValue.trim()) {
      return "Enter the credential for this auth type.";
    }
    return null;
  }

  function createConnection() {
    const error = validateNew();
    if (error) {
      setNotice({ kind: "error", text: error });
      return;
    }
    setNotice(null);
    startTransition(async () => {
      const res = await createConnectionAction(conn);
      if (res.ok) {
        setConn({
          name: "",
          baseUrl: "",
          authType: "NONE",
          authValue: "",
          authHeader: "",
          description: "",
        });
        setNotice({
          kind: "success",
          text: "Connection added. Now add the operations the AI may call.",
        });
      } else {
        setNotice({ kind: "error", text: res.error });
      }
    });
  }

  function testConnection(c: ConnectionView) {
    setNotice(null);
    setConnTest(null);
    startTransition(async () => {
      const res = await testConnectionAction(c.id);
      if (res.ok) setConnTest({ id: c.id, result: res.result });
      else setNotice({ kind: "error", text: res.error });
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Plug className="h-4 w-4" /> External API connections
        </CardTitle>
        <CardDescription>
          Connect another company&apos;s API so your AI can look up live data
          (order status, inventory, bookings) and carry out actions (create a
          booking, open a ticket) during conversations, on every channel. Calls
          are made from our servers — your credentials never reach the
          customer&apos;s browser or the AI.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* New connection */}
        {lock.locked ? (
          <UpgradeNotice
            title="External API connections are not included in your plan"
            body="Let your AI look up live data and carry out actions in your own systems. Upgrade to add a connection."
            minPlanLabel={lock.minPlanLabel}
          />
        ) : (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">Add a connection</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                value={conn.name}
                onChange={(e) => setConn({ ...conn, name: e.target.value })}
                placeholder="Name (e.g. Company CRM)"
                aria-label="Connection name"
              />
              <Input
                value={conn.baseUrl}
                onChange={(e) => setConn({ ...conn, baseUrl: e.target.value })}
                placeholder="https://api.example.com/v1"
                aria-label="Base URL"
              />
            </div>
            <AuthFields
              authType={conn.authType}
              authHeader={conn.authHeader}
              authValue={conn.authValue}
              onChange={(patch) => setConn((c) => ({ ...c, ...patch }))}
            />
            <Input
              value={conn.description}
              onChange={(e) =>
                setConn({ ...conn, description: e.target.value })
              }
              placeholder="What this API is, e.g. 'Our internal system — customer records and requests'"
              aria-label="Connection description"
            />
            <p className="text-xs text-muted-foreground">
              The base URL must be https:// and publicly reachable. After adding
              it, define its operations — each endpoint the AI may call, what it
              needs and when to use it.
            </p>
            <Button onClick={createConnection} disabled={pending}>
              Add connection
            </Button>
          </div>
        )}

        <NoticeBanner notice={notice} />

        {/* Connections */}
        {connections.map((c) => (
          <div
            key={c.id}
            className="space-y-3 rounded-lg border border-border p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.name}</span>
                  {c.isActive ? (
                    <Badge variant="secondary">Active</Badge>
                  ) : (
                    <Badge variant="outline">Disabled</Badge>
                  )}
                  {lastTestBadge(c)}
                </div>
                <code className="block break-all text-xs text-muted-foreground">
                  {c.baseUrl}
                </code>
                <p className="text-xs text-muted-foreground">
                  {AUTH_LABELS[c.authType] ?? c.authType}
                  {c.authHeader ? ` (${c.authHeader})` : ""}
                  {c.authValueMasked ? ` · ${c.authValueMasked}` : ""}
                  {c.defaultHeaders.length > 0 &&
                    ` · ${c.defaultHeaders.length} header${c.defaultHeaders.length === 1 ? "" : "s"}`}
                  {c.description ? ` · ${c.description}` : ""}
                </p>
              </div>
              {/* Only stop shrinking once there is room beside the details:
                  on a phone a non-shrinking row runs off the card. */}
              <div className="flex w-full flex-wrap gap-1.5 sm:w-auto sm:shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => testConnection(c)}
                  disabled={pending}
                >
                  <Activity /> Test connection
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(c)}
                  disabled={pending}
                >
                  <Pencil /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    const toggle = () =>
                      run(
                        () => setConnectionActiveAction(c.id, !c.isActive),
                        c.isActive
                          ? "Connection disabled."
                          : "Connection enabled.",
                      );
                    if (!c.isActive) return toggle();
                    setConfirm({
                      title: "Disable connection?",
                      description: `The AI will stop using "${c.name}" and all its operations until you enable it again.`,
                      confirmLabel: "Disable",
                      action: toggle,
                    });
                  }}
                >
                  {c.isActive ? "Disable" : "Enable"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  disabled={pending}
                  onClick={() =>
                    setConfirm({
                      title: "Delete connection?",
                      description: `"${c.name}" (${c.baseUrl}), its ${c.operations.length} operation(s) and its stored credential will be deleted. This cannot be undone.`,
                      confirmLabel: "Delete connection",
                      destructive: true,
                      action: () =>
                        run(
                          () => deleteConnectionAction(c.id),
                          "Connection deleted.",
                        ),
                    })
                  }
                >
                  <Trash2 /> Delete
                </Button>
              </div>
            </div>

            {connTest?.id === c.id && (
              <TestResultView result={connTest.result} />
            )}

            {c.operations.length === 0 ? (
              <Alert>
                <Info />
                <AlertTitle>No operations yet</AlertTitle>
                <AlertDescription>
                  Until you add one, the AI picks a GET path from the
                  description on its own (lookups only). Add operations to
                  control exactly which endpoints it may call, which details it
                  must collect, and to let it perform actions.
                </AlertDescription>
              </Alert>
            ) : (
              <div className="divide-y divide-border rounded-md border border-border">
                {c.operations.map((op) => (
                  <div
                    key={op.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge variant="outline" className="font-mono">
                          {op.method}
                        </Badge>
                        <span className="font-medium">{op.name}</span>
                        <Badge
                          variant={
                            op.interactionType === "action"
                              ? "default"
                              : "secondary"
                          }
                        >
                          {op.interactionType === "action"
                            ? "Action"
                            : "Lookup"}
                        </Badge>
                        {op.interactionType === "action" &&
                          op.requiresConfirmation && (
                            <Badge variant="outline">Confirms first</Badge>
                          )}
                        {lastCallBadge(op)}
                      </div>
                      <code className="block break-all text-xs text-muted-foreground">
                        {op.path}
                      </code>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Switch
                        aria-label={
                          op.isActive ? "Disable operation" : "Enable operation"
                        }
                        checked={op.isActive}
                        disabled={pending}
                        onCheckedChange={(v) =>
                          run(
                            () => setOperationActiveAction(op.id, v),
                            v ? "Operation enabled." : "Operation disabled.",
                          )
                        }
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setTesting(op)}
                        aria-label="Test operation"
                      >
                        <Play />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setOpDialog({ connection: c, operation: op })
                        }
                        aria-label="Edit operation"
                      >
                        <Pencil />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        aria-label="Delete operation"
                        disabled={pending}
                        onClick={() =>
                          setConfirm({
                            title: "Delete operation?",
                            description: `The AI will no longer be able to use "${op.name}". This cannot be undone.`,
                            confirmLabel: "Delete operation",
                            destructive: true,
                            action: () =>
                              run(
                                () => deleteOperationAction(op.id),
                                "Operation deleted.",
                              ),
                          })
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setOpDialog({ connection: c, operation: null })}
              >
                <Plus /> Add operation
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setImporting(c)}
              >
                <FileUp /> Import from OpenAPI
              </Button>
            </div>
          </div>
        ))}
      </CardContent>

      {opDialog && (
        <ExternalApiOperationDialog
          open
          onOpenChange={(open) => {
            if (!open) setOpDialog(null);
          }}
          connection={opDialog.connection}
          operation={opDialog.operation}
          onSaved={(text) => setNotice({ kind: "success", text })}
        />
      )}
      {importing && (
        <ExternalApiOpenApiImportDialog
          open
          onOpenChange={(open) => {
            if (!open) setImporting(null);
          }}
          connection={importing}
          onImported={(text) => setNotice({ kind: "success", text })}
        />
      )}
      <ExternalApiTestDialog
        open={testing !== null}
        onOpenChange={(open) => {
          if (!open) setTesting(null);
        }}
        operation={testing}
      />
      <ConnectionEditDialog
        connection={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onNotice={setNotice}
      />

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              {confirm?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                confirm?.action();
                setConfirm(null);
              }}
              className={
                confirm?.destructive
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : undefined
              }
            >
              {confirm?.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
