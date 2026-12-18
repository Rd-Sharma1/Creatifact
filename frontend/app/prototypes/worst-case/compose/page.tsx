"use client";

import ComposePage from "@/app/dashboard/page";
import { Stage } from "../Stage";
import { composeStates } from "../fixtures";

export default function Page() {
    return <Stage states={composeStates}><ComposePage /></Stage>;
}
