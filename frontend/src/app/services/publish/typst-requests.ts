import type { typesetWithAppFiles } from './typst-app-files';
import {
  type TypesetBook,
  TypesettingError,
  type TypesettingFailure,
  type TypstBook,
  type TypstFormat,
} from './typst-typesetter';

/** What the page asks of the worker that sets a book. */
export interface TypesetRequest {
  book: TypstBook;
  format: TypstFormat;
  /** The address of the app, to which those of its files are relative. */
  appUrl: string;
}

/** What it gets back. An error loses its own fields on the way, so they are sent apart. */
export type TypesetAnswer =
  | { result: TypesetBook }
  | { failure: TypesettingFailure; message: string; pages?: number };

/** The worker's side of the connection between the two. */
interface Connection {
  onmessage: ((event: MessageEvent<TypesetRequest>) => unknown) | null;
  postMessage(
    message: TypesetAnswer,
    options: { transfer: Transferable[] }
  ): void;
}

/** Answers what `TypstService` asks. */
export function answerRequests(
  connection: Connection,
  typeset: typeof typesetWithAppFiles
): void {
  connection.onmessage = async ({ data }) => {
    const message = await answer(data, typeset);
    const content = 'result' in message ? message.result.content : '';
    connection.postMessage(message, {
      // A file goes over to the page without being copied.
      transfer: typeof content === 'string' ? [] : [content.buffer],
    });
  };
}

async function answer(
  { book, format, appUrl }: TypesetRequest,
  typeset: typeof typesetWithAppFiles
): Promise<TypesetAnswer> {
  try {
    return { result: await typeset(book, format, appUrl) };
  } catch (error) {
    if (!(error instanceof TypesettingError)) {
      return { failure: 'engine', message: String(error) };
    }
    const { failure, message, pages } = error;
    return { failure, message, pages };
  }
}
