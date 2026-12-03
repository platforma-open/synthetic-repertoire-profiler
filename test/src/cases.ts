/**
 * Assembling-feature cases: what each one sets, and what it must produce on the three fixture
 * samples. The fixture is described in ../fixtures/generate.py and ../fixtures/manifest.json;
 * README.md has the same cases as a table.
 *
 * Every sample has 100 read pairs in four variants: the parent (40), a substitution in FR1 at nt 51
 * (20), one in FR3 at nt 231 (10) and one in CDR3 at nt 300 (30).
 */
import manifest from "../fixtures/manifest.json";

export type SampleName = "full" | "partial" | "gap";

/** Per sample: reads in variants, distinct nt variants, and gap-filled read pairs (when reported). */
export type SampleExpectation = { reads: number; ntVariants: number; gapFilled?: number };

export type ColumnExpectation = {
  /** Label of the main (whole-variant) aa sequence column. */
  main: string;
  /** Labels that must be present among the aa columns. */
  present: string[];
  /** Labels that must be absent. */
  absent: string[];
  /** Column label → letter-case rule every value must meet. */
  letterCase?: Record<string, "lower" | "upper" | "mixed">;
};

export type RunCase = {
  id: string;
  title: string;
  description: string;
  settings: Record<string, unknown>;
  expect: Record<SampleName, SampleExpectation>;
  columns: ColumnExpectation;
};

export type FailingRunCase = {
  id: string;
  title: string;
  description: string;
  settings: Record<string, unknown>;
  /** Text the run's error must contain. */
  error: string;
};

export type BlockedCase = {
  id: string;
  title: string;
  description: string;
  settings: Record<string, unknown>;
};

/** A manual VDJ region scheme drawn with the parent's real borders. */
export const manualScheme = {
  vdjAutoDetect: false,
  parentRegions: [
    {
      parentId: manifest.parentId,
      scheme: "vdj",
      completeFeatureName: "VDJRegion",
      chain: "IGHeavy",
      regions: manifest.regions.map((r) => ({ name: r.name, length: r.end - r.begin })),
    },
  ],
};

/** The manual scheme without FR4: the regions stop at nt 315, and the last 30 nt are in none. */
export const manualSchemeWithoutFr4 = {
  vdjAutoDetect: false,
  parentRegions: [
    {
      ...manualScheme.parentRegions[0],
      regions: manualScheme.parentRegions[0].regions.filter((r) => r.name !== "FR4"),
    },
  ],
};

const none = { reads: 0, ntVariants: 0 };
const fourVariants = { reads: 100, ntVariants: 4 };
// The FR1 substitution is masked to the parent, so its 20 reads join the parent's 40.
const fr1Masked = { reads: 100, ntVariants: 3 };

export const GAP_FEATURE = "CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End";

