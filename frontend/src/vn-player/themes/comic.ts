/** A comic book: balloons that point at whoever speaks, dots and shouting. */
export const COMIC = /* css */ `
--vn-radius: 0px;
font-weight: 700;
.vn-box { overflow: visible; width: min(640px, 56cqw); padding: 26px 44px 12px; border: 5px solid #000; border-radius: 60px; text-align: center; line-height: 1.3; animation: vn-pop 0.22s ease both; }
.vn-box[data-speaker="left"] { transform-origin: 20% 120%; }
.vn-box[data-speaker="right"] { transform-origin: 80% 120%; }
.vn-box:is([data-speaker="left"], [data-speaker="right"])::after { position: absolute; z-index: 1; top: calc(100% - 1px); width: 84px; height: 66px; content: ""; background: #000; clip-path: polygon(0 0, 100% 0, 0 100%); }
.vn-box:is([data-speaker="left"], [data-speaker="right"])::before { position: absolute; z-index: 2; top: calc(100% - 3px); width: 84px; height: 66px; content: ""; background: var(--vn-box-color); clip-path: polygon(6px 0, calc(100% - 13px) 0, 6px calc(100% - 15px)); }
.vn-box[data-speaker="left"]::before, .vn-box[data-speaker="left"]::after { left: 18%; }
.vn-box[data-speaker="right"]::before, .vn-box[data-speaker="right"]::after { right: 18%; scale: -1 1; }
&[data-box="bottom"] .vn-box::before, &[data-box="bottom"] .vn-box::after { top: auto; bottom: calc(100% - 1px); rotate: 180deg; scale: -1 1; }
&[data-box="bottom"] .vn-box::before { bottom: calc(100% - 3px); }
&[data-box="bottom"] .vn-box[data-speaker="right"]::before, &[data-box="bottom"] .vn-box[data-speaker="right"]::after { scale: 1 1; }
.vn-box.is-narration { border-radius: 0; background: var(--vn-accent); color: var(--vn-on-accent); --vn-quiet: var(--vn-on-accent); --vn-accent-ink: var(--vn-on-accent); }
.vn-box.is-narration .vn-words, .vn-entry.is-narration .vn-words { font-style: normal; }
.vn-box .vn-name { justify-content: center; font-family: var(--vn-title-font); font-size: calc(0.95em * var(--vn-title-scale)); font-weight: 400; letter-spacing: 0.04em; }
.vn-entry .vn-name { font-family: var(--vn-title-font); font-weight: 400; }
.vn-next { align-self: center; }
.vn-choice { border: 4px solid #000; background: var(--vn-accent); color: var(--vn-on-accent); box-shadow: 5px 5px 0 #000; }
.vn-choice:not([aria-disabled]):is(:hover, :focus-visible) { background: var(--vn-second); color: var(--vn-on-second); }
.vn-choice__number { font-family: var(--vn-title-font); font-weight: 400; opacity: 1; }
.vn-menu { gap: 12px; }
.vn-title { max-width: 100%; }
.vn-title h1, .vn-card h2 { padding: 0.1em; color: var(--vn-accent); font-weight: 400; line-height: 0.98; letter-spacing: 0.02em; -webkit-text-stroke: 0.14em #000; paint-order: stroke fill; rotate: -5deg; filter: drop-shadow(0.09em 0.09em 0 var(--vn-second)); }
.vn-title h1 { max-width: 7em; font-size: calc(clamp(56px, 12cqw, 130px) * var(--vn-title-scale)); }
.vn-title__sub, .vn-title__author, .vn-card__count { padding: 4px 20px; border: 4px solid #000; background: var(--vn-box-color); color: var(--vn-box-ink); rotate: 1.5deg; }
.vn-title__author { margin-top: 0.8em; rotate: -1deg; }
.vn-button { border: 5px solid #000; box-shadow: 6px 6px 0 #000; font-family: var(--vn-title-font); font-size: calc(1.2em * var(--vn-title-scale)); font-weight: 400; }
.vn-button.is-main { background: var(--vn-second); color: var(--vn-on-second); }
.vn-actor.is-quiet { filter: none; }
.vn-bar button, .vn-bar__title, .vn-toast { border: 3px solid #000; background: var(--vn-box-color); color: var(--vn-box-ink); }
.vn-setting button, .vn-ask input { border: 3px solid #000; }
.vn-panel { border-left: 5px solid #000; }
.vn-panel h2, .vn-entry h2 { font-weight: 400; }
.vn-entry.is-picture img, .vn-picture img, .vn-actor:not(.is-cutout) { border: 5px solid #000; }
.vn-backdrop { animation: vn-panel-in 0.35s ease both; }
&[data-effects] .vn-scene::before { position: absolute; z-index: 1; inset: 0; content: ""; background: radial-gradient(circle, rgb(0 0 0 / 22%) 0 28%, transparent 30%) 0 0 / 9px 9px; mask: linear-gradient(to top left, #000, transparent 45%); }
@container (max-width: 640px) {
  .vn-box { width: calc(100% - 28px); padding: 18px 26px 8px; border-radius: 40px; }
}
@container (max-aspect-ratio: 1/1) {
  .vn-box { width: calc(100% - 28px); }
  &[data-box="bottom"] .vn-box { margin-bottom: 18px; }
  &[data-box="top"] .vn-box:is([data-speaker="left"], [data-speaker="right"]) ~ .vn-menu { padding-top: 76px; }
}
`;
