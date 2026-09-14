import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import { type CellClickedEventArgs } from "@glideapps/glide-data-grid";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { appStore } from "../../store/appStore";
import TrackRowContextMenu from "./trackRowContextMenu";

export interface UseTrackTableContextMenuOptions {
  containerElement: React.RefObject<HTMLElement | null>;
  sortedTrackDefs: TrackDefinition[];
}


export interface UseTrackTableContextMenuReturnValue {
  handleContextMenu: (args: CellClickedEventArgs) => void;
  isContextMenuOpen: boolean;
}

interface ContextMenuRequest {
  track: TrackDefinition;
  clientX: number;
  clientY: number;
}

/**
 * The data grid owns the row DOM, so it cannot contain a ContextMenuTrigger.
 * Mount a small DS context-menu host separately and use its trigger as the
 * positioned bridge from grid coordinates to Radix's context-menu event.
 */
function TrackContextMenuHost({
  request,
  onRequestChange,
  onOpenChange,
}: {
  request: ContextMenuRequest | undefined;
  onRequestChange: (request: ContextMenuRequest | undefined) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (request === undefined) return;
    const trigger = triggerRef.current;
    if (trigger === null) return;

    trigger.style.left = `${request.clientX.toString()}px`;
    trigger.style.top = `${request.clientY.toString()}px`;
    trigger.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: request.clientX,
        clientY: request.clientY,
        button: 2,
      }),
    );
  }, [request]);

  const close = useCallback(() => {
    onRequestChange(undefined);
  }, [onRequestChange]);

  return (
    <ContextMenu
      onOpenChange={(nextOpen: boolean) => {
        onOpenChange(nextOpen);
        if (!nextOpen) onRequestChange(undefined);
      }}
    >
      <ContextMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          className="fixed z-[-1] h-px w-px opacity-0"
        />
      </ContextMenuTrigger>
      <ContextMenuContent>
        {request === undefined ? null : (
          <TrackRowContextMenu track={request.track} close={close} />
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export default function useTrackTableContextMenu({
  sortedTrackDefs,
}: UseTrackTableContextMenuOptions): UseTrackTableContextMenuReturnValue {
  const setActiveTrackId = appStore.use.setActiveTrackId();
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
  const [request, setRequest] = useState<ContextMenuRequest | undefined>(undefined);

  useEffect(() => {
    const host = document.createElement("div");
    host.setAttribute("data-raga-track-context-menu", "");
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(
      <TrackContextMenuHost
        request={request}
        onRequestChange={setRequest}
        onOpenChange={setIsContextMenuOpen}
      />,
    );

    return () => {
      root.unmount();
      host.remove();
    };
  }, [request]);

  const handleContextMenu = useCallback(
    (args: CellClickedEventArgs) => {
      const [_, rowIndex] = args.location;
      const newActiveTrackDef = sortedTrackDefs[rowIndex] as TrackDefinition | undefined;
      setActiveTrackId(newActiveTrackDef?.["Track ID"]);

      if (newActiveTrackDef !== undefined) {
        setRequest({
          track: newActiveTrackDef,
          clientX: args.bounds.x + args.localEventX,
          clientY: args.bounds.y + args.localEventY,
        });
      }
    },
    [setActiveTrackId, setRequest, sortedTrackDefs],
  );

  return {
    handleContextMenu,
    isContextMenuOpen,
  };
}
