/**
 * Crash-safe storage for `.muse.jsonl` recordings.
 *
 * Lines are buffered in memory and flushed every FLUSH_MS or FLUSH_BYTES to a NEW part file in the
 * browser's origin private file system (OPFS): calibration/<name>/part-000001.jsonl, ... Each part
 * is closed as soon as it is written, so it is committed to disk at once; a crash, a closed tab or
 * a dead battery loses at most the unflushed buffer (about 2 s). A 10-minute session is 15 to 25 MB
 * and never sits in memory: only the current buffer does. Export joins the parts into one Blob,
 * which the browser backs with the files, not with memory.
 *
 * Where OPFS is missing (old browsers, some private windows) the parts are kept as in-memory Blobs
 * for the life of the page, and `persistent` says so.
 */

export const FLUSH_MS = 2000;
export const FLUSH_BYTES = 512 * 1024;
const ROOT = 'calibration';

export interface SavedRecording {
  name: string;
  bytes: number;
  parts: number;
  /** True when the last line is a footer. */
  complete: boolean;
  /** Last modified, ms since 1970, or null. */
  modified: number | null;
}

interface Backend {
  persistent: boolean;
  writePart(name: string, index: number, text: string): Promise<void>;
  parts(name: string): Promise<File[] | Blob[]>;
  names(): Promise<string[]>;
  remove(name: string): Promise<void>;
}

type DirHandle = FileSystemDirectoryHandle & {
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

class OpfsBackend implements Backend {
  readonly persistent = true;
  private root: Promise<DirHandle>;
  constructor() {
    this.root = navigator.storage.getDirectory().then((d) => d.getDirectoryHandle(ROOT, { create: true })) as Promise<DirHandle>;
  }
  private async dir(name: string, create: boolean): Promise<DirHandle> {
    return (await (await this.root).getDirectoryHandle(name, { create })) as DirHandle;
  }
  async writePart(name: string, index: number, text: string): Promise<void> {
    const d = await this.dir(name, true);
    const fh = await d.getFileHandle(partName(index), { create: true });
    const w = await fh.createWritable();
    await w.write(text);
    await w.close();
  }
  async parts(name: string): Promise<File[]> {
    const d = await this.dir(name, false);
    const files: [string, File][] = [];
    for await (const [n, h] of d.entries!()) {
      if (h.kind === 'file' && n.startsWith('part-')) files.push([n, await (h as FileSystemFileHandle).getFile()]);
    }
    files.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return files.map((f) => f[1]);
  }
  async names(): Promise<string[]> {
    const out: string[] = [];
    for await (const [n, h] of (await this.root).entries!()) if (h.kind === 'directory') out.push(n);
    return out.sort().reverse();
  }
  async remove(name: string): Promise<void> {
    await (await this.root).removeEntry(name, { recursive: true });
  }
}

class MemoryBackend implements Backend {
  readonly persistent = false;
  private store = new Map<string, Blob[]>();
  async writePart(name: string, index: number, text: string): Promise<void> {
    const parts = this.store.get(name) ?? [];
    parts[index - 1] = new Blob([text], { type: 'application/x-ndjson' });
    this.store.set(name, parts);
  }
  async parts(name: string): Promise<Blob[]> {
    return (this.store.get(name) ?? []).filter(Boolean);
  }
  async names(): Promise<string[]> {
    return [...this.store.keys()].sort().reverse();
  }
  async remove(name: string): Promise<void> {
    this.store.delete(name);
  }
}

function partName(i: number): string {
  return `part-${String(i).padStart(6, '0')}.jsonl`;
}

function opfsAvailable(): boolean {
  try {
    return typeof navigator !== 'undefined' && !!navigator.storage && typeof navigator.storage.getDirectory === 'function' &&
      typeof (globalThis as { FileSystemFileHandle?: { prototype?: { createWritable?: unknown } } }).FileSystemFileHandle?.prototype?.createWritable === 'function';
  } catch {
    return false;
  }
}

/** One recording being written. */
export class JsonlWriter {
  private buf: string[] = [];
  private bufBytes = 0;
  private part = 0;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  /** Bytes handed to storage so far (flushed). */
  flushedBytes = 0;
  /** Bytes written including the unflushed buffer. */
  totalBytes = 0;
  /** The last storage error, if a flush failed. */
  error: string | null = null;
  readonly name: string;
  private readonly backend: Backend;

  constructor(name: string, backend: Backend) {
    this.name = name;
    this.backend = backend;
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
  }

  line(rec: unknown): void {
    if (this.closed) return;
    const s = JSON.stringify(rec) + '\n';
    this.buf.push(s);
    this.bufBytes += s.length;
    this.totalBytes += s.length;
    if (this.bufBytes >= FLUSH_BYTES) void this.flush();
  }

  /** Write the buffer as the next part. Resolves when it is on disk. */
  flush(): Promise<void> {
    if (this.buf.length === 0) return this.chain;
    const text = this.buf.join('');
    this.buf = [];
    this.bufBytes = 0;
    const index = ++this.part;
    this.chain = this.chain.then(async () => {
      try {
        await this.backend.writePart(this.name, index, text);
        this.flushedBytes += text.length;
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        console.error('[recorder] flush failed', e);
      }
    });
    return this.chain;
  }

  async close(): Promise<void> {
    if (this.closed) return this.chain;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
    this.closed = true;
  }
}

export class JsonlStore {
  private readonly backend: Backend;
  constructor(backend?: Backend) {
    this.backend = backend ?? (opfsAvailable() ? new OpfsBackend() : new MemoryBackend());
  }
  /** True when recordings survive a reload (OPFS). */
  get persistent(): boolean {
    return this.backend.persistent;
  }
  create(name: string): JsonlWriter {
    return new JsonlWriter(name, this.backend);
  }
  async list(): Promise<SavedRecording[]> {
    const out: SavedRecording[] = [];
    for (const name of await this.backend.names()) {
      try {
        const parts = await this.backend.parts(name);
        if (!parts.length) continue;
        const bytes = parts.reduce((s, p) => s + p.size, 0);
        const last = parts[parts.length - 1];
        const tail = await last.slice(Math.max(0, last.size - 400)).text();
        const lastLine = tail.trimEnd().split('\n').pop() ?? '';
        const modified = 'lastModified' in last ? (last as File).lastModified : null;
        out.push({ name, bytes, parts: parts.length, complete: lastLine.includes('"type":"footer"'), modified });
      } catch {
        // a half-created directory: skip
      }
    }
    return out;
  }
  /** The whole recording as one Blob (file-backed under OPFS). */
  async blob(name: string): Promise<Blob> {
    return new Blob(await this.backend.parts(name), { type: 'application/x-ndjson' });
  }
  async remove(name: string): Promise<void> {
    await this.backend.remove(name);
  }
}

/** gzip a Blob with the browser's CompressionStream, or null where it is missing. */
export async function gzipBlob(b: Blob): Promise<Blob | null> {
  const CS = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
  if (!CS) return null;
  return new Response(b.stream().pipeThrough(new CS('gzip'))).blob();
}

/** Save a Blob as a download. */
export function downloadBlob(b: Blob, fileName: string): void {
  const url = URL.createObjectURL(b);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export { MemoryBackend };
