/**
 * Whether the browser keeps the page away from its storage, as it does when
 * the user has blocked cookies and site data. The word `localStorage` alone
 * throws then, and no database opens. A full disk doesn't count: it only
 * refuses what is written.
 */
export function isStorageBlocked(): boolean {
  try {
    localStorage.getItem('inkweld-probe');
    return false;
  } catch {
    return true;
  }
}
