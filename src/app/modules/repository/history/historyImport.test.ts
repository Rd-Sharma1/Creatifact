import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readHistoryImportSettings } from "../../../../config/environment.js";
import { ConfigurationError, UpstreamProviderError } from "../../../common/errors.js";
import { occurredAtFrom } from "../../changeset/occurredAt.js";
import GithubServices, { type ListedCommit } from "../../github/GithubRetrievalService.js";
import { installationRepositoriesEventSchema } from "../../webhook/controller.js";
import { importWindow, planHistoryImport } from "./planHistoryImport.js";
import { requestHistoryImport } from "./requestHistoryImport.js";

const until = new Date("2026-12-16T12:00:00Z");
const window = importWindow(until, 14);
const commit = (sha: string, committedAt: string, ...parents: string[]): ListedCommit => ({ sha, committedAt, parents });
const none = new Set<string>();

describe("planHistoryImport", () => {
    it("makes one compare per UTC day, from the day's first parent to its last commit", () => {
        const commits = [
            commit("e", "2026-12-16T09:00:00Z", "d"),
            commit("d", "2026-12-14T23:59:59Z", "c"),
            commit("c", "2026-12-14T10:00:00Z", "b"),
            commit("b", "2026-12-14T00:00:00Z", "a"),
        ];
        assert.deepEqual(planHistoryImport(commits, none, window), [
            { base: "d", head: "e", occurredAt: "2026-12-16T09:00:00Z" },
            { base: "a", head: "d", occurredAt: "2026-12-14T23:59:59Z" },
        ]);
    });

    it("puts a merged branch on the day it was merged", () => {
        const commits = [
            commit("merge", "2026-12-15T10:00:00Z", "main1", "side2"),
            commit("side2", "2026-12-12T10:00:00Z", "side1"),
            commit("side1", "2026-12-11T10:00:00Z", "main0"),
            commit("main1", "2026-12-10T10:00:00Z", "main0"),
        ];
        assert.deepEqual(planHistoryImport(commits, none, window).map(day => [day.base, day.head]), [["main1", "merge"], ["main0", "main1"]]);
    });

    it("never repeats stored commits, and still fills in the work around them", () => {
        const commits = ["e", "d", "c", "b"].map((sha, index) =>
            commit(sha, `2026-12-14T1${5 - index}:00:00Z`, "dcba"[index]!));
        assert.deepEqual(planHistoryImport(commits, new Set(["d"]), window).map(day => [day.base, day.head]), [["d", "e"], ["a", "c"]]);
        assert.deepEqual(planHistoryImport(commits, new Set(["b", "c", "d", "e"]), window), []);
    });

    it("leaves out work after the connection, before the window, and the very first commit", () => {
        const commits = [
            commit("after", "2026-12-16T12:00:01Z", "in"),
            commit("in", "2026-12-02T00:00:00Z", "old"),
            commit("old", "2026-12-01T23:59:59Z", "older"),
        ];
        assert.deepEqual(planHistoryImport(commits, none, window).map(day => day.head), ["in"]);
        assert.deepEqual(planHistoryImport([commit("root", "2026-12-15T10:00:00Z")], none, window), []);
        assert.deepEqual(planHistoryImport([], none, window), []);
    });
});

describe("requestHistoryImport", () => {
    const repo = (id: number, pushedAt?: string) => ({ repositoryId: `repo-${id}`, githubRepoId: id, pushedAt });
    const run = async (repositories: ReturnType<typeof repo>[], pushTimes?: () => Promise<Map<number, string | null>>) => {
        const sent: string[] = [];
        let lookups = 0;
        await requestHistoryImport(1, repositories, {
            limit: 2,
            pushTimes: () => { lookups++; return pushTimes ? pushTimes() : Promise.resolve(new Map()); },
            send: async events => { sent.push(...events.map(event => event.data.repositoryId)); },
        });
        return { sent, lookups };
    };

    it("picks the most recently pushed repositories", async () => {
        const repositories = [repo(1, "2026-12-01T00:00:00Z"), repo(2, "2026-12-03T00:00:00Z"), repo(3, "2026-12-02T00:00:00Z")];
        assert.deepEqual(await run(repositories), { sent: ["repo-2", "repo-3"], lookups: 0 });
    });

    it("looks push times up only when a webhook adds more than the limit", async () => {
        assert.deepEqual(await run([repo(1), repo(2)]), { sent: ["repo-1", "repo-2"], lookups: 0 });
        const times = async () => new Map([[3, "2026-12-02T00:00:00Z"], [1, "2026-12-01T00:00:00Z"]]);
        assert.deepEqual(await run([repo(1), repo(2), repo(3)], times), { sent: ["repo-3", "repo-1"], lookups: 1 });
    });

    it("never throws, so sign-in still works", async () => {
        await requestHistoryImport(1, [repo(1)], { limit: 2, send: async () => { throw new Error("offline"); } });
    });
});

describe("history import inputs", () => {
    it("accepts the repositories GitHub sends in installation webhooks, which have no owner object", () => {
        const parsed = installationRepositoriesEventSchema.safeParse({
            action: "added", installation: { id: 1, app_id: 2 },
            repositories_added: [{ id: 3, node_id: "R_1", name: "project", full_name: "example/project", private: true }],
        });
        assert.equal(parsed.success, true);
    });

    it("reads commit pages until a short one, and treats an empty repository as no commits", async () => {
        const item = (index: number) => ({ sha: `s${index}`, commit: { committer: { date: "2026-12-14T10:00:00Z" } }, parents: [{ sha: `s${index + 1}` }] });
        const pages = [Array.from({ length: 100 }, (_, index) => item(index)), [item(100)]];
        const input = { owner: "example", repositoryName: "project", installationId: 1, since: window.since };
        const listed = await GithubServices.listDefaultBranchCommits(input, { request: async () => ({ data: pages.shift() }) } as never);
        assert.equal(listed.length, 101);
        const failing = (status: number) => ({ request: async () => { throw Object.assign(new Error("failed"), { status }); } }) as never;
        assert.deepEqual(await GithubServices.listDefaultBranchCommits(input, failing(409)), []);
        await assert.rejects(GithubServices.listDefaultBranchCommits(input, failing(500)), UpstreamProviderError);
    });

    it("dates work by its newest commit, or now when that is missing or in the future", () => {
        assert.deepEqual(occurredAtFrom("2026-12-14T10:00:00Z", until), new Date("2026-12-14T10:00:00Z"));
        for (const value of [null, undefined, "bad", "2027-01-01T00:00:00Z"]) assert.deepEqual(occurredAtFrom(value, until), until);
    });

    it("defaults to 14 days and 5 repositories", () => {
        assert.deepEqual(readHistoryImportSettings({}), { days: 14, repositories: 5 });
        assert.throws(() => readHistoryImportSettings({ HISTORY_IMPORT_DAYS: "0" }), ConfigurationError);
    });
});
