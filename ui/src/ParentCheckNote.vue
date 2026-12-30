<script setup lang="ts">
import {
  isParentCheckPending,
  parentCheckIssue,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import { PlAlert, PlProgressCell } from "@platforma-sdk/ui-vue";
import { computed } from "vue";
import { useApp } from "./app";

const app = useApp();

// Read from data, as the Run gate reads it, so the note is shown exactly when Run is blocked.
const checking = computed(() => isParentCheckPending(app.model.data));
const issue = computed(() => parentCheckIssue(app.model.data));
</script>

<template>
  <div v-if="checking" :class="$style.checking">
    <PlProgressCell
      stage="running"
      step="Checking the parent sequences. Run is available once the check is done."
    />
  </div>
  <PlAlert v-else-if="issue" type="warn">{{ issue }}</PlAlert>
</template>

<style module>
/* PlProgressCell fills its parent, so the parent sets the height. */
.checking {
  flex-shrink: 0;
  height: 56px;
  border: 1px solid var(--border-color-div-grey);
  border-radius: 6px;
  overflow: hidden;
}

/* The text is longer than one line of the Settings panel. */
.checking :global(.progress-cell__stage) {
  text-wrap: wrap;
}
</style>
