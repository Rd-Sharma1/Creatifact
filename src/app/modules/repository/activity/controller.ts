import type { Request, Response } from "express";
import { NotFoundError } from "../../../common/errors.js";
import { zonedDayBounds } from "../../../common/timeZone.js";
import { parseOrThrow } from "../../../common/validation.js";
import { repositoryActivityReader } from "./RepositoryActivityReader.js";
import { activityRangeQuerySchema, buildRepositoryActivity } from "./RepositoryActivityService.js";

export async function repositoryActivityController(req: Request, res: Response): Promise<void> {
    const repositoryId = res.locals.repositoryId as string;
    const range = parseOrThrow(activityRangeQuerySchema, req.query);
    const found = await repositoryActivityReader.repository(repositoryId);
    if (!found) throw new NotFoundError("Repository not found");
    const rows = await repositoryActivityReader.changeSets(repositoryId, zonedDayBounds(range.from, range.to, range.timeZone));
    res.status(200).json(buildRepositoryActivity(found, range, rows));
}

export async function repositoryActivitySummaryController(req: Request, res: Response): Promise<void> {
    const userId = res.locals.userId as string;
    const range = parseOrThrow(activityRangeQuerySchema, req.query);
    const repositories = await repositoryActivityReader.summary(userId, zonedDayBounds(range.from, range.to, range.timeZone));
    res.status(200).json({ range, repositories });
}
