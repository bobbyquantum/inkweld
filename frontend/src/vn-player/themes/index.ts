/**
 * What each theme adds to `BASE_STYLES`. The rules are nested in the player's
 * own element. Colours, typefaces, layout and other things that authors can
 * change come from `--vn-…` properties and `data-…` attributes, so a theme
 * uses those rather than its own values; see `NOVEL_THEME_DESIGNS`.
 */
import { type NovelTheme } from '@inkweld/visual-novel';

import { BASE_STYLES, LAYOUT_STYLES } from '../styles';
import { CHAT } from './chat';
import { CLASSIC } from './classic';
import { COMIC } from './comic';
import { CYBERPUNK } from './cyberpunk';
import { FANTASY } from './fantasy';
import { HORROR } from './horror';
import { NOIR } from './noir';
import { PIXEL } from './pixel';
import { PLAIN } from './plain';

const THEME_STYLES: Record<NovelTheme, string> = {
  plain: PLAIN,
  classic: CLASSIC,
  fantasy: FANTASY,
  horror: HORROR,
  cyberpunk: CYBERPUNK,
  noir: NOIR,
  pixel: PIXEL,
  comic: COMIC,
  chat: CHAT,
};

/** Movements of the themes. They can't be nested. */
const MOVEMENTS = /* css */ `
@keyframes vn-wipe { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
@keyframes vn-iris { from { clip-path: circle(0% at 50% 45%); } to { clip-path: circle(100% at 50% 45%); } }
@keyframes vn-panel-in { from { clip-path: polygon(0 0, 0 0, 0 100%, 0 100%); } to { clip-path: polygon(0 0, 130% 0, 100% 100%, 0 100%); } }
@keyframes vn-flicker { 0% { opacity: 0; } 20% { opacity: 0.8; } 35% { opacity: 0.15; } 55% { opacity: 1; } 70% { opacity: 0.5; } }
@keyframes vn-slices { 0% { opacity: 0; } 20% { clip-path: inset(0 0 82% 0); translate: 3% 0; } 40% { clip-path: inset(40% 0 22% 0); translate: -4% 0; } 60% { clip-path: inset(12% 0 55% 0); translate: 2% 0; } 80% { clip-path: none; translate: -1% 0; } }
@keyframes vn-track { from { top: -10cqh; } to { top: 110cqh; } }
@keyframes vn-blink { 50% { opacity: 0; } }
@keyframes vn-glitch { 0%, 92%, 100% { translate: 0; clip-path: none; } 93% { translate: 0.08em 0; clip-path: inset(18% -1em 40% -1em); } 95% { translate: -0.1em 0; clip-path: inset(55% -1em 5% -1em); } 97% { translate: 0.05em 0; } }
`;

/** The whole style sheet of a player in `theme`. */
export function playerStyles(theme: NovelTheme): string {
  return `${BASE_STYLES}${MOVEMENTS}.vn[data-theme="${theme}"] {${THEME_STYLES[theme]}}
${LAYOUT_STYLES}`;
}
