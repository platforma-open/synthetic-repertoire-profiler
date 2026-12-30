import type { GraphMakerState } from "@milaboratories/graph-maker";
import type {
  ImportFileHandle,
  InferOutputsType,
  PColumnIdAndSpec,
  PFrameHandle,
  PlDataTableStateV2,
  PObjectSpec,
  PlRef,
  TreeNodeAccessor,
} from "@platforma-sdk/model";
import {
  BlockModelV3,
  ColumnsCollection,
  createPlDataTableStateV2,
  createPlDataTableV3,
  DataModelBuilder,
  isPColumnSpec,
  parseResourceMap,
} from "@platforma-sdk/model";
import type {
  AssemblingFeature,
  FrameShiftMode,
  ParentInputMode,
  ParentRegionConfig,
  RegionDef,
  RegionScheme,
  ChainId,
  RunMode,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
import { kind } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
import type { PatternParts, UmiSpec } from "./pattern";
import type { Coverage } from "./assemblingFeature";
import {
  assemblingFeatureApplies,
  coverageByParent,
  customAssemblingFeatureError,
  requestedAssemblingFeature,
} from "./assemblingFeature";
import { parentFastaIssue, parseParentFasta } from "./parentFasta";
import { applyParams, dataFromParams, templateParams, UMI_DEFAULTS } from "./params";
import {
  DEFAULT_TAG_PATTERN_PAIRED,
  DEFAULT_TAG_PATTERN_SINGLE,
  parsePattern,
  patternUmiSpec,
} from "./pattern";

export {
  DEFAULT_TAG_PATTERN_PAIRED,
  DEFAULT_TAG_PATTERN_SINGLE,
  parsePattern,
  patternHasUmi,
  patternUmiSpec,
} from "./pattern";
export type { LengthRange, PatternHalf, PatternParts, UmiSpec } from "./pattern";
export { parentFastaIssue, parseParentFasta } from "./parentFasta";
export { alignmentBarParts } from "./alignmentBar";
export {
  assemblingFeaturePieces,
  customAssemblingFeatureError,
  resolveCoverage,
  assemblingFeatureApplies,
  assemblingFeatureLabel,
} from "./assemblingFeature";
export { ASSEMBLING_FEATURES } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
export type { AlignmentBarPart, AlignReport, ParseReport } from "./alignmentBar";
export type { ParsedParent } from "./parentFasta";

// The parent-input and region shapes are part of the kind's init-params
// contract, so the kind declares them. Re-exported here because the UI reads
// them from the model, and only the model is on its import path.
export type {
  AssemblingFeature,
  FrameShiftMode,
  ParentInputMode,
  ParentRegionConfig,
  RegionDef,
  RegionScheme,
  ChainId,
};

// Same reason: the settings panel parses an imported region-annotation file.
export { parseRegionAnnotation } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";

/** mitool emits progress lines `[==PROGRESS==]<stage>: <pct>%  ETA: <eta>`. */
export const ProgressPrefix = "[==PROGRESS==]";
export const ProgressPattern =
  /(?<stage>[^:]*):(?: *(?<progress>[0-9.]+)%)?(?: *ETA: *(?<eta>.+))?/;

/** A column discovered in a known-set TSV: its header and the value type
 *  inferred from a sample of its values. */
export type KnownColumnInfo = {
  header: string;
  type: "Int" | "Double" | "String";
};

/** The conventional VDJ V-domain partition (FR/CDR), in order. The editor seeds the
 *  `vdj` scheme from this list; it is not a constraint. An engineered V-domain may
 *  insert a region between two of these, put one in place of another, or rename one —
 *  an engineered scaffold carrying a grafted insert does all three. */
export const VDJ_REGION_NAMES = ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4"] as const;

const FEATURE_NAME_RE = /^[A-Za-z0-9_]+$/;

/**
 * What is wrong with a region or full-sequence name, or undefined. Shown on the name
 * fields, and re-checked by `.args(...)` so the field and the run gate cannot disagree.
 */
export function featureNameError(
  name: string | undefined,
  kind: "region" | "sequence" = "region",
): string | undefined {
  const trimmed = (name ?? "").trim();
  if (trimmed === "") return "Name is required.";
  if (!FEATURE_NAME_RE.test(trimmed))
    return `Invalid ${kind} name.\nOnly numbers, letters, and underscores are allowed.`;
  return undefined;
}

export const DUPLICATE_NAME_ERROR = "Names must be unique.";

/**
 * Non-empty names used more than once across a parent's regions and sub-regions, trimmed.
 * Every name becomes an output column id, so the whole parent is one namespace. Shown on
 * the name fields, and re-checked by `.args(...)`.
 */
export function duplicateRegionNames(
  regions: { name: string; children?: { name: string }[] }[],
): Set<string> {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const r of regions.flatMap((r) => [r, ...(r.children ?? [])])) {
    const name = r.name.trim();
    if (name === "") continue;
    if (seen.has(name)) dups.add(name);
    seen.add(name);
  }
  return dups;
}

/**
 * What is wrong with a region or sub-region length, or undefined. Shown on the length
 * fields, and re-checked by `.args(...)`.
 */
export function regionLengthError(length: number | undefined): string | undefined {
  if (length === undefined || !Number.isInteger(length) || length <= 0) return "Whole number > 0";
  return undefined;
}

/** The seven canonical FR/CDR region names, in order. Germline auto-detect subdivides
 *  each V-domain into these. An scFv domain's columns are the domain name prefixed onto
 *  each — `VH_FR1`…`VH_FR4`. The Python `assemble` step and the workflow's `scfvAuto`
 *  region config expand the same list, so all three must stay in step. */
const CANONICAL_VDJ_REGIONS = ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4"] as const;

/** The receptor each chain id belongs to (variant-key doc, section 4). */
const CHAIN_RECEPTOR: Record<ChainId, "IG" | "TCRAB" | "TCRGD"> = {
  IGHeavy: "IG",
  IGLight: "IG",
  TCRBeta: "TCRAB",
  TCRAlpha: "TCRAB",
  TCRDelta: "TCRGD",
  TCRGamma: "TCRGD",
};

/** Region name -> chain id, for every chain-tagged region. A region's chain is its own, else
 *  the parent's (`vdj` sets one chain for the whole parent; `scfv` tags its two domains per
 *  region). A sub-region inherits its region's chain. An auto-detect V-domain becomes a
 *  container (the whole-domain `VH` / `VL` sequence column) holding its seven FR/CDR children, so
 *  the domain name and each `<domain>_FR1`…`<domain>_FR4` take the domain's chain. Empty when no
 *  chain is set — the run then falls back to the single run-level chain. */
export function buildRegionChains(
  configs: ParentRegionConfig[] | undefined,
): Record<string, ChainId> {
  // Region names are user text: a plain `{}` would read `toString`/`constructor` off the
  // prototype, so the conflict check below sees a phantom prior chain. A null-proto map has
  // own keys only.
  const out: Record<string, ChainId> = Object.create(null);
  // Reject two parents that reuse a region name but tag it with different chains: the map is
  // keyed by name, so a silent overwrite would label both parents' columns with one chain.
  const assign = (name: string, chain: ChainId) => {
    const prev = out[name];
    if (prev !== undefined && prev !== chain)
      throw new Error(
        `Region '${name}' is tagged as two different chains (${prev} and ${chain}). ` +
          "Give the regions distinct names, or split the parents into separate runs.",
      );
    out[name] = chain;
  };
  for (const c of configs ?? []) {
    // A parent set to `none` contributes no columns; skip it so a stale chain or auto-detect
    // flag left from a previous scheme does not reach the run.
    if (c.scheme === "none") continue;
    // The parent chain is a vdj-scheme control; ignore a value left over from a scheme switch
    // (custom carries no chain; an scfv-expanded config tags its domains per region instead).
    const parentChain = c.scheme === "vdj" ? c.chain : undefined;
    for (const r of c.regions ?? []) {
      // An ignored region (linker, hinge) carries no column, so its chain is
      // meaningless and must not count toward the run's chain set.
      if (r.ignored) continue;
      const rc = r.chain ?? parentChain;
      if (r.autoDetect) {
        if (rc) {
          assign(r.name, rc); // whole-domain container column
          for (const canonical of CANONICAL_VDJ_REGIONS) assign(`${r.name}_${canonical}`, rc);
        }
        continue;
      }
      if (rc) assign(r.name, rc);
      for (const child of r.children ?? []) {
        if (child.ignored) continue;
        const cc = child.chain ?? rc;
        if (cc) assign(child.name, cc);
      }
    }
  }
  return out;
}

/** Per parent, the distinct chains its non-ignored regions carry. A parent with no chain tag
 *  and a `none` parent are omitted. Used to tell a real scFv (both chains in one parent) from
 *  two single-chain parents that merely add up to two chains across the run. */
export function chainSetsByParent(configs: ParentRegionConfig[] | undefined): ChainId[][] {
  const out: ChainId[][] = [];
  for (const c of configs ?? []) {
    if (c.scheme === "none") continue;
    const set = new Set<ChainId>();
    const parentChain = c.scheme === "vdj" ? c.chain : undefined;
    for (const r of c.regions ?? []) {
      if (r.ignored) continue;
      const rc = r.chain ?? parentChain;
      if (rc) set.add(rc);
      for (const child of r.children ?? []) {
        if (child.ignored) continue;
        const cc = child.chain ?? rc;
        if (cc) set.add(cc);
      }
    }
    if (set.size > 0) out.push([...set]);
  }
  return out;
}

/** True when any non-ignored region asks for germline auto-detect — an scFv run that
 *  subdivides its V-domains per domain. Distinct from whole-dataset `vdjAutoDetect`. */
export function hasAutoDetectRegion(configs: ParentRegionConfig[] | undefined): boolean {
  return (configs ?? []).some(
    (c) =>
      // A `none` parent's regions are inactive; a stale auto-detect flag must not activate.
      c.scheme !== "none" && (c.regions ?? []).some((r) => r.autoDetect === true && !r.ignored),
  );
}

/** Expands every `scfv` config into the equivalent auto-detect `custom` config: the two
 *  domains flanking the located linker, each germline-auto-detected and chain-tagged, with
 *  the linker ignored. The rest of the pipeline then treats it like any auto-detect run.
 *  Non-scfv configs pass through unchanged. Needs each scFv parent's pasted sequence to
 *  find the linker, so the scFv scheme requires a pasted parent. */
export function expandScfvConfigs(
  configs: ParentRegionConfig[] | undefined,
  parentSeqs: Map<string, string>,
): ParentRegionConfig[] | undefined {
  if (!configs) return configs;
  return configs.map((c) => (c.scheme === "scfv" ? expandOneScfv(c, parentSeqs) : c));
}

