import { useEffect, useRef, useState, useCallback } from "react";
import { SeekBar, type ChapterMarker } from "./SeekBar";

interface AudioPlayerProps {
  onStartConversion: (
    abort: AbortSignal
  ) => ReadableStream<Uint8Array> | Promise<ReadableStream<Uint8Array>>;
  onDone: () => void;
  onError: (msg: string) => void;
}

type PlayState =
  | "preloading"
  | "playing"
  | "paused"
  | "buffering"
  | "done"
  | "error";

interface Chapter {
  chapter: number;
  page: number;
  title: string;
}

const STALL_THRESHOLD = 3;
const RESUME_THRESHOLD = 5;

function concatFloat32(arrays: Float32Array[]): Float32Array {
  let len = 0;
  for (const a of arrays) len += a.length;
  const r = new Float32Array(len);
  let off = 0;
  for (const a of arrays) {
    r.set(a, off);
    off += a.length;
  }
  return r;
}

export function AudioPlayer({
  onStartConversion,
  onDone,
  onError,
}: AudioPlayerProps) {
  const ctxRef = useRef<AudioContext | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const totalSamplesRef = useRef(0);
  const sampleRateRef = useRef(24000);

  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartCtxRef = useRef(0);
  const offsetAtStartRef = useRef(0);
  const pausedOffsetRef = useRef(0);
  const playStateRef = useRef<PlayState>("preloading");

  const chaptersRef = useRef<Chapter[]>([]);
  const chapterMarkersRef = useRef<ChapterMarker[]>([]);
  const chMarkerTimeAccRef = useRef(0);

  const doneRef = useRef(false);
  const mountedRef = useRef(true);
  const preloadedChapterRef = useRef(0);

  // React state
  const [playState, setPlayState] = useState<PlayState>("preloading");
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [chapterMarkers, setChapterMarkers] = useState<ChapterMarker[]>([]);
  const [currentChapter, setCurrentChapter] = useState(0);
  const [preloadInfo, setPreloadInfo] = useState("");

  // ---- Build AudioBuffer from all accumulated PCM, play at offsetSec ----
  const playFrom = useCallback((offsetSec: number) => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    if (sourceRef.current) {
      try { sourceRef.current.stop(); } catch { /* ok */ }
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }
    const all = concatFloat32(pcmChunksRef.current);
    if (all.length === 0) return;
    const sr = sampleRateRef.current;
    const dur = all.length / sr;
    const clamped = Math.max(0, Math.min(offsetSec, dur));
    const buf = ctx.createBuffer(1, all.length, sr);
    buf.getChannelData(0).set(all);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0, clamped);
    sourceRef.current = src;
    playStartCtxRef.current = ctx.currentTime;
    offsetAtStartRef.current = clamped;
    pausedOffsetRef.current = 0;
  }, []);

  const getPlayhead = useCallback((): number => {
    const ctx = ctxRef.current;
    if (!ctx) return 0;
    if (playStateRef.current === "playing") {
      const elapsed = ctx.currentTime - playStartCtxRef.current;
      return offsetAtStartRef.current + elapsed;
    }
    return pausedOffsetRef.current;
  }, []);

  // ---- Stall detection ----
  const checkStall = useCallback(() => {
    if (playStateRef.current !== "playing") return;
    const head = getPlayhead();
    const bufEnd = totalSamplesRef.current / sampleRateRef.current;
    if (bufEnd - head < STALL_THRESHOLD && !doneRef.current) {
      const ctx = ctxRef.current;
      if (ctx && sourceRef.current) {
        try { sourceRef.current.stop(); } catch { /* ok */ }
      }
      pausedOffsetRef.current = head;
      ctx?.suspend();
      playStateRef.current = "buffering";
      setPlayState("buffering");
    }
  }, [getPlayhead]);

  const tryResume = useCallback(() => {
    if (playStateRef.current !== "buffering") return;
    const head = pausedOffsetRef.current;
    const bufEnd = totalSamplesRef.current / sampleRateRef.current;
    if (bufEnd - head >= RESUME_THRESHOLD || doneRef.current) {
      const ctx = ctxRef.current;
      if (!ctx) return;
      ctx.resume().then(() => {
        playStateRef.current = "playing";
        setPlayState("playing");
        playFrom(head);
      });
    }
  }, [playFrom]);

  // ---- Seek ----
  const handleSeek = useCallback(
    (time: number) => {
      const ctx = ctxRef.current;
      if (!ctx) return;
      const sr = sampleRateRef.current;
      const max = totalSamplesRef.current / sr;
      const t = Math.max(0, Math.min(time, max));
      const wasPlaying = playStateRef.current === "playing";
      pausedOffsetRef.current = t;
      offsetAtStartRef.current = t;
      playStartCtxRef.current = ctx.currentTime;
      if (wasPlaying) {
        playFrom(t);
        requestAnimationFrame(checkStall);
      }
    },
    [playFrom, checkStall]
  );

  // ---- Play / pause ----
  const togglePause = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const state = playStateRef.current;
    if (state === "playing") {
      const head = getPlayhead();
      pausedOffsetRef.current = head;
      if (sourceRef.current) { try { sourceRef.current.stop(); } catch { /* ok */ } }
      ctx.suspend();
      playStateRef.current = "paused";
      setPlayState("paused");
    } else if (state === "paused" || state === "preloading") {
      const offset = state === "paused" ? pausedOffsetRef.current : 0;
      ctx.resume().then(() => {
        playStateRef.current = "playing";
        setPlayState("playing");
        playFrom(offset);
      });
    } else if (state === "buffering") {
      const offset = pausedOffsetRef.current;
      ctx.resume().then(() => {
        playStateRef.current = "playing";
        setPlayState("playing");
        playFrom(offset);
      });
    }
  }, [getPlayhead, playFrom]);

  // ---- SSE streaming ----
  useEffect(() => {
    const abort = new AbortController();
    mountedRef.current = true;
    doneRef.current = false;
    preloadedChapterRef.current = 0;
    chapterMarkersRef.current = [];
    chMarkerTimeAccRef.current = 0;
    const firstChapterSeen = { current: 0 };

    const run = async () => {
      try {
        const stream = await onStartConversion(abort.signal);
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        let buf = "";

        const ctx = new AudioContext({ sampleRate: 24000 });
        ctxRef.current = ctx;
        sampleRateRef.current = ctx.sampleRate;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            let data: Record<string, unknown>;
            try { data = JSON.parse(line.slice(6)); } catch { continue; }

            if (data.type === "meta") {
              if (data.chapters) {
                chaptersRef.current = data.chapters as Chapter[];
              }
            } else if (data.type === "chapter") {
              const chNum = data.chapter as number;
              const audioTime = data.audio_time as number;

              if (chNum > 0) {
                chMarkerTimeAccRef.current = audioTime;

                const marker: ChapterMarker = {
                  page: data.page as number,
                  time: audioTime,
                  label: `Ch.${chNum}: ${(data.title as string) || ""}`,
                  chapter: chNum,
                };
                chapterMarkersRef.current.push(marker);

                if (firstChapterSeen.current === 0) {
                  firstChapterSeen.current = chNum;
                  const chs = chaptersRef.current;
                  const info = chs.find((c) => c.chapter === chNum);
                  if (info) {
                    setPreloadInfo(
                      `Pre-loading Chapter ${info.chapter}: ${info.title}…`
                    );
                  }
                } else if (playStateRef.current === "preloading" && chNum !== firstChapterSeen.current) {
                  preloadedChapterRef.current = chNum;
                  playStateRef.current = "paused";
                  setPlayState("paused");
                  setPreloadInfo("");
                }
              }
              setChapterMarkers([...chapterMarkersRef.current]);

            } else if (data.type === "audio") {
              let b64 = data.data as string;
              const pad = b64.length % 4;
              if (pad) b64 += "=".repeat(4 - pad);
              const bin = atob(b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

              ctx.decodeAudioData(bytes.buffer).then((ab) => {
                if (!mountedRef.current) return;
                const pcm = ab.getChannelData(0);
                pcmChunksRef.current.push(pcm);
                totalSamplesRef.current += pcm.length;

                const dur = totalSamplesRef.current / ctx.sampleRate;
                setBuffered(dur);
                setTotalDuration(dur);

                const state = playStateRef.current;
                if (state === "buffering") {
                  tryResume();
                }
                if (state === "preloading") {
                  setPreloadInfo(
                    `Loading first chapter… ${Math.floor(dur)}s buffered`
                  );
                }
              });

            } else if (data.type === "done") {
              doneRef.current = true;
              if (playStateRef.current === "preloading") {
                playStateRef.current = "paused";
                setPlayState("paused");
                setPreloadInfo("");
              }
              setPlayState("done");
              onDone();
            }
          }
        }
      } catch (err: unknown) {
        if (!mountedRef.current || (err as Error)?.name === "AbortError") return;
        const msg = err instanceof Error ? err.message : "Conversion failed";
        playStateRef.current = "error";
        setPlayState("error");
        onError(msg);
      }
    };

    run();

    // RAF — update currentTime every frame
    const tick = () => {
      if (!mountedRef.current) return;
      const ctx = ctxRef.current;
      const state = playStateRef.current;
      if (ctx && state === "playing" && sourceRef.current) {
        const elapsed = ctx.currentTime - playStartCtxRef.current;
        const pos = offsetAtStartRef.current + elapsed;
        const max = totalSamplesRef.current / ctx.sampleRate;
        setCurrentTime(Math.min(pos, max));

        // Update current chapter based on playhead
        const markers = chapterMarkersRef.current;
        let curCh = 0;
        for (const m of markers) {
          if (m.chapter && pos >= m.time) curCh = m.chapter;
        }
        setCurrentChapter(curCh);

        const remaining = max - pos;
        if (remaining < STALL_THRESHOLD && !doneRef.current) {
          checkStall();
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    return () => {
      mountedRef.current = false;
      abort.abort();
      if (sourceRef.current) {
        try { sourceRef.current.stop(); } catch { /* ok */ }
      }
      ctxRef.current?.close();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const showLoading = playState === "preloading";

  return (
    <div className="audio-player">
      {showLoading ? (
        <div className="preload-container">
          <div className="preload-portrait-wrap">
            <img
              src="/abe-portrait.jpg"
              alt="Abraham Lincoln"
              className="preload-portrait"
            />
            <div className="preload-ring" />
          </div>
          <div className="preload-label">Loading your audiobook</div>
          <div className="preload-chapter">{preloadInfo || "Preparing…"}</div>
          <div className="preload-bar-track">
            <div className="preload-bar-fill" />
          </div>
        </div>
      ) : (
        <>
          <SeekBar
            currentTime={currentTime}
            totalDuration={totalDuration}
            chapters={chapterMarkers}
            onSeek={handleSeek}
            buffered={buffered}
            currentChapter={currentChapter}
          />

          <div className="player-controls">
            <button
              className="control-btn"
              onClick={togglePause}
              disabled={playState === "preloading" && totalDuration === 0}
            >
              {playState === "playing" ? "⏸" : "▶"}
            </button>

            <span className="status-text">
              {playState === "buffering" && (
                <span className="status converting">Buffering…</span>
              )}
              {playState === "done" && (
                <span className="status done">✓ Complete</span>
              )}
              {playState === "error" && (
                <span className="status error">✗ Error</span>
              )}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
