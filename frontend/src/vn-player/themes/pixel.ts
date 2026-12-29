/** An old console: hard edges, two-line windows and no smoothing anywhere. */
export const PIXEL = /* css */ `
--vn-radius: 0px;
--vn-edge: color-mix(in srgb, var(--vn-page) 45%, #000);
line-height: 1.15;
-webkit-font-smoothing: none;
img { image-rendering: pixelated; }
.vn-box { width: calc(100% - 40px); min-height: 170px; margin-bottom: 20px; padding: 20px 28px 10px; border: 5px solid var(--vn-box-ink); border-radius: 0; box-shadow: 0 0 0 6px var(--vn-edge), inset 0 0 0 5px var(--vn-edge); }
.vn-box .vn-name, .vn-entry .vn-name { align-items: center; margin-bottom: 0.9em; font-family: var(--vn-title-font); font-size: calc(0.75em * var(--vn-title-scale)); font-weight: 400; }
.vn-name__how { font-size: 1.6em; }
.vn-choice { gap: 0.4em; min-height: 42px; border: 0; background: none; font-weight: 400; }
.vn-choice[aria-disabled] { background: none; }
.vn-choice__number { font-size: 0; }
.vn-choice__number::after { content: "\\25B6"; color: var(--vn-accent-on-box); font-size: 20px; visibility: hidden; }
.vn-choice:not([aria-disabled]):is(:hover, :focus-visible) { background: none; color: var(--vn-accent-on-box); outline: none; }
.vn-choice:not([aria-disabled]):is(:hover, :focus-visible) .vn-choice__number::after { visibility: visible; }
.vn-menu { gap: 0; }
.vn-page > .vn-menu, .vn-scroll__foot .vn-menu { flex: 0 1 auto; width: fit-content; min-width: 260px; max-width: calc(100% - 40px); margin: auto 26px 18px auto; padding: 10px 12px; border: 5px solid var(--vn-box-ink); background: var(--vn-box-color); color: var(--vn-box-ink); }
.vn-scroll__foot .vn-menu { margin: 20px 0 0; }
.vn-title { justify-content: safe flex-start; max-width: 100%; height: 100%; max-height: 100%; margin: 0; padding: 10cqh 20px 24px; }
.vn-title h1, .vn-card h2 { max-width: 14em; color: var(--vn-accent); font-weight: 400; line-height: 1.4; text-shadow: 4px 0 var(--vn-edge), -4px 0 var(--vn-edge), 0 -4px var(--vn-edge), 0 4px var(--vn-edge), 0 10px var(--vn-second); }
.vn-title__sub, .vn-title__author { padding: 3px 16px; background: var(--vn-edge); color: #fff; }
.vn-button { border: 5px solid var(--vn-box-ink); background: var(--vn-box-color); color: var(--vn-box-ink); font-weight: 400; box-shadow: 0 0 0 5px var(--vn-edge); }
.vn-button.is-main { border-color: var(--vn-accent); }
.vn-setting button { border-width: 4px; }
.vn-panel { border-left: 6px solid var(--vn-page-ink); }
.vn-panel h2, .vn-entry h2 { font-weight: 400; line-height: 1.4; }
.vn-next::after, .vn-choice__number::after { animation: vn-blink 1s steps(1) infinite; }
.vn-backdrop, .vn-card { animation: vn-appear 0.6s steps(5) both; }
.vn-actor { animation: vn-appear 0.4s steps(4) both; }
.vn-toast { border: 4px solid var(--vn-edge); }
&[data-effects]::after { position: absolute; z-index: 7; inset: 0; content: ""; pointer-events: none; background: repeating-linear-gradient(rgb(0 0 0 / 12%) 0 1px, transparent 1px 3px); }
@container (max-width: 640px) {
  .vn-box { width: calc(100% - 24px); min-height: 0; margin-bottom: 14px; padding: 14px 16px 6px; }
}
`;
