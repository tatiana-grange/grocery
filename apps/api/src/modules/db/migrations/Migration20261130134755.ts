import { Migration } from '@mikro-orm/migrations'

export class Migration20261130134755 extends Migration {
  override up(): void | Promise<void> {
    // The week's composition of a product: one row per product, deleted when cleared.
    this.addSql(
      `create table "productComposition" ("id" uuid not null default gen_random_uuid(), "productId" uuid not null, "text" text not null, "writtenAt" timestamptz not null, "writtenByUserId" uuid not null, "createdAt" timestamptz not null, "updatedAt" timestamptz not null, primary key ("id"));`,
    )
    this.addSql(
      `alter table "productComposition" add constraint "productComposition_productId_unique" unique ("productId");`,
    )

    this.addSql(
      `alter table "productComposition" add constraint "productComposition_productId_foreign" foreign key ("productId") references "product" ("id");`,
    )
    this.addSql(
      `alter table "productComposition" add constraint "productComposition_writtenByUserId_foreign" foreign key ("writtenByUserId") references "user" ("id");`,
    )
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "productComposition" cascade;`)
  }
}
