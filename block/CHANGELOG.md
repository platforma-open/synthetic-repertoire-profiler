# @platforma-open/milaboratories.synthetic-repertoire-profiler.block

## 1.11.2

### Patch Changes

- 44fb9f6: Filter heatmap metadata columns by alphabet

## 1.11.1

### Patch Changes

- a123574: Allow user to select between AA and NT state heatmap

## 1.11.0

### Patch Changes

- 1b365bc: Declare `applyParams`, so the block's params can be written onto an existing block: the run settings are replaced, while uploaded files, known-set mappings and table and graph states are kept.
- 0190bcd: Update the block SDK to 1.97.

## 1.10.1

### Patch Changes

- 42a6885: Update workflow SDK

## 1.10.0

### Minor Changes

- 4911cc9: New "Assembling feature" setting for VDJ runs, like Amplicon Alignment's. Variants are built from a range of FR/CDR regions, for example CDR1:FR4. The regions outside it are set to the parent, and reads do not need to cover them. With "Impute non-covered parts from germline", those regions and the whole sequence are also shown as "Imputed" columns, with the parent's letters in lowercase. The QC table shows how many reads were completed this way.

  A "Custom (advanced)" choice takes the feature in MiXCR syntax, for example `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End`. Read pairs whose mates do not overlap are joined across an unread window between the pieces, filled from the parent; the QC table shows these as "Gap-Filled Reads".

### Patch Changes

- 4911cc9: The tag pattern accepts an anchor inside the read capture, for example `^*(R1:CTTGTAAGGCCAGCG*)`. The anchor is matched but stays in the read, which matters when a primer overlaps the parent.

## 1.9.2

### Patch Changes

- 16466b0: - Lower the memory request of the per-sample analysis step.

## 1.9.1

### Patch Changes

- e8fa782: - Runs with thousands of samples need less memory and run in fewer, smaller jobs.
  - Memory requests scale with the input size and the sample count.
  - Small bug fixes and improvements.

## 1.9.0

### Minor Changes

- 850b2c8: New "Search both strands" option next to the tag pattern. It matches reads in either orientation, so Nanopore amplicon reads that arrive reverse-complemented are no longer dropped at parse.

  The Alignments bar now shows reads that did not match the tag pattern as "No tag pattern match", so reads lost at parse are visible on the main table and in the sample report. Runs with a UMI keep the old bar.

## 1.8.2

### Patch Changes

- f452af7: Residue Composition heatmaps (pooled and per sample) keep their legend pinned while the chart is scrolled.

## 1.8.1

### Patch Changes

- f654e2e: Residue Composition heatmaps (pooled and per sample) keep their axes and annotations pinned while the chart is scrolled.

## 1.8.0

### Minor Changes

- e246add: Per-sample residue composition. The Residue Composition page gets two tabs: "All samples" shows the pooled map as before, and "Per sample" shows one map per sample, one per row, with sample metadata available to filter and facet by. Each sample's composition is computed in that sample's own job, and the pooled map is now the sum of these, so it no longer reads the merged state matrix. The pooled values and the exported state matrix are unchanged. SDK and graph-maker updated.

## 1.7.3

## 1.7.2

## 1.7.1

### Patch Changes

- 5925a19: Update software version

## 1.7.0

### Minor Changes

- aa6b5c4: Add scFv support. Tag regions with a chain, auto-detect FR/CDR per chain, or pick the scFv scheme and paste the linker. Add a per-region "Ignore mutations" option for linkers and other noise regions. Per-chain sequence columns carry `pl7.app/vdj/chain`, and whole-VH/VL sequences are exported. Downstream blocks read the new column shape.

## 1.6.5

## 1.6.4

## 1.6.3

### Patch Changes

- 74c5bd3: Update RepSeq.IO, MiTool to the versions with the rebuilt Docker images. The old images trust the compromised eMudhra intermediate CAs.

## 1.6.2

### Patch Changes

- 59fca0c: - Mutation Distribution: x-axis labels are now actually tilted 45°, in new and existing projects. The earlier change set a setting the bar chart ignores.

