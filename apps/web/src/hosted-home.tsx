import {
  ArrowLeft,
  ArrowUpRight,
  Code,
  LayoutGrid,
  LogOut,
  Plus,
  UserRound,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SOURCE_URL } from "@sidecanvas/shared/constants";
import { errorMessage } from "@sidecanvas/shared/text";
import { App } from "./app";
import markDark from "./brand/mark-dark.svg";
import markLight from "./brand/mark-light.svg";
import logoDark from "./brand/sidecanvas-dark.svg";
import logoLight from "./brand/sidecanvas-light.svg";
import { CopyField } from "./copy-field";
import { type Account, type BoardRole, boardBase, HOSTED } from "./hosted";
import { IslandOutline } from "./island-outline";
import { request } from "./server-api";
import "./hosted.css";

type Page =
  | { type: "account"; account: Account }
  | { type: "board"; role: BoardRole }
  | { type: "error"; message: string };

/** Strip the secret before sign-in. Only this tab needs it for the round trip through Shoo. */
async function openPage(): Promise<Page> {
  const key = `sidecanvas:join:${boardBase}`;
  const shared = new URLSearchParams(location.hash.slice(1)).get("share");
  if (boardBase && shared) {
    history.replaceState(null, "", boardBase);
    sessionStorage.setItem(key, shared);
  }
  const account = await request(HOSTED.me);
  if (!account.id || !boardBase) return { type: "account", account };
  const token = sessionStorage.getItem(key);
  if (token) {
    try {
      await request(HOSTED.join, { json: { token } });
    } finally {
      sessionStorage.removeItem(key);
    }
  }
  const { role } = await request(HOSTED.access);
  return { type: "board", role };
}

// StrictMode remounts the page. A shared link should be redeemed only once.
let opening: Promise<Page> | undefined;

