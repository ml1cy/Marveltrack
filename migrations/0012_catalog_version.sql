-- The Worker keeps the catalog (titles, seasons, episode totals) in memory and re-reads it only
-- when `catalog_version` changes. These triggers change it whenever something the cached queries
-- read changes, so no code path can forget to. Sync bookkeeping (synced_at, sync_error, cast)
-- doesn't count. A plain UPDATE, since an outer upsert would override a trigger's OR REPLACE.
INSERT OR REPLACE INTO settings (key, value) VALUES ('catalog_version', lower(hex(randomblob(8))));--> statement-breakpoint
CREATE TRIGGER titles_catalog_insert AFTER INSERT ON titles BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER titles_catalog_delete AFTER DELETE ON titles BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER titles_catalog_update AFTER UPDATE ON titles WHEN OLD.kind IS NOT NEW.kind OR OLD.franchise IS NOT NEW.franchise OR OLD.status IS NOT NEW.status OR OLD.tracked IS NOT NEW.tracked OR OLD.runtime_min IS NOT NEW.runtime_min OR OLD.slug IS NOT NEW.slug OR OLD.name IS NOT NEW.name OR OLD.short_name IS NOT NEW.short_name OR OLD.saga IS NOT NEW.saga OR OLD.phase IS NOT NEW.phase OR OLD.release_date IS NOT NEW.release_date OR OLD.poster_path IS NOT NEW.poster_path OR OLD.overview IS NOT NEW.overview OR OLD.release_order IS NOT NEW.release_order OR OLD.chrono_order IS NOT NEW.chrono_order OR OLD.tmdb_id IS NOT NEW.tmdb_id OR OLD.tmdb_type IS NOT NEW.tmdb_type BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER seasons_catalog_insert AFTER INSERT ON seasons BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER seasons_catalog_delete AFTER DELETE ON seasons BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER seasons_catalog_update AFTER UPDATE ON seasons WHEN OLD.title_id IS NOT NEW.title_id OR OLD.number IS NOT NEW.number OR OLD.name IS NOT NEW.name OR OLD.release_date IS NOT NEW.release_date BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER episodes_catalog_insert AFTER INSERT ON episodes BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER episodes_catalog_delete AFTER DELETE ON episodes BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
--> statement-breakpoint
CREATE TRIGGER episodes_catalog_update AFTER UPDATE ON episodes WHEN OLD.season_id IS NOT NEW.season_id OR OLD.runtime_min IS NOT NEW.runtime_min BEGIN UPDATE settings SET value = lower(hex(randomblob(8))) WHERE key = 'catalog_version'; END;
