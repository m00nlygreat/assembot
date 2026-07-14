import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export class Store {
  constructor(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA journal_mode = WAL");
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS guild_settings (
        guild_id TEXT PRIMARY KEY,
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
    this.addColumnIfMissing("party_posts", "thread_id", "TEXT");
    this.addColumnIfMissing("party_posts", "post_message", "TEXT NOT NULL DEFAULT ''");
    this.addColumnIfMissing("party_posts", "expiry_reminded_at", "INTEGER");
    this.addColumnIfMissing("party_posts", "expiry_enabled", "INTEGER NOT NULL DEFAULT 1");
    this.addColumnIfMissing("party_posts", "game_url", "TEXT");
    this.addColumnIfMissing("party_posts", "game_thumbnail_url", "TEXT");
    this.addColumnIfMissing("party_posts", "mention_role_id", "TEXT");
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_party_posts_thread_id
        ON party_posts(thread_id);
    `);
  }

  addColumnIfMissing(tableName, columnName, definition) {
    const columns = this.db.prepare(`PRAGMA table_info(${tableName})`).all();
    if (columns.some((column) => column.name === columnName)) return;
    this.db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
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
      autoDeleteEnabled: true,
      dmNotificationsEnabled: true,
    };
  }

  setSetting(guildId, key, enabled) {
    this.getSettings(guildId);
    const column = key === "auto_delete" ? "auto_delete_enabled" : "dm_notifications_enabled";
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
    const now = this.now();
    const result = this.db
      .prepare(`
        INSERT INTO party_posts (
          guild_id, channel_id, author_id, topic, capacity, event_time,
          description, game_url, game_thumbnail_url, post_message, mention_role_id,
          expires_at, expiry_enabled, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.guildId,
        input.channelId,
        input.authorId,
        input.topic,
        input.capacity,
        input.eventTime,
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

  getPartyPost(postId) {
    const post = this.db.prepare("SELECT * FROM party_posts WHERE id = ?").get(postId);
    return post ? normalizePost(post) : null;
  }

  getPartyPostByMessage(messageId) {
    const post = this.db.prepare("SELECT * FROM party_posts WHERE message_id = ?").get(messageId);
    return post ? normalizePost(post) : null;
  }

  updatePartyPost(postId, fields) {
    this.db
      .prepare(`
        UPDATE party_posts
        SET topic = ?, capacity = ?, event_time = ?, description = ?, game_url = ?, game_thumbnail_url = ?, updated_at = ?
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

  updateGameThumbnail(postId, gameThumbnailUrl) {
    this.db
      .prepare("UPDATE party_posts SET game_thumbnail_url = ?, updated_at = ? WHERE id = ?")
      .run(gameThumbnailUrl || null, this.now(), postId);
  }

  markPostStatus(postId, status) {
    this.db
      .prepare("UPDATE party_posts SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, this.now(), postId);
  }

  updatePostExpiry(postId, expiresAt) {
    this.db
      .prepare("UPDATE party_posts SET expires_at = ?, expiry_reminded_at = NULL, updated_at = ? WHERE id = ?")
      .run(expiresAt, this.now(), postId);
  }

  markExpiryReminderSent(postId) {
    this.db
      .prepare("UPDATE party_posts SET expiry_reminded_at = ?, updated_at = ? WHERE id = ?")
      .run(this.now(), this.now(), postId);
  }

  addParticipant(postId, userId) {
    this.db
      .prepare("INSERT OR IGNORE INTO participants (post_id, user_id, joined_at) VALUES (?, ?, ?)")
      .run(postId, userId, this.now());
  }

  removeParticipant(postId, userId, reason) {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("DELETE FROM participants WHERE post_id = ? AND user_id = ?")
        .run(postId, userId);
      this.addCancellation(postId, userId, "participant_leave", reason);
      this.db.exec("COMMIT");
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
      .prepare("SELECT user_id, joined_at FROM participants WHERE post_id = ? AND user_id = ?")
      .get(postId, userId);
    return participant
      ? { userId: participant.user_id, joinedAt: participant.joined_at }
      : null;
  }

  listParticipants(postId) {
    return this.db
      .prepare("SELECT user_id, joined_at FROM participants WHERE post_id = ? ORDER BY joined_at ASC")
      .all(postId)
      .map((row) => ({ userId: row.user_id, joinedAt: row.joined_at }));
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

function normalizeSettings(row) {
  return {
    guildId: row.guild_id,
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
    description: row.description,
    gameUrl: row.game_url,
    gameThumbnailUrl: row.game_thumbnail_url,
    status: row.status,
    expiryEnabled: Boolean(row.expiry_enabled),
    expiresAt: row.expires_at,
    expiryRemindedAt: row.expiry_reminded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
