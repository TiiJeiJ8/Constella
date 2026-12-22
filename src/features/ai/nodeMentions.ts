export interface NodeMention {
  nodeId: string;
  start: number;
  end: number;
}

// Keep the ID of the selected suggestion, even if two nodes have the same title.
// Edits outside a reference shift its offsets. Editing its text detaches it.
export function updateMentions(
  mentions: readonly NodeMention[],
  previous: string,
  next: string,
  cursor: number,
): NodeMention[] {
  if (!mentions.length || !next) return [];
  if (previous === next) return [...mentions];
  let start = 0;
  while (
    start < Math.min(cursor, next.length) &&
    previous[start] === next[start]
  )
    start++;
  let oldEnd = previous.length;
  let newEnd = next.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    previous[oldEnd - 1] === next[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }
  const delta = next.length - previous.length;
  return mentions.flatMap((mention) => {
    if (mention.end <= start) return [mention];
    if (mention.start < oldEnd) return [];
    return [
      {
        nodeId: mention.nodeId,
        start: mention.start + delta,
        end: mention.end + delta,
      },
    ];
  });
}

export function mentionQuery(
  text: string,
  cursor: number,
  mentions: readonly NodeMention[],
) {
  const start = text.lastIndexOf("@", cursor - 1);
  if (start < 0 || start >= cursor || /[\w.+-]/.test(text[start - 1] || ""))
    return null;
  if (mentions.some((mention) => start >= mention.start && start < mention.end))
    return null;
  const query = text.slice(start + 1, cursor);
  if (/\s/.test(query)) return null;
  return { start, end: cursor, query: query.toLocaleLowerCase() };
}
