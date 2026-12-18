import {
  Code,
  Ellipsis,
  LayoutGrid,
  Monitor,
  Moon,
  Redo2,
  Send,
  Sun,
  Undo2,
  Unplug,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { useEditor, useToasts, useValue } from "tldraw";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { SOURCE_URL } from "@sidecanvas/shared/constants";
import { plural } from "@sidecanvas/shared/text";
import { getActivity } from "./activity";
import { BoardSettings } from "./board-settings";
import { useBoardInfo } from "./board-context";
import { getAgentState, getBoardStats, isAgentMissing } from "./board-state";
import markDark from "./brand/mark-dark.svg";
import markLight from "./brand/mark-light.svg";
import { IslandOutline } from "./island-outline";
import {
  getLastSend,
  getNotice,
  isSendReceived,
  type SentBatch,
} from "./moments";
import { useIsWide } from "./panels";
import {
  AUTO_SEND_IDLE_MS,
  canSend,
  getAutoSendEnabled,
  getIsSending,
  SEND_ARIA_KEYSHORTCUTS,
  SEND_KBD_KEYS,
  sendErrorToast,
  sendMarks,
  setAutoSendEnabled,
  useAutoSend,
} from "./send";

type PillState = "offline" | "no agent" | "idle" | "listening" | "working";

const PILL_HINTS = {
  offline: "Lost the connection to the board server. Reconnecting…",
  "no agent":
    "No agent has talked to the board since the server started. Send still works: your marks wait until an agent checks the board.",
  idle: "The agent is not listening. Your marks wait until it checks the board.",
  listening: "The agent is waiting for your next Send.",
  working: "The agent is working on your marks.",
} satisfies Record<PillState, string>;

const PILL_STYLES = {
  offline: "bg-warn/15 text-warn",
  "no agent": "bg-muted text-muted-foreground",
  idle: "bg-muted text-muted-foreground",
  listening: "bg-ok/15 text-ok",
  working: "bg-agent/15 text-agent-ink",
} satisfies Record<PillState, string>;

const COLOR_SCHEMES = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "Match system", icon: Monitor },
] as const;
type ColorScheme = (typeof COLOR_SCHEMES)[number]["value"];

function isColorScheme(value: string): value is ColorScheme {
  return COLOR_SCHEMES.some((scheme) => scheme.value === value);
}

