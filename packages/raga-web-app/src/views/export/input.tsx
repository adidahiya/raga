import { Badge, Button } from "@adahiya/raga-design-system";
import { IoCheckmark } from "react-icons/io5";
import { useBoolean } from "usehooks-ts";

import LoadLibraryForm from "../../components/library/loadLibraryForm";
import { appStore } from "../../store/appStore";

export function Input() {
  const libraryInputFilepath = appStore.use.libraryInputFilepath();
  const { value: isSelectingNewLibrary, setTrue: setIsSelectingNewLibrary } = useBoolean(false);

  if (isSelectingNewLibrary) {
    return <LoadLibraryForm />;
  }

  return (
    <>
      <div>
        <Badge variant="neutral" className="text-success border-success/30 bg-success/10">
          <IoCheckmark />
          Loaded
        </Badge>
      </div>
      <span className="text-body-sm break-all text-text-secondary">{libraryInputFilepath}</span>
      <Button onClick={setIsSelectingNewLibrary}>Select new library</Button>
    </>
  );
}
