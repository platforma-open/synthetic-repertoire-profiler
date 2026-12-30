# Block Tests

End-to-end runs of the block on a live backend. There are three suites, and none is part of
`pnpm test` or CI:

- **Golden tests** (`src/golden.test.ts`, `pnpm test:golden`, about 30 minutes). Each scenario
  stores every exported column's spec and sorted rows, and the block's frame and table outputs, in
  `assets/golden/<scenario>.json.gz`. A run must match its golden exactly. They catch any change,
  but they cannot tell a right result from a wrong one: review a golden before committing it.
- **Assembling-feature tests** (`src/assembling-feature.test.ts`, `pnpm test:e2e`, about 4
  minutes). Each case in `src/cases.ts` states its expected reads, variants and columns, so these
  check what the results mean. They cover the general case (a whole V-domain, germline auto-detect)
  and every way the assembling feature changes a run.
- **Parent check test** (`src/parent-check.test.ts`, also `pnpm test:e2e`, about 5 minutes). Checks
  which parents the prerun reports as impossible to annotate, and that a reported parent blocks the
  run.

## Run

Build the block for local use first:

```bash
pnpm build:dev-local
```

Set `PL_ADDRESS`, `PL_TEST_USER` and `PL_TEST_PASSWORD` for the backend, then, in this folder:

```bash
pnpm test:golden
```

```bash
pnpm test:e2e
```

A scenario without a golden writes one and fails, so the new file gets reviewed.
`UPDATE_GOLDEN=1 pnpm test:golden` rewrites every golden; review the diff of the unzipped files.

### Before mitool supports the assembling feature

A backend installs the pinned mitool on first use, in a folder whose name it chooses, and it reuses
results across projects. So the dev jar must be in place before any run with the fixtures:

1. Start a fresh backend.
2. Run any profiler job on other inputs (for example a golden fixture sample with the parents
   renamed), so the backend installs mitool.
3. Replace `packages/installed/milaboratories/software/milaboratories/mitool/<version>.<id>/mitool.jar`
   under the backend's data folder with the dev build.
4. Run the tests.

## Assembling-Feature Goldens

Three golden scenarios give the golden parents (219 nt) a heavy-chain VDJ scheme: FR1 30, CDR1 24,
FR2 45, CDR2 30, FR3 60, CDR3 15, FR4 15. They pin the specs of the new columns. Every golden read
pair covers the whole parent, so the partial-read and gap-filled counters are 0 here; the
assembling-feature tests check those.

| Scenario                   | Feature                                      | What the golden shows                                                                                                                                                    |
| -------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `assembling-cdr1-fr4`      | `CDR1:FR4`, imputation on                    | main `CDR1:FR4 aa`; `p1_m5` (FR1) joins its parent; `Imputed Heavy FR1` and `Imputed VDJRegion` columns with FR1 in lowercase                                            |
| `assembling-fr1-cdr3`      | `FR1:CDR3`, imputation off                   | main `FR1:CDR3 aa`; `p2_m70` (FR4) joins its parent; no FR4 column and no Imputed columns                                                                                |
| `assembling-custom-window` | `FR1Begin:FR2Begin(+3),FR2Begin(+12):FR4End` | an unread window at nt 57–66 holds `m20`, so `p1_m20` and `p2_m20` join their parents; main `Imputed VDJRegion aa` with codons 19–21 in lowercase; gap-filled QC columns |

## Last Run

2026-12-03, local backend 4.1.1 with the dev mitool from branch `MILAB-7352_mapper-max-cluster-indels`
(the mapper commits plus the assembling feature):

- `pnpm test:golden`: all 39 runs matched their goldens, the forced K and C runs included. After
  the last change, which touches only runs with an assembling feature, the 6 assembling runs
  (`-t assembling`) matched again.
- `pnpm test:e2e`: every case below passed with exactly the expected numbers.

## Assembling-Feature Fixture

`fixtures/generate.py` writes the reads and `fixtures/manifest.json`; the tests read the manifest.
Run it again only to change the fixture: the output is deterministic.

- **Parent:** one heavy-chain V-domain, 345 nt. Auto-detect splits it into FR1 `[0,75)`,
  CDR1 `[75,99)`, FR2 `[99,150)`, CDR2 `[150,174)`, FR3 `[174,285)`, CDR3 `[285,315)`,
  FR4 `[315,345)`.
- **Variants:** in every sample, 100 read pairs: the parent (40), a substitution in FR1 at nt 51
  (20), in FR3 at nt 231 (10), and in CDR3 at nt 300 (30). Each substitution changes the amino acid.
  Every base is Q40.

| Sample  | R1         | R2          | Reads                                    |
| ------- | ---------- | ----------- | ---------------------------------------- |
| full    | `[0,200)`  | `[140,345)` | mates overlap and cover the whole parent |
| partial | `[40,200)` | `[140,345)` | start inside FR1                         |
| gap     | `[20,196)` | `[199,345)` | mates never meet: a 3 nt gap inside FR3  |

## Cases That Run

