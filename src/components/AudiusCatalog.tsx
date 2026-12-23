import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  backend,
  backendMessage,
  decorate,
  type AudiusResults,
} from "../backend";
import type { Track } from "../data";

export const AudiusCatalog = memo(function AudiusCatalog({
  query = "",
  renderTracks,
  onTracksLoaded,
  onRegisterRefresh,
}: {
  query?: string;
  renderTracks: (tracks: Track[], options?: { radioOnSelect?: boolean }) => ReactNode;
  onTracksLoaded?: (tracks: Track[]) => void;
  onRegisterRefresh?: (handler: (() => Promise<void>) | null) => void;
}) {
  const [results, setResults] = useState<AudiusResults>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const request = useRef(0);

  const load = useCallback(
    async (refresh: boolean) => {
      const id = ++request.current;
      setLoading(true);
      setError("");
      try {
        const data = await backend.audius(query, refresh);
        if (request.current === id) {
          setResults(data);
          onTracksLoaded?.(data.tracks.map(decorate));
        }
      } catch (failure) {
        if (request.current === id) setError(backendMessage(failure));
      } finally {
        if (request.current === id) setLoading(false);
      }
    },
    [query, onTracksLoaded],
  );

  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setResults(undefined);
    setLoading(true);
    setError("");
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void load(false);
    }, query ? 400 : 0);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      request.current++;
    };
  }, [load, query]);

  const refreshCatalog = useCallback(async () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    await load(true);
  }, [load]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    onRegisterRefresh(refreshCatalog);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, refreshCatalog]);

  return (
    <section
      className="catalog-section"
      id="nghe-truc-tiep"
      aria-labelledby="audius-heading"
      aria-busy={loading}
    >
      <div className="section-heading">
        <div>
          <h2 id="audius-heading">{query ? "Audius" : "Nghe trực tiếp"}</h2>
          <p>
            {query
              ? "Phát ngay trong DMusic"
              : "Nhạc đang thịnh hành trên Audius"}
          </p>
        </div>
        {results?.source === "stale_cache" && (
          <div className="catalog-cache">
            <span className="muted">Đang xem dữ liệu đã lưu</span>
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
          Đang tải nhạc từ Audius…
        </p>
      )}
      {error && (
        <div className="catalog-error">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => void load(true)}
          >
            Thử lại
          </button>
        </div>
      )}
      {results &&
        (results.tracks.length > 0 ? (
          renderTracks(results.tracks.map(decorate), { radioOnSelect: true })
        ) : (
          <p className="muted">Audius chưa có bài phát công khai phù hợp.</p>
        ))}
    </section>
  );
});
