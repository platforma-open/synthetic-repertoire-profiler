import { assertParamsObject, defineBlockKind } from "@platforma-sdk/block-kind";
import type { PlRef } from "@platforma-sdk/model";
import { isPlRef } from "@platforma-sdk/model";
import { name, version } from "../package.json" with { type: "json" };

/** How the user supplies the parent (alignment-reference) sequences. Both modes
 *  carry FASTA — paste a string, or upload a file. */
export type ParentInputMode = "fastaSequence" | "fastaFile";

/** mitool's frame-shift guard mode (`callMutations.frameShiftMode`). Both modes
 *  test the reading frame first — a variant whose net indel length divides by
 *  three is never called a frame shift. `TRIPLET` stops there. `AA_MISMATCH`
 *  adds a rescue: a frame-disrupting variant is still kept when its translated
 *  protein stays within `frameShiftAaThreshold` mismatches of the parent. */
export type FrameShiftMode = "AA_MISMATCH" | "TRIPLET";

/** Per-parent region scheme. `none` = no regions (default); `vdj` = a V-domain
 *  (antibody/TCR), seeded from the FR1→FR4 partition but free to insert, replace or
 *  rename a region for an engineered scaffold; `custom` = arbitrary named regions;
 *  `scfv` = a two-domain antibody construct (heavy + linker + light), where the user
 *  gives only the domain order and the linker sequence and the block germline-detects
 *  each domain's FR/CDR. Only `vdj` and `scfv` declare the run's modality as VDJ. */
export type RegionScheme = "none" | "vdj" | "custom" | "scfv";

/** A chain id, sharing the string values of mixcr-amplicon-alignment's chain control.
 *  One id maps to both `vdj/receptor` and `vdj/chain`, plus the recombination:
 *  `IGHeavy` -> receptor `IG`, chain `Heavy`, `VDJ`.
 *
 *  It is used two ways. As a run-level setting it is optional: unset leaves a `vdj`
 *  run with the chain unresolved. On a region
 *  it marks that region's chain, so an scFv parent tags its heavy regions `IGHeavy`
 *  and its light regions `IGLight` (the linker and hinge stay ignored). */
export type ChainId = "IGHeavy" | "IGLight" | "TCRBeta" | "TCRAlpha" | "TCRDelta" | "TCRGamma";

/** `dry` is the settings panel's Preview: each sample is cut to `limitInput` reads
 *  for a quick look at the settings. `full` runs every read. */
export type RunMode = "dry" | "full";

/** The part of a VDJ parent the variants are assembled from, as Amplicon Alignment's
 *  "Assembling feature": `Full` is the whole parent; `FIRST:LAST` is a range of FR/CDR
 *  regions, and the regions outside it are masked to the parent and need not be covered
 *  by reads. Ranges always include CDR3, as in Amplicon Alignment. `Custom` takes the
 *  feature from `customAssemblingFeature`. */
export const ASSEMBLING_FEATURES = [
  "Full",
  "CDR1:FR4",
  "FR2:FR4",
  "CDR2:FR4",
  "FR3:FR4",
  "CDR3:FR4",
  "FR1:CDR3",
  "CDR1:CDR3",
  "FR2:CDR3",
  "CDR2:CDR3",
  "FR3:CDR3",
  "CDR3:CDR3",
  "Custom",
] as const;
export type AssemblingFeature = (typeof ASSEMBLING_FEATURES)[number];