## 1.6.1

### Patch Changes

- bfb0fb6: Release every package through npm trusted publishing (OIDC) so each package's trusted publisher is used before it expires.

## 1.6.0

### Minor Changes

- 5082630: Mark non-productive variants and optionally remove them.

  - Every nt and aa variant has a Productive column (`pl7.app/vdj/sequence/productive`, "true" / "false", a discrete filter), the same column the MiXCR blocks export. A variant is non-productive when mitool calls it frame-shifted or its translation carries a stop codon.
  - New setting "Remove non-productive variants", on for new blocks and off for existing projects. When on, these variants leave the variant tables, abundances, linkers, known-set overlay, state matrices and histograms, and read fractions are recomputed over the variants that remain.
  - QC Report: new Stop-Codon Variants, Reads and Reads (%) columns (and UMIs on a UMI run). They count from the unfiltered output, like the frame-shift columns.
  - Block kind: `filterNonProductive` is a new init param.

## 1.5.0

### Minor Changes

- 47365b0: Size each step from its input and keep per-sample results for reruns.

  - Per-sample mitool steps: parse and sort get a flat 8 GiB, refine-tags and consensus get max(8, 4 + 4 x input GiB), repertoire analyze gets max(8, 4 + 9 x input GiB). Every mitool step gets 8 CPUs instead of 4. The Advanced Settings overrides still replace the rule.
  - Cross-sample aggregation: the variant, linker and known-set aggregates, the state-matrix dedup and merge, and the composition heat map use ptabler's input-size rule (4 GiB + 10 x input, no upper limit) with a 16 GiB floor, on the heavy queue. They no longer take a fixed 64, 48, 32 or 16 GiB. "Memory for aggregation" now applies only on a backend that cannot report input sizes, where it raises the flat 16 GiB grant, as in mixcr-clonotyping.
  - Per-sample results, including their imports, are kept for 48 hours instead of 30 minutes, so a rerun within that time reuses them.
  - Every command the block runs has a name (for example "mitool repertoire analyze"), so job statistics and error messages show which step it was.
  - Mutation Distribution: x-axis labels are tilted 45°, in new and existing projects.
  - SDK: workflow-tengo 6.15.0.

## 1.4.5

### Patch Changes

- af31d84: Show inline errors on region, sub-region and full sequence name fields, and on region and sub-region length fields, when a value blocks the run, including a name repeated within a parent ("Names must be unique."). A region list longer than a pasted parent sequence now blocks Run, and its alert is shown as an error.

## 1.4.4

### Patch Changes

- 8036848: Region annotation editor: switching the scheme no longer clears the regions. Reset to FR1–FR4 and Import now ask before they delete regions the user entered.

## 1.4.3

### Patch Changes

- 53d5634: QC report and known-variant tables no longer fail with "Invalid sorting column" when a saved sort names a column the table no longer has (e.g. the sample name column after switching the input dataset). The stale sort is dropped instead.

## 1.4.2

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

## 1.4.1

### Patch Changes

- 4c23fdb: Update SDK: PlAgDataTable no longer recreates its grid in an endless loop

## 1.4.0

### Minor Changes

- b0e4202: Residue Composition: pick the parent with graph-maker tabs instead of a custom dropdown

  The page used its own `PlDropdown` in the chart's settings slot and preset a parent
  filter from it. The parent axis now also goes into the chart's "Tab by" basket, so
  graph-maker draws the tab bar, picks the first parent itself and persists the choice
  in the saved graph state. The dropdown and the parent enumeration behind it are gone.

  The axis stays in "X group" as well. The region band and the parent-residue track are
  keyed on `[parentId, position]`, and graph-maker only offers an X annotation when
  every axis of it maps to X or X group — moving the parent out would report both
  tracks inconsistent and blank the chart.

  A `v9` data migration resets `graphStateStateHeatmap`. A saved state keeps whatever
  sits in a basket the new defaults no longer name, so an old project would carry a
  parent filter that fights the new tab.

## 1.3.4

### Patch Changes