/** Top-centre island: board name, counters, agent status, auto-send, Send and the board menu. */
export function SidecanvasTopPanel() {
  const editor = useEditor();
  const board = useBoardInfo();
  const { addToast } = useToasts();
  const stats = useValue("sidecanvas stats", () => getBoardStats(editor), [
    editor,
  ]);
  const agent = useValue(
    "sidecanvas agent state",
    () => getAgentState(editor),
    [editor],
  );
  const missing = useValue(
    "sidecanvas agent missing",
    () => isAgentMissing(editor),
    [editor],
  );
  const sendEnabled = useValue("sidecanvas can send", () => canSend(editor), [
    editor,
  ]);
  const sending = useValue("sidecanvas sending", getIsSending, []);
  const autoSend = useValue("sidecanvas auto-send", getAutoSendEnabled, []);
  const autoSendId = useId();

  const onSendError = useCallback(
    (message: string) => {
      addToast(sendErrorToast(message));
    },
    [addToast],
  );
  useAutoSend(editor, onSendError);

  const pill: PillState =
    board.connection === "offline"
      ? "offline"
      : missing
        ? "no agent"
        : agent.state;
  const step = pill === "offline" ? null : agent.step;
  const drafts = stats.draftIds.length;
  const sendHint =
    drafts > 0
      ? `Send ${plural(drafts, "draft")} to the agent`
      : stats.pendingRemovals > 0
        ? "Tell the agent what you deleted"
        : "Nothing to send yet: add a note, a circle or an arrow first";

  return (
    <section
      className='sc-ui sc-island sc-island--sketched pointer-events-auto relative m-2 flex max-w-[calc(100vw-16px)] min-w-0 items-center gap-3 py-1.5 pr-1.5 pl-4 font-sans max-sm:gap-1 max-sm:px-1 text-[13px] text-foreground'
      aria-label='Board'>
      <IslandOutline seedKey='island:top' />
      <div className='flex min-w-0 items-center gap-2.5 max-sm:hidden'>
        <img
          src={markLight}
          alt='sidecanvas'
          width='22'
          height='22'
          className='shrink-0 dark:hidden'
        />
        <img
          src={markDark}
          alt='sidecanvas'
          width='22'
          height='22'
          className='hidden shrink-0 dark:block'
        />
        <h1 className='max-w-56 truncate font-semibold' title={board.name}>
          {board.name}
        </h1>
        <ul
          className='flex items-baseline whitespace-nowrap text-muted-foreground tabular-nums max-lg:hidden [&>li+li]:ml-2 [&>li+li]:border-l [&>li+li]:border-border [&>li+li]:pl-2'
          aria-label='Board counts'
          data-testid='board-counts'>
          <Count value={stats.items} noun='item' />
          <Count value={stats.marks.open} noun='open mark' />
          <Count value={drafts} noun='draft' />
        </ul>
      </div>
      <Separator
        orientation='vertical'
        className='data-[orientation=vertical]:h-5 max-sm:hidden'
      />
      <div className='flex min-w-0 items-center gap-2' aria-live='polite'>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap max-[440px]:w-6 max-[440px]:justify-center max-[440px]:px-0",
                PILL_STYLES[pill],
              )}
              data-testid='agent-status'
              data-state={pill}>
              <PillIcon state={pill} />
              <span className='max-[440px]:sr-only'>{pill}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent side='bottom'>{PILL_HINTS[pill]}</TooltipContent>
        </Tooltip>
        {step && (
          <span
            className='max-w-64 truncate text-muted-foreground max-xl:hidden'
            title={step}>
            {step}
          </span>
        )}
      </div>
      <Separator
        orientation='vertical'
        className='data-[orientation=vertical]:h-5 max-sm:hidden'
      />
      {board.role === "view" ? (
        <span className='shrink-0 text-xs font-medium text-muted-foreground'>
          View only
        </span>
      ) : (
        <>
          <Tooltip>
            <TooltipTrigger asChild>
              <label
                htmlFor={autoSendId}
                className='flex shrink-0 cursor-pointer items-center gap-2 text-muted-foreground max-sm:hidden'>
                <Switch
                  id={autoSendId}
                  checked={autoSend}
                  onCheckedChange={setAutoSendEnabled}
                />
                <span className='max-lg:sr-only'>Auto-send</span>
              </label>
            </TooltipTrigger>
            <TooltipContent side='bottom'>
              Send drafts automatically after {AUTO_SEND_IDLE_MS / 1000} s
              without edits
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className='shrink-0'>
                <Button
                  size='sm'
                  className='sc-hand-radius font-semibold max-[375px]:px-2'
                  disabled={!sendEnabled}
                  aria-keyshortcuts={SEND_ARIA_KEYSHORTCUTS}
                  data-testid='send-marks'
                  aria-label={
                    drafts > 0 ? `Send ${plural(drafts, "draft")}` : "Send"
                  }
                  onClick={() => void sendMarks(editor, onSendError)}>
                  <Send
                    aria-hidden='true'
                    className='hidden max-[375px]:block'
                  />
                  <span className='max-[375px]:sr-only'>
                    {sending ? "Sending…" : "Send"}
                  </span>
                  {drafts > 0 && !sending && (
                    <span
                      className='sc-hand-radius inline-grid h-5 min-w-5 place-items-center bg-primary-foreground/15 px-1.5 text-[11.5px] font-bold tabular-nums'
                      data-testid='send-count'>
                      {drafts}
                    </span>
                  )}
                  <KbdGroup aria-hidden='true' className='max-lg:hidden'>
                    {SEND_KBD_KEYS.map((key) => (
                      <Kbd
                        key={key}
                        className='bg-primary-foreground/10 text-primary-foreground/80'>
                        {key}
                      </Kbd>
                    ))}
                  </KbdGroup>
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side='bottom'>{sendHint}</TooltipContent>
          </Tooltip>
        </>
      )}
      {board.role === "owner" && <BoardSettings />}
      <BoardMenu autoSend={autoSend} />
      <HandNote pill={pill} />
    </section>
  );
}

/** How long the note about marks waiting for the agent stays up after a Send. */
const WAITING_NOTE_MS = 6000;

