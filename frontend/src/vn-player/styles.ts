/**
 * The player's own style sheet: where things stand, and how they look unless
 * the theme says otherwise (see `themes`). Everything is inside `.vn`.
 *
 * Colours come from the story's design as `--vn-…` properties, set by the
 * player. `--vn-ink` and what is made from it are for words on the page, or
 * inside `.vn-box` for words on the box.
 */
export const BASE_STYLES = /* css */ String.raw`
.vn {
  --vn-ink: var(--vn-page-ink);
  --vn-accent-ink: var(--vn-accent-on-page);
  --vn-quiet: color-mix(in srgb, var(--vn-ink) 76%, var(--vn-page));
  --vn-line: color-mix(in srgb, var(--vn-ink) 22%, transparent);
  --vn-size: 20px;
  --vn-radius: 10px;
  /* What a theme's name plate needs above the box. */
  --vn-plate: 0px;
  --vn-actor-height: 88cqh;
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: hidden;
  outline: none;
  background: var(--vn-page);
  color: var(--vn-ink);
  font-family: var(--vn-text-font);
  font-size: calc(var(--vn-size) * var(--vn-text-scale));
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
  container-type: size;
}
.vn-box {
  --vn-ink: var(--vn-box-ink);
  --vn-accent-ink: var(--vn-accent-on-box);
  --vn-quiet: color-mix(in srgb, var(--vn-ink) 76%, var(--vn-box-color));
  --vn-surface: color-mix(in srgb, var(--vn-box-color) var(--vn-box-opacity), transparent);
}
.vn[data-size="small"] { --vn-size: 17px; }
.vn[data-size="large"] { --vn-size: 24px; }
.vn *, .vn *::before, .vn *::after { box-sizing: border-box; }
:where(.vn) button { font: inherit; color: inherit; cursor: pointer; }
:where(.vn) :is(h1, h2, p, figure, dl, dd, ol) { margin: 0; padding: 0; }
:where(.vn) :is(h1, h2) { font-family: var(--vn-title-font); font-weight: 700; line-height: 1.12; text-wrap: balance; overflow-wrap: anywhere; }
.vn button:focus-visible, .vn input:focus-visible { outline: 3px solid var(--vn-accent-ink); outline-offset: 3px; }
.vn-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

/* Backdrop */
.vn-scene, .vn-actors { position: absolute; inset: 0; overflow: hidden; pointer-events: none; user-select: none; }
.vn-backdrop { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; animation: vn-appear 0.8s ease both; }
.vn-backdrop.is-leaving { animation: vn-stay 0.8s both; }
.vn-scene::after { position: absolute; inset: 0; z-index: 1; content: ""; background: var(--vn-page); opacity: 0; transition: opacity 0.6s; }
.vn[data-view="page"] .vn-scene::after { opacity: 0.88; }
.vn:is([data-view="card"], [data-screen="ask"]) .vn-scene::after { opacity: 0.74; }

/* Bar */
.vn-bar { position: absolute; z-index: 5; top: 0; right: 0; left: 0; display: flex; align-items: center; gap: 6px; padding: 12px 14px 8px; font-size: 15px; pointer-events: none; }
.vn:not([data-screen="story"]) .vn-bar { display: none; }
.vn-bar__title { min-width: 0; margin-right: auto; overflow: hidden; padding: 6px 14px; border-radius: var(--vn-radius); background: color-mix(in srgb, var(--vn-page) 84%, transparent); text-overflow: ellipsis; white-space: nowrap; }
.vn-bar__title:empty { visibility: hidden; }
.vn-bar button, .vn-panel header button { display: grid; flex: none; width: 40px; height: 40px; padding: 0; place-items: center; border: 0; border-radius: var(--vn-radius); background: color-mix(in srgb, var(--vn-page) 84%, transparent); color: var(--vn-ink); pointer-events: auto; }
.vn-bar button:hover, .vn-panel header button:hover { background: var(--vn-page); color: var(--vn-accent-ink); }
.vn-bar button:disabled { opacity: 0.45; pointer-events: none; }
:where(.vn) svg { width: 22px; height: 22px; fill: none; stroke: currentcolor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

/* The page over the scene. On the stage, clicks beside the box go through. */
.vn-page { position: absolute; z-index: 2; inset: 0; display: flex; flex-direction: column; min-height: 0; }
.vn[data-view="line"] .vn-page { top: 56px; justify-content: flex-end; pointer-events: none; }
.vn[data-view="line"] .vn-page > * { pointer-events: auto; }
.vn[data-view="line"][data-box="top"] .vn-page { justify-content: flex-start; }
.vn[data-view="line"][data-box="side"] .vn-page { justify-content: center; }

/* Title and questions */
.vn-title, .vn-ask { display: flex; flex-direction: column; align-items: center; max-width: min(860px, calc(100% - 32px)); max-height: calc(100% - 32px); margin: auto; padding: 36px 56px; overflow-y: auto; text-align: center; }
.vn-title h1 { font-size: calc(clamp(38px, 8cqw, 84px) * var(--vn-title-scale)); }
.vn-title__sub { margin-top: 0.7em; font-size: 1.15em; }
.vn-title__author { margin-top: 0.5em; }
.vn-title__actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 14px; margin-top: 1.7em; }
.vn-button { min-height: 48px; padding: 8px 28px; border: 2px solid var(--vn-accent); border-radius: var(--vn-radius); background: var(--vn-page); color: var(--vn-page-ink); font-weight: 700; }
.vn-button:hover { filter: brightness(1.08); }
.vn-button.is-main { background: var(--vn-accent); color: var(--vn-on-accent); }
.vn-ask { gap: 22px; width: 520px; }
.vn-ask label { display: block; width: 100%; font-size: 0.9em; }
.vn-ask input { display: block; width: 100%; margin-top: 8px; padding: 10px 14px; border: 2px solid var(--vn-accent-ink); border-radius: var(--vn-radius); background: none; color: var(--vn-ink); font: inherit; font-size: 1.3em; text-align: center; }

/* Who is there. They stand behind the box, or above it on a tall screen. */
.vn[data-view="line"] .vn-actors { pointer-events: auto; }
.vn-actor { position: absolute; bottom: 0; max-width: 48cqw; height: var(--vn-actor-height); object-fit: contain; object-position: bottom; animation: vn-enter 0.4s ease both; transition: filter 0.3s; }
.vn-actor:not(.is-cutout) { bottom: auto; top: 72px; width: auto; max-width: 40cqw; height: 50cqh; border: 6px solid var(--vn-box-color); border-radius: var(--vn-radius); object-fit: cover; box-shadow: 0 6px 24px rgb(0 0 0 / 30%); }
.vn[data-box="top"] .vn-actor:not(.is-cutout) { top: auto; bottom: 28px; }
.vn-actor.is-left { left: max(3cqw, calc(50cqw - 560px)); }
.vn-actor.is-right { right: max(3cqw, calc(50cqw - 560px)); }
.vn-actor.is-quiet { filter: brightness(0.78); }

/* Stage */
.vn-box { position: relative; display: flex; flex: 0 1 auto; flex-direction: column; width: min(1080px, calc(100% - 44px)); min-height: 0; margin: 0 auto 22px; padding: 20px 30px 12px; border-radius: 14px; background: var(--vn-surface); color: var(--vn-ink); }
.vn-box__body { min-height: 3em; overflow-y: auto; outline: none; }
.vn-words { white-space: pre-line; text-wrap: pretty; overflow-wrap: break-word; }
.vn-unsaid { visibility: hidden; }
.vn-name { display: flex; align-items: baseline; gap: 0.6em; margin-bottom: 0.25em; color: var(--vn-speaker-on-page); font-weight: 700; }
.vn-box .vn-name { flex: none; color: var(--vn-speaker-on-box); }
.vn-face { align-self: center; flex: none; width: 2.2em; height: 2.2em; overflow: hidden; border-radius: 50%; background: var(--vn-line); }
.vn-face img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; transform-origin: 50% 30%; }
.vn-face img.is-tall { transform: scale(1.5); }
.vn-name__how { color: var(--vn-quiet); font-family: var(--vn-text-font); font-size: 0.82em; font-weight: 400; letter-spacing: normal; text-transform: none; }
.vn-box.is-narration .vn-words, .vn-entry.is-narration .vn-words { font-style: italic; }
.vn-box.is-narration .vn-words em, .vn-entry.is-narration .vn-words em { font-style: normal; }
.vn-box.is-heading .vn-words, .vn-entry.is-heading .vn-words { font-size: 1.4em; font-weight: 700; line-height: 1.25; }
.vn-next { flex: none; align-self: flex-end; min-height: 36px; padding: 6px 4px 2px 16px; border: 0; background: none; color: var(--vn-quiet); font-size: 0.82em; }
.vn-next::after { display: inline-block; margin-left: 0.5em; content: "\25B6"; color: var(--vn-accent-ink); font-size: 0.8em; animation: vn-nudge 1.4s ease-in-out infinite; }
.vn-next:hover { color: var(--vn-ink); }
.vn.is-typing .vn-next { opacity: 0.4; }
.vn-page > .vn-next { align-self: center; padding: 16px 24px 28px; }
.vn-card { display: flex; flex-direction: column; align-items: center; justify-content: center; margin: auto; padding: 72px 32px 16px; text-align: center; animation: vn-appear 0.5s ease both; }
.vn-card h2 { font-size: calc(clamp(30px, 6cqw, 58px) * var(--vn-title-scale)); }
.vn-card__count { margin-bottom: 0.6em; color: var(--vn-accent-ink); font-weight: 700; }
.vn .vn-picture { flex: 1; min-height: 0; padding: 72px 32px 0; text-align: center; }
.vn-picture img { max-width: 100%; height: 100%; border-radius: var(--vn-radius); object-fit: contain; animation: vn-appear 0.5s ease both; }

/* Choices */
.vn-menu { display: flex; flex-direction: column; gap: 8px; margin: 14px 0 4px; list-style: none; }
.vn-menu[inert] { visibility: hidden; }
.vn-choice { display: flex; gap: 0.7em; width: 100%; min-height: 46px; padding: 8px 16px; border: 2px solid color-mix(in srgb, var(--vn-accent) 45%, var(--vn-box-color)); border-radius: var(--vn-radius); background: var(--vn-box-color); color: var(--vn-box-ink); font-weight: 700; text-align: left; }
.vn-choice:not([aria-disabled]):is(:hover, :focus-visible) { background: var(--vn-accent); color: var(--vn-on-accent); }
.vn-choice__number { flex: none; min-width: 1em; font-variant-numeric: tabular-nums; opacity: 0.75; }
.vn-choice__needs { margin-right: 0.45em; font-size: 0.9em; opacity: 0.85; }
.vn-choice.is-picked { opacity: 0.7; }
.vn-choice[aria-disabled] { border-style: dashed; background: var(--vn-box-color); color: var(--vn-box-ink); cursor: not-allowed; }
.vn-choice[aria-disabled] > * { opacity: 0.62; }
.vn-page > .vn-menu { flex: 1 1 0; order: -1; justify-content: safe center; width: min(500px, calc(100% - 44px)); min-height: 0; margin: 0 auto; padding: 8px 6px 16px; overflow-y: auto; }
.vn-box:has(~ .vn-menu) { max-height: 56%; }

/* Scrolling page, and the log */
.vn-scroll { flex: 1; min-height: 0; padding: 84px 24px 40px; overflow-y: auto; outline: none; }
.vn-scroll__log, .vn-scroll__foot { display: flex; flex-direction: column; width: min(680px, 100%); margin: 0 auto; }
.vn-scroll__foot { scroll-margin-bottom: 40px; }
.vn .vn-entry { margin-top: 1.1em; scroll-margin-top: 72px; transition: opacity 0.4s; }
.vn .vn-entry.is-same { margin-top: 0.5em; }
.vn .vn-entry.is-chapter { margin: 3em 0 1.2em; }
.vn-entry.is-chapter h2 { font-size: calc(38px * var(--vn-title-scale)); }
.vn .vn-entry.is-chapter:first-child { margin-top: 10cqh; }
.vn-panel .vn-entry.is-chapter:first-child { margin-top: 0; }
.vn-entry .vn-card__count { width: fit-content; }
.vn-entry.is-end { display: none; }
.vn-entry.is-picked { padding: 8px 14px; border-radius: var(--vn-radius); background: color-mix(in srgb, var(--vn-accent) 16%, transparent); }
.vn-entry.is-picture img { max-width: 100%; border-radius: var(--vn-radius); }
.vn-scroll .vn-entry:not(.is-now) { opacity: 0.72; }
@media (hover: hover) { .vn-scroll .vn-entry:not(.is-now):hover { opacity: 1; } }
.vn-scroll .vn-card { padding: 48px 0; }

/* What has changed */
.vn-toasts { position: absolute; z-index: 6; top: 64px; right: 14px; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; pointer-events: none; }
.vn-toast { padding: 6px 14px; border-radius: var(--vn-radius); background: var(--vn-accent); color: var(--vn-on-accent); font-size: 0.8em; font-weight: 700; animation: vn-toast 2.8s ease both; }

/* Panels */
.vn-shade { position: absolute; inset: 0; z-index: 10; display: flex; justify-content: flex-end; background: rgb(0 0 0 / 50%); animation: vn-appear 0.2s ease both; }
.vn-panel { display: flex; flex-direction: column; width: min(480px, 100%); height: 100%; background: var(--vn-page); font-size: 0.88em; }
.vn-panel header { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 10px 26px; }
.vn-panel header h2 { font-size: calc(26px * var(--vn-title-scale)); }
.vn-panel__body { display: flex; flex-direction: column; gap: 22px; min-height: 0; padding: 6px 26px 30px; overflow-y: auto; }
.vn-panel__hint { color: var(--vn-quiet); }
.vn-setting { min-width: 0; margin: 0; padding: 0; border: 0; }
.vn-setting legend { padding: 0 0 8px; }
.vn-setting > div { display: flex; flex-wrap: wrap; gap: 8px; }
.vn-setting button { min-height: 40px; padding: 4px 16px; border: 2px solid var(--vn-line); border-radius: var(--vn-radius); background: none; }
.vn-setting button[aria-pressed="true"] { border-color: var(--vn-accent); background: var(--vn-accent); color: var(--vn-on-accent); }
.vn-state > div { display: flex; justify-content: space-between; gap: 20px; padding: 10px 0; border-bottom: 2px solid var(--vn-line); }
.vn-state dd { font-weight: 700; font-variant-numeric: tabular-nums; }

@container (max-width: 640px) {
  .vn-page { font-size: 0.92em; }
  .vn-box { width: calc(100% - 20px); margin-bottom: 10px; padding: 16px 18px 8px; }
  .vn-title, .vn-ask { padding: 28px 22px; }
}
@keyframes vn-appear { from { opacity: 0; } }
@keyframes vn-stay { from { opacity: 1; } }
@keyframes vn-enter { from { opacity: 0; translate: 0 14px; } }
@keyframes vn-nudge { 50% { translate: 4px 0; } }
@keyframes vn-pop { from { opacity: 0; scale: 0.8; } }
@keyframes vn-toast { 0% { opacity: 0; translate: 16px 0; } 8%, 85% { opacity: 1; translate: 0 0; } 100% { opacity: 0; } }
`;

