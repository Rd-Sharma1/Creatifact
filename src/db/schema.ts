import {
    bigint,
    check,
    doublePrecision,
    index,
    jsonb,
    integer,
    pgEnum,
    pgTable,
    primaryKey,
    text,
    timestamp,
    unique,
    uniqueIndex,
    uuid,
    varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { ArtifactCandidateEvidence, ArtifactRequestScope, ChangeSetChange, ChangeSetCommit } from "../domain/types.js";
import {
    ARTIFACT_CANDIDATE_STATUSES,
    ARTIFACT_REQUEST_STATUSES,
    ARTIFACT_TYPES,
    CHANGE_SET_ROLES,
} from "../domain/types.js";

export const artifactRequestStatusEnum = pgEnum("artifact_request_status", ARTIFACT_REQUEST_STATUSES);
export const artifactTypeEnum = pgEnum("artifact_type", ARTIFACT_TYPES);
export const artifactCandidateStatusEnum = pgEnum("artifact_candidate_status", ARTIFACT_CANDIDATE_STATUSES);
export const changeSetRoleEnum = pgEnum("artifact_request_changeset_role", CHANGE_SET_ROLES);

export const user = pgTable("user", {
    id: uuid("id").primaryKey().defaultRandom(),
    githubUserId: bigint("github_user_id", { mode: "bigint" }).unique(),
    githubName: varchar("github_name", { length: 100 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const authSessionTable = pgTable("auth_sessions", {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    userId: uuid("user_id").notNull().references(() => user.id),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const githubOAuthStateTable = pgTable("github_oauth_states", {
    stateHash: varchar("state_hash", { length: 64 }).primaryKey(),
    intent: varchar("intent", { length: 16 }).notNull(),
    userId: uuid("user_id").references(() => user.id),
    expiresAt: timestamp("expires_at").notNull(),
    consumedAt: timestamp("consumed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const githubInstallationTable = pgTable("github_installations", {
    id: uuid("id").primaryKey().defaultRandom(),
    githubInstallationId: bigint("github_installation_id", { mode: "bigint" }).notNull().unique(),
    userId: uuid("user_id").references(() => user.id),
    accountGithubId: bigint("account_github_id", { mode: "bigint" }).notNull(),
    accountLogin: varchar("account_login", { length: 100 }).notNull(),
    accountType: varchar("account_type", { length: 32 }).notNull(),
    suspendedAt: timestamp("suspended_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const repository = pgTable("repository", {
    id: uuid("id").primaryKey().defaultRandom(),
    githubRepoId: bigint("github_repo_id", { mode: "bigint" }).notNull().unique(),
    owner: varchar("owner", { length: 100 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const user_repository = pgTable(
    "user_repo",
    {
        userId: uuid()
            .notNull()
            .references(() => user.id),
        repositoryId: uuid("repository_id")
            .notNull()
            .references(() => repository.id),
    },
    table => [
        primaryKey({
            columns: [table.userId, table.repositoryId],
        }),
    ],
);

export const githubInstallationRepositoryTable = pgTable(
    "github_installation_repository",
    {
        installationId: uuid("installation_id").notNull().references(() => githubInstallationTable.id),
        repositoryId: uuid("repository_id").notNull().references(() => repository.id),
    },
    table => [primaryKey({ columns: [table.installationId, table.repositoryId] })],
);

export const changeSetTable = pgTable(
    "change_sets",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        repositoryId: uuid("repository_id")
            .notNull()
            .references(() => repository.id),
        base: varchar("base", { length: 100 }).notNull(),
        head: varchar("head", { length: 100 }).notNull(),
        basehead: varchar("basehead", { length: 100 }).notNull(),
        changes: jsonb("changes").$type<ChangeSetChange[]>().notNull(),
        commits: jsonb("commits").$type<ChangeSetCommit[]>().notNull(),
        // When the work happened, not when it was stored: imported history is stored days later.
        occurredAt: timestamp("occurred_at").defaultNow().notNull(),
        createdAt: timestamp("created_at").defaultNow().notNull(),
    },
    table => [
        unique("change_sets_repository_id_basehead_unique").on(table.repositoryId, table.basehead),
        index("change_sets_repository_id_occurred_at_idx").on(table.repositoryId, table.occurredAt),
    ],
);

export const artifactRequestTable = pgTable("artifact_requests", {
    id: uuid("id").primaryKey().defaultRandom(),
    // Who asked for it. Null for requests made before per-user limits; those count against no one.
    userId: uuid("user_id").references(() => user.id),
    repositoryId: uuid("repository_id")
        .notNull()
        .references(() => repository.id),
    instructions: text("instructions"),
    scope: jsonb("scope").$type<ArtifactRequestScope>(),
    status: artifactRequestStatusEnum("status").notNull().default("PENDING"),
    generationRetryAttempts: integer("generation_retry_attempts").notNull().default(0),
    generationRetryExhaustedAt: timestamp("generation_retry_exhausted_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [index("artifact_requests_user_id_created_at_idx").on(table.userId, table.createdAt)]);

export const artifactRequestTypeTable = pgTable(
    "artifact_request_type",
    {
        artifactRequestId: uuid("artifact_request_id")
            .notNull()
            .references(() => artifactRequestTable.id),
        type: artifactTypeEnum("type").notNull(),
    },
    table => [primaryKey({ columns: [table.artifactRequestId, table.type] })],
);

export const artifactRequestChangeSetTable = pgTable(
    "artifact_request_changeset",
    {
        artifactRequestId: uuid("artifact_request_id")
            .notNull()
            .references(() => artifactRequestTable.id),
        changeSetId: uuid("change_set_id")
            .notNull()
            .references(() => changeSetTable.id),
        role: changeSetRoleEnum("role").notNull().default("TARGET"),
    },
    table => [primaryKey({ columns: [table.artifactRequestId, table.changeSetId] })],
);

export const artifactCandidateTable = pgTable(
    "artifact_candidates",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        artifactRequestId: uuid("artifact_request_id")
            .notNull()
            .references(() => artifactRequestTable.id),
        type: artifactTypeEnum("type").notNull(),
        ordinal: integer("ordinal").notNull(),
        angle: text("angle").notNull(),
        content: text("content").notNull(),
        evidence: jsonb("evidence").$type<ArtifactCandidateEvidence[]>().notNull(),
        status: artifactCandidateStatusEnum("status").notNull().default("READY"),
        createdAt: timestamp("created_at").defaultNow().notNull(),
        updatedAt: timestamp("updated_at").defaultNow().notNull(),
    },
    table => [
        unique("artifact_candidates_request_type_ordinal_unique").on(table.artifactRequestId, table.type, table.ordinal),
        uniqueIndex("artifact_candidates_one_selected_per_type_unique")
            .on(table.artifactRequestId, table.type)
            .where(sql`${table.status} = 'SELECTED'`),
        check("artifact_candidates_ordinal_check", sql`${table.ordinal} between 0 and 1`),
    ],
);

export const artifactGenerationOutboxTable = pgTable(
    "artifact_generation_outbox",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        artifactRequestId: uuid("artifact_request_id")
            .notNull()
            .unique()
            .references(() => artifactRequestTable.id),
        correlationId: uuid("correlation_id"),
        createdAt: timestamp("created_at").defaultNow().notNull(),
        deliveredAt: timestamp("delivered_at"),
        attempts: integer("attempts").notNull().default(0),
    },
);

export const aiRunTable = pgTable(
    "ai_runs",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        correlationId: uuid("correlation_id"),
        artifactRequestId: uuid("artifact_request_id").references(() => artifactRequestTable.id),
        workflowRunId: varchar("workflow_run_id", { length: 200 }),
        operation: varchar("operation", { length: 32 }).notNull(),
        model: varchar("model", { length: 200 }),
        promptVersion: varchar("prompt_version", { length: 100 }).notNull(),
        startedAt: timestamp("started_at").notNull(),
        durationMs: integer("duration_ms").notNull(),
        outcome: varchar("outcome", { length: 16 }).notNull(),
        failureCategory: varchar("failure_category", { length: 32 }),
        retryAttempt: integer("retry_attempt"),
        validationFailureCodes: jsonb("validation_failure_codes").$type<string[]>().notNull().default([]),
        inputTokens: integer("input_tokens"),
        outputTokens: integer("output_tokens"),
        totalTokens: integer("total_tokens"),
        cost: doublePrecision("cost"),
        // The provider's own billing unit (Cloudflare neurons), when it reports one.
        usageUnits: doublePrecision("usage_units"),
        createdAt: timestamp("created_at").defaultNow().notNull(),
    },
    table => [
        index("ai_runs_artifact_request_created_at_idx").on(table.artifactRequestId, table.createdAt),
        index("ai_runs_started_at_idx").on(table.startedAt),
    ],
);

export const artifactTable = pgTable(
    "artifacts",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        artifactRequestId: uuid("artifact_request_id")
            .notNull()
            .references(() => artifactRequestTable.id),
        type: artifactTypeEnum("type").notNull(),
        content: text("content").notNull(),
        createdAt: timestamp("created_at").defaultNow().notNull(),
    },
    table => [unique("artifacts_artifact_request_id_type_unique").on(table.artifactRequestId, table.type)],
);
