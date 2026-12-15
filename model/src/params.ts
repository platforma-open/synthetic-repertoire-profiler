import type { BlockParams } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
import type { BlockData } from "./index";
import { DEFAULT_TAG_PATTERN_PAIRED } from "./pattern";

/** The UMI consensus settings a block starts with. */
export const UMI_DEFAULTS = { minReadsPerConsensus: 2, minUmiQuality: 20 } as const;

/**
 * Projects block data onto the kind's params, for a project exported as a template — the
 * inverse of {@link applyParams}. The dataset and the run recipe travel; uploaded files, what
 * the UI discovers by reading them, and view state stay behind (the kind says why).
 */
export function templateParams(data: BlockData): BlockParams {
  return {
    input: data.input,
    tagPattern: data.tagPattern,
    unstranded: data.unstranded,
    parentInputMode: data.parentInputMode,
    parentSequence: data.parentSequence,
    parentRegions: data.parentRegions,
    vdjAutoDetect: data.vdjAutoDetect,
    chain: data.chain,
    assemblingFeature: data.assemblingFeature,
    customAssemblingFeature: data.customAssemblingFeature,
    imputeGermline: data.imputeGermline,
    exportNt: data.exportNt,
    exportOnlyKnown: data.exportOnlyKnown,
    exportStateMatrix: data.exportStateMatrix,
    exportNtStateMatrix: data.exportNtStateMatrix,
    maxMutations: data.maxMutations,
    maxMutationFraction: data.maxMutationFraction,
    substitutionsOnly: data.substitutionsOnly,
    maxAaMutations: data.maxAaMutations,
    maxAaMutationFraction: data.maxAaMutationFraction,
    frameShiftMode: data.frameShiftMode,
    frameShiftAaThreshold: data.frameShiftAaThreshold,
    filterNonProductive: data.filterNonProductive,
    minBaseQuality: data.minBaseQuality,
    minVariantQuality: data.minVariantQuality,
    minVariantReads: data.minVariantReads,
    minReadsPerConsensus: data.minReadsPerConsensus,
    minUmiQuality: data.minUmiQuality,
    // As stored, not as `args` resolves them: a full run still carries the read
    // limit last typed, which `args` leaves out.
    runMode: data.runMode,
    limitInput: data.limitInput,
    perProcessMemGB: data.perProcessMemGB,
    aggregationMemGB: data.aggregationMemGB,
    perProcessCPUs: data.perProcessCPUs,
  };
}

/**
 * Puts params onto block data — the inverse of {@link templateParams}. A block created from
 * params gets them on top of its defaults; a block reconfigured by them gets them on top of its
 * current data.
 *
 * Every param is a plain value written whole, so a param the params leave out takes the
 * default a new block starts with. `parentRegions` is one value too: the kind describes each
 * region config in full and the data holds nothing per parent beyond it.
 *
 * Kept from the data: the uploaded files and what the UI read from them (the known-set
 * mappings), the block label, the test-only overrides, and the table and graph states. The
 * dataset name shown as the subtitle is cleared when the params pick another dataset; the UI
 * fills it in again once the block is opened.
 *
 * A field cleared in the UI that has a default — the two UMI settings, the tag pattern, the
 * auto-detect switch in data written before it existed — exports as absent and so comes back
 * as its default.
 */
export function applyParams(data: BlockData, params: BlockParams): BlockData {
  const sameInput =
    params.input?.blockId === data.input?.blockId && params.input?.name === data.input?.name;
  return {
    ...data,
    ...dataFromParams(params),
    // The stored name belongs to the dataset picked before; the UI stores the new one.
    subtitleLabel: sameInput ? data.subtitleLabel : "",
  };
}

/** The data fields the params describe, as the params set them. A param left out takes the
 *  default a new block starts with, so `dataFromParams({})` is those defaults. */
export function dataFromParams(params: BlockParams): Pick<BlockData, keyof BlockParams> {
  return {
    input: params.input,
    // Paired-end default; the UI refits it to the dataset's read structure when a
    // dataset is picked (see onSelectInput in SettingsPanel).
    tagPattern: params.tagPattern ?? DEFAULT_TAG_PATTERN_PAIRED,
    unstranded: params.unstranded,
    parentInputMode: params.parentInputMode ?? "fastaSequence",
    parentSequence: params.parentSequence,
    parentRegions: params.parentRegions,
    vdjAutoDetect: params.vdjAutoDetect ?? false,
    chain: params.chain,
    assemblingFeature: params.assemblingFeature ?? "Full",
    customAssemblingFeature: params.customAssemblingFeature,
    imputeGermline: params.imputeGermline ?? false,
    exportNt: params.exportNt ?? false,
    exportOnlyKnown: params.exportOnlyKnown,
    exportStateMatrix: params.exportStateMatrix ?? true,
    exportNtStateMatrix: params.exportNtStateMatrix ?? false,
    maxMutations: params.maxMutations,
    maxMutationFraction: params.maxMutationFraction,
    substitutionsOnly: params.substitutionsOnly,
    maxAaMutations: params.maxAaMutations,
    maxAaMutationFraction: params.maxAaMutationFraction,
    frameShiftMode: params.frameShiftMode,
    frameShiftAaThreshold: params.frameShiftAaThreshold,
    filterNonProductive: params.filterNonProductive ?? true,
    minBaseQuality: params.minBaseQuality,
    minVariantQuality: params.minVariantQuality,
    minVariantReads: params.minVariantReads,
    minReadsPerConsensus: params.minReadsPerConsensus ?? UMI_DEFAULTS.minReadsPerConsensus,
    minUmiQuality: params.minUmiQuality ?? UMI_DEFAULTS.minUmiQuality,
    // Params may ask for a preview. One that names no read limit leaves the
    // block on the panel's "Read limit is required" until a number is entered.
    runMode: params.runMode ?? "full",
    limitInput: params.limitInput,
    perProcessMemGB: params.perProcessMemGB,
    aggregationMemGB: params.aggregationMemGB,
    perProcessCPUs: params.perProcessCPUs,
  };
}
