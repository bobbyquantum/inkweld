import { TypesettingError, type TypesettingFailure } from './typst-typesetter';

/** An error loses its own fields on the way, so they are sent apart. */
type Answer<Result> =
  | { result: Result }
  | { failure: TypesettingFailure; message: string; pages?: number };

/** The worker's side of the connection to the page. */
interface Connection<Request> {
  onmessage: ((event: MessageEvent<Request>) => unknown) | null;
}

/**
 * Has a worker of `TypstService` do something. Every request brings a channel
 * of its own, on which the answer comes back.
 *
 * @param signal Stops the waiting. The promise is then rejected with its reason.
 * @param file A file in the request. It goes over without being copied.
 * @throws TypesettingError if the worker can't do it, or breaks down.
 */
export async function askWorker<Result>(
  worker: Worker,
  request: object,
  signal: AbortSignal,
  file?: Uint8Array
): Promise<Result> {
  signal.throwIfAborted();
  const { port1: here, port2: there } = new MessageChannel();
  const over = new AbortController();
  try {
    const answer = await new Promise<Answer<Result>>((resolve, reject) => {
      here.onmessage = ({ data }: MessageEvent<Answer<Result>>) =>
        resolve(data);
      worker.addEventListener(
        'error',
        ({ message }) => reject(new TypesettingError('engine', message)),
        { signal: over.signal }
      );
      signal.addEventListener('abort', () => reject(signal.reason as Error), {
        signal: over.signal,
      });
      worker.postMessage(request, file ? [there, file.buffer] : [there]);
    });
    if ('result' in answer) return answer.result;
    throw new TypesettingError(answer.failure, answer.message, answer.pages);
  } finally {
    over.abort();
    here.close();
  }
}

/**
 * Answers the requests of the page, in the worker.
 *
 * @param fileIn The file in a result, which goes over without being copied.
 */
export function answerRequests<Request, Result>(
  connection: Connection<Request>,
  work: (request: Request) => Promise<Result>,
  fileIn: (result: Result) => Uint8Array | null = () => null
): void {
  connection.onmessage = async ({ data, ports: [there] }) => {
    const answer = await answerTo(data, work);
    const file = 'result' in answer ? fileIn(answer.result) : null;
    there.postMessage(answer, file ? [file.buffer] : []);
  };
}

async function answerTo<Request, Result>(
  request: Request,
  work: (request: Request) => Promise<Result>
): Promise<Answer<Result>> {
  try {
    return { result: await work(request) };
  } catch (error) {
    if (!(error instanceof TypesettingError)) {
      return { failure: 'engine', message: String(error) };
    }
    const { failure, message, pages } = error;
    return { failure, message, pages };
  }
}
