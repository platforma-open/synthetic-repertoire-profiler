# @platforma-open/milaboratories.synthetic-repertoire-profiler.kind

## 1.6.0

### Minor Changes

- 4911cc9: New "Assembling feature" setting for VDJ runs, like Amplicon Alignment's. Variants are built from a range of FR/CDR regions, for example CDR1:FR4. The regions outside it are set to the parent, and reads do not need to cover them. With "Impute non-covered parts from germline", those regions and the whole sequence are also shown as "Imputed" columns, with the parent's letters in lowercase. The QC table shows how many reads were completed this way.

  A "Custom (advanced)" choice takes the feature in MiXCR syntax, for example `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End`. Read pairs whose mates do not overlap are joined across an unread window between the pieces, filled from the parent; the QC table shows these as "Gap-Filled Reads".

## 1.5.0

### Minor Changes

- 850b2c8: New "Search both strands" option next to the tag pattern. It matches reads in either orientation, so Nanopore amplicon reads that arrive reverse-complemented are no longer dropped at parse.

  The Alignments bar now shows reads that did not match the tag pattern as "No tag pattern match", so reads lost at parse are visible on the main table and in the sample report. Runs with a UMI keep the old bar.

## 1.4.0

### Minor Changes

- 9dd5566: Take the run mode from a project template. A block made from a template always started on a full run, so a pipeline could not be tried out on a part of the reads without switching the block by hand. The kind now carries `runMode` and `limitInput`: a template may ask for a preview with a read limit, and a project exported as a template keeps the mode it had.

## 1.3.0

### Minor Changes

- 6414658: Keep the input dataset in a project template. A project made from a template came with Amplicon Profiling on "Select dataset", so it could not run until the dataset was picked by hand in every block. The kind now carries `input`, a reference to the upstream dataset, and the block made from a template points at the dataset the original project used.

## 1.2.0

### Minor Changes

- aa6b5c4: Add scFv support. Tag regions with a chain, auto-detect FR/CDR per chain, or pick the scFv scheme and paste the linker. Add a per-region "Ignore mutations" option for linkers and other noise regions. Per-chain sequence columns carry `pl7.app/vdj/chain`, and whole-VH/VL sequences are exported. Downstream blocks read the new column shape.

## 1.1.1

### Patch Changes

- 59fca0c: - Mutation Distribution: x-axis labels are now actually tilted 45°, in new and existing projects. The earlier change set a setting the bar chart ignores.

## 1.1.0

### Minor Changes

- 5082630: Mark non-productive variants and optionally remove them.

  - Every nt and aa variant has a Productive column (`pl7.app/vdj/sequence/productive`, "true" / "false", a discrete filter), the same column the MiXCR blocks export. A variant is non-productive when mitool calls it frame-shifted or its translation carries a stop codon.
  - New setting "Remove non-productive variants", on for new blocks and off for existing projects. When on, these variants leave the variant tables, abundances, linkers, known-set overlay, state matrices and histograms, and read fractions are recomputed over the variants that remain.
  - QC Report: new Stop-Codon Variants, Reads and Reads (%) columns (and UMIs on a UMI run). They count from the unfiltered output, like the frame-shift columns.
  - Block kind: `filterNonProductive` is a new init param.

## 1.0.11

### Patch Changes

- 318ff63: Import and export the region annotation as a JSON file

  The Region annotation section now has a file input and an export button. Export
  writes the whole annotation — every configured parent, its scheme, its regions
  and their sub-regions — to `region-annotation.json`. Import reads such a file
  back and replaces the annotation with it.

  The file is the same list the kind already carries as the `parentRegions`
  init-param, and it is read by the same parser, so an annotation exported here
  can be pasted straight into a block template.

  A file with two entries for the same parent is now refused, by the import and by a
  block template alike. Before, the editor showed the first entry and the run used the
  last, with nothing saying they differed.

  The editor also warns when a configured parent id matches no sequence in the
  current parent FASTA. Those regions still reach the run, but no editor row shows
  them — which happens after importing an annotation written for different parent
  ids, or after replacing the FASTA under an annotation already in place.

## 1.0.10

### Patch Changes

