/** A storybook: gold frames, ribbons and blackletter over royal blue. */
export const FANTASY = /* css */ `
--vn-radius: 0px;
--vn-plate: 34px;
.vn-box { width: min(1080px, calc(100% - 72px)); margin-bottom: 32px; padding: 34px 48px 14px; border: 3px solid var(--vn-accent); border-radius: 0; background: linear-gradient(color-mix(in srgb, var(--vn-surface), rgb(255 255 255 / 20%) 12%), var(--vn-surface)); box-shadow: inset 0 0 0 6px var(--vn-page), inset 0 0 0 8px color-mix(in srgb, var(--vn-accent) 45%, var(--vn-box-color)), 0 0 0 5px var(--vn-page), 0 0 0 8px var(--vn-accent), 0 14px 36px rgb(0 0 0 / 45%); }
.vn-box .vn-name { position: absolute; top: -28px; left: 50%; display: block; width: max-content; max-width: calc(100% - 40px); padding: 3px 46px; background: var(--vn-second); color: var(--vn-on-second); font-family: var(--vn-title-font); font-size: calc(1.1em * var(--vn-title-scale)); font-weight: 400; line-height: 1.35; text-align: center; clip-path: polygon(0 0, 100% 0, calc(100% - 15px) 50%, 100% 100%, 0 100%, 15px 50%); translate: -50% 0; }
.vn-box .vn-name__how { margin-left: 0.6em; color: inherit; font-size: 0.7em; }
.vn-words { text-align: center; }
.vn-scroll .vn-words, .vn-panel .vn-words { text-align: start; }
&[data-choices="row"] .vn-box .vn-menu { justify-content: center; gap: 12px; }
.vn-choice { border: 2px solid var(--vn-accent); background: var(--vn-page); color: var(--vn-page-ink); }
&[data-choices="screen"] .vn-choice { justify-content: center; }
.vn-choice[aria-disabled] { background: var(--vn-page); color: var(--vn-page-ink); }
.vn-title { justify-content: safe flex-start; max-width: 100%; height: 100%; max-height: 100%; margin: 0; padding: 8cqh 24px 28px; }
.vn-title h1, .vn-card h2 { font-weight: 400; color: var(--vn-page-ink); -webkit-text-stroke: 0.14em var(--vn-page); paint-order: stroke fill; text-shadow: 0 0.09em 0 var(--vn-page); }
.vn-title h1 { max-width: 13em; padding: 0 0.1em; }
.vn-title__sub { padding: 5px 40px; background: var(--vn-second); color: var(--vn-on-second); clip-path: polygon(0 0, 100% 0, calc(100% - 13px) 50%, 100% 100%, 0 100%, 13px 50%); }
.vn-title__author { padding: 2px 16px; background: color-mix(in srgb, var(--vn-page) 82%, transparent); }
.vn-card__count { padding: 3px 40px; background: var(--vn-second); color: var(--vn-on-second); clip-path: polygon(0 0, 100% 0, calc(100% - 13px) 50%, 100% 100%, 0 100%, 13px 50%); }
.vn-button { min-width: 180px; border: 3px solid var(--vn-page); box-shadow: 0 0 0 3px var(--vn-accent); font-family: var(--vn-title-font); font-size: calc(1.05em * var(--vn-title-scale)); font-weight: 400; line-height: 1.2; }
.vn-actor:not(.is-cutout), .vn-entry.is-picture img, .vn-picture img { border: 4px solid var(--vn-accent); }
.vn-panel { border-left: 3px solid var(--vn-accent); }
.vn-panel h2, .vn-entry h2 { font-weight: 400; }
@container (max-width: 640px) {
  .vn-box { width: calc(100% - 36px); margin-bottom: 20px; padding: 28px 22px 12px; }
}
`;