export const runCases: RunCase[] = [
  {
    id: "U1",
    title: "Full sequence, germline auto-detect",
    description:
      "The general case. Reads must cover the whole parent, so only the full sample aligns, and all " +
      "four variants are kept. No Imputed columns.",
    settings: { vdjAutoDetect: true, assemblingFeature: "Full" },
    expect: { full: fourVariants, partial: none, gap: none },
    columns: {
      main: "VDJRegion aa",
      present: ["FR1 aa", "CDR3 aa"],
      absent: ["Imputed FR1 aa", "Imputed VDJRegion aa"],
      letterCase: { "VDJRegion aa": "upper" },
    },
  },
  {
    id: "U2",
    title: "CDR1:FR4 with imputation",
    description:
      "FR1 is filled from the parent and need not be read, so the partial sample aligns too. The FR1 " +
      "substitution is masked. The main sequence is the read span; FR1 and the whole are Imputed " +
      "columns, with the parent's letters in lowercase.",
    settings: { vdjAutoDetect: true, assemblingFeature: "CDR1:FR4", imputeGermline: true },
    expect: {
      full: { ...fr1Masked, gapFilled: 0 },
      partial: { ...fr1Masked, gapFilled: 0 },
      gap: { ...none, gapFilled: 0 },
    },
    columns: {
      main: "CDR1:FR4 aa",
      present: ["Imputed FR1 aa", "Imputed VDJRegion aa", "CDR1 aa"],
      absent: ["FR1 aa", "VDJRegion aa"],
      letterCase: {
        "Imputed FR1 aa": "lower",
        "Imputed VDJRegion aa": "mixed",
        "CDR1:FR4 aa": "upper",
      },
    },
  },
  {
    id: "U3",
    title: "CDR1:FR4 without imputation",
    description: "The same variants as U2, but FR1 has no column and there are no Imputed columns.",
    settings: { vdjAutoDetect: true, assemblingFeature: "CDR1:FR4", imputeGermline: false },
    expect: { full: fr1Masked, partial: fr1Masked, gap: none },
    columns: {
      main: "CDR1:FR4 aa",
      present: ["CDR1 aa"],
      absent: ["FR1 aa", "Imputed FR1 aa", "Imputed VDJRegion aa"],
    },
  },
  {
    id: "U4",
    title: "CDR1:FR4 on a manual VDJ scheme",
    description:
      "U2 with the regions drawn by hand instead of auto-detected: the same variants and columns. " +
      "A manual scheme carries the chain, so region labels start with 'Heavy'.",
    settings: { ...manualScheme, assemblingFeature: "CDR1:FR4", imputeGermline: true },
    expect: { full: fr1Masked, partial: fr1Masked, gap: none },
    columns: {
      main: "CDR1:FR4 aa",
      present: ["Imputed Heavy FR1 aa", "Imputed VDJRegion aa"],
      absent: ["Heavy FR1 aa"],
      letterCase: { "Imputed Heavy FR1 aa": "lower" },
    },
  },
  {
    id: "U5",
    title: "Custom feature with a window inside FR3",
    description:
      "Two pieces leave nt 190-203 unread. Mates that do not meet are joined across it, so the gap " +
      "sample aligns in full and every pair is gap-filled. FR1 and FR4 are imputed, FR3 is split. " +
      "The main sequence is the imputed whole.",
    settings: {
      vdjAutoDetect: true,
      assemblingFeature: "Custom",
      customAssemblingFeature: GAP_FEATURE,
    },
    expect: {
      full: { ...fr1Masked, gapFilled: 0 },
      partial: { ...fr1Masked, gapFilled: 0 },
      gap: { ...fr1Masked, gapFilled: 100 },
    },
    columns: {
      main: "Imputed VDJRegion aa",
      present: ["Imputed FR1 aa", "Imputed FR3 aa", "Imputed FR4 aa", "CDR3 aa"],
      absent: [`${GAP_FEATURE} aa`, "FR3 aa"],
      letterCase: {
        "Imputed FR1 aa": "lower",
        "Imputed FR3 aa": "mixed",
        "Imputed FR4 aa": "lower",
      },
    },
  },
  {
    id: "U6",
    title: "Custom feature that leaves no region, manual scheme",
    description:
      "FR1Begin:FR4End covers every region, so the variants and columns are those of U1. A " +
      "feature is still set, so the partial and gap-filled counters are reported.",
    settings: {
      ...manualScheme,
      assemblingFeature: "Custom",
      customAssemblingFeature: "FR1Begin:FR4End",
    },
    expect: {
      full: { ...fourVariants, gapFilled: 0 },
      partial: { ...none, gapFilled: 0 },
      gap: { ...none, gapFilled: 0 },
    },
    columns: {
      main: "VDJRegion aa",
      present: ["Heavy FR1 aa"],
      absent: ["Imputed Heavy FR1 aa", "Imputed VDJRegion aa"],
    },
  },
  {
    id: "U7",
    title: "Custom text Full, germline auto-detect",
    description: "Full typed as custom text is the Full preset: the same result and columns as U1.",
    settings: { vdjAutoDetect: true, assemblingFeature: "Custom", customAssemblingFeature: "Full" },
    expect: { full: fourVariants, partial: none, gap: none },
    columns: {
      main: "VDJRegion aa",
      present: ["FR1 aa"],
      absent: ["Imputed FR1 aa", "Imputed VDJRegion aa"],
    },
  },
  {
    id: "U8",
    title: "Custom feature that starts inside a codon",
    description:
      "FR1Begin(+20) starts the read span at nt 20, inside codon 6. The main aa sequence is the " +
      "codons whose last base is read, so it starts at codon 6 and is never empty. The partial " +
      "sample starts at nt 40 and does not align.",
    settings: {
      vdjAutoDetect: true,
      assemblingFeature: "Custom",
      customAssemblingFeature: "FR1Begin(+20):FR4End",
    },
    expect: {
      full: { ...fourVariants, gapFilled: 0 },
      partial: { ...none, gapFilled: 0 },
      gap: { ...none, gapFilled: 0 },
    },
    columns: {
      main: "Assembled sequence aa",
      present: ["Imputed FR1 aa", "Imputed VDJRegion aa"],
      absent: ["FR1 aa"],
      letterCase: { "Assembled sequence aa": "upper", "Imputed FR1 aa": "mixed" },
    },
  },
  {
    id: "U9",
    title: "CDR1:CDR2, a gap inside an imputed region",
    description:
      "FR1, FR3, CDR3 and FR4 are imputed, and R1 covers CDR1 to CDR2 in every sample. In the gap " +
      "sample R2 lies wholly in the imputed part and the 3 nt gap is imputed, so mitool joins every " +
      "pair across it and reports them gap-filled, though the feature itself has no gap. All three " +
      "substitutions are masked, so only the parent is left.",
    settings: { vdjAutoDetect: true, assemblingFeature: "CDR1:CDR2" },
    expect: {
      full: { reads: 100, ntVariants: 1, gapFilled: 0 },
      partial: { reads: 100, ntVariants: 1, gapFilled: 0 },
      gap: { reads: 100, ntVariants: 1, gapFilled: 100 },
    },
    columns: {
      main: "CDR1:CDR2 aa",
      present: ["CDR1 aa", "CDR2 aa"],
      absent: ["FR1 aa", "CDR3 aa", "Imputed FR1 aa"],
      letterCase: { "CDR1:CDR2 aa": "upper" },
    },
  },
  {
    id: "U10",
    title: "A point past the last drawn region, manual scheme",
    description:
      "The regions stop at the end of CDR3 (nt 315), and the parent goes on to nt 345. The " +
      "feature ends at CDR3End(+15), inside the part with no region. The model accepts the " +
      "point, and the run leaves nt 330-345 to the parent. FR1 is imputed.",
    settings: {
      ...manualSchemeWithoutFr4,
      assemblingFeature: "Custom",
      customAssemblingFeature: "CDR1Begin:CDR3End(+15)",
    },
    expect: {
      full: { ...fr1Masked, gapFilled: 0 },
      partial: { ...fr1Masked, gapFilled: 0 },
      gap: { ...none, gapFilled: 0 },
    },
    columns: {
      main: "Assembled sequence aa",
      present: ["Imputed Heavy FR1 aa", "Heavy CDR3 aa"],
      absent: ["Heavy FR1 aa", "Heavy FR4 aa", "Imputed Heavy FR4 aa"],
      letterCase: { "Assembled sequence aa": "upper", "Imputed Heavy FR1 aa": "lower" },
    },
  },
];

