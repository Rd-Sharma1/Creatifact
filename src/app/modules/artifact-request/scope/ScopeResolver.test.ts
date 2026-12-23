import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChangeSet } from "../../../../domain/types.js";
import { getScopeDateBounds, ScopeResolver, type ChangeSetScopeStore, type ScopeDateBounds } from "./ScopeResolver.js";

const repositoryId = "repository-a";
const now = new Date(2026, 6, 15, 12, 30);

function changeSet(id: string, createdAt: Date, owner = repositoryId): ChangeSet {
    return {
        id,
        repositoryId: owner,
        base: "base-sha",
        head: "head-sha",
        basehead: "base-sha...head-sha",
        commits: [],
        changes: [],
        occurredAt: createdAt,
        createdAt,
    };
}

const history = [
    changeSet("july-6", new Date(2026, 6, 6, 9)),
    changeSet("july-12", new Date(2026, 6, 12, 18)),
    changeSet("july-13", new Date(2026, 6, 13, 0)),
    changeSet("july-14", new Date(2026, 6, 14, 10)),
    changeSet("july-15-early", new Date(2026, 6, 15, 0)),
    changeSet("july-15-late", new Date(2026, 6, 15, 23, 59)),
    changeSet("july-16", new Date(2026, 6, 16, 0)),
    changeSet("other-repository", new Date(2026, 6, 15, 12), "repository-b"),
];

class MemoryScopeStore implements ChangeSetScopeStore {
    async findOccurredBetween(id: string, bounds: ScopeDateBounds): Promise<ChangeSet[]> {
        return history.filter(
            item =>
                item.repositoryId === id &&
                item.occurredAt >= bounds.fromInclusive &&
                item.occurredAt < bounds.toExclusive,
        );
    }

    async findLatest(id: string): Promise<ChangeSet | undefined> {
        return history
            .filter(item => item.repositoryId === id)
            .sort((left, right) => right.occurredAt.getTime() - left.occurredAt.getTime() || right.id.localeCompare(left.id))[0];
    }

    async findByIds(id: string, ids: string[]): Promise<ChangeSet[]> {
        return history.filter(item => item.repositoryId === id && ids.includes(item.id));
    }
}

const resolver = new ScopeResolver(new MemoryScopeStore());

describe("ScopeResolver", () => {
    it("resolves TODAY within the current local calendar day", async () => {
        const result = await resolver.resolve(repositoryId, { type: "TODAY" }, now);
        assert.deepEqual(result.map(item => item.id), ["july-15-early", "july-15-late"]);
    });

    it("resolves YESTERDAY within the previous local calendar day", async () => {
        const result = await resolver.resolve(repositoryId, { type: "YESTERDAY" }, now);
        assert.deepEqual(result.map(item => item.id), ["july-14"]);
    });

    it("resolves THIS_WEEK from Monday through the current day", async () => {
        const result = await resolver.resolve(repositoryId, { type: "THIS_WEEK" }, now);
        assert.deepEqual(result.map(item => item.id), ["july-13", "july-14", "july-15-early", "july-15-late", "july-16"]);
    });

    it("resolves LAST_WEEK as the immediately preceding Monday-to-Monday week", async () => {
        const result = await resolver.resolve(repositoryId, { type: "LAST_WEEK" }, now);
        assert.deepEqual(result.map(item => item.id), ["july-6", "july-12"]);
    });

    it("resolves LATEST to the most recent ChangeSet for the repository", async () => {
        const result = await resolver.resolve(repositoryId, { type: "LATEST" }, now);
        assert.deepEqual(result.map(item => item.id), ["july-16"]);
    });

    it("treats DATE_RANGE endpoints as inclusive local calendar dates", async () => {
        const result = await resolver.resolve(repositoryId, { type: "DATE_RANGE", from: "2026-07-12", to: "2026-07-14" }, now);
        assert.deepEqual(result.map(item => item.id), ["july-12", "july-13", "july-14"]);
    });

    it("resolves CHANGE_SETS to the selected ids that belong to the repository, oldest first", async () => {
        const result = await resolver.resolve(repositoryId, {
            type: "CHANGE_SETS",
            changeSetIds: ["july-14", "july-6", "other-repository"],
        }, now);
        assert.deepEqual(result.map(item => item.id), ["july-6", "july-14"]);
    });

    it("returns an empty list when the scope matches no ChangeSets", async () => {
        const result = await resolver.resolve(repositoryId, { type: "DATE_RANGE", from: "2025-01-01", to: "2025-01-01" }, now);
        assert.deepEqual(result, []);
    });
});

describe("getScopeDateBounds with a time zone", () => {
    // 2026-07-15 20:30 UTC is already 2026-07-16 02:00 in Kolkata (UTC+05:30) and still the 15th in New York.
    const lateUtcEvening = new Date(Date.UTC(2026, 6, 15, 20, 30));

    it("resolves TODAY to the user's calendar day across a UTC midnight", () => {
        assert.deepEqual(getScopeDateBounds({ type: "TODAY" }, lateUtcEvening, "Asia/Kolkata"), {
            fromInclusive: new Date("2026-07-15T18:30:00Z"),
            toExclusive: new Date("2026-07-16T18:30:00Z"),
        });
        assert.deepEqual(getScopeDateBounds({ type: "TODAY" }, lateUtcEvening, "America/New_York"), {
            fromInclusive: new Date("2026-07-15T04:00:00Z"),
            toExclusive: new Date("2026-07-16T04:00:00Z"),
        });
    });

    it("resolves YESTERDAY, THIS_WEEK and LAST_WEEK from the user's calendar day", () => {
        assert.deepEqual(getScopeDateBounds({ type: "YESTERDAY" }, lateUtcEvening, "Asia/Kolkata"), {
            fromInclusive: new Date("2026-07-14T18:30:00Z"),
            toExclusive: new Date("2026-07-15T18:30:00Z"),
        });
        // Thursday 2026-07-16 in Kolkata: the week runs Monday 13th to Sunday 19th.
        assert.deepEqual(getScopeDateBounds({ type: "THIS_WEEK" }, lateUtcEvening, "Asia/Kolkata"), {
            fromInclusive: new Date("2026-07-12T18:30:00Z"),
            toExclusive: new Date("2026-07-19T18:30:00Z"),
        });
        assert.deepEqual(getScopeDateBounds({ type: "LAST_WEEK" }, lateUtcEvening, "Asia/Kolkata"), {
            fromInclusive: new Date("2026-07-05T18:30:00Z"),
            toExclusive: new Date("2026-07-12T18:30:00Z"),
        });
    });

    it("treats DATE_RANGE as inclusive days in the user's zone, including a DST change", () => {
        // Berlin moves from UTC+2 to UTC+1 on 2026-10-25.
        assert.deepEqual(getScopeDateBounds({ type: "DATE_RANGE", from: "2026-10-24", to: "2026-10-25" }, lateUtcEvening, "Europe/Berlin"), {
            fromInclusive: new Date("2026-10-23T22:00:00Z"),
            toExclusive: new Date("2026-10-25T23:00:00Z"),
        });
    });

    it("keeps server-local days when no time zone is given", () => {
        assert.deepEqual(getScopeDateBounds({ type: "TODAY" }, now), {
            fromInclusive: new Date(2026, 6, 15),
            toExclusive: new Date(2026, 6, 16),
        });
    });
});
