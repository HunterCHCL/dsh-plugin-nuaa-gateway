// A deliberately small YAML subset parser for cordis.patch.yml in tests.
// It supports indentation-based maps/sequences, quoted and plain scalars and
// inline [a, b] arrays. It is NOT a general YAML implementation.

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function scalar(text) {
  const value = text.trim();
  if (value === '') return null;
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1).split(',').map((part) => scalar(part)).filter((part) => part !== '');
  }
  if ((value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null' || value === '~') return null;
  if (/^-?\d+$/.test(value)) return Number(value);
  return value;
}

function splitKey(text) {
  const m = /^([^:]+):(?:\s+(.*))?$/.exec(text);
  if (m === null) return null;
  return { key: m[1].trim(), rest: (m[2] ?? '').trim() };
}

/**
 * Parse the YAML subset used by cordis.patch.yml.
 * @param {string} text
 * @returns {unknown}
 */
export function parseSimpleYaml(text) {
  const lines = [];
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const clean = stripComment(raw).replace(/\s+$/, '');
    if (clean.trim() === '') continue;
    const indent = clean.match(/^ */)[0].length;
    lines.push({ indent, text: clean.trim() });
  }
  let at = 0;

  function parseBlock(indent) {
    if (at >= lines.length) return null;
    if (lines[at].indent !== indent) throw new Error('unexpected indentation at line ' + (at + 1));
    return lines[at].text.startsWith('- ') || lines[at].text === '-'
      ? parseSequence(indent)
      : parseMap(indent);
  }

  function parseSequence(indent) {
    const out = [];
    while (at < lines.length && lines[at].indent === indent &&
      (lines[at].text.startsWith('- ') || lines[at].text === '-')) {
      const rest = lines[at].text === '-' ? '' : lines[at].text.slice(2).trim();
      at += 1;
      if (rest === '') {
        out.push(at < lines.length && lines[at].indent > indent ? parseBlock(lines[at].indent) : null);
        continue;
      }
      const pair = splitKey(rest);
      if (pair === null) {
        out.push(scalar(rest));
        continue;
      }
      const item = {};
      if (pair.rest === '') {
        item[pair.key] = at < lines.length && lines[at].indent > indent
          ? parseBlock(lines[at].indent)
          : null;
      } else {
        item[pair.key] = scalar(pair.rest);
      }
      if (at < lines.length && lines[at].indent > indent && !lines[at].text.startsWith('- ') &&
        lines[at].text !== '-') {
        const more = parseMap(lines[at].indent);
        Object.assign(item, more);
      }
      out.push(item);
    }
    return out;
  }

  function parseMap(indent) {
    const out = {};
    while (at < lines.length && lines[at].indent === indent &&
      !(lines[at].text.startsWith('- ') || lines[at].text === '-')) {
      const pair = splitKey(lines[at].text);
      if (pair === null) throw new Error('expected key: value at line ' + (at + 1));
      at += 1;
      if (pair.rest === '') {
        out[pair.key] = at < lines.length && lines[at].indent > indent
          ? parseBlock(lines[at].indent)
          : null;
      } else {
        out[pair.key] = scalar(pair.rest);
      }
    }
    return out;
  }

  if (lines.length === 0) return null;
  return parseBlock(lines[0].indent);
}
