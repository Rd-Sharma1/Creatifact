"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Swap } from "./motion";

export type PickerOption = { value: string; label: string; group?: string };

type PickerProps = {
    /** Accessible name of the choice, e.g. "Repository". */
    label: string;
    value: string;
    options: PickerOption[];
    onChange: (value: string) => void;
    /** The word or words shown in the sentence. */
    children: ReactNode;
    /** Adds a filter field above the list; for long lists such as repositories. */
    searchPlaceholder?: string;
};

/**
 * A word in the compose sentence that opens a short typeset list under itself.
 * Listbox pattern: arrows, Home/End, Enter to choose, Escape to close; focus returns to the word.
 * The list stays mounted so it can scale in from, and back into, its word.
 */
export function Picker({ label, value, options, onChange, children, searchPlaceholder }: PickerProps) {
    const id = useId();
    const rootRef = useRef<HTMLSpanElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const [alignEnd, setAlignEnd] = useState(false);

    const visible = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return needle ? options.filter(option => `${option.group ?? ""}/${option.label}`.toLowerCase().includes(needle)) : options;
    }, [options, query]);
    const selected = options.find(option => option.value === value);
    const optionId = (index: number) => `${id}-option-${index}`;

    function show() {
        setQuery("");
        setActive(Math.max(0, options.findIndex(option => option.value === value)));
        setOpen(true);
    }

    function hide(returnFocus: boolean) {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    }

    function choose(option: PickerOption | undefined) {
        if (!option) return;
        onChange(option.value);
        hide(true);
    }

    // Open toward whichever side has room, so a word near the right edge doesn't push its list off-screen.
    useLayoutEffect(() => {
        if (!open || !triggerRef.current || !popoverRef.current) return;
        const trigger = triggerRef.current.getBoundingClientRect();
        setAlignEnd(trigger.left + popoverRef.current.offsetWidth > window.innerWidth - 16);
    }, [open]);

    useEffect(() => {
        if (!open) return;
        (searchRef.current ?? listRef.current)?.focus({ preventScroll: true });
        const onPointerDown = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
    }, [open]);

    useEffect(() => {
        if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
    }, [open, active, id]);

    function onListKeyDown(event: KeyboardEvent) {
        const last = visible.length - 1;
        switch (event.key) {
            case "ArrowDown": event.preventDefault(); setActive(index => Math.min(last, index + 1)); break;
            case "ArrowUp": event.preventDefault(); setActive(index => Math.max(0, index - 1)); break;
            case "Home": if (!searchPlaceholder) { event.preventDefault(); setActive(0); } break;
            case "End": if (!searchPlaceholder) { event.preventDefault(); setActive(last); } break;
            case "Enter": event.preventDefault(); choose(visible[active]); break;
            case "Escape": event.preventDefault(); hide(true); break;
            case "Tab": setOpen(false); break;
        }
    }

    let lastGroup: string | undefined;

    return (
        <span ref={rootRef} className="dk-pick-wrap">
            <button ref={triggerRef} type="button" className="dk-pick" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`}
                aria-label={`${label}: ${selected?.label ?? "none"}`}
                onClick={() => (open ? hide(false) : show())}
                onKeyDown={event => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); show(); } }}>
                <Swap k={value}>{children}</Swap>
                <svg className="dk-pick-caret" width="12" height="12" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.75 5 6.75 8 3.75" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <div ref={popoverRef} className="dk-pop" data-open={open || undefined} data-align={alignEnd ? "end" : "start"}>
                {searchPlaceholder && (
                    <input ref={searchRef} className="dk-pop-search" type="search" value={query} placeholder={searchPlaceholder}
                        role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-label={`Find a ${label.toLowerCase()}`}
                        aria-activedescendant={visible[active] ? optionId(active) : undefined}
                        onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={onListKeyDown} tabIndex={open ? 0 : -1} />
                )}
                <div ref={listRef} id={`${id}-list`} className="dk-pop-list" role="listbox" aria-label={label} tabIndex={searchPlaceholder ? undefined : -1}
                    aria-activedescendant={!searchPlaceholder && visible[active] ? optionId(active) : undefined} onKeyDown={searchPlaceholder ? undefined : onListKeyDown}>
                    {visible.map((option, index) => {
                        const heading = option.group && option.group !== lastGroup ? option.group : null;
                        lastGroup = option.group;
                        return (
                            <div key={option.value} role="presentation">
                                {heading && <p className="dk-pop-group" aria-hidden="true">{heading}</p>}
                                <div id={optionId(index)} role="option" aria-selected={option.value === value} data-active={index === active || undefined}
                                    className="dk-pop-option" onPointerMove={() => setActive(index)} onClick={() => choose(option)}>
                                    <span className="dk-truncate">{option.label}</span>
                                    {option.value === value && <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                                </div>
                            </div>
                        );
                    })}
                    {visible.length === 0 && <p className="dk-pop-empty">No {label.toLowerCase()} matches “{query.trim()}”.</p>}
                </div>
            </div>
        </span>
    );
}
