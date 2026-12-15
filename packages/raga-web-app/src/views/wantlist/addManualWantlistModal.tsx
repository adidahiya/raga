import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  toast,
} from "@adahiya/raga-design-system";
import { useEffect, useRef, useState } from "react";
import { IoAdd, IoClose } from "react-icons/io5";

export interface ManualWantlistTrackDraft {
  artist: string;
  title: string;
  album?: string;
  notes?: string;
}

export interface AddManualWantlistModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddBatch: (items: ManualWantlistTrackDraft[]) => Promise<void>;
}

interface DraftRow {
  rowId: number;
  artist: string;
  title: string;
  album: string;
  notes: string;
}

let nextRowId = 1;

function createEmptyRow(): DraftRow {
  const rowId = nextRowId;
  nextRowId += 1;
  return { rowId, artist: "", title: "", album: "", notes: "" };
}

export function AddManualWantlistModal({
  open,
  onOpenChange,
  onAddBatch,
}: AddManualWantlistModalProps) {
  const [rows, setRows] = useState<DraftRow[]>(() => [createEmptyRow()]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<{
    rowId: number;
    field: "artist" | "title";
  } | null>(null);

  const artistRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const titleRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  useEffect(() => {
    if (pendingFocus === null) {
      return;
    }
    const target =
      pendingFocus.field === "artist"
        ? artistRefs.current.get(pendingFocus.rowId)
        : titleRefs.current.get(pendingFocus.rowId);
    if (target !== undefined) {
      target.focus();
      setPendingFocus(null);
    }
  }, [rows, pendingFocus]);

  const validDrafts: ManualWantlistTrackDraft[] = rows
    .filter((row) => row.title.trim().length > 0)
    .map((row) => ({
      artist: row.artist.trim(),
      title: row.title.trim(),
      album: row.album.trim() || undefined,
      notes: row.notes.trim() || undefined,
    }));

  const updateRow = (rowId: number, field: keyof Omit<DraftRow, "rowId">, value: string) => {
    setRows((prev) => prev.map((row) => (row.rowId === rowId ? { ...row, [field]: value } : row)));
  };

  const addEmptyRowAndFocus = () => {
    const newRow = createEmptyRow();
    setRows((prev) => [...prev, newRow]);
    setPendingFocus({ rowId: newRow.rowId, field: "artist" });
  };

  const removeRow = (rowId: number) => {
    setRows((prev) => {
      if (prev.length <= 1) {
        return [createEmptyRow()];
      }
      return prev.filter((row) => row.rowId !== rowId);
    });
  };

  const submitAll = async () => {
    if (validDrafts.length === 0 || isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    try {
      await onAddBatch(validDrafts);
      setRows([createEmptyRow()]);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add tracks to Wantlist");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRowKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number) => {
    if (e.key !== "Enter") {
      return;
    }
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) {
      void submitAll();
      return;
    }
    const row = rows[rowIndex] as DraftRow | undefined;
    if (row === undefined) {
      return;
    }
    if (row.title.trim().length === 0) {
      titleRefs.current.get(row.rowId)?.focus();
      return;
    }
    const nextRow = rows[rowIndex + 1] as DraftRow | undefined;
    if (nextRow !== undefined) {
      artistRefs.current.get(nextRow.rowId)?.focus();
    } else {
      addEmptyRowAndFocus();
    }
  };

  const handleSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    void submitAll();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add Tracks to Wantlist</DialogTitle>
          <DialogDescription>
            One line per track. Press Enter to jump to a new line, or Cmd+Enter to add all at once.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-2.5">
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-0.5">
            {rows.map((row, idx) => (
              <div key={row.rowId} className="flex items-center gap-1.5">
                <Input
                  ref={(el) => {
                    if (el !== null) artistRefs.current.set(row.rowId, el);
                    else artistRefs.current.delete(row.rowId);
                  }}
                  aria-label={`Artist (row ${String(idx + 1)})`}
                  value={row.artist}
                  placeholder="Artist"
                  className="min-w-0 flex-[1.1]"
                  autoFocus={idx === 0}
                  onChange={(e) => {
                    updateRow(row.rowId, "artist", e.target.value);
                  }}
                  onKeyDown={(e) => {
                    handleRowKeyDown(e, idx);
                  }}
                />
                <Input
                  ref={(el) => {
                    if (el !== null) titleRefs.current.set(row.rowId, el);
                    else titleRefs.current.delete(row.rowId);
                  }}
                  aria-label={`Title (row ${String(idx + 1)})`}
                  value={row.title}
                  placeholder="Title *"
                  className="min-w-0 flex-[1.5]"
                  onChange={(e) => {
                    updateRow(row.rowId, "title", e.target.value);
                  }}
                  onKeyDown={(e) => {
                    handleRowKeyDown(e, idx);
                  }}
                />
                <Input
                  aria-label={`Album (row ${String(idx + 1)})`}
                  value={row.album}
                  placeholder="Album (optional)"
                  className="min-w-0 flex-1"
                  onChange={(e) => {
                    updateRow(row.rowId, "album", e.target.value);
                  }}
                  onKeyDown={(e) => {
                    handleRowKeyDown(e, idx);
                  }}
                />
                <Input
                  aria-label={`Notes (row ${String(idx + 1)})`}
                  value={row.notes}
                  placeholder="Notes (optional)"
                  className="min-w-0 flex-1"
                  onChange={(e) => {
                    updateRow(row.rowId, "notes", e.target.value);
                  }}
                  onKeyDown={(e) => {
                    handleRowKeyDown(e, idx);
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={rows.length === 1 && row.artist.length === 0 && row.title.length === 0}
                  aria-label={`Remove row ${String(idx + 1)}`}
                  onClick={() => {
                    removeRow(row.rowId);
                  }}
                >
                  <IoClose size={14} aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>

          <DialogFooter className="flex items-center justify-between sm:justify-between">
            <Button type="button" size="sm" variant="ghost" onClick={addEmptyRowAndFocus}>
              <IoAdd size={14} aria-hidden="true" />
              <span>Add line</span>
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  onOpenChange(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={isSubmitting || validDrafts.length === 0}
              >
                {validDrafts.length <= 1
                  ? "Add to Wantlist"
                  : `Add ${String(validDrafts.length)} Tracks`}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
AddManualWantlistModal.displayName = "AddManualWantlistModal";
