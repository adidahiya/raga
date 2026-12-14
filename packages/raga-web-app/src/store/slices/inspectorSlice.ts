import type { AppStoreSliceCreator } from "../zustandUtils";

export interface InspectorState {
  /** Whether the right-side Track Inspector panel is open (persisted in localStorage, default false) */
  isInspectorOpen: boolean;
  /** Currently selected track IDs in the Track Table (drives Track Inspector, independent of Now Playing) */
  inspectedTrackIds: number[];
}

export interface InspectorActions {
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectedTrackIds: (trackIds: number[]) => void;
}

export const createInspectorSlice: AppStoreSliceCreator<InspectorState & InspectorActions> = (
  set,
  get,
) => ({
  isInspectorOpen: false,
  inspectedTrackIds: [],

  setInspectorOpen: (isInspectorOpen) => {
    set({ isInspectorOpen });
  },

  toggleInspector: () => {
    set((state) => {
      state.isInspectorOpen = !state.isInspectorOpen;
    });
  },

  setInspectedTrackIds: (inspectedTrackIds) => {
    const prev = get().inspectedTrackIds;
    if (
      prev.length === inspectedTrackIds.length &&
      prev.every((id, i) => id === inspectedTrackIds[i])
    ) {
      return;
    }
    set({ inspectedTrackIds });
  },
});
