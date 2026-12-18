import { getAssetUrlsByImport } from "@tldraw/assets/imports.vite";
import {
  useSync,
  TLRemoteSyncError,
  TLSyncErrorCloseEventReason,
} from "@tldraw/sync";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DefaultColorStyle,
  DefaultDashStyle,
  DefaultFontStyle,
  defaultBindingUtils,
  type Editor,
  Tldraw,
} from "tldraw";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { SessionResponse } from "@sidecanvas/shared/api";
import { SYNC_PATH } from "@sidecanvas/shared/constants";
import { errorMessage } from "@sidecanvas/shared/text";
import { refreshActivity } from "./activity";
import { assetStore } from "./asset-store";
import { registerAuthorship } from "./authorship";
import { BoardContext, type BoardInfo } from "./board-context";
import { registerAgentEntrances } from "./entrances";
import { registerFollow } from "./follow";
import { loadHandwritingFonts } from "./fonts";
import { type BoardRole, boardBase } from "./hosted";
import { registerMoments } from "./moments";
import { fetchSession } from "./server-api";
import { handleServerMessage } from "./server-messages";
import { syncDocumentTheme, themes } from "./theme";
import {
  components,
  customShapeUtils,
  options,
  overrides,
  syncShapeUtils,
} from "./ui";

const assetUrls = getAssetUrlsByImport();

/** Same origin as the page, so it works behind Vite's dev proxy and from the board server alike. */
async function getSyncUri(): Promise<string> {
  await fetchSession();
  const url = new URL(boardBase + SYNC_PATH, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

/** Human marks default to pink, hand-drawn strokes and the draw font. */
function prepareEditor(editor: Editor): () => void {
  editor.setStyleForNextShapes(DefaultColorStyle, "light-red", {
    history: "ignore",
  });
  editor.setStyleForNextShapes(DefaultDashStyle, "draw", { history: "ignore" });
  editor.setStyleForNextShapes(DefaultFontStyle, "draw", { history: "ignore" });
  loadHandwritingFonts(editor);
  const cleanups = [
    registerAuthorship(editor),
    registerAgentEntrances(editor),
    registerMoments(editor),
    registerFollow(editor),
    syncDocumentTheme(editor),
  ];
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

type SessionState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; session: SessionResponse };

export function App({ role }: { role?: BoardRole }) {
  const [attempt, setAttempt] = useState(0);
  return (
    <SessionGate
      key={attempt}
      onRetry={() => setAttempt((n) => n + 1)}
      role={role}
    />
  );
}

/** Loads GET /api/session once per mount; App remounts it to retry. */
function SessionGate({
  onRetry,
  role,
}: {
  onRetry: () => void;
  role?: BoardRole;
}) {
  const [state, setState] = useState<SessionState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    fetchSession().then(
      (session) => {
        if (cancelled) return;
        document.title = `${session.board.name} – sidecanvas`;
        setState({ status: "ready", session });
      },
      (error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: errorMessage(error),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  switch (state.status) {
    case "loading":
      return <StatusScreen title='Connecting to the board…' />;
    case "error":
      return (
        <StatusScreen
          title="Can't reach the board server"
          detail={
            role
              ? state.message
              : `Start it with "sidecanvas serve" in your repo, then try again. (${state.message})`
          }
          action={{
            label: "Try again",
            onClick: role ? () => location.reload() : onRetry,
          }}
        />
      );
    case "ready":
      return <Board session={state.session} role={role} />;
  }
}

function Board({
  session,
  role,
}: {
  session: SessionResponse;
  role?: BoardRole;
}) {
  const editorRef = useRef<Editor | null>(null);
  const onCustomMessageReceived = useCallback((data: unknown) => {
    handleServerMessage(editorRef.current, data);
  }, []);

  const store = useSync({
    uri: getSyncUri,
    assets: assetStore,
    shapeUtils: syncShapeUtils,
    bindingUtils: defaultBindingUtils,
    onCustomMessageReceived,
  });

  const handleMount = useCallback(
    (editor: Editor) => {
      editorRef.current = editor;
      if (role === "view") editor.updateInstanceState({ isReadonly: true });
      const cleanup = prepareEditor(editor);
      return () => {
        cleanup();
        editorRef.current = null;
      };
    },
    [role],
  );

  const connection =
    store.status === "synced-remote" ? store.connectionStatus : "offline";
  const board = useMemo<BoardInfo>(
    () => ({
      name: session.board.name,
      connection,
      role,
      version: session.version,
    }),
    [session.board.name, connection, role, session.version],
  );

  useEffect(() => {
    if (connection === "online") void refreshActivity();
  }, [connection]);

  if (store.status === "error") {
    if (role && store.error instanceof TLRemoteSyncError) {
      if (store.error.reason === TLSyncErrorCloseEventReason.NOT_AUTHENTICATED)
        return (
          <StatusScreen
            title='Your session expired'
            detail='Sign in again to continue on this board.'
            action={{
              label: "Sign in",
              onClick: () =>
                location.assign(
                  `/auth/login?next=${encodeURIComponent(boardBase)}`,
                ),
            }}
          />
        );
      if (store.error.reason === TLSyncErrorCloseEventReason.FORBIDDEN)
        return (
          <StatusScreen
            title='Board access changed'
            detail='Check your remaining access or ask the owner for a new link.'
            action={{ label: "Check access", onClick: () => location.reload() }}
          />
        );
    }
    return (
      <StatusScreen
        title='The board connection failed'
        detail={store.error.message}
        action={{ label: "Reload", onClick: () => window.location.reload() }}
      />
    );
  }

  return (
    <BoardContext.Provider value={board}>
      <TooltipProvider>
        <main className='sc-app' aria-label={`${session.board.name} board`}>
          <Tldraw
            store={store}
            shapeUtils={customShapeUtils}
            components={components}
            overrides={overrides}
            options={options}
            assetUrls={assetUrls}
            colorScheme='dark'
            themes={themes}
            licenseKey={
              session.tldrawLicenseKey ??
              import.meta.env.VITE_TLDRAW_LICENSE_KEY
            }
            onMount={handleMount}
          />
        </main>
      </TooltipProvider>
    </BoardContext.Provider>
  );
}

function StatusScreen(props: {
  title: string;
  detail?: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <main className='sc-ui fixed inset-0 grid place-items-center bg-background p-6 font-sans text-foreground'>
      <div
        className='flex max-w-[420px] flex-col items-center gap-3 text-center'
        role={props.action ? "alert" : "status"}>
        <h1 className='text-lg font-semibold'>{props.title}</h1>
        {props.detail && (
          <p className='text-sm leading-relaxed text-muted-foreground'>
            {props.detail}
          </p>
        )}
        {props.action && (
          <Button
            className='sc-hand-radius mt-1 font-semibold'
            onClick={props.action.onClick}>
            {props.action.label}
          </Button>
        )}
      </div>
    </main>
  );
}
