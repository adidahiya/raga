import {
  Collapsible,
  CollapsibleContent,
  IconButton,
  Input,
  Separator,
} from "@adahiya/raga-design-system";
import classNames from "classnames";
import { memo, useCallback, useEffect, useRef } from "react";
import { IoChevronUp } from "react-icons/io5";

import { appStore } from "../../store/appStore";
import styles from "./trackTableFilterBar.module.scss";

interface TrackTableFilterBarProps {
  query: string;
  onClose?: () => void;
  onQueryChange: (query: string) => void;
}

export const TrackTableFilterBar = memo(
  ({ query, onClose, onQueryChange }: TrackTableFilterBarProps) => {
    const isVisible = appStore.use.trackTableFilterVisible();
    const setIsVisible = appStore.use.setTrackTableFilterVisible();

    const inputElement = useRef<HTMLInputElement>(null);

    useEffect(() => {
      if (isVisible) {
        inputElement.current?.focus();
      }
    }, [isVisible]);

    const hideTableFilterBar = useCallback(() => {
      setIsVisible(false);
      onClose?.();
    }, [onClose, setIsVisible]);

    const handleInputChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        onQueryChange(e.target.value);
      },
      [onQueryChange],
    );

    return (
      <Collapsible open={isVisible}>
        <CollapsibleContent>
          <div className="flex items-center justify-end gap-2 px-2 py-1">
            <span className="text-body-sm text-text-secondary">Filter table</span>
            <Input
              className={classNames("h-control-sm w-[300px] rounded-pill", styles.filterInput)}
              ref={inputElement}
              type="search"
              placeholder="Search track names, artists, albums..."
              value={query}
              onChange={handleInputChange}
            />
            <IconButton
              onClick={hideTableFilterBar}
              size="sm"
              variant="ghost"
              aria-label="Hide filter bar"
            >
              <IoChevronUp />
            </IconButton>
          </div>
          <Separator orientation="horizontal" />
        </CollapsibleContent>
      </Collapsible>
    );
  },
);
TrackTableFilterBar.displayName = "TrackTableFilterBar";
