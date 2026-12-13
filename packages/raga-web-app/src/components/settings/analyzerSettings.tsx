import { Switch } from "@adahiya/raga-design-system";
import { useCallback, useId } from "react";

import { appStore } from "../../store/appStore";

export function AnalyzerSettings() {
  const analyzeBPMPerTrack = appStore.use.analyzeBPMPerTrack();
  const setAnalyzeBPMPerTrack = appStore.use.setAnalyzeBPMPerTrack();
  const switchId = useId();

  const handleCheckedChange = useCallback(
    (checked: boolean) => {
      setAnalyzeBPMPerTrack(checked);
    },
    [setAnalyzeBPMPerTrack],
  );

  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-body-sm font-medium text-text-primary">Analysis</span>
      <label
        htmlFor={switchId}
        className="flex cursor-pointer items-center gap-2.5 text-body-sm text-text-secondary"
      >
        <Switch id={switchId} checked={analyzeBPMPerTrack} onCheckedChange={handleCheckedChange} />
        <span>Analyze BPM per track</span>
      </label>
    </div>
  );
}
