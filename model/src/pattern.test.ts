import { describe, expect, test } from "vitest";
import { tagPatternError } from "./index";
import { parsePattern } from "./pattern";

describe("anchors inside the insert capture", () => {
  test("a primer inside the capture is kept as the insert prefix", () => {
    const p = parsePattern("^*(R1:CTTGTAAGGCCAGCG*)\\^*(R2:CCAGACATCCATCGT*)")!;
    expect(p.r1).toMatchObject({
      insertName: "R1",
      insertPrefix: "CTTGTAAGGCCAGCG",
      leftAnchor: "",
    });
    expect(p.r2).toMatchObject({ insertName: "R2", insertPrefix: "CCAGACATCCATCGT" });
    expect(tagPatternError("^*(R1:CTTGTAAGGCCAGCG*)\\^*(R2:CCAGACATCCATCGT*)")).toBeUndefined();
  });

  test("a suffix and a fixed length are read too", () => {
    const p = parsePattern("^(R1:ACGTN{20}TTGA)")!;
    expect(p.r1).toMatchObject({ insertPrefix: "ACGT", insertLength: 20, insertSuffix: "TTGA" });
  });

  test("an anchor outside the capture is still the trimmed anchor", () => {
    const p = parsePattern("^*CTTG(R1:*)")!;
    expect(p.r1).toMatchObject({ leftAnchor: "CTTG", insertPrefix: "" });
  });

  test("a non-DNA letter inside the capture is refused", () => {
    expect(tagPatternError("^(R1:ACGTX*)")).toMatch(/DNA letters/);
  });
});
