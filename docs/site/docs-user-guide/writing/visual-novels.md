---
id: visual-novels
title: Visual Novels
description: Write branching dialogue with choices and a state that remembers them, play it, and export it as one HTML file.
sidebar_position: 6
---

import ThemedImage from '@site/src/components/ThemedImage';

# Visual Novels

A visual novel is a story the reader plays. You write it as conversations, put choices between the lines, and Inkweld turns them into chapters with portraits, backdrops and several endings. The result exports as one HTML file that opens in any browser, with nothing to install.

<ThemedImage
  src="/img/features/visual-novel-map"
  alt="The story map of a visual novel: chapters as rows, passages as cards, and lines for the choices between them"
/>

:::tip[See one first]
Pick **Visual Novel (Demo)** when you create a project. It is a short story in three chapters with six endings that uses most of what is on this page.
:::

## Make a visual novel

1. Click **Create** in the project tree and pick **Visual novel**.
2. In the tab that opens, click **Write the first chapter**. This makes a conversation and opens it.
3. Write lines as in any conversation: `Mara: You made it.` starts a line by Mara.

If you already have conversations, use **Add a chapter** on the story map to pick them. Chapters are ordinary conversations, so comments, snapshots, publishing and working together all still apply. **Take out of the story** only removes the chapter from the novel. The conversation stays in the project.

## Add choices

Click **Choice** in the bar below a conversation and type what the reader can say or do. **Enter** adds the next choice. Choices next to each other form one menu.

<ThemedImage
  src="/img/features/visual-novel-editor"
  alt="A chapter in the editor, with a menu of choices and the passages they lead to"
/>

A new choice continues with the lines below the menu. To lead somewhere else, click the label at its end and choose under **Leads to**:

| Leads to                | What happens                                                            |
| ----------------------- | ----------------------------------------------------------------------- |
| **Continue below**      | The story carries on under the menu                                     |
| A passage or chapter    | The story goes to that place, in this chapter or another one            |
| **Back to the choices** | The same menu is offered again, for questions that can be asked in turn |
| **Next chapter**        | Skips the rest of this chapter                                          |
| **The end**             | Ends the story                                                          |

**New passage…**, below the list, adds a passage after this part of the chapter, leads the choice there and takes you to it.

### Passages

A **passage** is a part of a chapter that is only reached through a choice or a **Go to…**. The story never runs into one from the lines above. When a passage ends, it returns to the choices that led there and carries on below them, so a side question needs no way back. That is also true of a passage in another chapter.

A chapter that runs out of lines goes on with the next chapter. The last one ends the story.

To name an ending, let the choice lead to a passage that finishes with a **Go to…** to **The end**. Its settings have a field for the name.

### The Story menu

**Story** in the bar adds the other blocks: **Passage**, **Go to…**, **Change state**, **Only if…**, **Otherwise** and **Backdrop**.

## Remember what happened

The **State** view of the visual novel lists what the story remembers: a number such as trust, a yes or no such as whether the reader has met the captain, or a text such as their name. All chapters share it.

- **Picking it changes**, in the settings of a choice, changes the state. So does a **Change state** block between lines.
- **Can be picked when** locks a choice until something is true. A locked choice is greyed out, or left out if you tick **Hide it instead of greying it out**.
- **Only if…** shows the lines after it only when something is true, up to **In any case**.
- Write a name in braces, as it stands in the **State** view, to show its value in the text: `Good evening, {Reader's name}.`
- **Ask the reader first** asks for a text before the story starts. **Show to the reader** lets them look the value up while playing.

The form covers most cases. **Write it out** lets you type instead:

```text
trust >= 3 and not met_mara
trust += 1; met_mara; nickname = "Fox"
```

You can combine conditions with `and`, `or`, `not` and brackets, and calculate with `+ - * /`. `random(1, 6)` rolls a die, and `seen("cellar")` is how often the reader has been in a passage. A passage shows its name for conditions when you click it. If two chapters have a passage of the same name, the one in the condition's own chapter counts.

## Cast and backdrops

Everyone who speaks appears in the **Cast** view. A speaker linked to an element uses its picture, and you can choose another one, a colour and a side of the stage. **The reader plays** says which speaker the reader is.

Add **expressions** for other faces of the same person. The note on a line picks one: a line by Mara marked _(worried)_ shows the picture you called "worried". Readers don't see a note that is only the name of an expression. Pictures with a transparent background look best. Pictures come from the project's media library, and **Upload images** in the picker adds new ones.

A **Backdrop** block sets the picture behind the story from there on. It also clears the stage, so use one when the scene changes.

## Look

The **Look** view holds the title, the picture on the title screen and everything about how the story appears, with a preview beside it.

<ThemedImage
  src="/img/features/visual-novel-look"
  alt="The Look view: a grid of themes and colours beside a preview of the title screen"
/>

Start with a **Theme**: Plain, Classic, Fantasy, Horror, Cyberpunk, Noir, Pixel, Comic or Phone chat. A theme sets the colours, the lettering, the text box and the way things move. Then change what you like:

| Setting                       | What it does                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Colours**                   | Two accents, the text box, its words and the background                                                                                                |
| **How solid the text box is** | Lets the picture show through                                                                                                                          |
| **Lettering**                 | One typeface for the words and one for titles and names, out of fifteen                                                                                |
| **How it is read**            | **Stage** shows one line at a time in front of a backdrop. **Page** keeps the conversation on the page as it grows. Readers can switch while they play |
| **Where the text box stands** | Below, above or beside the speaker                                                                                                                     |
| **Where the choices are**     | In a list, in a row or over the picture                                                                                                                |
| **How words appear**          | Letter by letter or all at once                                                                                                                        |
| **Patterns and movement**     | Turns off the extras of the theme, such as scan lines or a flicker                                                                                     |

**Back to the theme** undoes your changes. If you try another theme and come back, they are still there. A hint appears when words would be hard to read on the colours you picked.

## Check and play

The **Story map** draws every passage and the ways between them. Click a card to open that place in the editor, or its play button to play from there. If something is wrong, such as a choice that leads nowhere or a passage no choice leads to, a button with the number of problems appears at the top. Click a problem to go to it.

The **Play** view plays the story from the title or from any passage, with its state beside it.

<ThemedImage
  src="/img/features/visual-novel-play"
  alt="Playing a visual novel in Inkweld, with a character on a backdrop, a choice of answers, and the state beside it"
/>

## Publish

A visual novel is published from the **Publishing** tab, like everything else in a project:

1. Open **Publishing** and click **New plan for “(name)”**. The visual novel demo project already has a plan
2. Look at the story in the plan's **Preview** section, or play it any time in **Play**
3. Click **Generate**

You get one file with the story, its pictures, its typefaces and the player inside. Send it to someone or put it on any web host: it works offline and loads nothing from elsewhere.

Readers can go back, read what was said so far, change the size and speed of the text, and close the page and continue later. **Space** or **Enter** goes on, the number keys pick a choice and **Backspace** goes back.

Pictures are packed at up to 1600 pixels, so the file stays small enough to send. Anyone with the file can look inside it, including at endings they have not reached.

## With an AI assistant

Assistants connected through [MCP](../ai-mcp/mcp-clients) can read a visual novel with its problems, change its state, cast and look, and write chapters with choices and passages.
