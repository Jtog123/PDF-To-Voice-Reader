export interface Chapter {
  chapter: number;
  page: number;
  title: string;
}

interface ChapterListProps {
  chapters: Chapter[];
  selectedChapter: number | null;
  onSelect: (chapter: Chapter) => void;
  disabled?: boolean;
}

export function ChapterList({
  chapters,
  selectedChapter,
  onSelect,
  disabled,
}: ChapterListProps) {
  if (chapters.length === 0) return null;

  return (
    <div className="chapter-panel">
      <div className="chapter-panel-header">Chapters</div>
      <div className="chapter-list">
        {chapters.map((ch) => {
          const isSelected = ch.chapter === selectedChapter;
          return (
            <button
              key={ch.chapter}
              className={`chapter-item ${isSelected ? "selected" : ""}`}
              onClick={() => onSelect(ch)}
              disabled={disabled}
              title={`Page ${ch.page}: ${ch.title}`}
            >
              <span className="chapter-num">{ch.chapter}</span>
              <span className="chapter-title">{ch.title}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