function expandOneScfv(c: ParentRegionConfig, parentSeqs: Map<string, string>): ParentRegionConfig {
  const linker = (c.linker ?? "").toUpperCase().replace(/\s/g, "");
  if (!linker) throw new Error(`scFv parent ${c.parentId}: a linker sequence is required.`);
  if (!/^[ACGT]+$/.test(linker))
    throw new Error(`scFv parent ${c.parentId}: the linker must be plain nucleotides (A/C/G/T).`);
  if (c.regions.length !== 2)
    throw new Error(`scFv parent ${c.parentId}: needs exactly two domains (heavy and light).`);
  const seq = parentSeqs.get(c.parentId);
  if (seq === undefined)
    throw new Error(
      `scFv parent ${c.parentId}: paste the parent sequence — the scFv scheme locates the linker in it.`,
    );
  const idx = seq.indexOf(linker);
  if (idx < 0)
    throw new Error(`scFv parent ${c.parentId}: the linker was not found in the parent sequence.`);
  if (seq.indexOf(linker, idx + 1) >= 0)
    throw new Error(
      `scFv parent ${c.parentId}: the linker occurs more than once — it must be unique in the parent.`,
    );
  const firstLen = idx;
  const secondLen = seq.length - idx - linker.length;
  if (firstLen <= 0 || secondLen <= 0)
    throw new Error(
      `scFv parent ${c.parentId}: the linker leaves no sequence for one of the two domains.`,
    );
  const [first, second] = c.regions;
  // Both domains must be chain-tagged with distinct chains, else the run exports no heavy/light
  // tags and no paired-receptor identity. The chain-set validity (one receptor) is checked later.
  if (!first.chain || !second.chain || first.chain === second.chain)
    throw new Error(
      `scFv parent ${c.parentId}: tag the two domains with distinct chains (for example IG Heavy and IG Light).`,
    );
  return {
    parentId: c.parentId,
    scheme: "custom",
    regions: [
      { name: first.name, length: firstLen, chain: first.chain, autoDetect: true },
      { name: "Linker", length: linker.length, ignored: true },
      { name: second.name, length: secondLen, chain: second.chain, autoDetect: true },
    ],
  };
}

/** Refuses a chain set that is neither one chain nor one two-chain receptor. A
 *  profiler vdj run keys one chain (`resolution: chain`) or one paired receptor
 *  such as an scFv (`resolution: receptor`). Two chains must share a receptor. */
export function validateChainSet(chainIds: ChainId[]): void {
  const ids = [...new Set(chainIds)];
  if (ids.length <= 1) return;
  if (ids.length > 2)
    throw new Error(
      `A run keys one chain or one paired receptor, but its regions span ${ids.length} chains. ` +
        "Split the parents by chain into separate runs.",
    );
  const receptors = new Set(ids.map((id) => CHAIN_RECEPTOR[id]));
  if (receptors.size > 1)
    throw new Error(
      "A paired run's two chains must belong to one receptor " +
        "(for example IG Heavy and IG Light). Split the parents by receptor.",
    );
}

/** A resolved span in the parent's own nucleotide frame. `children`, when present,
 *  tile the span exactly; their offsets are absolute in the same frame, so every span
 *  in the overlay is read the same way. */
type Span = {
  name: string;
  begin: number;
  end: number;
  ignored?: boolean;
  imputed?: boolean;
  autoDetect?: boolean;
  children?: Span[];
};

/** Builds the `--parent-regions` overlay JSON (offsets cumulative from region
 *  lengths) consumed by mitool and re-parsed by the workflow. Returns undefined
 *  when nothing is configured. Throws on an invalid partition. */
export function buildParentRegionsJson(
  configs: ParentRegionConfig[] | undefined,
  parentLengths?: Map<string, number>,
  coverage?: Map<string, Coverage>,
): string | undefined {
  const parents: Record<
    string,
    {
      scheme: RegionScheme;
      completeFeatureName?: string;
      regions: Span[];
      imputedWindows?: { begin: number; end: number }[];
    }
  > = Object.create(null); // parent ids are user text: `toString`/`__proto__` must be plain keys
  for (const c of configs ?? []) {
    const af = c.completeFeatureName?.trim() || undefined;
    if (c.scheme === "none" && !af) continue; // nothing to carry for this parent
    const afError = af && featureNameError(af, "sequence");
    if (afError) throw new Error(`Full sequence name '${af}' (parent ${c.parentId}): ${afError}`);

    // Name and length are checked identically at either level — a sub-region is an
    // ordinary span that happens to sit inside another.
    const checked = (r: RegionDef): string => {
      const name = r.name.trim();
      if (c.scheme !== "none") {
        const nameError = featureNameError(name);
        if (nameError)
          throw new Error(`Region name '${r.name}' (parent ${c.parentId}): ${nameError}`);
        const lengthError = regionLengthError(r.length);
        if (lengthError) throw new Error(`Region '${name}' (parent ${c.parentId}): ${lengthError}`);
      }
      return name;
    };

    let pos = 0;
    const regions: Span[] = c.regions.map((r) => {
      const name = checked(r);
      const begin = pos;
      pos += r.length;
      const end = pos;
      // `ignored` / `autoDetect` are emitted only when true, so an existing config without
      // either produces a byte-identical overlay and its cached run still matches.
      const span: Span = { name, begin, end };
      // Outside the assembling feature: imputed rather than ignored, since the range decides
      // which regions reads must cover. Emitted only when true, like `ignored`.
      if (coverage?.get(c.parentId)?.imputed.includes(name)) span.imputed = true;
      else if (r.ignored) span.ignored = true;
      if (r.autoDetect) {
        if (r.ignored)
          throw new Error(
            `Region '${name}' (parent ${c.parentId}) is ignored and cannot be auto-detected.`,
          );
        if (r.children?.length)
          throw new Error(
            `Region '${name}' (parent ${c.parentId}) is auto-detected and cannot have sub-regions.`,
          );
        span.autoDetect = true;
      }
      if (!r.children?.length) return span;

      if (r.ignored)
        throw new Error(
          `Region '${name}' (parent ${c.parentId}) is ignored and cannot have sub-regions.`,
        );
      // Sub-regions run on the same cumulative rule, seeded at their region's begin.
      // Tiling then reduces to one check: the lengths must add up to the region's own.
      let childPos = begin;
      const children: Span[] = r.children.map((child) => {
        const childName = checked(child);
        const childBegin = childPos;
        childPos += child.length;
        const childSpan: Span = { name: childName, begin: childBegin, end: childPos };
        // An imputed region is filled from the parent already; mitool refuses an ignored child there.
        if (child.ignored && !span.imputed) childSpan.ignored = true;
        return childSpan;
      });
      if (childPos !== end)
        throw new Error(
          `Sub-regions of '${name}' (parent ${c.parentId}) must tile it exactly: they total ` +
            `${childPos - begin} nt, but '${name}' is ${end - begin} nt.`,
        );
      span.children = children;
      return span;
    });

    // `vdj` and `custom` both carry a free region list, so both need at least one region.
    // (`none` reaches here only to carry a complete feature name, and has no regions.)
    // mitool rejects an empty list too; catching it here puts the error in the settings
    // panel instead of at run time.
    if (c.scheme !== "none" && regions.length === 0)
      throw new Error(`Scheme '${c.scheme}' (parent ${c.parentId}) needs at least one region.`);
    // mitool rejects a region that ends past the parent. Lengths are known only for a
    // pasted FASTA; an uploaded file is checked by mitool at run time.
    const parentLength = parentLengths?.get(c.parentId);
    if (c.scheme !== "none" && parentLength !== undefined && pos > parentLength)
      throw new Error(
        `Regions span ${pos} nt — longer than parent ${c.parentId} (${parentLength} nt).`,
      );
    const [duplicate] = duplicateRegionNames(regions);
    if (duplicate !== undefined)
      throw new Error(`Region name '${duplicate}' (parent ${c.parentId}): ${DUPLICATE_NAME_ERROR}`);

    // Second line, for state that reached `data` before the parser grew the check above.
    if (parents[c.parentId] !== undefined)
      throw new Error(`More than one region scheme for parent ${c.parentId}.`);

    parents[c.parentId] = {
      scheme: c.scheme,
      completeFeatureName: af,
      regions: c.scheme === "none" ? [] : regions,
    };
    // Emitted only when present, so an overlay without windows keeps its exact bytes.
    const windows = coverage?.get(c.parentId)?.windows ?? [];
    if (windows.length > 0)
      parents[c.parentId].imputedWindows = windows.map(([begin, end]) => ({ begin, end }));
  }
  return Object.keys(parents).length === 0 ? undefined : JSON.stringify({ version: 1, parents });
}

/** A parent, or one domain of it, that VDJ auto-detect cannot annotate. Without a parent id the
 *  message is about the FASTA itself. */
export type ParentFailure = { parentId?: string; domain?: string; message: string };

/** The result of a parent check. `key` names the parents and domains it is about. */
export type ParentCheck = { key: string; failures: ParentFailure[] };

/** What the prerun needs to check the parents. An uploaded FASTA is the prerun's own import. */
export type ParentCheckRequest = {
  key: string;
  parentSequence?: string;
  autoRegionScheme?: string;
};

type ParentCheckSettings = Pick<
  BlockData,
  | "parentInputMode"
  | "parentSequence"
  | "parentFileHandle"
  | "vdjAutoDetect"
  | "parentRegions"
  | "parentCheck"
  | "parentCheckAwaited"
>;

/** The parent check the current settings need, or undefined: VDJ auto-detect is off, or the
 *  settings have an error that `.args(...)` reports already. */
export function parentCheckRequest(data: ParentCheckSettings): ParentCheckRequest | undefined {
  const pasted = data.parentInputMode === "fastaSequence" ? pastedParents(data) : undefined;
  const parents = pasted ?? data.parentFileHandle;
  if (!parents || parentFastaIssue(pasted) !== undefined) return undefined;
  let autoRegionScheme: string | undefined;
  if (!data.vdjAutoDetect) {
    try {
      const regions = expandScfvConfigs(data.parentRegions, pastedParentSequences(data));
      if (hasAutoDetectRegion(regions))
        autoRegionScheme = buildParentRegionsJson(regions, pastedParentLengths(data));
    } catch {
      // A throw here would also stop the prerun from uploading files.
      return undefined;
    }
    if (autoRegionScheme === undefined) return undefined;
  }
  return {
    key: JSON.stringify([parents, autoRegionScheme ?? null]),
    parentSequence: pasted,
    autoRegionScheme,
  };
}

/** The parents known to fail VDJ auto-detect under the current settings. Empty while the check
 *  has not answered for them. */
export function parentCheckFailures(data: ParentCheckSettings): ParentFailure[] {
  if (data.parentCheck === undefined) return [];
  return data.parentCheck.key === parentCheckRequest(data)?.key ? data.parentCheck.failures : [];
}

/** True while an open window waits for the check of the current parents. */
export function isParentCheckPending(data: ParentCheckSettings): boolean {
  const awaited = data.parentCheckAwaited;
  return (
    awaited !== undefined &&
    awaited !== data.parentCheck?.key &&
    awaited === parentCheckRequest(data)?.key
  );
}

const MAX_NAMED_FAILURES = 3;

/** What to tell the user about the parents that fail the check, or undefined when none is known
 *  to. Names are quoted: a parent can be called anything, also a common word. */
export function parentCheckIssue(data: ParentCheckSettings): string | undefined {
  const failures = parentCheckFailures(data);
  if (failures.length === 0) return undefined;
  const named = failures.slice(0, MAX_NAMED_FAILURES).map(({ parentId, domain, message }) => {
    const where = parentId === undefined ? "FASTA" : `"${parentId}"`;
    return `${where}${domain === undefined ? "" : `, ${domain}`}: ${message}.`;
  });
  const more = failures.length - named.length;
  return [
    failures.length === 1
      ? "There is a problem with a parent sequence."
      : "There are problems with the parent sequences.",
    ...named,
    ...(more > 0 ? [`And ${more} more.`] : []),
    "Correct the sequences, or set their VDJ regions manually.",
  ].join(" ");
}

/** Unified, UI-editable block state (V3 data model). The `.args(...)` lambda
 *  projects this to the workflow-facing args; view-only fields stay here. */
