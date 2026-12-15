import { Popover, PopoverAnchor, PopoverContent } from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import { type CellClickedEventArgs } from "@glideapps/glide-data-grid";
import { useCallback, useRef, useState } from "react";

import { appStore } from "../../store/appStore";
import TrackRowContextMenu from "./trackRowContextMenu";

export interface UseTrackTableContextMenuOptions {
  containerElement: React.RefObject<HTMLElement | null>;
  getTrackAtDisplayRow: (rowIndex: number) => TrackDefinition | undefined;
}

export interface UseTrackTableContextMenuReturnValue {
  handleContextMenu: (args: CellClickedEventArgs) => void;
  isContextMenuOpen: boolean;
  contextMenuElement: React.ReactNode;
}

interface ContextMenuState {
  track: TrackDefinition;
  clientX: number;
  clientY: number;
}

interface VirtualAnchor {
  getBoundingClientRect: () => DOMRect;
}

/**
 * Anchors a Radix Popover to virtual pointer coordinates inside the main React tree,
 * avoiding a separate createRoot() or synthetic DOM events for canvas-rendered rows.
 */
export default function useTrackTableContextMenu({
  getTrackAtDisplayRow,
}: UseTrackTableContextMenuOptions): UseTrackTableContextMenuReturnValue {
  const setActiveTrackId = appStore.use.setActiveTrackId();
  const [menuState, setMenuState] = useState<ContextMenuState | undefined>(undefined);
  const coordsRef = useRef({ x: 0, y: 0 });
  const virtualAnchorRef = useRef<VirtualAnchor>({
    getBoundingClientRect: () =>
      DOMRect.fromRect({ x: coordsRef.current.x, y: coordsRef.current.y, width: 0, height: 0 }),
  });

  const handleClose = useCallback(() => {
    setMenuState(undefined);
  }, []);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setMenuState(undefined);
    }
  }, []);

  const handleContextMenu = useCallback(
    (args: CellClickedEventArgs) => {
      const [_, rowIndex] = args.location;
      const newActiveTrackDef = getTrackAtDisplayRow(rowIndex);
      if (newActiveTrackDef === undefined) {
        return;
      }

      setActiveTrackId(newActiveTrackDef["Track ID"]);
      const clientX = args.bounds.x + args.localEventX;
      const clientY = args.bounds.y + args.localEventY;
      coordsRef.current = { x: clientX, y: clientY };
      setMenuState({ track: newActiveTrackDef, clientX, clientY });
    },
    [setActiveTrackId, getTrackAtDisplayRow],
  );

  const isContextMenuOpen = menuState !== undefined;
  const contextMenuElement = (
    <Popover open={isContextMenuOpen} onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={virtualAnchorRef} />
      <PopoverContent side="bottom" align="start" sideOffset={0} className="min-w-[200px] p-1">
        {menuState === undefined ? null : (
          <TrackRowContextMenu track={menuState.track} close={handleClose} />
        )}
      </PopoverContent>
    </Popover>
  );

  return {
    handleContextMenu,
    isContextMenuOpen,
    contextMenuElement,
  };
}
