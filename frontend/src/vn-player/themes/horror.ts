/** A worn tape: words over black, scratched names, lines across the screen. */
export const HORROR = /* css */ `
--vn-radius: 0px;
.vn-box { width: 100%; margin: 0; padding: 70px 10cqw 12px; border-radius: 0; background: linear-gradient(transparent, var(--vn-surface) 34%); text-align: center; font-size: 1.12em; }
&[data-box="top"] .vn-box { padding: 20px 10cqw 60px; background: linear-gradient(var(--vn-surface) 66%, transparent); }
&[data-box="side"] .vn-box { padding: 30px 40px; background: radial-gradient(closest-side, var(--vn-surface) 60%, transparent); }
.vn-box .vn-name { display: block; font-family: var(--vn-title-font); font-size: calc(1.1em * var(--vn-title-scale)); font-weight: 400; rotate: -1deg; }
.vn-entry .vn-name { font-family: var(--vn-title-font); font-weight: 400; font-size: calc(1em * var(--vn-title-scale)); }
.vn-box .vn-name__how { margin-left: 0.8em; }
.vn-words { text-shadow: 0.08em 0 rgb(255 0 0 / 45%), -0.08em 0 rgb(0 255 255 / 30%); }
.vn-choice { justify-content: center; border-color: transparent; background: none; color: var(--vn-ink); text-align: center; }
.vn-choice[aria-disabled] { background: none; color: var(--vn-ink); }
.vn-choice__number { display: none; }
.vn-page > .vn-menu .vn-choice, &[data-choices="row"] .vn-choice { background: color-mix(in srgb, var(--vn-box-color) 90%, transparent); color: var(--vn-box-ink); }
.vn-choice:not([aria-disabled]):is(:hover, :focus-visible) { background: none; color: var(--vn-accent-on-box); text-decoration: underline wavy 2px; text-underline-offset: 0.3em; }
.vn-menu { gap: 2px; }
.vn-next { align-self: center; }
.vn-title { justify-content: safe flex-end; max-width: 100%; height: 100%; max-height: 100%; margin: 0; padding: 24px 24px 7cqh; background: linear-gradient(transparent 30%, color-mix(in srgb, var(--vn-page) 88%, transparent)); }
.vn-title h1, .vn-card h2, .vn-entry h2 { color: var(--vn-accent-ink); font-weight: 400; line-height: 1.5; rotate: -2deg; text-shadow: 0 0 24px var(--vn-page), 3px 0 var(--vn-second); }
.vn-card__count { color: var(--vn-ink); }
.vn-button, .vn-button.is-main { border-color: transparent; background: none; color: var(--vn-page-ink); font-size: 1.15em; font-weight: 400; letter-spacing: 0.22em; }
.vn-button.is-main { border-color: var(--vn-accent); }
.vn-button:hover { color: var(--vn-accent-ink); }
.vn-bar__title { background: none; }
.vn-scene { filter: contrast(1.15) saturate(0.8); }
.vn-backdrop { animation: vn-flicker 0.7s steps(1) both; }
.vn-actor { animation: vn-flicker 0.5s steps(1) both; }
&[data-effects]::after { position: absolute; z-index: 7; inset: 0; content: ""; pointer-events: none; background: repeating-linear-gradient(rgb(0 0 0 / 26%) 0 2px, transparent 2px 4px), radial-gradient(120% 90% at 50% 50%, transparent 60%, rgb(0 0 0 / 55%)); }
&[data-effects]::before { position: absolute; z-index: 6; right: 0; left: 0; height: 9cqh; content: ""; pointer-events: none; background: linear-gradient(transparent, rgb(255 255 255 / 9%) 40%, rgb(255 255 255 / 4%) 60%, transparent); animation: vn-track 9s linear infinite; }
@container (max-width: 640px) {
  .vn-box { padding: 54px 20px 8px; font-size: 1em; }
}
`;
