/** A display with its corners cut off, in neon, and a title that glitches. */
export const CYBERPUNK = /* css */ `
--vn-radius: 0px;
.vn-box { width: min(880px, calc(100% - 44px)); min-height: 170px; margin: 0 auto 30px max(22px, calc(50cqw - 560px)); padding: 26px 56px 14px 30px; border-radius: 0; background: linear-gradient(90deg, var(--vn-second) 6px, var(--vn-surface) 6px); clip-path: polygon(0 0, calc(100% - 36px) 0, 100% 36px, 100% 100%, 36px 100%, 0 calc(100% - 36px)); }
.vn-box .vn-name { align-self: flex-start; margin-bottom: 10px; padding: 3px 28px 3px 12px; background: var(--vn-speaker); color: var(--vn-on-speaker); font-size: 0.88em; letter-spacing: 0.06em; text-transform: uppercase; clip-path: polygon(0 0, 100% 0, calc(100% - 16px) 100%, 0 100%); }
.vn-box .vn-name__how { color: inherit; }
.vn-entry .vn-name { letter-spacing: 0.06em; text-transform: uppercase; }
.vn-choice { padding-right: 28px; border-color: var(--vn-second); background: color-mix(in srgb, var(--vn-second) 14%, var(--vn-box-color)); clip-path: polygon(0 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%); }
.vn-choice__number::before { content: "0"; }
.vn-title { align-items: flex-start; justify-content: safe center; max-width: 100%; height: 100%; max-height: 100%; margin: 0; padding: 24px 7cqw; background: linear-gradient(90deg, color-mix(in srgb, var(--vn-page) 90%, transparent), color-mix(in srgb, var(--vn-page) 30%, transparent)); text-align: left; }
.vn-title h1 { max-width: 12em; line-height: 1.02; text-transform: uppercase; }
.vn-title h1, .vn-card h2 { color: var(--vn-accent-ink); text-shadow: 0.05em 0 #ff2e88, -0.05em 0 var(--vn-second); }
&[data-effects] :is(.vn-title h1, .vn-card h2) { animation: vn-glitch 5s steps(1) infinite; }
.vn-title__sub { padding: 4px 16px; background: #ff2e88; color: #14000a; font-weight: 700; }
.vn-title .vn-title__actions { justify-content: flex-start; }
.vn-button { padding: 10px 44px; border-color: var(--vn-second); letter-spacing: 0.12em; text-transform: uppercase; clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px); }
.vn-button.is-main { border-color: var(--vn-accent); }
.vn-card__count { color: var(--vn-second-on-page); letter-spacing: 0.2em; text-transform: uppercase; }
.vn-actor.is-quiet { filter: brightness(0.7) saturate(1.3); }
.vn-toast, .vn-bar button, .vn-bar__title { clip-path: polygon(0 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%); }
.vn-panel { border-left: 4px solid var(--vn-second); }
.vn-backdrop { animation: vn-slices 0.45s steps(1) both; }
.vn-actor { animation: vn-slices 0.35s steps(1) both; }
&[data-effects]::after { position: absolute; z-index: 7; inset: 0; content: ""; pointer-events: none; background: repeating-linear-gradient(color-mix(in srgb, var(--vn-second) 7%, transparent) 0 1px, transparent 1px 4px); }
@container (max-width: 640px) {
  .vn-box { min-height: 0; margin: 0 auto 10px; padding: 18px 28px 10px 22px; }
}
@container (max-aspect-ratio: 1/1) { .vn-box { margin-left: auto; } }
`;
