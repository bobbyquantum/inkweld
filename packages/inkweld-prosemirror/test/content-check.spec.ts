import { describe, expect, it } from 'vitest';

import { markdownToXml, xmlToMarkdown } from '../src/markdown';
import { describeMarkdownLoss, describeUnreadableXml, NODE_CHILDREN } from '../src/xml';

describe('describeUnreadableXml', () => {
  it.each([
    ['no content', ''],
    ['formatted text', '<paragraph>a <bold>b</bold><hard_break/><a href="x">c</a></paragraph>'],
    ['tag aliases', '<ul><list_item><paragraph>a</paragraph></list_item></ul>'],
    [
      'a table',
      '<table><tr><td><paragraph></paragraph></td></tr></table><horizontal_rule/>',
    ],
    [
      'a speech',
      '<speech speakerName="Mara"><parenthetical>low</parenthetical><dialogue>Go.</dialogue></speech>',
    ],
    [
      'story blocks',
      '<choice target="a">Go <em>on</em>.</choice><passage id="a">A</passage><story_step kind="jump" target="@end"/>',
    ],
    [
      'comments, also under the name y-prosemirror stores',
      '<paragraph><span data-mark="comment" commentId="1">a</span><span data-mark="comment--Ab1+/3d=" commentId="2">b</span></paragraph>',
    ],
  ])('accepts %s', (_what, xml) => {
    expect(describeUnreadableXml(xml)).toBeNull();
  });

  it.each([
    ['bare text', 'The bell broke.', 'pass format "markdown"'],
    ['formatted text without a paragraph', '<strong>a</strong>', 'wrap bare text'],
    ['an image without a paragraph', '<image src="a.png"/>', "<image> can't stand on its own"],
    ['HTML tags', '<div><paragraph>a</paragraph></div>', 'has no <div>'],
    ['names in another case', '<bulletList></bulletList>', 'has no <bulletList>'],
    ['a second document', '<doc><paragraph>a</paragraph></doc>', 'has no <doc>'],
    ['text in a quote', '<blockquote>a</blockquote>', "<blockquote> can't hold bare text"],
    ['a list in a cell', '<table><tr><td><ul></ul></td></tr></table>', 'only <paragraph>'],
    ['an empty cell', '<table><tr><td></td></tr></table>', 'at least a <paragraph>'],
    ['an unknown mark', '<paragraph><span data-mark="glow">a</span></paragraph>', 'mark "glow"'],
    ['formatting in code', '<code_block><em>a</em></code_block>', 'holds plain text'],
    ['an image without a source', '<paragraph><image alt="a"/></paragraph>', 'needs a src'],
    [
      'a link without an address',
      '<paragraph><span data-mark="link">a</span></paragraph>',
      'needs an href',
    ],
    [
      'a list item that begins with a heading',
      '<ul><list_item><heading level="2">a</heading></list_item></ul>',
      'must begin with a <paragraph>',
    ],
    [
      'a speech with an aside in the middle',
      '<speech><dialogue>a</dialogue><parenthetical>b</parenthetical><dialogue>c</dialogue></speech>',
      'start a new <speech>',
    ],
    ['a speech without a line', '<speech><parenthetical>a</parenthetical></speech>', 'one <dialogue>'],
    ['words in a story step', '<story_step kind="set">a</story_step>', "can't hold bare text"],
    ['an unclosed comment', '<paragraph>a</paragraph><!-- b', 'could not parse content'],
  ])('refuses %s', (_what, xml, reason) => {
    expect(describeUnreadableXml(xml)).toContain(reason);
  });

  it.each(['- ', '1. ', '> ', '- a\n-\n- b', '2. ## a\n   b', '- > a', '- - a', '- ```\n  a\n  ```', '- ---', '[a]()', '| a | |\n|--|--|\n| | b |', '![a](b.png)', '```\n```'])(
    'accepts what Markdown %j becomes',
    (markdown) => {
      expect(describeUnreadableXml(markdownToXml(markdown))).toBeNull();
    },
  );
});

describe('describeMarkdownLoss', () => {
  /** One of every block that can stand at the top of a text. */
  const BLOCKS: Record<string, string> = {
    paragraph: '<paragraph>&lt;choice&gt; a</paragraph>',
    blockquote: '<blockquote><paragraph>a</paragraph></blockquote>',
    horizontal_rule: '<horizontal_rule/>',
    heading: '<heading level="2">a</heading>',
    code_block: '<code_block>a</code_block>',
    ordered_list: '<ordered_list><list_item><paragraph>a</paragraph></list_item></ordered_list>',
    bullet_list: '<bullet_list><list_item><paragraph>a</paragraph></list_item></bullet_list>',
    table:
      '<table><table_row><table_header><paragraph>a</paragraph></table_header></table_row></table>',
    speech: '<speech speakerName="Mara"><dialogue>a</dialogue></speech>',
    choice: '<choice target="a">Go.</choice>',
    passage: '<passage id="a">A</passage>',
    story_step: '<story_step kind="jump" target="@end"/>',
  };

  it('knows an example of every block', () => {
    expect(Object.keys(BLOCKS)).toEqual([...NODE_CHILDREN['doc']]);
  });

  it.each(Object.entries(BLOCKS))('names %s only when Markdown drops it', (name, xml) => {
    const survives = markdownToXml(xmlToMarkdown(xml)).includes(`<${name}`);
    expect(describeMarkdownLoss(xml) === null).toBe(survives);
  });

  it('finds a story block inside another block', () => {
    const xml = `<paragraph>a</paragraph><blockquote>${BLOCKS['choice']}</blockquote>`;
    expect(describeMarkdownLoss(xml)).toContain('Read it as XML');
  });

  it('has nothing to say about an empty text', () => {
    expect(describeMarkdownLoss('')).toBeNull();
  });
});