/** A region in a parent's partition: a name + nucleotide length. Boundary
 *  offsets are derived cumulatively from the lengths (region-first entry).
 *
 *  A region may be tiled by `children` — sub-regions that partition it exactly, so a
 *  graft inside a canonical region (an insert sitting inside CDR2) can be named without
 *  splitting that region away. Nesting is two levels: a child carries none of its own.
 *  Absent or empty = an undivided region, which is how every partition written before
 *  this field existed reads.
 *
 *  `ignored` marks a fixed-scaffold span (an scFv linker, a hinge, a constant flank):
 *  mitool restores it to the parent before a variant is built, so it produces no mutation,
 *  never splits a variant, and gets no sequence column. Absent = false.
 *
 *  `chain` marks which immune chain the region belongs to. An scFv parent tags its heavy
 *  regions `IGHeavy` and its light regions `IGLight`. The block reads the set of region
 *  chains to decide the run's receptor resolution, and tags each region's column with its
 *  `vdj/chain`. Absent = untagged. An ignored region carries no chain.
 *
 *  `autoDetect` marks a V-domain to subdivide by germline: the workflow infers this
 *  region's FR1–FR4 and replaces it with `<name>_FR1`…`<name>_FR4`. Set only on a
 *  chain-tagged, non-ignored region, and not together with `children`. Absent = the
 *  region's own boundaries are used as drawn. */
export type RegionDef = {
  name: string;
  length: number;
  ignored?: boolean;
  chain?: ChainId;
  autoDetect?: boolean;
  children?: RegionDef[];
};

/** Per-parent region scheme, keyed by the parent's FASTA id. */
export type ParentRegionConfig = {
  parentId: string;
  scheme: RegionScheme;
  /** Optional name for the whole-variant feature (e.g. `VDJRegion`). */
  completeFeatureName?: string;
  /** The parent's immune chain, for the `vdj` scheme. One V-domain is one chain, so it is set
   *  per parent rather than per region; every region of the parent inherits it. The `scfv` scheme
   *  tags its two domains per region instead, and `custom` carries no chain. */
  chain?: ChainId;
  /** The linker nucleotide sequence, for the `scfv` scheme only. The block locates it in
   *  the parent to split the heavy and light domains. Ignored for other schemes. */
  linker?: string;
  regions: RegionDef[];
};

/**
 * This block's init-params contract — what a creator or a project template
 * supplies to seed a new instance. A subset of the model's `BlockData`.
 *
 * The subset is the dataset the block reads and the run recipe: the tag pattern,
 * the parent (reference) setup, the export toggles, the mutation and quality gates,
 * the UMI consensus settings, the run mode with its read limit, and the
 * per-process resource overrides.
 *
 * `input` is a reference to a dataset of an upstream block. A project template
 * names its blocks, and a block created from one receives the reference pointing
 * at the block made from the same entry, so a project made from a template reads
 * the dataset the original one did. A template written for a library that is
 * re-profiled run after run may leave `input` out and have the dataset picked
 * afterwards.
 *
 * Three groups of `BlockData` fields are deliberately left out.
 *
 * - **Uploaded files.** `parentFileHandle`, `knownNtFileHandle` and
 *   `knownAaFileHandle` are `ImportFileHandle`s — each names a blob in one
 *   project's storage and means nothing in another, so no template can carry
 *   one. `parentInputMode` is still a param: a template may say "the parents
 *   arrive as a file" and leave the upload to the user.
 * - **State derived from those files.** The known-set column mappings
 *   (`known{Nt,Aa}Columns`, the id / sequence / metadata picks, the import
 *   errors) are discovered by reading the uploaded TSV. Without the file there
 *   is nothing for them to refer to.
 * - **View state.** The two block labels, the table grid states and the two
 *   graph states. They exist for the UI alone.
 *
 * Every field is optional, because a block may be created without a template at
 * all — the model's `init` keeps its own default for each.
 */