export type BlockData = {
  // `customBlockLabel` is the user-renamed override of both the trace label and
  // the subtitle. `subtitleLabel` holds the selected dataset's current name, kept
  // in sync by the UI while the block is open; it never reaches the args.
  customBlockLabel?: string;
  subtitleLabel?: string;

  // Input reads — a fastq dataset from the result pool.
  input?: PlRef;

  // mitool tag pattern: insert capture (R1/R2) + optional UMI. UMI presence and layout
  // are derived by parsing this string — see patternUmiSpec.
  tagPattern?: string;
  // → mitool parse -u: also match the reverse-complemented read (single-end), or the
  // swapped mates (paired-end). Absent = forward only.
  unstranded?: boolean;

  // Parents (alignment references) — FASTA, two modes.
  parentInputMode: ParentInputMode;
  parentSequence?: string; // fastaSequence: pasted FASTA
  parentFileHandle?: ImportFileHandle; // fastaFile: uploaded FASTA

  // The last result of the prerun's parent check, copied here by the UI because the Run gate
  // reads only data. It counts only while its key matches the current settings
  // (parentCheckFailures). Absent = not checked, which does not block the run. Never in args.
  parentCheck?: ParentCheck;
  // The key of the parents an open window waits for the check of: Run is held only then
  // (isParentCheckPending). A block no window has opened has no mark and runs unchecked, because
  // nothing would copy the result for it. If the window closes before the result comes, Run stays
  // held until the block is opened again. Never in args.
  parentCheckAwaited?: string;

  // Optional per-parent region schemes (FR/CDR or custom), keyed by parent id.
  // Empty/absent = no regions (today's behaviour). Projected to the
  // `--parent-regions` overlay JSON in args. Ignored while `vdjAutoDetect` is on.
  parentRegions?: ParentRegionConfig[];

  // Whole-dataset germline auto-annotation. When true, EVERY parent is treated as
  // a VDJ V-domain and its FR1–FR4 boundaries are inferred from germline in the
  // workflow (repseqio) — the manual per-parent region editor is hidden and
  // `parentRegions` is not projected. All-or-nothing; no mixing with manual schemes.
  vdjAutoDetect?: boolean;

  // The immune chain the run's variants belong to, under the `vdj` scheme. Optional:
  // unset = `vdj` with the chain unresolved (the behaviour before this field existed).
  // Set = the variant axis carries vdj/chain, with the receptor and recombination
  // derived from it. Ignored under `amplicon`. See variantScopeDomain in the workflow.
  chain?: ChainId;

  // The part of a VDJ parent variants are assembled from ("Full" = the whole parent).
  // Regions outside it are masked to the parent and need not be covered by reads. Applies
  // only to a single-domain VDJ run (assemblingFeatureApplies); ignored otherwise.
  assemblingFeature: AssemblingFeature;
  // The feature in MiXCR syntax when assemblingFeature is "Custom", for example
  // `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End` for mates that leave a gap inside FR3.
  customAssemblingFeature?: string;
  // Also write the regions outside the assembling feature, filled from the parent, as
  // "Imputed" columns, plus the imputed whole sequence. Meaningful only with a range.
  imputeGermline: boolean;

  // Optional known-variant set(s) — TSV with arbitrary headers, nt and/or aa.
  // May supply one, both, or neither. The columns are user-mapped (the format
  // is not fixed): per level the UI discovers headers + inferred types
  // (`known{Nt,Aa}Columns`), and the user picks which is the ID, the Sequence,
  // and which to import as metadata. The chosen ID/Sequence names go to mitool;
  // the metadata columns become `knownVariantMetadata/*` PColumns.
  knownNtFileHandle?: ImportFileHandle;
  knownAaFileHandle?: ImportFileHandle;
  knownNtColumns?: KnownColumnInfo[];
  knownNtIdColumn?: string;
  knownNtSequenceColumn?: string;
  knownNtMetadataColumns: string[];
  knownNtImportError?: string;
  knownAaColumns?: KnownColumnInfo[];
  knownAaIdColumn?: string;
  knownAaSequenceColumn?: string;
  knownAaMetadataColumns: string[];
  knownAaImportError?: string;

  // Restrict the exported variant repertoire to variants that matched a known
  // entry. Only meaningful when a known set (nt and/or aa) is supplied; the UI
  // shows the checkbox only then. `undefined` = the default, which is OFF (the
  // user opts in). When ON, the whole exported `variants` frame is filtered per
  // level — nt keeps `assignStatus == ASSIGNED`, aa keeps variants carrying a
  // `knownAaKey`. A level with no match signal (e.g. nt with only an aa set)
  // exports empty.
  exportOnlyKnown?: boolean;

  // Opt-in nucleotide-level export; OFF by default. When on, the workflow exports
  // every nt-related column (nt variants, per-sample nt abundance, nt sequences,
  // parent→nt + nt↔aa linkers, and the nt known-set overlay) into the downstream
  // `variants` frame. When off, only the amino-acid level is exported. The nt
  // state matrix has its own flag — the two are independent, because the matrix
  // is the expensive part and a user may want the tables without it, or the
  // matrix without the tables. (Was `ntStateMatrix`, which only toggled the nt
  // state matrix — migrated forward below.)
  exportNt: boolean;

  // Emits the AMINO-ACID per-variant state matrix (one row per variant per parent
  // position) and the Residue Composition page that reads it. ON by default. The
  // matrix is dense, so its size is variants x parentLength — turn it off on
  // repertoires large enough for that product to dominate the run.
  exportStateMatrix: boolean;

  // The same for the NUCLEOTIDE state matrix; OFF by default. Three times the
  // positions of the aa one, so it is the most expensive thing the block emits.
  // It also carries the nt parent-residue track, which mitool writes only
  // alongside this matrix.
  exportNtStateMatrix: boolean;

  // Optional per-fragment mutation-load filter (Advanced). Applied by mitool's
  // align step (AlignParams.filter, via -Malign.filter.*): a fragment whose
  // alignment to the parent carries more mutations than allowed is rejected as a
  // likely misalignment / off-target read. Empty = mitool default (off). Both may
  // be set; mitool applies each gate independently.
  maxMutations?: number; // reject if the alignment has more than this many mutations (edit ops)
  maxMutationFraction?: number; // reject if mutations / parentLength exceeds this (0 < f ≤ 1)

  // Rejects any read whose alignment carries an indel (-Malign.filter.maxIndels=0),
  // so no indel-bearing variant forms and read counts fall accordingly.
  substitutionsOnly?: boolean;

  // Optional per-variant amino-acid mutation-load filter (Advanced). Applied by
  // mitool's call-mutations step (CallMutationsParams, via -Mcall-mutations.*):
  // an in-frame variant whose aa-mutation count (aaMutations edit ops vs the
  // aa-translated parent) exceeds the gate is dropped. Empty = mitool default
  // (off). Both may be set; mitool applies each gate independently.
  maxAaMutations?: number; // reject if the aa alignment has more than this many mutations (edit ops)
  maxAaMutationFraction?: number; // reject if aaMutations / aaParentLength exceeds this (0 < f ≤ 1)

  // Frame-shift guard (Advanced). Both mitool modes test the reading frame
  // first, so a variant whose net indel length divides by three never reaches
  // the guard — a heavily substituted library member cannot be flagged. TRIPLET
  // stops there; AA_MISMATCH adds a rescue for a frame-disrupting variant whose
  // protein stays within `frameShiftAaThreshold` mismatches of the parent.
  // Empty = mitool defaults (AA_MISMATCH / 10).
  frameShiftMode?: FrameShiftMode;
  frameShiftAaThreshold?: number; // AA_MISMATCH only; ignored under TRIPLET

  // Drop non-productive variants: frame-shifted ones, and in-frame ones whose
  // translation carries a stop codon. The workflow filters after mitool, so the QC
  // table still counts them. Every variant carries an isProductive column either way.
  filterNonProductive: boolean;

  // minBaseQuality → align step (AlignParams.filter): reject a fragment if ANY
  // read base inside the parent-covered span is below this Phred. Bases outside
  // the span (overhang, adapter tails) are ignored.
  minBaseQuality?: number;
  // minVariantQuality → assemble step (AssembleParams): drop a variant whose
  // aggregated per-position quality dips below this Phred at ANY position.
  minVariantQuality?: number;
  // minVariantReads → assemble step (AssembleParams): drop a variant supported by
  // fewer than this many reads. Absent = off, unlike the two gates above.
  minVariantReads?: number;

  // UMI consensus settings, used and required only when the tag pattern carries a UMI.
  minReadsPerConsensus?: number; // consensus -O minRecordsPerConsensus
  minUmiQuality?: number; // refine-tags -q

  // Optional per-sample mitool resource overrides (Advanced). Empty = the workflow's
  // per-step sizing (resources.lib.tengo). Replace it on every per-sample mitool step.
  perProcessMemGB?: number;
  // Memory for the cross-sample aggregation and the parquet imports that follow
  // it. Separate from perProcessMemGB: those steps are variant-keyed, so they grow
  // with the repertoire rather than with one sample. The steps size themselves from
  // their input; this applies only on a backend that cannot report input sizes,
  // where most are sized from the sample count (at least 16 GiB) and it sets a floor.
  aggregationMemGB?: number;
  perProcessCPUs?: number;
  /** Test-only: forces the bucket count of the variant aggregate, the known-set aggregate and the
   * state-matrix dedup (power of two, 1 to 256). No UI. */
  aggBuckets?: number;
  /** Test-only: forces the number of chunk jobs of the composition heat maps (integer, 1 to the
   * sample count; the workflow checks the upper bound). No UI. */
  heatmapChunks?: number;

  // Preview run. `full` suppresses limitInput in args, so leaving preview
  // reproduces the unlimited recipe exactly.
  runMode: RunMode;
  limitInput?: number; // reads (pairs, when paired-end) per sample; required in preview

  // Per-page table grid state (sort, column visibility, etc.).
  qcTableState: PlDataTableStateV2;
  knownVariantsNtTableState: PlDataTableStateV2;
  knownVariantsAaTableState: PlDataTableStateV2;
  graphStateMutationHistogram: GraphMakerState;
  graphStateStateHeatmap: GraphMakerState;
  graphStateStateHeatmapPerSample: GraphMakerState;
  // The nucleotide counterparts of the two graph states above. The page keeps one
  // saved state per level because a heat map's x and y axes are read-only and
  // alphabet-specific, so a single shared state could not hold both maps' axes.
  graphStateStateHeatmapNt: GraphMakerState;
  graphStateStateHeatmapPerSampleNt: GraphMakerState;
  // Which tab (pooled / per-sample) the Residue Composition page shows.
  stateHeatmapTab: StateHeatmapTab;
  // Which alphabet the page shows. Honoured only when that level's matrix is
  // exported; the page falls back to the one available level otherwise.
  stateHeatmapLevel: StateHeatmapLevel;
};

export type StateHeatmapTab = "pooled" | "perSample";
export type StateHeatmapLevel = "aminoacid" | "nucleotide";