- 8ac99f0: Fix "Synonymous nt variants" (`pl7.app/ntVariantCount`) reporting one sample's count

  The column carried mitool's per-sample `ntVariantCount` through the cross-sample
  aggregation with `.first()`, so it published whichever sample came first instead of a
  dataset-wide count. It is now recounted as the distinct nt variants encoding each aa
  variant across all samples — the same set the `ntToAa` linker already holds.

## 1.3.3

### Patch Changes

- b1bedd5: - Variants over the amino-acid mutation limit are now removed from the results, not kept unlinked. Read and UMI fractions renormalise over what is left.
  - Separate checkboxes for the AA and NT state matrices. "Export nucleotide-level results" no longer controls the NT matrix.
  - Fixed VDJ auto-detect rejecting valid light-chain parents: the J half scored just below the inference threshold.
  - Removed the repeated percentage from the right of the Progress column.

## 1.3.2

### Patch Changes

- 7ee3c1b: Allow to set memory for heavy ptabler steps

## 1.3.1

### Patch Changes

- 5f17180: Performance improvements: Deduplication, threads support, allow to disable state matrix export.

## 1.3.0

### Minor Changes

- 4462420: Add a "Export state matrix" setting, and stop re-running mitool on every run.

  **New setting — Export state matrix (Advanced Settings, on by default).** The state matrix
  records which residue each variant carries at every position of the parent sequence. It holds one
  entry per variant per position, so it grows with library size and can dominate a run on a very
  large repertoire. Turning it off skips the per-sample chunking, the cross-sample dedup and the
  exported state columns, and hides the Residue Composition page that reads it. Existing projects
  migrate with the setting on, so their behaviour is unchanged.

  **Deduplication.** `mitool parse` and `mitool repertoire analyze` re-ran on every run, including
  runs with no settings change, because neither the exec results nor the per-sample iterations were
  retained. Both now carry an explicit cache, so an unchanged rerun recovers instead of recomputing.

  **Workflow structure.** `parse`, the UMI chain and everything after parse are now separate
  subtemplates, each memoized on the values it actually reads. Changing an analyze or export setting
  no longer re-parses every sample. Per-process CPU and RAM ride as meta inputs, so changing them no
  longer invalidates cached results.

  **State matrix sizing.** The state-matrix chunking moved into its own ptabler workflow, separate
  from the per-sample abundance, histogram and QC tables, so the dense matrix no longer sets the
  resource budget for all of them.

  **mitool 2.3.1-169-main**, and `repertoire analyze` now runs with `--threads` bound to the granted
  CPU quota rather than the host's processor count.

## 1.2.15

### Patch Changes

- 61157db: New Advanced Setting: **Min variant reads**

  Discards a variant supported by fewer than this many reads. Off by default, so an existing project keeps every variant it kept before.

  The gate removes the low-count tail of sequencing and PCR errors directly. The existing **Min variant quality** reaches that tail only indirectly: quality accumulates over the reads supporting a variant, so a thin variant tends to fail it — but the threshold is a Phred value, and it tightens as the parent gets longer. On a long parent the quality gate can take real variants with the errors. A read count does not have that problem.

  The setting applies at mitool's assemble step (`-Massemble.minVariantReads`), before mutation calling. A variant cut here never reaches translation, the state matrix, or the known-set assignment.

  The gate counts reads, not molecules. On a UMI run the count is read support after consensus, so PCR duplicates still contribute.

  The assemble report names the gate whenever it is armed and gives the variants and the reads it dropped, so a large drop is never a mystery.

  The QC Report table carries the same drop in three new columns: **Low-Coverage Variants**, **Low-Coverage Reads** and **Low-Coverage Reads (%)**. They matter because every other number in that table is computed over the variants that survived — the alignment chart can read 100% while the gate quietly removes two thirds of the reads a step later. The percentage is taken over the reads entering assembly, not over the QC row's own read total, which is post-gate.

  Requires mitool with `assemble.minVariantReads`, pinned in this release.

## 1.2.14

### Patch Changes

- 2a2381f: Mitool and sdk upgrade

## 1.2.13

### Patch Changes

