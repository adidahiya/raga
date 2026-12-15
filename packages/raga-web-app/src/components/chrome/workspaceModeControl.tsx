import { Badge, SegmentedControl } from "@adahiya/raga-design-system";
import { useMemo } from "react";

import { appStore } from "../../store/appStore";
import { useWorkspaceNavHotkeys, WORKSPACE_NAV_TABS } from "./workspaceNavigation";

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

  useWorkspaceNavHotkeys(WORKSPACE_NAV_TABS, setWorkspaceMode);

  const data = useMemo(
    () =>
      WORKSPACE_NAV_TABS.map((tab) => {
        const Icon = tab.icon;
        return {
          value: tab.value,
          label: (
            <span className="inline-flex items-center gap-control-gap">
              <Icon className="size-icon-md shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
              {tab.value === "wantlist" && matchCounts.totalCount > 0 && (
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
        };
      }),
    [matchCounts.totalCount],
  );

  return (
    <div className="flex items-center gap-2">
      <SegmentedControl
        size="sm"
        value={workspaceMode}
        onChange={(value) => {
          setWorkspaceMode(value);
        }}
        data={data}
      />
    </div>
  );
}
WorkspaceModeControl.displayName = "WorkspaceModeControl";
