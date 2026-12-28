use super::*;

#[test]
fn migrate_v4_and_preserve_genre_on_partial_metadata_updates() {
    let path = std::env::temp_dir().join(format!("dmusic-{}.db", uuid::Uuid::new_v4()));
    {
        let db = Connection::open(&path).unwrap();
        for sql in [
            include_str!("../../migrations/001.sql"),
            include_str!("../../migrations/002.sql"),
            include_str!("../../migrations/003.sql"),
            include_str!("../../migrations/004.sql"),
        ] {
            db.execute_batch(sql).unwrap();
        }
        db.execute("INSERT INTO tracks(id,title,artist,image,duration,album) VALUES('sc:42','Rain','Artist','',100,'Album')", []).unwrap();
    }
    {
        let store = Store::open(&path).unwrap();
        let mut track = store.track_by_id("sc:42").unwrap().unwrap();
        assert_eq!(track.genre, None);
        track.genre = Some("Ballad".into());
        store.upsert_tracks(std::slice::from_ref(&track)).unwrap();
        track.genre = None;
        store.upsert_tracks(&[track]).unwrap();
        assert!(store.register_local("sample.wav", "Sample").unwrap().genre.is_none());
    }
    let track = Store::open(&path).unwrap().track_by_id("sc:42").unwrap().unwrap();
    assert_eq!(track.genre.as_deref(), Some("Ballad"));
    std::fs::remove_file(path).unwrap();
}

#[test]
fn google_sync_replaces_owned_channels_keeps_manual_channels_and_rolls_back_invalid_input() {
    let store = Store::open(Path::new(":memory:")).unwrap();
    let sub = |id: &str| Subscription { channel_id: id.into(), name: "Channel".into(), avatar: "".into(), handle: "".into(), subscribed_at: 0 };
    let manual = sub("UCmanual_channel");
    let old = sub("UCold_account_channel");
    let new = sub("UCnew_account_channel");
    store.subscribe(&manual).unwrap();
    store.replace_google_subscriptions(&[old.clone(), manual.clone()]).unwrap();
    let result = store.replace_google_subscriptions(&[new.clone()]).unwrap();
    assert_eq!(result.len(), 2);
    assert!(result.iter().any(|s| s.channel_id == manual.channel_id));
    assert!(!result.iter().any(|s| s.channel_id == old.channel_id));
    let mut invalid = old.clone(); invalid.avatar = "http://untrusted.test/image".into();
    assert!(store.replace_google_subscriptions(&[invalid]).is_err());
    assert_eq!(store.list_subscriptions().unwrap(), result);
    let backup = serde_json::to_string(&store.export().unwrap()).unwrap();
    assert!(!backup.contains("google_subscription_ids"));
    assert!(!backup.contains("refresh_token"));
}

#[test]
fn yt_watch_and_search_history_crud_pause_and_migration_v4() {
    let store = Store::open(Path::new(":memory:")).unwrap();
    let v1 = YtVideo {
        id: "dQw4w9WgXcQ".into(),
        title: "First Video".into(),
        channel_id: "UC_x5XG1OV2P6uZZ5FSM9Ttw".into(),
        channel_name: "Test Channel".into(),
        channel_avatar: "https://yt3.ggpht.com/avatar.jpg".into(),
        channel_verified: true,
        thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg".into(),
        duration: 213,
        view_count: Some(12345),
        published_at: None,
        published_text: "2 ngày trước".into(),
        is_live: false,
    };
    let v2 = YtVideo {
        id: "7u4g483WTzw".into(),
        title: "Second Video".into(),
        ..v1.clone()
    };
    assert!(!store.yt_history_paused().unwrap());
    store.record_yt_watch(&v1, 45).unwrap();
    store.record_yt_watch(&v2, 0).unwrap();
    // Re-watching v1 with progress 0 preserves prior progress 45 and moves v1 to top.
    store.record_yt_watch(&v1, 0).unwrap();
    let list = store.list_yt_watch_history(20).unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].video.id, v1.id);
    assert_eq!(list[0].progress_sec, 45);
    assert_eq!(list[1].video.id, v2.id);

    // Search history upsert & dedup
    store.record_yt_search("  lofi   chill ").unwrap();
    store.record_yt_search("sơn tùng").unwrap();
    store.record_yt_search("lofi chill").unwrap();
    let searches = store.list_yt_search_history(20).unwrap();
    assert_eq!(searches.len(), 2);
    assert_eq!(searches[0].query, "lofi chill");

    // Pause blocks both watch & search recording
    assert!(store.set_yt_history_paused(true).unwrap());
    store.record_yt_watch(&YtVideo { id: "zoEtcR5EW08".into(), ..v1.clone() }, 10).unwrap();
    store.record_yt_search("should not save").unwrap();
    assert_eq!(store.list_yt_watch_history(20).unwrap().len(), 2);
    assert_eq!(store.list_yt_search_history(20).unwrap().len(), 2);

    // Remove & clear
    store.remove_yt_watch_history(&v2.id).unwrap();
    assert_eq!(store.list_yt_watch_history(20).unwrap().len(), 1);
    store.clear_yt_watch_history().unwrap();
    assert!(store.list_yt_watch_history(20).unwrap().is_empty());
    store.remove_yt_search_history("sơn tùng").unwrap();
    assert_eq!(store.list_yt_search_history(20).unwrap().len(), 1);
    store.clear_yt_search_history().unwrap();
    assert!(store.list_yt_search_history(20).unwrap().is_empty());
}

