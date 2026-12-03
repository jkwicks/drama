/** The first sentence (or line) of a synopsis, for result rows. */
export function firstLine(text: string | null): string | null {
  if (!text) return null;
  const line = text.split(/\n/)[0].trim();
  const sentence = line.match(/^.+?[.!?。！？](?=\s|$)/)?.[0] ?? line;
  return sentence.length > 160 ? `${sentence.slice(0, 157).trimEnd()}…` : sentence;
}
