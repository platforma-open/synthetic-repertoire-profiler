import { describe, expect, test } from "vitest";
import type { ParentRegionConfig, RegionDef } from "./index";
import {
  assemblingFeatureApplies,
  assemblingFeatureIssue,
  assemblingFeatureLabel,
  buildParentRegionsJson,
} from "./index";
import type { RegionSpan } from "./assemblingFeature";
import {
  coverageByParent,
  customAssemblingFeatureError,
  requestedAssemblingFeature,
  resolveCoverage,
} from "./assemblingFeature";
import shared from "./assemblingFeature.cases.json";

const vdjRegions = (names = ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4"]): RegionDef[] =>
  names.map((name) => ({ name, length: 3 }));

const vdj = (parentId: string, regions = vdjRegions()): ParentRegionConfig => ({
  parentId,
  scheme: "vdj",
  completeFeatureName: "VDJRegion",
  regions,
});

describe("assemblingFeatureApplies", () => {
  test.for([
    { name: "whole-dataset auto-detect", auto: true, configs: undefined, expected: true },
    { name: "manual vdj parents", auto: false, configs: [vdj("P1"), vdj("P2")], expected: true },
    { name: "no regions at all", auto: false, configs: [], expected: false },
    {
      name: "a custom parent",
      auto: false,
      configs: [vdj("P1"), { parentId: "P2", scheme: "custom", regions: vdjRegions() }],
      expected: false,
    },
    {
      name: "an scFv parent",
      auto: false,
      configs: [{ parentId: "P1", scheme: "scfv", regions: [] }],
      expected: false,
    },
    {
      name: "a per-domain auto-detect region",
      auto: false,
      configs: [vdj("P1", [{ name: "VH", length: 9, autoDetect: true }])],
      expected: false,
    },
  ] as const)("$name → $expected", ({ auto, configs, expected }) => {
    expect(assemblingFeatureApplies(auto, configs as ParentRegionConfig[] | undefined)).toBe(
      expected,
    );
  });
});

describe("labels", () => {
  test("labels", () => {
    expect(assemblingFeatureLabel("Full")).toBe("Full sequence");
    expect(assemblingFeatureLabel("CDR3:CDR3")).toBe("CDR3");
    expect(assemblingFeatureLabel("FR2:CDR3")).toBe("FR2:CDR3");
    expect(assemblingFeatureLabel("Custom")).toBe("Custom (advanced)");
  });
});

// The same cases run in the python assemble step's tests, so both resolve a feature alike.
type SharedCase = {
  name: string;
  regions: keyof typeof shared.regions;
  length: number;
  feature: string;
  imputed?: string[];
  windows?: [number, number][];
  error?: string;
};

describe("resolveCoverage (shared cases)", () => {
  test.for(shared.cases as SharedCase[])("$name", (c) => {
    const regions = shared.regions[c.regions] as RegionSpan[];
    const run = () => resolveCoverage(c.feature, regions, c.length);
    if (c.error !== undefined) {
      expect(run).toThrow(c.error);
      return;
    }
    expect(run()).toEqual({ imputed: c.imputed, windows: c.windows });
  });
});

describe("coverageByParent", () => {
  test("a parent without a named end of the range is refused, naming the parent", () => {
    const renamed = vdjRegions(["FR1", "H1", "FR2", "CDR2", "FR3", "CDR3", "FR4"]);
    expect(() => coverageByParent([vdj("P1", renamed)], "CDR1:FR4")).toThrow(
      /Parent P1: .*no region named CDR1/,
    );
  });

  test("the part of the parent past the last region is left to the run", () => {
    // Regions cover 21 nt, the parent is 24: the trailing 3 nt are outside every region.
    const cov = coverageByParent([vdj("P1")], "CDR1Begin:FR4End", new Map([["P1", 24]]));
    expect(cov.get("P1")).toEqual({ imputed: ["FR1"], windows: [] });
  });

  test("a point past the last region is accepted when the parent length is unknown", () => {
    const cov = coverageByParent([vdj("P1")], "FR1Begin:FR4End(+3)");
    expect(cov.get("P1")).toEqual({ imputed: [], windows: [] });
  });
});

describe("buildParentRegionsJson with an assembling feature", () => {
  const overlay = (configs: ParentRegionConfig[], feature: string) =>
    JSON.parse(buildParentRegionsJson(configs, undefined, coverageByParent(configs, feature))!)
      .parents.P1;

  test("marks the imputed regions and nothing else", () => {
    const p = overlay([vdj("P1")], "CDR1:FR4");
    expect(
      p.regions
        .filter((r: { imputed?: boolean }) => r.imputed)
        .map((r: { name: string }) => r.name),
    ).toEqual(["FR1"]);
    expect(p.regions.find((r: { name: string }) => r.name === "CDR1")).toEqual({
      name: "CDR1",
      begin: 3,
      end: 6,
    });
    expect(p.imputedWindows).toBeUndefined();
  });

  test("writes unread windows", () => {
    const p = overlay([vdj("P1")], "CDR1Begin:FR3Begin(+1),FR3Begin(+2):CDR3End");
    expect(p.imputedWindows).toEqual([{ begin: 13, end: 14 }]);
    expect(
      p.regions
        .filter((r: { imputed?: boolean }) => r.imputed)
        .map((r: { name: string }) => r.name),
    ).toEqual(["FR1", "FR4"]);
  });

  test("an ignored region outside the range becomes imputed, not both", () => {
    const configs = [
      vdj("P1", [{ name: "FR1", length: 3, ignored: true }, ...vdjRegions().slice(1)]),
    ];
    expect(overlay(configs, "CDR1:FR4").regions[0]).toEqual({
      name: "FR1",
      begin: 0,
      end: 3,
      imputed: true,
    });
  });

  test("without an assembling feature the overlay is unchanged", () => {
    const configs = [vdj("P1")];
    expect(buildParentRegionsJson(configs, undefined, coverageByParent(configs, "Full"))).toBe(
      buildParentRegionsJson(configs),
    );
  });
});

describe("requestedAssemblingFeature", () => {
  test("Full, as a preset or typed as custom text, is a Full run", () => {
    expect(requestedAssemblingFeature("Full", undefined)).toBeUndefined();
    expect(requestedAssemblingFeature("Custom", " Full ")).toBeUndefined();
  });
  test("a preset or custom text passes through without spaces", () => {
    expect(requestedAssemblingFeature("CDR1:FR4", "ignored")).toBe("CDR1:FR4");
    expect(requestedAssemblingFeature("Custom", "CDR1Begin : FR4End")).toBe("CDR1Begin:FR4End");
  });
});

describe("customAssemblingFeatureError", () => {
  test("an empty text asks for one", () => {
    expect(customAssemblingFeatureError(undefined, false)).toMatch(/Enter/);
    expect(customAssemblingFeatureError("  ", true)).toMatch(/Enter/);
  });

  test("syntax errors are reported", () => {
    expect(customAssemblingFeatureError("CDR1Begin-FR4End", false)).toMatch(/cannot read/);
  });

  test("germline auto-detect takes only FR1..FR4 names", () => {
    expect(customAssemblingFeatureError("CDR1Begin:KnotEnd", true)).toMatch(/KnotEnd/);
    expect(customAssemblingFeatureError("CDR1Begin:KnotEnd", false)).toBeUndefined();
    expect(
      customAssemblingFeatureError("CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End", true),
    ).toBeUndefined();
  });
});

describe("assemblingFeatureIssue", () => {
  const manual = (
    feature: string,
    extra: Partial<Parameters<typeof assemblingFeatureIssue>[0]> = {},
  ) =>
    assemblingFeatureIssue({
      assemblingFeature: "Custom",
      customAssemblingFeature: feature,
      vdjAutoDetect: false,
      parentRegions: [vdj("P1")],
      parentInputMode: "fastaSequence",
      parentSequence: "",
      ...extra,
    });

  test("a manual scheme reports an error found against the drawn regions", () => {
    expect(manual("CDR1Begin:FR3End,FR2Begin:CDR3End")).toMatch(/Parent P1: .*overlap/);
  });

  test("a preset is checked too: a renamed region is reported", () => {
    const renamed = vdjRegions(["FR1", "H1", "FR2", "CDR2", "FR3", "CDR3", "FR4"]);
    expect(
      manual("", { assemblingFeature: "CDR1:FR4", parentRegions: [vdj("P1", renamed)] }),
    ).toMatch(/no region named CDR1/);
  });

  test("the pasted parent's length bounds the offsets", () => {
    // The drawn regions cover 21 nt; the pasted parent has 24.
    expect(manual("CDR1Begin:FR4End(+3)", { parentSequence: `>P1\n${"A".repeat(22)}\n` })).toMatch(
      /outside/,
    );
    expect(
      manual("CDR1Begin:FR4End(+3)", { parentSequence: `>P1\n${"A".repeat(24)}\n` }),
    ).toBeUndefined();
  });

  test("auto-detect and Full are not resolved here", () => {
    expect(manual("CDR1Begin:FR3End,FR2Begin:CDR3End", { vdjAutoDetect: true })).toBeUndefined();
    expect(manual("", { assemblingFeature: "Full" })).toBeUndefined();
  });
});

describe("ignored sub-regions", () => {
  // FR3 (12..15) carries an ignored graft child at 13..14.
  const graft = vdjRegions().map((r) =>
    r.name === "FR3"
      ? {
          ...r,
          children: [
            { name: "FR3a", length: 1 },
            { name: "Graft", length: 1, ignored: true },
            { name: "FR3b", length: 1 },
          ],
        }
      : r,
  );

  test("a window may not cut one", () => {
    expect(() =>
      coverageByParent([vdj("P1", graft)], "CDR1Begin:FR3Begin(+1),FR3Begin(+2):FR4End"),
    ).toThrow(/cuts the ignored region Graft/);
  });

  test("inside an imputed region it is written without the ignored flag", () => {
    const configs = [vdj("P1", graft)];
    const p = JSON.parse(
      buildParentRegionsJson(configs, undefined, coverageByParent(configs, "FR1Begin:CDR2End"))!,
    ).parents.P1;
    const fr3 = p.regions.find((r: { name: string }) => r.name === "FR3");
    expect(fr3.imputed).toBe(true);
    expect(fr3.children.some((c: { ignored?: boolean }) => c.ignored)).toBe(false);
  });
});
