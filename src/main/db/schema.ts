/** Numbered migrations. Never edit a shipped entry; add a new one. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE games (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    source TEXT NOT NULL,
    player_color TEXT NOT NULL DEFAULT 'w',
    result TEXT NOT NULL DEFAULT '*',
    initial_fen TEXT NOT NULL,
    pgn TEXT NOT NULL DEFAULT '',
    white TEXT,
    black TEXT,
    opening_eco TEXT,
    opening_name TEXT,
    accuracy_white REAL,
    accuracy_black REAL,
    analysis_depth INTEGER NOT NULL DEFAULT 0,
    has_gaps INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX games_user_started ON games(user_id, started_at DESC);

  CREATE TABLE moves (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    san TEXT NOT NULL,
    uci TEXT NOT NULL,
    color TEXT NOT NULL,
    fen_before TEXT NOT NULL,
    fen_after TEXT NOT NULL,
    eval_before TEXT NOT NULL,
    eval_after TEXT NOT NULL,
    best_uci TEXT,
    best_san TEXT,
    loss REAL NOT NULL,
    accuracy REAL NOT NULL,
    grade TEXT NOT NULL,
    lines_json TEXT NOT NULL,
    refutation_json TEXT,
    motifs_json TEXT NOT NULL,
    explanation TEXT NOT NULL,
    depth INTEGER NOT NULL,
    PRIMARY KEY (game_id, ply)
  );

  CREATE TABLE chats (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    messages_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, ply)
  );
  `,
  // 2: games imported from an online account remember their id there, so they import once
  `
  ALTER TABLE games ADD COLUMN external_id TEXT;
  CREATE UNIQUE INDEX games_external ON games(user_id, external_id) WHERE external_id IS NOT NULL;
  `,
  // 3: player ratings and the game's page (chess.com), and when a live game was last matched to chess.com
  `
  ALTER TABLE games ADD COLUMN white_elo INTEGER;
  ALTER TABLE games ADD COLUMN black_elo INTEGER;
  ALTER TABLE games ADD COLUMN url TEXT;
  ALTER TABLE games ADD COLUMN players_checked_at INTEGER;
  `,
  // 4: the game's moves as one string, to find the same game saved twice, and the game a copy belongs to
  `
  ALTER TABLE games ADD COLUMN move_key TEXT;
  ALTER TABLE games ADD COLUMN duplicate_of INTEGER REFERENCES games(id) ON DELETE CASCADE;
  UPDATE games SET move_key = (
    SELECT group_concat(uci, ' ') FROM (SELECT uci FROM moves m WHERE m.game_id = games.id ORDER BY m.ply)
  );
  CREATE INDEX games_move_key ON games(user_id, move_key) WHERE move_key IS NOT NULL;
  `,
  // 5: the clock the game was played at, how it ended, and the last position of an imported game (known before its review)
  `
  ALTER TABLE games ADD COLUMN time_control TEXT;
  ALTER TABLE games ADD COLUMN time_class TEXT;
  ALTER TABLE games ADD COLUMN termination TEXT;
  ALTER TABLE games ADD COLUMN final_fen TEXT;
  `
]