#[test]
fn playlist_order_and_saved_tracks_survive_reopen() {
    let dir = std::env::temp_dir().join(format!("dmusic-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("library.sqlite");
    let store = Store::open(&path).unwrap();
    let track = Track {
        id: "ytm:abcdefghijk".into(),
        title: "Track".into(),
        artist: "Artist".into(),
        image: "".into(),
        duration: 120,
        album: "Album".into(),
        genre: None,
    };
    store
        .cache_put("test", "{}", std::slice::from_ref(&track))
        .unwrap();
    assert!(store.cache_get("test").unwrap().unwrap().1);
    store
        .change(LibraryAction::Favorite {
            id: track.id.clone(),
            enabled: true,
        })
        .unwrap();
    let created = store
        .change(LibraryAction::Create {
            name: "Playlist".into(),
            tracks: vec![track.id.clone(), "demo-1".into(), "demo-1".into()],
        })
        .unwrap();
    let id = created.playlists[0].id.clone();
    store
        .change(LibraryAction::Move {
            playlist: id.clone(),
            track: "demo-1".into(),
            offset: -1,
        })
        .unwrap();
    store
        .change(LibraryAction::Rename {
            id: id.clone(),
            name: "Đổi tên".into(),
        })
        .unwrap();
    drop(store);
    let restored = Store::open(&path).unwrap();
    let result = restored.library().unwrap();
    assert_eq!(result.favorites, vec![track.id.clone()]);
    assert_eq!(result.tracks[0].title, "Track");
    assert_eq!(result.playlists[0].name, "Đổi tên");
    assert_eq!(result.playlists[0].ids, vec!["demo-1", &track.id]);
    restored.change(LibraryAction::Delete { id }).unwrap();
    assert!(restored.library().unwrap().playlists.is_empty());
    drop(restored);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn import_is_atomic_and_merge_is_idempotent() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let invalid = r#"{"version":1,"tracks":[],"favorites":["demo-1"],"playlists":[{"id":"a","name":"Valid","ids":["ytm:abcdefghijk"]}]}"#;
    assert!(db.import(invalid).is_err());
    assert!(db.library().unwrap().favorites.is_empty());
    let valid = r#"{"version":1,"tracks":[],"favorites":["demo-1"],"playlists":[{"id":"a","name":"Valid","ids":["demo-1"]}]}"#;
    db.import(valid).unwrap();
    let state = db.import(valid).unwrap();
    assert_eq!(state.playlists.len(), 1);
    assert_eq!(state.playlists[0].ids.len(), 1);
    assert_eq!(state.favorites.len(), 1);
}

#[test]
fn subscriptions_crud_and_backup_roundtrip() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let sub = Subscription {
        channel_id: "UC_x5XG1OV2P6uZZ5FSM9Ttw".into(),
        name: "Google for Developers".into(),
        avatar: "https://yt3.ggpht.com/example=s88".into(),
        handle: "@GoogleDevelopers".into(),
        subscribed_at: 0,
    };
    let list = db.subscribe(&sub).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "Google for Developers");

    let exported = serde_json::to_string(&db.export().unwrap()).unwrap();
    let db2 = Store::open(Path::new(":memory:")).unwrap();
    db2.import(&exported).unwrap();
    let imported_subs = db2.list_subscriptions().unwrap();
    assert_eq!(imported_subs.len(), 1);
    assert_eq!(imported_subs[0].channel_id, sub.channel_id);

    let after_unsub = db.unsubscribe(&sub.channel_id).unwrap();
    assert!(after_unsub.is_empty());
}

