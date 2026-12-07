import type {
  BlockParams,
  ParentRegionConfig,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
import { kind } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
import type { ImportFileHandle, PlDataTableStateV2, PlRef } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import type { BlockData } from "./index";
import { dataModel, DEFAULT_MUTATION_HISTOGRAM_GRAPH_STATE } from "./index";
import { applyParams, templateParams } from "./params";

const defaults = (): BlockData => dataModel.getDefaultData().data;

/** Params as the block receives them: they cross a JSON boundary, which drops undefined keys,
 *  and the kind's parser reads them. */
const transported = (params: BlockParams): BlockParams =>
  kind.parseInitializationParams(JSON.parse(JSON.stringify(params)));

const ref = (blockId: string, name: string): PlRef => ({ __isRef: true, blockId, name });
const file = (name: string) =>
  `index://index/${encodeURIComponent(JSON.stringify({ storageId: "library", path: name }))}` as ImportFileHandle;
const sortedTable = (): PlDataTableStateV2 =>
  JSON.parse(
    '{"gridState":{"sort":{"sortModel":[{"colId":"{\\"type\\":\\"column\\"}","sort":"desc"}]}}}',
  ) as PlDataTableStateV2;

const parentRegions = (): ParentRegionConfig[] => [
  {
    parentId: "parentA",
    scheme: "vdj",
    chain: "IGHeavy",
    completeFeatureName: "VDJRegion",
    regions: [
      { name: "FR1", length: 75 },
      {
        name: "CDR1",
        length: 24,
        children: [
          { name: "CDR1a", length: 12 },
          { name: "CDR1b", length: 12, ignored: true },
        ],
      },
      { name: "FR2", length: 51 },
    ],
  },
  {
    parentId: "parentB",
    scheme: "scfv",
    linker: "GGTGGCGGTGGCTCG",
    regions: [
      { name: "VH", length: 360, chain: "IGHeavy" },
      { name: "VL", length: 321, chain: "IGLight" },
    ],
  },
];

/** Every param set to something other than its default. */
function filledParams(): BlockParams {
  return {
    input: ref("upstream-1", "reads"),
    tagPattern: "^N{16}CAGT(UMI:N{18})(R1:*)\\^(R2:*)",
    unstranded: true,
    parentInputMode: "fastaSequence",
    parentSequence: ">parentA\nACGTACGTAC\n>parentB\nTTGGCCAA",
    parentRegions: parentRegions(),
    vdjAutoDetect: false,
    chain: "IGHeavy",
    assemblingFeature: "Custom",
    customAssemblingFeature: "CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End",
    imputeGermline: true,
    exportNt: true,
    exportOnlyKnown: true,
    exportStateMatrix: false,
    exportNtStateMatrix: true,
    maxMutations: 12,
    maxMutationFraction: 0.1,
    substitutionsOnly: true,
    maxAaMutations: 5,
    maxAaMutationFraction: 0.05,
    frameShiftMode: "TRIPLET",
    frameShiftAaThreshold: 4,
    filterNonProductive: false,
    minBaseQuality: 20,
    minVariantQuality: 25,
    minVariantReads: 3,
    minReadsPerConsensus: 4,
    minUmiQuality: 30,
    runMode: "dry",
    limitInput: 50_000,
    perProcessMemGB: 32,
    aggregationMemGB: 64,
    perProcessCPUs: 8,
  };
}

/** A configured block that also carries what the params never describe: uploaded files, the
 *  known-set mappings read from them, labels, test-only overrides and view state. */
function filledData(): BlockData {
  return {
    ...defaults(),
    ...filledParams(),
    customBlockLabel: "Library 7",
    subtitleLabel: "Reads dataset",
    parentFileHandle: file("parents.fasta"),
    knownNtFileHandle: file("known-nt.tsv"),
    knownAaFileHandle: file("known-aa.tsv"),
    knownNtColumns: [
      { header: "id", type: "String" },
      { header: "seq", type: "String" },
      { header: "kd", type: "Double" },
    ],
    knownNtIdColumn: "id",
    knownNtSequenceColumn: "seq",
    knownNtMetadataColumns: ["kd"],
    knownAaColumns: [
      { header: "name", type: "String" },
      { header: "aa", type: "String" },
    ],
    knownAaIdColumn: "name",
    knownAaSequenceColumn: "aa",
    knownAaMetadataColumns: [],
    knownAaImportError: "Row 4: empty sequence",
    aggBuckets: 16,
    heatmapChunks: 2,
    qcTableState: sortedTable(),
    knownVariantsNtTableState: sortedTable(),
    graphStateMutationHistogram: {
      ...DEFAULT_MUTATION_HISTOGRAM_GRAPH_STATE,
      title: "Mutations in library 7",
    },
    stateHeatmapTab: "perSample",
  };
}

/** The same block reconfigured: a file upload for the parents, another dataset, a whole-dataset
 *  auto-detect run, and several settings left at their defaults. */
function otherParams(): BlockParams {
  return {
    input: ref("upstream-2", "reads"),
    tagPattern: "^(R1:*)",
    parentInputMode: "fastaFile",
    vdjAutoDetect: true,
    exportStateMatrix: true,
    minVariantReads: 10,
    runMode: "full",
  };
}

const dataCases: [string, () => BlockData][] = [
  ["defaults", defaults],
  ["filled data", filledData],
  ["data with params-free state only", () => ({ ...filledData(), ...applyParams(defaults(), {}) })],
];

describe("applyParams(d, templateParams(d)) is d", () => {
  test.each(dataCases)("%s", (_, data) => {
    const d = data();
    // `toEqual`: a key holding undefined and a missing key are the same data.
    expect(applyParams(d, transported(templateParams(d)))).toEqual(d);
  });
});

describe("templateParams(applyParams(d, p)) does not depend on d", () => {
  const paramCases: [string, () => BlockParams][] = [
    ["no params", () => ({})],
    ["filled params", filledParams],
    ["other params", otherParams],
    ["params of filled data", () => templateParams(filledData())],
  ];
  for (const [paramName, params] of paramCases) {
    test.each(dataCases)(`${paramName} onto %s`, (_, data) => {
      const p = transported(params());
      const fromDefaults = templateParams(applyParams(defaults(), p));
      expect(JSON.parse(JSON.stringify(templateParams(applyParams(data(), p))))).toStrictEqual(
        JSON.parse(JSON.stringify(fromDefaults)),
      );
    });
  }
});

describe("applyParams", () => {
  test("onto defaults builds what init(params) built before", () => {
    // Every field given: init(params) took each param as is.
    expect(applyParams(defaults(), transported(filledParams()))).toEqual({
      ...defaults(),
      ...filledParams(),
    });
    // A partial template: init(params) gave each missing field its default.
    expect(
      applyParams(
        defaults(),
        transported({ input: ref("upstream-1", "reads"), parentSequence: ">p\nACGT" }),
      ),
    ).toEqual({
      ...defaults(),
      input: ref("upstream-1", "reads"),
      parentSequence: ">p\nACGT",
    });
  });

  test("the defaults are the ones init gave a block without params", () => {
    expect(templateParams(defaults())).toEqual({
      tagPattern: "^(R1:*)\\^(R2:*)",
      parentInputMode: "fastaSequence",
      vdjAutoDetect: false,
      assemblingFeature: "Full",
      imputeGermline: false,
      exportNt: false,
      exportStateMatrix: true,
      exportNtStateMatrix: false,
      filterNonProductive: true,
      minReadsPerConsensus: 2,
      minUmiQuality: 20,
      runMode: "full",
    });
    expect(defaults().subtitleLabel).toBe("");
  });

  test("keeps files, known-set mappings, labels, overrides and view state", () => {
    const before = filledData();
    const after = applyParams(before, transported(otherParams()));
    for (const key of [
      "customBlockLabel",
      "parentFileHandle",
      "knownNtFileHandle",
      "knownAaFileHandle",
      "knownNtColumns",
      "knownNtIdColumn",
      "knownNtSequenceColumn",
      "knownNtMetadataColumns",
      "knownAaColumns",
      "knownAaIdColumn",
      "knownAaSequenceColumn",
      "knownAaMetadataColumns",
      "knownAaImportError",
      "aggBuckets",
      "heatmapChunks",
      "qcTableState",
      "knownVariantsNtTableState",
      "knownVariantsAaTableState",
      "graphStateMutationHistogram",
      "graphStateStateHeatmap",
      "graphStateStateHeatmapPerSample",
      "stateHeatmapTab",
    ] as const)
      expect(after[key], key).toStrictEqual(before[key]);
  });

  test("a param left out is reset to its default, not kept", () => {
    const after = applyParams(filledData(), transported(otherParams()));
    expect(after).toMatchObject({
      input: ref("upstream-2", "reads"),
      parentInputMode: "fastaFile",
      vdjAutoDetect: true,
      assemblingFeature: "Full",
      exportNt: false,
      filterNonProductive: true,
      minReadsPerConsensus: 2,
      minUmiQuality: 20,
      minVariantReads: 10,
      runMode: "full",
    });
    for (const key of [
      "unstranded",
      "parentSequence",
      "parentRegions",
      "chain",
      "customAssemblingFeature",
      "exportOnlyKnown",
      "maxMutations",
      "frameShiftMode",
      "limitInput",
      "perProcessCPUs",
    ] as const)
      expect(after[key], key).toBeUndefined();
  });

  test("the dataset name is kept for the same dataset and cleared for another", () => {
    const data = filledData();
    expect(applyParams(data, transported(filledParams())).subtitleLabel).toBe("Reads dataset");
    expect(applyParams(data, transported(otherParams())).subtitleLabel).toBe("");
  });

  test("a cleared UMI setting comes back as its default", () => {
    // Absent from params means the default, so a value the user cleared in the panel does not
    // survive the round trip: it exports as absent.
    const cleared = { ...filledData(), minUmiQuality: undefined };
    expect(applyParams(cleared, transported(templateParams(cleared))).minUmiQuality).toBe(20);
  });
});