export type BlockParams = {
  /** The FASTQ dataset to profile: a reference to an upstream block's dataset. */
  input?: PlRef;

  tagPattern?: string;
  /** Match the tag pattern on both strands (`mitool parse -u`). Absent = forward only. */
  unstranded?: boolean;

  parentInputMode?: ParentInputMode;
  parentSequence?: string;
  parentRegions?: ParentRegionConfig[];
  vdjAutoDetect?: boolean;
  chain?: ChainId;
  assemblingFeature?: AssemblingFeature;
  /** The feature in MiXCR syntax, for `assemblingFeature: "Custom"`: pieces such as
   *  `CDR1Begin:FR3Begin(+16)`, joined by commas. Positions between pieces are filled from the parent. */
  customAssemblingFeature?: string;
  /** Write the regions outside the assembling feature as "Imputed" columns, filled from the parent. */
  imputeGermline?: boolean;

  exportNt?: boolean;
  exportOnlyKnown?: boolean;
  exportStateMatrix?: boolean;
  exportNtStateMatrix?: boolean;

  maxMutations?: number;
  maxMutationFraction?: number;
  substitutionsOnly?: boolean;
  maxAaMutations?: number;
  maxAaMutationFraction?: number;
  frameShiftMode?: FrameShiftMode;
  frameShiftAaThreshold?: number;
  filterNonProductive?: boolean;
  minBaseQuality?: number;
  minVariantQuality?: number;
  minVariantReads?: number;

  minReadsPerConsensus?: number;
  minUmiQuality?: number;

  /** Absent = a full run. `dry` starts the block in Preview, so a template can
   *  describe a pipeline that is tried out on a part of the reads. */
  runMode?: RunMode;
  /** Reads (pairs, when paired-end) per sample a preview takes. Kept in a full run
   *  too, where nothing reads it: it is the number the panel shows on a switch back. */
  limitInput?: number;

  perProcessMemGB?: number;
  aggregationMemGB?: number;
  perProcessCPUs?: number;
};

const PARENT_INPUT_MODES: readonly ParentInputMode[] = ["fastaSequence", "fastaFile"];
const FRAME_SHIFT_MODES: readonly FrameShiftMode[] = ["AA_MISMATCH", "TRIPLET"];
const RUN_MODES: readonly RunMode[] = ["dry", "full"];
const REGION_SCHEMES: readonly RegionScheme[] = ["none", "vdj", "custom", "scfv"];
const CHAIN_IDS: readonly ChainId[] = [
  "IGHeavy",
  "IGLight",
  "TCRBeta",
  "TCRAlpha",
  "TCRDelta",
  "TCRGamma",
];

/**
 * The same contract at runtime, for params that arrive from a template file
 * rather than from typed code.
 *
 * Each field the contract names is read and checked here; nothing else is. A key
 * this function never reads is dropped rather than refused, so a misspelled key
 * in a template file is not caught here — it surfaces later as a block that
 * started on its defaults.
 *
 * The checks stop at the shape of a value and say nothing about whether it makes
 * sense. A region of length 0, an empty region name, a `vdj` scheme with the
 * wrong seven names, a quality threshold above the Phred ceiling: each of those
 * is a state the settings panel can be left in, and each is refused where it is
 * used — by `buildParentRegionsJson` and the model's `args` lambda. A parser
 * stricter than the panel would make this block export a settings file its own
 * kind then refuses to apply.
 */
