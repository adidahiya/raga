import type { AppStoreSliceCreator } from "../zustandUtils";

export type WorkspaceMode = "tracks" | "wantlist" | "export";

/**
 * High-level workspace layout, controlling which major mode or view is active.
 */
export interface WorkspaceState {
  /** @default "tracks" */
  workspaceMode: WorkspaceMode;
}

export interface WorkspaceActions {
  setWorkspaceMode: (mode: WorkspaceMode) => void;
}

export const createWorkspaceSlice: AppStoreSliceCreator<WorkspaceState & WorkspaceActions> = (
  set,
  _get,
) => ({
  workspaceMode: "tracks",

  setWorkspaceMode: (mode) => {
    set({ workspaceMode: mode });
  },
});
