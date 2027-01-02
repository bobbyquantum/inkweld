import { pageDrawer } from './typst-pages';
import { answerRequests } from './typst-requests';

// `TypstService` starts this for a book to look at, and ends it afterwards.
answerRequests(self, pageDrawer());
