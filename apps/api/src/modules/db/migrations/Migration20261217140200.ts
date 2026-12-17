import { Migration } from '@mikro-orm/migrations'

export class Migration20261217140200 extends Migration {
  override up(): void | Promise<void> {
    // Where the order is collected: one line of text, optional.
    this.addSql(`alter table "supplier" add "address" text null;`)

    // The supplier whose order the members on a slot collect: optional, kept as null when the
    // supplier row goes away.
    this.addSql(`alter table "slot" add "supplierId" uuid null;`)
    this.addSql(
      `alter table "slot" add constraint "slot_supplierId_foreign" foreign key ("supplierId") references "supplier" ("id") on delete set null;`,
    )
    this.addSql(`create index "slot_supplierId_index" on "slot" ("supplierId");`)
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "slot" drop constraint "slot_supplierId_foreign";`)
    this.addSql(`drop index "slot_supplierId_index";`)
    this.addSql(`alter table "slot" drop column "supplierId";`)

    this.addSql(`alter table "supplier" drop column "address";`)
  }
}
