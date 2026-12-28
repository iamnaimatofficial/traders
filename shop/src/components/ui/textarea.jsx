import * as React from "react"
import { cn } from "cn"

function Textarea({
  className,
  ...props
}) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-sizing-content min-h-19 py-3 leading-[22px] w-full min-w-0 rounded-control border border-input bg-white px-3.5 text-base text-ink transition-colors placeholder:text-quiet disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-rose aria-invalid:inset-ring aria-invalid:inset-ring-rose",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
