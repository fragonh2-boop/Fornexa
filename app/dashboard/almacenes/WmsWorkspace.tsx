"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  screenButton,
  screenPanelClass,
} from "../../components/ScreenChrome";
import {
  computePickAllocationProposals,
  computePutawayProposal,
  resolveEffectiveWmsPolicy,
  selectWmsPickingReservations,
  wmsPickingConfirmation,
  isPositiveWmsReceiptQuantity,
  WMS_RECEIPT_QUANTITY_RULE,
  type WmsFlowState,
  type WmsHuState,
} from "@/lib/wms";
import { useWmsData, wmsMutation } from "@/lib/wms-client";
import styles from "./wms.module.css";
import WmsStockGrid from "./WmsStockGrid";
import { appointmentPresentation, chronologicalAppointments, putawayDestinationOptions, visiblePutawayDestination } from "@/lib/wms-presentation";

const TABS = [
  "Mapa y Ubicaciones",
  "Stock",
  "Recepción y Playa",
  "Ubicación Dirigida",
  "Picking y Tareas",
  "Carga y Expedición",
  "Reposición Interna",
] as const;

type TabKey = (typeof TABS)[number];

export const FLOW_STATE_LABEL: Record<string, string> = {
  STAGING_UNCHECKED: "Playa sin chequear",
  STAGING_CHECKED: "Playa chequeado OK",
  STORED: "Ubicado (STORED)",
  RESERVED: "Reservado en hueco",
  PICKED_STAGED: "Preparado en expedición",
  LOADED: "Cargado en vehículo",
  QUARANTINE: "En cuarentena",
  DAMAGED: "Dañado",
};

function flowBadgeClass(state: WmsFlowState | WmsHuState | null): string {
  if (!state) return `${styles.badge} ${styles.badgeDanger}`;
  if (state === "STORED" || state === "LOADED") return `${styles.badge} ${styles.badgeOk}`;
  if (state === "STAGING_CHECKED" || state === "RESERVED" || state === "PICKED_STAGED")
    return `${styles.badge} ${styles.badgeInfo}`;
  if (state === "STAGING_UNCHECKED") return `${styles.badge} ${styles.badgeWarn}`;
  return `${styles.badge} ${styles.badgeDanger}`;
}