"Reads / variants" is the reads in variants and the distinct nt variants, per sample.

| #   | Settings                                                   | full                  | partial               | gap                     | Columns                                                                                                |
| --- | ---------------------------------------------------------- | --------------------- | --------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------ |
| U1  | Full, auto-detect (the general case)                       | 100 / 4               | 0 / 0                 | 0 / 0                   | main `VDJRegion aa`, all uppercase; no Imputed columns                                                 |
| U2  | CDR1:FR4, imputation on                                    | 100 / 3               | 100 / 3               | 0 / 0                   | main `CDR1:FR4 aa`; `Imputed FR1 aa` all lowercase; `Imputed VDJRegion aa` mixed case; no plain FR1    |
| U3  | CDR1:FR4, imputation off                                   | 100 / 3               | 100 / 3               | 0 / 0                   | main `CDR1:FR4 aa`; no FR1 column and no Imputed columns                                               |
| U4  | CDR1:FR4 on a manual VDJ scheme                            | 100 / 3               | 100 / 3               | 0 / 0                   | as U2, with region labels `Heavy …` (a manual scheme sets the chain)                                   |
| U5  | Custom `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End`     | 100 / 3, gap-filled 0 | 100 / 3, gap-filled 0 | 100 / 3, gap-filled 100 | main `Imputed VDJRegion aa`; `Imputed FR1/FR4 aa` lowercase; `Imputed FR3 aa` mixed case; no plain FR3 |
| U6  | Custom `FR1Begin:FR4End`, manual scheme                    | 100 / 4, gap-filled 0 | 0 / 0, gap-filled 0   | 0 / 0, gap-filled 0     | as U1, with `Heavy …` labels; the feature's QC counters are reported                                   |
| U7  | Custom text `Full`, auto-detect                            | 100 / 4               | 0 / 0                 | 0 / 0                   | as U1                                                                                                  |
| U8  | Custom `FR1Begin(+20):FR4End`, auto-detect                 | 100 / 4               | 0 / 0                 | 0 / 0                   | main `Assembled sequence aa`, uppercase and never empty; `Imputed FR1 aa` mixed case                   |
| U9  | CDR1:CDR2, auto-detect                                     | 100 / 1, gap-filled 0 | 100 / 1, gap-filled 0 | 100 / 1, gap-filled 100 | main `CDR1:CDR2 aa`; no FR1 or CDR3 column                                                             |
| U10 | Custom `CDR1Begin:CDR3End(+15)`, manual scheme without FR4 | 100 / 3, gap-filled 0 | 100 / 3, gap-filled 0 | 0 / 0, gap-filled 0     | main `Assembled sequence aa`; `Imputed Heavy FR1 aa` lowercase; no FR4 column                          |

Why these numbers:

- Under CDR1:FR4 the FR1 substitution is filled from the parent, so its 20 reads join the parent's
  40 and only 3 variants remain. FR1 need not be read, so the partial sample aligns too.
- The gap sample aligns only when its 3 nt gap lies in an unread window (U5). Then every pair is
  joined across the window.
- In U5 the window is nt 190–203, inside FR3. The FR3 substitution at 231 is outside it and is kept.
- In U8 the read span starts at nt 20, inside codon 6. mitool writes no aa for a span that is off
  codon borders, so the block takes the codons whose last base is read: the uppercase letters of
  the imputed aa sequence.
- In U6 and U10 the parent past the last drawn region is never required: the run resolves the
  feature against the real parent length and fills that part from the parent. In U10 the regions
  stop at nt 315 and the feature ends at nt 330, a point the model cannot check against an uploaded
  parent, so it accepts it.
- In U9 the feature has no gap, but mitool joins mates across any imputed positions. So the
  gap-filled counter is reported in every run that imputes, shown by default only for a gapped
  feature.

## Cases That Fail

| #   | Settings                                         | Expected                                                                                                                                                 |
| --- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Custom `…FR3Begin(+29):FR3End(+40)`, auto-detect | the run stops with "reaches past the next region border": `FR3End(+40)` lands in FR4, not CDR3, so the coordinates disagree with what the names declared |

## Settings That Must Not Run

The block reports invalid inputs and does not start.

| #   | Settings                                                  | Message in the settings panel                   |
| --- | --------------------------------------------------------- | ----------------------------------------------- |
| B1  | Custom, no text                                           | Enter a custom assembling feature.              |
| B2  | Custom `CDR1Begin-FR4End`                                 | cannot read "CDR1Begin-FR4End"                  |
| B3  | Custom `CDR1Begin:KnotEnd`, auto-detect                   | with germline auto-detect, points name FR1..FR4 |
| B4  | Custom `CDR1Begin:FR3End,FR2Begin:CDR3End`, manual scheme | pieces … overlap                                |

## Not Covered

scFv runs (the assembling feature does not apply there; model unit tests cover it), UMI patterns,
a parent from a FASTA file, Preview mode, and known-set matching with an assembling feature.
Agreement with MiXCR is checked outside this repository, on the same kind of cases.
