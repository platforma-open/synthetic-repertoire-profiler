# @platforma-open/milaboratories.synthetic-repertoire-profiler.vdj-region-tools

## 1.3.1

### Patch Changes

- a123574: Allow user to select between AA and NT state heatmap

## 1.3.0

### Minor Changes

- 4911cc9: New "Assembling feature" setting for VDJ runs, like Amplicon Alignment's. Variants are built from a range of FR/CDR regions, for example CDR1:FR4. The regions outside it are set to the parent, and reads do not need to cover them. With "Impute non-covered parts from germline", those regions and the whole sequence are also shown as "Imputed" columns, with the parent's letters in lowercase. The QC table shows how many reads were completed this way.

  A "Custom (advanced)" choice takes the feature in MiXCR syntax, for example `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End`. Read pairs whose mates do not overlap are joined across an unread window between the pieces, filled from the parent; the QC table shows these as "Gap-Filled Reads".

## 1.2.2

### Patch Changes

- e8fa782: - Runs with thousands of samples need less memory and run in fewer, smaller jobs.
  - Memory requests scale with the input size and the sample count.
  - Small bug fixes and improvements.

## 1.2.1

### Patch Changes

- 5925a19: Update software version

## 1.2.0

### Minor Changes

- aa6b5c4: Add scFv support. Tag regions with a chain, auto-detect FR/CDR per chain, or pick the scFv scheme and paste the linker. Add a per-region "Ignore mutations" option for linkers and other noise regions. Per-chain sequence columns carry `pl7.app/vdj/chain`, and whole-VH/VL sequences are exported. Downstream blocks read the new column shape.

## 1.1.3

### Patch Changes

- bfb0fb6: Release every package through npm trusted publishing (OIDC) so each package's trusted publisher is used before it expires.

## 1.1.2

### Patch Changes

- b1bedd5: - Variants over the amino-acid mutation limit are now removed from the results, not kept unlinked. Read and UMI fractions renormalise over what is left.
  - Separate checkboxes for the AA and NT state matrices. "Export nucleotide-level results" no longer controls the NT matrix.
  - Fixed VDJ auto-detect rejecting valid light-chain parents: the J half scored just below the inference threshold.
  - Removed the repeated percentage from the right of the Progress column.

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
