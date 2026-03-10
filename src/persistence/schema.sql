CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    transport_config TEXT NOT NULL,
    runtime_config TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'stopped',
    registered_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen TEXT,
    health_score REAL DEFAULT 1.0
);

CREATE TABLE IF NOT EXISTS tools (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id),
    name TEXT NOT NULL,
    description TEXT,
    input_schema TEXT NOT NULL,
    mapped_actions TEXT NOT NULL,
    mapped_channels TEXT,
    param_template TEXT,
    required_auth TEXT,
    avg_latency_ms REAL DEFAULT 0.0,
    success_rate REAL DEFAULT 1.0,
    call_count INTEGER DEFAULT 0
);

CREATE VIRTUAL TABLE IF NOT EXISTS tool_embeddings USING vec0(
    tool_id TEXT PRIMARY KEY,
    embedding FLOAT[384]
);

CREATE TABLE IF NOT EXISTS tlb_entries (
    key_hash TEXT PRIMARY KEY,
    key_json TEXT NOT NULL,
    entry_json TEXT NOT NULL,
    hit_count INTEGER DEFAULT 0,
    last_used TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chains (
    id TEXT PRIMARY KEY,
    name TEXT,
    trigger_embedding BLOB,
    trigger_examples TEXT,
    steps TEXT NOT NULL,
    data_flow TEXT,
    execution_count INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    confidence REAL DEFAULT 1.0,
    compiled_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_executed TEXT,
    active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS credentials (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    auth_type TEXT NOT NULL,
    scopes TEXT,
    token_encrypted BLOB NOT NULL,
    expires_at TEXT,
    refresh_token_encrypted BLOB,
    status TEXT NOT NULL DEFAULT 'valid'
);

CREATE TABLE IF NOT EXISTS call_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    action TEXT NOT NULL,
    channel TEXT,
    source_type TEXT,
    operation TEXT,
    resolved_tool TEXT,
    resolved_server TEXT,
    status TEXT NOT NULL,
    latency_ms INTEGER,
    timestamp TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_call_log_session ON call_log(session_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_tools_server ON tools(server_id);
