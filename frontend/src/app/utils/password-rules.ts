/** Any character that is not a letter or digit (in any script) or whitespace. */
export const SPECIAL_CHARACTER_PATTERN = /[^\p{L}\p{N}\s]/u;

export function hasSpecialCharacter(password: string): boolean {
  return SPECIAL_CHARACTER_PATTERN.test(password);
}