- 1f07754: Add a Preview run mode, matching the one in the MiXCR clonotyping block.

  A new **Run mode** control offers Preview or Full run. Preview reveals a **Reads
  per sample limit** field and caps how much of each sample the pipeline reads. It
  is there to check that the tag pattern, the parents and the filters are right
  before paying for the whole dataset.

  The cap reaches `mitool parse` as `-n`. mitool takes the FIRST reads of the input
  files — it is not a random sample. So a preview on a multi-lane sample can miss
  the later lanes entirely, and it carries the quality profile of the start of the
  run. The tooltip says so.

  Preview matters more when the tag pattern carries a UMI. Cutting reads also cuts
  reads per molecule, so molecules that would clear "Min reads per UMI" in a full
  run are dropped. The loss in molecules is larger than the loss in reads. The
  panel defaults the limit to 1,000,000 reads with a UMI against 100,000 without,
  and shows a warning explaining the effect.

  A full run projects no limit at all, so switching to Preview and back reproduces
  the original recipe byte for byte, and cached full-run samples still match.
  Existing projects migrate to Full run. Preview is deliberately not part of the
  block kind's init params: a template is a recipe for a real run, and a saved
  preview would hand every block made from it a partial answer.

## 1.2.12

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

## 1.2.11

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

## 1.2.10

### Patch Changes

- edd439e: Export which regions each parent subdivides

  A region partition may split a region one level deep, so a span named for a canonical
  region (CDR2, say) can be a container holding an insert plus its flanks. Nothing downstream
  could tell that apart from an ordinary CDR2, and a consumer whose behaviour depends on
  region identity — the sequence liabilities scan, whose conserved-cysteine rules assume a
  canonical immunoglobulin region — would read a graft as the region its name claims.

  Adds `pl7.app/repertoire/subdividedRegions`, keyed `[parentId]`: a comma-separated list of
  that parent's regions that hold sub-regions. Rows exist only for parents that subdivide
  something, and the column is emitted only when at least one parent does — so a run without
  sub-regions is unchanged, and the column's mere presence answers "does this dataset hold
  non-canonical regions" from the spec alone, with no data read.

  Keyed per parent rather than per variant because the fact is a property of the reference,
  not of any one variant: two scaffolds in the same run can put their insert in different
  regions, and a run-wide flag could not distinguish them. A consumer resolves it per variant
  through the existing parent to variant linker (`pl7.app/repertoire/parentLink`).

  The column carries the run scope in its domain, unlike the other parent-keyed columns. Those
  are reached by walking the exported frame; this one is meant to be discovered from the result
  pool, and the parent axis deliberately carries no domain, so without the run scope two
  profiler runs in one project would be indistinguishable.

  The list names containers, not the sub-regions inside them — that is what identifies the
  region holding the insert. The insert's own sequence needs nothing new: every sub-region is
  already an ordinary span downstream with a sequence column of its own.

## 1.2.9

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

## 1.2.8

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

## 1.2.7

### Patch Changes

- 33be919: Export the parent's residue per position, and the parent sequence, instead of guessing the residue

  No column carried the parent's residue at each position, so consumers derived it by a majority vote
  over the state matrix: a matrix cell defaults to the parent residue, so the state carried by the most
  distinct variants was taken to be the parent's. That vote counts variants rather than reads, so it is
  wrong wherever most distinct variants are mutated at a position — a small designed set or a
  single-site library. Ties broke lexicographically, and a deletion is `-`, which sorts before every
  letter, so a tie reported a gap as the parent residue.

  A wrong residue is not a local error. The companion heat-map block locates a single mutant at the one
  position where its state differs from the parent's, so a wrong residue at one position makes every
  single mutant differ there too, and each one is painted an extra cell.

  mitool now writes the real thing. It already held both parent sequences and already used them —
  `RepertoireTsvExporter` builds them from the `--parents` FASTA and the per-parent reading frame, and
  `StateMatrix.expand` seeds every default cell from that same object. So the new tables cannot
  disagree with the matrix, which computing them a second time block-side could not have guaranteed.

  New exported columns, per level (the `pl7.app/alphabet` domain distinguishes nt from aa):

  - `pl7.app/repertoire/parentResidue`, keyed `[parentId, position]`
  - `pl7.app/repertoire/parentSequence`, keyed `[parentId]` — deliberately not `pl7.app/sequence`,
    which the per-variant sequence already uses with `{feature: amplicon-sequence, alphabet}`

  The nt pair rides the nt state-matrix toggle, like everything else nt. The in-block composition heat
  map now takes its parent track from the same columns the export carries, so the plot and the export
  cannot show a different parent. `compute-state-heatmap` no longer computes the vote, and the dead
  `aggregate-state-composition` template — a second, unreferenced copy of it — is deleted.

  Requires mitool 2.3.1-148-main. That release also switches the `mutations` designator in
  `pl7.app/repertoire/mutations` from milib's 0-based positions to 1-based, so it agrees with the
  position axis of the state matrix, the parent tables and the region annotation. The column travels as
  an opaque string, so nothing in the block parses it — the change is what the user reads in the
  Mutations cell.

