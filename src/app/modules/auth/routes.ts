import express from "express";
import type { Router } from "express";
import { currentUser, githubCallback, listAuthorizedRepositories, logout, startGithubInstallation, startGithubLogin } from "./controller.js";
import { authorizeRepositoryParam, protectUnsafeRequests, requireSession } from "./middleware.js";
import { repositoryActivityController, repositoryActivitySummaryController } from "../repository/activity/controller.js";

export const authRouter: Router = express.Router();
export const repositoryRouter: Router = express.Router();

authRouter.get("/github", startGithubLogin);
authRouter.get("/github/callback", githubCallback);
authRouter.get("/me", requireSession, currentUser);
authRouter.post("/github/install", requireSession, protectUnsafeRequests, startGithubInstallation);
authRouter.post("/logout", requireSession, protectUnsafeRequests, logout);
repositoryRouter.get("/", requireSession, listAuthorizedRepositories);
// Registered before "/:repositoryId/activity" so "activity-summary" is never read as a repository id.
repositoryRouter.get("/activity-summary", requireSession, repositoryActivitySummaryController);
repositoryRouter.get("/:repositoryId/activity", requireSession, authorizeRepositoryParam, repositoryActivityController);