/** Workflow-facing args projected from `BlockData` by `.args(...)`. */
export type BlockArgs = {
  input: PlRef;
  tagPattern: string;
  // `true` or absent, never `false`: a `false` would change args and mark finished runs stale.
  unstranded?: true;
  patternParts: PatternParts;
  // Absent when the pattern has no UMI; its presence switches the UMI chain on.
  umi?: UmiSpec;
  minReadsPerConsensus?: number;
  minUmiQuality?: number;
  parentInputMode: ParentInputMode;
  parentSequence?: string;
  parentFileHandle?: ImportFileHandle;
  // `--parent-regions` overlay JSON (built from parentRegions); absent = none.
  // Suppressed (undefined) when vdjAutoDetect is on — the workflow builds the
  // overlay from germline inference instead.
  parentRegionsJson?: string;
  // Whole-dataset germline auto-annotation. When true, the workflow infers every
  // parent's FR1–FR4 from germline (repseqio) and builds the `--parent-regions`
  // overlay itself. Absent/false = use the manual `parentRegionsJson`.
  vdjAutoDetect?: boolean;
  // Per-domain germline auto-detect (an scFv run): the overlay JSON built from
  // parentRegions, carrying each region's `autoDetect` flag. The workflow's split/assemble
  // subdivide the flagged V-domains by germline and write the real mitool overlay. Absent
  // unless a region asks for auto-detect. Mutually exclusive with vdjAutoDetect.
  autoRegionScheme?: string;
  // The run's chain under the vdj scheme; undefined = unresolved. The workflow
  // turns it into the vdj axis tree (variantScopeDomain). Ignored under amplicon.
  // Superseded by regionChains when any region carries a chain (an scFv run).
  chain?: ChainId;
  // Per-region chain ids for an scFv construct: region name -> chain id. The
  // workflow reads it to build the receptor axis and to tag each region column with
  // its vdj/chain. Absent when no region is chain-tagged. Not in the mitool overlay
  // (mitool would reject an unknown field) — a separate channel.
  regionChains?: Record<string, ChainId>;
  // The feature the variants are assembled from: a FIRST:LAST preset, or MiXCR-syntax pieces for a
  // custom one; absent = the whole parent. With
  // vdjAutoDetect the workflow passes it to germline inference. With manual schemes
  // parentRegionsJson holds the imputed flags and windows within the drawn regions, and the
  // workflow resolves the part of each parent past the last region.
  assemblingFeature?: string;
  // `true` or absent: write the imputed columns. Only with assemblingFeature.
  imputeGermline?: true;
  knownNtFileHandle?: ImportFileHandle;
  knownAaFileHandle?: ImportFileHandle;
  // User-mapped known-set columns. ID/Sequence names go to mitool's
  // --[aa-]sequence-column/--[aa-]id-column; metadata descriptors drive the
  // dynamic knownVariantMetadata/* import. Present only when the level's file is.
  knownNtIdColumn?: string;
  knownNtSequenceColumn?: string;
  knownNtMetadata?: KnownColumnInfo[];
  knownAaIdColumn?: string;
  knownAaSequenceColumn?: string;
  knownAaMetadata?: KnownColumnInfo[];
  // When true, the workflow restricts the exported `variants` frame to variants
  // that matched a known entry (nt: assignStatus == ASSIGNED; aa: has knownAaKey).
  // False when no known set is supplied (nothing to match against).
  exportOnlyKnown: boolean;
  exportNt: boolean;
  exportNtStateMatrix: boolean;
  // Mutation-load filter → mitool -Malign.filter.maxMutations / maxMutationFraction.
  maxMutations?: number;
  maxMutationFraction?: number;
  // Indel gate → mitool -Malign.filter.maxIndels. 0 = substitutions only; absent = off.
  maxIndels?: number;
  // AA mutation-load filter → mitool -Mcall-mutations.maxAaMutations / maxAaMutationFraction.
  maxAaMutations?: number;
  maxAaMutationFraction?: number;
  // Frame-shift guard → mitool -Mcall-mutations.frameShiftMode / frameShiftAaThreshold.
  // Absent = mitool defaults (AA_MISMATCH / 10).
  frameShiftMode?: FrameShiftMode;
  frameShiftAaThreshold?: number;
  // Block-side productive filter, applied to the mitool output in the workflow.
  filterNonProductive: boolean;
  // Quality gates → mitool -Malign.filter.minBaseQuality / -Massemble.minVariantQuality.
  // Absent = mitool defaults (5 / 20), which are ON — not off.
  minBaseQuality?: number;
  minVariantQuality?: number;
  // Read-coverage gate → mitool -Massemble.minVariantReads. Absent = off.
  minVariantReads?: number;
  perProcessMemGB?: number;
  aggregationMemGB?: number;
  perProcessCPUs?: number;
  // Test-only bucket count for the variant aggregate, the known-set aggregate and the
  // state-matrix dedup. Absent = sized from the input.
  aggBuckets?: number;
  // Test-only chunk count of the composition heat maps. Absent = split by input size.
  heatmapChunks?: number;
  limitInput?: number; // → mitool parse -n. Absent = full run.
  traceLabel: string;
};

/** v1 data shape: the toggle was `ntStateMatrix` (nt state matrix only). v2
 *  renames it to `exportNt` (governs all nt export). */
type BlockDataV1 = Omit<BlockDataV2, "exportNt"> & { ntStateMatrix: boolean };

type BlockDataV2 = Omit<BlockDataV3, "graphStateMutationHistogram">;

type BlockDataV3 = Omit<BlockDataV4, "graphStateStateHeatmap">;
type BlockDataV4 = Omit<BlockDataV5, "minReadsPerConsensus" | "minUmiQuality">;
type BlockDataV5 = Omit<BlockDataV6, "runMode" | "limitInput">;
type BlockDataV6 = Omit<BlockDataV7, "exportStateMatrix">;
type BlockDataV7 = Omit<BlockDataV8, "exportNtStateMatrix">;
/** v9 changes no field, only resets `graphStateStateHeatmap`. */
type BlockDataV8 = BlockDataV10;
/** v10 changes no field, only tilts the mutation histogram's x labels. */
type BlockDataV9 = BlockDataV10;
type BlockDataV10 = Omit<BlockDataV12, "filterNonProductive">;
/** v12 changes no field, only tilts the mutation histogram's x labels by the key the
 *  discrete chart reads. */
type BlockDataV11 = BlockDataV12;
type BlockDataV12 = Omit<BlockData, "subtitleLabel"> & { defaultBlockLabel?: string };
// The shape v14 reads. These three fields reached `.init()` after some projects were created, so a
// project carried up to v13 can still lack them; mark them optional here so the v14 migration can
// backfill them.
type LateInitFields =
  | "graphStateMutationHistogram"
  | "graphStateStateHeatmap"
  | "knownVariantsNtTableState";
type BlockDataV13 = Omit<BlockDataV14, LateInitFields> &
  Partial<Pick<BlockDataV14, LateInitFields>>;
type BlockDataV14 = Omit<BlockDataV17, "graphStateStateHeatmapPerSample" | "stateHeatmapTab">;
type BlockDataV17 = Omit<BlockDataV18, "assemblingFeature" | "imputeGermline">;
type BlockDataV18 = Omit<
  BlockData,
  "graphStateStateHeatmapNt" | "graphStateStateHeatmapPerSampleNt" | "stateHeatmapLevel"
>;

export const DEFAULT_MUTATION_HISTOGRAM_GRAPH_STATE: GraphMakerState = {
  title: "Mutation Distribution",
  template: "bar",
  currentTab: null,
  layersSettings: {
    // A fixed fill is what disables the colouring: left unset, graph-maker maps
    // fill to the primary grouping (here the mutation count) and colours every bar.
    bar: { fillColor: "#99e099" },
  },
  // A discrete chart reads `labelsRotation`; `axisLabelsAngle` is heatmap/bubble only.
  axesSettings: {
    axisX: {
      labelsRotation: "45deg",
    },
  },
};

export const DEFAULT_STATE_HEATMAP_GRAPH_STATE: GraphMakerState = {
  // Fuller than the sidebar label ("Residue Composition"): this one shows on the
  // chart itself and in exports, where "per-position" is what stops a pooled
  // marginal being read as a per-mutation effect map.
  title: "Per-position residue composition",
  template: "heatmap",
  currentTab: null,
  // GraphMaker defaults heatmaps to row z-score (standardScaling), turning cells
  // below their row mean negative. The default view is the per-position residue
  // frequency computed in the workflow, on a linear 0–1 scale, so disable
  // GraphMaker's own normalization and transform.
  layersSettings: {
    heatmap: {
      normalizationDirection: null,
      transform: null,
    },
  },
  // Show the Y (residue) axis labels, and pin both cell dimensions so cells stay
  // square and labelled: the residue alphabet is large (single residues plus
  // multi-residue insertions and the gap), and a long parent compresses the
  // position axis to slivers. The chart grows and scrolls instead. Users can
  // override live via the chart's Axes settings.
  // The chart scrolls, so pin its axes, annotations and legend to keep them in view.
  axesSettings: {
    axisX: {
      cellSize: 20,
    },
    axisY: {
      hideAxisLabels: false,
      cellSize: 20,
    },
    // The All Samples map is one short band (four nt rows, ~twenty aa). A legend
    // beside it is taller than the map, so it wraps into columns and spreads wide.
    // Put it under the map instead. The per-sample maps stack taller and keep it
    // beside (legendPosition "right" below).
    other: { stickyAxes: true, stickyLegend: true, legendPosition: "bottom" },
  },
};

export const DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE: GraphMakerState = {
  ...DEFAULT_STATE_HEATMAP_GRAPH_STATE,
  title: "Per-position residue composition per sample",
  // One sample per row: each map is as wide as a long parent's position axis. Stacked
  // samples give the chart height, so the legend stays beside it, overriding the
  // pooled default of "bottom".
  axesSettings: {
    ...DEFAULT_STATE_HEATMAP_GRAPH_STATE.axesSettings,
    other: {
      ...DEFAULT_STATE_HEATMAP_GRAPH_STATE.axesSettings?.other,
      facetColumns: 1,
      legendPosition: "right",
    },
  },
};

// Same settings as the aa defaults; only the title changes, so a nt map is not
// titled "residue composition".
export const DEFAULT_STATE_HEATMAP_GRAPH_STATE_NT: GraphMakerState = {
  ...DEFAULT_STATE_HEATMAP_GRAPH_STATE,
  title: "Per-position nucleotide composition",
};

export const DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE_NT: GraphMakerState = {
  ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE,
  title: "Per-position nucleotide composition per sample",
};

function withSticky(
  state: GraphMakerState,
  sticky: { stickyAxes?: boolean; stickyLegend?: boolean },
): GraphMakerState {
  return {
    ...state,
    axesSettings: {
      ...state.axesSettings,
      other: { ...state.axesSettings?.other, ...sticky },
    },
  };
}

function withLegendPosition(
  state: GraphMakerState,
  legendPosition: "right" | "bottom",
): GraphMakerState {
  return {
    ...state,
    axesSettings: {
      ...state.axesSettings,
      other: { ...state.axesSettings?.other, legendPosition },
    },
  };
}

