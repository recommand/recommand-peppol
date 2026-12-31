/**
 * Finds the line of an element in an XML document from the XPath a validation finding
 * names, such as `/:Invoice[1]/cac:LegalMonetaryTotal[1]` or
 * `/*:Invoice[namespace-uri()='…'][1]/*:TaxTotal[1]`. Elements are matched on their
 * local name and position among siblings of that name, so namespace prefixes do not
 * have to agree. Returns a function that gives the 1-based line of the deepest element
 * of the path it can find, or null.
 */
export function xmlLineFinder(xml: string): (xpath: string | null | undefined) => number | null {
  const lineByPath = indexElementLines(xml);
  return (xpath) => {
    if (!xpath) return null;
    const segments = xpathSegments(xpath);
    for (let length = segments.length; length > 0; length--) {
      const line = lineByPath.get(segments.slice(0, length).join("/"));
      if (line !== undefined) return line;
    }
    return null;
  };
}

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;

function localName(name: string) {
  const colon = name.lastIndexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

/** Every element's path, as `Name[n]/Child[m]`, mapped to the line its start tag is on. */
function indexElementLines(xml: string): Map<string, number> {
  const lines = new Map<string, number>();
  type Frame = { path: string; counts: Map<string, number> };
  const stack: Frame[] = [{ path: "", counts: new Map() }];
  let line = 1;
  let scanned = 0;
  for (const match of xml.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    for (let i = scanned; i < index; i++) if (xml.charCodeAt(i) === 10) line++;
    scanned = index;
    const [token, closing, opening, , selfClosing] = match;
    if (opening) {
      const parent = stack[stack.length - 1];
      const name = localName(opening);
      const count = (parent.counts.get(name) ?? 0) + 1;
      parent.counts.set(name, count);
      const path = `${parent.path}${parent.path ? "/" : ""}${name}[${count}]`;
      if (!lines.has(path)) lines.set(path, line);
      if (!selfClosing) stack.push({ path, counts: new Map() });
    } else if (closing && stack.length > 1) {
      stack.pop();
    }
    for (let i = index; i < index + token.length; i++) if (xml.charCodeAt(i) === 10) line++;
    scanned = index + token.length;
  }
  return lines;
}

/** An XPath's element steps as `Name[n]`, without prefixes, other predicates or attributes. */
function xpathSegments(xpath: string): string[] {
  const steps: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of xpath) {
    if (char === "[") depth++;
    if (char === "]") depth--;
    if (char === "/" && depth === 0) {
      if (current) steps.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current) steps.push(current);

  return steps
    .filter((step) => !step.startsWith("@") && !step.endsWith("()"))
    .map((step) => {
      const bracket = step.indexOf("[");
      const name = localName(bracket === -1 ? step : step.slice(0, bracket));
      const positions = [...step.matchAll(/\[(\d+)\]/g)];
      const position = positions.length > 0 ? positions[positions.length - 1][1] : "1";
      return `${name}[${position}]`;
    });
}
