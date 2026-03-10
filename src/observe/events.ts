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