- b1bedd5: - Variants over the amino-acid mutation limit are now removed from the results, not kept unlinked. Read and UMI fractions renormalise over what is left.
  - Separate checkboxes for the AA and NT state matrices. "Export nucleotide-level results" no longer controls the NT matrix.
  - Fixed VDJ auto-detect rejecting valid light-chain parents: the J half scored just below the inference threshold.
  - Removed the repeated percentage from the right of the Progress column.

## 1.0.9

### Patch Changes

- 7ee3c1b: Allow to set memory for heavy ptabler steps

## 1.0.8

### Patch Changes

- 7667cbd: Allow to set memory for heavy ptabler steps

## 1.0.7

### Patch Changes

- 5f17180: Performance improvements: Deduplication, threads support, allow to disable state matrix export.

## 1.0.6

### Patch Changes

- 61157db: New Advanced Setting: **Min variant reads**

  Discards a variant supported by fewer than this many reads. Off by default, so an existing project keeps every variant it kept before.

  The gate removes the low-count tail of sequencing and PCR errors directly. The existing **Min variant quality** reaches that tail only indirectly: quality accumulates over the reads supporting a variant, so a thin variant tends to fail it — but the threshold is a Phred value, and it tightens as the parent gets longer. On a long parent the quality gate can take real variants with the errors. A read count does not have that problem.

  The setting applies at mitool's assemble step (`-Massemble.minVariantReads`), before mutation calling. A variant cut here never reaches translation, the state matrix, or the known-set assignment.

  The gate counts reads, not molecules. On a UMI run the count is read support after consensus, so PCR duplicates still contribute.

  The assemble report names the gate whenever it is armed and gives the variants and the reads it dropped, so a large drop is never a mystery.

  The QC Report table carries the same drop in three new columns: **Low-Coverage Variants**, **Low-Coverage Reads** and **Low-Coverage Reads (%)**. They matter because every other number in that table is computed over the variants that survived — the alignment chart can read 100% while the gate quietly removes two thirds of the reads a step later. The percentage is taken over the reads entering assembly, not over the QC row's own read total, which is post-gate.

  Requires mitool with `assemble.minVariantReads`, pinned in this release.

## 1.0.5

### Patch Changes

- 7fc1a76: Expose the frame-shift guard in Advanced Settings — a new "Frame Shift" group with
  the guard's mode and its amino-acid threshold.

  Both settings were fixed at mitool's defaults before this change: AA mismatch mode
  at a threshold of 10. That is still the default, and leaving either field empty
  keeps it.

  **Frame shift mode** picks how a variant is judged to have lost its reading frame.
  Both modes first check whether the frame is actually broken, so a variant whose
  insertions and deletions cancel to a multiple of three is never flagged, however
  many substitutions it carries — a randomized library is safe under either. Triplet
  stops at that check. AA mismatch adds one rescue step: a frame-broken variant whose
  protein still lands close to the parent is kept, which is what a small indel near
  the end of the sequence produces.

  **Max AA mismatches** is how far that protein may sit from the parent before the
  variant is discarded. Only variants that already broke the frame are tested, so
  raising it never admits more substitutions. Triplet ignores the field, and the
  panel disables it in that mode. The count is absolute rather than a fraction, so it
  is worth reviewing when parents are much longer or shorter than a few tens of
  residues.

## 1.0.4

### Patch Changes

- cb87c08: New Advanced Setting: **Substitutions only**

  Keeps only variants whose differences from the parent are substitutions. Off by default.

  A read is dropped at alignment if it carries an insertion or a deletion, so no indel-bearing variant is ever built and neither the nucleotide nor the amino-acid export can contain one. This is the control a designed library or a mutational scan needs: the existing mutation-load filters count all edit operations together, so no setting of them admits a heavy substitution load while still rejecting indels.

  The rejection is visible in two places. The Alignments chart gains an **Indels present** band alongside the other alignment-failure reasons, and the QC table gains **NT Indel Reads** with its percentage.

  Two effects to expect when the setting is on. A read whose indel is only a sequencing error is dropped as well, so its variant loses that read support — on noisy data this can be a large share. And the frame-shift counts fall to near zero, because those reads are now removed before variants are built and are counted among the alignment outcomes instead.

  Requires mitool 2.3.1-162-main, pinned in this release.

  Fix: upgrading a project from block 1.2.8 to 1.2.9 broke the block with `Service or input field not found stepLogs`

  1.2.9 renamed the workflow's `logs` output to `stepLogs`. A project computed under 1.2.8 has outputs carrying `logs` and no `stepLogs`, and the model resolved the new name with the throwing form — which failed the whole model render, not just the logs view, leaving the upgraded block unusable.

  The two outputs that read that field now tolerate its absence, so an upgraded project opens normally. The Logs and Progress views are empty until the run completes, which the upgrade already requires.

