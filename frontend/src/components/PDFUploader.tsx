import { useCallback, useRef, useState } from "react";

interface PDFUploaderProps {
  onFileSelected: (file: File) => void;
  disabled: boolean;
}

export function PDFUploader({ onFileSelected, disabled }: PDFUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);

  const handleFile = useCallback(
    (file: File) => {
      if (file.type !== "application/pdf") {
        alert("Please select a PDF file.");
        return;
      }
      setFileName(file.name);
      onFileSelected(file);
    },
    [onFileSelected]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  return (
    <div
      className={`upload-zone ${dragOver ? "drag-over" : ""} ${disabled ? "disabled" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleChange}
        hidden
        disabled={disabled}
      />
      {fileName ? (
        <div className="upload-file-name">
          <span className="file-icon">📄</span>
          {fileName}
        </div>
      ) : (
        <div className="upload-prompt">
          <div className="upload-icon">↑</div>
          <p>Drop a PDF here or click to browse</p>
        </div>
      )}
    </div>
  );
}
