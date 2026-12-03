import * as React from "react"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"

function FileInput({
  id,
  className,
  disabled,
  label = "选择文件",
  emptyText = "未选择文件",
  onChange,
  ...props
}: Omit<React.ComponentProps<"input">, "type"> & {
  label?: string
  emptyText?: string
}) {
  const [names, setNames] = React.useState("")
  const autoId = React.useId()
  const inputId = id ?? autoId

  return (
    <div
      data-slot="file-input"
      className={cn(
        "flex h-9 w-full min-w-0 items-center gap-2 border border-input bg-background px-1.5 text-xs",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
        disabled && "opacity-50",
        className
      )}
    >
      <label
        htmlFor={inputId}
        className={cn(
          buttonVariants({ size: "xs" }),
          "cursor-pointer",
          disabled && "pointer-events-none"
        )}
      >
        {label}
      </label>
      <span className="truncate text-muted-foreground">{names || emptyText}</span>
      <input
        id={inputId}
        type="file"
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          const files = event.currentTarget.files
          setNames(
            Array.from(files ?? [])
              .map((file) => file.name)
              .join("、")
          )
          onChange?.(event)
        }}
        {...props}
      />
    </div>
  )
}

export { FileInput }