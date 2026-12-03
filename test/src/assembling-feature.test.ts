/**
 * End-to-end runs of the assembling-feature cases in ./cases.ts: Samples & Data with the three
 * fixture samples, one profiler block per case, and a Sequence Browser that reads each run's
 * exported aa columns. One project for all cases, so the fixture is uploaded once.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ClonotypeBrowser3BlockPointer } from "@platforma-open/milaboratories.clonotype-browser-3";
import { SamplesAndDataBlockPointer } from "@platforma-open/milaboratories.samples-and-data";
import { uniquePlId } from "@platforma-sdk/model";
import type { ML, RawHelpers } from "@platforma-sdk/test";
import { awaitStableState, blockTest } from "@platforma-sdk/test";
import { BlockPointer as ProfilerBlockPointer } from "this-block";
import manifest from "../fixtures/manifest.json";
import type { ColumnExpectation, SampleName } from "./cases";
import { blockedCases, failingRunCases, runCases } from "./cases";

/** The part of vitest's `expect` the helpers use; blockTest passes its own copy. */
type Matchers = {
  toBe(v: unknown): void;
  toBeDefined(): void;
  toContain(v: unknown): void;
  toBeGreaterThan(n: number): void;
  not: { toContain(v: unknown): void };
};
type Expect = { soft(actual: unknown, message?: string): Matchers };
type Ctx = { rawPrj: ML.Project; ml: ML.MiddleLayer; helpers: RawHelpers; expect: Expect };
type Ref = { __isRef: true; blockId: string; name: string };
type Outputs = Record<string, { ok?: boolean; value?: unknown } | undefined>;

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../assets");
const SAMPLES: SampleName[] = ["full", "partial", "gap"];
const RUN_TIMEOUT = 1_200_000;
const t0 = Date.now();
const step = (msg: string) => console.log(`[e2e ${((Date.now() - t0) / 1000).toFixed(0)}s] ${msg}`);

async function outputs(ctx: Ctx, blockId: string): Promise<Outputs> {
  const state = await awaitStableState(ctx.rawPrj.getBlockState(blockId), 60_000);
  return (state.outputs ?? {}) as Outputs;
}

async function addSamplesAndData(ctx: Ctx): Promise<string> {
  step("add Samples & Data");
  const id = await ctx.rawPrj.addBlock("Samples & Data", SamplesAndDataBlockPointer);
  step("added Samples & Data");
  const sampleIds: Record<string, string> = Object.fromEntries(
    SAMPLES.map((s) => [s, uniquePlId()]),
  );
  const data: Record<string, { R1: unknown; R2: unknown }> = {};
  for (const s of SAMPLES)
    data[sampleIds[s]] = {
      R1: await ctx.helpers.getLocalFileHandle(path.join(ASSETS, `${s}_R1.fastq.gz`)),
      R2: await ctx.helpers.getLocalFileHandle(path.join(ASSETS, `${s}_R2.fastq.gz`)),
    };
  await ctx.rawPrj.mutateBlockStorage(id, {
    operation: "update-block-data",
    value: {
      metadata: [],
      sampleIds: SAMPLES.map((s) => sampleIds[s]),
      sampleLabelColumnLabel: "Sample",
      sampleLabels: Object.fromEntries(SAMPLES.map((s) => [sampleIds[s], s])),
      datasets: [
        {
          id: uniquePlId(),
          label: "Assembling feature fixture",
          content: { type: "Fastq", readIndices: ["R1", "R2"], gzipped: true, data },
        },
      ],
      h5adFilesToPreprocess: [],
      seuratFilesToPreprocess: [],
      suggestedImport: false,
    },
  });
  await ctx.rawPrj.runBlock(id);
  await ctx.helpers.awaitBlockDone(id, 300_000);
  return id;
}

/** Adds a profiler block with the case's settings on top of the shared ones. */
async function addProfiler(ctx: Ctx, label: string, input: Ref, settings: Record<string, unknown>) {
  step(`add ${label}`);
  const id = await ctx.rawPrj.addBlock(label, ProfilerBlockPointer);
  await ctx.rawPrj.mutateBlockStorage(id, {
    operation: "update-block-data",
    value: {
      input,
      chain: "IGHeavy",
      parentInputMode: "fastaSequence",
      parentSequence: `>${manifest.parentId}\n${manifest.parent}\n`,
      tagPattern: "^(R1:*)\\^(R2:*)",
      exportNt: true,
      exportStateMatrix: true,
      exportNtStateMatrix: false,
      filterNonProductive: true,
      imputeGermline: false,
      knownAaMetadataColumns: [],
      knownNtMetadataColumns: [],
      minReadsPerConsensus: 2,
      minUmiQuality: 20,
      runMode: "full",
      stateHeatmapTab: "pooled",
      subtitleLabel: label,
      ...settings,
    },
  });
  return id;
}

