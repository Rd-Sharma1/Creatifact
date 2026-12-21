import { artifactGeneration, artifactGenerationCancelled } from "./functions/artifactGeneration.js";
import { expireStaleRequests } from "./functions/expireStaleRequests.js";
import { changeSetRetriever } from "./functions/changesetRetriever.js";

export const functions = [
    changeSetRetriever,
    artifactGeneration,
    artifactGenerationCancelled,
    expireStaleRequests,
];
