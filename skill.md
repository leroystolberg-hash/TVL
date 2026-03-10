# skill.md — TVL Project Context

## Проект

Tool Virtualization Layer (TVL) — модуль проекта OpenClaw Ultra AGI.
Когнитивная AI-архитектура нового поколения с каузальным мышлением, самоосознанием, проактивным поведением.
TVL — "руки" системы: через него проходит каждое взаимодействие LLM с внешним миром.

## Что делает TVL

LLM видит 7 абстрактных действий (send/fetch/store/schedule/search/transform/monitor) вместо сотен MCP tool schemas. TVL прозрачно транслирует абстрактные вызовы в конкретные MCP-вызовы к серверам на любом языке программирования.

Экономия: ~100-400x меньше токенов в контексте LLM по сравнению со стандартным подходом.

## Технический стек

```
Язык:           TypeScript (ESM, strict mode, Node.js 20+)
Сборка:         tsc
Тесты:          vitest
Linting:        (опционально) eslint + prettier
Runtime:        Node.js 20+

MCP:            @modelcontextprotocol/sdk (official TypeScript SDK)
SQLite:         better-sqlite3 (synchronous, fast)
Vector search:  sqlite-vec (SQLite extension for embeddings)
Embeddings:     onnxruntime-node (ONNX inference, all-MiniLM-L6-v2)
JSON Schema:    ajv (validation)
CLI:            commander.js
Logging:        pino (structured JSON)
Config:         toml (parsing TOML config files)
Process:        Node.js child_process (spawn, stdio pipes)
```

## Архитектурные принципы OpenClaw

1. **Качество > скорость.** Медленный правильный ответ лучше быстрого неправильного.
2. **Separation of concerns.** Каждый модуль владеет своими данными и не лезет в чужие.
3. **Explicit > implicit.** Все решения обоснованы. Нет магии.
4. **TypeScript types = документация.** Если тип точный — комментарий не нужен.
5. **SQLite для всего.** better-sqlite3 + sqlite-vec. Не Redis, не Postgres, не файлы.
6. **LLM inference — крайняя мера.** Если задачу можно решить детерминистически — решай.

## Зависимости от других модулей OpenClaw

TVL может работать в двух режимах:
- **OpenClaw mode:** интеграция с KuzuDB (World Model), sqlite-vec (shared), Memory Lifecycle, Proactive Intelligence
- **Standalone mode:** всё внутри TVL, SQLite + ONNX, без внешних зависимостей

При реализации: все зависимости от OpenClaw модулей — через интерфейсы (EntityResolver, и т.д.). Standalone implementations поставляются вместе с TVL.

## MCP Protocol — что нужно знать

Model Context Protocol (MCP) — JSON-RPC 2.0 over stdio/SSE/HTTP.

Ключевые операции:
- `initialize` — handshake (capabilities, protocol version)
- `tools/list` — получить список инструментов с JSON Schemas
- `tools/call` — вызвать инструмент с параметрами

@modelcontextprotocol/sdk предоставляет Client class который абстрагирует протокол. Используй его, не реализуй JSON-RPC вручную.

MCP серверы могут быть написаны на ЛЮБОМ языке. TVL подключается к ним через:
- **stdio:** spawn процесс, общаться через stdin/stdout pipes
- **SSE (Server-Sent Events):** HTTP connection для remote серверов
- **Streamable HTTP:** новый transport в MCP spec 2025-11

## Обвязки для MCP серверов на разных ЯП

TVL должен уметь спавнить и управлять MCP серверами написанными на:
- **Node.js** — через npx, node, bunx. Самый распространённый тип. npx может долго устанавливать пакет при первом запуске (до 30 секунд).
- **Python** — через python3, uvx, pipx. ОБЯЗАТЕЛЬНО: env PYTHONUNBUFFERED=1, иначе stdout буферизуется и stdio transport зависает. Проверять версию Python >= 3.10.
- **Rust** — compiled binary, direct exec. Самый простой случай — нет runtime dependencies.
- **Go** — compiled binary, direct exec. Аналогично Rust.
- **C#/.NET** — через dotnet command. env DOTNET_NOLOGO=1.
- **Docker** — через docker run. Нужно проверять Docker daemon, pull image, управлять container lifecycle. Shutdown через docker stop, не SIGTERM.
- **Generic** — любой binary.

Каждая обвязка реализует интерфейс RuntimeSpawner (§9.2 спецификации).

## sqlite-vec

SQLite extension для vector similarity search. Используется для matching tool descriptions к VTI queries.

```typescript
import Database from 'better-sqlite3';

const db = new Database('tvl.db');
db.loadExtension('vec0'); // загрузить sqlite-vec

// Создание виртуальной таблицы
db.exec(`CREATE VIRTUAL TABLE tool_embeddings USING vec0(
  tool_id TEXT PRIMARY KEY,
  embedding FLOAT[384]
)`);

// Вставка
db.prepare('INSERT INTO tool_embeddings (tool_id, embedding) VALUES (?, ?)').run(
  'gmail.send',
  Buffer.from(new Float32Array([0.1, 0.2, ...]).buffer)
);

// Поиск ближайших
const results = db.prepare(`
  SELECT tool_id, distance
  FROM tool_embeddings
  WHERE embedding MATCH ?
  ORDER BY distance
  LIMIT 20
`).all(Buffer.from(queryEmbedding.buffer));
```

## better-sqlite3

Synchronous SQLite. Это НЕ ошибка — better-sqlite3 намеренно sync для performance (нет async overhead). В Node.js single-thread это нормально. Для heavy queries — используй worker_threads.

```typescript
import Database from 'better-sqlite3';

const db = new Database('tvl.db');

// Prepared statements (обязательно для production)
const insert = db.prepare('INSERT INTO servers (id, name) VALUES (?, ?)');
const select = db.prepare('SELECT * FROM servers WHERE id = ?');

// Transactions
const insertMany = db.transaction((servers) => {
  for (const s of servers) insert.run(s.id, s.name);
});
```

## ONNX Runtime (onnxruntime-node)

Для embedding inference. Модель: all-MiniLM-L6-v2 (~90MB ONNX file, 384 dimensions).

```typescript
import * as ort from 'onnxruntime-node';

const session = await ort.InferenceSession.create('model.onnx', {
  executionProviders: ['cpu'],
  graphOptimizationLevel: 'all',
});

// Tokenize text → run inference → mean pooling → L2 normalize
// Tokenizer: use @xenova/transformers or manual tokenization
```

## Конфигурация

TOML файл: `~/.config/tvl/config.toml`. Полная reference — §19 спецификации.

## Целевое железо

Intel i9-14900K, 64GB RAM, 8GB VRAM, Linux.
Но TVL должен работать на любом Linux/macOS с Node.js 20+.

## Размер проекта (оценка)

~15 000 строк кода + ~13 000 строк тестов = ~28 000 строк суммарно.
12 фаз реализации. Каждая фаза — самодостаточный deliverable с тестами.

## Что НЕ нужно знать

- Детали когнитивного pipeline OpenClaw (Classifier, Planner, Generator, Critic) — TVL с ними не взаимодействует напрямую. Только через VirtualCall/VirtualResult interface.
- KuzuDB internals — TVL использует его через EntityResolver interface.
- llama.cpp internals — TVL вызывает HTTP API для param inference.
- Архитектура MCP серверов — TVL подключается к ним как клиент, не знает их внутренности.
