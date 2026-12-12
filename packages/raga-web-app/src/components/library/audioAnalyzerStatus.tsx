import { Badge } from "@adahiya/raga-design-system";
import { IoCheckmark, IoReload } from "react-icons/io5";

import { appStore } from "../../store/appStore";

export default function AudioAnalyzerStatus() {
  const status = appStore.use.analyzerStatus();

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-body-sm text-text-muted">Analyzer</span>
      <Badge
        variant={status === "busy" ? "accent" : "neutral"}
        className={status === "busy" ? undefined : "text-success border-success/30 bg-success/10"}
      >
        {status === "busy" ? <IoReload /> : <IoCheckmark />}
        {status === "busy" ? "Busy…" : "Ready"}
      </Badge>
    </div>
  );
}
AudioAnalyzerStatus.displayName = "AudioAnalyzerStatus";