/** Where this tab's last Send went when no agent was listening for it. */
function waitingLine(sent: SentBatch, pill: PillState): string | null {
  if (sent.marks === 0 || pill === "listening" || pill === "offline")
    return null;
  const marks = plural(sent.marks, "mark");
  return pill === "no agent"
    ? `Sent ${marks}. They wait here until an agent connects.`
    : `Sent ${marks}. They wait here until the agent checks in.`;
}

/**
 * A short handwritten line under the island: a notice such as "Stopped following the agent", or,
 * for a few seconds after a Send no agent was listening for, where the marks are now.
 */
function HandNote({ pill }: { pill: PillState }) {
  const notice = useValue("sidecanvas notice", getNotice, []);
  const sent = useValue("sidecanvas last send", getLastSend, []);
  const received = useValue(
    "sidecanvas last send received",
    () => {
      const last = getLastSend();
      return last !== null && isSendReceived(last, getActivity());
    },
    [],
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (sent === null) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      sent.at + WAITING_NOTE_MS - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [sent]);
  const waiting =
    sent !== null && !received && now - sent.at < WAITING_NOTE_MS
      ? waitingLine(sent, pill)
      : null;
  const text = notice?.text ?? waiting;
  return (
    <p className='sc-hand-note' role='status' data-testid='hand-note'>
      {text && (
        <span
          className='sc-hand-note__line'
          key={notice ? `notice-${notice.id}` : `sent-${sent?.at}`}>
          {text}
        </span>
      )}
    </p>
  );
}

function Count({ value, noun }: { value: number; noun: string }) {
  return (
    <li>
      <span className='font-medium text-foreground'>{value}</span>{" "}
      {value === 1 ? noun : `${noun}s`}
    </li>
  );
}

function PillIcon({ state }: { state: PillState }) {
  if (state === "offline")
    return <WifiOff className='size-3.5' aria-hidden='true' />;
  if (state === "no agent")
    return <Unplug className='size-3.5' aria-hidden='true' />;
  return (
    <span className='size-1.5 rounded-full bg-current' aria-hidden='true' />
  );
}

/**
 * On phones the auto-send switch moves in here, so the top island fits beside tldraw's menu. Below
 * tldraw's tablet breakpoint undo and redo live here too, instead of in a third island stacked
 * over the toolbar (see `QuickActions` in ui.ts).
 */
function BoardMenu({ autoSend }: { autoSend: boolean }) {
  const editor = useEditor();
  const { role } = useBoardInfo();
  const narrow = !useIsWide();
  const canUndo = useValue("sidecanvas can undo", () => editor.getCanUndo(), [
    editor,
  ]);
  const canRedo = useValue("sidecanvas can redo", () => editor.getCanRedo(), [
    editor,
  ]);
  const scheme = useValue(
    "sidecanvas color scheme",
    () => editor.user.getUserPreferences().colorScheme ?? "dark",
    [editor],
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant='ghost' size='icon-sm' aria-label='Board options'>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        {role && (
          <>
            <DropdownMenuItem onSelect={() => location.assign("/")}>
              <LayoutGrid aria-hidden='true' />
              Your boards
            </DropdownMenuItem>
            <DropdownMenuItem asChild className='text-inherit no-underline'>
              <a href={SOURCE_URL} target='_blank' rel='noreferrer'>
                <Code aria-hidden='true' />
                Source code
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {role !== "view" && narrow && (
          <>
            <DropdownMenuItem
              disabled={!canUndo}
              onSelect={() => editor.undo()}>
              <Undo2 aria-hidden='true' />
              Undo
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!canRedo}
              onSelect={() => editor.redo()}>
              <Redo2 aria-hidden='true' />
              Redo
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {role !== "view" && (
          <>
            <DropdownMenuCheckboxItem
              className='sm:hidden'
              checked={autoSend}
              onCheckedChange={setAutoSendEnabled}>
              Auto-send
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator className='sm:hidden' />
          </>
        )}
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={scheme}
          onValueChange={(value) => {
            if (isColorScheme(value))
              editor.user.updateUserPreferences({ colorScheme: value });
          }}>
          {COLOR_SCHEMES.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon aria-hidden='true' />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
