import { useCallback, useId, useRef, useState } from "react";

const ACCEPTED_NAMES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

export interface DroppedFile {
  name: string;
  size: number;
  bytes: Uint8Array;
}

interface DropZoneProps {
  onFile: (file: DroppedFile) => void;
}

/**
 * File intake. Reads bytes with FileReader only — nothing is ever sent over the
 * network, and the file name is treated as a hint, never as proof of format.
 */
export function DropZone({ onFile }: DropZoneProps) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();

  const accept = useCallback(
    async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      onFile({ name: file.name, size: file.size, bytes });
    },
    [onFile],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer.files.item(0);
      if (file) void accept(file);
    },
    [accept],
  );

  return (
    <>
      <button
        type="button"
        className="dropzone"
        data-dragging={dragging}
        aria-describedby={hintId}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span className="dropzone__icon" aria-hidden="true">
          ⬇
        </span>
        <span className="dropzone__headline">
          Drop a lockfile, or click to choose one
        </span>
        <span className="dropzone__hint" id={hintId}>
          The format is detected from the file contents, not from its name.
        </span>
        <span className="dropzone__formats">
          {ACCEPTED_NAMES.map((name) => (
            <span className="dropzone__format" key={name}>
              {name}
            </span>
          ))}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.item(0);
          if (file) void accept(file);
          event.target.value = "";
        }}
      />
    </>
  );
}
