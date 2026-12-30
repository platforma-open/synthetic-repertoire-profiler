/**
 * The parent check on a live backend: what the prerun reports for parents that VDJ auto-detect
 * can and cannot annotate, and that a reported parent blocks the run.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SamplesAndDataBlockPointer } from "@platforma-open/milaboratories.samples-and-data";
import type { ParentCheck } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import { uniquePlId } from "@platforma-sdk/model";
import type { ML } from "@platforma-sdk/test";
import { blockTest } from "@platforma-sdk/test";
import { BlockPointer as ProfilerBlockPointer } from "this-block";
import manifest from "../fixtures/manifest.json";

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../assets");
const GOOD = manifest.parent;
const LINKER = "GGTGGCGGTGGCTCGGGCGGTGGTGGGTCG";
// Not an antibody, but with a CDR3-like motif, so only the germline inference can reject it.
const NOT_VDJ =
  "ATGAAACATGATGAACCGATT".repeat(13) + "TGTGCTCGTGATTATGCTGCTGCTTTTGATTATTGGGGTAAAGGT";
const fasta = (...parents: [string, string][]) => parents.map(([n, s]) => `>${n}\n${s}\n`).join("");
const scfv = (parentId: string) => ({
  vdjAutoDetect: false,
  parentRegions: [
    {
      parentId,
      scheme: "scfv",
      linker: LINKER,
      regions: [
        { name: "VH", length: 0, chain: "IGHeavy" },
        { name: "VL", length: 0, chain: "IGLight" },
      ],
    },
  ],
});

type Settings = Record<string, unknown>;

const base: Settings = {
  parentInputMode: "fastaSequence",
  vdjAutoDetect: true,
  tagPattern: "^(R1:*)\\^(R2:*)",
  assemblingFeature: "Full",
  exportNt: false,
  exportStateMatrix: false,
  exportNtStateMatrix: false,
  filterNonProductive: true,
  imputeGermline: false,
  knownAaMetadataColumns: [],
  knownNtMetadataColumns: [],
  runMode: "full",
  stateHeatmapTab: "pooled",
};

const setData = (prj: ML.Project, id: string, value: Settings) =>
  prj.mutateBlockStorage(id, { operation: "update-block-data", value });

/** The check's answer for the settings of block [id], a block that had no answer before. */
async function parentCheck(prj: ML.Project, id: string): Promise<ParentCheck> {
  const state = prj.getBlockState(id);
  for (let i = 0; i < 180; i++) {
    await state.refreshState();
    const outputs = (await state.getValue())?.outputs as
      | Record<string, { ok: boolean; value?: unknown; errors?: unknown }>
      | undefined;
    const check = outputs?.parentCheck;
    if (check?.ok === false) throw new Error(`parent check: ${JSON.stringify(check.errors)}`);
    if (check?.value !== undefined) return check.value as ParentCheck;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("no parent check after 3 minutes");
}

async function overviewOf(prj: ML.Project, id: string) {
  await prj.overview.refreshState();
  return (await prj.overview.getValue())!.blocks.find((b) => b.id === id)!;
}

blockTest(
  "parent check: reports the parents auto-detect cannot annotate, and blocks the run",
  { timeout: 900_000 },
  async ({ rawPrj, helpers, tmpFolder, expect }) => {
    const snd = await rawPrj.addBlock("Samples & Data", SamplesAndDataBlockPointer);
    const sampleId = uniquePlId();
    const reads = async (mate: string) =>
      helpers.getLocalFileHandle(path.join(ASSETS, `full_${mate}.fastq.gz`));
    await setData(rawPrj, snd, {
      metadata: [],
      sampleIds: [sampleId],
      sampleLabelColumnLabel: "Sample",
      sampleLabels: { [sampleId]: "full" },
      datasets: [
        {
          id: uniquePlId(),
          label: "Parent check fixture",
          content: {
            type: "Fastq",
            readIndices: ["R1", "R2"],
            gzipped: true,
            data: { [sampleId]: { R1: await reads("R1"), R2: await reads("R2") } },
          },
        },
      ],
      h5adFilesToPreprocess: [],
      seuratFilesToPreprocess: [],
      suggestedImport: false,
    });
    await rawPrj.runBlock(snd);
    await helpers.awaitBlockDone(snd, 300_000);

    const fastaPath = path.join(tmpFolder, "parents.fasta");
    await writeFile(fastaPath, fasta(["good", GOOD], ["dup", GOOD], ["dup", GOOD]));
    const cases: Record<string, { settings: Settings; failing: [string, string | undefined][] }> = {
      // repseqio cuts gene names at `|`.
      pipeInName: {
        settings: { parentSequence: `\n${fasta(["sp|P1*01/x", GOOD])}` },
        failing: [],
      },
      twoFail: {
        settings: {
          parentSequence: fasta(["good", GOOD], ["short", GOOD.slice(0, 90)], ["other", NOT_VDJ]),
        },
        failing: [
          ["short", undefined],
          ["other", undefined],
        ],
      },
      // Nothing is left for repseqio to annotate, and the report still comes.
      allFail: {
        settings: { parentSequence: fasta(["short", GOOD.slice(0, 90)]) },
        failing: [["short", undefined]],
      },
      scfvDomain: {
        settings: { parentSequence: fasta(["s1", GOOD + LINKER + NOT_VDJ]), ...scfv("s1") },
        failing: [["s1", "VL"]],
      },
      uploaded: {
        settings: {
          parentInputMode: "fastaFile",
          parentFileHandle: await helpers.getLocalFileHandle(fastaPath),
        },
        failing: [["dup", undefined]],
      },
    };

    const probe = await rawPrj.addBlock("probe", ProfilerBlockPointer);
    const probeState = await rawPrj.getBlockState(probe).awaitStableValue();
    const options = probeState.outputs?.inputOptions as
      | { value?: { ref: { blockId: string } }[] }
      | undefined;
    const input = options?.value?.find((o) => o.ref.blockId === snd)?.ref;
    expect(input).toBeDefined();

    const ids: Record<string, string> = {};
    for (const [name, c] of Object.entries(cases)) {
      ids[name] = await rawPrj.addBlock(name, ProfilerBlockPointer);
      await setData(rawPrj, ids[name], { ...base, input, ...c.settings });
    }

    for (const [name, c] of Object.entries(cases)) {
      const check = await parentCheck(rawPrj, ids[name]);
      expect
        .soft(
          check.failures.map((f) => [f.parentId, f.domain]),
          `${name}: ${JSON.stringify(check.failures)}`,
        )
        .toEqual(c.failing);

      const open = await overviewOf(rawPrj, ids[name]);
      expect.soft(open.inputsValid, `${name}: can run before the result is stored`).toBe(true);
      // What an open window does: it waits for the result, then stores it.
      await setData(rawPrj, ids[name], {
        ...base,
        input,
        ...c.settings,
        parentCheckAwaited: check.key,
      });
      const waiting = await overviewOf(rawPrj, ids[name]);
      expect.soft(waiting.inputsValid, `${name}: held while a window waits`).toBe(false);
      await setData(rawPrj, ids[name], { ...base, input, ...c.settings, parentCheck: check });
      const checked = await overviewOf(rawPrj, ids[name]);
      expect.soft(checked.inputsValid, `${name}: can run after`).toBe(c.failing.length === 0);
    }

    await rawPrj.runBlock(ids.pipeInName);
    await helpers.awaitBlockDone(ids.pipeInName, 600_000);
    const done = await overviewOf(rawPrj, ids.pipeInName);
    expect(done.outputsError).toBeUndefined();
    expect(done.calculationStatus).toBe("Done");
  },
);
