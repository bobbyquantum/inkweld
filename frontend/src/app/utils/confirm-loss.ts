/**
 * Ask before deleting something that takes other things with it, and ask
 * again if more of them turned up while the question was open, such as links
 * a collaborator added. `ask` shows how many will go.
 */
export async function confirmLoss(
  count: () => number,
  ask: (count: number) => Promise<boolean>
): Promise<boolean> {
  let shown: number;
  do {
    shown = count();
    if (!(await ask(shown))) return false;
  } while (count() > shown);
  return true;
}
