import { Eye, Pencil, Share2, Terminal, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { useEditor } from "tldraw";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@sidecanvas/shared/text";
import { CopyField } from "./copy-field";
import { useBoardInfo } from "./board-context";
import {
  boardUrl,
  type Grant,
  type GrantRole,
  HOSTED,
  linkCommand,
  revokeGrantRoute,
} from "./hosted";
import { IslandOutline } from "./island-outline";
import { request } from "./server-api";

const grantTypes = {
  view: { name: "View link", icon: Eye },
  edit: { name: "Edit link", icon: Pencil },
  agent: { name: "Agent token", icon: Terminal },
};
type Issued = { id: string; token: string; role: GrantRole };

export function BoardSettings() {
  const editor = useEditor();
  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (open) editor.blur();
        else editor.focus();
      }}>
      <Dialog.Trigger asChild>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label='Board settings'
          title='Share or connect an agent'>
          <Share2 aria-hidden='true' />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className='fixed inset-0 z-[500] bg-black/40' />
        <Dialog.Content className='sc-ui sc-island sc-island--sketched fixed right-2 top-2 z-[501] flex max-h-[calc(100dvh-16px)] w-[min(414px,calc(100vw-16px))] flex-col font-sans text-sm text-foreground outline-none'>
          <IslandOutline seedKey='share' />
          <header className='flex items-center justify-between gap-2 pl-5 pr-3 pt-3'>
            <Dialog.Title className='font-semibold'>
              Board settings
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button
                size='icon-sm'
                variant='ghost'
                aria-label='Close settings'>
                <X />
              </Button>
            </Dialog.Close>
          </header>
          <div className='sc-scroll flex flex-col gap-5 overflow-auto p-5 pt-2'>
            <Dialog.Description className='text-muted-foreground'>
              Share a link with a person or connect a coding agent to this
              board.
            </Dialog.Description>
            <Grants />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Grants() {
  const { version } = useBoardInfo();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [issued, setIssued] = useState<Issued>();
  const [busy, setBusy] = useState(true);
  const [confirmId, setConfirmId] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const result = await request(HOSTED.grants);
    setGrants(result.grants);
  }

  useEffect(() => {
    refresh()
      .catch((error) => setError(errorMessage(error)))
      .finally(() => setBusy(false));
  }, []);

  async function change(action: { create: GrantRole } | { revoke: string }) {
    setBusy(true);
    setError("");
    setConfirmId("");
    try {
      if ("create" in action) {
        const role = action.create;
        const { id, token } = await request(HOSTED.createGrant, {
          json: { role },
        });
        setIssued({ id, token, role });
      } else {
        await request(revokeGrantRoute(action.revoke));
        if (issued?.id === action.revoke) setIssued(undefined);
      }
      await refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function createButton(role: GrantRole) {
    const { name, icon: Icon } = grantTypes[role];
    return (
      <Button
        size='sm'
        variant='ghost'
        className='bg-muted text-[13px]'
        disabled={busy}
        onClick={() => void change({ create: role })}>
        <Icon aria-hidden='true' /> Create {name.toLowerCase()}
      </Button>
    );
  }

  return (
    <>
      {issued ? (
        <div className='flex flex-col gap-3' key={issued.id}>
          {issued.role === "agent" && (
            <>
              <CopyField
                label='Run in your repo'
                value={linkCommand(version)}
              />
              <p className='text-muted-foreground'>
                Paste the token when prompted. Configure your agent to run{" "}
                <code>sidecanvas mcp</code>.
              </p>
            </>
          )}
          <CopyField
            label={grantTypes[issued.role].name}
            value={
              issued.role === "agent"
                ? issued.token
                : `${boardUrl}#share=${encodeURIComponent(issued.token)}`
            }
          />
          <p className='text-muted-foreground'>
            Copy it now. You can only see it once.
          </p>
          <Button
            className='sc-hand-radius self-end'
            size='sm'
            onClick={() => setIssued(undefined)}>
            Done
          </Button>
        </div>
      ) : (
        <>
          <section className='flex flex-col gap-2'>
            <h3 className='font-semibold'>Share links</h3>
            <p className='text-[13px] text-muted-foreground'>
              Anyone with the link can sign in to view the board. Editors can
              also draw and send marks.
            </p>
            <div className='flex flex-wrap gap-2'>
              {createButton("view")}
              {createButton("edit")}
            </div>
          </section>
          <section className='flex flex-col items-start gap-2'>
            <h3 className='font-semibold'>Agent access</h3>
            <p className='text-[13px] text-muted-foreground'>
              A token lets an agent read this board, make changes and resolve
              marks.
            </p>
            {createButton("agent")}
          </section>
        </>
      )}
      {error && (
        <p role='alert' className='text-human-ink'>
          {error}
        </p>
      )}
      <section className='border-t border-border pt-4'>
        <h3 className='font-semibold'>Active links and tokens</h3>
        {!grants.length && (
          <p className='mt-2 text-[13px] text-muted-foreground'>
            {busy ? "Loading…" : "No links or tokens yet."}
          </p>
        )}
        <ul>
          {grants.map(({ id, role, createdAt }) => {
            const { name, icon: Icon } = grantTypes[role];
            return (
              <li
                className='mt-3 flex flex-wrap items-center justify-between gap-2'
                key={id}>
                <div className='flex items-center gap-2'>
                  <Icon
                    className='size-4 text-muted-foreground'
                    aria-hidden='true'
                  />
                  <div>
                    <p className='text-[13px]'>
                      {name}{" "}
                      <span className='font-mono text-xs text-muted-foreground'>
                        {id.slice(-6)}
                      </span>
                    </p>
                    <time
                      className='text-xs text-muted-foreground'
                      dateTime={createdAt}>
                      {new Date(createdAt).toLocaleString()}
                    </time>
                  </div>
                </div>
                {confirmId === id ? (
                  <div className='flex gap-1'>
                    <Button
                      size='sm'
                      variant='ghost'
                      onClick={() => setConfirmId("")}>
                      Cancel
                    </Button>
                    <Button
                      size='sm'
                      disabled={busy}
                      onClick={() => void change({ revoke: id })}>
                      Confirm revoke
                    </Button>
                  </div>
                ) : (
                  <Button
                    size='sm'
                    variant='ghost'
                    disabled={busy}
                    onClick={() => setConfirmId(id)}>
                    Revoke
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
