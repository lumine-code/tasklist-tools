// The grammar supplies one opaque token including both delimiters. A query
// at a point avoids walking the list and skips completed tasks and raw code.
exports.equationAtPosition = (context, { position }) => {
  const node = context.getSyntaxNodeAtBufferPosition(position);
  if (!node || node.type !== "math" || node.hasError || node.hasChanges) return null;
  const start = node.startPosition;
  const end = node.endPosition;
  if (
    position.row !== start.row ||
    position.row !== end.row ||
    position.column < start.column ||
    position.column >= end.column
  )
    return null;
  const size = end.column - start.column - 2;
  if (size <= 0 || size > 4096) return null;
  const text = node.text;
  if (!text.startsWith("$") || !text.endsWith("$")) return null;
  const tex = text.slice(1, -1);
  return tex.trim() ? { range: { start, end }, tex } : null;
};
