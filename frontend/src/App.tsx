import { useCallback, useEffect, useRef, useState } from "react";
import { PDFUploader } from "./components/PDFUploader";
import { AudioPlayer } from "./components/AudioPlayer";
import { ChapterList, type Chapter } from "./components/ChapterList";
import "./App.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

type Phase = "select" | "analyzing" | "ready" | "convert" | "done";

function App() {
  const [phase, setPhase] = useState<Phase>("select");
  const [file, setFile] = useState<File | null>(null);
  const [voice, setVoice] = useState("af_heart");
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [selectedChapter, setSelectedChapter] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const convertKeyRef = useRef(0);

  const handleFileSelected = useCallback((f: File) => {
    setFile(f);
    setError(null);
    setPhase("analyzing");
  }, []);

  // Analyze the PDF after file selection
  useEffect(() => {
    if (phase !== "analyzing" || !file) return;
    let cancelled = false;

    const analyze = async () => {
      try {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(`${API_BASE}/api/analyze`, {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          const text = await res.text();
          throw new Error(text || `Server error ${res.status}`);
        }

        const data = await res.json();
        if (cancelled) return;
        setTotalPages(data.total_pages);
        setChapters(data.chapters || []);
        setPhase("ready");
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "Analysis failed";
        setError(msg);
        setPhase("select");
      }
    };

    analyze();
    return () => { cancelled = true; };
  }, [phase, file]);

  const handleChapterSelect = useCallback(
    (chapter: Chapter) => {
      setSelectedChapter(chapter.chapter);
      setPhase("convert");
      setError(null);
      convertKeyRef.current++;
    },
    []
  );

  const handleStream = useCallback(
    async (abort: AbortSignal): Promise<ReadableStream<Uint8Array>> => {
      if (!file) throw new Error("No file selected");
      if (!selectedChapter) throw new Error("No chapter selected");

      // Find the start page from the selected chapter
      const ch = chapters.find((c) => c.chapter === selectedChapter);
      const startPage = ch?.page ?? 1;

      const formData = new FormData();
      formData.append("file", file);
      formData.append("voice", voice);
      formData.append("start_page", String(startPage));

      const res = await fetch(`${API_BASE}/api/convert`, {
        method: "POST",
        body: formData,
        signal: abort,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Server error ${res.status}`);
      }

      return res.body!;
    },
    [file, voice, chapters, selectedChapter]
  );

  const handleDone = useCallback(() => {
    setPhase("done");
  }, []);

  const handleError = useCallback((msg: string) => {
    setError(msg);
    setPhase("ready");
  }, []);

  const handleReset = useCallback(() => {
    setPhase("select");
    setFile(null);
    setError(null);
    setChapters([]);
    setSelectedChapter(null);
    setTotalPages(0);
  }, []);

  const showChapters = phase === "ready" || phase === "convert" || phase === "done";

  return (
    <div className="app">
      <header className="app-header">
        <img
          src="/abe-portrait.jpg"
          alt="Abraham Lincoln"
          className="header-portrait"
        />
        <div className="header-title">
          <h1>
            <span className="accent-letter">A</span>
            <span>udio </span>
            <span className="accent-letter">B</span>
            <span>ook </span>
            <span className="accent-letter">E</span>
            <span>njoyer</span>
          </h1>
          <p className="subtitle">ABE &mdash; turn PDFs into spoken audiobooks</p>
        </div>
      </header>

      <main className="app-main">
        {phase !== "select" && file && (
          <button className="back-btn" onClick={handleReset}>
            ← New file
          </button>
        )}

        {(phase === "select" || phase === "analyzing") && (
          <section className="upload-section">
            <PDFUploader
              onFileSelected={handleFileSelected}
              disabled={phase === "analyzing"}
            />
            {phase === "analyzing" && (
              <div className="analyzing-banner">Analyzing PDF…</div>
            )}
          </section>
        )}

        {showChapters && chapters.length > 0 && (
          <div className="content-split">
            <ChapterList
              chapters={chapters}
              selectedChapter={selectedChapter}
              onSelect={handleChapterSelect}
              disabled={phase === "convert"}
            />

            <div className="content-main">
              {(phase === "ready" || phase === "convert" || phase === "done") && (
                <div className="voice-bar">
                  <label className="voice-label-inline">
                    Voice
                    <select
                      value={voice}
                      onChange={(e) => setVoice(e.target.value)}
                      disabled={phase === "convert"}
                    >
                      <option value="af_heart">American Female (Heart)</option>
                      <option value="af_bella">American Female (Bella)</option>
                      <option value="af_nicole">American Female (Nicole)</option>
                      <option value="am_michael">American Male (Michael)</option>
                    </select>
                  </label>
                  {phase === "ready" && (
                    <span className="voice-hint">
                      Pick a chapter to begin
                    </span>
                  )}
                </div>
              )}

              {phase === "ready" && chapters.length > 0 && (
                <div className="ready-placeholder">
                  <div className="ready-icon">🎧</div>
                  <p>Choose a chapter from the list to start listening</p>
                </div>
              )}

              {phase === "convert" && (
                <AudioPlayer
                  key={convertKeyRef.current}
                  onStartConversion={handleStream}
                  onDone={handleDone}
                  onError={handleError}
                />
              )}

              {phase === "done" && (
                <div className="done-section">
                  <p className="done-message">
                    ✓ Complete — your audiobook is ready
                  </p>
                  <button className="convert-btn" onClick={handleReset}>
                    Convert another PDF
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {error && <div className="error-banner">{error}</div>}
      </main>
    </div>
  );
}

export default App;
