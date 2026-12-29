/** Messages on a phone. On a real phone the frame is left out. */
export const CHAT = /* css */ `
--vn-radius: 20px;
background: linear-gradient(135deg, var(--vn-second), var(--vn-page));
font-weight: 700;
.vn-box { max-width: min(760px, calc(100% - 32px)); border-radius: 26px 26px 26px 6px; }
.vn-menu li { max-width: 84%; }
.vn-choice { border: 2px solid var(--vn-accent); border-radius: 22px; }
.vn-choice__number { display: none; }
.vn-menu { align-items: flex-end; }
.vn-page > .vn-menu { align-items: center; }
.vn-title { padding: 44px 40px; border-radius: 40px; background: var(--vn-box-color); color: var(--vn-box-ink); box-shadow: 0 12px 40px rgb(30 20 90 / 25%); }
.vn-title h1 { font-size: calc(clamp(32px, 6cqw, 52px) * var(--vn-title-scale)); }
.vn-button { border-radius: 99px; }
.vn-panel .vn-entry .vn-words, .vn-scroll .vn-entry .vn-words { width: fit-content; max-width: 84%; padding: 8px 15px; border-radius: 20px 20px 20px 5px; background: var(--vn-box-color); color: var(--vn-box-ink); }
.vn-entry.is-chapter { text-align: center; }
.vn-entry.is-chapter h2 { font-size: 0.86em; }
.vn .vn-entry.is-chapter:first-child, .vn-entry.is-chapter:first-child { margin-top: 6px; }
.vn-entry .vn-card__count { width: auto; margin: 0; font-size: 0.75em; }
.vn-scroll .vn-entry:is(.is-narration, .is-heading) .vn-words, .vn-panel .vn-entry:is(.is-narration, .is-heading) .vn-words { max-width: 100%; margin: 0 auto; background: none; color: var(--vn-quiet); font-size: 0.86em; text-align: center; }
.vn-entry .vn-name { margin: 0 0 3px 4px; font-size: 0.78em; }
.vn-entry:is(.is-you, .is-picked) { padding: 0; background: none; }
.vn-entry:is(.is-you, .is-picked) .vn-name { display: none; }
.vn-scroll .vn-entry:is(.is-you, .is-picked) .vn-words, .vn-panel .vn-entry:is(.is-you, .is-picked) .vn-words { margin-left: auto; border-radius: 20px 20px 5px 20px; background: var(--vn-accent); color: var(--vn-on-accent); }
.vn-entry.is-now .vn-words, .vn-entry.is-now img { animation: vn-pop 0.25s ease both; transform-origin: 0 100%; }
.vn-entry.is-picture img { max-width: 84%; }
.vn-panel { --vn-ink: #17171f; --vn-line: rgb(0 0 0 / 15%); background: #fff; color: var(--vn-ink); }
&[data-view="page"] {
  --vn-ink: #17171f;
  --vn-quiet: #5c5c6b;
  --vn-accent-ink: var(--vn-accent-on-box);
  .vn-page, .vn-bar { right: auto; left: 50%; width: min(440px, 100%); translate: -50% 0; }
  .vn-page { height: min(100%, 900px); margin: auto 0; background: #fff; color: var(--vn-ink); }
  .vn-bar { z-index: 5; gap: 0; padding: 8px 10px; border-bottom: 1px solid rgb(0 0 0 / 12%); background: #fff; }
  .vn-bar__title, .vn-bar button { background: none; color: var(--vn-ink); }
  .vn-scroll { padding: 70px 16px 20px; }
  .vn-scroll .vn-entry { margin-top: 0.7em; opacity: 1; }
  .vn-scroll .vn-entry.is-same { margin-top: 0.25em; }
  .vn-scene::after { opacity: 0.25; }
  .vn-next { align-self: flex-end; }
}
@container (min-width: 500px) {
  &[data-view="page"] .vn-page { top: 16px; bottom: 16px; height: auto; overflow: hidden; border: 9px solid #17171f; border-radius: 44px; }
  &[data-view="page"] .vn-bar { top: 25px; width: 422px; padding: 10px 14px; border-radius: 35px 35px 0 0; }
}
`;
