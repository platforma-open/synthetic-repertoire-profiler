import type {
  AssemblingFeature,
  ParentRegionConfig,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";

/**
 * The feature the run uses, in MiXCR syntax, or undefined for a Full run. Custom text "Full" is
 * the Full preset typed by hand.
 */
export function requestedAssemblingFeature(
  feature: AssemblingFeature,
  customText: string | undefined,
): string | undefined {
  const text = feature === "Custom" ? (customText ?? "").replace(/\s+/g, "") : feature;
  return text === "Full" ? undefined : text;
}

/** Display labels for the dropdown. `CDR3:CDR3` reads as `CDR3`, as in Amplicon Alignment. */
export function assemblingFeatureLabel(feature: AssemblingFeature): string {
  if (feature === "Full") return "Full sequence";
  if (feature === "CDR3:CDR3") return "CDR3";
  if (feature === "Custom") return "Custom (advanced)";
  return feature;
}

/**
 * Whether the run can take an assembling feature: a single-domain VDJ run. That is
 * whole-dataset germline auto-detect, or manual schemes where every configured parent
 * uses the `vdj` scheme. An scFv run (a `scfv` scheme, or a region asking for per-domain
 * auto-detect) cannot: Amplicon Alignment's scFv counterpart sets the feature per chain.
 * The settings panel shows the control only when this is true, and args ignore a stale
 * value otherwise.
 */
export function assemblingFeatureApplies(
  vdjAutoDetect: boolean | undefined,
  parentRegions: ParentRegionConfig[] | undefined,
): boolean {
  if (vdjAutoDetect) return true;
  const configured = (parentRegions ?? []).filter((c) => c.scheme !== "none");
  return (
    configured.length > 0 &&
    configured.every((c) => c.scheme === "vdj") &&
    !configured.some((c) => c.regions.some((r) => r.autoDetect))
  );
}

/** A top-level region in parent coordinates (0-based, end-exclusive). */
export type RegionSpan = { name: string; begin: number; end: number; ignored?: boolean };

/** What a feature leaves to the parent: regions it never reaches, and unread windows inside the rest. */
export type Coverage = { imputed: string[]; windows: [number, number][] };

type Point = { text: string; region: string; edge: "Begin" | "End"; offset: number };
type Piece = { text: string; from: Point; to: Point };

const POINT = /^([A-Za-z0-9_]+?)(Begin|End)(?:\(([+-]?\d+)\))?$/;
const REGION = /^[A-Za-z0-9_]+$/;

/**
 * The pieces of a feature, in MiXCR's syntax: `FIRSTBegin(+n):LASTEnd(-m)` pieces joined by commas,
 * offsets in nucleotides. A preset `FIRST:LAST` is the piece `FIRSTBegin:LASTEnd`. Undefined for `Full`.
 */
export function assemblingFeaturePieces(feature: string): Piece[] | undefined {
  const text = feature.replace(/\s+/g, "");
  if (text === "Full") return undefined;
  const fail = (part: string): never => {
    throw new Error(
      `Assembling feature "${feature}": cannot read "${part}". Write pieces like ` +
        `CDR1Begin:FR3Begin(+16), joined by commas.`,
    );
  };
  return text.split(",").map((part) => {
    const ends = part.split(":");
    if (ends.length !== 2) fail(part);
    if (
      REGION.test(ends[0]) &&
      REGION.test(ends[1]) &&
      !POINT.test(ends[0]) &&
      !POINT.test(ends[1])
    )
      return piece(part, `${ends[0]}Begin`, `${ends[1]}End`, fail);
    return piece(part, ends[0], ends[1], fail);
  });
}

function piece(text: string, from: string, to: string, fail: (part: string) => never): Piece {
  const point = (t: string): Point => {
    const m = POINT.exec(t);
    if (!m) return fail(text);
    return {
      text: t,
      region: m[1],
      edge: m[2] as "Begin" | "End",
      offset: m[3] ? Number(m[3]) : 0,
    };
  };
  return { text, from: point(from), to: point(to) };
}

const CANONICAL_VDJ = ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4"];

/**
 * Why a custom feature text cannot run, or undefined when it can. Germline auto-detect names only
 * FR1..FR4, and the workflow declares columns from those names before the run.
 */
export function customAssemblingFeatureError(
  text: string | undefined,
  vdjAutoDetect: boolean | undefined,
): string | undefined {
  if ((text ?? "").trim() === "") return "Enter a custom assembling feature.";
  try {
    const pieces = assemblingFeaturePieces(text!);
    if (pieces === undefined) return undefined;
    if (vdjAutoDetect) {
      const other = pieces
        .flatMap((p) => [p.from, p.to])
        .find((pt) => !CANONICAL_VDJ.includes(pt.region));
      if (other)
        return `Assembling feature "${text}": with germline auto-detect, points name FR1..FR4; ${other.text} does not.`;
    }
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

/**
 * Resolves a feature against one parent's top-level regions. A region no piece reaches is imputed (an
 * ignored one too: the range decides what reads must cover). Every other unread position becomes part
 * of an unread window. Throws on a point the parent lacks, a point outside the parent, an empty piece,
 * overlapping pieces, or a window cutting an ignored region, which reads must cover. Windows are
 * resolved on [0, length); a point may reach up to [bound], past them.
 */
export function resolveCoverage(
  feature: string,
  regions: RegionSpan[],
  length: number,
  ignoredSubRegions: RegionSpan[] = [],
  bound: number = length,
): Coverage {
  const pieces = assemblingFeaturePieces(feature);
  if (pieces === undefined) return { imputed: [], windows: [] };
  const err = (msg: string) => new Error(`Assembling feature "${feature}": ${msg}`);
  const pos = (p: Point): number => {
    const r = regions.find((x) => x.name === p.region);
    if (!r) throw err(`reference point ${p.text}: the parent has no region named ${p.region}.`);
    const at = (p.edge === "Begin" ? r.begin : r.end) + p.offset;
    if (at < 0 || at > bound)
      throw err(`reference point ${p.text} falls outside the parent (0..${bound}).`);
    return at;
  };
  const spans = pieces
    .map((p) => {
      const span = { text: p.text, begin: pos(p.from), end: pos(p.to) };
      if (span.begin >= span.end) throw err(`piece ${p.text} is empty or reversed.`);
      return span;
    })
    .sort((a, b) => a.begin - b.begin);
  for (let i = 0; i + 1 < spans.length; i++)
    if (spans[i].end > spans[i + 1].begin)
      throw err(`pieces ${spans[i].text} and ${spans[i + 1].text} overlap.`);

  const covered = Array.from({ length }, () => false);
  for (const s of spans) for (let i = s.begin; i < Math.min(s.end, length); i++) covered[i] = true;
  const imputed = regions.filter((r) => covered.slice(r.begin, r.end).every((c) => !c));
  const inImputed = (i: number) => imputed.some((r) => i >= r.begin && i < r.end);

  const windows: [number, number][] = [];
  for (let i = 0; i < length; i++) {
    if (covered[i] || inImputed(i)) continue;
    let j = i;
    while (j < length && !covered[j] && !inImputed(j)) j++;
    windows.push([i, j]);
    i = j - 1;
  }
  for (const [b, e] of windows) {
    const cut = [...regions, ...ignoredSubRegions].find(
      (r) => r.ignored && r.begin < e && b < r.end,
    );
    if (cut)
      throw err(
        `the unread window [${b}, ${e}) cuts the ignored region ${cut.name}, which reads must cover.`,
      );
  }
  return { imputed: imputed.map((r) => r.name), windows };
}

/**
 * For manual `vdj` schemes: per parent, what the feature imputes within the drawn regions. Region
 * offsets are cumulative from the drawn lengths. A point may lie past the last region, up to the
 * parent's length when the FASTA is pasted. The parent past the last region is resolved at run time,
 * when every parent's length is known.
 */
export function coverageByParent(
  configs: ParentRegionConfig[] | undefined,
  feature: string,
  parentLengths?: Map<string, number>,
): Map<string, Coverage> {
  const out = new Map<string, Coverage>();
  for (const c of configs ?? []) {
    if (c.scheme !== "vdj") continue;
    let pos = 0;
    const ignoredSubRegions: RegionSpan[] = [];
    const regions: RegionSpan[] = c.regions.map((r) => {
      const span = { name: r.name.trim(), begin: pos, end: pos + r.length, ignored: r.ignored };
      let childPos = pos;
      for (const child of r.children ?? []) {
        if (child.ignored)
          ignoredSubRegions.push({
            name: child.name.trim(),
            begin: childPos,
            end: childPos + child.length,
            ignored: true,
          });
        childPos += child.length;
      }
      pos += r.length;
      return span;
    });
    try {
      const bound = parentLengths?.get(c.parentId) ?? Number.POSITIVE_INFINITY;
      out.set(c.parentId, resolveCoverage(feature, regions, pos, ignoredSubRegions, bound));
    } catch (e) {
      throw new Error(`Parent ${c.parentId}: ${(e as Error).message}`);
    }
  }
  return out;
}
