import { Injectable, type Provider } from '@nestjs/common';
import { dataSource } from '../config/data-source.js';
import { PrismaService } from './prisma.service.js';

export const TRANSACTION_RUNNER = Symbol('TRANSACTION_RUNNER');

/**
 * Runs a unit of work that spans several repositories as one transaction (e.g. publishing a whole worksheet).
 * Services use this instead of PrismaService, so they stay free of Prisma types and work in both data sources.
 */
export interface TransactionRunner {
  run<T>(fn: () => Promise<T>): Promise<T>;
}

/**
 * Mock store: there is no rollback, so `fn` simply runs. Callers validate everything before the first write
 * (the publication service does a full pre-check), so a mock run does not stop halfway in practice.
 */
@Injectable()
export class MockTransactionRunner implements TransactionRunner {
  run<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }
}

/** Prisma: one interactive transaction; repositories join it through PrismaService.db. */
@Injectable()
export class PrismaTransactionRunner implements TransactionRunner {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(fn: () => Promise<T>): Promise<T> {
    return this.prisma.inTransaction(() => fn());
  }
}

export const transactionRunnerProvider: Provider = {
  provide: TRANSACTION_RUNNER,
  useClass: dataSource() === 'prisma' ? PrismaTransactionRunner : MockTransactionRunner,
};