async function blockOverview(ctx: Ctx, blockId: string) {
  // The project overview is not stable while other blocks run; the current value is enough here.
  await ctx.rawPrj.overview.refreshState();
  const overview = await ctx.rawPrj.overview.getValue();
  if (!overview) throw new Error("no project overview");
  const block = overview.blocks.find((b) => b.id === blockId);
  if (!block) throw new Error(`block ${blockId} is not in the project`);
  return block;
}

type Column = { label: string; name: string; values: unknown[] };

async function readTable(ctx: Ctx, handle: unknown): Promise<Column[]> {
  const driver = ctx.ml.driverKit.pFrameDriver;
  const spec = await driver.getSpec(handle as never);
  const data = await driver.getData(
    handle as never,
    spec.map((_, i) => i),
  );
  return spec.map((s, i) => ({
    label: (s.spec.annotations?.["pl7.app/label"] as string | undefined) ?? "",
    name: s.spec.name,
    values: Array.from(data[i].data as ArrayLike<unknown>),
  }));
}

/** Per sample label: reads in variants, nt variants, gap-filled pairs (when the column exists). */
async function qcBySample(ctx: Ctx, blockId: string) {
  const out = await outputs(ctx, blockId);
  const handle = (out.qcTable?.value as { fullTableHandle?: unknown } | undefined)?.fullTableHandle;
  if (!handle) throw new Error("no QC table");
  const cols = await readTable(ctx, handle);
  const col = (name: string) => cols.find((c) => c.name === `pl7.app/repertoire/qc/${name}`);
  const labels = cols.find(
    (c) => c.name === "pl7.app/label" && c.values.some((v) => typeof v === "string"),
  )!;
  const n = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
  const result: Record<string, { reads?: number; ntVariants?: number; gapFilled?: number }> = {};
  labels.values.forEach((label, i) => {
    result[label as string] = {
      reads: n(col("totalReads")?.values[i]),
      ntVariants: n(col("ntVariants")?.values[i]),
      gapFilled: n(col("gapFilledReads")?.values[i]),
    };
  });
  return result;
}

/** The run's aa columns, read through the Sequence Browser anchored on it. */
async function aaColumns(ctx: Ctx, browserId: string, profilerId: string): Promise<Column[]> {
  const before = await outputs(ctx, browserId);
  type Option = { primary: { ref: Ref; label: string } };
  const options = (before.datasetOptions?.value ?? []) as Option[];
  const anchor = options.find(
    (o) => o.primary.ref.blockId === profilerId && o.primary.label === "AA Variants",
  );
  if (!anchor) throw new Error(`no AA Variants option for block ${profilerId}`);
  const tableState = {
    pTableParams: {
      defaultFilters: null,
      filters: null,
      hiddenColIds: null,
      sorting: null,
      sourceId: null,
    },
    stateCache: [],
    version: 9,
  };
  await ctx.rawPrj.mutateBlockStorage(browserId, {
    operation: "update-block-data",
    value: {
      annotationSpecUi: { steps: [], title: "" },
      overlapTableState: tableState,
      sampleTableState: tableState,
      statsTableState: tableState,
      sampleExport: { sampleIds: [], type: "samples" },
      settingsOpen: false,
      inputAnchor: JSON.stringify(anchor.primary.ref),
    },
  });
  const after = await outputs(ctx, browserId);
  const handle = (after.overlapTable?.value as { fullTableHandle?: unknown } | undefined)
    ?.fullTableHandle;
  if (!handle) throw new Error("the browser has no table");
  return (await readTable(ctx, handle)).filter((c) => c.label.endsWith(" aa"));
}