export const dataModel = new DataModelBuilder({ kind })
  .from<BlockDataV1>("v1")
  .migrate<BlockDataV2>("v2", ({ ntStateMatrix, ...rest }) => ({
    ...rest,
    exportNt: ntStateMatrix ?? false,
  }))
  // New fields must come as a NEW step: editing a deployed migration body has no
  // effect on projects already tagged with that version.
  .migrate<BlockDataV3>("v3", (v2) => ({
    ...v2,
    graphStateMutationHistogram: { ...DEFAULT_MUTATION_HISTOGRAM_GRAPH_STATE },
  }))
  .migrate<BlockDataV4>("v4", (v3) => ({
    ...v3,
    graphStateStateHeatmap: { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE },
  }))
  .migrate<BlockDataV5>("v5", (v4) => ({
    ...v4,
    ...UMI_DEFAULTS,
  }))
  // Pre-preview projects ran unlimited, so only `full` keeps their args unchanged.
  .migrate<BlockDataV6>("v6", (v5) => ({
    ...v5,
    runMode: "full" as const,
  }))
  // Existing projects built the matrix, so they keep it.
  .migrate<BlockDataV7>("v7", (v6) => ({
    ...v6,
    exportStateMatrix: true,
  }))
  // The nt matrix used to ride on both older flags together, so reproduce that
  // exact condition rather than the new default. A project that was emitting it
  // keeps emitting it; one that was not stays unchanged.
  .migrate<BlockDataV8>("v8", (v7) => ({
    ...v7,
    exportNtStateMatrix: v7.exportStateMatrix && v7.exportNt,
  }))
  // The Residue Composition page moved the parent picker from graph-maker's
  // "Filter" basket to "Tab by". A saved graph state keeps whatever sits in a
  // basket the new defaults no longer name, so an old project would carry a
  // parent filter that fights the new tab — pick another parent in the tab bar
  // and the filter empties the plot. Reset the whole graph state rather than
  // patch one basket; the page's own defaults rebuild it on the next render.
  .migrate<BlockDataV9>("v9", (v8) => ({
    ...v8,
    graphStateStateHeatmap: { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE },
  }))
  // Keeps the rest of a saved histogram state; only the x label angle changes.
  .migrate<BlockDataV10>("v10", (v9) => {
    const state = v9.graphStateMutationHistogram;
    return {
      ...v9,
      graphStateMutationHistogram: {
        ...state,
        axesSettings: {
          ...state.axesSettings,
          axisX: { ...state.axesSettings?.axisX, axisLabelsAngle: 45 },
        },
      },
    };
  })
  // Existing projects kept every variant, so they keep doing so.
  .migrate<BlockDataV11>("v11", (v10) => ({
    ...v10,
    filterNonProductive: false,
  }))
  // v10 set `axisLabelsAngle`, which the discrete chart ignores. Keeps the rest of a
  // saved histogram state.
  .migrate<BlockDataV12>("v12", (v11) => {
    const state = v11.graphStateMutationHistogram;
    return {
      ...v11,
      graphStateMutationHistogram: {
        ...state,
        axesSettings: {
          ...state.axesSettings,
          axisX: { ...state.axesSettings?.axisX, labelsRotation: "45deg" },
        },
      },
    };
  })
  // `defaultBlockLabel` held only the selected dataset's name, so it carries over
  // to the subtitle unchanged.
  .migrate<BlockDataV13>("v13", ({ defaultBlockLabel, ...rest }) => ({
    ...rest,
    subtitleLabel: defaultBlockLabel,
  }))
  // The graph/table fields were added to `.init()` after some projects were created. Such a
  // project is stamped at an earlier version with them absent, and a project already at the
  // latest version runs no migration until a newer one exists — so GraphMaker was handed an
  // undefined state and threw. Backfill here; a project that already has them keeps its values.
  .migrate<BlockDataV14>("v14", (v13) => ({
    ...v13,
    graphStateMutationHistogram: v13.graphStateMutationHistogram ?? {
      ...DEFAULT_MUTATION_HISTOGRAM_GRAPH_STATE,
    },
    graphStateStateHeatmap: v13.graphStateStateHeatmap ?? { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE },
    knownVariantsNtTableState: v13.knownVariantsNtTableState ?? createPlDataTableStateV2(),
  }))
  .migrate<BlockDataV17>("v15", (v14) => ({
    ...v14,
    graphStateStateHeatmapPerSample: { ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE },
    stateHeatmapTab: "pooled",
  }))
  .migrate<BlockDataV17>("v16", (v15) => ({
    ...v15,
    graphStateStateHeatmap: withSticky(v15.graphStateStateHeatmap, { stickyAxes: true }),
    graphStateStateHeatmapPerSample: withSticky(v15.graphStateStateHeatmapPerSample, {
      stickyAxes: true,
    }),
  }))
  .migrate<BlockDataV17>("v17", (v16) => ({
    ...v16,
    graphStateStateHeatmap: withSticky(v16.graphStateStateHeatmap, { stickyLegend: true }),
    graphStateStateHeatmapPerSample: withSticky(v16.graphStateStateHeatmapPerSample, {
      stickyLegend: true,
    }),
  }))
  // Existing projects assembled the whole parent, so they keep doing so.
  .migrate<BlockDataV18>("v18", (v17) => ({
    ...v17,
    assemblingFeature: "Full" as const,
    imputeGermline: false,
  }))
  // The Residue Composition page gained an AA/NT switch, so each level now keeps its
  // own saved graph state. The nt states start from the defaults; the existing aa
  // states carry over. The All Samples maps put their legend under the map — a short
  // band wraps a legend placed beside it — while per-sample keeps it beside; the nt
  // defaults already carry these positions, so only the carried-over aa states are
  // patched here. Default the shown level to aa, as before.
  .migrate<BlockData>("v19", (v18) => ({
    ...v18,
    graphStateStateHeatmap: withLegendPosition(v18.graphStateStateHeatmap, "bottom"),
    graphStateStateHeatmapPerSample: withLegendPosition(
      v18.graphStateStateHeatmapPerSample,
      "right",
    ),
    graphStateStateHeatmapNt: { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE_NT },
    graphStateStateHeatmapPerSampleNt: { ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE_NT },
    stateHeatmapLevel: "aminoacid" as const,
  }))
  // The block's defaults. Data from params is `applyParams(defaults, params)`, so the
  // fields the kind's params describe take their defaults from the same function.
  .init(() => ({
    ...dataFromParams({}),

    // Not params: uploaded files, what the UI discovers by reading them, and
    // view state. See the kind for why each group stays out of the contract.
    subtitleLabel: "",
    knownNtMetadataColumns: [],
    knownAaMetadataColumns: [],
    qcTableState: createPlDataTableStateV2(),
    knownVariantsNtTableState: createPlDataTableStateV2(),
    knownVariantsAaTableState: createPlDataTableStateV2(),
    graphStateMutationHistogram: { ...DEFAULT_MUTATION_HISTOGRAM_GRAPH_STATE },
    graphStateStateHeatmap: { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE },
    graphStateStateHeatmapPerSample: { ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE },
    graphStateStateHeatmapNt: { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE_NT },
    graphStateStateHeatmapPerSampleNt: { ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE_NT },
    stateHeatmapTab: "pooled" as const,
    stateHeatmapLevel: "aminoacid" as const,
  }));

const DNA_IUPAC_RE = /^[ACGTacgtMKRYWSBDHVNmkrywsbdhvn]*$/;

/** Trace label when no custom label is set. */
const DEFAULT_BLOCK_LABEL = "Amplicon Profiling";

/** milib's `SequenceQuality.MAX_QUALITY_VALUE` — the ceiling for both quality
 *  gates. A threshold above it can never be met, so nothing would pass. */
export const MAX_PHRED_QUALITY = 58;

/** Below this a barcode cannot be told apart from a 1-error neighbour of another. */
const MIN_UMI_LENGTH = 8;

/** The `BlockData` fields [validateUmiSettings] reads. */
export type UmiSettings = Pick<BlockData, "minReadsPerConsensus" | "minUmiQuality">;

/** The `BlockData` fields [assemblingFeatureIssue] reads. */
export type AssemblingFeatureSettings = Pick<
  BlockData,
  | "assemblingFeature"
  | "customAssemblingFeature"
  | "vdjAutoDetect"
  | "parentRegions"
  | "parentInputMode"
  | "parentSequence"
>;

/**
 * What is wrong with the assembling feature, or undefined. Checks the custom text, and for manual
 * schemes resolves the feature against the drawn regions. Shown on the setting, and re-checked by
 * `.args(...)` so the two cannot disagree.
 */