## 1.2.6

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

## 1.2.5

### Patch Changes

- 598c535: Add the "Residue Composition" page — a per-position residue heat map (position × residue) built in-block from the state matrix and the cross-sample per-variant read totals. Two value columns from one aggregation: pooled read count, and per-position residue frequency (the default view). One plot per parent, chosen with a Parent selector in the chart settings, with the parent-residue and region tracks riding under the position axis. Amino-acid level always, nucleotide level when nucleotide export is on.

  The composition plot's region track is its own column (carrying the alphabet domain) rather than the region column built for the downstream export, so it resolves on the plot the same way the parent-residue track does.

  Use the `triadic` categorical palette on the composition plot — the only one with enough colours (27) for a residue alphabet, so the residue tracks no longer repeat a colour every 9th residue.

## 1.2.4

### Patch Changes

- 903df6e: Size every ptabler step from input volume instead of sample count

  The cross-sample aggregations sized their RAM/CPU from the number of samples
  (`aggregate-resources.forSamples`), which floored at 8 GiB regardless of dataset
  size. The state-matrix aggregation has one row per variant per position, so it
  scales with the variant count, not the sample count — a run with several million
  variants was OOM-killed at the 8 GiB floor.

  All `pt.workflow()` steps and Xsv imports are now left unsized, so workflow-tengo
  sizes them from actual input volume (`ram = between(2 GiB + 4 × size, 2 GiB,
64 GiB)`). An explicit `.mem()`/`.cpu()` suppresses that formula, which is why the
  previous per-sample budgets never took effect on large repertoires.

## 1.2.3

### Patch Changes

- 428f260: Declare the run's modality on the entity axes.

  One pipeline produces repertoires of genuinely different kinds — a VDJ one from
  antibody/TCR parents, a general amplicon one from designed libraries, phage pools
  and deep mutational scans — and nothing in the output said which. Everything this
  block emits sits on the modality-neutral `pl7.app/variantKey` axis, so a consumer
  had no evidence of what was made.

  The `variantKey` and `knownVariantKey` axes (both alphabets) and the File/Log-valued
  run-scoped outputs now carry a dedicated `pl7.app/modality: vdj | amplicon` domain
  key alongside the unchanged `pl7.app/repertoire/extractionRunId`. Run scoping and
  modality stay separate keys: the run-scoping key is never renamed, so consumers that
  read its presence as meaning `amplicon` are not regressed by a VDJ run.

  Modality is derived from the region configuration — `vdj` when germline
  auto-detection is on or any parent uses the `vdj` region scheme, `amplicon`
  otherwise — not from a control of its own, so it cannot contradict the regions it
  describes. A run has exactly one modality and both entity axes always declare the
  same value.

## 1.2.2

### Patch Changes

- 5a3763d: Add a Mutation Count Histogram page — a bar chart (GraphMaker) of how many distinct variants carry each number of mutations
  Add quality filters parameters
  Infer tag pattern for single/two read datasets

## 1.2.1

### Patch Changes

