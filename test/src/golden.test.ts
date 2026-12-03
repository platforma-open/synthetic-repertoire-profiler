/**
 * Golden test: the block's inputs and outputs must not change unless the golden is
 * regenerated on purpose.
 *
 * Chain: Samples & Data (s1-s3 or the scenario's own samples, fixed ids) → Amplicon
 * Profiling → Table. Table publishes every result-pool column as one p-frame, which is how
 * this test reads the block's exports; the block's own p-frame and table outputs are read
 * from its state.
 *
 * Two checks per run, against test/assets/golden/<scenario>.json.gz:
 * - contract: the set of exported columns and each column's full spec;
 * - data: each column's sorted rows.
 *
 * Not part of `pnpm test` or CI (about 25 minutes); run in test/: pnpm test:golden.
 * Regenerate, in test/: UPDATE_GOLDEN=1 pnpm test:golden. Goldens are gzipped JSON. Regenerate only from a build
 * whose output is known to be right, and review the diff of the unzipped files. Only a scenario's unforced run writes its golden; a
 * run with a forced bucket or heat map chunk count compares against it and fails when it is missing.
 */
import { SamplesAndDataBlockPointer } from "@platforma-open/milaboratories.samples-and-data";
import type { BlockData } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import { TableBlockPointer } from "@platforma-open/milaboratories.table";
import type { PColumnSpec, PFrameHandle, PTableHandle } from "@platforma-sdk/model";
import { wrapOutputs } from "@platforma-sdk/model";
import { awaitStableState, blockTest } from "@platforma-sdk/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import path from "node:path";
import { SyntheticRepertoireProfilerBlockPointer } from "this-block";
import type { GoldenColumn, Replacements } from "./golden";
import { readFrame, readTable } from "./golden";

