import { SKILL_MENTION_MARKER } from "./explicit-skill-prompt.ts";
export { explicitSkillPrompt, SKILL_MENTION_MARKER } from "./explicit-skill-prompt.ts";

import type { SkillEntry } from "./skills-extension.ts";

/** Where mentions get skills: names and descriptions to search, the text of one chosen skill. */
export type SkillsSource = {
  list(): Promise<SkillEntry[]>;
  read(uri: string): Promise<string>;
};

const SKILL_URI = /^skill:\/\/(?:[^/]+\/)*([^/]+)\/SKILL\.md$/;

/** BB's mention contract supplies only metadata while searching and resolves one body at send time. */
export function createSkillMentionProvider(source: SkillsSource) {
  return {
    id: "skill-library",
    label: "Skills",
    triggers: ["~"] as const,
    async search({ query }: { query: string }) {
      const needle = query.toLowerCase();
      return (await source.list())
        .filter(({ name, description }) => name.length <= 200 && (name.toLowerCase().includes(needle) || description.toLowerCase().includes(needle)))
        .slice(0, 20)
        .map(({ name, description, uri }) => ({ id: encodeURIComponent(uri), title: name, subtitle: description }));
    },
    async resolve(itemId: string) {
      let uri: string;
      try {
        uri = decodeURIComponent(itemId);
      } catch {
        throw new Error("Invalid selected skill reference");
      }
      const name = uri.length <= 400 ? SKILL_URI.exec(uri)?.[1] : undefined;
      if (!name) throw new Error("Invalid selected skill reference");
      const body = (await source.read(uri)).replace(/^---\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/u, "").trim();
      if (!body) throw new Error(`Skill ${JSON.stringify(name)} has no instructions`);
      return { context: `${SKILL_MENTION_MARKER}\n${name}\n\n${body}` };
    },
  };
}
