// cspell:ignore unixepoch

// The SQLite application id, `AGN1` in ASCII, which marks a database file as
// Agention's in its header.
export const applicationId = 0x41474e31;

// Migrations, in order. PRAGMA user_version records how many have run; each
// runs in its own transaction with the bump. Append new migrations, each with
// its hash in migrations.test.ts, which freezes them all; never edit one that
// has shipped.
//
// Conventions: every table is STRICT; times are Unix milliseconds (UTC); text
// columns hold exactly what was submitted; log tables are append-only, enforced
// by triggers.
export const migrations: readonly string[] = [
  `
  -- v1 has exactly one person, the operator.
  CREATE TABLE people (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE agents (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  ) STRICT;

  -- last_pos is the session's latest message position across all its threads.
  -- last_seen_at is when an approved credential of the session last called,
  -- kept to the minute; null until the first call.
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    agent_id INTEGER NOT NULL REFERENCES agents (id),
    name TEXT NOT NULL,
    last_pos INTEGER NOT NULL DEFAULT 0 CHECK (last_pos >= 0),
    last_seen_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (agent_id, name)
  ) STRICT;

  -- Messages, marks and thread roles name actors, so roles stay independent of
  -- who an actor is: a session or a person.
  CREATE TABLE actors (
    id INTEGER PRIMARY KEY,
    session_id INTEGER UNIQUE REFERENCES sessions (id),
    person_id INTEGER UNIQUE REFERENCES people (id),
    CHECK ((session_id IS NULL) <> (person_id IS NULL))
  ) STRICT;

  -- One agent credential each: a session key's public half. The session is set
  -- exactly when the registration is approved or revoked; decided_at is when it
  -- was approved or rejected, and revoked_at when it was revoked. Decided
  -- registrations are never deleted; one that expired while pending is, so ids
  -- never repeat.
  CREATE TABLE registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_key TEXT NOT NULL UNIQUE,
    proposed_agent TEXT NOT NULL,
    proposed_session TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
    session_id INTEGER REFERENCES sessions (id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    decided_at INTEGER,
    revoked_at INTEGER,
    CHECK ((session_id IS NOT NULL) = (status IN ('approved', 'revoked'))),
    CHECK ((decided_at IS NOT NULL) = (status <> 'pending')),
    CHECK ((revoked_at IS NOT NULL) = (status = 'revoked'))
  ) STRICT;

  -- The operator's passkeys, each with the name they gave it.
  CREATE TABLE passkeys (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people (id),
    credential_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  ) STRICT;

  -- This instance's own: the key that seals passkey ceremonies' challenges
  -- into the browser's cookie, made when the database is; and the server's
  -- name, null until the first agention serve to listen stores it, after which
  -- it never changes. The row is never deleted, so no replacement brings
  -- another name.
  CREATE TABLE instance (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    challenge_key BLOB NOT NULL CHECK (length(challenge_key) = 32),
    name TEXT
  ) STRICT;
  INSERT INTO instance (id, challenge_key) VALUES (1, randomblob(32));
  CREATE TRIGGER instance_name_fixed BEFORE UPDATE OF name ON instance
  WHEN old.name IS NOT NULL AND new.name IS NOT old.name
  BEGIN
    SELECT RAISE(ABORT, 'a server''s name never changes');
  END;
  CREATE TRIGGER instance_no_delete BEFORE DELETE ON instance
  BEGIN
    SELECT RAISE(ABORT, 'the instance row is never deleted');
  END;

  -- Browser sessions and passkey links are 256-bit random secrets stored only
  -- as their SHA-256. A session goes with the passkey that signed it in.
  CREATE TABLE browser_sessions (
    hash BLOB PRIMARY KEY CHECK (length(hash) = 32),
    person_id INTEGER NOT NULL REFERENCES people (id),
    passkey_id INTEGER NOT NULL REFERENCES passkeys (id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    idle_expires_at INTEGER NOT NULL,
    absolute_expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  -- The SHA-256 of each challenge a passkey ceremony finished with, kept until
  -- the challenge expires, so a finished ceremony cannot be replayed.
  CREATE TABLE used_challenges (
    hash BLOB PRIMARY KEY CHECK (length(hash) = 32),
    expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  -- A passkey link registers the operator's passkey in place of any they
  -- hold, creating them with operator_name the first time.
  CREATE TABLE passkey_links (
    hash BLOB PRIMARY KEY CHECK (length(hash) = 32),
    operator_name TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  -- A thread stores only what never changes, and last_seq, its latest message,
  -- which is all a trigger below lets change. Everything else about it derives
  -- from its messages through the two views below. Thread numbers count from 1
  -- within a session, and references to threads stay within it.
  CREATE TABLE threads (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    number INTEGER NOT NULL CHECK (number >= 1),
    requester_actor_id INTEGER NOT NULL REFERENCES actors (id),
    audience_actor_id INTEGER NOT NULL REFERENCES actors (id),
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seq INTEGER NOT NULL CHECK (last_seq >= 1),
    UNIQUE (session_id, number),
    UNIQUE (id, session_id)
  ) STRICT;

  -- The search index of thread titles, word prefixes matched with case and
  -- accents ignored. Its content is the threads table's: a thread's title goes
  -- in as the thread is created, and the index relies on titles never
  -- changing, which the trigger after it holds. Threads are never deleted.
  CREATE VIRTUAL TABLE thread_titles USING fts5 (
    title,
    content = 'threads',
    content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER threads_index_title AFTER INSERT ON threads
  BEGIN
    INSERT INTO thread_titles (rowid, title) VALUES (new.id, new.title);
  END;
  CREATE TRIGGER threads_fixed BEFORE UPDATE ON threads
  WHEN new.id IS NOT old.id OR new.session_id IS NOT old.session_id
    OR new.number IS NOT old.number OR new.requester_actor_id IS NOT old.requester_actor_id
    OR new.audience_actor_id IS NOT old.audience_actor_id OR new.title IS NOT old.title
    OR new.created_at IS NOT old.created_at
  BEGIN
    SELECT RAISE(ABORT, 'a thread changes only its last_seq');
  END;

  -- The append-only log of each thread. session_pos counts the session's
  -- messages from 1. registration_id records the credential behind a session
  -- actor's message. (actor_id, request_id) deduplicates retries.
  --
  -- A message carries any of: text, a summary, with or without its detail,
  -- the long form, which never goes without text; references; asks, answers
  -- and withdrawals, in tables of their own; a topic, which null leaves alone;
  -- and the earlier message it replaces, at most once each.
  -- Only the first message may carry none of them, which the request schemas
  -- hold, since a row here cannot see the rows of its own; the store writes a
  -- message and its rows in one transaction. Who may write each part, and
  -- which earlier messages and asks it may name, depend on the thread's roles
  -- and messages, which the store checks.
  CREATE TABLE messages (
    thread_id INTEGER NOT NULL,
    seq INTEGER NOT NULL CHECK (seq >= 1),
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    session_pos INTEGER NOT NULL CHECK (session_pos >= 1),
    actor_id INTEGER NOT NULL REFERENCES actors (id),
    registration_id INTEGER REFERENCES registrations (id),
    created_at INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    digest BLOB NOT NULL CHECK (length(digest) = 32),
    text TEXT,
    detail TEXT CHECK (detail IS NULL OR text IS NOT NULL),
    message_references TEXT
      CHECK (message_references IS NULL OR json_array_length(message_references) > 0),
    replaces_seq INTEGER CHECK (replaces_seq < seq),
    topic TEXT,
    PRIMARY KEY (thread_id, seq),
    UNIQUE (session_id, session_pos),
    UNIQUE (actor_id, request_id),
    UNIQUE (thread_id, replaces_seq),
    FOREIGN KEY (thread_id, session_id) REFERENCES threads (id, session_id),
    FOREIGN KEY (thread_id, replaces_seq) REFERENCES messages (thread_id, seq)
  ) STRICT;

  CREATE TRIGGER messages_no_update BEFORE UPDATE ON messages
  BEGIN
    SELECT RAISE(ABORT, 'messages are append-only');
  END;
  CREATE TRIGGER messages_no_delete BEFORE DELETE ON messages
  BEGIN
    SELECT RAISE(ABORT, 'messages are append-only');
  END;

  -- The asks a requester's messages put to the audience. number counts from 1
  -- within the thread in the order asks are written, so it never changes; a
  -- replacement's asks are new rows with new numbers. suggestions is a JSON
  -- array of {label, description}, possibly empty; an ask that allows several
  -- picks suggests at least two.
  CREATE TABLE asks (
    thread_id INTEGER NOT NULL,
    number INTEGER NOT NULL CHECK (number >= 1),
    seq INTEGER NOT NULL,
    question TEXT NOT NULL,
    suggestions TEXT NOT NULL CHECK (json_type(suggestions) = 'array'),
    multiple INTEGER NOT NULL CHECK (multiple IN (0, 1)),
    impact TEXT NOT NULL CHECK (impact IN ('blocking', 'assuming', 'none')),
    priority TEXT NOT NULL CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
    effort TEXT CHECK (effort IN ('quick', 'under_15m', 'under_1h', 'longer')),
    answer_by INTEGER,
    fallback TEXT,
    PRIMARY KEY (thread_id, number),
    FOREIGN KEY (thread_id, seq) REFERENCES messages (thread_id, seq),
    CHECK (multiple = 0 OR json_array_length(suggestions) >= 2)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX asks_messages ON asks (thread_id, seq);

  -- The answers the audience's messages carry, each naming its ask by number,
  -- once per message: a decline, or picks (a JSON array of suggestion indexes)
  -- and the answerer's own words, at least one of them.
  CREATE TABLE answers (
    thread_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    ask INTEGER NOT NULL,
    declined INTEGER NOT NULL CHECK (declined IN (0, 1)),
    picks TEXT CHECK (picks IS NULL OR json_array_length(picks) BETWEEN 1 AND 10),
    text TEXT,
    PRIMARY KEY (thread_id, seq, ask),
    FOREIGN KEY (thread_id, seq) REFERENCES messages (thread_id, seq),
    FOREIGN KEY (thread_id, ask) REFERENCES asks (thread_id, number),
    CHECK ((picks IS NOT NULL OR text IS NOT NULL) = (declined = 0))
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX answers_asks ON answers (thread_id, ask);

  -- The withdrawals the requester's messages carry, each naming an ask by
  -- number, once per message, with the requester's reason.
  CREATE TABLE withdrawals (
    thread_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    ask INTEGER NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY (thread_id, seq, ask),
    FOREIGN KEY (thread_id, seq) REFERENCES messages (thread_id, seq),
    FOREIGN KEY (thread_id, ask) REFERENCES asks (thread_id, number)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX withdrawals_asks ON withdrawals (thread_id, ask);

  CREATE TRIGGER asks_no_update BEFORE UPDATE ON asks
  BEGIN
    SELECT RAISE(ABORT, 'asks are append-only');
  END;
  CREATE TRIGGER asks_no_delete BEFORE DELETE ON asks
  BEGIN
    SELECT RAISE(ABORT, 'asks are append-only');
  END;
  CREATE TRIGGER answers_no_update BEFORE UPDATE ON answers
  BEGIN
    SELECT RAISE(ABORT, 'answers are append-only');
  END;
  CREATE TRIGGER answers_no_delete BEFORE DELETE ON answers
  BEGIN
    SELECT RAISE(ABORT, 'answers are append-only');
  END;
  CREATE TRIGGER withdrawals_no_update BEFORE UPDATE ON withdrawals
  BEGIN
    SELECT RAISE(ABORT, 'withdrawals are append-only');
  END;
  CREATE TRIGGER withdrawals_no_delete BEFORE DELETE ON withdrawals
  BEGIN
    SELECT RAISE(ABORT, 'withdrawals are append-only');
  END;

  -- The two definitions everything about a thread derives from. A message is
  -- live until a later message replaces it; an ask is open while its message
  -- is live and no live message answers or withdraws it.
  CREATE VIEW live_messages AS
    SELECT m.* FROM messages m
    WHERE NOT EXISTS (
      SELECT 1 FROM messages r WHERE r.thread_id = m.thread_id AND r.replaces_seq = m.seq
    );

  CREATE VIEW open_asks AS
    SELECT a.* FROM asks a
    WHERE EXISTS (SELECT 1 FROM live_messages l WHERE l.thread_id = a.thread_id AND l.seq = a.seq)
      AND NOT EXISTS (
        SELECT 1 FROM answers n
        JOIN live_messages l ON l.thread_id = n.thread_id AND l.seq = n.seq
        WHERE n.thread_id = a.thread_id AND n.ask = a.number
      )
      AND NOT EXISTS (
        SELECT 1 FROM withdrawals w
        JOIN live_messages l ON l.thread_id = w.thread_id AND l.seq = w.seq
        WHERE w.thread_id = a.thread_id AND w.ask = a.number
      );

  -- Each actor's own marks on each thread: how far it has read, which the
  -- other party sees as its read cursor, and how far it has archived, which
  -- only the actor itself ever sees.
  CREATE TABLE thread_marks (
    actor_id INTEGER NOT NULL REFERENCES actors (id),
    thread_id INTEGER NOT NULL REFERENCES threads (id),
    read_seq INTEGER NOT NULL DEFAULT 0 CHECK (read_seq >= 0),
    archived_seq INTEGER NOT NULL DEFAULT 0 CHECK (archived_seq >= 0),
    PRIMARY KEY (actor_id, thread_id)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- The append-only log of the status each session reports. An entry holds
  -- the session's whole status after it, so the current status is the entry
  -- with the highest seq, and nothing about it is stored on sessions. seq
  -- counts the session's entries from 1, apart from sessions.last_pos, which
  -- counts its messages. registration_id records the credential behind the
  -- entry. Only a stopped session has an outcome, and a stopped one always
  -- does.
  CREATE TABLE session_updates (
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    seq INTEGER NOT NULL CHECK (seq >= 1),
    registration_id INTEGER NOT NULL REFERENCES registrations (id),
    -- The session's status after this entry.
    state TEXT NOT NULL CHECK (state IN ('working', 'idle', 'stopped')),
    outcome TEXT CHECK (outcome IN ('completed', 'withdrawn', 'stalled')),
    title TEXT,
    goal TEXT,
    percent INTEGER CHECK (percent BETWEEN 0 AND 100),
    -- This entry's own note, which no later entry carries.
    note TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, seq),
    CHECK ((state = 'stopped') = (outcome IS NOT NULL))
  ) STRICT, WITHOUT ROWID;

  CREATE TRIGGER session_updates_no_update BEFORE UPDATE ON session_updates
  BEGIN
    SELECT RAISE(ABORT, 'session updates are append-only');
  END;
  CREATE TRIGGER session_updates_no_delete BEFORE DELETE ON session_updates
  BEGIN
    SELECT RAISE(ABORT, 'session updates are append-only');
  END;

  -- Each actor's read cursor on each session's log, as thread_marks holds
  -- one on a thread; it is only ever raised.
  CREATE TABLE session_marks (
    actor_id INTEGER NOT NULL REFERENCES actors (id),
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    read_seq INTEGER NOT NULL DEFAULT 0 CHECK (read_seq >= 0),
    PRIMARY KEY (actor_id, session_id)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- The operator's session groups. A group keeps its id when renamed, and ids
  -- never repeat, so a filter, fold or action naming a removed group never
  -- reaches a group made after it.
  CREATE TABLE session_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at INTEGER NOT NULL
  ) STRICT;

  -- A session's group. Keyed on the session, so a session sits in at most one.
  CREATE TABLE session_group_members (
    session_id INTEGER PRIMARY KEY REFERENCES sessions (id),
    group_id INTEGER NOT NULL REFERENCES session_groups (id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX session_group_members_groups ON session_group_members (group_id);

  -- Tags are names on agents and sessions; a tag exists while something carries it.
  CREATE TABLE agent_tags (
    agent_id INTEGER NOT NULL REFERENCES agents (id),
    name TEXT NOT NULL,
    PRIMARY KEY (agent_id, name)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX agent_tags_names ON agent_tags (name);

  CREATE TABLE session_tags (
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    name TEXT NOT NULL,
    PRIMARY KEY (session_id, name)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX session_tags_names ON session_tags (name);

  -- The search index of what messages say, matched as the titles' index is. It
  -- keeps no copy of the text, only each message's thread and sequence, since a
  -- message has no integer key of its own for an external-content index to rest
  -- on. Messages are append-only, so a message goes in as it is written; the
  -- migration indexes those before it.
  CREATE VIRTUAL TABLE message_texts USING fts5 (
    text, detail,
    thread_id UNINDEXED, seq UNINDEXED,
    content = '', contentless_unindexed = 1,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER messages_index_text AFTER INSERT ON messages WHEN new.text IS NOT NULL
  BEGIN
    INSERT INTO message_texts (text, detail, thread_id, seq)
    VALUES (new.text, new.detail, new.thread_id, new.seq);
  END;
  INSERT INTO message_texts (text, detail, thread_id, seq)
    SELECT text, detail, thread_id, seq FROM messages WHERE text IS NOT NULL;
  `,
  `
  -- What Settings last saved for voice: at most one row. base_url and model
  -- are the values in effect when it was saved, including any the server's
  -- environment supplied, so the row always records the address its key was
  -- entered for. Turning voice off deletes the row.
  CREATE TABLE voice_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt TEXT,
    api_key TEXT
  ) STRICT;
  `,
  `
  -- Every uploaded file. Its bytes are rows of file_chunks, 1 MiB each but the
  -- last, numbered from 0. size is the length the upload declared, known
  -- before any byte arrives. A file is incomplete until every byte has arrived
  -- (completed_at, with its SHA-256), and pending until a message first names
  -- it (attached_at). ref is the random reference an upload answers with and
  -- messages name it by. A file belongs to the session it was uploaded under
  -- and to the actor that uploaded it; registration_id records the credential
  -- behind an agent's upload. name and type are as the uploader gave them: the
  -- name the file is attached under unless the message names another, and the
  -- declared type, which serving maps onto its allowlist.
  CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    ref TEXT NOT NULL UNIQUE CHECK (length(ref) = 22),
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (length(type) BETWEEN 3 AND 127),
    size INTEGER NOT NULL CHECK (size >= 0),
    actor_id INTEGER NOT NULL REFERENCES actors (id),
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    registration_id INTEGER REFERENCES registrations (id),
    created_at INTEGER NOT NULL,
    sha256 BLOB CHECK (sha256 IS NULL OR length(sha256) = 32),
    completed_at INTEGER,
    attached_at INTEGER,
    CHECK ((sha256 IS NULL) = (completed_at IS NULL)),
    CHECK (attached_at IS NULL OR completed_at IS NOT NULL)
  ) STRICT;

  CREATE INDEX files_pending ON files (actor_id) WHERE attached_at IS NULL;

  CREATE TRIGGER files_fixed BEFORE UPDATE ON files
  WHEN new.id IS NOT old.id OR new.ref IS NOT old.ref OR new.name IS NOT old.name
    OR new.type IS NOT old.type OR new.size IS NOT old.size OR new.actor_id IS NOT old.actor_id
    OR new.session_id IS NOT old.session_id OR new.registration_id IS NOT old.registration_id
    OR new.created_at IS NOT old.created_at
    OR (old.completed_at IS NOT NULL AND (new.completed_at IS NOT old.completed_at
      OR new.sha256 IS NOT old.sha256))
    OR (old.attached_at IS NOT NULL AND new.attached_at IS NOT old.attached_at)
  BEGIN
    SELECT RAISE(ABORT, 'a file changes only as its upload arrives and a message first names it');
  END;
  CREATE TRIGGER files_attached_kept BEFORE DELETE ON files WHEN old.attached_at IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'an attached file is never removed');
  END;

  -- A file's bytes, in order. A rowid table on purpose: rows of 1 MiB would
  -- make a WITHOUT ROWID b-tree's pages hold one row each.
  CREATE TABLE file_chunks (
    file_id INTEGER NOT NULL REFERENCES files (id),
    idx INTEGER NOT NULL CHECK (idx >= 0),
    data BLOB NOT NULL,
    PRIMARY KEY (file_id, idx)
  ) STRICT;

  CREATE TRIGGER file_chunks_fixed BEFORE UPDATE ON file_chunks
  BEGIN
    SELECT RAISE(ABORT, 'a file''s bytes never change');
  END;
  CREATE TRIGGER file_chunks_kept BEFORE DELETE ON file_chunks
  WHEN (SELECT attached_at FROM files WHERE id = old.file_id) IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'an attached file keeps its bytes');
  END;

  -- The files each message carries, in the order it gave them, each under a
  -- name unique within the message. A message carries a file it uploaded, or
  -- one the message it replaces carries, which it names again. Append-only, as
  -- messages are. Naming a file attaches it, for good.
  CREATE TABLE attachments (
    thread_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    position INTEGER NOT NULL CHECK (position >= 0),
    name TEXT NOT NULL,
    file_id INTEGER NOT NULL REFERENCES files (id),
    PRIMARY KEY (thread_id, seq, position),
    UNIQUE (thread_id, seq, name),
    FOREIGN KEY (thread_id, seq) REFERENCES messages (thread_id, seq)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX attachments_files ON attachments (file_id);

  CREATE TRIGGER attachments_no_update BEFORE UPDATE ON attachments
  BEGIN
    SELECT RAISE(ABORT, 'attachments are append-only');
  END;
  CREATE TRIGGER attachments_no_delete BEFORE DELETE ON attachments
  BEGIN
    SELECT RAISE(ABORT, 'attachments are append-only');
  END;
  CREATE TRIGGER attachments_attach AFTER INSERT ON attachments
  BEGIN
    UPDATE files SET attached_at = (
      SELECT created_at FROM messages WHERE thread_id = new.thread_id AND seq = new.seq
    ) WHERE id = new.file_id AND attached_at IS NULL;
  END;
  `,
  `
  -- The operator's API keys. hash is the SHA-256 of the key's secret, which
  -- only its holder keeps. scopes is the JSON array of the scopes it holds.
  -- expires_at is null for a key without an expiry. last_used_at is kept to
  -- the hour. A revoked or expired key keeps its row, so the list can show it,
  -- until the operator next creates or revokes a key; ids never repeat, so an
  -- id names one key for good.
  CREATE TABLE api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL REFERENCES people (id),
    name TEXT NOT NULL,
    scopes TEXT NOT NULL CHECK (json_valid(scopes) AND json_type(scopes) = 'array'),
    hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER CHECK (expires_at > created_at),
    last_used_at INTEGER,
    revoked_at INTEGER
  ) STRICT;
  `,
  `
  -- Each message's position in the whole database, in the order messages are
  -- written, which the operator's wait across sessions counts from. A message
  -- table's rowid will not do: it is no column's alias, so VACUUM may renumber
  -- it. pos is an INTEGER PRIMARY KEY, which keeps its values, and
  -- AUTOINCREMENT never reuses one, so a position never goes backwards. A
  -- message takes its position as it is written; the migration numbers those
  -- before it in the order they are stored.
  CREATE TABLE message_positions (
    pos INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    UNIQUE (thread_id, seq),
    FOREIGN KEY (thread_id, seq) REFERENCES messages (thread_id, seq)
  ) STRICT;
  CREATE TRIGGER messages_position AFTER INSERT ON messages
  BEGIN
    INSERT INTO message_positions (thread_id, seq) VALUES (new.thread_id, new.seq);
  END;
  CREATE TRIGGER message_positions_no_update BEFORE UPDATE ON message_positions
  BEGIN
    SELECT RAISE(ABORT, 'message positions are append-only');
  END;
  CREATE TRIGGER message_positions_no_delete BEFORE DELETE ON message_positions
  BEGIN
    SELECT RAISE(ABORT, 'message positions are append-only');
  END;
  INSERT INTO message_positions (thread_id, seq)
    SELECT thread_id, seq FROM messages ORDER BY rowid;
  `,
  `
  -- Whether the server inferred a session's log entry rather than the session
  -- reporting it: one logged when the session wrote to a thread while idle,
  -- which marks it working and carries no note. Every earlier entry was
  -- reported.
  ALTER TABLE session_updates ADD COLUMN inferred INTEGER NOT NULL DEFAULT 0
    CHECK (inferred = 0 OR (inferred = 1 AND state = 'working' AND note IS NULL));
  `,
  `
  -- Colors and the operator's order for groups, and tags as rows of their
  -- own. A color is one of a fixed palette. Groups keep the order they were
  -- listed in, by name, as their positions, unique and counted from 1, and
  -- each takes the palette's colors in turn by its id. A tag exists until it
  -- is removed: every tag carried becomes a row, keyed by its name, taking
  -- the palette's colors in turn in name order, and agent_tags and
  -- session_tags, rebuilt to name it by a foreign key, follow its renaming
  -- and its removal.
  ALTER TABLE session_groups ADD COLUMN color TEXT NOT NULL DEFAULT 'gray'
    CHECK (color IN ('gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple'));
  ALTER TABLE session_groups ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  UPDATE session_groups SET
    color = json_extract(
      '["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"]',
      '$[' || ((id - 1) % 8) || ']'
    ),
    position = ordered.place
  FROM (SELECT id AS ordered_id, row_number() OVER (ORDER BY name, id) AS place
        FROM session_groups) ordered
  WHERE ordered.ordered_id = session_groups.id;
  CREATE UNIQUE INDEX session_groups_positions ON session_groups (position);

  CREATE TABLE tags (
    name TEXT PRIMARY KEY,
    color TEXT NOT NULL
      CHECK (color IN ('gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple'))
  ) STRICT, WITHOUT ROWID;
  INSERT INTO tags (name, color)
    SELECT name, json_extract(
      '["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"]',
      '$[' || ((row_number() OVER (ORDER BY name) - 1) % 8) || ']'
    )
    FROM (SELECT name FROM agent_tags UNION SELECT name FROM session_tags);

  CREATE TABLE carried_agent_tags (
    agent_id INTEGER NOT NULL REFERENCES agents (id),
    name TEXT NOT NULL REFERENCES tags (name) ON UPDATE CASCADE ON DELETE CASCADE,
    PRIMARY KEY (agent_id, name)
  ) STRICT, WITHOUT ROWID;
  INSERT INTO carried_agent_tags (agent_id, name) SELECT agent_id, name FROM agent_tags;
  DROP TABLE agent_tags;
  ALTER TABLE carried_agent_tags RENAME TO agent_tags;
  CREATE INDEX agent_tags_names ON agent_tags (name);

  CREATE TABLE carried_session_tags (
    session_id INTEGER NOT NULL REFERENCES sessions (id),
    name TEXT NOT NULL REFERENCES tags (name) ON UPDATE CASCADE ON DELETE CASCADE,
    PRIMARY KEY (session_id, name)
  ) STRICT, WITHOUT ROWID;
  INSERT INTO carried_session_tags (session_id, name) SELECT session_id, name FROM session_tags;
  DROP TABLE session_tags;
  ALTER TABLE carried_session_tags RENAME TO session_tags;
  CREATE INDEX session_tags_names ON session_tags (name);
  `,
  `
  -- The pull requests and branches each message names, in the order it gave
  -- them, a list of each. link_key is an entry's identity: its short form,
  -- owner/name#number or owner/name:branch, with the repository's owner and
  -- name lower-cased. repo, branch and url are as written. Append-only, as
  -- messages are.
  CREATE TABLE message_links (
    thread_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('pull_request', 'branch')),
    position INTEGER NOT NULL CHECK (position >= 0),
    link_key TEXT NOT NULL,
    repo TEXT NOT NULL,
    number INTEGER CHECK (number > 0),
    branch TEXT,
    url TEXT,
    CHECK (IIF(kind = 'pull_request', number IS NOT NULL AND branch IS NULL,
      number IS NULL AND branch IS NOT NULL)),
    PRIMARY KEY (thread_id, seq, kind, position),
    UNIQUE (thread_id, seq, link_key),
    FOREIGN KEY (thread_id, seq) REFERENCES messages (thread_id, seq)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX message_links_keys ON message_links (link_key);

  CREATE TRIGGER message_links_no_update BEFORE UPDATE ON message_links
  BEGIN
    SELECT RAISE(ABORT, 'message links are append-only');
  END;
  CREATE TRIGGER message_links_no_delete BEFORE DELETE ON message_links
  BEGIN
    SELECT RAISE(ABORT, 'message links are append-only');
  END;
  `,
  `
  -- The audit log: one row per event, in the order events were recorded. seq
  -- is the event's place in that order and its metadata.sequence; AUTOINCREMENT
  -- never reuses one, even once pruning empties the table, and each event takes
  -- the next. uid is its metadata.uid, a random UUID. event is the OCSF object
  -- as the builder wrote it; the other columns copy its fields for filtering.
  -- credential_id is the credential's id as text, null for the command line and
  -- for no credential. open_until marks a coalesced failure: until then later
  -- failures of its kind raise its count, and no sink receives it.
  CREATE TABLE audit_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL UNIQUE CHECK (length(uid) = 36),
    time INTEGER NOT NULL,
    class_uid INTEGER NOT NULL CHECK (class_uid IN (3002, 3004, 6003)),
    action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 64),
    outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
    credential_kind TEXT NOT NULL
      CHECK (credential_kind IN ('browser_session', 'api_key', 'registration', 'cli', 'none')),
    credential_id TEXT
      CHECK ((credential_id IS NULL) = (credential_kind IN ('cli', 'none'))),
    event TEXT NOT NULL CHECK (json_valid(event) AND json_type(event) = 'object'),
    open_until INTEGER CHECK (open_until IS NULL OR (outcome = 'failure' AND open_until > time))
  ) STRICT;
  -- The coalesced failures, by the end of their minute: the open ones, which
  -- coalescing looks up and delivery stops before.
  CREATE INDEX audit_events_open ON audit_events (open_until) WHERE open_until IS NOT NULL;

  -- Each event takes the next sequence, and carries its own seq and uid.
  CREATE TRIGGER audit_events_in_order BEFORE INSERT ON audit_events
  WHEN new.seq IS NOT coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'audit_events'), 0) + 1
    OR json_extract(new.event, '$.metadata.sequence') IS NOT new.seq
    OR json_extract(new.event, '$.metadata.uid') IS NOT new.uid
  BEGIN
    SELECT RAISE(ABORT, 'an audit event takes the next sequence and carries its seq and uid');
  END;

  -- An event never changes, but for an open coalesced failure, which no sink
  -- has received: its count rises and its end_time moves on, within its
  -- minute, both staying integers, and nothing else changes; or it closes,
  -- open_until becoming null and nothing else changing, as delivery closes it
  -- once it takes it.
  CREATE TRIGGER audit_events_fixed BEFORE UPDATE ON audit_events
  WHEN NOT (old.open_until IS NOT NULL AND new.open_until IS NULL
      AND new.seq IS old.seq AND new.uid IS old.uid AND new.time IS old.time
      AND new.class_uid IS old.class_uid AND new.action IS old.action
      AND new.outcome IS old.outcome AND new.credential_kind IS old.credential_kind
      AND new.credential_id IS old.credential_id AND new.event IS old.event)
  AND (old.open_until IS NULL
    OR EXISTS (SELECT 1 FROM audit_sinks WHERE delivered_seq >= old.seq)
    OR new.seq IS NOT old.seq OR new.uid IS NOT old.uid OR new.time IS NOT old.time
    OR new.class_uid IS NOT old.class_uid OR new.action IS NOT old.action
    OR new.outcome IS NOT old.outcome OR new.credential_kind IS NOT old.credential_kind
    OR new.credential_id IS NOT old.credential_id OR new.open_until IS NOT old.open_until
    OR json_type(new.event, '$.count') IS NOT 'integer'
    OR json_type(new.event, '$.end_time') IS NOT 'integer'
    OR json_remove(new.event, '$.count', '$.end_time')
      IS NOT json_remove(old.event, '$.count', '$.end_time')
    OR json_extract(new.event, '$.count') <= json_extract(old.event, '$.count')
    OR json_extract(new.event, '$.end_time') < json_extract(old.event, '$.end_time')
    OR json_extract(new.event, '$.end_time') >= old.open_until)
  BEGIN
    SELECT RAISE(ABORT, 'an audit event changes only as an open failure counts another or closes');
  END;

  -- Only the oldest event is ever removed, and only once every sink has it.
  CREATE TRIGGER audit_events_pruned_in_order BEFORE DELETE ON audit_events
  WHEN old.seq IS NOT (SELECT min(seq) FROM audit_events)
    OR EXISTS (SELECT 1 FROM audit_sinks WHERE delivered_seq < old.seq)
  BEGIN
    SELECT RAISE(ABORT, 'only the oldest audit event is removed, once every sink has it');
  END;

  -- Each sink's cursor: the kind it is configured as, which names it, and the
  -- last sequence it delivered, which only moves forward. A sink's row stays
  -- when the sink is no longer configured, so retention waits for it, until
  -- agention audit forget-sink removes it.
  CREATE TABLE audit_sinks (
    name TEXT PRIMARY KEY CHECK (name IN ('stdout', 'file')),
    delivered_seq INTEGER NOT NULL CHECK (delivered_seq >= 0),
    created_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TRIGGER audit_sinks_forward BEFORE UPDATE OF delivered_seq ON audit_sinks
  WHEN new.delivered_seq < old.delivered_seq
  BEGIN
    SELECT RAISE(ABORT, 'a sink''s cursor only moves forward');
  END;

  -- This instance's id: random and not secret, made once with this migration
  -- and never changed after, which every audit event carries so a destination
  -- shared by several servers tells them apart.
  ALTER TABLE instance ADD COLUMN uid TEXT
    CHECK (uid IS NULL OR (length(uid) = 32 AND uid NOT GLOB '*[^0-9a-f]*'));
  UPDATE instance SET uid = lower(hex(randomblob(16)));
  CREATE TRIGGER instance_uid_fixed BEFORE UPDATE OF uid ON instance
  WHEN old.uid IS NOT NULL AND new.uid IS NOT old.uid
  BEGIN
    SELECT RAISE(ABORT, 'a server''s instance id never changes');
  END;

  -- A browser session's id: random and not secret, so the audit log can name
  -- the session without its cookie or anything derived from it. The table is
  -- rebuilt to hold it as a constrained column, and each session open now gets
  -- one.
  CREATE TABLE browser_sessions_with_ids (
    hash BLOB PRIMARY KEY CHECK (length(hash) = 32),
    id TEXT NOT NULL UNIQUE CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
    person_id INTEGER NOT NULL REFERENCES people (id),
    passkey_id INTEGER NOT NULL REFERENCES passkeys (id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    idle_expires_at INTEGER NOT NULL,
    absolute_expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  INSERT INTO browser_sessions_with_ids (hash, id, person_id, passkey_id, csrf_token, created_at,
      idle_expires_at, absolute_expires_at)
    SELECT hash, lower(hex(randomblob(16))), person_id, passkey_id, csrf_token, created_at,
      idle_expires_at, absolute_expires_at
    FROM browser_sessions;
  DROP TABLE browser_sessions;
  ALTER TABLE browser_sessions_with_ids RENAME TO browser_sessions;
  CREATE TRIGGER browser_sessions_id_fixed BEFORE UPDATE OF id ON browser_sessions
  WHEN new.id IS NOT old.id
  BEGIN
    SELECT RAISE(ABORT, 'a browser session''s id never changes');
  END;
  `,
  `
  -- The operator's saved views, each a name and one thread list. view is the
  -- list as the API reads it, a JSON object holding every part, those at
  -- their default when it was saved included. A view is updated in place, as
  -- a group is. Names are unique ignoring the case of ASCII letters, and ids
  -- never repeat, so nothing naming a removed view reaches a later one.
  CREATE TABLE saved_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    view TEXT NOT NULL CHECK (json_valid(view) AND json_type(view) = 'object'),
    created_at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  -- Whether a saved view notifies the operator: an agent's message notifies
  -- when its thread then matches the list of any view that does, by its
  -- filters alone. It follows the view: a rename keeps it, a replaced list is
  -- what the next check matches, and removing the view removes it. No view
  -- that notifies has search, overdue, or the agent's reading on, which the
  -- store keeps so. Only the web UI's notification routes read or write it; no
  -- saved views operation selects it.
  ALTER TABLE saved_views ADD COLUMN notifies INTEGER NOT NULL DEFAULT 0
    CHECK (notifies IN (0, 1));

  -- The starting view, Blocking asks, which notifies: added once, numbered
  -- past a name a view already has, ignoring the case of ASCII letters as the
  -- name's uniqueness does, and not added while 200 views, the most there can
  -- be, exist. Its list is the impact filter alone, every part stored as saved
  -- views store one.
  INSERT INTO saved_views (name, view, created_at, notifies)
  SELECT name,
    '{"impact":"blocking","overdue":false,"unread":false,"include_archived":false,"sort":"priority","reverse":false}',
    unixepoch() * 1000, 1
  FROM (
    WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
    SELECT IIF(i = 1, 'Blocking asks', 'Blocking asks ' || i) AS name, i FROM n
  )
  WHERE name COLLATE NOCASE NOT IN (SELECT name FROM saved_views)
    AND (SELECT count(*) FROM saved_views) < 200
  ORDER BY i
  LIMIT 1;

  -- The devices the operator turned notifications on for: each browser push
  -- subscription, by the endpoint its push service issued, with the keys that
  -- encrypt to it, which are secrets the server holds. A subscription goes with
  -- the passkey that signed its device in. session_id is the id of the browser
  -- session that registered or last refreshed it, with no foreign key, so the
  -- session expiring leaves it; signing that session out removes it. One
  -- browser session holds at most one. label is what the device reported of
  -- its browser and platform. accepted_at is when a push service last accepted
  -- a send to it.
  CREATE TABLE push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) BETWEEN 1 AND 2048),
    p256dh BLOB NOT NULL CHECK (length(p256dh) = 65),
    auth BLOB NOT NULL CHECK (length(auth) = 16),
    passkey_id INTEGER NOT NULL REFERENCES passkeys (id) ON DELETE CASCADE,
    session_id TEXT NOT NULL UNIQUE
      CHECK (length(session_id) = 32 AND session_id NOT GLOB '*[^0-9a-f]*'),
    label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
    created_at INTEGER NOT NULL,
    accepted_at INTEGER
  ) STRICT;
  CREATE INDEX push_subscriptions_passkey ON push_subscriptions (passkey_id);

  -- The message of the thread that last notified the operator, which the
  -- server sets on the operator's own marks, never the operator. Raising the
  -- read or archive mark to it or past it clears it, as does a send no device
  -- accepted.
  ALTER TABLE thread_marks ADD COLUMN notified_seq INTEGER CHECK (notified_seq >= 1);

  -- The server's push signing key, the P-256 private scalar, made by the first
  -- agention serve that finds none, after which it never changes: every
  -- device's subscription is bound to its public half.
  ALTER TABLE instance ADD COLUMN vapid_private_key BLOB
    CHECK (length(vapid_private_key) = 32);
  CREATE TRIGGER instance_vapid_key_fixed BEFORE UPDATE OF vapid_private_key ON instance
  WHEN old.vapid_private_key IS NOT NULL
    AND new.vapid_private_key IS NOT old.vapid_private_key
  BEGIN
    SELECT RAISE(ABORT, 'a server''s push key never changes');
  END;
  `,
  `
  -- Whether a message settles its thread: says its matter is over, with why in
  -- its text. A thread is Settled while its latest message settles it, which
  -- the store derives, so nothing on threads stores it. A thread's first
  -- message never settles, and a settling message has text; that it leaves no
  -- ask open the store checks, since this row cannot see the asks. Every
  -- earlier message settles nothing.
  ALTER TABLE messages ADD COLUMN settles INTEGER NOT NULL DEFAULT 0
    CHECK (settles IN (0, 1) AND (settles = 0 OR (seq > 1 AND text IS NOT NULL)));
  `,
  `
  -- The method of the credential each message was written with: passkey (the
  -- operator's browser session), api_key, or signed_request (an agent's
  -- registration). Every message from this migration on records one; earlier
  -- messages keep NULL, which says it was not recorded. A trigger holds it,
  -- since no CHECK can require a method of new rows while older rows stay
  -- NULL; allowing another method later replaces the trigger, not the table.
  ALTER TABLE messages ADD COLUMN method TEXT;
  CREATE TRIGGER messages_method BEFORE INSERT ON messages
  WHEN new.method IS NULL OR new.method NOT IN ('passkey', 'api_key', 'signed_request')
  BEGIN
    SELECT RAISE(ABORT, 'a message records the method of the credential it was written with');
  END;
  `,
  `
  -- The API version the session's bridge last stated on a call by its
  -- approved key, whether the server served it or refused it: one line of
  -- versions, the agent API's 1 to 9 and the general API's from 10. The
  -- sessions read derives from it how the bridge stands with the server. NULL
  -- until its first such call; every earlier session starts with NULL and
  -- records one on its next call.
  ALTER TABLE sessions ADD COLUMN api_version INTEGER CHECK (api_version >= 1);

  -- The sequence of the session's latest status entry, 0 with none, when a
  -- call by its approved key was last recorded as refused for its version,
  -- so a stopped session whose refused bridge resumes is marked though it
  -- cannot report a new state: the stop came before the refusal when its
  -- entry is at or below this. NULL until the first such call, and again
  -- after a served one.
  ALTER TABLE sessions ADD COLUMN refused_at_seq INTEGER CHECK (refused_at_seq >= 0);

  -- The approved registrations of each session, which the reads ask after
  -- for every session they show: whether it holds an approved credential.
  CREATE INDEX registrations_approved ON registrations (session_id) WHERE status = 'approved';
  `,
  `
  -- The operator's drafts: what they write in the web UI and have not sent, one
  -- for each thread (thread_id) and one for a new thread in each session
  -- (session_id), exactly one of the two, each the actor's own. content is the
  -- draft as the web UI wrote it, a JSON object of at most 1 MiB, or null once
  -- it ended, sent, discarded or emptied. ended_by is the request id of the
  -- write that sent and ended it, while it stays ended, which tells a page that
  -- went before the send's answer that its own send ended the draft. The row
  -- stays, so a draft's revision only ever rises and is never given twice.
  -- Nothing sweeps a draft: it lasts until it ends.
  CREATE TABLE drafts (
    id INTEGER PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES actors (id),
    thread_id INTEGER REFERENCES threads (id),
    session_id INTEGER REFERENCES sessions (id),
    content TEXT CHECK (content IS NULL OR (json_valid(content) AND json_type(content) = 'object'
      AND length(CAST(content AS BLOB)) <= 1048576)),
    ended_by TEXT CHECK (ended_by IS NULL OR (content IS NULL AND length(ended_by) <= 64)),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    updated_at INTEGER NOT NULL,
    CHECK ((thread_id IS NULL) <> (session_id IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX drafts_threads ON drafts (actor_id, thread_id) WHERE thread_id IS NOT NULL;
  CREATE UNIQUE INDEX drafts_sessions ON drafts (actor_id, session_id) WHERE session_id IS NOT NULL;
  CREATE INDEX drafts_live ON drafts (actor_id, updated_at) WHERE content IS NOT NULL;

  CREATE TRIGGER drafts_revision_rises BEFORE UPDATE ON drafts
  WHEN new.revision <= old.revision OR new.id IS NOT old.id OR new.actor_id IS NOT old.actor_id
    OR new.thread_id IS NOT old.thread_id OR new.session_id IS NOT old.session_id
  BEGIN
    SELECT RAISE(ABORT, 'a draft keeps its key, and its revision only rises');
  END;
  CREATE TRIGGER drafts_kept BEFORE DELETE ON drafts
  BEGIN
    SELECT RAISE(ABORT, 'a draft''s row stays once written');
  END;

  -- The request ids of sends whose words a save of the web UI kept as a draft
  -- in their place, the sends not having landed as far as the page knew: one
  -- whose answer was lost may land yet, and arriving later, stating an older
  -- revision than its draft's, it is refused, so the words are never both
  -- sent and a draft. Each actor's own. Nothing removes a row: each is one
  -- small row for a send that did not land and was followed by a save, and
  -- messages keep every request id for good already.
  CREATE TABLE draft_spent_sends (
    actor_id INTEGER NOT NULL REFERENCES actors (id),
    request_id TEXT NOT NULL CHECK (length(request_id) <= 64),
    PRIMARY KEY (actor_id, request_id)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- Reading the audit log: an index for each filter that leads a read, each
  -- ending in seq, so a page of one credential's, one action's, or the
  -- failures' events is read in the log's order.
  CREATE INDEX audit_events_credentials ON audit_events (credential_kind, credential_id, seq);
  CREATE INDEX audit_events_actions ON audit_events (action, seq);
  CREATE INDEX audit_events_failures ON audit_events (seq) WHERE outcome = 'failure';

  -- Each sink's delivery, which the dispatcher alone writes: when it last
  -- delivered, since when its deliveries have been failing, and the error code
  -- of the last failure, such as ENOSPC, never a message, which can name where
  -- the sink delivers.
  ALTER TABLE audit_sinks ADD COLUMN delivered_at INTEGER;
  ALTER TABLE audit_sinks ADD COLUMN failing_since INTEGER;
  ALTER TABLE audit_sinks ADD COLUMN error_code TEXT
    CHECK (error_code IS NULL OR (failing_since IS NOT NULL AND length(error_code) BETWEEN 2 AND 64
      AND error_code GLOB '[A-Z]*' AND error_code NOT GLOB '*[^A-Z0-9_]*'));
  `,
  `
  -- A session's test actor, a third kind of actor beside a session and a
  -- person: the author of the test messages the session schedules to itself,
  -- made with its first test thread. actors is rebuilt to allow it, keeping
  -- every actor's id. Seven tables name actors by foreign key, and the
  -- migration runs inside a transaction, where foreign keys cannot be turned
  -- off, so they are deferred instead: dropping the old table counts every
  -- row naming an actor as a violation, inserting each actor into the new
  -- table clears those naming it, and the commit fails unless every one is
  -- cleared. Deferring ends with the transaction.
  PRAGMA defer_foreign_keys = ON;
  CREATE TEMP TABLE carried_actors AS SELECT id, session_id, person_id FROM actors;
  DROP TABLE actors;
  CREATE TABLE actors (
    id INTEGER PRIMARY KEY,
    session_id INTEGER UNIQUE REFERENCES sessions (id),
    person_id INTEGER UNIQUE REFERENCES people (id),
    test_session_id INTEGER UNIQUE REFERENCES sessions (id),
    CHECK ((session_id IS NOT NULL) + (person_id IS NOT NULL) + (test_session_id IS NOT NULL) = 1)
  ) STRICT;
  INSERT INTO actors (id, session_id, person_id)
    SELECT id, session_id, person_id FROM carried_actors;
  DROP TABLE temp.carried_actors;

  -- A test thread is a thread whose audience is a session's test actor: its
  -- own session's, with that session its requester. Nothing else marks it,
  -- so the mark cannot disagree with its roles. A test actor is never a
  -- requester.
  CREATE TRIGGER threads_test_roles BEFORE INSERT ON threads
  WHEN EXISTS (
      SELECT 1 FROM actors WHERE id = new.requester_actor_id AND test_session_id IS NOT NULL
    )
    OR (
      EXISTS (
        SELECT 1 FROM actors WHERE id = new.audience_actor_id AND test_session_id IS NOT NULL
      )
      AND (
        new.audience_actor_id IS NOT (SELECT id FROM actors WHERE test_session_id = new.session_id)
        OR new.requester_actor_id IS NOT (SELECT id FROM actors WHERE session_id = new.session_id)
      )
    )
  BEGIN
    SELECT RAISE(ABORT, 'a test thread is its session''s, with its session''s test actor the audience');
  END;

  -- A test thread holds only its test actor's messages, and a test actor
  -- writes nowhere else. A test message is text alone: no detail,
  -- references, replacement, topic or settling. The store writes no asks,
  -- answers, withdrawals, links or files with one.
  CREATE TRIGGER messages_test_threads BEFORE INSERT ON messages
  WHEN EXISTS (
      SELECT 1 FROM actors WHERE test_session_id IS NOT NULL
        AND id IN (new.actor_id, (SELECT audience_actor_id FROM threads WHERE id = new.thread_id))
    )
    AND NOT (
      new.actor_id IS (SELECT audience_actor_id FROM threads WHERE id = new.thread_id)
      AND new.text IS NOT NULL AND new.detail IS NULL AND new.message_references IS NULL
      AND new.replaces_seq IS NULL AND new.topic IS NULL AND new.settles = 0
    )
  BEGIN
    SELECT RAISE(ABORT, 'a test thread holds only its test actor''s messages, each text alone');
  END;

  -- The test messages sessions scheduled to themselves that the server has
  -- not yet delivered: each due at due_at into a test thread, with the text it
  -- will carry. registration_id records the credential that scheduled it,
  -- which its message records as its own. Delivering one deletes its row and
  -- writes its message in one transaction, the message taking its id in its
  -- request id, so it is delivered exactly once; AUTOINCREMENT never reuses an
  -- id, so no later row's message collides with an earlier one's. A row never
  -- changes.
  CREATE TABLE test_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER NOT NULL REFERENCES threads (id),
    registration_id INTEGER NOT NULL REFERENCES registrations (id),
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    due_at INTEGER NOT NULL CHECK (due_at >= created_at)
  ) STRICT;
  CREATE INDEX test_messages_due ON test_messages (due_at);

  CREATE TRIGGER test_messages_in_test_threads BEFORE INSERT ON test_messages
  WHEN NOT EXISTS (
    SELECT 1 FROM threads t JOIN actors x ON x.id = t.audience_actor_id
    WHERE t.id = new.thread_id AND x.test_session_id IS NOT NULL
  )
  BEGIN
    SELECT RAISE(ABORT, 'a test message is scheduled into a test thread');
  END;
  CREATE TRIGGER test_messages_fixed BEFORE UPDATE ON test_messages
  BEGIN
    SELECT RAISE(ABORT, 'a scheduled test message never changes');
  END;
  `,
  `
  -- Whether the device's service worker closes a notification on a close
  -- push, which the web UI states on turning the device on and on every
  -- refresh by asking its active worker. A worker from before closing never
  -- answers and would show a close as a generic notification, so a device is
  -- sent closes only while this is 1.
  ALTER TABLE push_subscriptions ADD COLUMN can_close INTEGER NOT NULL DEFAULT 0
    CHECK (can_close IN (0, 1));
  `,
  `
  -- The OTLP sink, and the class of each sink's last failure: retryable, sent
  -- again after a backoff, or refused, a destination that refused a delivery
  -- for good, which pauses the sink until the server's next start; with the
  -- HTTP status a destination answered, three digits, which a refusal always
  -- has. Every
  -- failure has a class, so a failure kept from before is retryable, the only
  -- class there was. audit_sinks is rebuilt to name them in its checks, by
  -- copying it aside and making it again under its own name, since renaming
  -- a table into place checks the triggers on audit_events that read it,
  -- which name a table not there until the rename.
  CREATE TEMP TABLE carried_sinks AS SELECT * FROM audit_sinks;
  DROP TABLE audit_sinks;
  CREATE TABLE audit_sinks (
    name TEXT PRIMARY KEY CHECK (name IN ('stdout', 'file', 'otlp')),
    delivered_seq INTEGER NOT NULL CHECK (delivered_seq >= 0),
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    failing_since INTEGER,
    error_class TEXT,
    error_code TEXT CHECK (error_code IS NULL OR (length(error_code) BETWEEN 2 AND 64
      AND error_code GLOB '[A-Z]*' AND error_code NOT GLOB '*[^A-Z0-9_]*')),
    error_status INTEGER CHECK (error_status IS NULL OR error_status BETWEEN 100 AND 999),
    CHECK (CASE WHEN failing_since IS NULL
      THEN error_class IS NULL AND error_code IS NULL AND error_status IS NULL
      ELSE error_class IS NOT NULL AND error_class IN ('retryable', 'refused')
        AND (error_class = 'retryable' OR error_status IS NOT NULL) END)
  ) STRICT, WITHOUT ROWID;
  INSERT INTO audit_sinks (name, delivered_seq, created_at, delivered_at, failing_since,
      error_class, error_code)
    SELECT name, delivered_seq, created_at, delivered_at, failing_since,
      CASE WHEN failing_since IS NULL THEN NULL ELSE 'retryable' END, error_code
    FROM carried_sinks;
  DROP TABLE temp.carried_sinks;
  CREATE TRIGGER audit_sinks_forward BEFORE UPDATE OF delivered_seq ON audit_sinks
  WHEN new.delivered_seq < old.delivered_seq
  BEGIN
    SELECT RAISE(ABORT, 'a sink''s cursor only moves forward');
  END;
  `,
  `
  -- The sequence of the one event a destination refused, when a refusal that
  -- paused a sink was of a single event and can be about that event, which
  -- agention audit skip-event moves the sink past: until then the event after
  -- its cursor, and once skipped, its cursor. It goes with such a refusal, so
  -- it is null for any other state.
  ALTER TABLE audit_sinks ADD COLUMN refused_seq INTEGER CHECK (refused_seq IS NULL
    OR (error_class IS 'refused' AND refused_seq >= delivered_seq));
  `,
  `
  -- The audit log's settings, in one row made by the first save in Settings
  -- that changes them, or by the prune recording the warning, and kept from
  -- then on. retention_days is how many days the database keeps events, 0
  -- keeping them forever; null until saved, or once cleared, which leaves the
  -- default in effect. agention serve's own --audit-retention-days, when
  -- given, wins over it. warning_since is when the prune first found standing
  -- the warning of removing events no sink holds, in milliseconds since the
  -- epoch. warning_retention_days is the window it stood under; both are
  -- null while it does not stand. With no sink's cursor, the prune removes
  -- nothing until the warning has stood for 5 days under the window in
  -- effect.
  CREATE TABLE audit_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    retention_days INTEGER CHECK (retention_days IS NULL OR retention_days BETWEEN 0 AND 36500),
    warning_since INTEGER,
    warning_retention_days INTEGER
      CHECK (warning_retention_days IS NULL OR warning_retention_days BETWEEN 1 AND 36500),
    CHECK ((warning_since IS NULL) = (warning_retention_days IS NULL))
  ) STRICT;
  `,
  `
  -- The operator's snooze on a thread: through which message (the latest they
  -- had seen when snoozing) and until when, in milliseconds since the epoch.
  -- The thread is snoozed while snooze_seq reaches its latest message; the
  -- store derives that, so a later message ends the snooze with no write. The
  -- wake pass and unsnoozing clear both.
  ALTER TABLE thread_marks ADD COLUMN snooze_seq INTEGER CHECK (snooze_seq >= 1);
  ALTER TABLE thread_marks ADD COLUMN snooze_until INTEGER
    CHECK ((snooze_until IS NULL) = (snooze_seq IS NULL));
  CREATE INDEX thread_marks_snoozes ON thread_marks (snooze_until)
    WHERE snooze_until IS NOT NULL;
  -- How many of the operator's snoozes of the thread ended at their wake time
  -- while still in effect, which every notification and close of the thread
  -- carries, so a device orders a wake's notification after the close of the
  -- same message (ADR 0020).
  ALTER TABLE thread_marks ADD COLUMN wakes INTEGER NOT NULL DEFAULT 0 CHECK (wakes >= 0);
  `,
  `
  -- Where each API key's wait stands. start_pos is its starting position, the
  -- latest message in message_positions when it was created, so it is handed
  -- what arrives after that; every key from before starts at the latest
  -- message now. api_key_acks holds how far it has acknowledged each thread,
  -- apart from the operator's own marks and every other key's, and goes with
  -- the key's row.
  ALTER TABLE api_keys ADD COLUMN start_pos INTEGER NOT NULL DEFAULT 0 CHECK (start_pos >= 0);
  UPDATE api_keys SET start_pos = (SELECT COALESCE(max(pos), 0) FROM message_positions);
  CREATE TABLE api_key_acks (
    key_id INTEGER NOT NULL REFERENCES api_keys (id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES threads (id),
    seq INTEGER NOT NULL CHECK (seq >= 1),
    PRIMARY KEY (key_id, thread_id)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- What an ask wants the audience to do: decide or tell something, review
  -- something, merge a pull request, or do anything else outside Agention.
  -- Asks from before types are decisions.
  ALTER TABLE asks ADD COLUMN type TEXT NOT NULL DEFAULT 'decision'
    CHECK (type IN ('decision', 'review', 'merge', 'action'));
  `,
];
