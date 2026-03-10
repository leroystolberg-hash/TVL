# TVL (`@openclaw/tvl`)

Tool Virtualization Layer (TVL) is a TypeScript runtime that sits between an LLM and MCP servers. It compresses hundreds of concrete tool schemas into 7 stable virtual actions (`send`, `fetch`, `store`, `schedule`, `search`, `transform`, `monitor`). TVL resolves each virtual call to concrete MCP tools, executes it, and optimizes repeated calls with TLB and chain compilation.

## Installation

```bash
npm install
npm run build
```

Requirements:
- Node.js >= 20
- npm
- SQLite extension loading support (optional for local dev; TVL degrades gracefully without `vec0`)

## Quick Start

```bash
# Build and run TVL server mode
npm run build
npm run start

# Register a server (example)
npx tvl-core register --id local-node --name "Local Node MCP" --runtime node --command node --args "dist/server.js"

# Check status
npx tvl-core status

# Test a virtual action
npx tvl-core test-action send --target "alice@example.com" --via email --content "Hello"
```

## CLI Reference

```bash
npx tvl-core --help
npx tvl-core serve --help
npx tvl-core status
npx tvl-core register --help
npx tvl-core test-action --help
npx tvl-core cache --help
npx tvl-core chains --help
```

Main command groups:
- `serve`: run TVL runtime
- `register`: register MCP server/runtime config
- `status`: show server health, TLB stats, chain stats
- `test-action`: execute one VTI action end-to-end
- `cache`: TLB operations (`stats`, `warm`, `clear`)
- `chains`: compiled chain management (`list`, `inspect`, `invalidate`)

## Configuration

TVL reads config from `~/.config/tvl/config.toml` by default (or custom path via runtime options).

Example (`config.toml`):

```toml
[core]
log_level = "info"
db_path = "~/.local/share/tvl/tvl.db"

[tlb]
capacity = 512
flush_interval_secs = 60
pin_threshold = 100
stale_threshold = 0.5

[mmu]
embedding_model_path = "~/.local/share/tvl/models/all-MiniLM-L6-v2.onnx"
embedding_dimension = 384
max_candidates = 20
min_match_score = 0.5
llm_endpoint = "http://localhost:8080"
llm_model = "qwen2.5-1.5b"
llm_max_tokens = 200
llm_timeout_ms = 5000

[auth]
encryption_key_source = "keyring"
token_refresh_threshold_secs = 300
encryption_passphrase_env = "TVL_ENCRYPTION_PASSPHRASE"
```

Notes:
- For tests and local CI, deterministic mock embeddings are used and ONNX model file is optional.
- Python MCP spawns force `PYTHONUNBUFFERED=1`.
- Docker/Rust/Go integration tests auto-skip when runtime is unavailable.
