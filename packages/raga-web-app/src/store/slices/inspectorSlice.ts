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
    set({ inspectedTrackIds });
  },
});
