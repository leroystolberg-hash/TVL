import pino, { type Logger } from 'pino';

export function createLogger(level: pino.Level = 'info'): Logger {
  return pino({
    level,
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export function logVtiCall(
  logger: Logger,
  payload: {
    action: string;
    tlb: 'hit' | 'miss';
    tool?: string;
    server?: string;
    latencyMs: number;
    status: string;
  },
): void {
  logger.info(payload, 'vti_call');
}

export function logMcpCall(
  logger: Logger,
  payload: {
    server: string;
    tool: string;
    status: 'success' | 'error';
    latencyMs: number;
  },
): void {
  logger.info(payload, 'mcp_call');
}

export function logProcessRestart(
  logger: Logger,
  payload: {
    server: string;
    reason: string;
  },
): void {
  logger.warn(payload, 'process_restart');
}

export function logAuthCheck(
  logger: Logger,
  payload: {
    provider: string;
    result: 'valid' | 'missing';
    tool: string;
  },
): void {
  logger.info(payload, 'auth_check');
}