export const failingRunCases: FailingRunCase[] = [
  {
    id: "F1",
    title: "Offset past a region border, germline auto-detect",
    description:
      "FR3End(+40) lands in FR4, not CDR3. The workflow declares columns from the names before the " +
      "run; the assemble step finds that the coordinates disagree and stops the run.",
    settings: {
      vdjAutoDetect: true,
      assemblingFeature: "Custom",
      customAssemblingFeature: "CDR1Begin:FR3Begin(+16),FR3Begin(+29):FR3End(+40)",
    },
    error: "reaches past the next region border",
  },
];

export const blockedCases: BlockedCase[] = [
  {
    id: "B1",
    title: "Custom with no text",
    description: "The run is blocked: 'Enter a custom assembling feature.'",
    settings: { vdjAutoDetect: true, assemblingFeature: "Custom", customAssemblingFeature: "" },
  },
  {
    id: "B2",
    title: "Custom text that cannot be read",
    description: "The run is blocked: 'cannot read \"CDR1Begin-FR4End\"'.",
    settings: {
      vdjAutoDetect: true,
      assemblingFeature: "Custom",
      customAssemblingFeature: "CDR1Begin-FR4End",
    },
  },
  {
    id: "B3",
    title: "A region auto-detect does not have",
    description: "The run is blocked: with germline auto-detect, points name FR1..FR4.",
    settings: {
      vdjAutoDetect: true,
      assemblingFeature: "Custom",
      customAssemblingFeature: "CDR1Begin:KnotEnd",
    },
  },
  {
    id: "B4",
    title: "Overlapping pieces on a manual scheme",
    description: "The run is blocked: the pieces overlap once resolved against the drawn regions.",
    settings: {
      ...manualScheme,
      assemblingFeature: "Custom",
      customAssemblingFeature: "CDR1Begin:FR3End,FR2Begin:CDR3End",
    },
  },
];
