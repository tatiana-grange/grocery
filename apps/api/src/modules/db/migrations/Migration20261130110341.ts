import { Migration } from '@mikro-orm/migrations';

export class Migration20261130110341 extends Migration {

  override up(): void | Promise<void> {
    // The cooperative's two membership amounts: one row, 10.00 and 5.00 euros.
    this.addSql(`create table "membershipFeeSetting" ("id" uuid not null default gen_random_uuid(), "householdAmountCents" int not null default 1000, "singleAmountCents" int not null default 500, "createdAt" timestamptz not null, "updatedAt" timestamptz not null, primary key ("id"));`);
    this.addSql(`insert into "membershipFeeSetting" ("householdAmountCents", "singleAmountCents", "createdAt", "updatedAt") values (1000, 500, now(), now());`);

    // A membership is now one row per member per calendar year. Every row that exists today
    // becomes the 2026 membership (the literal year, not the year the migration runs).
    this.addSql(`alter table "membershipFee" drop constraint "membershipFee_memberId_unique";`);
    this.addSql(`alter table "membershipFee" add "year" int not null default 2026;`);
    this.addSql(`alter table "membershipFee" alter column "year" drop default;`);
    this.addSql(`alter table "membershipFee" add "category" varchar(255) null;`);
    this.addSql(`alter table "membershipFee" add constraint "membershipFee_memberId_year_unique" unique ("memberId", "year");`);

    // A fee taken from the wallet points at the wallet movement that paid it.
    this.addSql(`alter table "membershipPayment" add "walletEntryId" uuid null;`);
    this.addSql(`alter table "membershipPayment" add constraint "membershipPayment_walletEntryId_foreign" foreign key ("walletEntryId") references "walletEntry" ("id") on delete set null;`);
    this.addSql(`alter table "membershipPayment" add constraint "membershipPayment_walletEntryId_unique" unique ("walletEntryId");`);
  }

  // Fails when a member has more than one year: the unique on memberId cannot come back without
  // losing data, and that is the right outcome.
  override down(): void | Promise<void> {
    this.addSql(`alter table "membershipPayment" drop constraint "membershipPayment_walletEntryId_unique";`);
    this.addSql(`alter table "membershipPayment" drop constraint "membershipPayment_walletEntryId_foreign";`);
    this.addSql(`alter table "membershipPayment" drop column "walletEntryId";`);

    this.addSql(`alter table "membershipFee" drop constraint "membershipFee_memberId_year_unique";`);
    this.addSql(`alter table "membershipFee" drop column "category";`);
    this.addSql(`alter table "membershipFee" drop column "year";`);
    this.addSql(`alter table "membershipFee" add constraint "membershipFee_memberId_unique" unique ("memberId");`);

    this.addSql(`drop table if exists "membershipFeeSetting" cascade;`);
  }

}