const ASSETS = path.resolve(__dirname, "../assets/golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";

const PATTERN = "^*CTTGTAAGGCCAGCG(R1:N{110})\\^*CCAGACATCCATCGT(R2:N{111})";
const UMI_PATTERN = "^*(UMI:N{10})CTTGTAAGGCCAGCG(R1:N{110})\\^*CCAGACATCCATCGT(R2:N{111})";
// FR/CDR-like custom scheme; lengths sum to the 219-nt parent.
const REGIONS = [
  { name: "FR1", length: 30 },
  { name: "CDR1", length: 24 },
  { name: "FR2", length: 45 },
  { name: "CDR2", length: 30 },
  { name: "FR3", length: 60 },
  { name: "CDR3", length: 30 },
];
// A heavy-chain V-domain scheme over the same parents, for the assembling feature, which applies
// only to a VDJ scheme. Fixture variants by region: m5 in FR1, m20 and stop30 in FR2, m40 in
// CDR2, m60/m61 in FR3, m70 in FR4.
const VDJ_REGIONS: Partial<BlockData> = {
  exportNt: true,
  parentRegions: ["P1", "P2"].map((parentId) => ({
    parentId,
    scheme: "vdj",
    completeFeatureName: "VDJRegion",
    chain: "IGHeavy",
    regions: [
      { name: "FR1", length: 30 },
      { name: "CDR1", length: 24 },
      { name: "FR2", length: 45 },
      { name: "CDR2", length: 30 },
      { name: "FR3", length: 60 },
      { name: "CDR3", length: 15 },
      { name: "FR4", length: 15 },
    ],
  })),
};
// known_aa.tsv: K1-K4 occur in the reads, K5-K6 do not.
const KNOWN_AA: Partial<BlockData> = {
  knownAaColumns: [
    { header: "knownId", type: "String" },
    { header: "aaSequence", type: "String" },
    { header: "group", type: "String" },
    { header: "score", type: "Double" },
  ],
  knownAaIdColumn: "knownId",
  knownAaSequenceColumn: "aaSequence",
  knownAaMetadataColumns: ["group", "score"],
};
// known_nt.tsv: N1-N4 occur in the reads, N5-N6 do not.
const KNOWN_NT: Partial<BlockData> = {
  knownNtColumns: [
    { header: "knownId", type: "String" },
    { header: "ntSequence", type: "String" },
    { header: "group", type: "String" },
    { header: "score", type: "Double" },
  ],
  knownNtIdColumn: "knownId",
  knownNtSequenceColumn: "ntSequence",
  knownNtMetadataColumns: ["group", "score"],
};

type Scenario = {
  name: string;
  args: Partial<BlockData>;
  // FASTQ file prefix: "" = base fixture, "umi_" = UMI fixture.
  fastqPrefix?: string;
  tagPattern?: string;
  // Upload known_aa.tsv as the known aa set.
  knownAa?: boolean;
  // Upload known_nt.tsv as the known nt set.
  knownNt?: boolean;
  // Samples of the run; default s1 to s3.
  samples?: readonly string[];
  // Forces the bucket count of the variant aggregate, the known-set aggregate and the
  // state-matrix dedup; the golden stays the scenario's own.
  aggBuckets?: number;
  // Forces the chunk count of the composition heat maps (one chunk per run of consecutive
  // samples, then a final sum); the golden stays the scenario's own.
  heatmapChunks?: number;
};

// Each scenario overrides the block defaults and has a golden of its own.
const SCENARIOS: Scenario[] = [
  { name: "defaults", args: {} },
  {
    // Stop and frame-shift variants kept; every nt table on.
    name: "nt-unfiltered",
    args: { filterNonProductive: false, exportNt: true, exportNtStateMatrix: true },
  },
  {
    name: "regions",
    args: {
      exportNt: true,
      parentRegions: ["P1", "P2"].map((parentId) => ({
        parentId,
        scheme: "custom",
        regions: REGIONS,
      })),
    },
  },
  // Both state-matrix exports off: the matrix workflow is skipped.
  { name: "no-matrix", args: { exportStateMatrix: false } },
  { name: "known-aa", args: KNOWN_AA, knownAa: true },
  {
    // Export-only-matched with only an aa known set: nt has no match signal, so its variant
    // columns, linkers and state matrix export empty.
    name: "known-aa-only",
    args: { ...KNOWN_AA, exportNt: true, exportNtStateMatrix: true, exportOnlyKnown: true },
    knownAa: true,
  },
  { name: "known-nt", args: { ...KNOWN_NT, exportNt: true }, knownNt: true },
  {
    // Export-only-matched with an nt known set: the nt distance, abundance, linkers and state
    // matrix are filtered.
    name: "known-nt-only",
    args: { ...KNOWN_NT, exportNt: true, exportNtStateMatrix: true, exportOnlyKnown: true },
    knownNt: true,
  },
  {
    // An nt known set with the nt export and the nt state matrix off, as by default.
    name: "known-nt-default",
    args: KNOWN_NT,
    knownNt: true,
  },
  {
    // 10-nt UMI before the R1 anchor; consensus needs 2 reads per molecule (default).
    name: "umi",
    args: {},
    fastqPrefix: "umi_",
    tagPattern: UMI_PATTERN,
  },
  {
    // UMI run with an nt known set: the known tables carry molecule totals.
    name: "known-nt-umi",
    args: { ...KNOWN_NT, exportNt: true },
    knownNt: true,
    fastqPrefix: "umi_",
    tagPattern: UMI_PATTERN,
  },
  {
    // s0's reads match the tag pattern but align to no parent, and its id sorts first: the
    // cross-sample jobs get a sample with no rows, and the known-set job, which reads the
    // designed tables from the first sample, reads them from the empty one.
    name: "empty-sample",
    args: { ...KNOWN_AA, ...KNOWN_NT, exportNt: true },
    knownAa: true,
    knownNt: true,
    samples: ["s0", "s1", "s2", "s3"],
  },
  {
    // s4 holds one stop-codon aa variant on both parents: one aa-variants row, two nt variants
    // carrying its key. Stop and frame-shift variants kept, every nt table on.
    name: "stop-two-parents",
    args: { filterNonProductive: false, exportNt: true, exportNtStateMatrix: true },
    samples: ["s1", "s2", "s3", "s4"],
  },
  {
    // One sample, both known sets and every nt table: every cross-sample job reads one frame.
    name: "one-sample",
    args: { ...KNOWN_AA, ...KNOWN_NT, exportNt: true, exportNtStateMatrix: true },
    knownAa: true,
    knownNt: true,
    samples: ["s1"],
  },
  {
    // FR1 is filled from the parent: p1_m5 joins p1_parent, p1_m5_m40 keeps only m40. The
    // Imputed columns carry FR1 and the whole variant.
    name: "assembling-cdr1-fr4",
    args: { ...VDJ_REGIONS, assemblingFeature: "CDR1:FR4", imputeGermline: true },
  },
  {
    // FR4 is filled from the parent, so p2_m70 joins p2_parent; no Imputed columns.
    name: "assembling-fr1-cdr3",
    args: { ...VDJ_REGIONS, assemblingFeature: "FR1:CDR3", imputeGermline: false },
  },
  {
    // An unread window over nt 57-65 of FR2 holds m20: p1_m20 and p2_m20 join their parents.
    // The read part has a gap, so the main sequence is the imputed whole.
    name: "assembling-custom-window",
    args: {
      ...VDJ_REGIONS,
      assemblingFeature: "Custom",
      customAssemblingFeature: "FR1Begin:FR2Begin(+3),FR2Begin(+12):FR4End",
    },
  },
];

const RUNS: (Scenario & { title: string })[] = SCENARIOS.map((s) => ({ ...s, title: s.name }));
// Every scenario also runs at K=4, except two whose bucketed jobs read the same tables as in
// another scenario: `no-matrix`, whose only bucketed job, the variant aggregate, reads those of
// `defaults`, and `known-nt-default`, whose jobs read those of `known-nt`, where exportNt only
// adds nt jobs and outputs. `defaults` runs at K=256, where most buckets are empty, and
// `known-nt` at K=64, the smallest count where the known-key buckets split on two chars. `title`
// is display only: each run compares against `<name>.json.gz`.
const NOT_AT_K4 = ["no-matrix", "known-nt-default"];
for (const s of SCENARIOS.filter((x) => !NOT_AT_K4.includes(x.name)))
  RUNS.push({ ...s, aggBuckets: 4, title: `${s.name} K=4` });
for (const [name, aggBuckets] of [
  ["defaults", 256],
  ["known-nt", 64],
] as const) {
  const s = SCENARIOS.find((x) => x.name === name);
  if (s === undefined) throw new Error(`no scenario named ${name}`);
  RUNS.push({ ...s, aggBuckets, title: `${name} K=${aggBuckets}` });
}
// The fixture is small enough that the heat map is always one job; these runs force chunk jobs
// and the final sum. C = sample count is the largest count with no empty chunk. `defaults` sums
// aa reads, `nt-unfiltered` also nt, `umi` also molecule counts, and `empty-sample` at C=4 has a
// chunk of one sample with no composition rows.
for (const [name, heatmapChunks] of [
  ["defaults", 2],
  ["defaults", 3],
  ["nt-unfiltered", 3],
  ["umi", 3],
  ["empty-sample", 4],
] as const) {
  const s = SCENARIOS.find((x) => x.name === name);
  if (s === undefined) throw new Error(`no scenario named ${name}`);
  RUNS.push({ ...s, heatmapChunks, title: `${name} C=${heatmapChunks}` });
}

const SAMPLES = ["s1", "s2", "s3"] as const;
const sampleId = (s: string) => `GOLDEN${s.toUpperCase()}`.padEnd(24, "A");
const DATASET_ID = "GOLDENDATASETAAAAAAAAAAA";

type Golden = {
  exports: GoldenColumn[];
  outputs: Record<string, GoldenColumn[]>;
  tables: Record<string, GoldenColumn[]>;
};

// The frame outputs of the block under test that are part of the golden.
const FRAME_OUTPUTS = ["stateHeatmapPf", "mutationHistogramPf"] as const;
// Its table outputs: the QC report, one row per sample, and the known-variant tables, which
// exist only with the matching known set (stored as no columns otherwise).
const TABLE_OUTPUTS = ["qcTable", "knownVariantsNtTable", "knownVariantsAaTable"] as const;

blockTest.for(RUNS)(
  "golden $title: exports and frame outputs match their golden",
  { timeout: 1_800_000 },
  async (scenario, { rawPrj, ml, helpers, tmpFolder, expect }) => {
    const EXPECTED = path.join(ASSETS, `${scenario.name}.json.gz`);
    // A forced bucket or chunk count must reproduce the scenario's golden, so it never writes one.
    const forced = scenario.aggBuckets !== undefined || scenario.heatmapChunks !== undefined;
    if (forced && !existsSync(EXPECTED))
      throw new Error(`no golden at ${EXPECTED}; the unforced ${scenario.name} run writes it`);
    const sndId = await rawPrj.addBlock("Samples & Data", SamplesAndDataBlockPointer);
    const apId = await rawPrj.addBlock(
      "Amplicon Profiling",
      SyntheticRepertoireProfilerBlockPointer,
    );
    const tableId = await rawPrj.addBlock("Table", TableBlockPointer);

    const prefix = scenario.fastqPrefix ?? "";
    const samples = scenario.samples ?? SAMPLES;
    const data: Record<string, { R1: string; R2: string }> = {};
    const labels: Record<string, string> = {};
    for (const s of samples) {
      data[sampleId(s)] = {
        R1: await helpers.getLocalFileHandle(path.join(ASSETS, `${prefix}${s}_R1.fastq.gz`)),
        R2: await helpers.getLocalFileHandle(path.join(ASSETS, `${prefix}${s}_R2.fastq.gz`)),
      };
      labels[sampleId(s)] = s;
    }
    await rawPrj.mutateBlockStorage(sndId, {
      operation: "update-block-data",
      value: {
        metadata: [],
        sampleIds: samples.map(sampleId),
        sampleLabelColumnLabel: "Sample",
        sampleLabels: labels,
        datasets: [
          {
            id: DATASET_ID,
            label: "Golden",
            content: { type: "Fastq", readIndices: ["R1", "R2"], gzipped: true, data },
          },
        ],
        h5adFilesToPreprocess: [],
        seuratFilesToPreprocess: [],
        suggestedImport: false,
      },
    });
    await rawPrj.runBlock(sndId);
    await helpers.awaitBlockDone(sndId, 120_000);

    const apState = await awaitStableState(rawPrj.getBlockState(apId), 60_000);
    // blockStorage wraps the block data in `__data`; update-block-data takes the data
    // itself, so spread the inner object or every default lands one level too deep.
    const apData = (apState.blockStorage as { __data: Record<string, unknown> }).__data;
    if (apData?.parentInputMode === undefined) throw new Error("unexpected blockStorage shape");
    const knownAa = scenario.knownAa
      ? { knownAaFileHandle: await helpers.getLocalFileHandle(path.join(ASSETS, "known_aa.tsv")) }
      : {};
    const knownNt = scenario.knownNt
      ? { knownNtFileHandle: await helpers.getLocalFileHandle(path.join(ASSETS, "known_nt.tsv")) }
      : {};
    await rawPrj.mutateBlockStorage(apId, {
      operation: "update-block-data",
      value: {
        ...apData,
        input: { __isRef: true, blockId: sndId, name: `pf.dataset.${DATASET_ID}` },
        parentInputMode: "fastaSequence",
        parentSequence: readFileSync(path.join(ASSETS, "parents.fasta"), "utf8"),
        tagPattern: scenario.tagPattern ?? PATTERN,
        runMode: "full",
        ...knownAa,
        ...knownNt,
        aggBuckets: scenario.aggBuckets,
        heatmapChunks: scenario.heatmapChunks,
        ...scenario.args,
      },
    });
    await rawPrj.runBlock(apId);
    const apDone = await helpers.awaitBlockDoneAndGetStableBlockState(apId, 1_500_000);
    const apOutputs = wrapOutputs(apDone.outputs as Parameters<typeof wrapOutputs>[0]) as Record<
      string,
      unknown
    >;

    const tableState = await awaitStableState(rawPrj.getBlockState(tableId), 120_000);
    const tableOutputs = wrapOutputs(tableState.outputs as Parameters<typeof wrapOutputs>[0]) as {
      pFrame?: PFrameHandle;
    };
    if (tableOutputs.pFrame === undefined) throw new Error("Table block produced no pFrame output");

    const ids: Replacements = {
      [apId]: "<apBlock>",
      [sndId]: "<sndBlock>",
      [tableId]: "<tableBlock>",
    };
    const driver = ml.driverKit.pFrameDriver;
    // Keep only columns this block produced: their specs name the block id after the
    // producer-identity rules, or carry its trace.
    const fromAp = (spec: PColumnSpec) => JSON.stringify(spec).includes(apId);

    const actual: Golden = {
      exports: await readFrame(driver, tableOutputs.pFrame, ids, fromAp),
      outputs: {},
      tables: {},
    };
    for (const name of FRAME_OUTPUTS) {
      const handle = apOutputs[name];
      if (typeof handle !== "string")
        throw new Error(`block output ${name} is not a p-frame handle`);
      actual.outputs[name] = await readFrame(driver, handle as PFrameHandle, ids);
    }
    for (const name of TABLE_OUTPUTS) {
      const table = apOutputs[name] as { fullTableHandle?: PTableHandle } | undefined;
      if (table === undefined && name !== "qcTable") {
        actual.tables[name] = [];
        continue;
      }
      const handle = table?.fullTableHandle;
      if (typeof handle !== "string") throw new Error(`block output ${name} has no table handle`);
      actual.tables[name] = await readTable(driver, handle, ids);
    }

    // Only an unforced run writes the golden: in update mode it rewrites it (RUNS lists the
    // unforced runs first), and otherwise it writes a missing one and fails, for review.
    // An unchanged golden is left as is: gzip output differs between platforms and zlib versions.
    if (!forced && (UPDATE || !existsSync(EXPECTED))) {
      const text = `${JSON.stringify(actual, null, 1)}\n`;
      const old = existsSync(EXPECTED) ? gunzipSync(readFileSync(EXPECTED)).toString("utf8") : "";
      if (text !== old) writeFileSync(EXPECTED, gzipSync(Buffer.from(text), { level: 9 }));
      if (!UPDATE) throw new Error(`no golden at ${EXPECTED}; wrote one, review and commit it`);
      return;
    }
    const expected = JSON.parse(gunzipSync(readFileSync(EXPECTED)).toString("utf8")) as Golden;
    // Written to the test temp folder, which is kept when the test fails, for diffing.
    writeFileSync(
      path.join(tmpFolder, `${scenario.name}.actual.json`),
      `${JSON.stringify(actual, null, 1)}\n`,
    );

    // Contract: same exported columns, same specs.
    expect(actual.exports.map((c) => c.key)).toEqual(expected.exports.map((c) => c.key));
    for (const [i, c] of actual.exports.entries())
      expect(c.spec, `spec of ${c.key}`).toEqual(expected.exports[i].spec);
    // Data: same rows for every exported column, frame output and table output.
    for (const [i, c] of actual.exports.entries())
      expect(c.rows, `rows of ${c.key}`).toEqual(expected.exports[i].rows);
    for (const [name, cols, want] of [
      ...FRAME_OUTPUTS.map((n) => [n, actual.outputs[n], expected.outputs[n]] as const),
      ...TABLE_OUTPUTS.map((n) => [n, actual.tables[n], expected.tables[n]] as const),
    ]) {
      expect(
        cols.map((c) => c.key),
        `columns of ${name}`,
      ).toEqual(want.map((c) => c.key));
      for (const [i, c] of cols.entries()) {
        expect(c.spec, `${name} spec of ${c.key}`).toEqual(want[i].spec);
        expect(c.rows, `${name} rows of ${c.key}`).toEqual(want[i].rows);
      }
    }
  },
);