function parseInitializationParams(value: unknown): BlockParams {
  assertParamsObject(value);

  const {
    input,
    tagPattern,
    unstranded,
    parentInputMode,
    parentSequence,
    parentRegions,
    vdjAutoDetect,
    chain,
    assemblingFeature,
    customAssemblingFeature,
    imputeGermline,
    exportNt,
    exportOnlyKnown,
    exportStateMatrix,
    exportNtStateMatrix,
    maxMutations,
    maxMutationFraction,
    substitutionsOnly,
    maxAaMutations,
    maxAaMutationFraction,
    frameShiftMode,
    frameShiftAaThreshold,
    filterNonProductive,
    minBaseQuality,
    minVariantQuality,
    minVariantReads,
    minReadsPerConsensus,
    minUmiQuality,
    runMode,
    limitInput,
    perProcessMemGB,
    aggregationMemGB,
    perProcessCPUs,
  } = value;

  return {
    input: optionalRef(input, "input"),

    tagPattern: optionalString(tagPattern, "tagPattern"),
    unstranded: optionalBoolean(unstranded, "unstranded"),

    parentInputMode: optionalEnum(parentInputMode, PARENT_INPUT_MODES, "parentInputMode"),
    parentSequence: optionalString(parentSequence, "parentSequence"),
    parentRegions: optionalParentRegions(parentRegions),
    vdjAutoDetect: optionalBoolean(vdjAutoDetect, "vdjAutoDetect"),
    chain: optionalEnum(chain, CHAIN_IDS, "chain"),
    assemblingFeature: optionalEnum(assemblingFeature, ASSEMBLING_FEATURES, "assemblingFeature"),
    customAssemblingFeature: optionalString(customAssemblingFeature, "customAssemblingFeature"),
    imputeGermline: optionalBoolean(imputeGermline, "imputeGermline"),

    exportNt: optionalBoolean(exportNt, "exportNt"),
    exportOnlyKnown: optionalBoolean(exportOnlyKnown, "exportOnlyKnown"),
    exportStateMatrix: optionalBoolean(exportStateMatrix, "exportStateMatrix"),
    exportNtStateMatrix: optionalBoolean(exportNtStateMatrix, "exportNtStateMatrix"),

    maxMutations: optionalNumber(maxMutations, "maxMutations"),
    maxMutationFraction: optionalNumber(maxMutationFraction, "maxMutationFraction"),
    substitutionsOnly: optionalBoolean(substitutionsOnly, "substitutionsOnly"),
    maxAaMutations: optionalNumber(maxAaMutations, "maxAaMutations"),
    maxAaMutationFraction: optionalNumber(maxAaMutationFraction, "maxAaMutationFraction"),
    frameShiftMode: optionalEnum(frameShiftMode, FRAME_SHIFT_MODES, "frameShiftMode"),
    frameShiftAaThreshold: optionalNumber(frameShiftAaThreshold, "frameShiftAaThreshold"),
    filterNonProductive: optionalBoolean(filterNonProductive, "filterNonProductive"),
    minBaseQuality: optionalNumber(minBaseQuality, "minBaseQuality"),
    minVariantQuality: optionalNumber(minVariantQuality, "minVariantQuality"),
    minVariantReads: optionalNumber(minVariantReads, "minVariantReads"),

    minReadsPerConsensus: optionalNumber(minReadsPerConsensus, "minReadsPerConsensus"),
    minUmiQuality: optionalNumber(minUmiQuality, "minUmiQuality"),

    runMode: optionalEnum(runMode, RUN_MODES, "runMode"),
    limitInput: optionalNumber(limitInput, "limitInput"),

    perProcessMemGB: optionalNumber(perProcessMemGB, "perProcessMemGB"),
    aggregationMemGB: optionalNumber(aggregationMemGB, "aggregationMemGB"),
    perProcessCPUs: optionalNumber(perProcessCPUs, "perProcessCPUs"),
  };
}

/** Narrows a nested value the way `assertParamsObject` narrows the whole params
 *  object, but names the field it was reading — the message goes to whoever
 *  wrote the file, and "params must be an object" would point at the wrong line. */
function assertObjectAt(value: unknown, at: string): asserts value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`'${at}' must be an object.`);
}

function optionalRef(value: unknown, field: string): PlRef | undefined {
  if (value === undefined) return undefined;
  if (!isPlRef(value))
    throw new Error(
      `'${field}' must be a reference to an upstream dataset, written as { block, name }.`,
    );
  return value;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`'${field}' must be a string.`);
  return value;
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`'${field}' must be true or false.`);
  return value;
}

/** `Number.isFinite` rather than `typeof`: YAML admits `.nan` and `.inf`, and no
 *  threshold or resource limit in this block has anything to do with either. */
function optionalNumber(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`'${field}' must be a finite number.`);
  return value;
}

function optionalEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value))
    throw new Error(`'${field}' must be one of ${allowed.join(", ")}.`);
  return value as T;
}

/** The `parentRegions` list read on its own, as a file — the same checks the settings
 *  panel's import runs, so both accept the same file. `options.at` names the root in errors. */
