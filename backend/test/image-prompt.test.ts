/**
 * What a prompt says about the elements that were chosen for an image.
 */
import { describe, expect, it } from 'bun:test';
import { BaseImageProvider } from '../src/services/image-providers/base-provider';
import type { ReferenceImage, WorldbuildingContext } from '../src/types/image-generation';

class TestProvider extends BaseImageProvider {
  readonly type = 'openai';
  readonly name = 'Test';
  isAvailable = () => true;
  getModels = () => [];
  generate = () => Promise.reject(new Error('Not needed here'));

  prompt(worldbuildingContext: WorldbuildingContext[], referenceImages: ReferenceImage[] = []) {
    return this.buildPromptWithContext({
      prompt: 'two friends at the harbour',
      profileId: 'p1',
      provider: 'openai',
      model: 'm1',
      worldbuildingContext,
      referenceImages,
    });
  }
}

const provider = new TestProvider();

const element = (over: Partial<WorldbuildingContext>): WorldbuildingContext => ({
  elementId: 'elara',
  name: 'Elara',
  type: 'Character',
  role: 'subject',
  data: {},
  ...over,
});

const image = (name: string): ReferenceImage => ({
  name,
  type: 'Character',
  data: 'QUJD',
  mimeType: 'image/png',
  source: `media://${name}.png`,
});

describe('the prompt of an image', () => {
  it('is the text alone when there is nothing to add', () => {
    // What the app wrote into the prompt itself needn't be said again
    expect(provider.prompt([element({}), element({ role: 'reference' })])).toBe(
      'two friends at the harbour'
    );
  });

  it('describes the elements, a reference like any other subject', () => {
    const prompt = provider.prompt([
      element({ data: { hair: 'red' } }),
      element({ name: 'Theron', role: 'reference', data: { eyes: 'grey' } }),
      element({ name: 'Harbour', type: 'Location', role: 'setting', roleDescription: 'at dusk' }),
    ]);
    expect(prompt).toStartWith('two friends at the harbour\n\n--- Worldbuilding Context ---\n');
    expect(prompt).toContain('[Main Subject] "Elara" (Character):\n\nData: {\n  "hair": "red"\n}');
    expect(prompt).toContain('[Main Subject] "Theron" (Character):');
    expect(prompt).toContain('"Harbour" (Location):\nat dusk\n');
  });

  it('starts with who the images show, because some models only read the beginning', () => {
    expect(provider.prompt([], [image('Theron'), image('Elara')])).toBe(
      'Reference images: image 1 shows "Theron" (Character), image 2 shows "Elara" (Character). Keep what they look like.\n\ntwo friends at the harbour'
    );
  });
});
