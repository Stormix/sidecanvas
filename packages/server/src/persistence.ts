import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import type { SerializedSchema, UnknownRecord } from "@tldraw/store";
import type { RoomSnapshot } from "@tldraw/sync-core";
import * as z from "zod";
import { errorMessage } from "@sidecanvas/shared/text";

const SAVE_DEBOUNCE_MS = 300;
/** Windows refuses a rename while another process (indexer, antivirus, editor) holds the target. */
const RENAME_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_ATTEMPTS = 10;
const RENAME_BACKOFF_MS = 25;

function isRetryableRename(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    RENAME_RETRY_CODES.has(error.code)
  );
}

export function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

function tempPathFor(file: string): string {
  return `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
}

/** Writes to a sibling temp file, then renames it over `file`, so readers never see half a file. */
export async function writeFileAtomic(
  file: string,
  data: string | Uint8Array,
  mode?: number,
): Promise<void> {
  const temp = tempPathFor(file);
  await writeFile(
    temp,
    data,
    mode === undefined ? "utf8" : { encoding: "utf8", mode },
  );
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(temp, file);
        return;
      } catch (error) {
        if (!isRetryableRename(error) || attempt >= RENAME_ATTEMPTS)
          throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, RENAME_BACKOFF_MS * attempt),
        );
      }
    }
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** The synchronous twin of writeFileAtomic, for `process.on('exit')`, where nothing async runs. */
export function writeFileAtomicSync(
  file: string,
  data: string,
  mode?: number,
): void {
  const temp = tempPathFor(file);
  writeFileSync(
    temp,
    data,
    mode === undefined ? "utf8" : { encoding: "utf8", mode },
  );
  const pause = new Int32Array(new SharedArrayBuffer(4));
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        renameSync(temp, file);
        return;
      } catch (error) {
        if (!isRetryableRename(error) || attempt >= RENAME_ATTEMPTS)
          throw error;
        Atomics.wait(pause, 0, 0, RENAME_BACKOFF_MS * attempt);
      }
    }
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

const recordSchema = z.custom<UnknownRecord>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "typeName" in value &&
    typeof value.typeName === "string",
  { message: "expected a record with id and typeName" },
);

const serializedSchemaSchema = z.custom<SerializedSchema>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "schemaVersion" in value &&
    typeof value.schemaVersion === "number",
  { message: "expected a serialized tldraw schema" },
);

export const roomSnapshotSchema = z.object({
  clock: z.number().optional(),
  documentClock: z.number().optional(),
  documents: z.array(
    z.object({ state: recordSchema, lastChangedClock: z.number() }),
  ),
  tombstones: z.record(z.string(), z.number()).optional(),
  tombstoneHistoryStartsAtClock: z.number().optional(),
  schema: serializedSchemaSchema.optional(),
}) satisfies z.ZodType<RoomSnapshot>;

/** Null when the file does not exist. Throws when it exists but is not a RoomSnapshot. */
export async function loadRoomSnapshot(
  file: string,
): Promise<RoomSnapshot | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${file} is not valid JSON (${errorMessage(error)}); fix or move it away`,
      { cause: error },
    );
  }
  const parsed = roomSnapshotSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `${file} is not a sidecanvas board snapshot; fix or move it away`,
    );
  }
  return parsed.data;
}

function serialize(snapshot: RoomSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

/** Debounced, atomic persistence of the room snapshot. Saves never overlap. */
export class SnapshotSaver {
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;
  private running: Promise<void> | null = null;

  constructor(
    private readonly file: string,
    private readonly snapshot: () => RoomSnapshot,
    private readonly onError: (error: unknown) => void,
  ) {}

  schedule(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, SAVE_DEBOUNCE_MS);
  }

  /** Writes now if anything changed, and resolves once every pending change is on disk. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.running) await this.running;
    if (!this.dirty) return;
    this.dirty = false;
    this.running = writeFileAtomic(this.file, serialize(this.snapshot()))
      .catch((error: unknown) => {
        this.dirty = true;
        this.onError(error);
      })
      .finally(() => {
        this.running = null;
      });
    await this.running;
  }

  /** Last-chance save when the process exits with changes still pending. */
  flushSync(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty && !this.running) return;
    this.dirty = false;
    writeFileAtomicSync(this.file, serialize(this.snapshot()));
  }
}
