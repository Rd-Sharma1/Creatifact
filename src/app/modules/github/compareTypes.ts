import { z } from "zod";

export const githubCompareResponseSchema = z.object({
    commits: z.array(z.object({
        sha: z.string().min(1),
        html_url: z.url(),
        commit: z.object({
            message: z.string(),
            author: z.object({ name: z.string().nullable().optional(), date: z.string().nullable().optional() }).nullable().optional(),
            committer: z.object({ date: z.string().nullable().optional() }).nullable().optional(),
        }),
        author: z.object({ login: z.string().nullable().optional() }).nullable().optional(),
    })).optional(),
    files: z.array(z.object({
        filename: z.string().min(1),
        previous_filename: z.string().nullable().optional(),
        status: z.string().min(1),
        additions: z.number().int().nonnegative(),
        deletions: z.number().int().nonnegative(),
        changes: z.number().int().nonnegative(),
        patch: z.string().nullable().optional(),
    })).optional(),
});

export const githubCommitListSchema = z.array(z.object({
    sha: z.string().min(1),
    commit: z.object({ committer: z.object({ date: z.iso.datetime({ offset: true }) }) }),
    parents: z.array(z.object({ sha: z.string().min(1) })),
}));

export const githubInstallationRepositoriesSchema = z.object({
    total_count: z.number().int().nonnegative(),
    repositories: z.array(z.object({ id: z.number().int().positive(), pushed_at: z.string().nullable().optional() })),
});

export type GitHubCompareResponse = z.infer<typeof githubCompareResponseSchema>;
