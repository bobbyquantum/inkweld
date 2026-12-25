/** The player's style sheet. Everything is inside `.vn`. */
export const PLAYER_STYLES = /* css */ String.raw`
.vn {
  --vn-paper: #12100f;
  --vn-ink: #f3ece2;
  --vn-quiet: #a99f93;
  --vn-line: rgb(243 236 226 / 16%);
  --vn-panel: #1d1a18;
  --vn-veil: 18 16 15;
  --vn-name-mix: white 22%;
  --vn-accent-ink: color-mix(in srgb, var(--vn-accent), white var(--vn-accent-lift, 0%));
  position: relative;
  color-scheme: dark;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: hidden;
  outline: none;
  background:
    radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--vn-accent) 13%, transparent), transparent 70%),
    var(--vn-paper);
  color: var(--vn-ink);
  font-family: Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif;
  font-size: 20px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  container-type: size;
}
.vn[data-tone="light"] {
  color-scheme: light;
  --vn-paper: #f6f1e8;
  --vn-ink: #2a2420;
  --vn-quiet: #75695d;
  --vn-line: rgb(42 36 32 / 18%);
  --vn-panel: #fffcf6;
  --vn-veil: 246 241 232;
  --vn-name-mix: black 38%;
  --vn-accent-ink: color-mix(in srgb, var(--vn-accent), black 42%);
}
.vn[data-font="sans"] { font-family: Seravek, "Gill Sans Nova", Ubuntu, Calibri, "Segoe UI", system-ui, sans-serif; }
.vn[data-font="mono"] { font-family: ui-monospace, "Cascadia Code", "Source Code Pro", Menlo, Consolas, monospace; font-size: 17px; }
.vn[data-size="small"] { font-size: 17px; }
.vn[data-size="large"] { font-size: 24px; }
.vn[data-font="mono"][data-size="small"] { font-size: 15px; }
.vn[data-font="mono"][data-size="large"] { font-size: 21px; }
.vn *, .vn *::before { box-sizing: border-box; }
.vn button { font: inherit; color: inherit; cursor: pointer; }
.vn h1, .vn h2, .vn p, .vn figure, .vn dl, .vn dd, .vn ol { margin: 0; padding: 0; }
.vn h1, .vn h2 { font-weight: 600; line-height: 1.12; letter-spacing: -0.015em; text-wrap: balance; overflow-wrap: anywhere; }
.vn button:focus-visible, .vn input:focus-visible { outline: 2px solid var(--vn-accent); outline-offset: 3px; }
.vn-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

/* Backdrop */
.vn-scene, .vn-actors { position: absolute; inset: 0; overflow: hidden; pointer-events: none; user-select: none; }
.vn-backdrop { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; animation: vn-appear 0.9s ease both; }
.vn-backdrop.is-leaving { animation: vn-vanish 0.9s ease both; }
.vn-scene::after { position: absolute; inset: 0; z-index: 1; content: ""; opacity: 0; transition: opacity 0.6s; }
.vn.has-backdrop .vn-scene::after { opacity: 1; background: linear-gradient(rgb(var(--vn-veil) / 72%), rgb(var(--vn-veil) / 0%) 20%); }
.vn.has-backdrop[data-layout="scroll"][data-screen="story"] .vn-scene::after { background: rgb(var(--vn-veil) / 87%); }
.vn.has-backdrop:is([data-view="card"], [data-screen="ask"]) .vn-scene::after { background: rgb(var(--vn-veil) / 78%); }
.vn.has-backdrop[data-screen="title"] .vn-scene::after { background: linear-gradient(to top, rgb(var(--vn-veil) / 97%) 22%, rgb(var(--vn-veil) / 72%) 52%, rgb(var(--vn-veil) / 8%) 88%); }

/* Bar */
.vn-bar { position: absolute; z-index: 5; top: 0; right: 0; left: 0; display: flex; align-items: center; gap: 2px; padding: 10px 12px 10px 20px; font-size: 14px; }
.vn:not([data-screen="story"]) .vn-bar { display: none; }
.vn-bar__title { flex: 1; min-width: 0; overflow: hidden; color: var(--vn-quiet); text-overflow: ellipsis; white-space: nowrap; }
.vn-bar button, .vn-panel header button { display: grid; flex: none; width: 40px; height: 40px; padding: 0; place-items: center; border: 0; border-radius: 50%; background: none; color: var(--vn-ink); opacity: 0.72; }
.vn-bar button:hover, .vn-panel header button:hover { background: var(--vn-line); opacity: 1; }
.vn-bar button:disabled { opacity: 0.25; pointer-events: none; }
.vn svg { width: 22px; height: 22px; fill: none; stroke: currentcolor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.vn.has-backdrop[data-layout="stage"] .vn-bar__title { color: var(--vn-ink); text-shadow: 0 0 12px rgb(var(--vn-veil)); }
.vn[data-layout="scroll"][data-screen="story"] .vn-bar { background: linear-gradient(rgb(var(--vn-veil) / 92%) 55%, transparent); }

.vn-page { position: relative; z-index: 2; display: flex; flex: 1; flex-direction: column; min-height: 0; }

/* Title and questions */
.vn-title, .vn-ask { display: flex; flex: 1; flex-direction: column; justify-content: safe flex-end; align-items: flex-start; width: min(880px, 100%); margin: 0 auto; padding: 8cqh 32px 12cqh; overflow-y: auto; }
.vn-title h1 { font-size: clamp(2.2em, 9cqw, 4.6em); }
.vn-title__sub { margin-top: 0.7em !important; font-size: 1.15em; }
.vn-title__author { margin-top: 0.5em !important; color: var(--vn-quiet); }
.vn-title__actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 2em; }
.vn-button { min-height: 46px; padding: 6px 24px; border: 1px solid var(--vn-line); border-radius: 6px; background: rgb(var(--vn-veil) / 45%); }
.vn-button:hover { border-color: var(--vn-accent); }
.vn-button.is-main { border-color: transparent; background: var(--vn-accent); color: var(--vn-on-accent, #17110c); font-weight: 600; }
.vn-button.is-main:hover { filter: brightness(1.08); }
.vn-ask { gap: 20px; justify-content: safe center; max-width: 520px; }
.vn-ask label { display: block; width: 100%; color: var(--vn-quiet); font-size: 0.85em; }
.vn-ask input { display: block; width: 100%; margin-top: 6px; padding: 10px 2px; border: 0; border-bottom: 2px solid var(--vn-line); background: none; color: var(--vn-ink); font: inherit; font-size: 1.5rem; }
.vn-ask input:focus-visible { border-color: var(--vn-accent); outline: none; }

/* Who is there: they stand on the box, in what it leaves of the height */
.vn[data-view="line"] .vn-actors { position: relative; z-index: 1; flex: 1; min-height: 0; pointer-events: auto; }
.vn[data-view="line"] .vn-page { flex: none; max-height: calc(100% - 56px); }
.vn-actor { position: absolute; bottom: 0; max-width: 46cqw; height: calc(100% - 56px); object-fit: contain; object-position: bottom; animation: vn-enter 0.45s ease both; transition: filter 0.35s, opacity 0.35s; }
.vn-actor:not(.is-cutout) { bottom: 20px; width: auto; max-width: 40cqw; height: min(calc(100% - 84px), 46cqh); border-radius: 8px; object-fit: cover; box-shadow: 0 10px 40px rgb(0 0 0 / 35%); }
.vn-actor.is-left { left: max(3cqw, calc(50cqw - 520px)); }
.vn-actor.is-right { right: max(3cqw, calc(50cqw - 520px)); }
.vn-actor.is-quiet { filter: brightness(0.55) saturate(0.7); }
.vn[data-tone="light"] .vn-actor.is-quiet { filter: brightness(0.86) saturate(0.45); }

/* Stage */
.vn-box { display: flex; flex-direction: column; min-height: max(31cqh, 172px); padding: 20px max(32px, calc(50cqw - 460px)) 20px; overflow-y: auto; border-top: 1px solid var(--vn-line); background: rgb(var(--vn-veil) / 92%); }
.vn-words { max-width: 62ch; white-space: pre-line; text-wrap: pretty; overflow-wrap: break-word; }
.vn-unsaid { visibility: hidden; }
.vn-name { display: flex; align-items: baseline; gap: 0.6em; margin-bottom: 0.2em; color: color-mix(in srgb, var(--vn-speaker, var(--vn-accent)), var(--vn-name-mix)); font-weight: 700; }
.vn-face { align-self: center; flex: none; width: 2.2em; height: 2.2em; overflow: hidden; border-radius: 50%; background: var(--vn-line); }
.vn-face img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; transform-origin: 50% 30%; }
.vn-face img.is-tall { transform: scale(1.5); }
.vn-name__how { color: var(--vn-quiet); font-size: 0.82em; font-style: italic; font-weight: 400; }
.vn-box.is-narration .vn-words, .vn-entry.is-narration .vn-words { font-style: italic; }
.vn-box.is-narration .vn-words em, .vn-entry.is-narration .vn-words em { font-style: normal; }
.vn-box.is-heading .vn-words, .vn-entry.is-heading .vn-words { font-size: 1.5em; font-weight: 600; line-height: 1.25; }
.vn-next { align-self: flex-end; margin-top: auto; min-height: 40px; padding: 8px 4px 0 16px; border: 0; background: none; color: var(--vn-quiet); font-size: 0.8em; }
.vn-next::after { display: inline-block; margin-left: 0.5em; content: "\25B8"; color: var(--vn-accent-ink); animation: vn-nudge 1.6s ease-in-out infinite; }
.vn-next:hover { color: var(--vn-ink); }
.vn.is-typing .vn-next { opacity: 0.35; }
.vn-page > .vn-next { margin: 0 auto; align-self: center; padding: 24px; }
.vn-card { display: flex; flex-direction: column; align-items: center; justify-content: center; margin: auto; padding: 80px 32px 24px; text-align: center; animation: vn-appear 0.7s ease both; }
.vn-card h2 { font-size: clamp(1.7em, 6cqw, 3em); }
.vn-card__count { margin-bottom: 0.6em !important; color: var(--vn-accent-ink); }
.vn-card .vn-title__actions { justify-content: center; }
.vn .vn-picture { flex: 1; min-height: 0; padding: 64px 32px 0; text-align: center; }
.vn-picture img { max-width: 100%; height: 100%; border-radius: 6px; object-fit: contain; animation: vn-appear 0.6s ease both; }

/* Choices */
.vn-menu { display: flex; flex-direction: column; gap: 2px; margin: 0.8em -14px 0 !important; list-style: none; }
.vn-menu[inert] { visibility: hidden; }
.vn-choice { display: flex; gap: 0.8em; width: 100%; min-height: 44px; padding: 8px 14px !important; border: 0; border-radius: 6px; background: none; text-align: left; }
.vn-choice:hover, .vn-choice:focus-visible { background: color-mix(in srgb, var(--vn-accent) 20%, transparent); }
.vn-choice__number { flex: none; min-width: 1.1em; color: var(--vn-accent-ink); font-variant-numeric: tabular-nums; }
.vn-choice__needs { margin-right: 0.45em; color: var(--vn-accent-ink); font-size: 0.9em; }
.vn-choice.is-picked { color: var(--vn-quiet); }
.vn-choice[aria-disabled] { background: none; color: var(--vn-quiet); opacity: 0.62; cursor: not-allowed; }
.vn-choice[aria-disabled] :is(.vn-choice__number, .vn-choice__needs) { color: inherit; }

/* Scrolling page, and the log */
.vn-scroll { flex: 1; min-height: 0; padding: 88px 24px 40px; overflow-y: auto; }
.vn-scroll__log, .vn-scroll__foot { display: flex; flex-direction: column; width: min(680px, 100%); margin: 0 auto; }
.vn-scroll__foot { scroll-margin-bottom: 40px; }
.vn-scroll, .vn-box { outline: none; }
.vn .vn-entry { margin-top: 1.15em; scroll-margin-top: 72px; transition: opacity 0.4s; }
.vn .vn-entry.is-same { margin-top: 0.5em; }
.vn .vn-entry.is-chapter { margin: 3.2em 0 1.4em; }
.vn-entry.is-chapter h2 { font-size: 1.9em; }
.vn .vn-entry.is-chapter:first-child { margin-top: 12cqh; }
.vn-panel .vn-entry.is-chapter:first-child { margin-top: 0; }
.vn-entry.is-end { display: none; }
.vn-entry.is-picked { padding-left: 1em; border-left: 2px solid var(--vn-accent); }
.vn-entry.is-picture img { max-width: 100%; border-radius: 6px; }
.vn-scroll .vn-entry:not(.is-now) { opacity: 0.66; }
@media (hover: hover) { .vn-scroll .vn-entry:not(.is-now):hover { opacity: 1; } }
.vn-scroll .vn-card { padding: 48px 0; }

/* What has changed */
.vn-toasts { position: absolute; z-index: 6; top: 60px; right: 20px; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; pointer-events: none; }
.vn-toast { padding: 5px 14px; border-radius: 6px; background: var(--vn-panel); color: var(--vn-ink); font-size: 0.78em; box-shadow: inset 3px 0 0 var(--vn-accent), 0 4px 18px rgb(0 0 0 / 28%); animation: vn-toast 2.8s ease both; }

/* Panels */
.vn-shade { position: absolute; inset: 0; z-index: 10; display: flex; justify-content: flex-end; background: rgb(0 0 0 / 45%); animation: vn-appear 0.2s ease both; }
.vn-panel { display: flex; flex-direction: column; width: min(480px, 100%); height: 100%; background: var(--vn-panel); font-size: 17px; }
.vn-panel header { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 10px 26px; }
.vn-panel header h2 { font-size: 1.3em; }
.vn-panel__body { display: flex; flex-direction: column; gap: 22px; min-height: 0; padding: 6px 26px 30px; overflow-y: auto; }
.vn-panel__hint { color: var(--vn-quiet); font-size: 0.88em; }
.vn-setting { min-width: 0; margin: 0; padding: 0; border: 0; }
.vn-setting legend { padding: 0 0 8px; color: var(--vn-quiet); font-size: 0.88em; }
.vn-setting > div { display: flex; flex-wrap: wrap; gap: 8px; }
.vn-setting button { min-height: 40px; padding: 4px 16px; border: 1px solid var(--vn-line); border-radius: 6px; background: none; }
.vn-setting button[aria-pressed="true"] { border-color: var(--vn-accent); box-shadow: inset 0 0 0 1px var(--vn-accent); }
.vn-state > div { display: flex; justify-content: space-between; gap: 20px; padding: 10px 0; border-bottom: 1px solid var(--vn-line); }
.vn-state dd { font-weight: 600; font-variant-numeric: tabular-nums; }

@container (max-width: 640px) {
  .vn-box, .vn-title, .vn-ask { padding-right: 20px; padding-left: 20px; }
  .vn-actor { max-width: 60cqw; }
  .vn-actor.is-left { left: 0; }
  .vn-actor.is-right { right: 0; }
  .vn-page { font-size: 0.94em; }
}
@keyframes vn-appear { from { opacity: 0; } }
@keyframes vn-vanish { to { opacity: 0; } }
@keyframes vn-enter { from { opacity: 0; translate: 0 14px; } }
@keyframes vn-nudge { 50% { translate: 4px 0; } }
@keyframes vn-toast { 0% { opacity: 0; translate: 16px 0; } 8%, 85% { opacity: 1; translate: 0 0; } 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .vn *, .vn *::before, .vn *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition: none !important; }
  .vn-toast { animation: none; }
}
`;
