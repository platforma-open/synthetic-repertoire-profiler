// Parent FASTA parsing, used by the model's `.args` and by the region-scheme editor.

export type ParsedParent = { id: string; sequence: string };

/** Parse FASTA text into parents. The id is the first whitespace-delimited token
 *  of the header; the body is concatenated and upper-cased. */
export function parseParentFasta(text: string | undefined): ParsedParent[] {
  if (!text) return [];
  const parents: ParsedParent[] = [];
  let id: string | undefined;
  let body: string[] = [];
  const flush = () => {
    if (id !== undefined) parents.push({ id, sequence: body.join("").toUpperCase() });
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    if (line.startsWith(">")) {
      flush();
      // mitool parses the same FASTA independently and must derive the same id: the region
      // scheme is keyed by these values and matched against mitool's output, so a mismatch
      // silently drops the whole scheme. Changing this convention requires the same change
      // in mitool.
      id = line.slice(1).trim().split(/\s+/)[0] ?? "";
      body = [];
    } else if (id !== undefined) {
      body.push(line);
    }
  }
  flush();
  return parents;
}

/** Everything but the bases and the IUPAC ambiguity codes, which is what mitool reads. */
const NOT_NUCLEOTIDE = /[^ACGTNRYSWKMBDHV]/g;

/**
 * What makes a pasted parent FASTA unusable, or undefined: mitool cannot read it, or two parents
 * share an id and their results could not be told apart. Shown on the field, and re-checked by
 * `.args(...)`. Empty text is not an issue here.
 */
export function parentFastaIssue(text: string | undefined): string | undefined {
  const trimmed = (text ?? "").trim();
  if (trimmed === "") return undefined;
  if (!trimmed.startsWith(">"))
    return 'Start each parent with a header line, for example ">parentA".';
  const seen = new Set<string>();
  for (const { id, sequence } of parseParentFasta(trimmed)) {
    if (id === "") return 'A header has no name. Write one after ">", for example ">parentA".';
    if (seen.has(id)) return `More than one parent is named ${id}.`;
    seen.add(id);
    const bases = sequence.replace(/\s/g, "");
    if (bases === "") return `Parent ${id} has no sequence.`;
    const wrong = [...new Set(bases.match(NOT_NUCLEOTIDE))].sort();
    if (wrong.length > 0)
      return `Parent ${id} is not a nucleotide sequence: it contains ${wrong.join(", ")}.`;
  }
  return undefined;
}
