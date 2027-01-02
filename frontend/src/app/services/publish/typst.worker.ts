import { typesetWithAppFiles } from './typst-app-files';
import { answerRequests } from './typst-requests';

// `TypstService` starts this for each book and ends it afterwards.
answerRequests(self, typesetWithAppFiles, ({ content }) => content);