function checkColumns(ctx: Ctx, id: string, cols: Column[], want: ColumnExpectation) {
  const labels = cols.map((c) => c.label);
  const main = cols.find((c) => c.name === "pl7.app/sequence" && c.label === want.main);
  ctx.expect
    .soft(main, `${id}: main sequence '${want.main}' in ${labels.join(", ")}`)
    .toBeDefined();
  for (const l of want.present) ctx.expect.soft(labels, `${id}: has '${l}'`).toContain(l);
  for (const l of want.absent) ctx.expect.soft(labels, `${id}: lacks '${l}'`).not.toContain(l);
  for (const [label, rule] of Object.entries(want.letterCase ?? {})) {
    const values = (cols.find((c) => c.label === label)?.values ?? []).filter(
      (v): v is string => typeof v === "string" && v.length > 0,
    );
    ctx.expect.soft(values.length, `${id}: '${label}' has values`).toBeGreaterThan(0);
    for (const v of values) {
      const ok =
        rule === "lower"
          ? v === v.toLowerCase()
          : rule === "upper"
            ? v === v.toUpperCase()
            : v !== v.toLowerCase() && v !== v.toUpperCase();
      ctx.expect.soft(ok, `${id}: '${label}' should be ${rule} case: ${v}`).toBe(true);
    }
  }
}

blockTest(
  "assembling feature: every case on the fixture",
  { timeout: 3_600_000 },
  async ({ rawPrj, ml, helpers, expect }) => {
    const ctx: Ctx = { rawPrj, ml, helpers, expect };
    const sndId = await addSamplesAndData(ctx);

    // The profiler's input option for the fixture dataset, read the way the UI reads it.
    step("add probe profiler");
    const probe = await rawPrj.addBlock("probe", ProfilerBlockPointer);
    step("added probe");
    const options = ((await outputs(ctx, probe)).inputOptions?.value ?? []) as { ref: Ref }[];
    const input = options.find((o) => o.ref.blockId === sndId)?.ref;
    expect(input, "the profiler offers the fixture dataset").toBeDefined();
    await rawPrj.deleteBlock(probe);

    const runs = new Map<string, string>();
    for (const c of [...runCases, ...failingRunCases])
      runs.set(c.id, await addProfiler(ctx, `${c.id} ${c.title}`, input!, c.settings));
    const blocked = new Map<string, string>();
    for (const c of blockedCases)
      blocked.set(c.id, await addProfiler(ctx, `${c.id} ${c.title}`, input!, c.settings));
    const browserId = await rawPrj.addBlock("Sequence Browser", ClonotypeBrowser3BlockPointer);

    // Settings that must not run.
    for (const c of blockedCases) {
      const b = await blockOverview(ctx, blocked.get(c.id)!);
      expect.soft(b.inputsValid, `${c.id} ${c.title}: run is blocked`).toBe(false);
    }

    for (const id of runs.values()) await rawPrj.runBlock(id);

    for (const c of failingRunCases) {
      await helpers.awaitBlockDone(runs.get(c.id)!, {
        timeout: RUN_TIMEOUT,
        ignoreBlockError: true,
      });
      const b = await blockOverview(ctx, runs.get(c.id)!);
      expect.soft(b.outputsError ?? "", `${c.id} ${c.title}: error`).toContain(c.error);
    }

    for (const c of runCases) {
      const id = runs.get(c.id)!;
      await helpers.awaitBlockDone(id, RUN_TIMEOUT);
      const qc = await qcBySample(ctx, id);
      step(
        `${c.id}: ${SAMPLES.map((s) => `${s} ${qc[s]?.reads ?? 0} reads / ${qc[s]?.ntVariants ?? 0} variants${qc[s]?.gapFilled !== undefined ? ` / ${qc[s]?.gapFilled} gap-filled` : ""}`).join("; ")}`,
      );
      for (const s of SAMPLES) {
        const want = c.expect[s];
        const got = qc[s] ?? {};
        expect.soft(got.reads ?? 0, `${c.id} ${s}: reads in variants`).toBe(want.reads);
        expect.soft(got.ntVariants ?? 0, `${c.id} ${s}: nt variants`).toBe(want.ntVariants);
        if (want.gapFilled !== undefined)
          // No `?? 0` here: an expected count also says the column is there.
          expect.soft(got.gapFilled, `${c.id} ${s}: gap-filled pairs`).toBe(want.gapFilled);
      }
      const cols = await aaColumns(ctx, browserId, id);
      step(`${c.id} columns: ${cols.map((col) => col.label).join(", ")}`);
      checkColumns(ctx, c.id, cols, c.columns);
    }
  },
);
