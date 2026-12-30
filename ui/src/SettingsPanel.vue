<script setup lang="ts">
import {
  ASSEMBLING_FEATURES,
  assemblingFeatureApplies,
  assemblingFeatureLabel,
  assemblingFeatureIssue,
  DEFAULT_TAG_PATTERN_PAIRED,
  DEFAULT_TAG_PATTERN_SINGLE,
  isDefaultTagPattern,
  parentFastaIssue,
  parsePattern,
  patternUmiSpec,
  plRefKey,
  tagPatternError,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import {
  getRawPlatformaInstance,
  isImportFileHandleUpload,
  type ImportFileHandle,
  type LocalImportFileHandle,
} from "@platforma-sdk/model";
import {
  PlAccordionSection,
  PlAlert,
  PlBtnGroup,
  PlCheckbox,
  PlDropdown,
  PlDropdownMulti,
  PlDropdownRef,
  PlFileInput,
  PlNumberField,
  PlRow,
  PlSectionSeparator,
  PlTextArea,
  PlTextField,
  PlTooltip,
  ReactiveFileContent,
} from "@platforma-sdk/ui-vue";
import { computed, watch } from "vue";
import { useApp } from "./app";
import ParentCheckNote from "./ParentCheckNote.vue";
import { findHeader, parseKnownTsv } from "./parseKnownTsv";
import RegionSchemeEditor from "./RegionSchemeEditor.vue";

const app = useApp();

const parentModeOptions = [
  { label: "FASTA sequence", value: "fastaSequence" as const },
  { label: "FASTA file", value: "fastaFile" as const },
];

const frameShiftModeOptions = [
  { label: "AA mismatch", value: "AA_MISMATCH" as const },
  { label: "Triplet", value: "TRIPLET" as const },
];

const chainOptions = [
  { label: "IG Heavy", value: "IGHeavy" as const },
  { label: "IG Light", value: "IGLight" as const },
  { label: "TCR Beta", value: "TCRBeta" as const },
  { label: "TCR Alpha", value: "TCRAlpha" as const },
  { label: "TCR Delta", value: "TCRDelta" as const },
  { label: "TCR Gamma", value: "TCRGamma" as const },
];

// Whole-dataset germline auto-detect sets one chain for every parent at once, so the run-level
// chain select below applies to it. A manual vdj scheme sets the chain per parent, in the region
// editor instead.
const isWholeDatasetVdjAutoDetect = computed(() => app.model.data.vdjAutoDetect === true);

// The assembling feature needs one V-domain per parent: germline auto-detect, or manual VDJ
// schemes. The model applies the same rule and ignores a stale value elsewhere.
const assemblingFeatureOptions = ASSEMBLING_FEATURES.map((value) => ({
  value,
  label: assemblingFeatureLabel(value),
}));
const showAssemblingFeature = computed(() =>
  assemblingFeatureApplies(app.model.data.vdjAutoDetect, app.model.data.parentRegions),
);
const isCustomAssemblingFeature = computed(() => app.model.data.assemblingFeature === "Custom");
// Shown on the custom text field for a custom feature, else on the dropdown.
const assemblingFeatureMessage = computed(() => assemblingFeatureIssue(app.model.data));

// The threshold is read only in AA_MISMATCH mode, so the field is disabled under
// TRIPLET rather than accepting a number mitool would ignore. The model drops it
// from args in that mode too, so a stale value cannot leak into a run.
const frameShiftThresholdDisabled = computed(() => app.model.data.frameShiftMode === "TRIPLET");

// --- Known-set column mapping -------------------------------------------------
// The known TSVs have arbitrary headers, so the user maps which column is the
// ID, the Sequence, and which to import as metadata. We discover headers + types
// by reading the uploaded bytes (local: straight off disk; remote: once the
// prerun imports the file and ReactiveFileContent delivers bytes).
type Level = "nt" | "aa";
const reactiveFileContent = ReactiveFileContent.useGlobal();

// Parse bytes → persist discovered columns + pre-pick the obvious ID/Sequence.
// The columns are snapshotted into `data` (not kept as a derived output) because
// `.args()` consumes their inferred types — see the watcher rationale below.
function processKnown(level: Level, bytes: Uint8Array) {
  const { columns, error } = parseKnownTsv(bytes);
  if (level === "nt") {
    app.model.data.knownNtImportError = error;
    app.model.data.knownNtColumns = columns;
    if (columns) {
      app.model.data.knownNtSequenceColumn ??= findHeader(columns, "Sequence");
      app.model.data.knownNtIdColumn ??= findHeader(columns, "ID");
    }
  } else {
    app.model.data.knownAaImportError = error;
    app.model.data.knownAaColumns = columns;
    if (columns) {
      app.model.data.knownAaSequenceColumn ??= findHeader(columns, "Sequence");
      app.model.data.knownAaIdColumn ??= findHeader(columns, "ID");
    }
  }
}

// File selection: reset the level's mapping, set the handle (triggers the prerun
// import for remote files), and read bytes immediately for local uploads.
async function setKnownFile(level: Level, file: ImportFileHandle | undefined) {
  if (level === "nt") {
    app.model.data.knownNtColumns = undefined;
    app.model.data.knownNtIdColumn = undefined;
    app.model.data.knownNtSequenceColumn = undefined;
    app.model.data.knownNtMetadataColumns = [];
    app.model.data.knownNtImportError = undefined;
    app.model.data.knownNtFileHandle = file;
  } else {
    app.model.data.knownAaColumns = undefined;
    app.model.data.knownAaIdColumn = undefined;
    app.model.data.knownAaSequenceColumn = undefined;
    app.model.data.knownAaMetadataColumns = [];
    app.model.data.knownAaImportError = undefined;
    app.model.data.knownAaFileHandle = file;
  }
  if (!file) return;
  // Local file: read off disk now. Remote: the watch below handles it once bytes arrive.
  if (isImportFileHandleUpload(file)) {
    try {
      const bytes = await getRawPlatformaInstance().lsDriver.getLocalFileContent(
        file as LocalImportFileHandle,
      );
      processKnown(level, bytes);
    } catch (e) {
      const msg = `Failed to read file: ${String(e)}`;
      if (level === "nt") app.model.data.knownNtImportError = msg;
      else app.model.data.knownAaImportError = msg;
    }
  }
}

// Remote-file bytes via the prerun-exported handle. Columns are snapshotted into
// `data` because `.args()` needs their inferred types. Local files snapshot on
// the user gesture (setKnownFile); remote bytes arrive async with no gesture, so
// a watcher is required. This output→data write is hairpin-SHAPED but safe:
// idempotent (identical bytes → identical columns), guarded against re-processing,
// and knownNtColumns never feeds back into the watched output.
const knownNtBytes = computed(() => {
  const h = app.model.outputs.knownNtFileContent;
  return h ? reactiveFileContent.getContentBytes(h.handle).value : undefined;
});
const knownAaBytes = computed(() => {
  const h = app.model.outputs.knownAaFileContent;
  return h ? reactiveFileContent.getContentBytes(h.handle).value : undefined;
});
watch(knownNtBytes, (bytes) => {
  if (!bytes || !app.model.data.knownNtFileHandle) return;
  if (app.model.data.knownNtColumns !== undefined) return;
  processKnown("nt", bytes);
});
watch(knownAaBytes, (bytes) => {
  if (!bytes || !app.model.data.knownAaFileHandle) return;
  if (app.model.data.knownAaColumns !== undefined) return;
  processKnown("aa", bytes);
});

// Mapping-widget options. Metadata excludes the chosen ID + Sequence columns.
const ntColumnOptions = computed(
  () => app.model.data.knownNtColumns?.map((c) => ({ label: c.header, value: c.header })) ?? [],
);
const aaColumnOptions = computed(
  () => app.model.data.knownAaColumns?.map((c) => ({ label: c.header, value: c.header })) ?? [],
);
const ntMetadataOptions = computed(() =>
  ntColumnOptions.value.filter(
    (o) =>
      o.value !== app.model.data.knownNtIdColumn &&
      o.value !== app.model.data.knownNtSequenceColumn,
  ),
);
const aaMetadataOptions = computed(() =>
  aaColumnOptions.value.filter(
    (o) =>
      o.value !== app.model.data.knownAaIdColumn &&
      o.value !== app.model.data.knownAaSequenceColumn,
  ),
);

// "Export only known variants" — shown only when a known set is supplied. Default
// OFF (a nullish stored value reads as false); toggling persists an explicit boolean.
// A user-gesture write via the computed setter, not an output→data watcher — no hairpin.
const hasKnownSet = computed(
  () => !!(app.model.data.knownNtFileHandle || app.model.data.knownAaFileHandle),
);
const exportOnlyKnown = computed({
  get: () => app.model.data.exportOnlyKnown ?? false,
  set: (v: boolean) => {
    app.model.data.exportOnlyKnown = v;
  },
});

// Live validation: a pattern that captures Read 2 needs a paired-end input.
// Read straight from the model output — never written back into data (that was
// a hairpin). The workflow re-asserts this as defence-in-depth.
const pairedEndMismatch = computed(() => {
  const pattern = app.model.data.tagPattern;
  if (!pattern || pattern.trim() === "") return false;
  const parts = parsePattern(pattern.replace(/\s+/g, ""));
  if (!parts || parts.r2 === undefined) return false;
  return app.model.outputs.inputIsPairedEnd === false;
});

// The UMI declared by the pattern, or undefined.
const umi = computed(() => {
  const pattern = app.model.data.tagPattern;
  if (!pattern || pattern.trim() === "") return undefined;
  const parts = parsePattern(pattern.replace(/\s+/g, ""));
  return parts ? patternUmiSpec(parts) : undefined;
});

// Shown on the pattern field itself, so a pattern the run gate would refuse is caught
// where it was typed. Same function the gate uses, so the two agree — including the
// unparseable case, which has no `umi` to report against.
const patternError = computed(() => tagPatternError(app.model.data.tagPattern));

// --- Preview run --------------------------------------------------------------
const runModeOptions = [
  { label: "Preview", value: "dry" as const },
  { label: "Full run", value: "full" as const },
];

// A cut costs a UMI run twice over: fewer reads AND fewer reads per molecule, so
// minReadsPerConsensus then drops molecules a full run keeps. The 10x is a guess.
const PREVIEW_READS = 100_000;
const PREVIEW_READS_UMI = 1_000_000;

// Not a hairpin: both watched values are `data` (runMode, and tagPattern behind
// umi), no output feeds it. Replaces only an untouched seed, never a typed number.
const previewDefault = computed(() => (umi.value ? PREVIEW_READS_UMI : PREVIEW_READS));
watch([() => app.model.data.runMode, previewDefault], ([mode, seed], old) => {
  if (mode !== "dry") return;
  const current = app.model.data.limitInput;
  const wasSeed = old !== undefined && current === old[1];
  if (current === undefined || wasSeed) app.model.data.limitInput = seed;
});

// The pattern write happens on the user gesture, never in a watcher on the
// outputs — that loop would be a hairpin, since the pattern reaches args.
//
// The pattern is refitted only while it is still a default, so an edited pattern
// (UMI, anchors, fixed lengths) survives a dataset switch. Paired-endedness comes
// from the by-ref map because `inputIsPairedEnd` still describes the previous
// dataset while this handler runs.
type InputRef = NonNullable<typeof app.model.data.input>;
function onSelectInput(ref: InputRef | undefined) {
  app.model.data.input = ref;

  const isPaired = ref ? app.model.outputs.inputPairedEndByRef?.[plRefKey(ref)] : undefined;
  if (isPaired !== undefined && isDefaultTagPattern(app.model.data.tagPattern)) {
    app.model.data.tagPattern = isPaired ? DEFAULT_TAG_PATTERN_PAIRED : DEFAULT_TAG_PATTERN_SINGLE;
  }
}
</script>

<template>
  <PlDropdownRef
    :model-value="app.model.data.input"
    :options="app.model.outputs.inputOptions"
    label="Input reads (FASTQ)"
    clearable
    :required="true"
    @update:model-value="onSelectInput"
  />

  <PlBtnGroup
    v-model="app.model.data.parentInputMode"
    :options="parentModeOptions"
    label="Parent sequences"
  />

  <PlTextArea
    v-if="app.model.data.parentInputMode === 'fastaSequence'"
    v-model="app.model.data.parentSequence"
    label="Parent sequences (FASTA)"
    placeholder=">parentA
ACGTACGT..."
    :rows="8"
    :error="parentFastaIssue(app.model.data.parentSequence)"
  >
    <template #tooltip>
      Paste one or more parent nucleotide sequences in FASTA format. Each header becomes the parent
      ID; the body is the alignment reference.
    </template>
  </PlTextArea>

  <PlFileInput
    v-else
    v-model="app.model.data.parentFileHandle"
    label="Parent sequences (FASTA file)"
    :extensions="['fasta', 'fa']"
    clearable
  >
    <template #tooltip>
      Upload a FASTA file of parent nucleotide sequences. Each record header becomes the parent ID.
    </template>
  </PlFileInput>

  <PlCheckbox
    :model-value="app.model.data.vdjAutoDetect ?? false"
    @update:model-value="(v) => (app.model.data.vdjAutoDetect = v)"
  >
    Auto-detect VDJ regions (germline)
    <PlTooltip class="info" position="top">
      <template #tooltip>
        Finds the FR and CDR regions of each parent for you, by comparing it to germline V genes.
        Use it when your parents are antibody or TCR V-domains, in frame. The parents are checked
        before the run, and Run stays off while a parent's regions cannot be found — correct it, or
        turn this off and enter the regions by hand.
      </template>
    </PlTooltip>
  </PlCheckbox>

  <ParentCheckNote />

  <PlDropdown
    v-if="isWholeDatasetVdjAutoDetect"
    v-model="app.model.data.chain"
    :options="chainOptions"
    label="Chain"
    clearable
  >
    <template #tooltip>
      Which immune chain the auto-detected parents are. Optional: leave it unset for VDJ with the
      chain unresolved. Set it so downstream blocks can tell the chain apart. The receptor follows
      from the chain. For a manual VDJ scheme, set the chain per parent in the region editor.
    </template>
  </PlDropdown>

  <PlNumberField
    v-model="app.model.data.maxAaMutations"
    label="Max AA mut count"
    :min-value="1"
    :step="1"
    :clearable="true"
  >
    <template #tooltip>
      Drop in-frame variants with more than this many amino-acid changes from the parent. Silent
      nucleotide changes do not count. Leave empty to keep every variant (default).
    </template>
  </PlNumberField>

  <PlAccordionSection label="Barcodes">
    <PlTextField
      v-model="app.model.data.tagPattern"
      label="Tag pattern"
      placeholder="e.g. ^N{16}CAGT(UMI:N{18})(R1:*)\^(R2:*)"
      :error="
        pairedEndMismatch
          ? 'Pattern includes a Read 2 half but the selected input is single-end. Remove the R2 half or pick a paired-end input.'
          : patternError
      "
    >
      <template #tooltip>
        Tag pattern for primer trimming, UMI extraction etc. Support MiXCR pattern syntax. Required:
        the insert capture (R1/R2) marks the region aligned to the parent, and any UMI capture
        enables molecule-level counting.
      </template>
    </PlTextField>

    <PlCheckbox
      :model-value="app.model.data.unstranded ?? false"
      @update:model-value="(v) => (app.model.data.unstranded = v)"
    >
      Search both strands
      <PlTooltip class="info" position="top">
        <template #tooltip>
          Off by default. When on, a read that does not match the tag pattern is also tried as its
          reverse complement (single-end), or with its two mates swapped (paired-end). Turn it on
          for reads that arrive in both orientations, such as Nanopore amplicons. Otherwise about
          half of the reads fail to match.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <template v-if="umi">
      <PlSectionSeparator>Molecule consensus</PlSectionSeparator>
      <PlRow>
        <PlNumberField
          v-model="app.model.data.minReadsPerConsensus"
          label="Min reads per UMI"
          :min-value="1"
          :step="1"
          :error-message="
            app.model.data.minReadsPerConsensus === undefined ? 'Required' : undefined
          "
        >
          <template #tooltip>
            Reads a molecule needs before it yields a consensus. Higher values correct more
            sequencing errors but discard rare molecules — <code>1</code> keeps everything, and is
            what you want on a shallow run or a very diverse library. Default <code>2</code>.
            Molecules dropped here appear as <em>Groups dropped by count</em> in the Consensus logs.
          </template>
        </PlNumberField>

        <PlNumberField
          v-model="app.model.data.minUmiQuality"
          label="Min UMI quality"
          :min-value="0"
          :max-value="58"
          :step="1"
          :error-message="app.model.data.minUmiQuality === undefined ? 'Required' : undefined"
        >
          <template #tooltip>
            A barcode with any base below this Phred quality is discarded unless another barcode can
            absorb it as an error. Raising it discards more reads but leaves fewer wrong molecules;
            lowering it keeps more reads at the cost of splitting one molecule into several. Default
            <code>20</code>. See <em>diversity filtered by tag quality</em> in the Refine tags logs.
          </template>
        </PlNumberField>
      </PlRow>
    </template>
  </PlAccordionSection>

  <!-- Manual per-parent region annotation. The whole section is hidden when the
       germline auto-detect above is on — there is nothing to enter by hand then. -->
  <PlAccordionSection v-if="!app.model.data.vdjAutoDetect" label="Region annotation">
    <RegionSchemeEditor />
  </PlAccordionSection>

  <PlAccordionSection v-if="showAssemblingFeature" label="Assembling feature">
    <PlDropdown
      v-model="app.model.data.assemblingFeature"
      :options="assemblingFeatureOptions"
      label="Assembling feature"
      :error="isCustomAssemblingFeature ? undefined : assemblingFeatureMessage"
    >
      <template #tooltip>
        The regions variants are built from. Reads must cover them. The regions outside are set to
        the parent sequence, and reads do not need to cover them. Use a range when your reads do not
        reach the ends of the parent, for example when a primer sits inside FR1. "Full sequence"
        uses the whole parent.
      </template>
    </PlDropdown>
    <PlTextField
      v-if="isCustomAssemblingFeature"
      v-model="app.model.data.customAssemblingFeature"
      label="Custom assembling feature"
      placeholder="e.g. CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End"
      clearable
      :error="assemblingFeatureMessage"
    >
      <template #tooltip>
        The parts of the parent that reads cover, in MiXCR syntax: pieces such as
        FR1Begin:FR3Begin(+40), joined by commas. Offsets are in nucleotides. Use two pieces when
        the two mates of a read pair do not overlap: the unread window between them is filled from
        the parent and written in lowercase. Imputation is always on for a custom feature.
      </template>
    </PlTextField>
    <PlCheckbox
      v-if="app.model.data.assemblingFeature !== 'Full' && !isCustomAssemblingFeature"
      v-model="app.model.data.imputeGermline"
    >
      Impute non-covered parts from germline
      <PlTooltip class="info" position="top">
        <template #tooltip>
          Also show the regions outside the assembling feature, and the whole sequence, as "Imputed"
          columns. Their letters come from the parent sequence and are written in lowercase, as in
          MiXCR. Without this, only the assembling feature and its regions are shown.
        </template>
      </PlTooltip>
    </PlCheckbox>
  </PlAccordionSection>

  <PlAccordionSection label="Known Variants">
    <PlCheckbox v-if="hasKnownSet" v-model="exportOnlyKnown">
      Export only known variants
      <PlTooltip class="info" position="top">
        <template #tooltip>
          Off by default. When enabled, the exported variant repertoire is restricted to variants
          that matched a known variant entry.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <PlFileInput
      :model-value="app.model.data.knownNtFileHandle"
      label="Known NT variants"
      :extensions="['tsv']"
      clearable
      @update:model-value="(f) => setKnownFile('nt', f)"
    >
      <template #tooltip>
        Optional. TSV with arbitrary columns. After upload, map which column is the ID, the
        Sequence, and which to import as metadata. Used to assign assembled nucleotide variants to
        the designed set.
      </template>
    </PlFileInput>

    <template v-if="app.model.data.knownNtFileHandle">
      <PlDropdown
        v-model="app.model.data.knownNtSequenceColumn"
        :options="ntColumnOptions"
        label="Known NT — Sequence column"
        required
        :error="app.model.data.knownNtImportError"
      />
      <PlDropdown
        v-model="app.model.data.knownNtIdColumn"
        :options="ntColumnOptions"
        label="Known NT — ID column"
        required
      />
      <PlDropdownMulti
        v-model="app.model.data.knownNtMetadataColumns"
        :options="ntMetadataOptions"
        label="Known NT — Metadata columns to import"
        placeholder="All columns"
      />
    </template>

    <PlFileInput
      :model-value="app.model.data.knownAaFileHandle"
      label="Known AA variants"
      :extensions="['tsv']"
      clearable
      @update:model-value="(f) => setKnownFile('aa', f)"
    >
      <template #tooltip>
        Optional. TSV with arbitrary columns, at the amino-acid level. After upload, map the ID,
        Sequence, and metadata columns.
      </template>
    </PlFileInput>

    <template v-if="app.model.data.knownAaFileHandle">
      <PlDropdown
        v-model="app.model.data.knownAaSequenceColumn"
        :options="aaColumnOptions"
        label="Known AA — Sequence column"
        required
        :error="app.model.data.knownAaImportError"
      />
      <PlDropdown
        v-model="app.model.data.knownAaIdColumn"
        :options="aaColumnOptions"
        label="Known AA — ID column"
        required
      />
      <PlDropdownMulti
        v-model="app.model.data.knownAaMetadataColumns"
        :options="aaMetadataOptions"
        label="Known AA — Metadata columns to import"
        placeholder="All columns"
      />
    </template>
  </PlAccordionSection>

  <PlBtnGroup v-model="app.model.data.runMode" :options="runModeOptions" label="Run mode">
    <template #tooltip>
      Preview — runs the analysis on a small fraction of reads per sample. Use it to check that
      settings are correct before launching a full run, which may take much longer.
    </template>
  </PlBtnGroup>

  <template v-if="app.model.data.runMode === 'dry'">
    <PlNumberField
      v-model="app.model.data.limitInput"
      label="Reads per sample limit"
      :min-value="1"
      :clearable="true"
      :error-message="
        app.model.data.limitInput == null ? 'Read limit is required for Preview mode' : undefined
      "
    >
      <template #tooltip>
        Number of reads to use per sample in the preview run. The first reads of each file are
        taken. Recommended: 100,000 without a UMI, 1,000,000 with one.
      </template>
    </PlNumberField>
    <PlAlert v-if="umi" type="warn">
      With a UMI, limiting reads also lowers reads per molecule, so fewer molecules pass the
      consensus filter. Consider running 1–2 complete samples at full depth instead.
    </PlAlert>
  </template>

  <PlAccordionSection label="Advanced Settings">
    <PlCheckbox v-model="app.model.data.exportNt">
      Export nucleotide-level results
      <PlTooltip class="info" position="top">
        <template #tooltip>
          Off by default: only amino-acid-level results are exported. Enable this to also export
          every nucleotide-level column — nt variants and sequences, per-sample nt abundance,
          parent→nt and nt↔aa linkers, and the nt known-set overlay. The nt state matrix has its own
          checkbox below, so you can take these tables without paying for it.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <PlCheckbox v-model="app.model.data.exportStateMatrix">
      Export AA state matrix
      <PlTooltip class="info" position="top">
        <template #tooltip>
          On by default. Records which amino acid each variant carries at every position of the
          parent sequence. This draws the amino-acid map on the Residue Composition page — use it to
          find positions where a residue is over- or under-represented, for example a synthesis
          artifact or a site under selection. It holds one entry per variant per position, so it
          grows quickly with library size: on very large libraries it becomes the slowest part of
          the run and can stop it finishing. Turning it off removes the amino-acid map; the page
          stays if the NT state matrix is on. Variant tables, abundances and known-variant results
          are unaffected.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <PlCheckbox v-model="app.model.data.exportNtStateMatrix">
      Export NT state matrix
      <PlTooltip class="info" position="top">
        <template #tooltip>
          Off by default. The same table at the nucleotide level, so it has three times the
          positions of the amino-acid one and is the most expensive output the block produces. Use
          it to spot synthesis artifacts — bad triplets or hairpins — that show up as
          under-represented variants but leave no trace in the amino-acid view. It draws the
          nucleotide map on the Residue Composition page; with both matrices on, a switch there
          picks the level. Independent of the other two checkboxes: you can take this matrix without
          the nt tables, or the nt tables without it.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <PlSectionSeparator>Quality Filter</PlSectionSeparator>
    <PlRow>
      <PlNumberField
        v-model="app.model.data.minBaseQuality"
        label="Min base quality"
        :min-value="0"
        :max-value="58"
        :step="1"
        :clearable="true"
      >
        <template #tooltip>
          Discard a read if any of its bases that overlap the parent sequence falls below this Phred
          quality. Bases outside the overlap — adapter tails and read overhang — are ignored, since
          they never reach the reported variant. Set 0 to keep every read regardless of quality.
          Leave empty for the default of 5.
        </template>
      </PlNumberField>

      <PlNumberField
        v-model="app.model.data.minVariantQuality"
        label="Min variant quality"
        :min-value="0"
        :max-value="58"
        :step="1"
        :clearable="true"
      >
        <template #tooltip>
          Discard a variant if its combined quality falls below this Phred at any single position.
          Quality accumulates across the reads supporting a variant, so a variant seen in only one
          or two reads is the most likely to be dropped — raise this to keep only well-supported
          variants, lower it to keep rare ones. Because the check applies to the worst position
          across the whole parent, it gets stricter as the parent gets longer: on a long parent with
          noisy reads the default of 20 can remove most variants. Set 0 to keep every variant. Leave
          empty for the default of 20.
        </template>
      </PlNumberField>
    </PlRow>

    <PlNumberField
      v-model="app.model.data.minVariantReads"
      label="Min variant reads"
      :min-value="1"
      :step="1"
      :clearable="true"
    >
      <template #tooltip>
        Discard a variant supported by fewer than this many reads. This is the direct way to remove
        the low-count tail of sequencing and PCR errors, where "Min variant quality" reaches it only
        indirectly. The right value depends on how deeply the sample was sequenced, so check the
        depth before setting it. Leave empty to keep variants at any read count (default).
      </template>
    </PlNumberField>

    <PlSectionSeparator>Mutation Filter</PlSectionSeparator>
    <PlNumberField
      v-model="app.model.data.maxMutations"
      label="Max NT mutation count"
      :min-value="1"
      :step="1"
      :clearable="true"
    >
      <template #tooltip>
        Ignore variants that differ from the parent by more than this many mutations. Helps filter
        out off-target sequences that are unlikely to be real variants. Leave empty to keep all
        (default).
      </template>
    </PlNumberField>

    <PlCheckbox
      :model-value="app.model.data.substitutionsOnly ?? false"
      @update:model-value="(v) => (app.model.data.substitutionsOnly = v)"
    >
      Substitutions only
      <PlTooltip class="info" position="top">
        <template #tooltip>
          Keeps only variants whose changes are substitutions. Insertions and deletions are
          discarded as synthesis or sequencing errors. Expect far fewer variants where indels are
          common. Leave it off if your library contains designed indels.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <PlSectionSeparator>Frame Shift</PlSectionSeparator>
    <PlRow>
      <PlDropdown
        v-model="app.model.data.frameShiftMode"
        :options="frameShiftModeOptions"
        label="Frame shift mode"
        placeholder="AA mismatch"
        :clearable="true"
      >
        <template #tooltip>
          An insertion or deletion that is not a multiple of three shifts the reading frame, so the
          protein after it is nonsense. Such variants are left out of the amino-acid results.
          <b>Triplet</b> sets aside every one of them. <b>AA mismatch</b> keeps those whose protein
          still resembles the parent — an indel near the end spoils only the tail. Leave empty for
          AA mismatch.
        </template>
      </PlDropdown>

      <PlNumberField
        v-model="app.model.data.frameShiftAaThreshold"
        label="Max AA mismatches"
        :min-value="0"
        :step="1"
        :clearable="true"
        :disabled="frameShiftThresholdDisabled"
      >
        <template #tooltip>
          How much protein a frame shift may spoil before the variant is set aside: drop it above
          this many wrong amino acids. Leave empty for the default of 10, which suits parents of a
          few tens of residues.
        </template>
      </PlNumberField>
    </PlRow>

    <PlCheckbox v-model="app.model.data.filterNonProductive">
      Remove non-productive variants
      <PlTooltip class="info" position="top">
        <template #tooltip>
          On by default. A variant is non-productive when it is frame-shifted (see above) or its
          protein carries a stop codon. Removed variants leave every table and plot, and read
          fractions are recomputed over the variants that remain. The QC Report still counts them in
          its frame-shift and stop-codon columns. Turn it off to keep them; the Productive column
          then marks which variants they are.
        </template>
      </PlTooltip>
    </PlCheckbox>

    <PlSectionSeparator>Resource Allocation</PlSectionSeparator>
    <PlNumberField
      v-model="app.model.data.perProcessMemGB"
      label="Memory per sample process (GB)"
      :min-value="1"
      :clearable="true"
    >
      <template #tooltip>
        Override the memory given to each per-sample mitool step (parse, UMI consensus, analyze).
        Leave empty to size each step from its input files.
      </template>
    </PlNumberField>

    <PlNumberField
      v-model="app.model.data.perProcessCPUs"
      label="CPUs per sample process"
      :min-value="1"
      :clearable="true"
    >
      <template #tooltip>
        Override the CPUs given to each per-sample mitool run. Leave empty for the default.
      </template>
    </PlNumberField>

    <PlNumberField
      v-model="app.model.data.aggregationMemGB"
      label="Memory for aggregation (GB)"
      :min-value="1"
      :clearable="true"
    >
      <template #tooltip>
        Memory for the steps that merge all samples into the final variant tables, used only on an
        older backend that cannot size these steps from their input. There most are sized from the
        sample count, at least 16 GB, and this value sets the least they get. Leave empty otherwise.
      </template>
    </PlNumberField>
  </PlAccordionSection>
</template>

<style scoped>
/* PlRow is a bare flexbox and sets no flex on its children, so each field keeps
   its natural width and a two-field row stops short of the panel edge — out of
   line with the full-width fields above and below it. Two equal columns fill the
   row and line every input up on the same right edge. PlRow's own 12px gap is
   kept; PlGrid would apply 24px. */
.pl-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
</style>
