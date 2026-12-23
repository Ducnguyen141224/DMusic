import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft, ChevronRight, Music2 } from "lucide-react";
import {
  backend,
  backendMessage,
  decorate,
  type CatalogDetail,
  type CatalogEntry,
  type CatalogKind,
  type CatalogResults,
  type CatalogSource,
} from "../backend";
import type { Track } from "../data";
import { Artwork } from "./Artwork";
import { GlassTabs } from "./GlassControls";
import { useBackHandler } from "../backNavigation";

const options: { value: CatalogKind; label: string }[] = [
  { value: "tracks", label: "Bài hát" },
  { value: "videos", label: "YouTube (Video/Remix)" },
  { value: "albums", label: "Album" },
  { value: "artists", label: "Nghệ sĩ" },
  { value: "playlists", label: "Playlist" },
];

type Failure = { message: string; retry: () => void };

function CatalogError({ failure }: { failure?: Failure }) {
  if (!failure) return null;
  return (
    <div className="catalog-error">
      <p role="alert">{failure.message}</p>
      <button
        type="button"
        className="secondary-action"
        onClick={failure.retry}
      >
        Thử lại
      </button>
    </div>
  );
}

function cacheLabel(source?: CatalogSource) {
  if (source === "cache") return "Đã lưu tạm";
  if (source === "stale_cache") return "Đang xem dữ liệu đã lưu";
}

