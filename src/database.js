import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildCalendarRange } from "./calendar-range.js";

const PARTY_POST_STATUSES = new Set(["active", "closed", "deleted"]);
const CALENDAR_POST_SELECT = `
  party_posts.*,
  (
    SELECT COUNT(*)
    FROM participants AS calendar_participants
    WHERE calendar_participants.post_id = party_posts.id
      AND calendar_participants.participant_type = 'regular'
  ) AS participant_count
`;

export class Store {
  constructor(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA journal_mode = WAL");
    this.migrate();
  }

  close() {
    if (!this.db) return;
    this.db.close();
    this.db = null;
  }

  executeQuery(query) {
    if (typeof query !== "string" || !query.trim()) {
      throw new TypeError("query must be a non-empty string");
    }

    return this.db.prepare(query).all();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS guild_settings (
        guild_id TEXT PRIMARY KEY,
        expiry_enabled INTEGER NOT NULL DEFAULT 1,
        auto_delete_enabled INTEGER NOT NULL DEFAULT 1,
        dm_notifications_enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS allowed_channels (
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, channel_id)
      );

      CREATE TABLE IF NOT EXISTS creator_roles (
        guild_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, role_id)
      );

      CREATE TABLE IF NOT EXISTS mention_roles (
        guild_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, role_id)
      );

      CREATE TABLE IF NOT EXISTS party_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT UNIQUE,
        thread_id TEXT UNIQUE,
        author_id TEXT NOT NULL,
        post_message TEXT NOT NULL DEFAULT '',
        topic TEXT NOT NULL,
        capacity INTEGER NOT NULL,
        event_time TEXT NOT NULL,
        confirmed_start_at INTEGER,
        confirmed_end_at INTEGER,
        description TEXT,
        game_url TEXT,
        game_thumbnail_url TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        expires_at INTEGER NOT NULL,
        expiry_enabled INTEGER NOT NULL DEFAULT 1,
        expiry_reminded_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS participants (
        post_id INTEGER NOT NULL REFERENCES party_posts(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        joined_at INTEGER NOT NULL,
        participant_type TEXT NOT NULL DEFAULT 'regular' CHECK(participant_type IN ('regular', 'standby')),
        PRIMARY KEY (post_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS cancellation_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id INTEGER NOT NULL REFERENCES party_posts(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_party_posts_expiry
        ON party_posts(status, expires_at);
    `);
    const addedGuildExpirySetting = this.addColumnIfMissing(
      "guild_settings",
      "expiry_enabled",
      "INTEGER NOT NULL DEFAULT 1",
    );
    if (addedGuildExpirySetting) {
      this.db.exec("UPDATE guild_settings SET expiry_enabled = auto_delete_enabled");
    }
    this.addColumnIfMissing("party_posts", "thread_id", "TEXT");
    this.addColumnIfMissing("party_posts", "post_message", "TEXT NOT NULL DEFAULT ''");
    this.addColumnIfMissing("party_posts", "confirmed_start_at", "INTEGER");
    this.addColumnIfMissing("party_posts", "confirmed_end_at", "INTEGER");
    this.addColumnIfMissing("party_posts", "expiry_reminded_at", "INTEGER");
    this.addColumnIfMissing("party_posts", "expiry_enabled", "INTEGER NOT NULL DEFAULT 1");
    this.addColumnIfMissing("party_posts", "game_url", "TEXT");
    this.addColumnIfMissing("party_posts", "game_thumbnail_url", "TEXT");
    this.addColumnIfMissing("party_posts", "mention_role_id", "TEXT");
    this.addColumnIfMissing("party_posts", "thread_info_message_id", "TEXT");
    this.addColumnIfMissing("party_posts", "thread_info_pinned", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("party_posts", "content_revision", "INTEGER NOT NULL DEFAULT 1");
    this.addColumnIfMissing("party_posts", "image_revision", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("party_posts", "image_renderer_version", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("party_posts", "thread_info_revision", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("party_posts", "sync_failure_count", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("party_posts", "sync_retry_at", "INTEGER");
    this.addColumnIfMissing("party_posts", "sync_last_error", "TEXT");
    this.addColumnIfMissing(
      "participants",
      "participant_type",
      "TEXT NOT NULL DEFAULT 'regular' CHECK(participant_type IN ('regular', 'standby'))",
    );
    this.db
      .prepare(`
        UPDATE party_posts
        SET status = 'closed', content_revision = content_revision + 1, updated_at = ?
        WHERE status IN ('canceled', 'expired')
      `)
      .run(this.now());
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_party_posts_thread_id
        ON party_posts(thread_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_party_posts_thread_info_message_id
        ON party_posts(thread_info_message_id)
        WHERE thread_info_message_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_party_posts_sync
        ON party_posts(status, sync_retry_at, content_revision, image_revision, thread_info_revision);
      CREATE INDEX IF NOT EXISTS idx_party_posts_calendar
        ON party_posts(guild_id, status, confirmed_start_at);
      CREATE INDEX IF NOT EXISTS idx_party_posts_calendar_range
        ON party_posts(guild_id, confirmed_start_at, id);
      CREATE INDEX IF NOT EXISTS idx_party_posts_author_calendar
        ON party_posts(author_id, confirmed_start_at, id);
      CREATE INDEX IF NOT EXISTS idx_participants_user
        ON participants(user_id, post_id);
    `);
  }

  addColumnIfMissing(tableName, columnName, definition) {
    const columns = this.db.prepare(`PRAGMA table_info(${tableName})`).all();
    if (columns.some((column) => column.name === columnName)) return false;
    this.db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
    return true;
  }

  now() {
    return Date.now();
  }

  getSettings(guildId) {
    const existing = this.db
      .prepare("SELECT * FROM guild_settings WHERE guild_id = ?")
      .get(guildId);
    if (existing) return normalizeSettings(existing);

    const now = this.now();
    this.db
      .prepare("INSERT INTO guild_settings (guild_id, updated_at) VALUES (?, ?)")
      .run(guildId, now);
    return {
      guildId,
      expiryEnabled: true,
      autoDeleteEnabled: true,
      dmNotificationsEnabled: true,
    };
  }

  setSetting(guildId, key, enabled) {
    this.getSettings(guildId);
    const columns = {
      expiry: "expiry_enabled",
      auto_delete: "auto_delete_enabled",
      dm_notifications: "dm_notifications_enabled",
    };
    const column = columns[key];
    if (!column) throw new Error(`Unknown setting: ${key}`);
    this.db
      .prepare(`UPDATE guild_settings SET ${column} = ?, updated_at = ? WHERE guild_id = ?`)
      .run(enabled ? 1 : 0, this.now(), guildId);
  }

  listAllowedChannels(guildId) {
    return this.db
      .prepare("SELECT channel_id FROM allowed_channels WHERE guild_id = ? ORDER BY channel_id")
      .all(guildId)
      .map((row) => row.channel_id);
  }

  addAllowedChannel(guildId, channelId) {
    this.db
      .prepare("INSERT OR IGNORE INTO allowed_channels (guild_id, channel_id, created_at) VALUES (?, ?, ?)")
      .run(guildId, channelId, this.now());
  }

  removeAllowedChannel(guildId, channelId) {
    this.db
      .prepare("DELETE FROM allowed_channels WHERE guild_id = ? AND channel_id = ?")
      .run(guildId, channelId);
  }

  listCreatorRoles(guildId) {
    return this.db
      .prepare("SELECT role_id FROM creator_roles WHERE guild_id = ? ORDER BY role_id")
      .all(guildId)
      .map((row) => row.role_id);
  }

  addCreatorRole(guildId, roleId) {
    this.db
      .prepare("INSERT OR IGNORE INTO creator_roles (guild_id, role_id, created_at) VALUES (?, ?, ?)")
      .run(guildId, roleId, this.now());
  }

  removeCreatorRole(guildId, roleId) {
    this.db
      .prepare("DELETE FROM creator_roles WHERE guild_id = ? AND role_id = ?")
      .run(guildId, roleId);
  }

  listMentionRoles(guildId) {
    return this.db
      .prepare("SELECT role_id FROM mention_roles WHERE guild_id = ? ORDER BY role_id")
      .all(guildId)
      .map((row) => row.role_id);
  }

  addMentionRole(guildId, roleId) {
    this.db
      .prepare("INSERT OR IGNORE INTO mention_roles (guild_id, role_id, created_at) VALUES (?, ?, ?)")
      .run(guildId, roleId, this.now());
  }

  removeMentionRole(guildId, roleId) {
    this.db
      .prepare("DELETE FROM mention_roles WHERE guild_id = ? AND role_id = ?")
      .run(guildId, roleId);
  }

  createPartyPost(input) {
    const confirmedStartAt = input.confirmedStartAt ?? null;
    const confirmedEndAt = input.confirmedEndAt ?? null;
    if (
      (confirmedStartAt !== null || confirmedEndAt !== null) &&
      !isValidConfirmedSchedule(confirmedStartAt, confirmedEndAt)
    ) {
      throw new Error("Invalid confirmed schedule");
    }

    const now = this.now();
    const result = this.db
      .prepare(`
        INSERT INTO party_posts (
          guild_id, channel_id, author_id, topic, capacity, event_time,
          confirmed_start_at, confirmed_end_at, description, game_url, game_thumbnail_url,
          post_message, mention_role_id,
          expires_at, expiry_enabled, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.guildId,
        input.channelId,
        input.authorId,
        input.topic,
        input.capacity,
        input.eventTime,
        confirmedStartAt,
        confirmedEndAt,
        input.description || null,
        input.gameUrl || null,
        input.gameThumbnailUrl || null,
        input.postMessage || "",
        input.mentionRoleId || null,
        input.expiresAt,
        input.expiryEnabled ? 1 : 0,
        now,
        now,
      );
    return Number(result.lastInsertRowid);
  }

  attachMessage(postId, messageId) {
    this.db
      .prepare("UPDATE party_posts SET message_id = ?, updated_at = ? WHERE id = ?")
      .run(messageId, this.now(), postId);
  }

  attachThread(postId, threadId) {
    this.db
      .prepare("UPDATE party_posts SET thread_id = ?, updated_at = ? WHERE id = ?")
      .run(threadId, this.now(), postId);
  }

  attachThreadInfoMessage(postId, messageId, pinned = false) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET thread_info_message_id = ?, thread_info_pinned = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(messageId, pinned ? 1 : 0, this.now(), postId);
  }

  resetThreadInfoMessage(postId) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET thread_info_message_id = NULL, thread_info_pinned = 0, thread_info_revision = 0, updated_at = ?
        WHERE id = ?
      `)
      .run(this.now(), postId);
  }

  markThreadInfoPinned(postId, pinned) {
    this.db
      .prepare("UPDATE party_posts SET thread_info_pinned = ?, updated_at = ? WHERE id = ?")
      .run(pinned ? 1 : 0, this.now(), postId);
  }

  getPartyPost(postId) {
    const post = this.db.prepare("SELECT * FROM party_posts WHERE id = ?").get(postId);
    return post ? normalizePost(post) : null;
  }

  getPartyPostByMessage(messageId) {
    const post = this.db.prepare("SELECT * FROM party_posts WHERE message_id = ?").get(messageId);
    return post ? normalizePost(post) : null;
  }

  getPartyPostByThread(threadId) {
    const post = this.db.prepare("SELECT * FROM party_posts WHERE thread_id = ?").get(threadId);
    return post ? normalizePost(post) : null;
  }

  markActivePostDeletedByMessage(messageId) {
    const result = this.db
      .prepare(`
        UPDATE party_posts
        SET status = 'deleted', content_revision = content_revision + 1, updated_at = ?
        WHERE message_id = ? AND status = 'active'
      `)
      .run(this.now(), messageId);
    return result.changes > 0;
  }

  updatePartyPost(postId, fields) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET topic = ?, capacity = ?, event_time = ?, description = ?, game_url = ?, game_thumbnail_url = ?,
            content_revision = content_revision + 1, updated_at = ?
        WHERE id = ?
      `)
      .run(
        fields.topic,
        fields.capacity,
        fields.eventTime,
        fields.description || null,
        fields.gameUrl || null,
        fields.gameThumbnailUrl || null,
        this.now(),
      postId,
    );
  }

  setConfirmedSchedule(postId, confirmedStartAt, confirmedEndAt) {
    if (!isValidConfirmedSchedule(confirmedStartAt, confirmedEndAt)) {
      throw new Error("Invalid confirmed schedule");
    }

    const now = this.now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db
        .prepare(`
        UPDATE party_posts
        SET confirmed_start_at = ?, confirmed_end_at = ?,
            content_revision = content_revision + 1, updated_at = ?
          WHERE id = ?
        `)
        .run(
          confirmedStartAt,
          confirmedEndAt,
          now,
          postId,
        );
      if (result.changes !== 1) throw new Error("Party post not found");
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  updateGameThumbnail(postId, gameThumbnailUrl) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET game_thumbnail_url = ?, content_revision = content_revision + 1, updated_at = ?
        WHERE id = ? AND COALESCE(game_thumbnail_url, '') <> COALESCE(?, '')
      `)
      .run(gameThumbnailUrl || null, this.now(), postId, gameThumbnailUrl || null);
  }

  markPostStatus(postId, status) {
    if (!PARTY_POST_STATUSES.has(status)) throw new Error(`Unknown party post status: ${status}`);
    this.db
      .prepare(`
        UPDATE party_posts
        SET status = ?, content_revision = content_revision + CASE WHEN status <> ? THEN 1 ELSE 0 END, updated_at = ?
        WHERE id = ?
      `)
      .run(status, status, this.now(), postId);
  }

  markInactivePostClosed(postId) {
    const result = this.db
      .prepare(`
        UPDATE party_posts
        SET status = 'closed', content_revision = content_revision + 1, updated_at = ?
        WHERE id = ? AND status = 'active' AND expiry_enabled = 0
      `)
      .run(this.now(), postId);
    return result.changes > 0;
  }

  reactivateClosedPost(postId, { expiryEnabled, expiresAt }) {
    const now = this.now();
    const usesExpiry = Boolean(expiryEnabled);
    if (usesExpiry && (!Number.isFinite(expiresAt) || expiresAt <= now)) {
      throw new Error("Reactivated post expiry must be in the future");
    }

    const result = this.db
      .prepare(`
        UPDATE party_posts
        SET status = 'active',
            expiry_enabled = ?,
            expires_at = ?,
            expiry_reminded_at = NULL,
            sync_failure_count = 0,
            sync_retry_at = NULL,
            sync_last_error = NULL,
            content_revision = content_revision + 1,
            updated_at = ?
        WHERE id = ? AND status = 'closed'
      `)
      .run(usesExpiry ? 1 : 0, usesExpiry ? expiresAt : 0, now, postId);
    return result.changes > 0;
  }

  updatePostExpiry(postId, expiresAt) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET expires_at = ?, expiry_reminded_at = NULL, content_revision = content_revision + 1, updated_at = ?
        WHERE id = ?
      `)
      .run(expiresAt, this.now(), postId);
  }

  markExpiryReminderSent(postId) {
    this.db
      .prepare("UPDATE party_posts SET expiry_reminded_at = ?, updated_at = ? WHERE id = ?")
      .run(this.now(), this.now(), postId);
  }

  addParticipant(postId, userId, participantType = "regular") {
    if (!["regular", "standby"].includes(participantType)) {
      throw new TypeError("participantType must be regular or standby");
    }
    const now = this.now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db
        .prepare("INSERT OR IGNORE INTO participants (post_id, user_id, joined_at, participant_type) VALUES (?, ?, ?, ?)")
        .run(postId, userId, now, participantType);
      if (result.changes > 0) {
        this.bumpContentRevision(postId, now);
      }
      this.db.exec("COMMIT");
      return result.changes > 0;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  setParticipantType(postId, userId, participantType, reason = "") {
    if (!["regular", "standby"].includes(participantType)) {
      throw new TypeError("participantType must be regular or standby");
    }
    const now = this.now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const participant = this.getParticipant(postId, userId);
      if (!participant || participant.participantType === participantType) {
        this.db.exec("COMMIT");
        return false;
      }
      this.db
        .prepare("UPDATE participants SET participant_type = ?, joined_at = ? WHERE post_id = ? AND user_id = ?")
        .run(participantType, now, postId, userId);
      if (participant.participantType === "regular" && participantType === "standby") {
        this.addCancellation(postId, userId, "participant_to_standby", reason);
      }
      this.bumpContentRevision(postId, now);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  removeParticipant(postId, userId, reason = "", kind = null) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const participant = this.getParticipant(postId, userId);
      const result = this.db
        .prepare("DELETE FROM participants WHERE post_id = ? AND user_id = ?")
        .run(postId, userId);
      if (result.changes > 0) {
        this.addCancellation(
          postId,
          userId,
          kind || (participant?.participantType === "standby" ? "standby_leave" : "participant_leave"),
          reason,
        );
        this.bumpContentRevision(postId);
      }
      this.db.exec("COMMIT");
      return result.changes > 0;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  addCancellation(postId, userId, kind, reason) {
    this.db
      .prepare(`
        INSERT INTO cancellation_events (post_id, user_id, kind, reason, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(postId, userId, kind, reason, this.now());
  }

  isParticipant(postId, userId) {
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM participants WHERE post_id = ? AND user_id = ?")
        .get(postId, userId),
    );
  }

  getParticipant(postId, userId) {
    const participant = this.db
      .prepare("SELECT user_id, joined_at, participant_type FROM participants WHERE post_id = ? AND user_id = ?")
      .get(postId, userId);
    return participant
      ? {
        userId: participant.user_id,
        joinedAt: participant.joined_at,
        participantType: participant.participant_type,
      }
      : null;
  }

  listParticipants(postId, participantType = null) {
    const rows = participantType
      ? this.db
        .prepare("SELECT user_id, joined_at, participant_type FROM participants WHERE post_id = ? AND participant_type = ? ORDER BY joined_at ASC")
        .all(postId, participantType)
      : this.db
        .prepare("SELECT user_id, joined_at, participant_type FROM participants WHERE post_id = ? ORDER BY joined_at ASC")
        .all(postId);
    return rows
      .map((row) => ({
        userId: row.user_id,
        joinedAt: row.joined_at,
        participantType: row.participant_type,
      }));
  }

  getPartySnapshot(postId) {
    this.db.exec("BEGIN");
    try {
      const post = this.getPartyPost(postId);
      const participants = post ? this.listParticipants(postId, "regular") : [];
      const standbys = post ? this.listParticipants(postId, "standby") : [];
      this.db.exec("COMMIT");
      return post ? { post, participants, standbys } : null;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  markImageRevision(postId, revision, rendererVersion = 1) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET image_revision = MAX(image_revision, ?), image_renderer_version = ?, updated_at = ?
        WHERE id = ? AND content_revision >= ?
      `)
      .run(revision, rendererVersion, this.now(), postId, revision);
    this.clearSyncFailureIfComplete(postId);
  }

  markThreadInfoRevision(postId, revision, pinned = true) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET thread_info_revision = MAX(thread_info_revision, ?), thread_info_pinned = ?, updated_at = ?
        WHERE id = ? AND content_revision >= ?
      `)
      .run(revision, pinned ? 1 : 0, this.now(), postId, revision);
    this.clearSyncFailureIfComplete(postId);
  }

  recordSyncFailure(postId, stage, error) {
    const post = this.getPartyPost(postId);
    if (!post) return;
    const count = post.syncFailureCount + 1;
    const delays = [60_000, 5 * 60_000, 30 * 60_000, 6 * 60 * 60_000];
    const delay = delays[Math.min(count - 1, delays.length - 1)];
    const jitter = Math.floor(delay * (Math.random() * 0.16 - 0.08));
    const errorCode = `${stage}:${normalizeErrorCode(error)}`.slice(0, 240);
    this.db
      .prepare(`
        UPDATE party_posts
        SET sync_failure_count = ?, sync_retry_at = ?, sync_last_error = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(count, this.now() + delay + jitter, errorCode, this.now(), postId);
  }

  clearSyncFailureIfComplete(postId) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET sync_failure_count = 0, sync_retry_at = NULL, sync_last_error = NULL
        WHERE id = ?
          AND image_revision >= content_revision
          AND thread_info_revision >= content_revision
          AND thread_info_pinned = 1
          AND (sync_last_error IS NULL OR sync_last_error NOT LIKE 'message_delete:%')
      `)
      .run(postId);
  }

  clearSyncFailure(postId) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET sync_failure_count = 0, sync_retry_at = NULL, sync_last_error = NULL
        WHERE id = ?
      `)
      .run(postId);
  }

  listPostsNeedingSync(now = this.now(), limit = 50, rendererVersion = 1) {
    return this.db
      .prepare(`
        SELECT * FROM party_posts
        WHERE (status <> 'deleted' OR sync_failure_count > 0)
          AND message_id IS NOT NULL
          AND (sync_retry_at IS NULL OR sync_retry_at <= ?)
          AND (
            image_revision < content_revision
            OR (status = 'active' AND image_renderer_version <> ?)
            OR thread_info_revision < content_revision
            OR thread_info_message_id IS NULL
            OR thread_info_pinned = 0
            OR thread_id IS NULL
            OR sync_last_error LIKE 'message_delete:%'
          )
        ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END,
          COALESCE(sync_retry_at, 0), updated_at
        LIMIT ?
      `)
      .all(now, rendererVersion, limit)
      .map(normalizePost);
  }

  bumpContentRevision(postId, now = this.now()) {
    this.db
      .prepare("UPDATE party_posts SET content_revision = content_revision + 1, updated_at = ? WHERE id = ?")
      .run(now, postId);
  }

  listExpiredPosts(now = this.now()) {
    return this.db
      .prepare("SELECT * FROM party_posts WHERE status = 'active' AND expiry_enabled = 1 AND expires_at <= ?")
      .all(now)
      .map(normalizePost);
  }

  listActivePosts() {
    return this.db
      .prepare("SELECT * FROM party_posts WHERE status = 'active'")
      .all()
      .map(normalizePost);
  }

  listActiveConfirmedPosts(guildId, now = this.now()) {
    return this.db
      .prepare(`
        SELECT * FROM party_posts
        WHERE guild_id = ?
          AND status = 'active'
          AND confirmed_start_at IS NOT NULL
          AND (expiry_enabled = 0 OR expires_at > ?)
        ORDER BY confirmed_start_at ASC, id ASC
      `)
      .all(guildId, now)
      .map(normalizePost);
  }

  listGuildConfirmedPosts(guildId, options = {}) {
    const query = buildCalendarQueryOptions(options);
    const statusFilter = buildCalendarStatusFilter(query.status, query.now);
    const scheduledPosts = this.db
      .prepare(`
        SELECT ${CALENDAR_POST_SELECT}
        FROM party_posts
        WHERE guild_id = ?
          AND confirmed_start_at >= ?
          AND confirmed_start_at < ?
          ${statusFilter.sql}
        ORDER BY confirmed_start_at ASC, id ASC
      `)
      .all(guildId, query.startAt, query.endAt, ...statusFilter.args)
      .map(normalizePost);

    if (!options.includeUnscheduled || query.status === "closed") return scheduledPosts;

    const unscheduledPosts = this.db
      .prepare(`
        SELECT ${CALENDAR_POST_SELECT}
        FROM party_posts
        WHERE guild_id = ?
          AND status = 'active'
          AND confirmed_start_at IS NULL
          AND (expiry_enabled = 0 OR expires_at > ?)
        ORDER BY created_at ASC, id ASC
      `)
      .all(guildId, query.now)
      .map(normalizePost);
    return [...scheduledPosts, ...unscheduledPosts];
  }

  listUserConfirmedPosts(userId, options = {}) {
    const query = buildCalendarQueryOptions(options);
    const statusFilter = buildCalendarStatusFilter(query.status, query.now);
    const rangeSql = "confirmed_start_at >= ? AND confirmed_start_at < ?";
    const scheduledPosts = this.db
      .prepare(`
        SELECT ${CALENDAR_POST_SELECT}
        FROM party_posts
        WHERE ${rangeSql}
          AND author_id = ?
          ${statusFilter.sql}
        UNION
        SELECT ${CALENDAR_POST_SELECT}
        FROM party_posts
        INNER JOIN participants
          ON participants.post_id = party_posts.id
        WHERE ${rangeSql}
          AND participants.user_id = ?
          AND participants.participant_type = 'regular'
          ${statusFilter.sql}
        ORDER BY confirmed_start_at ASC, id ASC
      `)
      .all(
        query.startAt,
        query.endAt,
        userId,
        ...statusFilter.args,
        query.startAt,
        query.endAt,
        userId,
        ...statusFilter.args,
      )
      .map(normalizePost);

    if (!options.includeUnscheduled || query.status === "closed") return scheduledPosts;

    const unscheduledPosts = this.db
      .prepare(`
        SELECT ${CALENDAR_POST_SELECT}
        FROM party_posts
        WHERE party_posts.confirmed_start_at IS NULL
          AND party_posts.status = 'active'
          AND (party_posts.expiry_enabled = 0 OR party_posts.expires_at > ?)
          AND (
            party_posts.author_id = ?
            OR EXISTS (
              SELECT 1 FROM participants
              WHERE participants.post_id = party_posts.id
                AND participants.user_id = ?
                AND participants.participant_type = 'regular'
            )
          )
        ORDER BY party_posts.created_at ASC, party_posts.id ASC
      `)
      .all(query.now, userId, userId)
      .map(normalizePost);
    return [...scheduledPosts, ...unscheduledPosts];
  }

  listActivePostsWithoutExpiry() {
    return this.db
      .prepare("SELECT * FROM party_posts WHERE status = 'active' AND expiry_enabled = 0")
      .all()
      .map(normalizePost);
  }

  listActivePostsInExpiryEnabledGuilds() {
    return this.db
      .prepare(`
        SELECT party_posts.*
        FROM party_posts
        LEFT JOIN guild_settings
          ON guild_settings.guild_id = party_posts.guild_id
        WHERE party_posts.status = 'active'
          AND COALESCE(guild_settings.expiry_enabled, 1) = 1
      `)
      .all()
      .map(normalizePost);
  }

  listPostsExpiringSoon(windowMs, now = this.now()) {
    return this.db
      .prepare(`
        SELECT * FROM party_posts
        WHERE status = 'active'
          AND expiry_enabled = 1
          AND expires_at > ?
          AND expires_at <= ?
          AND expiry_reminded_at IS NULL
      `)
      .all(now, now + windowMs)
      .map(normalizePost);
  }
}

function buildCalendarQueryOptions(options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const defaultRange = buildCalendarRange(now, options.timeZone);
  const startAt = Number.isFinite(Number(options.startAt))
    ? Number(options.startAt)
    : defaultRange.startAt;
  const endAt = Number.isFinite(Number(options.endAt))
    ? Number(options.endAt)
    : defaultRange.endAt;
  if (!(startAt < endAt)) throw new RangeError("Calendar query range must be increasing");

  const status = options.status || "all";
  if (!["all", "active", "closed"].includes(status)) {
    throw new RangeError("Calendar status must be all, active, or closed");
  }
  return { now, startAt, endAt, status };
}

function buildCalendarStatusFilter(status, now) {
  if (status === "all") {
    return { sql: "AND status <> 'deleted'", args: [] };
  }
  if (status === "active") {
    return {
      sql: "AND status = 'active' AND (expiry_enabled = 0 OR expires_at > ?)",
      args: [now],
    };
  }
  return {
    sql: "AND (status = 'closed' OR (status = 'active' AND expiry_enabled = 1 AND expires_at <= ?))",
    args: [now],
  };
}

function normalizeSettings(row) {
  return {
    guildId: row.guild_id,
    expiryEnabled: Boolean(row.expiry_enabled),
    autoDeleteEnabled: Boolean(row.auto_delete_enabled),
    dmNotificationsEnabled: Boolean(row.dm_notifications_enabled),
  };
}

function normalizePost(row) {
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    threadId: row.thread_id,
    authorId: row.author_id,
    postMessage: row.post_message,
    mentionRoleId: row.mention_role_id,
    topic: row.topic,
    capacity: row.capacity,
    eventTime: row.event_time,
    confirmedStartAt: row.confirmed_start_at ?? null,
    confirmedEndAt: row.confirmed_end_at ?? null,
    description: row.description,
    gameUrl: row.game_url,
    gameThumbnailUrl: row.game_thumbnail_url,
    status: row.status,
    expiryEnabled: Boolean(row.expiry_enabled),
    expiresAt: row.expires_at,
    expiryRemindedAt: row.expiry_reminded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    threadInfoMessageId: row.thread_info_message_id,
    threadInfoPinned: Boolean(row.thread_info_pinned),
    contentRevision: row.content_revision,
    imageRevision: row.image_revision,
    imageRendererVersion: row.image_renderer_version,
    threadInfoRevision: row.thread_info_revision,
    syncFailureCount: row.sync_failure_count,
    syncRetryAt: row.sync_retry_at,
    syncLastError: row.sync_last_error,
    ...(Object.hasOwn(row, "participant_count")
      ? { participantCount: Number(row.participant_count) }
      : {}),
  };
}

function isValidConfirmedSchedule(startAt, endAt) {
  return Number.isFinite(startAt)
    && (endAt === null || (Number.isFinite(endAt) && endAt > startAt));
}

function normalizeErrorCode(error) {
  if (!error) return "unknown";
  const code = error.code || error.status || error.name || "error";
  return String(code).replace(/[^A-Za-z0-9_.-]/g, "_");
}
