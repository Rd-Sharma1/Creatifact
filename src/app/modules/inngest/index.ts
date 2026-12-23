import { artifactGeneration, artifactGenerationCancelled } from "./functions/artifactGeneration.js";
import { expireStaleRequests } from "./functions/expireStaleRequests.js";
import { historyImport } from "./functions/historyImport.js";
import { changeSetRetriever } from "./functions/changesetRetriever.js";

export const functions = [
    changeSetRetriever,
    historyImport,
    artifactGeneration,
    artifactGenerationCancelled,
    expireStaleRequests,
];
