"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getCurrentUser } from "@/lib/api";
import { Landing } from "@/components/landing/Landing";

export default function LandingPage() {
    const router = useRouter();
    const [authStarting, setAuthStarting] = useState(false);

    useEffect(() => {
        let active = true;
        getCurrentUser().then(() => {
            if (active) router.replace("/dashboard");
        }).catch(() => {
            // The public landing page stays available when the API is offline or signed out.
        });
        return () => { active = false; };
    }, [router]);

    return (
        <>
            {/* The taste skill's background grounds, served unedited as a plain file (public/taste). */}
            <link rel="stylesheet" href="/taste/backgrounds.css" precedence="default" />
            <Landing authStarting={authStarting} onSignIn={() => setAuthStarting(true)} />
        </>
    );
}
