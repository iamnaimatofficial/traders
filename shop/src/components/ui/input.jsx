import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

function Input({
  className,
  type,
  ...props
}) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "min-h-12 py-2.5 w-full min-w-0 rounded-control border border-input bg-white px-3.5 text-base text-ink transition-colors placeholder:text-quiet disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-rose aria-invalid:inset-ring aria-invalid:inset-ring-rose",
        className
      )}
      {...props}
    />
  )
}

export { Input }
