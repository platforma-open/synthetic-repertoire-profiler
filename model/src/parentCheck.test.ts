import type { ParentRegionConfig } from "@platforma-open/milaboratories.synthetic-repertoire-profiler.kind";
import type { ImportFileHandle } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import type { BlockData, ParentFailure } from "./index";
import {
  dataModel,
  isParentCheckPending,
  parentCheckFailures,
  parentCheckIssue,
  parentCheckRequest,
  parentFastaIssue,
} from "./index";
import { templateParams } from "./params";

const LINKER = "GGTGGCGGTGGCTCG";
const VH = "ACT".repeat(20);
const VL = "CAT".repeat(20);

const withData = (patch: Partial<BlockData>): BlockData => ({
  ...dataModel.getDefaultData().data,
  parentInputMode: "fastaSequence",
  parentSequence: `>p1\n${VH}\n`,
  parentRegions: undefined,
  vdjAutoDetect: true,
  ...patch,
});

const scfv = (patch: Partial<ParentRegionConfig> = {}): ParentRegionConfig => ({
  parentId: "p1",
  scheme: "scfv",
  linker: LINKER,
  regions: [
    { name: "VH", length: 0, chain: "IGHeavy" },
    { name: "VL", length: 0, chain: "IGLight" },
  ],
  ...patch,
});

describe("parentFastaIssue", () => {
  test.each([
    ["nothing pasted yet", ""],
    ["one parent", ">p1 description\nACGT\nACGT\n"],
    ["lowercase, ambiguity codes and spaces", ">p1\nacg tnn\nNNKRYSWMBDHV\n"],
    ["a blank first line", "\n>p1\nACGT\n"],
    ["Windows line ends", ">p1\r\nACGT\r\n>p2\r\nACGT\r\n"],
    ["an id with a pipe", ">p|1*01/x\nACGT"],
  ])("accepts %s", (_, text) => {
    expect(parentFastaIssue(text)).toBeUndefined();
  });

  test.each([
    ["no header", "ACGT", /header line/],
    ["a header without a name", "> \nACGT", /no name/],
    ["a repeated id", ">p1 a\nACGT\n>p1 b\nACGA", /More than one parent is named p1/],
    ["an empty sequence", ">p1\n>p2\nACGT", /p1 has no sequence/],
    ["a protein", ">p1\nEVQL", /p1 is not a nucleotide sequence: it contains E, L, Q/],
  ])("reports %s", (_, text, message) => {
    expect(parentFastaIssue(text)).toMatch(message);
  });
});

describe("parentCheckRequest", () => {
  test("whole parents: the pasted text, no scheme", () => {
    const request = parentCheckRequest(withData({}));
    expect(request?.parentSequence).toBe(`>p1\n${VH}\n`);
    expect(request?.autoRegionScheme).toBeUndefined();
  });

  test("an uploaded file is keyed by its handle", () => {
    const upload = (name: string) =>
      withData({ parentInputMode: "fastaFile", parentFileHandle: name as ImportFileHandle });
    const a = parentCheckRequest(upload("index://a"));
    expect(a).toBeDefined();
    expect(a?.parentSequence).toBeUndefined();
    expect(a?.key).not.toBe(parentCheckRequest(upload("index://b"))?.key);
  });

  test("an scFv parent asks for its two domains", () => {
    const request = parentCheckRequest(
      withData({
        vdjAutoDetect: false,
        parentSequence: `>p1\n${VH}${LINKER}${VL}\n`,
        parentRegions: [scfv()],
      }),
    );
    const regions = JSON.parse(request!.autoRegionScheme!).parents.p1.regions;
    expect(regions.map((r: { autoDetect?: boolean }) => r.autoDetect ?? false)).toEqual([
      true,
      false,
      true,
    ]);
  });

  test.each<[string, Partial<BlockData>]>([
    ["auto-detect is off", { vdjAutoDetect: false }],
    ["no parent is pasted", { parentSequence: " \n" }],
    ["no file is uploaded", { parentInputMode: "fastaFile", parentFileHandle: undefined }],
    ["the FASTA has an error", { parentSequence: ">p1\nEVQL" }],
    [
      "the scFv settings have an error",
      { vdjAutoDetect: false, parentRegions: [scfv({ linker: undefined })] },
    ],
  ])("nothing to check when %s", (_, patch) => {
    expect(parentCheckRequest(withData(patch))).toBeUndefined();
  });
});

