import type { VirtualAction, VirtualCall, VirtualResult } from './vti/actions.js';
import type { ParamExpression } from './tlb/entry.js';

export type AuthType = 'oauth2' | 'apikey' | 'basic' | 'bearer' | 'none';

export interface AuthRequirement {
  provider: string;
  authType: AuthType;
  scopes: string[];
}

export interface PortMapping {
  host: number;
  container: number;
}

export interface VolumeMapping {
  hostPath: string;
  containerPath: string;
  readOnly?: boolean;
}

export type TransportConfig = { type: 'stdio' } | { type: 'sse'; url: string } | { type: 'http'; url: string };

export type RuntimeConfig =
  | { runtime: 'node'; command: 'npx' | 'node' | 'bunx'; args: string[]; env?: Record<string, string> }
  | {
      runtime: 'python';
      command: 'python3' | 'uvx' | 'pipx';
      args: string[];
      env?: Record<string, string>;
      venv?: string;
    }
  | { runtime: 'rust'; path: string; args?: string[] }
  | { runtime: 'go'; path: string; args?: string[] }
  | { runtime: 'dotnet'; command: 'dotnet'; args: string[]; env?: Record<string, string> }
  | {
      runtime: 'docker';
      image: string;
      tag: string;
      ports?: PortMapping[];
      volumes?: VolumeMapping[];
      env?: Record<string, string>;
    }
  | { runtime: 'generic'; path: string; args?: string[] }
  | { runtime: 'remote' };

export type ServerStatus =
  | { type: 'starting' }
  | { type: 'healthy' }
  | { type: 'degraded'; reason: string }
  | { type: 'dead'; reason: string; since: number }
  | { type: 'stopped' };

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

export interface RegisterServerInput {
  id: string;
  name: string;
  description?: string;
  transport: TransportConfig;
  runtime: RuntimeConfig;
}

export interface TvlStatus {
  servers: Array<{ id: string; status: ServerStatus; toolCount: number; healthScore: number }>;
  tlbSize: number;
  tlbHitRate: number;
  chainsActive: number;
}

export interface TvlApi {
  execute(call: VirtualCall): Promise<VirtualResult>;
  anticipate(actions: VirtualAction[]): void;
  registerServer(input: RegisterServerInput): Promise<RegisteredServer>;
  unregisterServer(serverId: string): Promise<void>;
  getStatus(): Promise<TvlStatus>;
  shutdown(): Promise<void>;
}

