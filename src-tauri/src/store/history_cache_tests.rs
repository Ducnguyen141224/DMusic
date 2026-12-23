use super::*;

#[test]
fn clearing_history_rejects_an_older_home_write_without_touching_newer_data() {
    let store = Store::open(Path::new(":memory:")).unwrap();
    let old = store.history_revision().unwrap();
    let key = "home_rec:test:12";
    assert!(store.cache_home_if_current(old, key, "before", &[]).unwrap());
    store.cache_put_raw("chart:independent", "keep").unwrap();
    store.clear_history().unwrap();
    let new = store.history_revision().unwrap();
    assert!(new > old);
    assert!(store.cache_get(key).unwrap().is_none());
    assert!(store.cache_home_if_current(new, key, "after", &[]).unwrap());
    assert!(!store.cache_home_if_current(old, key, "late", &[]).unwrap());
    assert_eq!(store.cache_get(key).unwrap().unwrap().0, "after");
    assert_eq!(store.cache_get("chart:independent").unwrap().unwrap().0, "keep");
    store.clear_history().unwrap();
    assert!(!store.cache_home_if_current(new, key, "also late", &[]).unwrap());
    assert!(store.cache_get(key).unwrap().is_none());
}

#[test]
fn bounded_remote_cache_keeps_local_and_referenced_tracks() {
    let store = Store::open(Path::new(":memory:")).unwrap();
    {
        let db = store.db().unwrap();
        db.execute_batch("
            WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<12007)
            INSERT INTO tracks(id,title,artist,image,duration,album)
              SELECT 'sc:' || x, 'title', 'artist', '', 90, '' FROM n;
            UPDATE tracks SET local_path='/local/owned-file.mp3' WHERE id='sc:1';
            INSERT INTO favorites(track_id) VALUES('sc:2');
            INSERT INTO playlists VALUES('list','Saved');
            INSERT INTO playlist_tracks VALUES('list','sc:3',0);
            INSERT INTO history(track_id) VALUES('sc:4');
            INSERT INTO play_events(track_id) VALUES('sc:5');
        ").unwrap();
    }
    store.cache_put_raw("maintenance", "[]").unwrap();
    let db = store.db().unwrap();
    let count: i64 = db.query_row("SELECT count(*) FROM tracks", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 12005); // 12,000 newest plus the 5 protected ones
    let remaining: Vec<String> = db.prepare("SELECT id FROM tracks WHERE rowid<=8 ORDER BY rowid")
        .unwrap().query_map([], |r| r.get(0)).unwrap()
        .collect::<rusqlite::Result<_>>().unwrap();
    assert_eq!(remaining, ["sc:1", "sc:2", "sc:3", "sc:4", "sc:5", "sc:8"]);
}
