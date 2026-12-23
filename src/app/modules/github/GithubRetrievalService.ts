import getGithubClient from "./GithubAuthService.js";
import type { RetrievedChangeSet } from "../../../domain/types.js";
import { UpstreamProviderError } from "../../common/errors.js";
import { githubCommitListSchema, githubCompareResponseSchema, githubInstallationRepositoriesSchema } from "./compareTypes.js";

interface RetrieveChangeSetPayload {
    repositoryName: string;
    owner: string;
    base: string;
    head: string;
    basehead: string;
    installationId: number;
}

/** One commit on the default branch: what is needed to split history into days. */
export type ListedCommit = { sha: string; parents: string[]; committedAt: string };

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

function upstreamStatus(error: unknown): number | undefined {
    return typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
        ? error.status
        : undefined;
}

class GithubServices {
    /** Commits reachable from the default branch since a time, newest first. Empty for a repository with no commits. */
    static async listDefaultBranchCommits(
        { owner, repositoryName, installationId, since }: { owner: string; repositoryName: string; installationId: number; since: Date },
        client: Pick<ReturnType<typeof getGithubClient>, "request"> = getGithubClient(installationId),
    ): Promise<ListedCommit[]> {
        const commits: ListedCommit[] = [];
        for (let page = 1; page <= MAX_PAGES; page++) {
            let data: unknown;
            try {
                ({ data } = await client.request("GET /repos/{owner}/{repo}/commits", {
                    owner, repo: repositoryName, since: since.toISOString(), per_page: PAGE_SIZE, page,
                }));
            } catch (error) {
                // GitHub answers 409 for an empty repository.
                if (upstreamStatus(error) === 409) return [];
                throw new UpstreamProviderError("GitHub", upstreamStatus(error), { cause: error });
            }
            const parsed = githubCommitListSchema.safeParse(data);
            if (!parsed.success) throw new UpstreamProviderError("GitHub");
            commits.push(...parsed.data.map(item => ({
                sha: item.sha, parents: item.parents.map(parent => parent.sha), committedAt: item.commit.committer.date,
            })));
            if (parsed.data.length < PAGE_SIZE) break;
        }
        return commits;
    }

    /** When each repository of an installation was last pushed to, by GitHub repository id. */
    static async listPushTimes(installationId: number): Promise<Map<number, string | null>> {
        const client = getGithubClient(installationId);
        const times = new Map<number, string | null>();
        for (let page = 1; page <= MAX_PAGES; page++) {
            let data: unknown;
            try {
                ({ data } = await client.request("GET /installation/repositories", { per_page: PAGE_SIZE, page }));
            } catch (error) {
                throw new UpstreamProviderError("GitHub", upstreamStatus(error), { cause: error });
            }
            const parsed = githubInstallationRepositoriesSchema.safeParse(data);
            if (!parsed.success) throw new UpstreamProviderError("GitHub");
            for (const item of parsed.data.repositories) times.set(item.id, item.pushed_at ?? null);
            if (parsed.data.repositories.length < PAGE_SIZE) break;
        }
        return times;
    }

    static async retrieveChangeset({ base, head, basehead, repositoryName, owner, installationId }: RetrieveChangeSetPayload): Promise<RetrievedChangeSet> {
        const octokitClient = getGithubClient(installationId);

        let commitCompareRes: Awaited<ReturnType<typeof octokitClient.request>>;
        try {
            commitCompareRes = await octokitClient.request(
                `GET /repos/${owner}/${repositoryName}/compare/${basehead}`,
                {
                    owner,
                    repo: repositoryName,
                    basehead,
                    headers: {
                        "X-GitHub-Api-Version": "2026-03-10",
                    },
                },
            );
        } catch (error) {
            throw new UpstreamProviderError("GitHub", upstreamStatus(error), { cause: error });
        }

        const parsed = githubCompareResponseSchema.safeParse(commitCompareRes.data);
        if (!parsed.success) throw new UpstreamProviderError("GitHub");
        const compare = parsed.data;

        const changes = (compare.files ?? []).map(file => ({
            filename: file.filename,
            previousFilename: file.previous_filename ?? null,
            status: file.status,
            additions: file.additions,
            deletions: file.deletions,
            changes: file.changes,
            patch: file.patch ?? null,
        }));

        const commits = (compare.commits ?? []).map(commit => ({
            sha: commit.sha,
            message: commit.commit.message,
            author: {
                name: commit.commit.author?.name ?? null,
                username: commit.author?.login ?? null,
            },
            timestamp: commit.commit.author?.date ?? null,
            url: commit.html_url,
        }));

        const commitTimes = (compare.commits ?? [])
            .map(commit => Date.parse(commit.commit.committer?.date ?? commit.commit.author?.date ?? ""))
            .filter(Number.isFinite);

        return {
            base,
            head,
            basehead,
            changes,
            commits,
            newestCommitAt: commitTimes.length ? new Date(Math.max(...commitTimes)).toISOString() : null,
        };
    }
}

export default GithubServices;
