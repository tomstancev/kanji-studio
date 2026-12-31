// Reads the component structure of kanji from KanjiVG
// (<g kvg:element="…" kvg:original="…" kvg:phon="…" kvg:part="…">).

const attr = (tag, name) => tag.match(new RegExp(`kvg:${name}="([^"]*)"`))?.[1];

/** Parses one <kanji> block into a tree of { element, original, phon, part, number, radical, paths, children }. */
function parseTree(block) {
  const root = { children: [], paths: 0 };
  const stack = [root];
  for (const [tag] of block.matchAll(/<g\b[^>]*>|<\/g>|<path\b[^>]*>/g)) {
    const top = stack[stack.length - 1];
    if (tag === "</g>") stack.pop();
    else if (tag.startsWith("<path")) top.paths++;
    else {
      const node = {
        element: attr(tag, "element"),
        original: attr(tag, "original"),
        phon: attr(tag, "phon"),
        part: attr(tag, "part"),
        number: attr(tag, "number"),
        radical: attr(tag, "radical"),
        partial: attr(tag, "partial"),
        children: [],
        paths: 0,
      };
      top.children.push(node);
      stack.push(node);
    }
  }
  return root.children[0];
}

/**
 * Direct components of a kanji: the first named groups met on each branch.
 * `rest` is true when some strokes belong to no named component.
 */
function components(kanji, tree) {
  const parts = [];
  const seenParts = new Set();
  let rest = false;
  const visit = (node) => {
    if (node.paths) rest = true;
    for (const child of node.children) {
      if (!child.element || child.element === kanji) {
        visit(child);
        continue;
      }
      if (child.part) {
        // A component split in two by another one (衣 in 裏) counts once.
        const key = `${child.element}/${child.number ?? ""}`;
        if (child.part !== "1" && seenParts.has(key)) continue;
        seenParts.add(key);
      }
      parts.push({
        c: child.element,
        ...(child.original && child.original !== child.element ? { o: child.original } : {}),
        ...(child.phon ? { phon: child.phon } : {}),
        ...(child.radical ? { rad: 1 } : {}),
      });
    }
  };
  visit(tree);
  return { parts, rest };
}

/** Map of kanji → { parts, rest } for every character `wanted` accepts. */
export function readStructures(xml, wanted) {
  const out = new Map();
  for (const m of xml.matchAll(/<kanji id="kvg:kanji_([0-9a-f]+)">([\s\S]*?)<\/kanji>/g)) {
    const kanji = String.fromCodePoint(parseInt(m[1], 16));
    if (!wanted(kanji)) continue;
    const tree = parseTree(m[2]);
    if (tree) out.set(kanji, components(kanji, tree));
  }
  return out;
}
