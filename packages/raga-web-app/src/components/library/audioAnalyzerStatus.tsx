import { Badge } from "@adahiya/raga-design-system";
import { IoCheckmark, IoReload } from "react-icons/io5";

import { appStore } from "../../store/appStore";
import { isAnalysisQueueActive } from "../../store/slices/audioAnalyzerSlice";

export default function AudioAnalyzerStatus() {
  const status = appStore.use.analyzerStatus();
  const analysisQueue = appStore.use.analysisQueue();
  const isQueueActive = isAnalysisQueueActive(analysisQueue);
  const processedCount = analysisQueue.completedCount + analysisQueue.failedCount;
  const busyLabel =
    isQueueActive && analysisQueue.totalCount > 0
      ? `Busy (${Math.min(processedCount + 1, analysisQueue.totalCount).toString()}/${analysisQueue.totalCount.toString()})`
      : "Busy…";

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-body-sm text-text-muted">Analyzer</span>
      <Badge
        variant={status === "busy" ? "accent" : "neutral"}
        className={status === "busy" ? undefined : "text-success border-success/30 bg-success/10"}
      >
        {status === "busy" ? <IoReload /> : <IoCheckmark />}
        {status === "busy" ? busyLabel : "Ready"}
      </Badge>
    </div>
  );
}
AudioAnalyzerStatus.displayName = "AudioAnalyzerStatus";
