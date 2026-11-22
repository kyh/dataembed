/** A part of a prompt between tags of its name, so the model reads where each begins and ends. */
export const section = (name: string, body: string) => `<${name}>\n${body}\n</${name}>`;

/** What a prompt holds in its `name` section, or null when it has none. */
export const sectionIn = (prompt: string, name: string) => {
  const open = `<${name}>\n`;
  const start = prompt.indexOf(open);
  const end = prompt.lastIndexOf(`\n</${name}>`);

  return start === -1 || end < start + open.length ? null : prompt.slice(start + open.length, end);
};