/**
 * Where the author wants things, and how they fit a tall screen. It comes
 * after the theme, whose own measures are for a box below on a wide screen.
 */
export const LAYOUT_STYLES = /* css */ `
.vn[data-box="top"] { --vn-actor-height: 72cqh; }
.vn[data-sheer] .vn-box :is(.vn-words, .vn-name, .vn-next) { text-shadow: 0 0 2px var(--vn-box-color), 0 0 6px var(--vn-box-color), 0 0 12px var(--vn-box-color); }
.vn[data-box="top"] .vn-box { margin: calc(12px + var(--vn-plate)) auto 0; }
.vn[data-box="side"] .vn-box { width: min(560px, 46cqw); margin: 0 5cqw; }
.vn[data-box="side"] .vn-box[data-beside="right"] { align-self: flex-end; }
.vn[data-box="side"] .vn-box[data-beside="right"] ~ .vn-menu { align-self: flex-end; }
.vn[data-choices="row"] .vn-box .vn-menu { flex-flow: row wrap; }
.vn[data-choices="row"] .vn-box .vn-choice { width: auto; }
.vn[data-box="top"] .vn-page > .vn-menu { order: 1; justify-content: safe flex-end; padding-bottom: 28px; }
.vn[data-box="side"] .vn-page > .vn-menu { flex: 0 1 auto; order: 1; width: min(560px, 46cqw); margin: 22px 5cqw 0; }
@container (max-aspect-ratio: 1/1) {
  .vn[data-view="line"] .vn-page { position: relative; top: auto; flex: 0 1 auto; order: 1; max-height: calc(100% - 56px); }
  .vn[data-view="line"] .vn-actors { position: relative; inset: auto; flex: 1 1 0; min-height: 0; margin-bottom: -48px; }
  .vn[data-view="line"][data-box="top"] .vn-page { order: 0; padding-top: 56px; max-height: 100%; }
  .vn[data-view="line"][data-box="top"] .vn-actors { order: 1; margin: 0; }
  .vn[data-box="side"] .vn-box, .vn[data-box="side"] .vn-page > .vn-menu { width: calc(100% - 28px); margin: 0 auto 14px; }
  .vn[data-box="side"] .vn-page > .vn-menu { order: -1; }
  .vn[data-view="line"] .vn-page > .vn-menu { flex: 0 1 auto; }
  .vn-box:has(~ .vn-menu) { max-height: none; }
  .vn-actor { max-width: 72cqw; height: calc(100% - 60px); }
  .vn-actor:not(.is-cutout) { height: calc(100% - 150px); max-width: 50cqw; }
  .vn-actor.is-left { left: 0; }
  .vn-actor.is-right { right: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .vn *, .vn *::before, .vn *::after, .vn::before, .vn::after { animation-duration: 0.01ms !important; animation-delay: 0s !important; animation-iteration-count: 1 !important; transition: none !important; }
  .vn-toast { animation: none !important; }
}
`;
