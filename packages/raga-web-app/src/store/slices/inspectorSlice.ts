import type { AppStoreSliceCreator } from "../zustandUtils";

export interface InspectorState {
  /** Whether the right-side Track Inspector panel is open (persisted in localStorage, default false) */
  isInspectorOpen: boolean;
}

export interface InspectorActions {
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
}

export const createInspectorSlice: AppStoreSliceCreator<InspectorState & InspectorActions> = (
  set,
) => ({
  isInspectorOpen: false,

  setInspectorOpen: (isInspectorOpen) => {
    set({ isInspectorOpen });
  },

  toggleInspector: () => {
    set((state) => {
      state.isInspectorOpen = !state.isInspectorOpen;
    });
  },
});