#[test]
fn play_events_rank_affinity_and_suppress_early_skips() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let liked_track = Track {
        id: "ytm:likedtrack1".into(),
        title: "Loved Song".into(),
        artist: "Alpha".into(),
        image: "".into(),
        duration: 210,
        album: "".into(),
        genre: None,
    };
    let skipped_track = Track {
        id: "ytm:skippedtrck".into(),
        title: "Skipped Song".into(),
        artist: "Beta".into(),
        image: "".into(),
        duration: 200,
        album: "".into(),
        genre: None,
    };
    db.record_play_event(Some(&liked_track), &liked_track.id, 200, 210, true, false, 20, true)
        .unwrap();
    db.record_play_event(Some(&liked_track), &liked_track.id, 45, 210, false, false, 20, true)
        .unwrap();
    db.record_play_event(Some(&skipped_track), &skipped_track.id, 3, 200, false, true, 20, true)
        .unwrap();
    db.record_play_event(Some(&skipped_track), &skipped_track.id, 4, 200, false, true, 20, true)
        .unwrap();

    let skips = db.early_skipped_ids(50).unwrap();
    assert!(skips.contains(&skipped_track.id));
    assert!(!skips.contains(&liked_track.id));

    let ranked = db.ranked_affinity_tracks(20, 10).unwrap();
    assert_eq!(ranked.len(), 1);
    assert_eq!(ranked[0].0.id, liked_track.id);
    assert!(ranked[0].1 > 0.0);
    assert_eq!(db.top_artists(5).unwrap(), vec!["Alpha".to_string()]);

    db.cache_put_raw("home_rec:v2:20", r#"{"stale":true}"#).unwrap();
    db.cache_put_raw("charts:vn", r#"{"keep":true}"#).unwrap();
    db.clear_history().unwrap();
    assert!(db.history().unwrap().is_empty());
    assert!(db.ranked_affinity_tracks(20, 10).unwrap().is_empty());
    assert!(db.early_skipped_ids(50).unwrap().is_empty());
    assert!(db.cache_get("home_rec:v2:20").unwrap().is_none());
    assert!(db.cache_get("charts:vn").unwrap().is_some());
}

#[test]
fn ranked_affinity_orders_recent_history_beyond_100_and_wraps_midnight_hour() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    {
        let mut conn = db.db().unwrap();
        let tx = conn.transaction().unwrap();
        let now: i64 = tx.query_row("SELECT unixepoch()", [], |r| r.get(0)).unwrap();
        for i in 0..125 {
            let id = format!("sc:{:08}", 1000 + i);
            let t = Track {
                id: id.clone(),
                title: format!("Bài thử {i}"),
                artist: format!("Ca sĩ {i}"),
                image: String::new(),
                duration: 180,
                album: "SoundCloud".into(),
                genre: None,
            };
            save_track(&tx, &t).unwrap();
            // Old entries have smaller last_played; newest entry (124) is most recent.
            let ts = now - (125 - i as i64) * 60;
            tx.execute(
                "INSERT INTO history(track_id, last_played, play_count) VALUES(?1, ?2, 1)",
                params![id, ts],
            )
            .unwrap();
        }
        let midnight_a = Track {
            id: "ytm:midnight001".into(),
            title: "Bài Đêm 23h".into(),
            artist: "Đêm".into(),
            image: String::new(),
            duration: 200,
            album: String::new(),
            genre: None,
        };
        let noon_b = Track {
            id: "ytm:noon0000002".into(),
            title: "Bài Trưa 12h".into(),
            artist: "Trưa".into(),
            image: String::new(),
            duration: 200,
            album: String::new(),
            genre: None,
        };
        save_track(&tx, &midnight_a).unwrap();
        save_track(&tx, &noon_b).unwrap();
        tx.execute(
            "INSERT INTO play_events(track_id, listened_sec, duration_sec, completed, early_skip, hour_bucket, played_at) VALUES(?1, 60, 200, 0, 0, 23, ?2)",
            params![midnight_a.id, now - 30],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO play_events(track_id, listened_sec, duration_sec, completed, early_skip, hour_bucket, played_at) VALUES(?1, 60, 200, 0, 0, 12, ?2)",
            params![noon_b.id, now - 30],
        )
        .unwrap();
        tx.commit().unwrap();
    }

    let ranked_1am = db.ranked_affinity_tracks(1, 20).unwrap();
    let pos_midnight = ranked_1am.iter().position(|(t, _)| t.id == "ytm:midnight001").unwrap();
    let pos_noon = ranked_1am.iter().position(|(t, _)| t.id == "ytm:noon0000002").unwrap();
    assert!(pos_midnight < pos_noon, "23h track should outrank 12h track at 01h via circular hour wrap");
    let newest_sc = "sc:00001124";
    assert!(
        ranked_1am.iter().any(|(t, _)| t.id == newest_sc),
        "history query must order by last_played DESC so track #124 is never dropped by LIMIT"
    );
}

