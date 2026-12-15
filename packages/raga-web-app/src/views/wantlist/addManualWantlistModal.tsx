import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
  toast,
} from "@adahiya/raga-design-system";
import { useState } from "react";

export interface AddManualWantlistModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (input: {
    artist: string;
    title: string;
    album?: string;
    notes?: string;
  }) => Promise<void>;
}

export function AddManualWantlistModal({ open, onOpenChange, onAdd }: AddManualWantlistModalProps) {
  const [artist, setArtist] = useState("");
  const [title, setTitle] = useState("");
  const [album, setAlbum] = useState("");
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length === 0) {
      return;
    }
    setIsSubmitting(true);
    try {
      await onAdd({
        artist: artist.trim(),
        title: title.trim(),
        album: album.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      setArtist("");
      setTitle("");
      setAlbum("");
      setNotes("");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add track to Wantlist");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Track to Wantlist</DialogTitle>
          <DialogDescription>
            Capture a track heard in a DJ set, NTS mix, or Shazam so Raga can track it until it
            lands on your SSD.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="wantlist-add-artist"
              className="text-body-xs font-medium text-text-muted"
            >
              Artist
            </label>
            <Input
              id="wantlist-add-artist"
              value={artist}
              placeholder="e.g. Maurizio"
              onChange={(e) => {
                setArtist(e.target.value);
              }}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="wantlist-add-title"
              className="text-body-xs font-medium text-text-muted"
            >
              Title *
            </label>
            <Input
              id="wantlist-add-title"
              value={title}
              placeholder='e.g. M04A (Full 12" Length)'
              required
              onChange={(e) => {
                setTitle(e.target.value);
              }}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="wantlist-add-album"
              className="text-body-xs font-medium text-text-muted"
            >
              Release / Album (optional)
            </label>
            <Input
              id="wantlist-add-album"
              value={album}
              placeholder="e.g. M-Series"
              onChange={(e) => {
                setAlbum(e.target.value);
              }}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="wantlist-add-notes"
              className="text-body-xs font-medium text-text-muted"
            >
              Notes (optional)
            </label>
            <Textarea
              id="wantlist-add-notes"
              value={notes}
              rows={2}
              placeholder="e.g. Check Bandcamp or Hard Wax"
              onChange={(e) => {
                setNotes(e.target.value);
              }}
            />
          </div>

          <DialogFooter>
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
              disabled={isSubmitting || title.trim().length === 0}
            >
              Add to Queue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
AddManualWantlistModal.displayName = "AddManualWantlistModal";
