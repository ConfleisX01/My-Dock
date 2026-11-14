import { useEffect, useState } from "react";

export function useNow() {
    const [now, setNow] = useState<Date | null>(() => new Date());

    useEffect(() => {
        let interval: ReturnType<typeof setInterval>;

        // Sincroniza con el inicio del siguiente segundo para evitar desfases
        const timeout = setTimeout(() => {
            setNow(new Date());
            interval = setInterval(() => setNow(new Date()), 1000);
        }, 1000 - (Date.now() % 1000));

        return () => {
            clearTimeout(timeout);
            clearInterval(interval);
        };
    }, []);

    return now;
}