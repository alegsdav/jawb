"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAddJob } from "@/lib/useAddJob";
import { ICON, ROW, ROW_IDLE } from "./sidebarRows";
import { PlusIcon } from "./icons";

const MAX_FIELD_PX = 8 * 20;

export function SidebarAddJob() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rowRef = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);

  const add = useAddJob({
    draftKey: "jawb:addjob:sidebar",
    onSent: () => setOpen(false),
  });

  useEffect(() => {
    if (open) {
      box.current?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      rowRef.current?.focus();
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const col = column.current;
    const s = sizer.current;
    if (!col || !s) return;
    col.style.height = `${Math.min(s.offsetHeight, MAX_FIELD_PX)}px`;
  }, [add.input, open]);

  function collapse() {
    returnFocus.current = true;
    setOpen(false);
  }

  return (
    <div>
      <div id={panelId}>
        <button
          ref={rowRef}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          // Hidden while the field shows: the field is the row now. Kept mounted so focus can return to it.
          style={{ display: open ? "none" : undefined }}
          // Keeps focus on the row when it is pressed, so the row doesn't take focus from a field it is about to show.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen(true)}
          className={`${ROW} ${ROW_IDLE} cursor-pointer`}
        >
          <PlusIcon className={ICON} />
          <span>Add job</span>
        </button>

        {open && (
          <div className="w-full space-y-1.5">
            <div className="flex w-full items-start gap-2.5 rounded-lg bg-fg/[0.04] px-2 py-1.5 focus-within:bg-fg/[0.06]">
              <PlusIcon className={`${ICON} mt-[1.5px]`} />
              <div ref={column} className="relative min-w-0 flex-1 overflow-hidden transition-[height] duration-150 ease-out motion-reduce:transition-none">
                <div
                  ref={sizer}
                  aria-hidden="true"
                  className="pointer-events-none invisible absolute inset-x-0 top-0 whitespace-pre-wrap text-[14px] leading-5 [overflow-wrap:break-word]"
                >
                  {`${add.input || "Paste link or JD"}​`}
                </div>
                <textarea
                  ref={box}
                  rows={1}
                  aria-label="Job link or description"
                  placeholder="Paste link or JD"
                  value={add.input}
                  onChange={(e) => {
                    add.setInput(e.target.value);
                    add.setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      add.submit();
                    } else if (e.key === "Escape") {
                      // Prevented so the peek stays open: Escape here only closes this field.
                      e.preventDefault();
                      collapse();
                    }
                  }}
                  onBlur={() => {
                    if (!add.input.trim()) setOpen(false);
                  }}
                  className="sidebar-add-box absolute inset-0 block h-full w-full resize-none overflow-y-auto bg-transparent p-0 text-[14px] leading-5 text-fg outline-none placeholder:text-muted disabled:opacity-60 [overflow-wrap:break-word]"
                />
              </div>
            </div>

            {add.error && <p role="alert" className="px-2 text-[12px] leading-4 text-bad">{add.error}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
