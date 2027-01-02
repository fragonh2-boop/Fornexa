export type FinishOutcome = {
  kind: "completed" | "already" | "rejected" | "unconfirmed";
  title: string;
  message: string;
  completedAt?: string;
};

const uncertaintyMessage = "Consulta el estado en FORNEXA antes de volver a finalizar.";

export function classifyFinishReply(
  surface: "trip" | "cmr",
  httpStatus: number | null,
  value: unknown,
  expectedTripCode?: string,
): FinishOutcome {
  const body: Record<string, unknown> =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown> : {};
  const uncertain: FinishOutcome = {
    kind: "unconfirmed",
    title: "Cierre sin confirmar",
    message: `No se ha podido confirmar el resultado. ${uncertaintyMessage}`,
  };
  if (httpStatus === 401 || httpStatus === 404) {
    return { ...uncertain, title: "Acceso no disponible", message: `No se puede confirmar el estado del cierre desde Mobile. ${uncertaintyMessage}` };
  }
  if (surface === "trip" && httpStatus === 500 &&
      body.error === "El viaje se cerró, pero no se pudo revocar el acceso Mobile.") {
    return { ...uncertain, message: `El servidor informa de que el viaje se cerró, pero no pudo revocar el acceso Mobile. ${uncertaintyMessage}` };
  }
  const tripRejected = surface === "trip" && httpStatus === 409 && typeof body.error === "string" &&
    (body.error === "El viaje está cancelado." || body.error === "El viaje no tiene paradas operativas." ||
     /^Quedan [1-9]\d* parada\(s\)( operativa\(s\))? sin completar\.$/.test(body.error));
  const cmrRejected = surface === "cmr" && httpStatus === 422 &&
    body.error === "Todas las paradas deben estar completadas antes de finalizar el trabajo.";
  if ((tripRejected || cmrRejected) && typeof body.error === "string" && body.ok !== true) {
    return { kind: "rejected", title: "Cierre rechazado", message: body.error };
  }
  if (httpStatus !== 200 || body.ok !== true || body.error !== undefined) return uncertain;
  if (surface === "trip") {
    if (!expectedTripCode || body.trip !== expectedTripCode) return uncertain;
    if (body.alreadyCompleted === true) {
      if (body.accessRevoked !== undefined || body.completedAt !== undefined) return uncertain;
      return { kind: "already", title: "Viaje ya finalizado", message: "El servidor confirma que el viaje estaba cerrado. El estado de la revocación del acceso Mobile no ha sido confirmado." };
    }
    const completedAt = body.completedAt;
    if (body.alreadyCompleted === undefined && body.accessRevoked === true &&
        typeof completedAt === "string" && isServerTimestamp(completedAt)) {
      return { kind: "completed", title: "Viaje finalizado", message: "El viaje queda cerrado en FORNEXA y el acceso Mobile ha sido revocado.", completedAt };
    }
    return uncertain;
  }
  if (body.alreadyFinished === true) {
    if (body.status !== undefined || body.finishedAt !== undefined) return uncertain;
    return { kind: "already", title: "Trabajo ya finalizado", message: "El servidor confirma que el transporte ya estaba cerrado." };
  }
  if (body.alreadyFinished === undefined && body.status === "Cerrado" &&
      typeof body.finishedAt === "string" && isServerTimestamp(body.finishedAt)) {
    return { kind: "completed", title: "Trabajo finalizado", message: "El servidor confirma que el transporte se ha cerrado." };
  }
  return uncertain;
}

function isServerTimestamp(value: string): boolean {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}
