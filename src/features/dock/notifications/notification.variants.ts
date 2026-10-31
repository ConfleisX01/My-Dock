import { cva } from "class-variance-authority";

export const notificationVariants = cva(
    [
        "relative isolate w-full shrink-0 overflow-hidden rounded-2xl text-white",
        "bg-white/[0.07] bg-gradient-to-b from-white/[0.06] to-transparent",
        "ring-1 ring-inset ring-[color:rgb(var(--card-accent)/0.3)]",
        "shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_24px_-14px_rgba(0,0,0,0.7)]",
    ],
    {
        variants: {
            variant: {
                default: "[--card-accent:167_139_250]",
                success: "[--card-accent:52_211_153]",
                info: "[--card-accent:56_189_248]",
                warning: "[--card-accent:251_191_36]",
                danger: "[--card-accent:251_113_133]",
            },
        },
        defaultVariants: { variant: "default" },
    }
);

export const notificationBadgeVariants = cva("rounded-full", {
    variants: {
        variant: {
            default: "bg-violet-400 text-violet-400",
            success: "bg-emerald-400 text-emerald-400",
            info: "bg-sky-400 text-sky-400",
            warning: "bg-amber-400 text-amber-400",
            danger: "bg-rose-400 text-rose-400",
        },
    },
    defaultVariants: { variant: "default" },
});