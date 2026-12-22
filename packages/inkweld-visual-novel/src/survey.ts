/** What a compiled story uses: its pictures and its variables. */
import { parseCondition, parseEffects, variablesIn } from './expression';
import { placeholdersIn, plainText, type Story, type StoryStep } from './story';

/** Every image reference of a story, once. */
export function picturesIn(story: Story): string[] {
  const references = [
    story.cover,
    ...Object.values(story.cast).flatMap((member) => [
      member.portrait,
      ...member.expressions.map((expression) => expression.image),
    ]),
    ...story.chapters.flatMap(({ steps }) =>
      steps.map((step) =>
        step.type === 'background' || step.type === 'picture' ? step.src : '',
      ),
    ),
  ];
  return [...new Set(references.filter(Boolean))];
}

function inCondition(source: string | undefined): string[] {
  const parsed = source ? parseCondition(source) : null;
  return parsed?.ok ? variablesIn(parsed.value) : [];
}

function inEffects(source: string | undefined): string[] {
  const parsed = source ? parseEffects(source) : null;
  if (!parsed?.ok) return [];
  return parsed.value.flatMap(({ name, value }) => [name, ...variablesIn(value)]);
}

/** Names of the variables a step reads, changes or shows. */
function variablesOf(step: StoryStep): string[] {
  switch (step.type) {
    case 'line':
    case 'narration':
    case 'heading':
      return placeholdersIn(plainText(step.text));
    case 'menu':
      return step.choices.flatMap((choice) => [
        ...placeholdersIn(plainText(choice.text)),
        ...inCondition(choice.when),
        ...inEffects(choice.effects),
      ]);
    case 'set':
      return inEffects(step.effects);
    case 'jump':
    case 'test':
      return inCondition(step.when);
    default:
      return [];
  }
}

/** In how many places the story uses each variable. */
export function variableUses(story: Story): Map<string, number> {
  const uses = new Map<string, number>();
  for (const { steps } of story.chapters) {
    for (const name of steps.flatMap(variablesOf)) {
      uses.set(name, (uses.get(name) ?? 0) + 1);
    }
  }
  return uses;
}
