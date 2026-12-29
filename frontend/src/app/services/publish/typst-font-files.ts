/**
 * How long the downloads may stand still before the book goes without the rest.
 * They share the connection: on a slow one each can take a minute, and some
 * don't start until others are done.
 */
const STALL_MS = 10_000;

/** Downloads the font files of one book. */
export class FontFiles {
  private readonly stalled = new AbortController();
  private watch: ReturnType<typeof setTimeout> | undefined;
  private running = 0;

  /** @param folder The address of the folder with the files. */
  constructor(private readonly folder: string) {}

  /** The content of a file, or null if it can't be had. */
  readonly load = async (name: string): Promise<Uint8Array | null> => {
    this.running++;
    this.noteProgress();
    try {
      const response = await fetch(new URL(name, this.folder), {
        signal: this.stalled.signal,
      });
      // A server may answer a missing file with the app's own page.
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok || type.startsWith('text/html')) return null;
      return await this.read(response);
    } catch {
      // Offline, blocked, or cut off. The other fonts may be enough.
      return null;
    } finally {
      this.running--;
      if (this.running === 0) clearTimeout(this.watch);
    }
  };

  private noteProgress(): void {
    clearTimeout(this.watch);
    this.watch = setTimeout(() => this.stalled.abort(), STALL_MS);
  }

  /** Reads an answer to its end. Every piece that arrives is progress. */
  private async read(response: Response): Promise<Uint8Array> {
    const reporter = new TransformStream<Uint8Array, Uint8Array>({
      transform: (piece, controller) => {
        this.noteProgress();
        controller.enqueue(piece);
      },
    });
    const body = response.body?.pipeThrough(reporter);
    return new Uint8Array(await new Response(body).arrayBuffer());
  }
}
