import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export function CopyField({ label, value }: { label: string; value: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus("Select Copy on your device.");
    }
  }
  return (
    <div className='flex min-w-0 flex-col gap-1.5'>
      <span className='text-xs font-semibold'>{label}</span>
      <div className='flex items-start gap-1 rounded-md border border-input bg-background pr-1'>
        <textarea
          ref={field}
          readOnly
          aria-label={label}
          value={value}
          rows={value.split("\n").length}
          onFocus={(event) => event.target.select()}
          className='field-sizing-content min-w-0 grow resize-none rounded-md bg-transparent px-2 py-2.5 font-mono text-xs [overflow-wrap:anywhere] focus-visible:outline-ring'
        />
        <Button
          variant='ghost'
          size='icon-sm'
          className='mt-0.5 shrink-0'
          aria-label={`Copy ${label}`}
          onClick={copy}>
          {status === "Copied" ? <Check /> : <Copy />}
        </Button>
      </div>
      <span
        role='status'
        className='text-xs text-muted-foreground empty:hidden'>
        {status}
      </span>
    </div>
  );
}
