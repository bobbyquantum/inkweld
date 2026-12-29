/** The neutral look: a white card for the words, nothing in the way. */
export const PLAIN = /* css */ `
.vn-box, .vn-title { box-shadow: 0 4px 24px rgb(0 20 40 / 22%); }
.vn-title { padding: 44px 64px; border-radius: 20px; background: color-mix(in srgb, var(--vn-box-color) 95%, transparent); color: var(--vn-box-ink); }
.vn-title h1 { font-size: calc(clamp(34px, 6cqw, 60px) * var(--vn-title-scale)); }
.vn-button { border-radius: 99px; }
.vn-button:not(.is-main) { background: none; color: inherit; }
.vn-choice:not([aria-disabled]) { box-shadow: 0 1px 3px rgb(0 20 40 / 12%); }
`;
