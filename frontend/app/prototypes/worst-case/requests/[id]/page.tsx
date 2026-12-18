"use client";

import ProofsPage from "@/app/dashboard/requests/[id]/page";
import { Stage } from "../../Stage";
import { requestStates } from "../../fixtures";

export default function Page() {
    return <Stage states={requestStates}><ProofsPage /></Stage>;
}