- 132440a: Scale cross-sample aggregation memory with sample count instead of a flat cap. The `aggregate-variants`/`aggregate-known`/`aggregate-linkers`/`aggregate-state-matrix`/`aggregate-region-annotation` ptabler runs concatenate every per-sample frame before the groupBy, so peak memory grows with the number of samples; the previous flat 2–4 GiB cap OOM-killed the ptabler process (SIGKILL surfaced as "Exited with code -1") on large runs. This regressed with the all-String TSV reads (`inferSchema: false`), which raise the memory footprint of numeric-heavy columns. Memory now follows mixcr-amplicon-alignment's sizing — floor plus per-sample increment, clamped — with a lower floor since per-variant tables are smaller than per-clonotype ones, and each run is placed on the medium queue.

## 1.2.0

### Minor Changes

- 45043de: Add an "Export only known variants" option to the Known Variants section. It is off by default and shown whenever a known set (nucleotide and/or amino-acid) is supplied. When enabled, the exported variant repertoire is restricted to variants that matched a known entry — nucleotide variants with `assignStatus == ASSIGNED`, amino-acid variants carrying a `knownAaKey`. The filter applies across the whole exported `variants` frame (per-sample abundance, per-variant properties, state matrices, linkers, and distance-to-known columns); read counts and fractions keep their original basis (fraction of all reads), unmatched rows are simply dropped. A level with no match signal (e.g. nucleotide when only an amino-acid set is given) exports empty. The block-local Known Variants / Unmatched tables and the QC report are unaffected — they always reflect the full analysis.

## 1.1.1

### Patch Changes

- 21fab8d: Add an amino-acid mutation-load filter (count + fraction), mirroring the existing
  nucleotide filter. Feeds mitool's call-mutations step via
  `-Mcall-mutations.maxAaMutations` / `-Mcall-mutations.maxAaMutationFraction`;
  drops in-frame variants whose translated sequence diverges from the parent by more
  than the configured amino-acid edit count / fraction. Empty = off (default).

## 1.1.0

### Minor Changes

- fbe3553: Add whole-dataset "Auto-detect VDJ regions (germline)" option. When enabled, the workflow
  infers every parent's FR1–FR4 boundaries from germline (repseqio, reusing the
  mixcr-amplicon-alignment flow) and builds the `--parent-regions` overlay automatically,
  instead of the user entering region lengths by hand. Parents must be in-frame V-domains;
  detection fails per-parent with a clear message otherwise.

## 1.0.3

### Patch Changes

- c4c61c4: Add an optional per-fragment mutation-load filter to Advanced Settings: "Max mutations" and "Max mutation fraction".

  Both are off by default. When set, they are passed to mitool's align step (`-Malign.filter.maxMutations` / `-Malign.filter.maxMutationFraction`), rejecting an alignment that exceeds the cap as a likely misalignment / off-target read. The two gates are applied independently.

  Also fix the Alignments chart in the sample report: the not-aligned reasons now use the correct mitool codes (`NoAlignment`, `IncompleteParentCoverage`, `TooManyMutations`, `LowBaseQuality`, `NoInput`), each with a human-readable label and a distinct color. Previously the stale label map matched no real code, so every reason showed its raw code in a single fallback color.

## 1.0.2

### Patch Changes

- f57f858: Make nucleotide-level export opt-in via a single "Export nucleotide-level results" checkbox (off by default).

  Replaces the previous "Produce nucleotide-level state matrix" toggle (`ntStateMatrix`, migrated forward to `exportNt`). When enabled, the workflow now computes AND exports the nt state matrix (previously the flag computed it but nothing was ever saved), plus every other nt-related column in the exported `variants` frame: nt variants and sequences, per-sample nt abundance, parent→nt and nt↔aa linkers, and the nt known-set overlay. When off (default), only amino-acid-level columns are exported.

  Behavior change: downstream blocks no longer receive nucleotide-level columns unless the checkbox is enabled. The block's own Known Variants (NT) / Unmatched (NT) tables are unaffected — they remain driven by the uploaded known-nt set.

## 1.0.1

### Patch Changes

- 3c31df9: Gene annotation fixes
