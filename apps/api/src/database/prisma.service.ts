import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';

/**
 * The one Prisma client of the app (DATA_SOURCE=prisma). Repositories inject this and nothing else.
 *
 * Transactions that span several repositories (publishing a worksheet writes through the worksheets, problems
 * and assets repositories) use a transaction context: `inTransaction` opens one interactive transaction and
 * keeps its client in AsyncLocalStorage, and every repository call made inside it reaches the database through
 * `db`, which is that client. Repositories therefore always query through `this.prisma.db`, and wrap their own
 * multi-statement writes in `this.prisma.inTransaction(...)`, which joins an outer transaction when there is one
 * (Prisma cannot nest interactive transactions).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly txContext = new AsyncLocalStorage<Prisma.TransactionClient>();
  /**
   * The client as callers see it. Prisma 7's client is a Proxy: inside a getter `this` is the unwrapped target,
   * which has no model delegates (`this.problem` is undefined there). `this` in the constructor is the proxy.
   */
  private readonly client: Prisma.TransactionClient;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required when DATA_SOURCE=prisma.');
    super({ adapter: new PrismaPg({ connectionString }) });
    this.client = this;
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /** The client to query with: the active transaction's client inside `inTransaction`, otherwise this one. */
  get db(): Prisma.TransactionClient {
    return this.txContext.getStore() ?? this.client;
  }

  /**
   * Runs `fn` in a transaction: a new one, or the active one when called inside another `inTransaction`.
   * Everything awaited inside `fn` sees the same client through `db`.
   */
  async inTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const active = this.txContext.getStore();
    if (active) return fn(active);
    return this.$transaction((tx) => this.txContext.run(tx, () => fn(tx)), { timeout: 30_000 });
  }
}