export function assemblingFeatureIssue(data: AssemblingFeatureSettings): string | undefined {
  if (
    data.assemblingFeature === "Full" ||
    !assemblingFeatureApplies(data.vdjAutoDetect, data.parentRegions)
  )
    return undefined;
  const isCustom = data.assemblingFeature === "Custom";
  if (isCustom) {
    const error = customAssemblingFeatureError(data.customAssemblingFeature, data.vdjAutoDetect);
    if (error) return error;
  }
  // Germline auto-detect resolves the feature at run time, against regions not known here.
  if (data.vdjAutoDetect) return undefined;
  const feature = isCustom
    ? data.customAssemblingFeature!.replace(/\s+/g, "")
    : data.assemblingFeature;
  try {
    coverageByParent(data.parentRegions, feature, pastedParentLengths(data));
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

/** The pasted FASTA as every step reads it. mitool fails on a blank first line. */
function pastedParents(data: Pick<BlockData, "parentSequence">): string {
  return (data.parentSequence ?? "").trimStart();
}

/** Parent sequences by id from a pasted FASTA; empty for an uploaded file. */
function pastedParentSequences(
  data: Pick<BlockData, "parentInputMode" | "parentSequence">,
): Map<string, string> {
  if (data.parentInputMode !== "fastaSequence") return new Map();
  return new Map(parseParentFasta(data.parentSequence).map((p) => [p.id, p.sequence]));
}

/** Parent lengths from a pasted FASTA; undefined for an uploaded file, which is read at run time. */
function pastedParentLengths(
  data: Pick<BlockData, "parentInputMode" | "parentSequence">,
): Map<string, number> | undefined {
  if (data.parentInputMode !== "fastaSequence") return undefined;
  const parsed = parseParentFasta(data.parentSequence);
  return parsed.length > 0 ? new Map(parsed.map((p) => [p.id, p.sequence.length])) : undefined;
}

/**
 * What is wrong with a tag pattern, or undefined. Shown on the tag-pattern field, and
 * re-checked by `.args(...)` so the field and the run gate cannot disagree.
 */
export function tagPatternError(tagPattern: string | undefined): string | undefined {
  const canonical = (tagPattern ?? "").replace(/\s+/g, "");
  if (canonical === "") return "Tag pattern is required.";

  const parts = parsePattern(canonical);
  if (!parts)
    return (
      "Tag pattern is invalid. Each read must have the shape " +
      "^[*][(UMI:N{min[:max]})][leftAnchor](R1:[prefix]*|N{n}|N{min:max}[suffix])[rightAnchor][>{trim}]*. " +
      "UMI captures are optional; the insert (R) capture marks the region aligned to the " +
      "parent. An anchor inside the capture (for example a primer) stays in the insert. UMI tags are named UMI, UMI1, …; insert tags R1, R2, …. All defined tag " +
      "names must be unique."
    );

  // At least one half must capture an insert — the region aligned to the parent. The
  // insert may be variable-length (`*`); the alignment bounds it, not a fixed length.
  if (parts.r1.insertName === undefined && parts.r2?.insertName === undefined)
    return "Pattern must capture an insert (R1 or R2) to align against the parent.";

  const halves = parts.r2 ? [parts.r1, parts.r2] : [parts.r1];
  for (const half of halves)
    for (const anchor of [half.leftAnchor, half.rightAnchor, half.insertPrefix, half.insertSuffix])
      if (anchor && !DNA_IUPAC_RE.test(anchor))
        return (
          "Anchor sequences must use DNA letters or IUPAC codes only " +
          "(A, C, G, T, M, K, R, Y, W, S, B, D, H, V, N — upper or lower case)."
        );

  const umi = patternUmiSpec(parts);
  if (umi?.ranged)
    return (
      "UMI captures must have a fixed length (N{n}), not a range (N{min:max}) — " +
      "a variable-length barcode cannot identify a molecule."
    );
  if (umi && umi.totalLength < MIN_UMI_LENGTH)
    return (
      `A UMI of ${umi.totalLength} nt is too short to identify molecules; ` +
      `use at least ${MIN_UMI_LENGTH} nt in total across both reads.`
    );

  return undefined;
}

/** Throws when a UMI declaration or its consensus settings cannot produce a molecule count. */
export function validateUmiSettings(s: UmiSettings): void {
  const missing: string[] = [];
  if (s.minReadsPerConsensus === undefined) missing.push("Min reads per UMI");
  if (s.minUmiQuality === undefined) missing.push("Min UMI quality");
  if (missing.length > 0)
    throw new Error(`Set the molecule consensus settings under Barcodes: ${missing.join(", ")}.`);

  if (!Number.isInteger(s.minReadsPerConsensus) || s.minReadsPerConsensus! < 1)
    throw new Error("Min reads per UMI must be a positive integer.");
  if (
    !Number.isInteger(s.minUmiQuality) ||
    s.minUmiQuality! < 0 ||
    s.minUmiQuality! > MAX_PHRED_QUALITY
  )
    throw new Error(`Min UMI quality must be an integer between 0 and ${MAX_PHRED_QUALITY}.`);
}

/** Shown as the block subtitle before a dataset is picked. */
const NO_DATASET_LABEL = "Select dataset";

/** True while the pattern is untouched (empty or one of the defaults) — the guard
 *  that keeps the auto-fit from overwriting a pattern the user edited. */
export function isDefaultTagPattern(pattern: string | undefined): boolean {
  const p = (pattern ?? "").replace(/\s+/g, "");
  return p === "" || p === DEFAULT_TAG_PATTERN_PAIRED || p === DEFAULT_TAG_PATTERN_SINGLE;
}

export function plRefKey(ref: PlRef): string {
  return `${ref.blockId}/${ref.name}`;
}

/** Paired-end? true = the readIndex axis lists R2; false = no readIndex axis at
 *  all, i.e. one file per sample; undefined = axis present but readIndices
 *  unreadable, so the structure is unknown and callers must not guess. */
function specIsPairedEnd(spec: PObjectSpec): boolean | undefined {
  if (!isPColumnSpec(spec)) return undefined;
  const axis = spec.axesSpec.find((a) => a.name === "pl7.app/sequencing/readIndex");
  if (axis === undefined) return false;
  const raw = axis.domain?.["pl7.app/readIndices"];
  if (typeof raw !== "string") return undefined;
  try {
    const indices = JSON.parse(raw);
    return Array.isArray(indices) && indices.includes("R2");
  } catch {
    return undefined;
  }
}

/** Selects the FASTQ datasets (keyed by sampleId) offered in the dataset
 *  picker. The UI reuses this to resolve the selected dataset's label. */
function isFastqInput(v: PObjectSpec): boolean {
  if (!isPColumnSpec(v)) return false;
  const domain = v.domain;
  return (
    v.name === "pl7.app/sequencing/data" &&
    (v.valueType as string) === "File" &&
    domain !== undefined &&
    (domain["pl7.app/fileExtension"] === "fastq" ||
      domain["pl7.app/fileExtension"] === "fastq.gz") &&
    v.axesSpec.some((a) => a.name === "pl7.app/sampleId")
  );
}

/** Splits one of the block's own table outputs into its primary column and the
 *  rest. The table has a row for each value of the primary, so it must be the
 *  column present on every row. Exactly one primary: the label columns (e.g.
 *  sample names) are looked up once per primary, so several would repeat them. */
function splitOwnTableColumns(accessor: TreeNodeAccessor, primaryName: string) {
  const columns = ColumnsCollection([accessor]);
  const primary = { name: [{ type: "exact" as const, value: primaryName }] };
  return {
    primaryColumns: columns.filter({ include: primary }).getColumns(),
    columns: columns.filter({ exclude: primary }).getColumns(),
  };
}

export const platforma = BlockModelV3.create({ dataModel, kind })

  // FASTQ datasets keyed by sampleId — the dataset picker.
  .retentiveOutput("inputOptions", (ctx) => {
    return ctx.resultPool.getOptions(isFastqInput);
  })

  // Per-sample labels for the selected input (for table/QC display).
  .output("sampleLabels", (ctx): Record<string, string> | undefined => {
    const inputRef = ctx.data.input;
    if (inputRef === undefined) return undefined;
    const spec = ctx.resultPool.getPColumnSpecByRef(inputRef);
    if (spec === undefined) return undefined;
    return ctx.resultPool.findLabelsForColumnAxis(spec, 0);
  })

  // Must not be written back into data — that loop would be a hairpin.
  .output("inputIsPairedEnd", (ctx): boolean | undefined => {
    const inputRef = ctx.data.input;
    if (inputRef === undefined) return undefined;
    const inputSpec = ctx.resultPool.getPColumnSpecByRef(inputRef);
    if (inputSpec === undefined) return undefined;
    return specIsPairedEnd(inputSpec);
  })

  // Keyed by ref because `inputIsPairedEnd` derives from `data.input`, and so still
  // describes the previous dataset while a selection handler runs.
  .output("inputPairedEndByRef", (ctx): Record<string, boolean> | undefined => {
    const options = ctx.resultPool.getOptions(isFastqInput);
    if (options === undefined) return undefined;
    const byRef: Record<string, boolean> = {};
    for (const o of options) {
      const spec = ctx.resultPool.getPColumnSpecByRef(o.ref);
      const paired = spec === undefined ? undefined : specIsPairedEnd(spec);
      if (paired !== undefined) byRef[plRefKey(o.ref)] = paired;
    }
    return byRef;
  })

  // Run status — true once the main workflow has produced outputs.
  .output("started", (ctx) => ctx.outputs !== undefined)

  .output("isRunning", (ctx) => ctx.outputs?.getIsReadyOrError() === false)

  // Drives the upload of "My Computer" files (parent FASTA / known-set TSVs) from
  // PRERUN: getImportProgress() is the side effect that starts the transfer, and
  // `isActive` forces the lambda to run even when nothing subscribes. Driving it
  // in prerun (not the main run) means the handle finalizes during staging, so a
  // run that uploaded a file does NOT flip the block to "modified" afterwards.
  .output(
    "prerunFileImports",
    (ctx) =>
      Object.fromEntries(
        ctx.prerun
          ?.resolve({ field: "fileImports", assertFieldType: "Input" })
          ?.mapFields((handle, acc) => [handle as ImportFileHandle, acc.getImportProgress()], {
            skipUnresolved: true,
          }) ?? [],
      ),
    { isActive: true },
  )

  // Uploaded parent FASTA bytes for the region editor (parent-id discovery +
  // length preview). Same prerun-export + ReactiveFileContent path as the known
  // sets; the pasted-FASTA mode reads `data.parentSequence` directly instead.
  .output("parentFileContent", (ctx) =>
    ctx.prerun
      ?.resolve({ field: "parentFile", assertFieldType: "Input", allowPermanentAbsence: true })
      ?.getFileHandle(),
  )

  // The prerun's parent check. Its key says which settings it is about: right after a change this
  // is still the answer for the previous ones.
  .output("parentCheck", (ctx): ParentCheck | undefined => {
    const read = <T>(field: string) =>
      ctx.prerun
        ?.resolve({ field, assertFieldType: "Input", allowPermanentAbsence: true })
        ?.getDataAsJsonOrUndefined<T>();
    const key = read<string>("parentCheckKey");
    const report = read<{ failures: ParentFailure[] }>("parentCheck");
    return key === undefined || report === undefined ? undefined : { key, ...report };
  })

  // Known-set file handles (content-readable) for the UI's column-mapping
  // discovery. The prerun exports the imported file; the UI reads its bytes via
  // ReactiveFileContent (remote files) — local files are read straight off disk.
  .output("knownNtFileContent", (ctx) =>
    ctx.prerun
      ?.resolve({ field: "knownNtFile", assertFieldType: "Input", allowPermanentAbsence: true })
      ?.getFileHandle(),
  )

  .output("knownAaFileContent", (ctx) =>
    ctx.prerun
      ?.resolve({ field: "knownAaFile", assertFieldType: "Input", allowPermanentAbsence: true })
      ?.getFileHandle(),
  )

  // Per-step log handles, keyed [sampleId, step]. Absent in projects computed before
  // 1.2.9, where this output was named `logs`; allowPermanentAbsence is only honoured
  // alongside assertFieldType.
  .output("stepLogs", (ctx) => {
    const acc = ctx.outputs?.resolve({
      field: "stepLogs",
      assertFieldType: "Input",
      allowPermanentAbsence: true,
    });
    return acc !== undefined ? parseResourceMap(acc, (a) => a.getLogHandle(), false) : undefined;
  })

  // Per-step progress, keyed [sampleId, step]. `WithInfo` adds the `live` flag, which
  // separates a running step from one whose log froze at its last marker.
  // Same pre-1.2.9 absence as stepLogs.
  .output("stepProgress", (ctx) => {
    const acc = ctx.outputs?.resolve({
      field: "stepLogs",
      assertFieldType: "Input",
      allowPermanentAbsence: true,
    });
    return acc !== undefined
      ? parseResourceMap(
          acc,
          (a) => a.getProgressLogWithInfo(ProgressPrefix),
          // A step that has started but printed no marker yet must still appear.
          true,
        )
      : undefined;
  })

  // Per-sample step reports, keyed [sampleId, step, format] (step ∈ align /
  // assemble / call-mutations / assign; format ∈ json / txt). Feeds the sample
  // report panel and the Main-page Alignments cell. UI reads content via
  // ReactiveFileContent (getContentJson for charts, getContentString for txt).
  .output("reports", (ctx) =>
    ctx.outputs !== undefined
      ? parseResourceMap(ctx.outputs.resolve("reports"), (acc) => acc.getFileHandle(), false)
      : undefined,
  )

  // SampleIds whose per-sample pipeline has finished (qc.json materialized).
  // Drives the "Done" state — the progress log otherwise sticks at its last
  // marker (e.g. "Calling Mutations") when the exec completes.
  .output("done", (ctx): string[] | undefined =>
    ctx.outputs !== undefined
      ? parseResourceMap(ctx.outputs.resolve("qcJson"), () => true, false).data.map(
          (e) => e.key[0] as string,
        )
      : undefined,
  )

  // The variant repertoire (sequence, label, abundances, state matrix, linkers)
  // is exported to the result pool for downstream blocks, not shown in this
  // block's UI.

  // QC report table (per-sample metrics + assignment buckets), keyed by sampleId.
  // Every sample has an nt variant count, so that column carries the rows.
  .outputWithStatus("qcTable", (ctx) => {
    const qc = ctx.outputs?.resolve({
      field: "qc",
      assertFieldType: "Input",
      allowPermanentAbsence: true,
    });
    if (qc === undefined) return undefined;
    return createPlDataTableV3(ctx, {
      ...splitOwnTableColumns(qc, "pl7.app/repertoire/qc/ntVariants"),
      tableState: ctx.data.qcTableState,
    });
  })

  // Known-variant tables (only when the matching known set ran), keyed
  // [knownVariantKey]. The key is a hash of the known sequence, so the sequence
  // column carries the rows. The NT table lists EVERY designed nt entry (id +
  // sequence + metadata), with matched abundance where detected and blank
  // abundance for undetected designed entries — matched and unmatched in one view.
  .outputWithStatus("knownVariantsNtTable", (ctx) => {
    const knownNt = ctx.outputs?.resolve({
      field: "knownVariantsNt",
      assertFieldType: "Input",
      allowPermanentAbsence: true,
    });
    if (knownNt === undefined) return undefined;
    return createPlDataTableV3(ctx, {
      ...splitOwnTableColumns(knownNt, "pl7.app/sequence"),
      tableState: ctx.data.knownVariantsNtTableState,
    });
  })

  // Upstream single-axis sample metadata is added so the plot can facet by sample
  // group, not just by sample.
  .outputWithStatus("mutationHistogramPf", (ctx): PFrameHandle | undefined => {
    const pCols = ctx.outputs
      ?.resolve({
        field: "mutationHistogram",
        assertFieldType: "Input",
        allowPermanentAbsence: true,
      })
      ?.getPColumns();
    if (pCols === undefined) return undefined;
    const inputRef = ctx.data.input;
    // `createPFrameForGraphs` would walk the result pool and pull in this block's
    // own `variants` export, state matrix included, filling the picker with junk.
    const sampleMeta =
      inputRef !== undefined
        ? (ctx.resultPool.getAnchoredPColumns({ main: inputRef }, [
            { axes: [{ anchor: "main", idx: 0 }] },
          ]) ?? [])
        : [];
    return ctx.createPFrame([...pCols, ...sampleMeta]);
  })

  // The page's default axis mapping picks from these — own columns only, no
  // upstream metadata.
  .output("mutationHistogramPCols", (ctx): PColumnIdAndSpec[] | undefined =>
    ctx.outputs
      ?.resolve({
        field: "mutationHistogram",
        assertFieldType: "Input",
        allowPermanentAbsence: true,
      })
      ?.getPColumns()
      ?.map((c) => ({ columnId: c.id, spec: c.spec }) satisfies PColumnIdAndSpec),
  )

  // Per-position residue composition heat map. Own columns (aggregate cells, the
  // per-sample cells, and the parent-residue and region tracks keyed on
  // [parentId, position]) plus upstream single-axis sample metadata, so the
  // per-sample cells can facet and filter by sample group. Anchored on the block
  // input like the mutation histogram; `createPFrameForGraphs` would walk the result
  // pool and pull this block's own `variants` export in, state matrix included.
  .outputWithStatus("stateHeatmapPf", (ctx): PFrameHandle | undefined => {
    const pCols = ctx.outputs
      ?.resolve({ field: "stateHeatmap", assertFieldType: "Input", allowPermanentAbsence: true })
      ?.getPColumns();
    if (pCols === undefined) return undefined;
    const inputRef = ctx.data.input;
    const sampleMeta =
      inputRef !== undefined
        ? (ctx.resultPool.getAnchoredPColumns({ main: inputRef }, [
            { axes: [{ anchor: "main", idx: 0 }] },
          ]) ?? [])
        : [];
    return ctx.createPFrame([...pCols, ...sampleMeta]);
  })

  // Drives the page's default axis mapping, and the parent enumeration that
  // decides whether parentId becomes a grouping or a set of tabs.
  .output("stateHeatmapPCols", (ctx): PColumnIdAndSpec[] | undefined =>
    ctx.outputs
      ?.resolve({ field: "stateHeatmap", assertFieldType: "Input", allowPermanentAbsence: true })
      ?.getPColumns()
      ?.map((c) => ({ columnId: c.id, spec: c.spec }) satisfies PColumnIdAndSpec),
  )

  .outputWithStatus("knownVariantsAaTable", (ctx) => {
    const knownAa = ctx.outputs?.resolve({
      field: "knownVariantsAa",
      assertFieldType: "Input",
      allowPermanentAbsence: true,
    });
    if (knownAa === undefined) return undefined;
    return createPlDataTableV3(ctx, {
      ...splitOwnTableColumns(knownAa, "pl7.app/sequence"),
      tableState: ctx.data.knownVariantsAaTableState,
    });
  })

  .args<BlockArgs>((data) => {
    if (!data.input) throw new Error("Input dataset (FASTQ) is required");

    const patternError = tagPatternError(data.tagPattern);
    if (patternError) throw new Error(patternError);
    const tagPattern = data.tagPattern!.replace(/\s+/g, ""); // canonicalize
    const patternParts = parsePattern(tagPattern)!;
    const umi = patternUmiSpec(patternParts);
    // Pattern-vs-input read-structure mismatch (paired pattern, single-end input)
    // is checked live in the UI (SettingsPanel, via the `inputIsPairedEnd` output)
    // and asserted in the workflow as defence-in-depth. It is NOT gated here: args
    // is a pure function of `data`, and the paired-end fact is derived from the
    // result pool — pulling it into `data` to read here required a UI write-back
    // (a hairpin), which is the pattern we removed.

    // At least one parent must be supplied, per the active input mode.
    if (data.parentInputMode === "fastaSequence") {
      if (!data.parentSequence || data.parentSequence.trim() === "")
        throw new Error("At least one parent sequence is required (paste FASTA).");
      const fastaIssue = parentFastaIssue(data.parentSequence);
      if (fastaIssue) throw new Error(fastaIssue);
    } else {
      if (!data.parentFileHandle) throw new Error("Upload a parent FASTA file.");
    }

    // When a known set is supplied its ID + Sequence columns must be mapped
    // (the format is not fixed) — the names are handed to mitool. Metadata
    // columns are optional.
    if (data.knownNtFileHandle) {
      if (!data.knownNtSequenceColumn)
        throw new Error("Select the Sequence column for the known nucleotide set.");
      if (!data.knownNtIdColumn)
        throw new Error("Select the ID column for the known nucleotide set.");
    }
    if (data.knownAaFileHandle) {
      if (!data.knownAaSequenceColumn)
        throw new Error("Select the Sequence column for the known amino-acid set.");
      if (!data.knownAaIdColumn)
        throw new Error("Select the ID column for the known amino-acid set.");
    }

    // A known set (nt and/or aa) is what "export only matched" filters against.
    const hasKnownSet = !!(data.knownNtFileHandle || data.knownAaFileHandle);

    // Mutation-load filter (Advanced): positive when set (empty = mitool default,
    // off). maxMutations counts alignment edit ops (positive integer);
    // maxMutationFraction is mutations / parentLength (0 < f ≤ 1). Both feed
    // mitool's align-step filter. Normalize null → undefined first: a cleared
    // PlNumberField can rehydrate as null, which must read as "not set" — both for
    // validation and so a cleared field projects identically to a never-set one
    // (else the staleness gate fires on an edit that changes nothing).
    const maxMutations = data.maxMutations ?? undefined;
    const maxMutationFraction = data.maxMutationFraction ?? undefined;
    if (maxMutations !== undefined && (!Number.isInteger(maxMutations) || maxMutations < 1))
      throw new Error("Max mutations must be a positive integer.");
    if (maxMutationFraction !== undefined && (maxMutationFraction <= 0 || maxMutationFraction > 1))
      throw new Error("Max mutation fraction must be between 0 and 1.");

    // undefined, not -1, so an off block emits no mixin and mitool keeps its default.
    const maxIndels = data.substitutionsOnly === true ? 0 : undefined;

    // AA mutation-load filter (Advanced): aa-level analog of the above, applied
    // by mitool's call-mutations step. Same null → undefined normalization and
    // positivity/range gates. maxAaMutations counts aa edit ops (positive
    // integer); maxAaMutationFraction is aaMutations / aaParentLength (0 < f ≤ 1).
    const maxAaMutations = data.maxAaMutations ?? undefined;
    const maxAaMutationFraction = data.maxAaMutationFraction ?? undefined;
    if (maxAaMutations !== undefined && (!Number.isInteger(maxAaMutations) || maxAaMutations < 1))
      throw new Error("Max amino-acid mutations must be a positive integer.");
    if (
      maxAaMutationFraction !== undefined &&
      (maxAaMutationFraction <= 0 || maxAaMutationFraction > 1)
    )
      throw new Error("Max amino-acid mutation fraction must be between 0 and 1.");

    // Frame-shift guard (Advanced). Same null → undefined normalization. The
    // threshold is a count of aa mismatches, so a non-negative integer; 0 is
    // meaningful (any aa divergence on a frame-disrupting variant is a frame
    // shift). There is no upper bound — a threshold above the parent's length
    // simply never fires.
    const frameShiftMode = data.frameShiftMode ?? undefined;
    const rawFrameShiftAaThreshold = data.frameShiftAaThreshold ?? undefined;
    if (
      rawFrameShiftAaThreshold !== undefined &&
      (!Number.isInteger(rawFrameShiftAaThreshold) || rawFrameShiftAaThreshold < 0)
    )
      throw new Error(
        "Max AA mismatches on a frame-shifted variant must be a non-negative integer.",
      );
    // Canonicalize: the threshold applies in AA_MISMATCH mode only, so drop it
    // under TRIPLET. Otherwise editing a field mitool would ignore would still
    // stale the block.
    const frameShiftAaThreshold =
      frameShiftMode === "TRIPLET" ? undefined : rawFrameShiftAaThreshold;

    // Quality gates (Advanced): same null → undefined normalization as above, but
    // note the different "empty" semantics — these are ON at mitool's defaults
    // (5 / 20) when absent, so empty is not "no filtering". 0 is the way to
    // disable (a 0 threshold accepts everything, Phred being non-negative), which
    // is why the floor here is 0 and not 1. The ceiling is milib's
    // MAX_QUALITY_VALUE (58): above it, nothing can ever pass.
    const minBaseQuality = data.minBaseQuality ?? undefined;
    const minVariantQuality = data.minVariantQuality ?? undefined;
    const checkQuality = (v: number | undefined, label: string) => {
      if (v === undefined) return;
      if (!Number.isInteger(v) || v < 0 || v > MAX_PHRED_QUALITY)
        throw new Error(`${label} must be an integer between 0 and ${MAX_PHRED_QUALITY}.`);
    };
    checkQuality(minBaseQuality, "Min base quality");
    checkQuality(minVariantQuality, "Min variant quality");

    // Read-coverage gate (Advanced). A count of reads, so a positive integer, and
    // unlike the two quality gates it is OFF when absent — there is no mitool
    // default to fall back on. 1 is a no-op rather than a disable.
    const minVariantReads = data.minVariantReads ?? undefined;
    if (
      minVariantReads !== undefined &&
      (!Number.isInteger(minVariantReads) || minVariantReads < 1)
    )
      throw new Error("Min variant reads must be a positive integer.");

    if (umi) validateUmiSettings(data);

    // Resource overrides: positive when set (empty = workflow defaults).
    if (data.perProcessMemGB !== undefined && data.perProcessMemGB < 1)
      throw new Error("Memory per process must be at least 1 GB.");
    if (data.aggregationMemGB !== undefined && data.aggregationMemGB < 1)
      throw new Error("Aggregation memory must be at least 1 GB.");
    if (data.perProcessCPUs !== undefined && data.perProcessCPUs < 1)
      throw new Error("CPUs per process must be at least 1.");
    // The workflow's bucket planner accepts only these values.
    if (
      data.aggBuckets !== undefined &&
      !(
        Number.isInteger(data.aggBuckets) &&
        data.aggBuckets >= 1 &&
        data.aggBuckets <= 256 &&
        (data.aggBuckets & (data.aggBuckets - 1)) === 0
      )
    )
      throw new Error("Aggregate bucket count must be a power of two from 1 to 256.");
    if (
      data.heatmapChunks !== undefined &&
      !(Number.isInteger(data.heatmapChunks) && data.heatmapChunks >= 1)
    )
      throw new Error("Heat map chunk count must be a positive integer.");

    // The cap is required: a preview with no number is a full run mislabelled,
    // and the more expensive of the two readings.
    const limitInput = data.runMode === "dry" ? (data.limitInput ?? undefined) : undefined;
    if (data.runMode === "dry") {
      if (limitInput === undefined) throw new Error("Read limit is required for Preview mode.");
      if (!Number.isInteger(limitInput) || limitInput < 1)
        throw new Error("Read limit must be a positive integer.");
    }

    // Resolve the selected metadata headers to {header, type} descriptors the
    // workflow uses to build the dynamic knownVariantMetadata/* import. An empty
    // selection imports ALL columns except the chosen ID/Sequence.
    const resolveMeta = (
      cols: KnownColumnInfo[] | undefined,
      selected: string[],
      idCol: string | undefined,
      seqCol: string | undefined,
    ): KnownColumnInfo[] => {
      const candidates = (cols ?? []).filter((c) => c.header !== idCol && c.header !== seqCol);
      return selected.length > 0
        ? candidates.filter((c) => selected.includes(c.header))
        : candidates;
    };

    // Parent sequences (pasted FASTA only; an uploaded file is read at run time). The scFv
    // scheme needs them to locate its linker, and they also give the parent lengths that
    // bound the region offsets.
    const parentSeqs = pastedParentSequences(data);
    const parentLengths = pastedParentLengths(data);
    // The scFv scheme is sugar: expand it into the equivalent auto-detect config (heavy +
    // ignored linker + light, each germline-detected) and run everything else unchanged.
    // Whole-dataset auto-detect ignores manual schemes, so skip expansion then — a saved scFv
    // config with a stale linker must not throw after the user hides the manual editor.
    const resolvedRegions = data.vdjAutoDetect
      ? undefined
      : expandScfvConfigs(data.parentRegions, parentSeqs);
    // Whole-dataset `vdjAutoDetect` suppresses the overlay entirely (the workflow infers
    // every parent). Otherwise the overlay is built from the resolved regions, and serves
    // either mitool directly (manual) or the Python split/assemble as the germline scheme.
    // Assembling feature: a stale value under a run it does not apply to (scFv, custom,
    // amplicon) is ignored, as the panel hides the control there. `Full` changes nothing.
    // "Custom" carries its own text in MiXCR syntax. It is resolved to coordinates here for manual
    // schemes, and by the assemble step for germline auto-detect.
    const applies =
      data.assemblingFeature !== "Full" &&
      assemblingFeatureApplies(data.vdjAutoDetect, data.parentRegions);
    const isCustom = applies && data.assemblingFeature === "Custom";
    const featureIssue = assemblingFeatureIssue(data);
    if (featureIssue) throw new Error(featureIssue);
    const requestedFeature = applies
      ? requestedAssemblingFeature(data.assemblingFeature, data.customAssemblingFeature)
      : undefined;
    // Even a feature that leaves no region to the parent (for example `FR1Begin:FR4End`) is sent:
    // the run leaves the parent past the last region to the parent, so reads need not cover it.
    const assemblingFeature = requestedFeature;
    const coverage =
      requestedFeature && !data.vdjAutoDetect
        ? coverageByParent(resolvedRegions, requestedFeature, parentLengths)
        : undefined;
    const parentRegionsOverlay = data.vdjAutoDetect
      ? undefined
      : buildParentRegionsJson(resolvedRegions, parentLengths, coverage);
    // Per-domain germline auto-detect (an scFv run), distinct from whole-dataset vdjAutoDetect.
    const autoDetectActive = !data.vdjAutoDetect && hasAutoDetectRegion(resolvedRegions);

    // scFv / chain tags. Region tags supersede the single run-level chain. Whole-dataset
    // germline auto-detect carries none; per-domain auto-detect expands each tagged domain
    // to its seven FR/CDR column names. Validate the chain set here so an invalid
    // combination disables Run with a message (the O2 gate).
    const regionChains = data.vdjAutoDetect ? {} : buildRegionChains(resolvedRegions);
    const hasRegionChains = Object.keys(regionChains).length > 0;
    // The run-level chain belongs to whole-dataset auto-detect only; its control is hidden
    // otherwise. A manual run sets the chain per parent (regionChains). Ignore a stale value so
    // a plain custom or amplicon run never picks up an immune chain from a hidden setting.
    const runChain = data.vdjAutoDetect ? data.chain : undefined;
    const effectiveChainIds = hasRegionChains
      ? Object.values(regionChains)
      : runChain
        ? [runChain]
        : [];
    validateChainSet(effectiveChainIds);
    // A paired-construct axis (two chains) is only correct when one parent carries both chains —
    // an scFv. Two single-chain parents are separate molecules, not a construct; labelling the
    // run as paired would mislead every downstream block that reads the axis instead of the data.
    const distinctChains = new Set(effectiveChainIds);
    if (
      hasRegionChains &&
      distinctChains.size === 2 &&
      !chainSetsByParent(resolvedRegions).some((s) => s.length === 2)
    )
      throw new Error(
        "This run has two chains, but no single parent carries both. A paired construct (scFv) " +
          "has both chains in one parent. Split the parents by chain into separate runs.",
      );

    return {
      input: data.input,
      tagPattern,
      unstranded: data.unstranded ? true : undefined,
      patternParts,
      umi,
      // Suppressed without a UMI so the staleness gate ignores them on a non-UMI run.
      minReadsPerConsensus: umi ? data.minReadsPerConsensus : undefined,
      minUmiQuality: umi ? data.minUmiQuality : undefined,
      parentInputMode: data.parentInputMode,
      // Suppress the inactive mode's field so the staleness gate ignores it.
      parentSequence: data.parentInputMode === "fastaSequence" ? pastedParents(data) : undefined,
      parentFileHandle: data.parentInputMode === "fastaFile" ? data.parentFileHandle : undefined,
      // The overlay mitool reads directly. Suppressed when the workflow builds it: both
      // whole-dataset vdjAutoDetect and per-domain scFv auto-detect produce it at run time.
      parentRegionsJson: autoDetectActive ? undefined : parentRegionsOverlay,
      // The germline scheme for the per-domain scFv path. It is the same overlay JSON, but
      // carries the autoDetect flags the workflow's split/assemble read; the workflow then
      // writes the real mitool overlay. Suppressed otherwise, so a non-scFv run is byte-identical.
      autoRegionScheme: autoDetectActive ? parentRegionsOverlay : undefined,
      vdjAutoDetect: data.vdjAutoDetect ? true : undefined,
      // The workflow applies chain only under modality vdj; it is ignored under
      // amplicon. undefined = the vdj run leaves the chain unresolved. Suppressed when
      // region tags are present (an scFv run), which supersede it.
      chain: hasRegionChains ? undefined : runChain,
      // Per-region chain tags (scFv). Emitted only when a region is tagged, so a
      // non-scFv run's args stay byte-identical to before this field.
      regionChains: hasRegionChains ? regionChains : undefined,
      // Absent for `Full`, so a run that does not use it keeps its args byte-identical.
      assemblingFeature,
      // A custom feature may leave a window, and then the imputed whole is the main sequence, so
      // imputation is always on for it.
      imputeGermline: assemblingFeature && (isCustom || data.imputeGermline) ? true : undefined,
      knownNtFileHandle: data.knownNtFileHandle,
      knownAaFileHandle: data.knownAaFileHandle,
      // Column mapping per level — suppressed when the level's file is absent.
      knownNtIdColumn: data.knownNtFileHandle ? data.knownNtIdColumn : undefined,
      knownNtSequenceColumn: data.knownNtFileHandle ? data.knownNtSequenceColumn : undefined,
      knownNtMetadata: data.knownNtFileHandle
        ? resolveMeta(
            data.knownNtColumns,
            data.knownNtMetadataColumns,
            data.knownNtIdColumn,
            data.knownNtSequenceColumn,
          )
        : undefined,
      knownAaIdColumn: data.knownAaFileHandle ? data.knownAaIdColumn : undefined,
      knownAaSequenceColumn: data.knownAaFileHandle ? data.knownAaSequenceColumn : undefined,
      knownAaMetadata: data.knownAaFileHandle
        ? resolveMeta(
            data.knownAaColumns,
            data.knownAaMetadataColumns,
            data.knownAaIdColumn,
            data.knownAaSequenceColumn,
          )
        : undefined,
      // Export-only-matched: OFF by default (the user opts in via the checkbox,
      // shown only when a known set is present). Forced false when no known set.
      exportOnlyKnown: hasKnownSet ? (data.exportOnlyKnown ?? false) : false,
      exportNt: data.exportNt,
      exportStateMatrix: data.exportStateMatrix,
      exportNtStateMatrix: data.exportNtStateMatrix,
      maxMutations,
      maxMutationFraction,
      maxIndels,
      maxAaMutations,
      maxAaMutationFraction,
      frameShiftMode,
      frameShiftAaThreshold,
      filterNonProductive: data.filterNonProductive,
      minBaseQuality,
      minVariantQuality,
      minVariantReads,
      perProcessMemGB: data.perProcessMemGB,
      aggregationMemGB: data.aggregationMemGB,
      perProcessCPUs: data.perProcessCPUs,
      aggBuckets: data.aggBuckets,
      heatmapChunks: data.heatmapChunks,
      limitInput,
      // The dataset name is already in the inherited upstream trace.
      traceLabel: data.customBlockLabel || DEFAULT_BLOCK_LABEL,
    };
  })

  // VDJ auto-detect would stop the run on these parents.
  .argsIssues(({ data }) => {
    const message = isParentCheckPending(data)
      ? "Checking the parent sequences"
      : parentCheckIssue(data);
    return message === undefined ? [] : [{ severity: "error", message }];
  })

  // Drives uploads independently of the main Run, so the import handles finalize
  // during staging — keeps a file-upload run from going "modified" afterwards.
  // Also asks for the parent check, so its result is there before Run.
  .prerunArgs((data) => ({
    parentFileHandle: data.parentInputMode === "fastaFile" ? data.parentFileHandle : undefined,
    knownNtFileHandle: data.knownNtFileHandle,
    knownAaFileHandle: data.knownAaFileHandle,
    parentCheck: parentCheckRequest(data),
  }))

  .templateParams(templateParams)
  .applyParams(applyParams)

  .sections((ctx) => {
    const items: {
      type: "link";
      href:
        | "/"
        | "/qc"
        | "/mutation-histogram"
        | "/state-heatmap"
        | "/known-variants-nt"
        | "/known-variants-aa";
      label: string;
    }[] = [
      { type: "link", href: "/", label: "Main" },
      { type: "link", href: "/qc", label: "QC Report" },
      // Always listed: each plot's empty state carries its own call to action.
      { type: "link", href: "/mutation-histogram", label: "Mutation Distribution" },
    ];
    // Reads the state matrix, so it has nothing to show without one.
    if (ctx.data.exportStateMatrix || ctx.data.exportNtStateMatrix)
      items.push({ type: "link", href: "/state-heatmap", label: "Residue Composition" });
    // NT known analysis runs only with an nt known set (--known); aa known
    // analysis runs with an aa set (--known-aa) or is derived from the nt set.
    // The NT page shows all designed nt entries (matched + undetected) in one table.
    if (ctx.data.knownNtFileHandle !== undefined)
      items.push({ type: "link", href: "/known-variants-nt", label: "Known Variants (NT)" });
    if (ctx.data.knownNtFileHandle !== undefined || ctx.data.knownAaFileHandle !== undefined)
      items.push({ type: "link", href: "/known-variants-aa", label: "Known Variants (AA)" });
    return items;
  })

  .title(() => "Amplicon Profiling")

  // Subtitle: custom label if the user set one, else a prompt until a dataset is
  // picked, else the selected dataset's name as last stored in data by the UI.
  .subtitle(
    (ctx) =>
      ctx.data.customBlockLabel ||
      (ctx.data.input ? (ctx.data.subtitleLabel ?? "") : NO_DATASET_LABEL),
  )

  .done();

export type BlockOutputs = InferOutputsType<typeof platforma>;