describe("parentCheckFailures", () => {
  const failures = [{ parentId: "p1", message: "no CDR3." }];
  const checked = (data: BlockData): BlockData => ({
    ...data,
    parentCheck: { key: parentCheckRequest(data)!.key, failures },
  });

  test("no result yet does not block", () => {
    expect(parentCheckFailures(withData({}))).toEqual([]);
  });

  test("a result for the current parents blocks", () => {
    expect(parentCheckFailures(checked(withData({})))).toEqual(failures);
  });

  test("a result for earlier settings does not", () => {
    const data = checked(withData({}));
    expect(parentCheckFailures({ ...data, parentSequence: ">p1\nACGT" })).toEqual([]);
    expect(parentCheckFailures({ ...data, vdjAutoDetect: false })).toEqual([]);
  });

  test("settings that need no check ignore a stored result without a key", () => {
    const data = withData({ vdjAutoDetect: false });
    expect(parentCheckFailures({ ...data, parentCheck: { key: "", failures } })).toEqual([]);
  });

  test("a template does not carry the result", () => {
    expect(JSON.stringify(templateParams(checked(withData({}))))).not.toContain("no CDR3");
  });
});

describe("isParentCheckPending", () => {
  const awaited = (data: BlockData): BlockData => ({
    ...data,
    parentCheckAwaited: parentCheckRequest(data)!.key,
  });

  test("a block no window has opened is not held", () => {
    expect(isParentCheckPending(withData({}))).toBe(false);
  });

  test("an awaited check holds the run until its result arrives", () => {
    const data = awaited(withData({}));
    expect(isParentCheckPending(data)).toBe(true);
    const parentCheck = { key: data.parentCheckAwaited!, failures: [] };
    expect(isParentCheckPending({ ...data, parentCheck })).toBe(false);
  });

  test("the result of earlier parents does not end the wait", () => {
    const data = awaited(withData({}));
    expect(isParentCheckPending({ ...data, parentCheck: { key: "old", failures: [] } })).toBe(true);
  });

  test("a wait for earlier settings does not hold", () => {
    const data = awaited(withData({}));
    expect(isParentCheckPending({ ...data, parentSequence: ">p1\nACGT" })).toBe(false);
    expect(isParentCheckPending({ ...data, vdjAutoDetect: false })).toBe(false);
  });

  test("a template does not carry the wait", () => {
    expect(templateParams(awaited(withData({})))).not.toHaveProperty("parentCheckAwaited");
  });
});

describe("parentCheckIssue", () => {
  const issue = (failures: ParentFailure[]) => {
    const data = withData({});
    return parentCheckIssue({
      ...data,
      parentCheck: { key: parentCheckRequest(data)!.key, failures },
    });
  };

  test("nothing failed", () => {
    expect(issue([])).toBeUndefined();
    expect(parentCheckIssue(withData({}))).toBeUndefined();
  });

  test("one failing parent", () => {
    expect(issue([{ parentId: "p1", message: "no CDR3 found" }])).toBe(
      'There is a problem with a parent sequence. "p1": no CDR3 found. ' +
        "Correct the sequences, or set their VDJ regions manually.",
    );
  });

  test("names each parent and domain with its reason", () => {
    expect(
      issue([
        { parentId: "p1", message: "no CDR3 found" },
        { parentId: "p2", domain: "VL", message: "the name is used more than once" },
        { message: "a header has no name" },
      ]),
    ).toBe(
      'There are problems with the parent sequences. "p1": no CDR3 found. ' +
        '"p2", VL: the name is used more than once. FASTA: a header has no name. ' +
        "Correct the sequences, or set their VDJ regions manually.",
    );
  });

  test("counts the parents past the third", () => {
    const failures = ["a", "b", "c", "d", "e"].map((parentId) => ({ parentId, message: "m" }));
    expect(issue(failures)).toContain('"a": m. "b": m. "c": m. And 2 more. Correct');
  });
});
