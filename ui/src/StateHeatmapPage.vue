<script setup lang="ts">
import type { PredefinedGraphOption } from "@milaboratories/graph-maker";
import { GraphMaker } from "@milaboratories/graph-maker";
import type {
  StateHeatmapLevel,
  StateHeatmapTab,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import {
  DEFAULT_STATE_HEATMAP_GRAPH_STATE,
  DEFAULT_STATE_HEATMAP_GRAPH_STATE_NT,
  DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE,
  DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE_NT,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import type { PColumnIdAndSpec, PColumnSpec } from "@platforma-sdk/model";
import { PlBtnGroup, PlTabs } from "@platforma-sdk/ui-vue";
import { computed } from "vue";
import { useApp } from "./app";

const app = useApp();

const PARENT_ID_AXIS = "pl7.app/repertoire/parentId";
const POSITION_AXIS = "pl7.app/repertoire/position";
const STATE_AXIS = "pl7.app/repertoire/state";
const FREQUENCY_COLUMN = "pl7.app/repertoire/stateFrequency";
const PER_SAMPLE_FREQUENCY_COLUMN = "pl7.app/repertoire/stateFrequencyPerSample";
const PARENT_RESIDUE_COLUMN = "pl7.app/repertoire/parentResidue";
const REGION_COLUMN = "pl7.app/repertoire/regionAnnotation";
const SUB_REGION_COLUMN = "pl7.app/repertoire/subRegionAnnotation";
const ALPHABET_DOMAIN = "pl7.app/alphabet";

const alphabetOf = (spec: PColumnSpec) => spec.domain?.[ALPHABET_DOMAIN];

// Which levels the run exported, read off the frequency columns. aa comes first,
// so it stays the default when both are present. The nt cells and tracks ride in
// the same frame, so switching level is a picker change, not a re-run.
const availableLevels = computed<StateHeatmapLevel[]>(() => {
  const pCols = app.model.outputs.stateHeatmapPCols;
  if (!pCols) return [];
  const freq = pCols.filter((c) => c.spec.name === FREQUENCY_COLUMN);
  const levels: StateHeatmapLevel[] = [];
  if (freq.some((c) => alphabetOf(c.spec) === "aminoacid")) levels.push("aminoacid");
  if (freq.some((c) => alphabetOf(c.spec) === "nucleotide")) levels.push("nucleotide");
  return levels;
});

// The shown level: the saved choice when its matrix is exported, else the one
// available level. undefined only before the block has run.
const level = computed<StateHeatmapLevel | undefined>({
  get: () => {
    const avail = availableLevels.value;
    if (avail.length === 0) return undefined;
    const saved = app.model.data.stateHeatmapLevel;
    return saved && avail.includes(saved) ? saved : avail[0];
  },
  set: (v) => {
    if (v) app.model.data.stateHeatmapLevel = v;
  },
});

const LEVEL_OPTIONS = [
  { label: "Amino acid", value: "aminoacid" },
  { label: "Nucleotide", value: "nucleotide" },
] as const satisfies readonly { label: string; value: StateHeatmapLevel }[];
const levelOptions = computed(() =>
  LEVEL_OPTIONS.filter((o) => availableLevels.value.includes(o.value)),
);
const showLevelSwitch = computed(() => availableLevels.value.length > 1);

// Scope the metadata picker to the shown level. The frame carries both alphabets'
// columns; a column of the other level shares only the parentId axis with the shown
// map, so offering it would annotate the map with values from the wrong alphabet.
// Columns with no alphabet (the sample label) stay available for every level.
const metaColumnPredicate = computed(() => {
  const shown = level.value;
  return (spec: PColumnSpec) => {
    const a = alphabetOf(spec);
    return a === undefined || a === shown;
  };
});

// GraphMaker reads its state eagerly, so guarantee a non-undefined object. Each
// level keeps its own saved state: x and y are read-only and alphabet-specific,
// so one shared state could not carry both maps' axes.
const graphState = computed({
  get: () =>
    level.value === "nucleotide"
      ? (app.model.data.graphStateStateHeatmapNt ?? { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE_NT })
      : (app.model.data.graphStateStateHeatmap ?? { ...DEFAULT_STATE_HEATMAP_GRAPH_STATE }),
  set: (v) => {
    if (level.value === "nucleotide") app.model.data.graphStateStateHeatmapNt = v;
    else app.model.data.graphStateStateHeatmap = v;
  },
});
const perSampleGraphState = computed({
  get: () =>
    level.value === "nucleotide"
      ? (app.model.data.graphStateStateHeatmapPerSampleNt ?? {
          ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE_NT,
        })
      : (app.model.data.graphStateStateHeatmapPerSample ?? {
          ...DEFAULT_STATE_HEATMAP_PER_SAMPLE_GRAPH_STATE,
        }),
  set: (v) => {
    if (level.value === "nucleotide") app.model.data.graphStateStateHeatmapPerSampleNt = v;
    else app.model.data.graphStateStateHeatmapPerSample = v;
  },
});

const TABS = [
  { label: "All samples", value: "pooled" },
  { label: "Per sample", value: "perSample" },
] as const satisfies readonly { label: string; value: StateHeatmapTab }[];

const tab = computed({
  get: () => app.model.data.stateHeatmapTab ?? "pooled",
  set: (value: StateHeatmapTab) => (app.model.data.stateHeatmapTab = value),
});

const findValueColumn = (name: string): PColumnIdAndSpec | undefined => {
  const pCols = app.model.outputs.stateHeatmapPCols;
  if (!pCols || level.value === undefined) return undefined;
  return pCols.find((c) => c.spec.name === name && alphabetOf(c.spec) === level.value);
};

const buildDefaultOptions = (
  valueCol: PColumnIdAndSpec | undefined,
): PredefinedGraphOption<"heatmap">[] | undefined => {
  const pCols = app.model.outputs.stateHeatmapPCols;
  if (!pCols || !valueCol) return undefined;

  const axes = valueCol.spec.axesSpec;
  const parentAxis = axes.find((a) => a.name === PARENT_ID_AXIS);
  const positionAxis = axes.find((a) => a.name === POSITION_AXIS);
  const stateAxis = axes.find((a) => a.name === STATE_AXIS);
  if (!parentAxis || !positionAxis || !stateAxis) return undefined;
  // The per-sample cells carry one more axis, the sample. A heat map cell holds one value, so
  // that axis must go to a basket too, or every cell gets one value per sample and the chart
  // fails.
  const sampleAxis = axes.find((a) => a !== parentAxis && a !== positionAxis && a !== stateAxis);

  const options: PredefinedGraphOption<"heatmap">[] = [
    { inputName: "value", selectedSource: valueCol.spec },
    { inputName: "x", selectedSource: positionAxis },
    { inputName: "y", selectedSource: stateAxis },
    // parentId must be consumed by some component, and xGroupBy is the only choice
    // that keeps the [parentId, position] tracks below in a VALID state — not just a
    // rendering preference. An X annotation is offered only when every axis of it
    // maps to x or xGroupBy, and a selected source absent from its component's
    // option list is reported inconsistent (pf-plots ComponentController
    // checkStateConsistency), which puts the whole chart into the 'inconsistent'
    // status. So parentId stays here even though the tabs below also carry it.
    { inputName: "xGroupBy", selectedSource: parentAxis },
    // One plot per parent: states from different parents sit on unrelated position
    // coordinates, so they are read one parent at a time. The same axis goes into
    // two baskets on purpose — tabBy draws the tab bar and scopes the data, while
    // xGroupBy keeps the annotation tracks valid (see above). With the tab applied
    // the xGroupBy band is a single section carrying the parent's name.
    //
    // No selectedFilterValues: graph-maker picks the first parent itself and keeps
    // the choice in the saved graph state, so the page needs no parent picker of
    // its own. Enumerating parents here would mean reading an output into local
    // state; letting graph-maker own the tab avoids that.
    { inputName: "tabBy", selectedSource: parentAxis },
    { inputName: "tooltipContent", selectedSource: stateAxis },
  ];

  // Region bands under the position axis, so region boundaries read off the map.
  // Emitted per level when the run defines regions. Matched exactly like the parent-residue
  // track below (name plus alphabet domain); the plot's own region column carries that
  // domain, unlike the one built for the downstream export.
  const regionCol = pCols.find(
    (c) => c.spec.name === REGION_COLUMN && alphabetOf(c.spec) === level.value,
  );
  // The narrower reading, present only when the run subdivides a region. One band, not
  // two: where it exists it REPLACES the region band, because it already carries the
  // framework in its names (CDR2_N, Graft, CDR2_C) and a second band above it would
  // repeat what the reader can see. Both columns stay exported either way — this is a
  // display choice, and a table or a downstream block may still want the wide one.
  const subRegionCol = pCols.find(
    (c) => c.spec.name === SUB_REGION_COLUMN && alphabetOf(c.spec) === level.value,
  );
  const bandCol = subRegionCol ?? regionCol;
  if (bandCol) {
    options.push({ inputName: "annotationsX", selectedSource: bandCol.spec });
  }
  // Parent sequence under the position axis — the reference residue per position.
  const parentResidueCol = pCols.find(
    (c) => c.spec.name === PARENT_RESIDUE_COLUMN && alphabetOf(c.spec) === level.value,
  );
  if (parentResidueCol) {
    options.push({ inputName: "annotationsX", selectedSource: parentResidueCol.spec });
  }
  if (sampleAxis) options.push({ inputName: "facetBy", selectedSource: sampleAxis });
  return options;
};

const pooledDefaults = computed(() => buildDefaultOptions(findValueColumn(FREQUENCY_COLUMN)));
const perSampleDefaults = computed(() =>
  buildDefaultOptions(findValueColumn(PER_SAMPLE_FREQUENCY_COLUMN)),
);

const notRun = { noPframe: { title: "Run the block on the Main tab to see the plot." } };
</script>

<template>
  <!--
    `triadic` is the only categorical palette with enough colours for a residue
    alphabet: it carries all 27 base colours, where light/bright/dark carry 9 each
    and paired 18. Discrete colours are assigned `colors[idx % colors.length]`, so
    the 9-colour default reuses a colour every 9th residue — visible repetition
    across the 20 residues plus gap. Past 27 distinct states (many multi-residue
    insertions) it still wraps; graph-maker honours only a palette NAME for
    annotation tracks, not an explicit residue->colour map.

    The level switch forces a re-mount via `key`: the nt map keeps its own saved
    graph state, so a fresh mount applies that level's default-options to its
    read-only x and y axes.
  -->
  <GraphMaker
    v-if="tab === 'pooled'"
    :key="'pooled-' + level"
    v-model="graphState"
    chart-type="heatmap"
    :p-frame="app.model.outputs.stateHeatmapPf"
    :default-options="pooledDefaults"
    :default-palette="{ categorical: 'triadic' }"
    :meta-column-predicate="metaColumnPredicate"
    :readonly-inputs="['x', 'y']"
    :status-text="notRun"
  >
    <template #titleLineSlot>
      <div class="state-heatmap__controls">
        <PlTabs v-model="tab" :options="TABS" :top-line="false" />
        <PlBtnGroup v-if="showLevelSwitch" v-model="level" :options="levelOptions" />
      </div>
    </template>
  </GraphMaker>

  <GraphMaker
    v-else
    :key="'perSample-' + level"
    v-model="perSampleGraphState"
    chart-type="heatmap"
    :p-frame="app.model.outputs.stateHeatmapPf"
    :default-options="perSampleDefaults"
    :default-palette="{ categorical: 'triadic' }"
    :meta-column-predicate="metaColumnPredicate"
    :readonly-inputs="['x', 'y']"
    :status-text="notRun"
  >
    <template #titleLineSlot>
      <div class="state-heatmap__controls">
        <PlTabs v-model="tab" :options="TABS" :top-line="false" />
        <PlBtnGroup v-if="showLevelSwitch" v-model="level" :options="levelOptions" />
      </div>
    </template>
  </GraphMaker>
</template>

<style scoped>
.state-heatmap__controls {
  display: flex;
  align-items: center;
  gap: 12px;
}
</style>
