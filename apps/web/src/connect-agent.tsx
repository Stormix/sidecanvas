import { ChevronDown, KeyRound, Unplug } from "lucide-react";
import { useRef, useState } from "react";
import { useEditor, usePassThroughWheelEvents, useValue } from "tldraw";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { SOURCE_URL } from "@sidecanvas/shared/constants";
import { errorMessage } from "@sidecanvas/shared/text";
import { useBoardInfo } from "./board-context";
import { isAgentMissing } from "./board-state";
import { CopyField } from "./copy-field";
import { HOSTED, isHosted, linkCommand } from "./hosted";
import { IslandOutline } from "./island-outline";
import { request } from "./server-api";
import { useStoredOpen } from "./stored-flag";

const SETUP_GUIDE = `${SOURCE_URL}/blob/main/docs/agents.md`;
const MARKETPLACE = new URL(SOURCE_URL).pathname.slice(1);

const CLIENTS = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "cursor", name: "Cursor" },
  { id: "other", name: "Other" },
] as const;
type Client = (typeof CLIENTS)[number]["id"];

type Setup = { label: string; value: string; note?: string };

function setupFor(client: Client, version: string): Setup {
  const pkg = `sidecanvas@${version}`;
  switch (client) {
    case "claude":
      return {
        label: "Run in your repo",
        value: `claude plugin marketplace add ${MARKETPLACE} && claude plugin install sidecanvas@sidecanvas`,
        note: "The plugin also wakes Claude whenever you press Send.",
      };
    case "codex":
      return {
        label: "Add to .codex/config.toml",
        value: [
          "[mcp_servers.sidecanvas]",
          'command = "npx"',
          `args = ["-y", "${pkg}", "mcp"]`,
          "startup_timeout_sec = 60",
          "tool_timeout_sec = 900",
        ].join("\n"),
        note: "The first npx download needs the longer startup timeout, and waiting for your Send needs the longer tool timeout.",
      };
    case "cursor":
      return {
        label: "Add to .cursor/mcp.json",
        value: JSON.stringify(
          {
            mcpServers: {
              sidecanvas: { command: "npx", args: ["-y", pkg, "mcp"] },
            },
          },
          null,
          2,
        ),
      };
    case "other":
      return { label: "Stdio MCP server", value: `npx -y ${pkg} mcp` };
  }
}

/**
 * Shown while no agent has called in since the board server or hosted room started: how to add
 * sidecanvas to an agent and, on hosted boards, link it to this board.
 */
export function ConnectAgentIsland() {
  const editor = useEditor();
  const { role, connection, version } = useBoardInfo();
  const missing = useValue(
    "sidecanvas agent missing",
    () => isAgentMissing(editor),
    [editor],
  );
  const [open, setOpen] = useStoredOpen("sidecanvas:connect-open");
  const islandRef = useRef<HTMLElement>(null);
  usePassThroughWheelEvents(islandRef);
  if (!missing || connection === "offline" || role === "view") return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        ref={islandRef}
        className='sc-ui sc-island sc-island--sketched pointer-events-auto relative flex min-h-0 w-[300px] max-w-[calc(100vw-16px)] flex-col font-sans text-[13px] text-foreground'
        aria-label='Connect an agent'
        data-testid='connect-agent'>
        <IslandOutline seedKey='island:connect' />
        <div className='flex items-center gap-2 py-1.5 pr-2 pl-3.5'>
          <Unplug
            className='size-3.5 text-muted-foreground'
            aria-hidden='true'
          />
          <h2 className='font-semibold'>Connect an agent</h2>
          <CollapsibleTrigger asChild>
            <Button
              variant='ghost'
              size='icon-xs'
              className='ml-auto'
              aria-label={open ? "Collapse setup" : "Expand setup"}>
              <ChevronDown
                className={cn(!open && "rotate-180")}
                aria-hidden='true'
              />
            </Button>
          </CollapsibleTrigger>
        </div>
        <p className='-mt-1 px-3.5 pb-2.5 text-xs text-muted-foreground'>
          No agent is listening yet. Add sidecanvas to your coding agent, then
          ask it to use the board.
        </p>
        <CollapsibleContent className='sc-scroll flex min-h-0 flex-col gap-3 overflow-auto px-3.5 pb-3'>
          {isHosted && (
            <>
              <CopyField
                label='Link your repo to this board'
                value={linkCommand(version)}
              />
              <AgentToken canCreate={role === "owner"} />
            </>
          )}
          <ClientSetup version={version} />
          <a
            href={SETUP_GUIDE}
            target='_blank'
            rel='noreferrer'
            className='self-start text-xs text-agent-ink underline-offset-2 hover:underline'>
            Setup guide for other agents
          </a>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function ClientSetup({ version }: { version: string }) {
  const [client, setClient] = useState<Client>("claude");
  const setup = setupFor(client, version);
  return (
    <div className='flex flex-col gap-2'>
      <div
        className='flex flex-wrap gap-1'
        role='group'
        aria-label='Coding agent'>
        {CLIENTS.map(({ id, name }) => (
          <Button
            key={id}
            size='sm'
            variant='ghost'
            className={cn(
              "h-7 px-2 text-xs",
              id === client && "bg-muted text-foreground",
            )}
            aria-pressed={id === client}
            onClick={() => setClient(id)}>
            {name}
          </Button>
        ))}
      </div>
      <CopyField key={client} label={setup.label} value={setup.value} />
      {setup.note && (
        <p className='text-xs text-muted-foreground'>{setup.note}</p>
      )}
    </div>
  );
}

function AgentToken({ canCreate }: { canCreate: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    setBusy(true);
    setError("");
    try {
      const grant = await request(HOSTED.createGrant, {
        json: { role: "agent" },
      });
      setToken(grant.token);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  if (token)
    return (
      <div className='flex flex-col gap-1.5'>
        <CopyField label='Agent token' value={token} />
        <p className='text-xs text-muted-foreground'>
          Paste it when link asks. Copy it now: you can only see it once.
        </p>
      </div>
    );
  return (
    <div className='flex flex-col items-start gap-1.5'>
      <span className='text-xs font-semibold'>
        Paste an agent token when link asks
      </span>
      {canCreate ? (
        <Button
          size='sm'
          variant='ghost'
          className='bg-muted text-[13px]'
          disabled={busy}
          onClick={() => void create()}>
          <KeyRound aria-hidden='true' /> Create agent token
        </Button>
      ) : (
        <p className='text-xs text-muted-foreground'>
          Ask the board owner for one.
        </p>
      )}
      {error && (
        <p role='alert' className='text-xs text-human-ink'>
          {error}
        </p>
      )}
    </div>
  );
}