#[test]
fn backup_byte_limits_match_ui_and_include_whitespace() {
    let limits: serde_json::Value = serde_json::from_str(include_str!("../../../src/backup-limits.json")).unwrap();
    assert_eq!(limits["maxBytes"].as_u64().unwrap(), MAX_BACKUP_BYTES as u64);
    let db = Store::open(Path::new(":memory:")).unwrap();
    let mut raw = String::from("\u{feff}{\"version\":1,\"favorites\":[\"demo-1\"]}");
    raw.push_str(&" ".repeat(MAX_BACKUP_BYTES - raw.len()));
    assert_eq!(db.import(&raw).unwrap().favorites, vec!["demo-1"]);
    raw.push(' ');
    assert!(matches!(db.import(&raw), Err(AppError::BackupTooLarge)));
    assert_eq!(db.library().unwrap().favorites, vec!["demo-1"]);
}

#[test]
fn backup_over_two_mb_roundtrips_in_new_database_without_reversing_favorites() {
    let source = Store::open(Path::new(":memory:")).unwrap();
    {
        let mut db = source.db().unwrap();
        let tx = db.transaction().unwrap();
        for i in 0..6500 {
            let track = Track {
                id: format!("ytm:{i:011}"), title: format!("Nhạc lưu trữ số {i} — {}", "ấ".repeat(32)),
                artist: "Nghệ sĩ".repeat(7), album: "Bộ sưu tập".repeat(4), genre: None,
                image: format!("https://i.ytimg.com/vi/{i:011}/hqdefault.jpg"), duration: 180,
            };
            save_track(&tx, &track).unwrap();
            tx.execute("INSERT INTO favorites(track_id) VALUES(?1)", [&track.id]).unwrap();
        }
        tx.commit().unwrap();
    }
    let expected = source.library().unwrap().favorites;
    let bytes = source.export().unwrap().document().unwrap();
    assert!(bytes.len() > 2_100_000 && bytes.len() < MAX_BACKUP_BYTES);
    let restored = Store::open(Path::new(":memory:")).unwrap();
    let data = restored.import(std::str::from_utf8(&bytes).unwrap()).unwrap();
    assert_eq!(data.tracks.len(), 6500);
    assert_eq!(data.favorites, expected);
}

#[test]
fn backup_oversized_or_nonportable_export_fails_before_opening_picker() {
    let source = Store::open(Path::new(":memory:")).unwrap();
    let mut backup = source.export().unwrap();
    let title = "a".repeat(512);
    for i in 0..10_000 {
        backup.library.tracks.push(Track {
            id: format!("ytm:{i:011}"), title: title.clone(), artist: title.clone(), album: title.clone(), genre: None,
            image: format!("https://i.ytimg.com/{}", "a".repeat(256)), duration: 1,
        });
    }
    backup.validate().unwrap();
    assert!(matches!(backup.document(), Err(AppError::BackupTooLarge)));
    source.db().unwrap().execute("INSERT INTO favorites(track_id) VALUES('ytm:missing0001')", []).unwrap();
    assert!(matches!(source.export(), Err(AppError::InvalidInput)));
}

#[test]
fn export_filters_history_only_metadata_before_counting_saved_tracks() {
    let source = Store::open(Path::new(":memory:")).unwrap();
    source.db().unwrap().execute_batch(
        "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
         INSERT INTO tracks (id,title,artist,image,duration,album)
           SELECT printf('ytm:%011d', i), 'Saved', 'Artist', '', 12, '' FROM n;
         INSERT INTO favorites(track_id) SELECT id FROM tracks;
         INSERT INTO tracks(id,title,artist,image,duration,album)
           VALUES('ytm:historyonly','Private listening history','Artist','',10,'');
         INSERT INTO history(track_id) VALUES('ytm:historyonly');"
    ).unwrap();
    assert_eq!(source.library().unwrap().tracks.len(), 10001);
    let backup = source.export().unwrap();
    assert_eq!(backup.library.favorites.len(), 10000);
    assert_eq!(backup.library.tracks.len(), 10000);
    assert!(!String::from_utf8(backup.document().unwrap()).unwrap().contains("Private listening history"));

    // Moving a favorite into a playlist keeps its metadata; demo IDs need none.
    source.db().unwrap().execute_batch(
        "DELETE FROM favorites WHERE track_id = 'ytm:00000000001';
         INSERT INTO playlists VALUES ('mix','Mix');
         INSERT INTO playlist_tracks VALUES ('mix','ytm:00000000001',0), ('mix','demo-1',1);"
    ).unwrap();
    let backup = source.export().unwrap();
    assert_eq!(backup.library.favorites.len(), 9999);
    assert_eq!(backup.library.tracks.len(), 10000);
    assert_eq!(backup.library.playlists[0].ids, ["ytm:00000000001", "demo-1"]);
}
