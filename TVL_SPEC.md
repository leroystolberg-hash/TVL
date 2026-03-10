# TVL_SPEC.md — Tool Virtualization Layer

**Версия:** 2.0
**Дата:** 2026-03-10
**Язык реализации:** TypeScript (Node.js 20+)
**Зависимости проекта:** 00_FOUNDATION, 02_WORLD_MODEL_SCHEMA (sqlite-vec, KuzuDB), 05_MEMORY_LIFECYCLE (RRF ranking)
**Связанные:** 01_COGNITIVE_PROMPTS (Classifier output), 03_REASONING_ENGINE, 04_MULTI_LLM_ORCHESTRATOR, 06_VERIFICATION_SAFETY, 07_SELF_MODEL, 08_PROACTIVE_INTELLIGENCE, 09_SKILL_COMPOSITION
**Deliverable:** npm пакет `@openclaw/tvl` + CLI `tvl-core` + тесты + agent.md + skill.md

---

## Содержание

1. [Философия и архитектурная роль](#1-философия)
2. [Архитектура верхнего уровня](#2-архитектура)
3. [Virtual Tool Interface (VTI)](#3-vti)
4. [Tool TLB — Translation Lookaside Buffer](#4-tlb)
5. [Tool MMU — Memory Management Unit](#5-mmu)
6. [Tool Registry](#6-registry)
7. [Chain Compiler](#7-chain-compiler)
8. [Auth Graph](#8-auth-graph)
9. [Process Lifecycle Manager — обвязки для MCP на разных ЯП](#9-process-lifecycle)
10. [Transport Normalization Layer](#10-transport)
11. [Embedding Pipeline](#11-embedding)
12. [CLI и Management API](#12-cli)
13. [Observability и Health](#13-observability)
14. [Persistence и Migrations](#14-persistence)
15. [Тестовые сценарии](#15-tests)
16. [Cross-Module Integration Map](#16-integration)
17. [Дорожная карта реализации](#17-roadmap)
18. [Инварианты и ограничения](#18-invariants)
19. [Configuration Reference](#19-config)

---

# 1. Философия и архитектурная роль

## 1.1. Проблема

Model Context Protocol определяет стандарт подключения инструментов к LLM. Каждый инструмент описывается JSON Schema: имя, описание, параметры, типы. LLM видит все schemas в системном промпте и выбирает нужный.

Проблема масштабирования: один MCP-сервер — 100+ инструментов, ~15 000 токенов schema. Три сервера — 45 000 токенов. Десять серверов — контекст забит schemas прежде чем пользователь написал первое слово.

Существующие решения (исследование, март 2026):
- **Static injection:** все schemas в контексте. O(n). Не масштабируется за ~200 инструментов.
- **Speakeasy Dynamic Toolsets:** 3 мета-инструмента (list → describe → execute). +2 round-trip на каждый вызов.
- **MCP-Zero (arXiv 2506.01056):** LLM генерирует structured tool request, hierarchical semantic routing. +1 round-trip. LLM не знает что доступно → unknown unknowns.
- **EASYTOOL (NAACL 2025):** сжатие documentation в compact instructions. Всё ещё O(n).

Все подходы сходятся в одном дефекте: LLM остаётся пассивным потребителем инструментов.

## 1.2. Решение: виртуализация

Аналогия из OS: виртуальная память.

```
Процесс (LLM)
  │ видит: виртуальное адресное пространство (стабильное, единообразное)
  ▼
MMU (Tool MMU)
  │ транслирует: виртуальный адрес → физический адрес
  ▼
TLB (Tool TLB)
  │ кэширует: частые трансляции → мгновенный доступ
  ▼
Физическая память (MCP серверы на ЛЮБОМ ЯП: Rust, Python, Node, Go, C#, Docker)
```

LLM **никогда не видит реальных MCP schemas**. Вместо этого — 7 абстрактных действий (~120 токенов). Трансляция в конкретные MCP-вызовы — в TVL, за пределами контекста LLM.

## 1.3. Что TVL НЕ является

```
НЕ MCP-сервер.
  TVL — MCP-клиент. Подключается к серверам, не является сервером.

НЕ agent framework.
  TVL не принимает решений. Транслирует решения LLM
  из виртуального пространства в конкретные MCP-вызовы.

НЕ замена MCP серверов.
  Rust-серверы остаются на Rust. Python — на Python. Go — на Go.
  TVL — прозрачный слой между LLM и серверами любого ЯП.

НЕ переписывание MCP серверов на TypeScript.
  TVL общается с серверами через MCP протокол (JSON-RPC).
  Язык сервера не имеет значения.
```

## 1.4. Ключевые свойства

**P1: O(1) token overhead.** Количество токенов не зависит от количества MCP серверов. 7 VTI actions = ~120 токенов всегда.

**P2: Zero extra round-trips (80%+ случаев).** TLB кэширует трансляции.

**P3: Anticipatory resolution.** Classifier предсказывает нужные действия. MMU начинает resolution параллельно с когнитивной обработкой.

**P4: Learning from usage.** Chain Compiler обнаруживает повторяющиеся последовательности и компилирует в atomic chains.

**P5: Language-agnostic обвязки.** TVL управляет MCP серверами на Rust, Python, Node.js, Go, C#, Docker. Каждый runtime — специализированная обвязка для spawn/monitor/communicate.

**P6: Auth-aware routing.** TVL знает какие credentials доступны и выбирает инструменты с учётом авторизации.

---

# 2. Архитектура верхнего уровня

## 2.1. Deployment Topology

```
┌─────────────────────────────────────────────────────────────┐
│              OpenClaw Cognitive Pipeline (TypeScript)         │
│                                                              │
│  Classifier ──▶ Planner ──▶ Generator ──▶ Critic            │
│      │                          │                            │
│      │ predicted_capabilities   │ virtual tool calls          │
│      ▼                          ▼                            │
│  ┌──────────────────────────────────────────────────┐       │
│  │            TVL Core (TypeScript, in-process)      │       │
│  │                                                    │       │
│  │  VTI Parser → TLB → MMU → Transport → MCP Call   │       │
│  └──────────────────────┬───────────────────────────┘       │
└─────────────────────────┼───────────────────────────────────┘
                          │
          ┌───────────────┼───────────────────┐
          │               │                   │
     ┌────▼────┐    ┌─────▼─────┐      ┌─────▼─────┐
     │  Rust   │    │  Python   │      │   Any     │
     │  MCP    │    │  MCP      │      │   MCP     │
     │ servers │    │  servers  │      │  servers  │
     │ (stdio) │    │ (stdio)   │      │(SSE/HTTP) │
     └─────────┘    └───────────┘      └───────────┘
```

TVL — in-process модуль OpenClaw, не отдельный binary. Импортируется как npm-пакет. Нет IPC overhead.

## 2.2. Data Flow — Happy Path

```
1. LLM Generator produces:
   { action: "send", target: "Боб", via: "email", content: "Q3 отчёт" }

2. TVL.execute(virtualCall):
   a. VTI Parser: validate → VirtualCall
   b. TLB Lookup: hash("send:email") → HIT → TlbEntry { tool: "gmail.send", template: {...} }
   c. Parameter Application: template + resolved entities → ConcreteCall
   d. Auth Check: authGraph.check("gmail.send") → OK
   e. Transport: MCP call via @modelcontextprotocol/sdk
   f. Result → normalize → VirtualResult
   g. TLB Update: hit_count++, update avg_latency
   h. Chain Compiler: record call for pattern mining
```

## 2.3. Data Flow — TLB Miss

```
1-2a. Same as happy path

2b. TLB Lookup: hash("transform:pivot") → MISS

3. MMU Phase 1 — Entity Resolution:
   resolve("Боб") → { id: "entity_bob_001", email: "bob@company.com", slack: "@bob" }

4. MMU Phase 2 — Capability Matching:
   (action="send", channel="email") → embedding search + graph traversal
   → candidates: [gmail.send: 0.97, outlook.send: 0.82, smtp.send: 0.71]
   → auth filter: gmail (oauth valid), outlook (no auth), smtp (api key valid)
   → select: gmail.send

5. MMU Phase 3 — Parameter Mapping:
   Deterministic template (PATH A) or LLM inference (PATH B, rare)

6. MMU Phase 4 — Schema Validation:
   Validate against tool JSON Schema (ajv)

7. TLB Insert: store new entry for "send:email" → gmail.send

8+. Same as happy path 2c-2h
```

## 2.4. Package Structure

```
@openclaw/tvl/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts                  # public API: TvlCore class
│   ├── types.ts                  # all shared types
│   ├── vti/
│   │   ├── actions.ts            # VirtualAction enum, VirtualCall, VirtualResult
│   │   ├── parser.ts             # parse & validate incoming VTI calls
│   │   └── normalizer.ts         # parameter normalization, type coercion
│   ├── tlb/
│   │   ├── cache.ts              # LRU cache, hash-based lookup
│   │   ├── entry.ts              # TlbEntry, ParamExpression
│   │   ├── persistence.ts        # SQLite save/load
│   │   └── warmup.ts             # pre-seed, load from persistent state
│   ├── mmu/
│   │   ├── pipeline.ts           # 4-phase orchestration
│   │   ├── entity.ts             # EntityResolver interface + implementations
│   │   ├── capability.ts         # embedding search + graph filter + RRF scoring
│   │   ├── param-mapper.ts       # deterministic mapping engine (PATH A)
│   │   ├── param-inference.ts    # LLM-based inference for complex cases (PATH B)
│   │   ├── schema-validator.ts   # JSON Schema validation
│   │   └── escalation.ts         # Schema Escalation protocol
│   ├── registry/
│   │   ├── store.ts              # SQLite-backed tool/server metadata
│   │   ├── capability-graph.ts   # capability → tool relationships
│   │   ├── hot-plug.ts           # runtime add/remove servers
│   │   ├── health.ts             # per-server health scoring
│   │   └── indexer.ts            # embedding generation, template generation
│   ├── compiler/
│   │   ├── pattern.ts            # sequence pattern detection
│   │   ├── chain.ts              # CompiledChain, execution
│   │   ├── confidence.ts         # confidence scoring, decay
│   │   └── storage.ts            # chain persistence
│   ├── auth/
│   │   ├── graph.ts              # credential → tool availability mapping
│   │   ├── oauth.ts              # OAuth2 token management, refresh
│   │   ├── apikey.ts             # API key storage, rotation
│   │   └── routing.ts            # auth-aware tool selection scoring
│   ├── process/
│   │   ├── manager.ts            # unified process lifecycle
│   │   ├── runtime-node.ts       # Node.js/npx/bunx обвязка
│   │   ├── runtime-python.ts     # Python/uvx/pipx обвязка
│   │   ├── runtime-rust.ts       # Rust binary обвязка
│   │   ├── runtime-go.ts         # Go binary обвязка
│   │   ├── runtime-dotnet.ts     # .NET/dotnet обвязка
│   │   ├── runtime-docker.ts     # Docker container обвязка
│   │   ├── runtime-generic.ts    # generic binary обвязка
│   │   └── health-probe.ts       # process-level health monitoring
│   ├── transport/
│   │   ├── mcp-client.ts         # @modelcontextprotocol/sdk wrapper
│   │   ├── pool.ts               # connection pool per-server
│   │   └── circuit-breaker.ts    # fault tolerance per-connection
│   ├── embedding/
│   │   ├── engine.ts             # ONNX Runtime inference via onnxruntime-node
│   │   ├── batch.ts              # batch embedding generation
│   │   └── cache.ts              # embedding cache
│   ├── observe/
│   │   ├── metrics.ts            # counters, histograms, gauges
│   │   ├── events.ts             # structured event logging
│   │   └── export.ts             # metrics export (prometheus / JSON)
│   ├── persistence/
│   │   ├── db.ts                 # better-sqlite3 connection
│   │   ├── migrations.ts         # schema versioning, migration runner
│   │   └── schema.sql            # all CREATE TABLE statements
│   ├── config/
│   │   ├── types.ts              # TvlConfig, ServerConfig, PolicyConfig
│   │   └── loader.ts             # TOML/JSON config parsing
│   └── cli/
│       ├── index.ts              # CLI entry point (commander.js)
│       ├── register.ts           # tvl register <url>
│       ├── status.ts             # tvl status
│       ├── test-action.ts        # tvl test <action>
│       ├── cache-cmd.ts          # tvl cache clear/warm/stats
│       └── chain-cmd.ts          # tvl chains list/inspect/invalidate
├── test/
│   ├── unit/
│   │   ├── vti-parser.test.ts
│   │   ├── tlb.test.ts
│   │   ├── mmu-entity.test.ts
│   │   ├── mmu-capability.test.ts
│   │   ├── mmu-param-mapper.test.ts
│   │   ├── mmu-validator.test.ts
│   │   ├── registry.test.ts
│   │   ├── chain-compiler.test.ts
│   │   ├── auth.test.ts
│   │   └── circuit-breaker.test.ts
│   ├── integration/
│   │   ├── process-node.test.ts
│   │   ├── process-python.test.ts
│   │   ├── process-rust.test.ts
│   │   ├── process-docker.test.ts
│   │   ├── full-pipeline.test.ts
│   │   ├── auth-flow.test.ts
│   │   └── chain-compilation.test.ts
│   └── fixtures/
│       ├── mock-mcp-server.ts     # configurable TS mock MCP server
│       ├── mock-mcp-server.py     # Python mock for cross-lang tests
│       ├── mock-mcp-server.rs     # Rust mock (pre-compiled binary in fixtures/)
│       ├── mock-mcp-server.go     # Go mock
│       └── scenarios.ts           # test scenario definitions
└── docs/
    ├── agent.md                   # Codex agent instructions
    └── skill.md                   # Project context for Codex
```

---

# 3. Virtual Tool Interface (VTI)

## 3.1. Принцип: 7 абстрактных действий

```
СОЗДАНИЕ/ОТПРАВКА информации  → send
ПОЛУЧЕНИЕ/ЧТЕНИЕ информации   → fetch
СОХРАНЕНИЕ/ЗАПИСЬ данных       → store
ПЛАНИРОВАНИЕ во времени        → schedule
ПОИСК по критериям             → search
ТРАНСФОРМАЦИЯ данных           → transform
МОНИТОРИНГ/ПОДПИСКА            → monitor
```

## 3.2. TypeScript Type Definitions

```typescript
// src/vti/actions.ts

export enum VirtualAction {
  Send = 'send',
  Fetch = 'fetch',
  Store = 'store',
  Schedule = 'schedule',
  Search = 'search',
  Transform = 'transform',
  Monitor = 'monitor',
}

export type Channel =
  | 'email' | 'slack' | 'telegram' | 'sms' | 'webhook'
  | 'api' | 'file' | 'database' | 'git' | 'terminal'
  | 'browser' | 'calendar'
  | { custom: string };

export type DataSource =
  | { type: 'file'; path: string }
  | { type: 'database'; name: string }
  | { type: 'api'; endpoint: string }
  | { type: 'memory'; ref: string }
  | { type: 'clipboard' }
  | { type: 'url'; url: string }
  | { type: 'custom'; value: string };

export type TimeSpec =
  | { type: 'absolute'; iso: string }
  | { type: 'relative'; expr: string }
  | { type: 'cron'; expr: string }
  | { type: 'recurring'; interval: string; until?: string };

export interface VirtualCall {
  action: VirtualAction;
  target?: string;
  via?: Channel;
  content?: string;
  source?: DataSource;
  destination?: DataSource;
  operation?: string;
  when?: TimeSpec;
  query?: string;
  condition?: string;
  opts?: Record<string, unknown>;
  context?: CallContext;
}

export interface CallContext {
  sessionId: string;
  userId: string;
  predictedActions?: VirtualAction[];
  timestamp: number;
}

export interface VirtualResult {
  status: ResultStatus;
  data?: unknown;
  summary?: string;
  meta: ExecutionMeta;
}

export type ResultStatus =
  | { type: 'success' }
  | { type: 'partial_success'; details: string }
  | { type: 'auth_required'; authUrl: string; provider: string }
  | { type: 'clarify_required'; question: string; options: string[] }
  | { type: 'error'; code: string; message: string; retryable: boolean };

export interface ExecutionMeta {
  resolvedTool: string;
  resolvedServer: string;
  resolutionSource: 'tlb_hit' | 'mmu_resolve' | 'compiled_chain';
  latencyMs: number;
  tokenCost: number;
}
```

## 3.3. VTI System Prompt Fragment (~120 токенов)

```
You have 7 actions to interact with external systems:

send(target, via, content, opts?) — Send message/data to target via channel
fetch(source, query?, opts?) — Read/retrieve data from source
store(destination, content, opts?) — Save/write data to destination
schedule(content, when, target?, opts?) — Schedule event/task/reminder
search(query, source?, opts?) — Search for information by criteria
transform(source, operation, opts?) — Transform/process data
monitor(source, condition, opts?) — Watch source for condition

Parameters: target=who/where, via=channel(email/slack/git/terminal/...), source=from where, content=what, when=time spec, query=search terms, condition=trigger rule, opts=extra options as JSON.

Always use these actions. Never reference specific tool names.
```

## 3.4. VTI Parser

```typescript
// src/vti/parser.ts

export class VtiValidationError extends Error {
  constructor(public action: string, public field: string, message: string) {
    super(message);
  }
}

export function validateVirtualCall(call: VirtualCall): void {
  switch (call.action) {
    case VirtualAction.Send:
      if (!call.content) throw new VtiValidationError('send', 'content', 'send requires content');
      break;
    case VirtualAction.Fetch:
      if (!call.source && !call.target) throw new VtiValidationError('fetch', 'source|target', 'fetch requires source or target');
      break;
    case VirtualAction.Store:
      if (!call.content && !call.source) throw new VtiValidationError('store', 'content|source', 'store requires content or source');
      break;
    case VirtualAction.Schedule:
      if (!call.when) throw new VtiValidationError('schedule', 'when', 'schedule requires when');
      break;
    case VirtualAction.Search:
      if (!call.query && !call.content) throw new VtiValidationError('search', 'query', 'search requires query');
      break;
    case VirtualAction.Transform:
      if (!call.source && !call.target) throw new VtiValidationError('transform', 'source', 'transform requires source');
      if (!call.operation) throw new VtiValidationError('transform', 'operation', 'transform requires operation');
      break;
    case VirtualAction.Monitor:
      if (!call.source && !call.target) throw new VtiValidationError('monitor', 'source', 'monitor requires source');
      if (!call.condition) throw new VtiValidationError('monitor', 'condition', 'monitor requires condition');
      break;
  }
  if (call.opts && jsonDepth(call.opts) > 3) {
    throw new VtiValidationError(call.action, 'opts', 'opts nesting depth exceeds 3');
  }
}

function jsonDepth(obj: unknown, current = 0): number {
  if (current > 3) return current;
  if (typeof obj !== 'object' || obj === null) return current;
  return Math.max(...Object.values(obj).map(v => jsonDepth(v, current + 1)));
}
```

---

# 4. Tool TLB — Translation Lookaside Buffer

## 4.1. Структуры

```typescript
// src/tlb/entry.ts

export interface TlbKey {
  action: VirtualAction;
  channel?: string;
  sourceType?: string;
  operation?: string;
}

export function tlbKeyHash(key: TlbKey): string {
  return `${key.action}:${key.channel ?? ''}:${key.sourceType ?? ''}:${key.operation ?? ''}`;
}

export type ParamExpression =
  | { type: 'vti_field'; field: string }
  | { type: 'entity_field'; path: string }
  | { type: 'literal'; value: unknown }
  | { type: 'opts_field'; field: string }
  | { type: 'composite'; op: 'concat' | 'coalesce' | 'default'; args: ParamExpression[] };

export interface TlbEntry {
  key: TlbKey;
  toolId: string;
  serverId: string;
  paramTemplate: Record<string, ParamExpression>;
  hitCount: number;
  missCount: number;
  lastUsed: number;
  createdAt: number;
  avgLatencyMs: number;
  successRate: number;
}
```

## 4.2. Cache Algorithm

```typescript
// src/tlb/cache.ts

export class ToolTLB {
  private entries: Map<string, TlbEntry> = new Map();
  private readonly capacity: number;       // default: 512
  private readonly pinThreshold: number;   // default: 100

  lookup(key: TlbKey): TlbEntry | null {
    const hash = tlbKeyHash(key);
    const entry = this.entries.get(hash);
    if (!entry) return null;
    if (entry.successRate < 0.5 && entry.hitCount > 10) {
      this.entries.delete(hash);
      return null;  // stale — force MMU
    }
    entry.hitCount++;
    entry.lastUsed = Date.now();
    return entry;
  }

  insert(entry: TlbEntry): void {
    const hash = tlbKeyHash(entry.key);
    if (this.entries.size >= this.capacity && !this.entries.has(hash)) this.evict();
    this.entries.set(hash, entry);
  }

  invalidateByServer(serverId: string): number {
    let count = 0;
    for (const [hash, entry] of this.entries) {
      if (entry.serverId === serverId) { this.entries.delete(hash); count++; }
    }
    return count;
  }

  private evict(): void {
    let worstHash: string | null = null;
    let worstWeight = Infinity;
    for (const [hash, entry] of this.entries) {
      if (entry.hitCount > this.pinThreshold) continue;
      const daysSinceUse = (Date.now() - entry.lastUsed) / 86_400_000;
      const weight = entry.hitCount / (1 + daysSinceUse);
      if (weight < worstWeight) { worstWeight = weight; worstHash = hash; }
    }
    if (worstHash) this.entries.delete(worstHash);
  }
}
```

## 4.3. Warm-up Strategy

```
1. SEED FROM REGISTRY: при регистрации сервера — deterministic VTI→tool mappings
2. LOAD FROM PERSISTENCE: SQLite table, filter lastUsed > 30d
3. IMPORT FROM COMPILED CHAINS: extract tool mappings из chains
```

## 4.4. Persistence

```
SQLite таблица tlb_entries.
Flush: каждые 60 секунд + при shutdown.
Load: при старте tvl-core.
```

---

# 5. Tool MMU — Memory Management Unit

## 5.1. 4-phase pipeline

```typescript
// src/mmu/pipeline.ts

export interface ConcreteCall {
  toolId: string;
  serverId: string;
  params: Record<string, unknown>;
  tlbEntry?: TlbEntry;
  trace: ResolutionTrace;
}

export interface ResolutionTrace {
  entityResolutionMs?: number;
  capabilityMatchingMs: number;
  paramMappingMs: number;
  schemaValidationMs: number;
  totalMs: number;
  llmInferenceUsed: boolean;
  candidatesEvaluated: number;
}

export class ToolMMU {
  constructor(
    private entityResolver: EntityResolver,
    private registry: ToolRegistry,
    private embeddingEngine: EmbeddingEngine,
    private authGraph: AuthGraph,
    private config: MmuConfig,
  ) {}

  async resolve(call: VirtualCall): Promise<ConcreteCall> {
    const trace: Partial<ResolutionTrace> = { llmInferenceUsed: false, candidatesEvaluated: 0 };
    const t0 = performance.now();

    // Phase 1
    const entities = await this.resolveEntities(call);
    trace.entityResolutionMs = performance.now() - t0;

    // Phase 2
    const t1 = performance.now();
    const match = await this.matchCapability(call, entities);
    trace.capabilityMatchingMs = performance.now() - t1;
    trace.candidatesEvaluated = match.candidatesEvaluated;

    // Phase 3
    const t2 = performance.now();
    const params = await this.mapParameters(call, match.tool, entities);
    trace.paramMappingMs = performance.now() - t2;
    trace.llmInferenceUsed = params.usedLlm;

    // Phase 4
    const t3 = performance.now();
    const validated = this.validateSchema(params.concrete, match.tool.inputSchema);
    trace.schemaValidationMs = performance.now() - t3;

    trace.totalMs = performance.now() - t0;
    return { toolId: match.tool.id, serverId: match.tool.serverId, params: validated, trace: trace as ResolutionTrace };
  }
}
```

## 5.2. Phase 1: Entity Resolution

```typescript
// src/mmu/entity.ts

export interface ResolvedEntity {
  originalRef: string;
  entityId?: string;
  entityType?: string;
  attributes: Record<string, unknown>;
  confidence: number;
}

export interface EntityResolver {
  resolve(reference: string, context?: CallContext): Promise<ResolvedEntity[]>;
}

// OpenClaw mode → KuzuDB World Model query
// Standalone mode → SQLite FTS
// No match → raw string passthrough (MMU does not block on unresolved entity)
// Ambiguous (>1 result, scores within 0.3) → ClarifyRequired
```

## 5.3. Phase 2: Capability Matching

```
1. Construct query text from VTI call: "send email message"
2. Embed via ONNX → vector
3. Vector search (sqlite-vec): top-20 by distance
4. Graph filter: action type match? channel match? auth available? server healthy?
5. RRF scoring (k=60): semantic_rank + capability_rank + auth_rank + health_rank + latency_rank + preference_rank
6. Top-1 score > 0.5 → select. Else → Schema Escalation.
LATENCY: 5-50ms
```

## 5.4. Phase 3: Parameter Mapping

```
PATH A — Deterministic (~90% случаев):
  Registry stores paramTemplate per tool.
  Evaluate expressions: $content, $target, $entity.email, $opts.priority, concat(), coalesce(), default()
  If all required params filled → done.

PATH B — LLM Inference (fallback, <10%):
  Unfilled required params → construct prompt with tool schema + user request
  → Tier 1 model via llama.cpp HTTP API (max 200 tokens, temperature 0)
  → Parse JSON → merge with deterministic params
LATENCY: PATH A ~1ms, PATH B ~50-500ms
```

## 5.5. Phase 4: Schema Validation

```
JSON Schema validation via ajv.
Missing required → attempt default fill.
Wrong type → coercion (string "42" → 42, "true" → true).
Enum mismatch → fuzzy match (Levenshtein ≤ 2, case-insensitive).
Still invalid → ClarifyRequired.
```

## 5.6. Schema Escalation Protocol

```
When score < 0.5 or param mapping failed:
1. Load full JSON Schema of best-match tool
2. Return ClarifyRequired with schema + partial params
3. OpenClaw injects schema into LLM context → LLM generates precise call
4. Cost: +200-500 tokens, acceptable for <5% calls
5. Anti-pattern: same tool escalates >3 times per session → log error, exclude from matching
```

---

# 6. Tool Registry

## 6.1. Data Model

```typescript
export interface RegisteredServer {
  id: string;
  name: string;
  description: string;
  transport: TransportConfig;
  runtime: RuntimeConfig;
  status: ServerStatus;
  registeredAt: number;
  lastSeen: number;
  healthScore: number;
  tools: RegisteredTool[];
}

export interface RegisteredTool {
  id: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  serverId: string;
  mappedActions: VirtualAction[];
  mappedChannels: string[];
  paramTemplate: Record<string, ParamExpression>;
  descriptionEmbedding?: Float32Array;
  requiredAuth: AuthRequirement[];
  avgLatencyMs: number;
  successRate: number;
  callCount: number;
}

export type TransportConfig =
  | { type: 'stdio' }
  | { type: 'sse'; url: string }
  | { type: 'http'; url: string };

export type RuntimeConfig =
  | { runtime: 'node'; command: 'npx' | 'node' | 'bunx'; args: string[]; env?: Record<string, string> }
  | { runtime: 'python'; command: 'python3' | 'uvx' | 'pipx'; args: string[]; env?: Record<string, string>; venv?: string }
  | { runtime: 'rust'; path: string; args?: string[] }
  | { runtime: 'go'; path: string; args?: string[] }
  | { runtime: 'dotnet'; command: 'dotnet'; args: string[]; env?: Record<string, string> }
  | { runtime: 'docker'; image: string; tag: string; ports?: PortMapping[]; volumes?: VolumeMapping[]; env?: Record<string, string> }
  | { runtime: 'generic'; path: string; args?: string[] }
  | { runtime: 'remote' };

export type ServerStatus =
  | { type: 'starting' }
  | { type: 'healthy' }
  | { type: 'degraded'; reason: string }
  | { type: 'dead'; reason: string; since: number }
  | { type: 'stopped' };
```

## 6.2. Registration Flow

```
1. tvl register → create entry (status: starting)
2. Process Manager: spawn (runtime-specific)
3. MCP initialize handshake
4. tools/list → get all tools with schemas
5. Per tool: heuristic mapping, embedding generation, template generation, auth extraction
6. SQLite + sqlite-vec insert
7. TLB warm-up
8. Status → healthy
```

## 6.3. Template Generator

```
Heuristic rules (~80%):
  "to"/"recipient" → $entity.email
  "body"/"message"/"content" → $content
  "path"/"file" → $target
  "query"/"search" → $query
  "url"/"uri" → $target
  "date"/"when" → $when

LLM-assisted (batch, one-time): remaining ~20%
Manual override: config per-server
```

## 6.4. Hot-Plug

```
ADD: full registration. TLB warm. Chain re-evaluate.
REMOVE: graceful shutdown. TLB invalidate. Chain invalidate. Soft delete (24h).
SCHEMA CHANGE: tools/list every 5min. Diff → re-index changed, invalidate affected.
```

---

# 7. Chain Compiler

## 7.1. Data Model

```typescript
export interface CompiledChain {
  id: string;
  name?: string;
  triggerEmbedding: Float32Array;
  triggerExamples: string[];
  steps: ChainStep[];
  dataFlow: DataBinding[];
  executionCount: number;
  successCount: number;
  confidence: number;
  avgTotalLatencyMs: number;
  compiledAt: number;
  lastExecuted: number;
}

export interface ChainStep {
  order: number;
  action: VirtualAction;
  paramBindings: Record<string, ChainParamSource>;
  cachedToolId?: string;
  cachedServerId?: string;
}

export type ChainParamSource =
  | { type: 'from_original'; field: string }
  | { type: 'from_step'; step: number; field: string }
  | { type: 'literal'; value: unknown };

export interface DataBinding {
  fromStep: number;
  fromField: string;
  toStep: number;
  toParam: string;
}
```

## 7.2. Pattern Detection

```
1. Extract subsequences (length 2-5) from call log per session
2. Frequency counting
3. Candidate: count ≥ 10, all success, inter-step time < 60s
4. Data flow inference: step_2.params contains step_1.result value → DataBinding
5. Compile: trigger_embedding = average of triggering request embeddings
6. Confidence decay: α=0.01. Deactivate < 0.7. Delete < 0.3 after 50+ executions.
7. Runs every 100 calls OR every hour
```

---

# 8. Auth Graph

```typescript
export interface Credential {
  id: string;
  provider: string;
  authType: 'oauth2' | 'apikey' | 'basic' | 'bearer' | 'none';
  scopes: string[];
  tokenEncrypted: Buffer;
  expiresAt?: number;
  refreshTokenEncrypted?: Buffer;
  status: 'valid' | 'expired' | 'revoked' | 'refresh_failed';
}

// Auth-aware routing in MMU Phase 2:
// auth_score: 1.0 (valid), 0.0 (missing/expired)
// Expired → try refresh → success: 1.0, fail: 0.0
// Included in RRF scoring

// Encryption: AES-256-GCM
// Key: OS keyring (libsecret/Keychain) → passphrase (argon2id) → machine-id (fallback)
// LLM NEVER sees credentials
```

---

# 9. Process Lifecycle Manager — обвязки для MCP на разных ЯП

## 9.1. Назначение

Каждый MCP-сервер — отдельный процесс на произвольном языке. TVL спавнит, мониторит, рестартует, останавливает.

## 9.2. RuntimeSpawner Interface

```typescript
export interface ManagedProcess {
  pid: number;
  process: ChildProcess;
  runtime: string;
  startedAt: number;
  restartCount: number;
}

export interface RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean;
  spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess>;
  healthCheck(proc: ManagedProcess): Promise<'healthy' | 'degraded' | 'dead'>;
  shutdown(proc: ManagedProcess): Promise<void>;
}
```

## 9.3. Node.js обвязка

```typescript
// Detect: which('node'), which('npx'), which('bunx')
// npx: args ['-y', ...userArgs] — auto-install, timeout 30s
// bunx: direct
// Spawn: child_process.spawn, stdio: ['pipe', 'pipe', 'pipe']
// Shutdown: SIGTERM → 5s → SIGKILL
```

## 9.4. Python обвязка

```typescript
// Detect: which('python3') or venv path
// Version check: python3 --version → parse → require >= 3.10
// CRITICAL: env PYTHONUNBUFFERED=1 (без этого stdio зависает)
// Commands: python3, uvx, pipx
// Spawn: same as Node
// Shutdown: SIGTERM → 5s → SIGKILL
```

## 9.5. Rust / Go обвязка

```typescript
// Simplest: validate binary exists, spawn directly
// No runtime detection, no version check
// Shutdown: SIGTERM → 5s → SIGKILL
```

## 9.6. .NET обвязка

```typescript
// Detect: which('dotnet')
// env: DOTNET_NOLOGO=1
// Spawn via dotnet + args
// Shutdown: SIGTERM → 5s → SIGKILL
```

## 9.7. Docker обвязка

```typescript
// 1. Check: docker info
// 2. Pull: docker pull image:tag
// 3. Run: docker run --rm -i --name tvl-<serverId> [-e KEY=VAL] [-p host:container] [-v host:container:ro] image:tag
// stdio: ['pipe', 'pipe', 'pipe']
// Shutdown: docker stop tvl-<serverId> (10s timeout) → docker kill
```

## 9.8. Health Monitoring

```
Every 30s per process:
1. ALIVE: kill(pid, 0). Dead → restart (backoff: 100, 500, 2000, 10000, 30000ms, max 5 restarts)
2. MEMORY (Linux): /proc/<pid>/status VmRSS. > limit → warn. > 1.5x → restart
3. MCP PING: tools/list, measure response time. health_score EMA (α=0.1)
4. STATUS: > 0.8 Healthy. 0.3-0.8 Degraded. < 0.3 for 5min → Dead
```

---

# 10. Transport Normalization Layer

```typescript
// @modelcontextprotocol/sdk provides Client class with transport abstraction
// TVL wraps it with:

// Connection Pool: Map<serverId, Client>. Max 1 session per server (MCP sequential).
// Circuit Breaker: per-connection. Closed→Open→Half-Open→Closed.
//   Closed: all pass. >5 failures in 60s → Open.
//   Open: all fail. After 30s → Half-Open.
//   Half-Open: 1 pass. Success → Closed. Fail → Open.
```

---

# 11. Embedding Pipeline

```typescript
// Model: all-MiniLM-L6-v2, 384 dims, ~90MB ONNX, ~3ms/sentence CPU
// Runtime: onnxruntime-node
// Singleton: loaded once at startup, shared across MMU and Registry
// Cache: Map<string, Float32Array> — avoid recomputation
// Batch: embedBatch(texts[]) for registration efficiency
```

---

# 12. CLI и Management API

```
tvl-core serve              — start TVL
tvl-core register <name>    — register MCP server
  --runtime node|python|rust|go|dotnet|docker|generic|remote
  --path / --command / --args / --url / --env / --docker-image
  --auth-provider / --auth-type
tvl-core status             — all servers, TLB, health
tvl-core test <action>      — trace VTI call
tvl-core cache stats|clear
tvl-core chains list|inspect|invalidate
```

---

# 13. Observability и Health

```
Counters: tvl_vti_calls_total, tvl_tlb_lookups_total, tvl_mmu_resolutions_total, tvl_mcp_calls_total, tvl_chain_executions_total, tvl_auth_checks_total, tvl_process_restarts_total
Histograms: tvl_vti_latency_ms, tvl_mmu_resolution_ms, tvl_mcp_call_ms
Gauges: tvl_tlb_size, tvl_tlb_hit_rate, tvl_servers_total, tvl_chains_active
Logging: pino (structured JSON). Each VTI call = one log entry with full trace.
```

---

# 14. Persistence и Migrations

## 14.1. SQLite Schema

```sql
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
```

---

# 15. Тестовые сценарии

## 15.1. Unit Tests

```
VTI Parser: valid calls, missing fields, unknown actions, opts depth, unknown channels
TLB: insert/lookup/evict, LRU, pinning, invalidation, persistence, stale detection
MMU Phase 1: known/unknown/ambiguous entities, OpenClaw/Standalone resolvers
MMU Phase 2: exact match, semantic search, auth filter, dead server filter, no match → escalation
MMU Phase 3: deterministic template, entity fields, opts, LLM fallback
MMU Phase 4: valid/invalid, type coercion, enum fuzzy match
Registry: register/unregister, template generation, hot-plug
Chain Compiler: pattern detection, data flow inference, confidence decay, invalidation
Auth: encrypt/decrypt, scoring, token refresh
Circuit Breaker: closed→open→half-open→closed
```

## 15.2. Integration Tests — Cross-Language

```
Node.js MCP server (mock): spawn → tools/list → VTI call → result
Python MCP server (mock): spawn → same
Rust binary (mock, pre-compiled): spawn → same
Go binary (mock): spawn → same
Docker (mock): docker run → same (CI with Docker)
Server crash → restart → recovery
Server hang → timeout → circuit breaker
Multi-server same capability → best selected
Chain compilation after 10 identical sequences
```

## 15.3. Fixtures

```
test/fixtures/mock-mcp-server.ts  — configurable TS mock
test/fixtures/mock-mcp-server.py  — Python mock
test/fixtures/mock-mcp-server.rs  — Rust mock (pre-compiled)
test/fixtures/mock-mcp-server.go  — Go mock (pre-compiled)
test/fixtures/scenarios.ts        — scenario definitions
```

---

# 16. Cross-Module Integration Map

```
01_COGNITIVE_PROMPTS: VTI fragment → {{available_tools}}. Classifier → predicted_capabilities.
02_WORLD_MODEL_SCHEMA: Entity Resolution → KuzuDB. Tool embeddings → sqlite-vec.
03_REASONING_ENGINE: PLANNING uses VTI. Schema Escalation → ClarifyRequired.
04_MULTI_LLM_ORCHESTRATOR: MMU Phase 3 PATH B → llama.cpp Tier 1.
05_MEMORY_LIFECYCLE: RRF ranking (k=60). Call log → episodic memory.
06_VERIFICATION_SAFETY: ConcreteCall → optional risk assessment.
07_SELF_MODEL: Tool success rates, TLB hit rate → metrics.
08_PROACTIVE_INTELLIGENCE: Pattern mining → Chain Compiler. Anticipatory loading.
09_SKILL_COMPOSITION: Skills → VTI actions. Skill chains → compiled chains.
```

---

# 17. Дорожная карта реализации

```
Phase 1:  Foundations — config, persistence, CLI skeleton, logging
Phase 2:  VTI — types, parser, normalizer
Phase 3:  Registry + Embedding — store, indexer, ONNX engine, sqlite-vec
Phase 4:  Process Lifecycle — all runtime spawners (node, python, rust, go, dotnet, docker, generic)
Phase 5:  Transport — MCP SDK wrapper, pool, circuit breaker
Phase 6:  MMU — all 4 phases, entity resolver, capability matching, param mapper, validator, escalation
Phase 7:  TLB — cache, persistence, warmup, invalidation
Phase 8:  Auth — credentials, OAuth refresh, auth-aware scoring
Phase 9:  Chain Compiler — pattern detection, compilation, confidence, execution
Phase 10: CLI + Observability — all commands, metrics, structured logging
Phase 11: Cross-language Integration Tests — fixtures, E2E scenarios
Phase 12: Polish — error messages, edge cases, README
```

---

# 18. Инварианты и ограничения

## 18.1. Инварианты

```
INV-01: LLM НИКОГДА не видит реальных MCP schemas (кроме Schema Escalation)
INV-02: Credentials НИКОГДА не в plaintext за пределами Auth module
INV-03: TLB: successRate < 0.5 && hitCount > 10 → auto-invalidate
INV-04: Shutdown: SIGTERM → 5s → SIGKILL. Docker: docker stop → 10s → docker kill
INV-05: Каждый VTI call → call_log
INV-06: Hot-plug не блокирует текущие VTI calls
INV-07: Max 1 MCP session per server
INV-08: Chain Compiler: no chains with Dead server tools
INV-09: Schema Escalation: max 3 per tool per session
INV-10: sqlite-vec синхронизирован с tools table
INV-11: TLB flush: max 60s between flushes
INV-12: Embedding model: singleton, loaded once
INV-13: VTI = 7 actions. New action = new version
INV-14: PATH A (deterministic) > PATH B (LLM). PATH B = fallback only
INV-15: Max 50 managed processes
```

## 18.2. Ограничения

```
LIM-01: VTI covers ~95%. Remaining ~5% → Schema Escalation (+200-500 tokens)
LIM-02: LoRA fine-tune tied to VTI version
LIM-03: Standalone entity resolution = SQLite FTS only
LIM-04: Chain Compiler: sequential patterns only, no parallel DAGs
LIM-05: Docker requires daemon. Podman untested
LIM-06: Embedding model optimized for English
LIM-07: Cold start: first 5-10 calls through MMU (~20-50ms each)
LIM-08: No streaming for long-running tools (polling pattern)
```

---

# 19. Configuration Reference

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

[registry]
schema_check_interval_secs = 300
embedding_batch_size = 32

[process]
max_managed_processes = 50
health_check_interval_secs = 30
max_restart_count = 5
restart_backoff_ms = [100, 500, 2000, 10000, 30000]

[transport]
connection_timeout_ms = 5000
request_timeout_ms = 30000
idle_timeout_ms = 300000
circuit_breaker_threshold = 5
circuit_breaker_cooldown_ms = 30000

[auth]
encryption_key_source = "keyring"
token_refresh_threshold_secs = 300

[compiler]
min_executions_to_compile = 10
confidence_decay_alpha = 0.01
deactivation_threshold = 0.7
deletion_threshold = 0.3
pattern_check_interval = 100
pattern_check_interval_secs = 3600
```

---

# Зависимости (package.json)

```json
{
  "name": "@openclaw/tvl",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "bin": { "tvl-core": "dist/cli/index.js" },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.0.0",
    "better-sqlite3": "^11.0.0",
    "sqlite-vec": "^0.1.0",
    "onnxruntime-node": "^1.19.0",
    "ajv": "^8.17.0",
    "commander": "^12.0.0",
    "pino": "^9.0.0",
    "toml": "^3.0.0",
    "which": "^4.0.0"
  },
  "devDependencies": {
    "vitest": "^2.0.0",
    "typescript": "^5.6.0",
    "@types/better-sqlite3": "^7.0.0",
    "@types/which": "^3.0.0"
  }
}
```
