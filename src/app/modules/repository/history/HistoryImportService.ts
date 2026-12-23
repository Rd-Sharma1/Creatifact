import { and, eq, isNull, sql } from "drizzle-orm";
import { readHistoryImportSettings } from "../../../../config/environment.js";
import { db } from "../../../../db/index.js";
import { changeSetTable, githubInstallationRepositoryTable, githubInstallationTable, repository } from "../../../../db/schema.js";
import { occurredAtFrom } from "../../changeset/occurredAt.js";
import { persistChangeSet } from "../../changeset/persist.js";
import GithubServices from "../../github/GithubRetrievalService.js";
import { importWindow, planHistoryImport, type DayOfWork } from "./planHistoryImport.js";

export type HistoryImportTarget = { installationId: number; repositoryId: string };
type GithubReader = Pick<typeof GithubServices, "listDefaultBranchCommits" | "retrieveChangeset">;

/** Brings in a repository's recent work as ChangeSets. Makes no AI calls. */
export class HistoryImportService {
    constructor(
        private readonly database: typeof db = db,
        private readonly github: GithubReader = GithubServices,
        private readonly days = readHistoryImportSettings().days,
    ) {}

    /** The days of work not stored yet. */
    async plan(target: HistoryImportTarget, connectedAt: Date): Promise<DayOfWork[]> {
        const repo = await this.connectedRepository(target);
        if (!repo) return [];
        const window = importWindow(connectedAt, this.days);
        const commits = await this.github.listDefaultBranchCommits({
            owner: repo.owner, repositoryName: repo.name, installationId: target.installationId, since: window.since,
        });
        // Read after listing, so a push stored in the meantime is seen.
        return planHistoryImport(commits, await this.storedShas(target.repositoryId), window);
    }

    async importDay(target: HistoryImportTarget, day: DayOfWork): Promise<string | undefined> {
        const repo = await this.connectedRepository(target);
        if (!repo) return undefined;
        const changeSet = await this.github.retrieveChangeset({
            owner: repo.owner, repositoryName: repo.name, installationId: target.installationId,
            base: day.base, head: day.head, basehead: `${day.base}...${day.head}`,
        });
        return persistChangeSet({ ...changeSet, repositoryId: target.repositoryId, occurredAt: occurredAtFrom(day.occurredAt) }, this.database);
    }

    /** Undefined once the repository is disconnected or the installation suspended. */
    private async connectedRepository(target: HistoryImportTarget): Promise<{ owner: string; name: string } | undefined> {
        const [found] = await this.database.select({ owner: repository.owner, name: repository.name })
            .from(repository)
            .innerJoin(githubInstallationRepositoryTable, eq(githubInstallationRepositoryTable.repositoryId, repository.id))
            .innerJoin(githubInstallationTable, eq(githubInstallationTable.id, githubInstallationRepositoryTable.installationId))
            .where(and(
                eq(repository.id, target.repositoryId),
                eq(githubInstallationTable.githubInstallationId, BigInt(target.installationId)),
                isNull(githubInstallationTable.suspendedAt),
            ));
        return found;
    }

    private async storedShas(repositoryId: string): Promise<Set<string>> {
        const rows = await this.database.select({
            head: changeSetTable.head,
            shas: sql<string[]>`coalesce((
                select jsonb_agg(commit_item.value ->> 'sha')
                from jsonb_array_elements(${changeSetTable.commits}) as commit_item(value)
            ), '[]'::jsonb)`,
        }).from(changeSetTable).where(eq(changeSetTable.repositoryId, repositoryId));
        return new Set(rows.flatMap(row => [row.head, ...row.shas]));
    }
}

export const historyImportService = new HistoryImportService();