export default function WmsWorkspace({
  defaultTab = "Mapa y Ubicaciones",
}: { defaultTab?: TabKey } = {}) {
  const { data, loading, refreshRevision, error, setError, load } = useWmsData();
  const [selectedTab, setTab] = useState<TabKey>(defaultTab);
  const tab = selectedTab === "Reposición Interna" && data.e2Enabled !== true ? "Mapa y Ubicaciones" : selectedTab;
  const [pickMode, setPickMode] = useState<"proposals" | "reservations">("proposals");
  const workspaceRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [focusNotice, setFocusNotice] = useState("");
  useEffect(() => {
    const update = () => setFocusMode(document.fullscreenElement === workspaceRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  async function toggleStockFocus() {
    const workspace = workspaceRef.current;
    try {
      if (workspace && document.fullscreenElement === workspace) await document.exitFullscreen();
      else if (workspace?.requestFullscreen && document.fullscreenEnabled) await workspace.requestFullscreen();
      else throw new Error("Fullscreen unavailable");
      setFocusNotice("");
    } catch {
      setFocusNotice("La pantalla completa no está disponible en este navegador; el grid mantiene el diseño ampliado.");
    }
  }
  function changeTab(next: TabKey) {
    panelRef.current?.scrollTo({ top: 0, left: 0 });
    setTab(next);
    setFocusNotice("");
    if (next !== "Stock" && document.fullscreenElement === workspaceRef.current) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [zoneFilter, setZoneFilter] = useState<string>("");
  const [tempFilter, setTempFilter] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ code?: string; message: string; ok: boolean } | null>(
    null,
  );

  // Per-row interactive inputs
  const [receiptInputs, setReceiptInputs] = useState<
    Record<string, { batch: string; expiry: string }>
  >({});
  const [putawayInputs, setPutawayInputs] = useState<
    Record<string, { binId: string; resourceId: string }>
  >({});
  const [pickInputs, setPickInputs] = useState<
    Record<string, { scannedBatch: string; resourceId: string }>
  >({});
  const [loadInputs, setLoadInputs] = useState<
    Record<string, { scannedCode: string; weight: string; volume: string; stateOk: boolean }>
  >({});

  const activeWarehouseId = warehouseId || data.warehouses[0]?.id || "";

  const zones = useMemo(
    () => data.zones.filter((z) => z.warehouse_id === activeWarehouseId),
    [data.zones, activeWarehouseId],
  );

  const mapBins = useMemo(
    () =>
      data.bins.filter((b) => {
        if (b.warehouse_id !== activeWarehouseId) return false;
        if (zoneFilter && b.zone_id !== zoneFilter) return false;
        if (tempFilter) {
          const z = zones.find((zn) => zn.id === b.zone_id);
          if (z?.temperature_regime !== tempFilter) return false;
        }
        return true;
      }),
    [data.bins, activeWarehouseId, zoneFilter, tempFilter, zones],
  );

  const destinationOptions = useMemo(
    () => putawayDestinationOptions(data.bins, activeWarehouseId),
    [data.bins, activeWarehouseId],
  );

  const quants = useMemo(
    () => data.quants.filter((q) => q.warehouse_id === activeWarehouseId),
    [data.quants, activeWarehouseId],
  );

  const hus = useMemo(
    () => data.handlingUnits.filter((h) => h.warehouse_id === activeWarehouseId),
    [data.handlingUnits, activeWarehouseId],
  );

  const tasks = useMemo(
    () => data.tasks.filter((t) => t.warehouse_id === activeWarehouseId),
    [data.tasks, activeWarehouseId],
  );

  const replenishmentRules = useMemo(
    () => (data.replenishmentRules || []).filter((r) => r.warehouse_id === activeWarehouseId),
    [data.replenishmentRules, activeWarehouseId],
  );

  const proposals = useMemo(
    () => (data.proposals || []).filter((p) => p.warehouse_id === activeWarehouseId),
    [data.proposals, activeWarehouseId],
  );

  const resources = useMemo(
    () => data.resources.filter((r) => r.warehouse_id === activeWarehouseId),
    [data.resources, activeWarehouseId],
  );

  const appointments = useMemo(
    () => data.appointments.filter((a) => a.warehouse_id === activeWarehouseId),
    [data.appointments, activeWarehouseId],
  );

  const effectivePolicy = useMemo(
    () => resolveEffectiveWmsPolicy(data.policies, activeWarehouseId),
    [data.policies, activeWarehouseId],
  );

  const putawayProposals = useMemo(() => {
    const checkedHus = hus.filter((h) => h.state === "STAGING_CHECKED");
    return checkedHus.map((hu) => {
      const content = data.huContents.find((c) => c.handling_unit_id === hu.id);
      const product = data.products.find((p) => p.id === content?.product_id);
      const pol = resolveEffectiveWmsPolicy(
        data.policies,
        activeWarehouseId,
        hu.owner_party_id ?? product?.owner_party_id,
        product?.id,
        product?.category_code,
      );
      return computePutawayProposal({
        hu,
        content,
        product,
        bins: data.bins,
        zones: data.zones,
        quants: data.quants,
        allHus: data.handlingUnits,
        policy: pol,
      });
    });
  }, [hus, data.huContents, data.products, data.policies, activeWarehouseId, data.bins, data.zones, data.quants, data.handlingUnits]);

  const pickProposals = useMemo(
    () =>
      computePickAllocationProposals({
        warehouseId: activeWarehouseId,
        quants,
        bins: data.bins,
        products: data.products,
        tasks,
        policy: effectivePolicy,
      }),
    [activeWarehouseId, quants, data.bins, data.products, tasks, effectivePolicy],
  );

  const pickingReservations = selectWmsPickingReservations(data, activeWarehouseId);

  const metrics = useMemo(() => {
    const uncheckedCount = hus.filter((h) => h.state === "STAGING_UNCHECKED").length;
    const checkedStagingCount = hus.filter((h) => h.state === "STAGING_CHECKED").length;
    const storedCount = hus.filter((h) => h.state === "STORED").length;
    const activePickCount = tasks.filter(
      (t) => t.task_type === "PICK" && ["READY", "ASSIGNED", "IN_PROGRESS"].includes(t.state),
    ).length;
    const pendingLoadCount = hus.filter((h) => h.state === "PICKED_STAGED").length;
    const legacyNullCount = quants.filter((q) => q.flow_state === null).length;
    return [
      { label: "En playa (sin chequear / OK)", value: `${uncheckedCount} / ${checkedStagingCount}` },
      { label: "Pallets ubicados (STORED)", value: String(storedCount) },
      { label: "Picking / Expedición", value: `${activePickCount} / ${pendingLoadCount}` },
      { label: "Quants legado (NULL fail-closed)", value: String(legacyNullCount) },
    ];
  }, [hus, tasks, quants]);

  async function runAction(action: Parameters<typeof wmsMutation>[0], payload: Record<string, unknown>) {
    setBusy(true);
    setFeedback(null);
    const res = await wmsMutation(action, payload);
    setBusy(false);
    if (!res.ok) {
      setFeedback({ ok: false, code: res.code, message: res.error ?? "Resultado sin confirmar. Actualiza y comprueba el estado real antes de volver a intentarlo." });
    } else {
      setFeedback({
        ok: true,
        message: `El servidor confirma la operación ${action}.`,
      });
      await load();
    }
  }

  const productById = useMemo(
    () => new Map(data.products.map((p) => [p.id, p])),
    [data.products],
  );
  const binById = useMemo(() => new Map(data.bins.map((b) => [b.id, b])), [data.bins]);
  const zoneById = useMemo(() => new Map(data.zones.map((z) => [z.id, z])), [data.zones]);

  const selectedWarehouse = data.warehouses.find(w => w.id === activeWarehouseId);
  const warehouseControls = (
    <div className={styles.toolbar}>
          <label htmlFor="wms-wh-select" className={styles.eyebrow}>
            Almacén
          </label>
          <div className={styles.warehouseField}>
          <select
            id="wms-wh-select"
            aria-label="Seleccionar almacén"
            aria-describedby={selectedWarehouse ? "wms-wh-name" : undefined}
            value={activeWarehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setZoneFilter("");
            }}
          >
            {data.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>
          {selectedWarehouse && <small id="wms-wh-name" className={styles.warehouseName}>{selectedWarehouse.code} · {selectedWarehouse.name}</small>}
          </div>
          <button
            type="button"
            className={screenButton.secondary}
            onClick={() => void load()}
            disabled={loading || busy}
          >
            Actualizar
          </button>
        </div>
  );
  const stockTab = tab === "Stock";
  const visibleTabs = TABS.filter((t) => t !== "Reposición Interna" || data.e2Enabled === true);
  const receiptHus = hus.filter(h => h.state === "STAGING_UNCHECKED" || h.state === "STAGING_CHECKED");
  const loadHus = hus.filter(h => h.state === "PICKED_STAGED" || h.state === "LOADED");

  return (
    <main ref={workspaceRef} className={stockTab ? `${styles.page} ${styles.workspacePage} ${styles.stockPage}` : `${styles.page} ${styles.workspacePage}`}>
      <header className={styles.stockHeader}>
        <div className={styles.stockHeading}><h1>Almacenes</h1></div>
        {warehouseControls}
      </header>
      <nav className={styles.stockNavigation} aria-label="Navegación de almacenes">
          <div className={styles.workspaceTabs} role="tablist" aria-label="Vistas de almacén">
            {visibleTabs.map((t, index) => (
              <button
                key={t}
                type="button"
                role="tab"
                id={`wms-tab-${index}`}
                aria-controls="wms-active-view"
                aria-selected={tab === t}
                tabIndex={tab === t ? 0 : -1}
                className={tab === t ? styles.selected : ""}
                onClick={() => changeTab(t)}
                onKeyDown={event => {
                  const next = event.key === "ArrowRight" ? (index + 1) % visibleTabs.length
                    : event.key === "ArrowLeft" ? (index + visibleTabs.length - 1) % visibleTabs.length
                    : event.key === "Home" ? 0 : event.key === "End" ? visibleTabs.length - 1 : -1;
                  if (next < 0) return;
                  event.preventDefault();
                  changeTab(visibleTabs[next]);
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                }}
              >
                {t}
              </button>
            ))}
          </div>
          <Link href="/dashboard/integraciones/almacenes" className={styles.configNavLink}>Configurar almacén</Link>
      </nav>
      <div className={styles.workspaceInfo}>
      <details className={styles.stockIndicators}>
        <summary>Indicadores y política</summary>
        <div className={styles.stockIndicatorLine}>
          {metrics.map(metric => <span key={metric.label}>{metric.label}: <strong>{metric.value}</strong></span>)}
          <span>Política base · Rotación: <strong>{effectivePolicy.rotation}</strong> · Lote entrada: {effectivePolicy.capture_lot_on_receipt ? "SÍ" : "NO"} · Escaneo carga: {effectivePolicy.require_label_scan_on_load ? "SÍ" : "NO"}</span>
        </div>
        <small>Indicadores de la vista operativa cargada; no representan el inventario completo.</small>
      </details>
        {stockTab && <button type="button" className={screenButton.secondary} aria-pressed={focusMode} onClick={() => void toggleStockFocus()}>
          {focusMode ? "Salir de enfoque" : "Modo enfoque"}
        </button>}
      </div>
      {focusNotice && <p className={styles.stockFocusNotice} role="status">{focusNotice}</p>}
      {error && (
        <div role="alert" className={styles.errorBanner}>
          <span>{error}</span>
          <button
            type="button"
            className={screenButton.secondary}
            style={{ marginLeft: 12 }}
            onClick={() => setError(null)}
          >
            Cerrar
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={feedback.ok ? styles.successBanner : styles.errorBanner}
        >
          <span>
            {feedback.code ? `[${feedback.code}] ` : ""}
            {feedback.message}
          </span>
        </div>
      )}

      <section ref={panelRef} className={stockTab ? `${styles.panel} ${styles.stockSection}` : `${screenPanelClass} ${styles.panel} ${styles.workspacePanel}`} id="wms-active-view" tabIndex={0} role="tabpanel" aria-labelledby={`wms-tab-${visibleTabs.indexOf(tab)}`}>
        {/* TAB 1: MAPA Y UBICACIONES */}
        {tab === "Mapa y Ubicaciones" && (
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <p className={styles.eyebrow}>ESTRUCTURA FÍSICA Y LÓGICA</p>
                <h2>Mapa de zonas, ubicaciones y estado de flujo</h2>
              </div>
              <div className={styles.toolbar}>
                <select
                  aria-label="Filtrar por zona"
                  value={zoneFilter}
                  onChange={(e) => setZoneFilter(e.target.value)}
                >
                  <option value="">Todas las zonas ({zones.length})</option>
                  {zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.zone_code} · {z.zone_name} ({z.temperature_regime})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filtrar por temperatura"
                  value={tempFilter}
                  onChange={(e) => setTempFilter(e.target.value)}
                >
                  <option value="">Todos los regímenes térmicos</option>
                  <option value="AMBIENT">AMBIENT</option>
                  <option value="CHILLED">CHILLED</option>
                  <option value="FROZEN">FROZEN</option>
                  <option value="CONTROLLED">CONTROLLED</option>
                </select>
              </div>
            </div>

            <div className={styles.cards}>
              {!loading && !error && mapBins.length === 0 && <p className={styles.emptyState}>No hay ubicaciones en los datos cargados con estos filtros.</p>}
              {mapBins.map((bin) => {
                const z = bin.zone_id ? zoneById.get(bin.zone_id) : undefined;
                const binHus = hus.filter(
                  (h) => h.current_bin_id === bin.id && h.state === "STORED",
                );
                const binQuants = quants.filter((q) => q.bin_id === bin.id);
                return (
                  <article key={bin.id} className={styles.card}>
                    <div className={styles.cardHeader}>
                      <strong>{bin.bin_code}</strong>
                      <span
                        className={
                          bin.is_blocked
                            ? `${styles.badge} ${styles.badgeDanger}`
                            : `${styles.badge} ${styles.badgeOk}`
                        }
                      >
                        {bin.is_blocked ? `BLOQUEADO (${bin.block_reason ?? "MANT"})` : bin.bin_type}
                      </span>
                    </div>
                    <small>
                      Zona: {z?.zone_code ?? "—"} ({z?.temperature_regime ?? "AMBIENT"}) · Pasillo{" "}
                      {bin.aisle ?? "—"} / Est. {bin.rack ?? "—"} / Nivel {bin.shelf ?? "—"}
                    </small>
                    <small>
                      Capacidad: {binHus.length}/{bin.max_pallets} pallets · Máx{" "}
                      {bin.max_weight_kg ?? "—"} kg · {bin.max_volume_m3 ?? "—"} m³
                    </small>
                    {binQuants.length > 0 && (
                      <small>
                        Quants en hueco: {binQuants.length} (
                        {binQuants
                          .map(
                            (q) =>
                              `${productById.get(q.product_id)?.sku ?? "SKU"}: ${q.quantity_on_hand} ${q.uom} [${q.flow_state ?? "NULL-LEGADO"}]`,
                          )
                          .join(", ")}
                        )
                      </small>
                    )}
                  </article>
                );
              })}
            </div>

          </div>
        )}

        {tab === "Stock" && <WmsStockGrid key={activeWarehouseId} data={data} warehouseId={activeWarehouseId} refreshing={loading} refreshRevision={refreshRevision} />}

        {/* TAB 2: RECEPCIÓN Y PLAYA */}
        {tab === "Recepción y Playa" && (
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <p className={styles.eyebrow}>CITAS EN MUELLE Y CONTROL DE ENTRADA</p>
                <h2>Recepción y playa</h2>
              </div>
            </div>

            <div className={styles.panelHead}>
              <h3>Citas cargadas · {appointments.length}</h3>
              <small>Hora de Madrid · primeras 6 citas cargadas, en orden cronológico</small>
            </div>
            {appointments.length > 0 ? (
              <div className={styles.appointmentStrip} aria-label="Citas en muelle cargadas">
                {chronologicalAppointments(appointments.slice(0, 6)).map((apt) => {
                  const visual = appointmentPresentation(apt);
                  return <article key={apt.id} className={styles.card}>
                    <div className={styles.cardHeader}>
                      <strong>{apt.code}</strong>
                      <span className={`${styles.badge} ${styles.badgeInfo}`}>{visual.direction}</span>
                    </div>
                    <small>{visual.start} – {visual.end}</small>
                    <small>{visual.status}</small>
                  </article>;
                })}
              </div>
            ) : !loading && !error && <p className={styles.emptyState}>No hay citas en los datos cargados para este almacén.</p>}

            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>HU / LPN</th>
                    <th>Tipo</th>
                    <th>Artículo / Contenido</th>
                    <th>Estado en Playa</th>
                    <th>Captura de Lote / Caducidad y Confirmación (RECEIVE_CHECK)</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading && !error && receiptHus.length === 0 && <tr><td colSpan={5} className={styles.emptyState}>No hay unidades en playa en los datos cargados.</td></tr>}
                  {receiptHus.map((hu) => {
                      const content = data.huContents.find((c) => c.handling_unit_id === hu.id);
                      const prod = productById.get(content?.product_id ?? "");
                      const pol = resolveEffectiveWmsPolicy(
                        data.policies,
                        activeWarehouseId,
                        hu.owner_party_id ?? prod?.owner_party_id,
                        prod?.id,
                        prod?.category_code,
                      );
                      const input = receiptInputs[hu.id] ?? {
                        batch: content?.batch_number ?? "",
                        expiry: content?.expiry_date ?? "",
                      };
                      const needsLot = pol.capture_lot_on_receipt || prod?.is_batch_managed;
                      const needsExpiry =
                        pol.capture_expiry_on_receipt || prod?.shelf_life_days !== null;
                      const validReceiptQuantity = isPositiveWmsReceiptQuantity(content?.quantity);
                      const receiptQuantityHelpId = `wms-receipt-quantity-${hu.id}`;
                      const canConfirm =
                        hu.state === "STAGING_UNCHECKED" &&
                        validReceiptQuantity &&
                        (!needsLot || input.batch.trim().length > 0) &&
                        (!needsExpiry || input.expiry.trim().length > 0);

                      return (
                        <tr key={hu.id}>
                          <td>
                            <strong>{hu.code}</strong>
                            <small>{hu.code_type}</small>
                          </td>
                          <td>{hu.hu_type}</td>
                          <td>
                            <strong>{prod?.sku ?? "—"}</strong>
                            <small>{prod?.name ?? ""}</small>
                          </td>
                          <td>
                            <span className={flowBadgeClass(hu.state)}>
                              {FLOW_STATE_LABEL[hu.state]}
                            </span>
                          </td>
                          <td>
                            {hu.state === "STAGING_UNCHECKED" ? (
                              <div className={styles.inlineForm}>
                                <input
                                  type="text"
                                  aria-label={`Lote para ${hu.code}`}
                                  placeholder={needsLot ? "Lote (obligatorio)" : "Lote (opcional)"}
                                  value={input.batch}
                                  onChange={(e) =>
                                    setReceiptInputs((prev) => ({
                                      ...prev,
                                      [hu.id]: { ...input, batch: e.target.value },
                                    }))
                                  }
                                />
                                <input
                                  type="date"
                                  aria-label={`Caducidad para ${hu.code}`}
                                  value={input.expiry}
                                  onChange={(e) =>
                                    setReceiptInputs((prev) => ({
                                      ...prev,
                                      [hu.id]: { ...input, expiry: e.target.value },
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className={screenButton.primary}
                                  disabled={!data.canEdit || busy || !canConfirm}
                                  aria-describedby={receiptQuantityHelpId}
                                  title={
                                    !validReceiptQuantity
                                      ? WMS_RECEIPT_QUANTITY_RULE
                                      : !canConfirm
                                      ? "Completa lote y caducidad exigidos por la política antes de confirmar recepción"
                                      : "Confirmar chequeo de entrada (RECEIVE_CHECK)"
                                  }
                                  onClick={() =>
                                    void runAction("RECEIVE_CHECK", {
                                      hu_id: hu.id,
                                      product_id: prod?.id,
                                      batch_number: input.batch.trim(),
                                      expiry_date: input.expiry.trim(),
                                    })
                                  }
                                >
                                  Confirmar chequeo OK
                                </button>
                                <small id={receiptQuantityHelpId}>{WMS_RECEIPT_QUANTITY_RULE}</small>
                              </div>
                            ) : (
                              <span className={`${styles.badge} ${styles.badgeOk}`}>
                                Chequeado OK (Lote: {content?.batch_number ?? "—"}) · Listo para
                                Putaway
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: UBICACIÓN DIRIGIDA (PUTAWAY) */}
        {tab === "Ubicación Dirigida" && (
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <p className={styles.eyebrow}>PROPUESTAS DE UBICACIÓN Y CONFIRMACIÓN</p>
                <h2>Ubicación dirigida</h2>
              </div>
            </div>

            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>HU Chequeada</th>
                    <th>Propuesta del Motor</th>
                    <th>Justificación (Regla Aplicada)</th>
                    <th>Selección de Hueco y Recurso</th>
                    <th>Ejecutar Putaway</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading && !error && putawayProposals.length === 0 && <tr><td colSpan={5} className={styles.emptyState}>No hay unidades chequeadas pendientes de ubicar en los datos cargados.</td></tr>}
                  {putawayProposals.map((prop) => {
                    const sel = putawayInputs[prop.hu_id] ?? {
                      binId: prop.recommended_bin_id ?? "",
                      resourceId: resources.find((r) => r.is_active && r.status === "AVAILABLE")?.id ?? "",
                    };
                    const destinationBinId = visiblePutawayDestination(destinationOptions, sel.binId);
                    return (
                      <tr key={prop.hu_id}>
                        <td>
                          <strong>{prop.hu_code}</strong>
                          <small>STAGING_CHECKED</small>
                        </td>
                        <td>
                          <strong>{prop.recommended_bin_code ?? "Sin candidato"}</strong>
                          <small>
                            Zona: {prop.zone_code ?? "—"} ({prop.temperature_regime ?? "—"})
                          </small>
                        </td>
                        <td>
                          <small>{prop.rule_applied}</small>
                        </td>
                        <td>
                          <div className={styles.inlineForm}>
                            <select
                              aria-label={`Ubicación destino para ${prop.hu_code}`}
                              value={destinationBinId}
                              onChange={(e) =>
                                setPutawayInputs((prev) => ({
                                  ...prev,
                                  [prop.hu_id]: { ...sel, binId: e.target.value },
                                }))
                              }
                            >
                              <option value="">Seleccionar ubicación...</option>
                              {destinationOptions.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {b.bin_code} ({b.bin_type})
                                  </option>
                                ))}
                            </select>
                            {sel.binId && !destinationBinId && <small role="status">La ubicación seleccionada ya no está disponible en los datos cargados; selecciona otra.</small>}
                            <select
                              aria-label={`Recurso para ${prop.hu_code}`}
                              value={sel.resourceId}
                              onChange={(e) =>
                                setPutawayInputs((prev) => ({
                                  ...prev,
                                  [prop.hu_id]: { ...sel, resourceId: e.target.value },
                                }))
                              }
                            >
                              <option value="">Sin recurso específico</option>
                              {resources
                                .filter((r) => r.is_active && r.status !== "OFFLINE" && r.status !== "MAINTENANCE")
                                .map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.code} — {r.name} ({r.resource_type})
                                  </option>
                                ))}
                            </select>
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={screenButton.primary}
                            disabled={!data.canEdit || busy || !destinationBinId}
                            onClick={() =>
                              void runAction("PUTAWAY", {
                                hu_id: prop.hu_id,
                                destination_bin_id: destinationBinId,
                                resource_id: sel.resourceId || null,
                              })
                            }
                          >
                            Ubicar en hueco (PUTAWAY)
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: PICKING Y TAREAS */}
        {tab === "Picking y Tareas" && (
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <p className={styles.eyebrow}>RESERVAS POR LÍNEA Y COLA DE TRABAJO</p>
                <h2>Picking y tareas</h2>
              </div>
            </div>

            <div className={styles.segmented} aria-label="Vistas de picking">
              <button type="button" aria-pressed={pickMode === "proposals"} className={pickMode === "proposals" ? styles.selected : ""} onClick={() => setPickMode("proposals")}>Propuestas ({pickProposals.length})</button>
              <button type="button" aria-pressed={pickMode === "reservations"} className={pickMode === "reservations" ? styles.selected : ""} onClick={() => setPickMode("reservations")}>Reservas ({pickingReservations.rows.length})</button>
            </div>
            {pickingReservations.unresolvedCount > 0 && (
              <p role="status">No se muestran {pickingReservations.unresolvedCount} reservas sin inventario verificable en los datos cargados. Actualiza los datos antes de operar.</p>
            )}
            {pickMode === "proposals" ? <>
              <h3>Propuestas de reserva · máximo 12 mostradas</h3>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Ubicación (STORED)</th>
                    <th>SKU</th>
                    <th>Lote / Caducidad</th>
                    <th>Disponible</th>
                    <th>Regla de Rotación</th>
                    <th>Reservar para Picking</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading && !error && pickProposals.length === 0 && <tr><td colSpan={6} className={styles.emptyState}>No hay propuestas de reserva en los datos cargados.</td></tr>}
                  {pickProposals.slice(0, 12).map((prop) => (
                    <tr key={prop.quant_id}>
                      <td>
                        <strong>{prop.bin_code}</strong>
                      </td>
                      <td>
                        <strong>{prop.sku}</strong>
                      </td>
                      <td>
                        {prop.batch_number ?? "—"}
                        <small>{prop.expiry_date ?? ""}</small>
                      </td>
                      <td>{prop.available_qty}</td>
                      <td>
                        <small>{prop.rule_applied}</small>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={screenButton.secondary}
                          disabled={!data.canEdit || busy}
                          onClick={() =>
                            void runAction("RESERVE", {
                              quant_id: prop.quant_id,
                              quantity: prop.recommended_qty,
                            })
                          }
                        >
                          Reservar ({prop.recommended_qty})
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            </> : <>
            <h3>Reservas activas pendientes de confirmar picking</h3>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Reserva ID</th>
                    <th>Lote Reservado</th>
                    <th>Cantidad</th>
                    <th>Estado</th>
                    <th>Verificación de Lote y Ejecución (PICK)</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading && !error && pickingReservations.rows.length === 0 && <tr><td colSpan={5} className={styles.emptyState}>No hay reservas verificables pendientes de picking en los datos cargados.</td></tr>}
                  {pickingReservations.rows.map(({ reservation: res, policy }) => {
                      const inp = pickInputs[res.id] ?? {
                        scannedBatch: res.batch_number ?? "",
                        resourceId: "",
                      };
                      const { canConfirm: batchMatches, requirement: pickingRule } =
                        wmsPickingConfirmation(res, policy, inp.scannedBatch);
                      return (
                        <tr key={res.id}>
                          <td>
                            <strong>{res.id.slice(0, 8)}</strong>
                          </td>
                          <td>
                            <strong>{res.batch_number ?? "S/L"}</strong>
                          </td>
                          <td>
                            {res.quantity} {res.uom}
                          </td>
                          <td>
                            <span className={`${styles.badge} ${styles.badgeInfo}`}>
                              {res.status}
                            </span>
                          </td>
                          <td>
                            <div className={styles.inlineForm}>
                              <input
                                type="text"
                                aria-label={`Escanear lote para reserva ${res.id.slice(0, 8)}`}
                                placeholder="Escanear lote..."
                                value={inp.scannedBatch}
                                onChange={(e) =>
                                  setPickInputs((prev) => ({
                                    ...prev,
                                    [res.id]: { ...inp, scannedBatch: e.target.value },
                                  }))
                                }
                              />
                              <button
                                type="button"
                                className={screenButton.primary}
                                disabled={!data.canEdit || busy || !batchMatches}
                                title={
                                  !batchMatches ? pickingRule : "Confirmar picking"
                                }
                                onClick={() =>
                                  void runAction("PICK", {
                                    reservation_id: res.id,
                                    scanned_batch: inp.scannedBatch.trim(),
                                    quantity: res.quantity,
                                  })
                                }
                              >
                                Confirmar Picking
                              </button>
                              <small>{pickingRule}</small>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            </>}
          </div>
        )}

        {/* TAB 5: CARGA Y EXPEDICIÓN */}
        {tab === "Carga y Expedición" && (
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <p className={styles.eyebrow}>ETIQUETADO SSCC/LPN Y VERIFICACIÓN DE CARGA EN MUELLE</p>
                <h2>Carga y expedición</h2>
              </div>
            </div>

            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>HU / Código Etiqueta</th>
                    <th>Peso / Volumen</th>
                    <th>Etiqueta Emitida</th>
                    <th>Estado</th>
                    <th>Control de Estado / Etiqueta y Lectura en Carga</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading && !error && loadHus.length === 0 && <tr><td colSpan={5} className={styles.emptyState}>No hay unidades preparadas o cargadas en los datos cargados.</td></tr>}
                  {loadHus.map((hu) => {
                      const inp = loadInputs[hu.id] ?? {
                        scannedCode: "",
                        weight: "",
                        volume: "",
                        stateOk: true,
                      };
                      const loadPolicy = resolveEffectiveWmsPolicy(
                        data.policies, hu.warehouse_id, hu.owner_party_id,
                      );
                      const codeMatches =
                        !loadPolicy.require_label_scan_on_load ||
                        inp.scannedCode.trim() === hu.code;
                      return (
                        <tr key={hu.id}>
                          <td>
                            <strong>{hu.code}</strong>
                            <small>{hu.code_type}</small>
                          </td>
                          <td>
                            {hu.gross_weight_kg ?? "—"} kg · {hu.volume_m3 ?? "—"} m³
                          </td>
                          <td>
                            {hu.label_issued_at ? (
                              <span className={`${styles.badge} ${styles.badgeOk}`}>
                                Emitida ({hu.label_issued_at.slice(11, 19)})
                              </span>
                            ) : (
                              <span className={`${styles.badge} ${styles.badgeWarn}`}>
                                Pendiente de emitir
                              </span>
                            )}
                          </td>
                          <td>
                            <span className={flowBadgeClass(hu.state)}>
                              {FLOW_STATE_LABEL[hu.state]}
                            </span>
                            {hu.state_controlled_at ? (
                              <small className={styles.controlOk}>
                                Control OK ({hu.state_controlled_at.slice(11, 19)})
                              </small>
                            ) : loadPolicy.require_state_control_on_load && hu.state !== "LOADED" ? (
                              <small className={styles.controlPending}>
                                Control Pendiente
                              </small>
                            ) : null}
                          </td>
                          <td>
                            {hu.state === "PICKED_STAGED" && (
                              <div className={styles.controlStack}>
                                {!hu.state_controlled_at ? (
                                  <div className={styles.inlineForm}>
                                    <button
                                      type="button"
                                      className={screenButton.secondary}
                                      disabled={!data.canEdit || busy}
                                      title="Registrar control físico conforme (CONTROL_STATE PASSED)"
                                      onClick={() =>
                                        void runAction("CONTROL_STATE", {
                                          hu_id: hu.id,
                                          status: "PASSED",
                                        })
                                      }
                                    >
                                      Superar Control de Estado
                                    </button>
                                    <button
                                      type="button"
                                      className={screenButton.secondary}
                                      disabled={!data.canEdit || busy}
                                      title="Rechazar por defecto físico y enviar a cuarentena (CONTROL_STATE REJECTED)"
                                      onClick={() =>
                                        void runAction("CONTROL_STATE", {
                                          hu_id: hu.id,
                                          status: "REJECTED",
                                          disposition: "QUARANTINE",
                                          reason: "Defecto en embalaje o precinto",
                                        })
                                      }
                                    >
                                      Rechazar Estado
                                    </button>
                                  </div>
                                ) : (
                                  <span className={`${styles.badge} ${styles.badgeOk}`}>
                                    Control de Estado Superado
                                  </span>
                                )}

                                {!hu.label_issued_at && (
                                  <div className={styles.inlineForm}>
                                    <input
                                      type="number"
                                      step="any"
                                      aria-label={`Peso medido para ${hu.code}`}
                                      placeholder="Peso medido (kg)"
                                      value={inp.weight}
                                      onChange={(e) =>
                                        setLoadInputs((prev) => ({
                                          ...prev,
                                          [hu.id]: { ...inp, weight: e.target.value },
                                        }))
                                      }
                                    />
                                    <input
                                      type="number"
                                      step="any"
                                      aria-label={`Volumen medido para ${hu.code}`}
                                      placeholder="Volumen medido (m³)"
                                      value={inp.volume}
                                      onChange={(e) =>
                                        setLoadInputs((prev) => ({
                                          ...prev,
                                          [hu.id]: { ...inp, volume: e.target.value },
                                        }))
                                      }
                                    />
                                    <button
                                      type="button"
                                      className={screenButton.secondary}
                                      disabled={!data.canEdit || busy || (loadPolicy.require_state_control_on_load && !hu.state_controlled_at)}
                                      aria-describedby={`wms-label-control-${hu.id}`}
                                      title={loadPolicy.require_state_control_on_load && !hu.state_controlled_at
                                        ? "Requiere superar el control de estado previo (WMS_CONTROL_PENDING)"
                                        : "Emitir etiqueta"}
                                      onClick={() =>
                                        void runAction("LABEL", {
                                          hu_id: hu.id,
                                          ...(inp.weight !== undefined && inp.weight !== "" && !isNaN(Number(inp.weight))
                                            ? { measured_weight_kg: Number(inp.weight) }
                                            : {}),
                                          ...(inp.volume !== undefined && inp.volume !== "" && !isNaN(Number(inp.volume))
                                            ? { measured_volume_m3: Number(inp.volume) }
                                            : {}),
                                        })
                                      }
                                    >
                                      Emitir Etiqueta (LABEL)
                                    </button>
                                    <small id={`wms-label-control-${hu.id}`}>
                                      {loadPolicy.require_state_control_on_load
                                        ? hu.state_controlled_at
                                          ? "Control de estado obligatorio superado."
                                          : "Supera el control de estado antes de emitir la etiqueta."
                                        : "Control de estado opcional para emitir la etiqueta."}
                                    </small>
                                  </div>
                                )}

                                {hu.label_issued_at && (
                                  <div className={styles.inlineForm}>
                                    <input
                                      type="text"
                                      aria-label={`Escanear etiqueta en carga para ${hu.code}`}
                                      placeholder={`Escanear ${hu.code}...`}
                                      value={inp.scannedCode}
                                      onChange={(e) =>
                                        setLoadInputs((prev) => ({
                                          ...prev,
                                          [hu.id]: { ...inp, scannedCode: e.target.value },
                                        }))
                                      }
                                    />
                                    <button
                                      type="button"
                                      className={screenButton.primary}
                                      disabled={
                                        !data.canEdit ||
                                        busy ||
                                        !codeMatches ||
                                        (loadPolicy.require_state_control_on_load && !hu.state_controlled_at)
                                      }
                                      title={
                                        loadPolicy.require_state_control_on_load && !hu.state_controlled_at
                                          ? "Requiere superar el control de estado previo a la carga (WMS_CONTROL_PENDING)"
                                          : !codeMatches
                                          ? "Escanea el código exacto de la etiqueta SSCC/LPN antes de cargar (WMS_LABEL_MISMATCH)"
                                          : "Confirmar carga en vehículo (LOAD)"
                                      }
                                      onClick={() =>
                                        void runAction("LOAD", {
                                          hu_id: hu.id,
                                          scanned_code: inp.scannedCode.trim(),
                                        })
                                      }
                                    >
                                      Confirmar Carga (LOAD)
                                    </button>
                                    <small>
                                      {loadPolicy.require_state_control_on_load ? "Control de estado obligatorio. " : "Control de estado opcional. "}
                                      {loadPolicy.require_label_scan_on_load ? "Escanea la etiqueta exacta antes de cargar." : "Escaneo de etiqueta opcional."}
                                    </small>
                                  </div>
                                )}
                              </div>
                            )}
                            {hu.state === "LOADED" && (
                              <span className={`${styles.badge} ${styles.badgeOk}`}>
                                Cargada en vehículo
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 7: REPOSICIÓN INTERNA (E2) */}
        {data.e2Enabled === true && tab === "Reposición Interna" && (
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <p className={styles.eyebrow}>REPOSICIÓN INTERNA PREVENTIVA Y DINÁMICA (E2)</p>
                <h2>Reglas de reposición, propuestas y ejecución de traslados a picking</h2>
              </div>
              <div className={styles.toolbar}>
                <button
                  type="button"
                  className={screenButton.primary}
                  disabled={busy || !data.canConfigure}
                  onClick={() =>
                    void runAction("EVALUATE_REPLENISHMENT", { warehouse_id: activeWarehouseId })
                  }
                >
                  Evaluar reposición automática
                </button>
              </div>
            </div>

            <h3>Reglas de reposición por ubicación de picking</h3>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Hueco destino</th>
                    <th>Producto (SKU)</th>
                    <th>Stock Mín.</th>
                    <th>Stock Máx.</th>
                    <th>Múltiplo Reorder</th>
                    <th>Consolidación</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {replenishmentRules.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: "center", color: "var(--ui-muted)" }}>
                        No hay reglas de reposición configuradas para este almacén.
                      </td>
                    </tr>
                  ) : (
                    replenishmentRules.map((rule) => {
                      const bin = binById.get(rule.destination_bin_id);
                      const prod = productById.get(rule.product_id);
                      return (
                        <tr key={rule.id}>
                          <td>
                            <strong>{bin?.bin_code ?? rule.destination_bin_id}</strong>
                          </td>
                          <td>
                            {prod?.sku ?? rule.product_id} · {prod?.name ?? ""}
                          </td>
                          <td>{rule.min_quantity}</td>
                          <td>{rule.max_quantity}</td>
                          <td>{rule.reorder_quantity}</td>
                          <td>
                            <span className={styles.badge}>{rule.consolidation}</span>
                          </td>
                          <td>
                            <span
                              className={
                                (rule.is_active ?? rule.active)
                                  ? `${styles.badge} ${styles.badgeOk}`
                                  : `${styles.badge} ${styles.badgeWarn}`
                              }
                            >
                              {(rule.is_active ?? rule.active) ? "ACTIVA" : "INACTIVA"}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <h3>Propuestas de reposición y tareas de traslado</h3>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>ID Propuesta</th>
                    <th>Producto</th>
                    <th>Origen (Pulmón)</th>
                    <th>Destino (Picking)</th>
                    <th>Cantidad</th>
                    <th>HU Destino</th>
                    <th>Estado</th>
                    <th>Motivo / Tarea</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {proposals.length === 0 ? (
                    <tr>
                      <td colSpan={9} style={{ textAlign: "center", color: "var(--ui-muted)" }}>
                        No hay propuestas de reposición registradas en este almacén.
                      </td>
                    </tr>
                  ) : (
                    proposals.map((prop) => {
                      const prod = productById.get(prop.product_id);
                      const srcBin = binById.get(prop.source_bin_id);
                      const destBin = binById.get(prop.destination_bin_id);
                      return (
                        <tr key={prop.id}>
                          <td>
                            <code style={{ fontSize: 11 }}>{prop.id.slice(0, 8)}...</code>
                          </td>
                          <td>
                            {prod?.sku ?? prop.product_id} · {prod?.name ?? ""}
                          </td>
                          <td>{srcBin?.bin_code ?? prop.source_bin_id}</td>
                          <td>{destBin?.bin_code ?? prop.destination_bin_id}</td>
                          <td>
                            <strong>{prop.suggested_quantity}</strong>
                          </td>
                          <td>{prop.target_hu_id ? <code>{prop.target_hu_id.slice(0, 8)}</code> : "—"}</td>
                          <td>
                            <span
                              className={
                                prop.status === "APPROVED" || prop.status === "EXECUTED"
                                  ? `${styles.badge} ${styles.badgeOk}`
                                  : prop.status === "DRAFT"
                                  ? `${styles.badge} ${styles.badgeInfo}`
                                  : prop.status === "CANCELLED"
                                  ? `${styles.badge} ${styles.badgeWarn}`
                                  : `${styles.badge} ${styles.badgeDanger}`
                              }
                            >
                              {prop.status}
                            </span>
                          </td>
                          <td>
                            {prop.rejection_reason ? (
                              <span style={{ fontSize: 11, color: "var(--ui-danger, #8a1f1f)" }}>
                                {prop.rejection_reason}
                              </span>
                            ) : prop.task_id ? (
                              <span style={{ fontSize: 11 }}>
                                Tarea: <code>{prop.task_id.slice(0, 8)}</code>
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <div className={styles.toolbar}>
                              {prop.status === "DRAFT" && (
                                <>
                                  <button
                                    type="button"
                                    className={screenButton.primary}
                                    disabled={busy || !data.canConfigure}
                                    onClick={() =>
                                      void runAction("APPROVE_PROPOSAL", { proposal_id: prop.id })
                                    }
                                  >
                                    Aprobar
                                  </button>
                                  <button
                                    type="button"
                                    className={screenButton.secondary}
                                    disabled={busy || !data.canConfigure}
                                    onClick={() => {
                                      const reason = window.prompt(
                                        "Motivo del rechazo de la propuesta:",
                                        "RECHAZADA_POR_OPERADOR",
                                      );
                                      if (reason) {
                                        void runAction("REJECT_PROPOSAL", {
                                          proposal_id: prop.id,
                                          reason,
                                        });
                                      }
                                    }}
                                  >
                                    Rechazar
                                  </button>
                                </>
                              )}
                              {prop.status === "APPROVED" && (
                                <>
                                  <button
                                    type="button"
                                    className={screenButton.primary}
                                    disabled={busy || !data.canEdit}
                                    onClick={() =>
                                      void runAction("REPLENISH", { proposal_id: prop.id })
                                    }
                                  >
                                    Ejecutar
                                  </button>
                                  <button
                                    type="button"
                                    className={screenButton.secondary}
                                    disabled={busy || !data.canConfigure}
                                    onClick={() => {
                                      const reason = window.prompt(
                                        "Motivo de cancelación de la propuesta:",
                                        "CANCELADA_POR_PLANIFICADOR",
                                      );
                                      if (reason) {
                                        void runAction("CANCEL_PROPOSAL", {
                                          proposal_id: prop.id,
                                          reason,
                                        });
                                      }
                                    }}
                                  >
                                    Cancelar
                                  </button>
                                </>
                              )}
                              {prop.status !== "DRAFT" && prop.status !== "APPROVED" && (
                                <span style={{ fontSize: 12, color: "var(--ui-muted)" }}>
                                  —
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