export function HostedHome() {
  const [page, setPage] = useState<Page>();
  useEffect(() => {
    opening ??= openPage().catch((error) => ({
      type: "error",
      message: errorMessage(error),
    }));
    void opening.then(setPage);
    function handleHash() {
      if (boardBase && location.hash.startsWith("#share=")) location.reload();
    }
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);
  if (page?.type === "board") return <App role={page.role} />;
  return (
    <main className='sc-ui sc-dot-grid sc-home fixed inset-0 grid place-items-center overflow-auto p-5 text-sm text-foreground'>
      {!page ? (
        <p role='status'>Opening sidecanvas…</p>
      ) : page.type === "error" ? (
        <div
          role='alert'
          className='flex max-w-sm flex-col items-center gap-4 text-center'>
          <h1 className='sc-home-title'>
            Couldn’t open {boardBase ? "this board" : "sidecanvas"}
          </h1>
          <p className='text-muted-foreground'>{page.message}</p>
          <div className='flex gap-2'>
            {boardBase && (
              <Button asChild variant='ghost'>
                <a href='/'>Your boards</a>
              </Button>
            )}
            <Button onClick={() => location.reload()}>Try again</Button>
          </div>
        </div>
      ) : page.account.id ? (
        <BoardList
          id={page.account.id}
          canCreate={page.account.canCreate}
          boards={page.account.boards}
        />
      ) : (
        <SignIn dev={page.account.devAuth} />
      )}
    </main>
  );
}

function SignIn({ dev }: { dev: boolean }) {
  return (
    <section className='flex max-w-sm flex-col items-center gap-4 text-center'>
      <h1 className='mb-2 w-[min(290px,78vw)]'>
        <img
          src={logoLight}
          alt='sidecanvas'
          width='924'
          height='204'
          className='block h-auto w-full dark:hidden'
        />
        <img
          src={logoDark}
          alt='sidecanvas'
          width='646'
          height='144'
          className='hidden h-auto w-full dark:block'
        />
      </h1>
      <p className='max-w-[30ch] text-balance text-base text-muted-foreground'>
        {boardBase
          ? "Sign in to open this shared board."
          : "Sketch with your coding agent on the same whiteboard."}
      </p>
      <Button asChild className='sc-hand-radius mt-2 font-semibold'>
        <a
          href={`/auth/login?next=${encodeURIComponent(boardBase || location.pathname)}`}>
          {dev ? "Sign in locally" : "Sign in with Shoo"}{" "}
          <ArrowUpRight aria-hidden='true' />
        </a>
      </Button>
    </section>
  );
}

function BoardList({
  id,
  canCreate,
  boards,
}: { id: string } & Pick<Account, "canCreate" | "boards">) {
  const profile = location.pathname === "/me";
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function createBoard(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const board = await request(HOSTED.createBoard, {
        json: { name: name.trim() },
      });
      location.assign(`/b/${board.id}`);
    } catch (error) {
      setError(errorMessage(error));
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await request(HOSTED.logout);
      location.replace("/");
    } catch (error) {
      setError(errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <section className='sc-island sc-island--sketched relative flex w-full max-w-[460px] min-w-0 flex-col gap-5 p-5 sm:p-6'>
      <IslandOutline seedKey='boards' />
      <header className='flex items-center justify-between gap-2'>
        <h1 className='sc-home-title flex items-center gap-2'>
          <img
            width='26'
            height='26'
            alt=''
            src={markLight}
            className='dark:hidden'
          />
          <img
            width='26'
            height='26'
            alt=''
            src={markDark}
            className='hidden dark:block'
          />
          {profile ? "Account" : "Your boards"}
        </h1>
        <Button asChild variant='ghost' size='sm'>
          {profile ? (
            <a href='/'>
              <ArrowLeft aria-hidden='true' /> Your boards
            </a>
          ) : (
            <a href='/me'>
              <UserRound aria-hidden='true' /> Account
            </a>
          )}
        </Button>
      </header>
      {profile ? (
        <>
          <CopyField label='Shoo ID' value={id} />
          <p className='text-muted-foreground'>
            Signed in. You can create boards.
          </p>
          <div className='flex items-center justify-between gap-2'>
            <Button asChild variant='ghost' size='sm'>
              <a href={SOURCE_URL} target='_blank' rel='noreferrer'>
                <Code aria-hidden='true' /> Source code
              </a>
            </Button>
            <Button
              variant='ghost'
              size='sm'
              disabled={busy}
              onClick={() => void signOut()}>
              <LogOut aria-hidden='true' /> Sign out
            </Button>
          </div>
        </>
      ) : (
        <>
          {canCreate && (
            <form className='flex gap-2 max-sm:flex-col' onSubmit={createBoard}>
              <input
                className='h-9 min-w-0 grow rounded-md border border-input bg-background px-3 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring'
                aria-label='Board name'
                placeholder='Board name'
                maxLength={100}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                className='sc-hand-radius'
                disabled={busy || !name.trim()}
                type='submit'>
                <Plus aria-hidden='true' />{" "}
                {busy ? "Creating…" : "Create board"}
              </Button>
            </form>
          )}
          {boards.length > 0 ? (
            <ul className='flex flex-col gap-1'>
              {boards.map(({ id, name }) => (
                <li key={id}>
                  <Button
                    asChild
                    variant='ghost'
                    className='w-full justify-start gap-3'>
                    <a href={`/b/${id}`}>
                      <LayoutGrid
                        aria-hidden='true'
                        className='text-muted-foreground'
                      />
                      <span className='truncate'>{name}</span>
                      <ArrowUpRight
                        aria-hidden='true'
                        className='ml-auto text-muted-foreground'
                      />
                    </a>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-muted-foreground'>
              Give your first board a name to get started.
            </p>
          )}
        </>
      )}
      {error && (
        <p role='alert' className='text-human-ink'>
          {error}
        </p>
      )}
    </section>
  );
}
