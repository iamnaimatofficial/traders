import { cn } from "cn"

function Skeleton({
  className,
  ...props
}) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-lg bg-line", className)}
      {...props}
    />
  )
}

export { Skeleton }
