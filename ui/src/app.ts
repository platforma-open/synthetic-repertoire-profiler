import {
  parentCheckRequest,
  platforma,
} from "@platforma-open/milaboratories.synthetic-repertoire-profiler.model";
import { defineAppV3 } from "@platforma-sdk/ui-vue";
import { computed, watch } from "vue";
import KnownVariantsAaPage from "./KnownVariantsAaPage.vue";
import KnownVariantsNtPage from "./KnownVariantsNtPage.vue";
import MainPage from "./MainPage.vue";
import MutationHistogramPage from "./MutationHistogramPage.vue";
import QcReportPage from "./QcReportPage.vue";
import StateHeatmapPage from "./StateHeatmapPage.vue";

export const sdkPlugin = defineAppV3(platforma, (app) => {
  syncSubtitleLabel(app.model);
  syncParentCheck(app.model);

  return {
    routes: {
      "/": () => MainPage,
      "/qc": () => QcReportPage,
      "/mutation-histogram": () => MutationHistogramPage,
      "/state-heatmap": () => StateHeatmapPage,
      "/known-variants-nt": () => KnownVariantsNtPage,
      "/known-variants-aa": () => KnownVariantsAaPage,
    },
  };
});

export const useApp = sdkPlugin.useApp;

type AppModel = ReturnType<typeof useApp>["model"];

// `.subtitle` is args-only, so the selected dataset's name is kept in data. It
// never reaches args, so following the pool here cannot stale the block.
// The stored label is watched too: applyParams clears it when params pick another
// dataset, and that dataset may carry the same name, leaving the resolved label as it was.
function syncSubtitleLabel(model: AppModel) {
  // "" when no dataset is picked; undefined while the picked dataset is not among
  // the options yet.
  const subtitleLabel = computed<string | undefined>(() => {
    const ref = model.data.input;
    if (!ref) return "";
    return model.outputs.inputOptions?.find(
      (o) => o.ref.blockId === ref.blockId && o.ref.name === ref.name,
    )?.label;
  });

  watch(
    [subtitleLabel, () => model.data.subtitleLabel],
    ([label, stored]) => {
      if (label !== undefined && label !== stored) model.data.subtitleLabel = label;
    },
    { immediate: true },
  );
}

/**
 * Copies the prerun's parent check into data, where the Run gate reads it, and until it arrives
 * marks it as awaited, which holds Run. A check that failed is not awaited: the run then reports
 * the error itself. Every value follows from the outputs and the settings, so all open windows
 * write the same. None reaches args or the prerun args, so this cannot start another check.
 */
function syncParentCheck(model: AppModel) {
  watch(
    () => {
      const key = parentCheckRequest(model.data)?.key;
      const found = model.outputs.parentCheck;
      const { parentCheck, prerunFileImports } = model.outputErrors;
      return {
        key,
        // As text: the SDK patches outputs in place.
        found: key !== undefined && found?.key === key ? JSON.stringify(found) : undefined,
        failed: parentCheck !== undefined || prerunFileImports !== undefined,
      };
    },
    ({ key, found, failed }) => {
      if (key === undefined) return;
      const { data } = model;
      if (found !== undefined) {
        if (JSON.stringify(data.parentCheck) !== found) data.parentCheck = JSON.parse(found);
        return;
      }
      const awaited = failed ? undefined : key;
      if (data.parentCheckAwaited !== awaited) data.parentCheckAwaited = awaited;
    },
    { immediate: true },
  );
}
