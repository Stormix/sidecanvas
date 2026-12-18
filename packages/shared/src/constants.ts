import type { TLPageId } from "@tldraw/tlschema";

export const APP_NAME = "sidecanvas";
/** Hosted boards link here. A modified hosted deployment points it at its own source (AGPL §13). */
export const SOURCE_URL = "https://github.com/Stormix/sidecanvas";

/** Bumped on any breaking change to the HTTP or tab protocol. Reported by GET /api/health. */
export const API_VERSION = 1;

/** Per-repo directory, relative to the board root. */
export const SIDECANVAS_DIR = ".sidecanvas";
/** The persisted RoomSnapshot (never a TLEditorSnapshot). Safe to commit. */
export const BOARD_FILE = "board.json";
/** The discovery file (ServerInfo). Gitignored; written with mode 0o600. */
export const SERVER_INFO_FILE = "server.json";
export const ASSETS_DIR = "assets";
export const SERVER_INFO_FILE_MODE = 0o600;

export const HOST = "127.0.0.1";
export const DEFAULT_PORT = 7420;
export const PORT_SCAN_COUNT = 20;
/** Vite's dev server port (`pnpm dev`). */
export const VITE_DEV_PORT = 5173;

export const ENV = {
  port: "SIDECANVAS_PORT",
  root: "SIDECANVAS_ROOT",
  licenseKey: "SIDECANVAS_TLDRAW_LICENSE_KEY",
  devOrigin: "SIDECANVAS_DEV_ORIGIN",
} as const;

export const SYNC_PATH = "/sync";
export const API_PREFIX = "/api";
export const ASSETS_URL_PREFIX = "/assets/";
/**
 * Repo files the local board server serves to embeds. `/repo/<path>` needs the session cookie and
 * redirects to `/repo/~<key>/<path>`, which serves the file with a CSP sandbox so it runs in an
 * opaque origin and cannot call the board API.
 */
export const REPO_FILES_PREFIX = "/repo/";
/** Vite's `build.assetsDir`. Must differ from ASSETS_URL_PREFIX, which serves board images. */
export const WEB_BUNDLE_DIR = "_app";
/** Cookie name prefix; the server appends `_<port>` (cookies are scoped by host, not port). */
export const SESSION_COOKIE = "sidecanvas_session";
export const AUTH_HEADER = "authorization";
export const AUTH_SCHEME = "Bearer";

export const DEFAULT_PAGE_ID = "page:page" as TLPageId;

/** Key under TLDocument.meta where the server keeps the batch log and agent status. */
export const DOC_META_KEY = "sidecanvas";
export const MAX_BATCH_HISTORY = 100;

export const MAX_ASSET_BYTES = 25 * 1024 * 1024;
/** JSON bodies may carry one base64 image (4/3 of its bytes) plus 1 MB of fields. */
export const MAX_JSON_BODY_BYTES =
  Math.ceil((MAX_ASSET_BYTES * 4) / 3) + 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];
export const IMAGE_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const satisfies Record<AllowedImageMimeType, string>;
/** Stored asset file names: lowercase hex content hash plus extension. GET /assets/:file accepts only these. */
export const ASSET_FILE_PATTERN = /^[0-9a-f]{16,64}\.(png|jpg|gif|webp)$/;

export const WAIT_DEFAULT_TIMEOUT_S = 50;
export const WAIT_MAX_TIMEOUT_S = 25 * 60;
/**
 * While GET /api/wait is open the server writes one space this often, after sending headers at once.
 * Leading whitespace is valid JSON, and it keeps undici's 300 s headers/body timeouts from firing.
 */
export const WAIT_HEARTBEAT_MS = 20_000;
/** The agent shows as `listening` for this long after its last wait ends, so re-arming doesn't flicker. */
export const LISTENING_GRACE_MS = 10_000;
/** POST /api/send waits up to this long for the tab's latest draft edits to sync. */
export const SEND_SYNC_GRACE_MS = 2_000;

export const MAX_THINKING_NOTES = 20;
export const MAX_THINKING_TEXT_LENGTH = 500;
/** AgentActivity keeps at most this many actions, from the current and the previous batch only. */
export const MAX_ACTIVITY_ACTIONS = 100;
/** The `sidecanvas/activity` push leaves this long after the first change it carries. */
export const ACTIVITY_PUSH_DELAY_MS = 100;

export const SCREENSHOT_TIMEOUT_MS = 15_000;
export const SCREENSHOT_DEFAULT_MAX_EDGE = 1568;
export const SCREENSHOT_MAX_EDGE_LIMIT = 4096;
export const SCREENSHOT_DEFAULT_PADDING = 32;

export const BOARD_DEFAULT_LIMIT = 200;
export const BOARD_MAX_LIMIT = 500;

/** A stroke whose ends are closer than this fraction of its bbox diagonal counts as closed. */
export const CLOSED_STROKE_RATIO = 0.12;
/** A closed stroke circles a shape when at least this fraction of the shape's bounds is inside it. */
export const ENCLOSE_RATIO = 0.6;
/** Notes and text with no overlap point at the nearest shape within this page distance. */
export const NEAR_DISTANCE = 400;
/** Unbound arrow terminals hit shapes whose bounds, grown by this margin, contain the terminal. */
export const ARROW_TERMINAL_MARGIN = 8;
export const MAX_TARGETS_PER_MARK = 8;

export const LAYOUT_GAP = 40;

export const MAX_TEXT_LENGTH = 20_000;
export const MAX_RESOLUTION_LENGTH = 500;
export const MAX_STATUS_TEXT_LENGTH = 200;
export const MAX_IDS_PER_REQUEST = 500;
export const MAX_DRAW_SHAPES = 200;
export const MAX_STROKE_POINTS = 2000;
export const MAX_DRAW_COORDINATE = 100_000;
export const SUMMARY_TEXT_LENGTH = 60;
/** Quoted text in the activity feed, short enough that a timeline row still names its target. */
export const ACTIVITY_TEXT_LENGTH = 24;