export function parseRegionAnnotation(
  value: unknown,
  options?: { at?: string },
): ParentRegionConfig[] {
  const at = options?.at ?? "region annotation";
  if (!Array.isArray(value)) throw new Error(`'${at}' must be a list.`);
  const configs = value.map((entry, index) => parseParentRegionConfig(entry, `${at}[${index}]`));

  // `parentId` is the key of this list, not a field of an entry. The editor reads the
  // first match and the overlay keeps the last, so a duplicate would run a scheme other
  // than the one on screen. No editor state reaches here, so refusing it breaks nothing.
  const seen = new Set<string>();
  for (const c of configs) {
    if (seen.has(c.parentId))
      throw new Error(`'${at}' has more than one entry for parent '${c.parentId}'.`);
    seen.add(c.parentId);
  }
  return configs;
}

function optionalParentRegions(value: unknown): ParentRegionConfig[] | undefined {
  if (value === undefined) return undefined;
  return parseRegionAnnotation(value, { at: "parentRegions" });
}

function parseParentRegionConfig(value: unknown, at: string): ParentRegionConfig {
  assertObjectAt(value, at);

  const { parentId, scheme, completeFeatureName, chain, linker, regions } = value;

  if (typeof parentId !== "string")
    throw new Error(`'${at}.parentId' is required, and must be a string.`);
  const parsedScheme = optionalEnum(scheme, REGION_SCHEMES, `${at}.scheme`);
  if (parsedScheme === undefined) throw new Error(`'${at}.scheme' is required.`);
  if (!Array.isArray(regions)) throw new Error(`'${at}.regions' is required, and must be a list.`);

  const base: ParentRegionConfig = {
    parentId,
    scheme: parsedScheme,
    completeFeatureName: optionalString(completeFeatureName, `${at}.completeFeatureName`),
    regions: regions.map((region, i) => parseRegionDef(region, `${at}.regions[${i}]`, true)),
  };
  // Each field is added only when set, so a config written before it stays byte-identical.
  const parsedChain = optionalEnum(chain, CHAIN_IDS, `${at}.chain`);
  if (parsedChain !== undefined) base.chain = parsedChain;
  const linkerStr = optionalString(linker, `${at}.linker`);
  if (linkerStr !== undefined) base.linker = linkerStr;
  return base;
}

/** `allowChildren` is false one level down, which is what makes nesting two levels
 *  deep a contract the parser enforces rather than a convention. Whether the children
 *  actually tile their region is a question about the values, not the envelope, so it
 *  is settled where they are used (`buildParentRegionsJson`) — a half-filled editor row
 *  is ordinary state, and a parser stricter than the states the UI can reach would make
 *  the block export a file its own kind refuses. */
function parseRegionDef(value: unknown, at: string, allowChildren: boolean): RegionDef {
  assertObjectAt(value, at);

  const { name: regionName, length, children, ignored, chain, autoDetect } = value;
  if (typeof regionName !== "string")
    throw new Error(`'${at}.name' is required, and must be a string.`);
  if (typeof length !== "number" || !Number.isFinite(length))
    throw new Error(`'${at}.length' is required, and must be a finite number.`);

  // Each field is added only when present, so a region written before the field
  // existed stays byte-identical and cached runs still match.
  const base: RegionDef = { name: regionName, length };
  const ignoredFlag = optionalBoolean(ignored, `${at}.ignored`);
  if (ignoredFlag !== undefined) base.ignored = ignoredFlag;
  const chainId = optionalEnum(chain, CHAIN_IDS, `${at}.chain`);
  if (chainId !== undefined) base.chain = chainId;
  const autoDetectFlag = optionalBoolean(autoDetect, `${at}.autoDetect`);
  if (autoDetectFlag !== undefined) base.autoDetect = autoDetectFlag;

  if (children === undefined) return base;
  if (!allowChildren)
    throw new Error(`'${at}.children' is not allowed — region nesting is two levels deep.`);
  if (!Array.isArray(children)) throw new Error(`'${at}.children' must be a list.`);

  return {
    ...base,
    children: children.map((child, i) => parseRegionDef(child, `${at}.children[${i}]`, false)),
  };
}

// Identity (`name`/`version`) comes from this package's own `package.json`, so
// the on-wire `{name}@{version}` reference can never drift from what npm
// publishes; the bundler inlines the JSON import.
export const kind = defineBlockKind<BlockParams>({
  name,
  version,
  parseInitializationParams,
});