export const OnlineCatalog = memo(function OnlineCatalog({
  query,
  enabled,
  local,
  renderTracks,
  onRegisterRefresh,
}: {
  query: string;
  enabled: boolean;
  local: Track[];
  renderTracks: (tracks: Track[], options?: { radioOnSelect?: boolean }) => ReactNode;
  onRegisterRefresh?: (handler: (() => Promise<void>) | null) => void;
}) {
  const [kind, setKind] = useState<CatalogKind>("tracks");
  const [results, setResults] = useState<CatalogResults>();
  const [detail, setDetail] = useState<CatalogDetail>();
  const [error, setError] = useState<Failure>();
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const generation = useRef(0);
  const text = query.trim();

  const searchTimerRef = useRef<number | null>(null);

  const clearPendingSearchTimer = useCallback(() => {
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  }, []);

  function closeDetail() {
    clearPendingSearchTimer();
    generation.current++;
    setDetail(undefined);
    setDetailLoading(false);
    setMoreLoading(false);
    setError(undefined);
  }

  useBackHandler(() => {
    if (!detail && !detailLoading) return false;
    closeDetail();
    return true;
  }, 50);

  const search = useCallback(
    async function runSearch(epoch: number, refresh: boolean) {
      setLoading(true);
      setError(undefined);
      try {
        const response = await backend.search(text, kind, refresh);
        if (generation.current === epoch) setResults(response);
      } catch (failure) {
        if (generation.current === epoch)
          setError({
            message: backendMessage(failure),
            retry: () => void runSearch(++generation.current, true),
          });
      } finally {
        if (generation.current === epoch) setLoading(false);
      }
    },
    [text, kind],
  );

  useEffect(() => {
    const epoch = ++generation.current;
    setResults(undefined);
    setDetail(undefined);
    setDetailLoading(false);
    setMoreLoading(false);
    setError(undefined);
    setLoading(enabled && !!text);
    if (!enabled || !text) return;
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null;
      void search(epoch, false);
    }, 400);
    return () => {
      clearPendingSearchTimer();
      generation.current++;
    };
  }, [text, search, enabled, clearPendingSearchTimer]);

  async function loadMore() {
    if (!results?.nextCursor) return;
    const epoch = generation.current;
    setMoreLoading(true);
    setError(undefined);
    try {
      const next = await backend.more(results.nextCursor);
      if (generation.current !== epoch) return;
      setResults({
        ...next,
        tracks: unique([...results.tracks, ...next.tracks]),
        entries: unique([...results.entries, ...next.entries]),
      });
    } catch (failure) {
      if (generation.current === epoch)
        setError({
          message: backendMessage(failure),
          retry:
            failure === "not_found"
              ? () => void search(++generation.current, true)
              : () => void loadMore(),
        });
    } finally {
      if (generation.current === epoch) setMoreLoading(false);
    }
  }

  const showDetail = useCallback(
    async (entry: CatalogEntry, refresh = false) => {
      const epoch = generation.current;
      setError(undefined);
      setDetailLoading(true);
      try {
        const page = await backend.detail(entry.id, kind, refresh);
        if (generation.current === epoch) setDetail(page);
      } catch (failure) {
        if (generation.current === epoch)
          setError({
            message: backendMessage(failure),
            retry: () => void showDetail(entry, refresh),
          });
      } finally {
        if (generation.current === epoch) setDetailLoading(false);
      }
    },
    [kind],
  );

  const refreshActiveView = useCallback(async () => {
    if (!enabled || !text) return;
    clearPendingSearchTimer();
    setMoreLoading(false);
    if (detail) {
      await showDetail(detail.entry, true);
      return;
    }
    setDetailLoading(false);
    await search(++generation.current, true);
  }, [enabled, text, detail, showDetail, search, clearPendingSearchTimer]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    onRegisterRefresh(enabled && text ? refreshActiveView : null);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, enabled, text, refreshActiveView]);

  if (detail)
    return (
      <>
        <button
          type="button"
          className="back-link"
          disabled={detailLoading}
          onClick={closeDetail}
        >
          <ArrowLeft size={16} /> Kết quả tìm kiếm
        </button>
        <div className="collection-hero">
          <Artwork className="catalog-cover" src={detail.entry.image} />
          <div>
            <h1>{detail.entry.title}</h1>
            <p>{detail.entry.subtitle}</p>
            <span>YouTube Music</span>
            {cacheLabel(detail.source) && (
              <div className="catalog-cache">
                <span>{cacheLabel(detail.source)}</span>
                <button
                  type="button"
                  className="secondary-action"
                  disabled={detailLoading}
                  onClick={() => void showDetail(detail.entry, true)}
                >
                  Làm mới
                </button>
              </div>
            )}
          </div>
        </div>
        {detailLoading && <p role="status">Đang mở chi tiết…</p>}
        <CatalogError failure={error} />
        {renderTracks(detail.tracks.map(decorate))}
      </>
    );

  return (
    <>
      <div className="page-title">
        <h1>Kết quả tìm kiếm</h1>
        <p>{text}</p>
      </div>
      <div className="search-tabs-wrap">
        <GlassTabs
          aria-label="Loại kết quả"
          className="content-tabs"
          highlightClassName="bg-[#f3eef1]"
          value={kind}
          options={options}
          onValueChange={setKind}
        />
      </div>
      <section
        className="catalog-section"
        aria-label="Kết quả YouTube Music"
        aria-busy={loading || detailLoading || moreLoading}
      >
        <div className="section-heading">
          <h2>YouTube Music</h2>
          {cacheLabel(results?.source) && (
            <div className="catalog-cache">
              <span className="muted">{cacheLabel(results?.source)}</span>
              <button
                type="button"
                className="secondary-action"
                disabled={loading || moreLoading || detailLoading}
                onClick={() => void search(++generation.current, true)}
              >
                Làm mới
              </button>
            </div>
          )}
        </div>
        {!enabled && <p className="muted">Nguồn này đang tắt trong Cài đặt.</p>}
        {(loading || detailLoading) && (
          <p className="muted" role="status">
            {detailLoading
              ? "Đang mở chi tiết…"
              : "Đang tìm trên YouTube Music…"}
          </p>
        )}
        <CatalogError failure={error} />
        {results && !results.tracks.length && !results.entries.length && (
          <p className="muted">Không tìm thấy kết quả trên YouTube Music.</p>
        )}
        {results &&
          results.tracks.length > 0 &&
          renderTracks(results.tracks.map(decorate), { radioOnSelect: true })}
        {results && results.entries.length > 0 && (
          <div className="catalog-grid">
            {results.entries.map((entry) => (
              <button
                type="button"
                key={entry.id}
                className="catalog-entry"
                disabled={detailLoading || loading || moreLoading}
                onClick={() => void showDetail(entry)}
              >
                <Artwork src={entry.image} loading="lazy" />
                <span>
                  <strong>{entry.title}</strong>
                  <small>{entry.subtitle}</small>
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        {results?.nextCursor && (
          <button
            className="secondary-action catalog-more"
            disabled={moreLoading || loading || detailLoading}
            onClick={() => void loadMore()}
          >
            {moreLoading ? "Đang tải…" : "Tải thêm"}
          </button>
        )}
      </section>
      {local.length > 0 && (
        <section className="catalog-section">
          <div className="section-heading">
            <h2>
              <Music2 size={17} /> Thư viện trên thiết bị
            </h2>
          </div>
          {renderTracks(local)}
        </section>
      )}
    </>
  );
});

function unique<T extends { id: string }>(items: T[]) {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

export const YouTubeCharts = memo(function YouTubeCharts({
  enabled,
  renderTracks,
}: {
  enabled: boolean;
  renderTracks: (tracks: Track[], options?: { radioOnSelect?: boolean }) => ReactNode;
}) {
  const [results, setResults] = useState<CatalogResults>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Failure>();
  const generation = useRef(0);

  const load = useCallback(async (refresh: boolean) => {
    const epoch = ++generation.current;
    setLoading(true);
    setError(undefined);
    try {
      const response = await backend.charts(refresh);
      if (generation.current === epoch) setResults(response);
    } catch (failure) {
      if (generation.current === epoch)
        setError({
          message: backendMessage(failure),
          retry: () => void load(true),
        });
    } finally {
      if (generation.current === epoch) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void load(false);
    return () => {
      generation.current++;
    };
  }, [enabled, load]);

  if (!enabled) return null;

  return (
    <section
      className="catalog-section"
      aria-labelledby="ytm-charts-heading"
      aria-busy={loading}
    >
      <div className="section-heading">
        <div>
          <h2 id="ytm-charts-heading">Thịnh hành YouTube Music</h2>
          <p>Phát trực tiếp không quảng cáo qua DMusic</p>
        </div>
        {results && (
          <div className="catalog-cache">
            {cacheLabel(results.source) && (
              <span className="muted">{cacheLabel(results.source)}</span>
            )}
            <button
              type="button"
              className="secondary-action"
              disabled={loading}
              onClick={() => void load(true)}
            >
              Làm mới
            </button>
          </div>
        )}
      </div>
      {loading && (
        <p role="status" className="muted">
          Đang tải bảng xếp hạng YouTube Music…
        </p>
      )}
      <CatalogError failure={error} />
      {results &&
        (results.tracks.length > 0 ? (
          renderTracks(results.tracks.map(decorate), { radioOnSelect: true })
        ) : (
          <p className="muted">Chưa tải được danh sách thịnh hành.</p>
        ))}
    </section>
  );
});
