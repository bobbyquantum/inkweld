import {
  type Speaker,
  speakerOf,
} from '@components/conversation/conversation-commands';
import {
  ELEMENT_REF_NODE_NAME,
  PARENTHETICAL_NODE_NAME,
  SPEECH_NODE_NAME,
} from '@inkweld/prosemirror/schema';
import { speechExtensionLabel } from '@inkweld/prosemirror/xml';
import { type Fragment, type Node, type Slice } from 'prosemirror-model';

/** What a copy has to know about the project. */
export interface CopyHost {
  /** The project that the text belongs to, as "username/slug". */
  projectKey(): string | null;
  /** The name that the chapter shows for somebody who speaks. */
  speakerName(speaker: Speaker): string;
}

/** What stands in front of a line of a conversation, such as "Mara (O.S.): ". */
export function speakerCue(
  host: CopyHost,
  speaker: Speaker,
  extension: unknown
): string {
  return `${host.speakerName(speaker)}${speechExtensionLabel(extension)}: `;
}

/**
 * A copied text for programs without formatting, as it reads in the chapter.
 * ProseMirror by itself writes nothing for the name of an element, for a line
 * break and for somebody who speaks.
 */
export function copiedText(slice: Slice, host: CopyHost): string {
  let { content } = slice;
  // Who copies a few words of a line doesn't want the name in front of them.
  // ProseMirror leaves the same elements out of the HTML.
  const isInside = slice.openStart > 1;
  while (
    isInside &&
    content.childCount === 1 &&
    content.firstChild!.childCount === 1
  ) {
    ({ content } = content.firstChild!);
  }
  return blocksOf(content, host).join('\n\n');
}

function blocksOf(content: Fragment, host: CopyHost): string[] {
  if (content.firstChild?.isInline) return [inlineText(content)];
  return content.content.flatMap(node => {
    if (node.type.name === SPEECH_NODE_NAME) return [speechText(node, host)];
    if (node.isTextblock) return [inlineText(node.content)];
    return blocksOf(node.content, host);
  });
}

function speechText(speech: Node, host: CopyHost): string {
  const parts = speech.children.map(part => {
    const text = inlineText(part.content);
    const isHow = part.type.name === PARENTHETICAL_NODE_NAME;
    return isHow && text ? `(${text})` : text;
  });
  const cue = speakerCue(host, speakerOf(speech), speech.attrs['extension']);
  return cue + parts.filter(Boolean).join(' ');
}

function inlineText(content: Fragment): string {
  return content.textBetween(0, content.size, '', ({ type, attrs }) => {
    if (type.name === 'hard_break') return '\n';
    if (type.name !== ELEMENT_REF_NODE_NAME) return '';
    return attrs['displayText'] as string;
  });
}
