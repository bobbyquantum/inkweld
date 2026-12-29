/** School and romance: pastel, rounded, white rims, choices over the scene. */
export const CLASSIC = /* css */ `
font-weight: 700;
--vn-radius: 99px;
--vn-plate: 26px;
&::before { position: absolute; inset: 0; content: ""; background: radial-gradient(circle, rgb(255 255 255 / 55%) 0 22%, transparent 24%) 0 0 / 48px 48px; opacity: 0.6; }
.vn-box { width: min(1120px, calc(100% - 44px)); min-height: 150px; padding: 32px 44px 10px; border: 4px solid #fff; border-radius: 30px; box-shadow: 0 6px 0 color-mix(in srgb, var(--vn-accent) 45%, #fff); }
.vn-box .vn-name { position: absolute; top: -26px; left: 28px; max-width: calc(100% - 56px); padding: 5px 30px; border: 4px solid #fff; border-radius: 99px; background: var(--vn-speaker); color: var(--vn-on-speaker); font-family: var(--vn-title-font); font-size: 1.1em; line-height: 1.2; }
.vn-box .vn-name__how { color: inherit; }
.vn-choice { justify-content: center; min-height: 54px; border: 4px solid #fff; background: color-mix(in srgb, var(--vn-box-color) 60%, #fff); color: var(--vn-accent-on-box); font-family: var(--vn-title-font); text-align: center; box-shadow: 0 4px 0 color-mix(in srgb, var(--vn-accent) 45%, #fff); }
.vn-choice__number { display: none; }
.vn-page > .vn-menu { gap: 16px; }
.vn-title h1, .vn-card h2 { color: var(--vn-accent); -webkit-text-stroke: 0.2em #fff; paint-order: stroke fill; filter: drop-shadow(0 5px 0 color-mix(in srgb, var(--vn-accent) 45%, #fff)); }
.vn-title h1 { padding: 0.15em; transform: rotate(-3deg); }
.vn-title__sub { padding: 5px 26px; border-radius: 99px; background: var(--vn-second); color: var(--vn-on-second); }
.vn-title__author { padding: 2px 18px; border-radius: 99px; background: color-mix(in srgb, var(--vn-page) 85%, transparent); }
.vn-button { border: 4px solid #fff; font-family: var(--vn-title-font); font-size: 1.15em; box-shadow: 0 5px 0 color-mix(in srgb, var(--vn-accent) 60%, #000); }
.vn-ask input { border-radius: 24px; background: #fff; }
.vn-panel, .vn-setting button { font-weight: 700; }
.vn-entry.is-picture img, .vn-picture img, .vn-actor:not(.is-cutout) { border-radius: 24px; }
.vn-entry.is-picked { border-radius: 24px; }
.vn-backdrop { animation-name: vn-wipe; }
@container (max-width: 640px) {
  .vn-box { padding: 26px 22px 6px; border-radius: 24px; }
  .vn-box .vn-name { left: 14px; padding: 3px 20px; }
}
`;
