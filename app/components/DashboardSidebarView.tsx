"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import styles from "../dashboard/layout.module.css";
import FornexaLogo from "./FornexaLogo";
import { activeDashboardHref, createDashboardHref, dashboardHref, dashboardNavigation, dashboardModuleMatches, isPaletteShortcut, isPlusShortcut, type DashboardBasePath } from "./DashboardNavigation";

export default function DashboardSidebarView({ basePath = "/dashboard", sessionAction, showTickets = false }: { basePath?: DashboardBasePath; sessionAction: ReactNode; showTickets?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const currentHref = activeDashboardHref(pathname, basePath);
  const demo = basePath === "/demo";
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const matches = dashboardModuleMatches(query, basePath, showTickets);

  const openPalette = useCallback(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof dialog.showModal !== "function" || dialog.open || document.querySelector("dialog[open]")) return false;
    setQuery("");
    dialog.showModal();
    searchRef.current?.focus();
    return true;
  }, []);

  useEffect(() => {
    if (dialogRef.current?.open) dialogRef.current.close();
  }, [pathname]);

  function handlePaletteKey(event: ReactKeyboardEvent<HTMLDialogElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Native search inputs otherwise consume the first Escape to clear their value.
    if (event.key === "Escape" && dialogRef.current?.open) {
      event.preventDefault();
      dialogRef.current.close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter") return;
    const links = Array.from(dialogRef.current?.querySelectorAll<HTMLAnchorElement>("[data-palette-result]") ?? []);
    const target = event.target;
    if (event.key === "Enter") {
      if (target === searchRef.current && links.length === 1) { event.preventDefault(); links[0].click(); }
      return;
    }
    const index = links.findIndex(link => link === target);
    if (target !== searchRef.current && index < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && index <= 0) searchRef.current?.focus();
    else links[Math.min(index + (event.key === "ArrowDown" ? 1 : -1), links.length - 1)]?.focus();
  }

  useEffect(() => {
    function openNewRecord(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || dialogRef.current?.open || document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']")))) return;
      if (isPaletteShortcut(event)) {
        if (openPalette()) event.preventDefault();
        return;
      }
      if (!isPlusShortcut(event)) return;
      const href = createDashboardHref(pathname, currentHref, basePath);
      if (!href) return;
      event.preventDefault();
      window.scrollTo(0, 0);
      router.push(href);
    }
    window.addEventListener("keydown", openNewRecord);
    return () => window.removeEventListener("keydown", openNewRecord);
  }, [router, pathname, currentHref, basePath, openPalette]);

  return (
    <aside className={styles.sidebar}>
      <Link href={basePath} prefetch={demo ? false : undefined} className={styles.brand}><FornexaLogo className={styles.brandLogo} /></Link>
      <button type="button" className={styles.paletteTrigger} aria-haspopup="dialog" aria-controls="fornexa-module-palette" aria-keyshortcuts="Control+K Meta+K" onClick={openPalette}>
        <span>Ir a módulo</span><kbd>Ctrl / ⌘ K</kbd>
      </button>
      <dialog id="fornexa-module-palette" className={styles.paletteDialog} ref={dialogRef} aria-labelledby="fornexa-palette-title" onClose={() => setQuery("")} onKeyDown={handlePaletteKey}>
        <div className={styles.paletteHeader}>
          <h2 id="fornexa-palette-title">Ir a módulo</h2>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Cerrar búsqueda de módulos">Cerrar</button>
        </div>
        <label className={styles.paletteLabel} htmlFor="fornexa-module-query">Buscar en el menú</label>
        <input id="fornexa-module-query" type="search" ref={searchRef} value={query} onChange={event => setQuery(event.target.value)} placeholder="Ej. órdenes, almacenes, CMR" autoComplete="off" />
        <p className={styles.paletteHint}>Solo módulos. Usa las flechas o Tab para elegir; Enter para abrir y Esc para cerrar.</p>
        <p className={styles.paletteCount} role="status">{matches.length} {matches.length === 1 ? "módulo" : "módulos"}</p>
        {matches.length ? <ul className={styles.paletteResults}>{matches.map(({ label, href }) =>
          <li key={href}><Link data-palette-result href={href} prefetch={demo ? false : undefined} aria-current={href === currentHref ? "page" : undefined} onClick={() => { dialogRef.current?.close(); window.scrollTo(0, 0); }}>{label}{href === currentHref && <span>Actual</span>}</Link></li>
        )}</ul> : <p className={styles.paletteHint}>No hay módulos que coincidan.</p>}
      </dialog>
      <nav className={styles.nav} aria-label="Navegación principal">
        {(showTickets ? [...dashboardNavigation, ["Soporte", "/tickets"]] : dashboardNavigation).map(([label, suffix]) => {
          const href = dashboardHref(basePath, suffix);
          const active = href === currentHref;
          return <Link key={href} href={href} prefetch={demo ? false : undefined} scroll className={active ? styles.active : ""} aria-current={active ? "page" : undefined} onClick={() => window.scrollTo(0, 0)}>{label}</Link>;
        })}
      </nav>
      <div className={styles.footer}>
        <Link href={demo ? "/demo/memorandum" : "/memorandum"} prefetch={demo ? false : undefined} className={styles.aboutLink}>Acerca de</Link>
        <span>FORNEXA</span>
        <small>Supply Chain Suite</small>
        {sessionAction}
      </div>
    </aside>
  );
}
