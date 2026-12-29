/** Black, white and one red. The words are a card put down next to somebody. */
export const NOIR = /* css */ `
--vn-radius: 0px;
--vn-plate: 28px;
.vn-scene, .vn-actors { filter: grayscale(1) contrast(1.15); }
.vn-box { padding: 32px 34px 14px; border-radius: 0; rotate: -1.4deg; box-shadow: 12px 12px 0 var(--vn-accent); font-weight: 700; }
&:not([data-box="side"]) .vn-box { width: min(980px, calc(100% - 70px)); margin-bottom: 40px; rotate: -0.6deg; }
.vn-box .vn-name { position: absolute; top: -26px; left: -14px; max-width: 100%; padding: 2px 18px; outline: 3px solid var(--vn-box-color); background: var(--vn-second); color: var(--vn-on-second); font-family: var(--vn-title-font); font-size: calc(1.35em * var(--vn-title-scale)); font-weight: 400; line-height: 1.35; text-transform: uppercase; }
.vn-box .vn-name__how { color: inherit; font-size: 0.55em; }
.vn-entry .vn-name { font-family: var(--vn-title-font); font-weight: 400; text-transform: uppercase; }
.vn-choice { border-color: var(--vn-accent); border-width: 0 0 0 8px; background: var(--vn-second); color: var(--vn-on-second); }
.vn-choice[aria-disabled] { border-style: solid; background: var(--vn-second); color: var(--vn-on-second); }
.vn-title { align-items: flex-start; justify-content: safe center; max-width: 100%; height: 100%; max-height: 100%; margin: 0; padding: 24px 6cqw; text-align: left; }
.vn-title h1 { max-width: 6.5em; font-size: calc(clamp(56px, 13cqw, 150px) * var(--vn-title-scale)); line-height: 1.02; }
.vn-title h1, .vn-card h2 { padding: 0 0.12em; color: var(--vn-page-ink); font-weight: 400; text-transform: uppercase; -webkit-text-stroke: 0.14em var(--vn-page); paint-order: stroke fill; transform: skewY(-4deg); }
.vn-title h1::first-line { color: var(--vn-accent-ink); }
.vn-title__sub { padding: 4px 14px; background: var(--vn-box-color); color: var(--vn-box-ink); font-weight: 700; transform: skewY(-4deg); }
.vn-title__author { padding: 2px 14px; background: var(--vn-page); transform: skewY(-4deg); }
.vn-title .vn-title__actions { justify-content: flex-start; }
.vn-button { padding: 6px 40px; font-family: var(--vn-title-font); font-size: 1.3em; font-weight: 400; transform: skewY(-4deg); }
.vn-card__count { padding: 2px 14px; background: var(--vn-accent); color: var(--vn-on-accent); }
.vn-entry h2, .vn-panel h2 { font-weight: 400; text-transform: uppercase; }
.vn-actor.is-quiet { filter: brightness(0.6); }
.vn-backdrop { animation: vn-iris 0.9s ease both; }
&[data-effects]::after { position: absolute; z-index: 1; inset: 0; content: ""; pointer-events: none; background: repeating-linear-gradient(8deg, rgb(0 0 0 / 30%) 0 14px, transparent 14px 60px); mask: linear-gradient(110deg, #000, transparent 55%); }
@container (max-width: 640px) {
  .vn-box { width: calc(100% - 44px); padding: 26px 18px 8px; box-shadow: 8px 8px 0 var(--vn-accent); }
}
`;
