import { cn } from "cn"
import * as motion from "motion/react-client"
import type { HTMLMotionProps } from "motion/react"
import { useId, type ReactNode } from "react"

// Clases escritas completas para que Tailwind las detecte (no se pueden armar con template strings)
const COL_SPAN = {
    1: "col-span-1",
    2: "col-span-2",
    3: "col-span-3",
    4: "col-span-4",
} as const

const ROW_SPAN = {
    1: "row-span-1",
    2: "row-span-2",
    3: "row-span-3",
} as const

const VARIANTS = {
    glass: "bg-black/50 border-white/10 backdrop-blur-xl",
    solid: "bg-zinc-950 border-white/10",
    transparent: "bg-transparent border-transparent",
} as const

type Variant = keyof typeof VARIANTS

interface ContainerProps extends Omit<HTMLMotionProps<"section">, "title" | "children"> {
    title?: string
    subtitle?: string
    icon?: ReactNode
    action?: ReactNode
    variant?: Variant
    /** @deprecated usa variant="transparent" */
    transparent?: boolean
    colSpan?: keyof typeof COL_SPAN
    rowSpan?: keyof typeof ROW_SPAN
    /** false para widgets que llenan todo el contenedor (portada, imagen, mapa) */
    padded?: boolean
    bodyClassName?: string
    children?: ReactNode
}

export default function Container({
    title,
    subtitle,
    icon,
    action,
    variant = "glass",
    transparent,
    colSpan = 1,
    rowSpan = 1,
    padded = true,
    className,
    bodyClassName,
    children,
    ...rest
}: ContainerProps) {
    const titleId = useId()
    const resolvedVariant: Variant = transparent ? "transparent" : variant
    const hasHeader = Boolean(title || icon || action)

    return (
        <motion.section
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            aria-labelledby={title ? titleId : undefined}
            className={cn(
                // h-full + min-h-0 + overflow-hidden: el contenido nunca estira la fila del grid
                "@container relative flex h-full w-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden rounded-xl border text-zinc-300",
                VARIANTS[resolvedVariant],
                padded && "p-4",
                COL_SPAN[colSpan],
                ROW_SPAN[rowSpan],
                className,
            )}
            {...rest}
        >
            {hasHeader && (
                <header className="flex h-8 shrink-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                        {icon && (
                            <span aria-hidden className="shrink-0 text-zinc-400 [&>svg]:size-4">
                                {icon}
                            </span>
                        )}
                        {title && (
                            <h2 id={titleId} className="truncate text-sm font-medium text-zinc-400">
                                {title}
                            </h2>
                        )}
                        {subtitle && (
                            <span className="truncate text-xs text-zinc-400/80">{subtitle}</span>
                        )}
                    </div>
                    {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
                </header>
            )}

            <div className={cn("flex min-h-0 flex-1 flex-col", bodyClassName)}>{children}</div>
        </motion.section>
    )
}
