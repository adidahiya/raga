import { Badge, SegmentedControl } from "@adahiya/raga-design-system";

import { appStore } from "../../store/appStore";

/**
 * Segmented control for app mode, to switch between:
 * - "tracks" view which allows exploring playlists and tracks
 * - "wantlist" view for the Apple Music / manual acquisition inbox
 * - "export" view which only shows playlist tree and streamlined view to export library data for other apps (rekordbox)
 */
export default function WorkspaceModeControl() {
  const workspaceMode = appStore.use.workspaceMode();
  const setWorkspaceMode = appStore.use.setWorkspaceMode();
  const matchCounts = appStore.use.wantlistMatchCandidateCounts();

  return (
    <div className="flex items-center gap-2">
      <SegmentedControl
        size="sm"
        value={workspaceMode}
        onChange={(value) => {
          setWorkspaceMode(value);
        }}
        data={[
          { value: "tracks", label: "Tracks" },
          {
            value: "wantlist",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <span>Discovery</span>
                {matchCounts.totalCount > 0 && (
                  <Badge
                    variant="accent"
                    aria-label={`${String(matchCounts.totalCount)} ready matches`}
                    className="h-4 min-w-4 px-1 text-[10px] leading-none"
                  >
                    {matchCounts.totalCount}
                  </Badge>
                )}
              </span>
            ),
          },
          { value: "export", label: "Export" },
        ]}
      />
    </div>
  );
}
WorkspaceModeControl.displayName = "WorkspaceModeControl";