## 1.0.3

### Patch Changes

- 63078d4: Support UMI (molecular barcode) libraries

  A tag pattern carrying a UMI used to be refused outright. It now drives a molecule-level
  analysis: between `parse` and `repertoire analyze` the workflow runs mitool's
  `refine-tags` → `sort` → `consensus`, so each molecule contributes one consensus read
  instead of every PCR duplicate contributing its own.

  Abundance is then reported in molecules. `uniqueMoleculeCount` and its fraction land per
  sample and per variant at both the nucleotide and amino-acid level, with cross-sample
  totals, a known-set equivalent, and a molecule-weighted QC table led by reads-per-molecule.
  On such a run molecules are the primary, anchored abundance and read counts become
  secondary. A run without a UMI is unchanged throughout — no molecule column is emitted at
  all.

  Two settings appear under the pattern that creates the need for them, both required once a
  UMI is declared: reads a molecule needs before it yields a consensus, and the quality below
  which a barcode is discarded. A pattern the run gate would refuse now reports its reason on
  the pattern field itself, so a mistyped pattern shows up before a run rather than during
  one. Two UMI halves stay two grouping keys — the pair identifies the molecule, without
  being concatenated.

  The Progress column now names the pre-processing step a sample is in rather than sitting at
  "Queued" until the last command. The sample panel's Logs view carries one log per command,
  picked by step, so a failure in barcode correction or consensus has something to read. It
  replaces the separate Reports tab: a step's report text was already printed into its log,
  so the two tabs showed the same numbers under overlapping step lists.

  Requires mitool 2.3.1-155-main, which fills the per-variant molecule count.

## 1.0.2

### Patch Changes

- 6406b12: Let the user edit the region list in the VDJ scheme

  The VDJ scheme locked the region list to FR1, CDR1, FR2, CDR2, FR3, CDR3, FR4 and allowed
  only the lengths to be edited. An engineered V-domain does not always fit that layout: a
  grafted insert sits between two canonical regions, or in place of one. Such a parent had to fall back to the custom scheme, which drops the VDJ modality
  from the whole run.

  The VDJ scheme now seeds from those seven names but lets the user add, remove and rename
  regions, the same as the custom scheme. A "Reset to FR1–FR4" button reseeds the
  conventional partition. Switching schemes still clears the list, unchanged.

  Also fixes the amino-acid preview. A region was marked in-frame from its own length alone,
  so once an earlier region shifted the frame the editor showed a translation read at the
  wrong offset. It now applies the workflow's rule — both ends on a codon boundary — and
  warns per parent which regions will have no amino-acid columns.

  Requires a mitool release carrying the matching validator change (MILAB-6853); mitool
  rejected a non-canonical VDJ region list too.

## 1.0.1

### Patch Changes

- c872b9d: Add the mandatory kind component and upgrade the SDK

  block-tools 2.14 makes a `kind/` package a mandatory fourth block component
  alongside model, workflow and ui. The kind carries the block's identity and its
  init-params contract — what a creator or a project template supplies to seed a
  new instance.

  This block's contract is the run recipe: the tag pattern, the parent (reference)
  setup and its region schemes, the export toggles, the mutation and quality gates,
  and the per-process resource overrides. Uploaded files, the known-set column
  mappings derived from them, and view state stay out of it.

  The model now declares its kind (`new DataModelBuilder({ kind })`,
  `BlockModelV3.create({ dataModel, kind })`), consumes the contract in `init`, and
  projects the same fields back out through the newly mandatory
  `.templateParams(...)`.

  Catalog bump: model / ui-vue 1.81 -> 1.82, test 1.82.4, block-tools 2.14.3,
  tengo-builder 4.0.23, package-builder 3.15.0, ts-builder 1.7.0. CI moves to
  node 22.x.
