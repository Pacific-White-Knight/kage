import { ConsoleLogger, Injectable, LogLevel } from '@nestjs/common';
import { ActivityLevel, ActivityLogService, messageText } from './activity-log.service';

@Injectable()
export class ActivityLogger extends ConsoleLogger {
  constructor(private readonly activity: ActivityLogService) {
    super();
  }

  log(message: unknown, ...optionalParams: unknown[]) {
    super.log(message as any, ...optionalParams as any[]);
    this.capture('info', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    super.warn(message as any, ...optionalParams as any[]);
    this.capture('warn', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    super.error(message as any, ...optionalParams as any[]);
    this.capture('error', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    super.debug(message as any, ...optionalParams as any[]);
    this.capture('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    super.verbose(message as any, ...optionalParams as any[]);
    this.capture('debug', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]) {
    super.fatal?.(message as any, ...optionalParams as any[]);
    this.capture('error', message, optionalParams);
  }

  setLogLevels(levels: LogLevel[]) {
    super.setLogLevels(levels);
  }

  private capture(level: ActivityLevel, message: unknown, optionalParams: unknown[]) {
    const { source, extra } = contextOf(optionalParams);
    const parts = [messageText(message), extra].filter(Boolean);
    if (!parts.length) return;
    this.activity.push(level, source, parts.join('\n'));
  }
}

const contextOf = (optionalParams: unknown[]) => {
  if (!optionalParams.length) return { source: 'App', extra: '' };
  const last = optionalParams[optionalParams.length - 1];
  const source = typeof last === 'string' ? last : 'App';
  const rest = typeof last === 'string' ? optionalParams.slice(0, -1) : optionalParams;
  const extra = rest.map((item) => messageText(item)).filter(Boolean).join('\n');
  return { source, extra };
};
