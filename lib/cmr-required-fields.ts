// Shared presence rules: preserve the POST CMR contract, not new business constraints.
const requiredTextFields = [
  ["expedidor", "Expedidor"],
  ["destinatario", "Destinatario"],
  ["carga", "Lugar de carga"],
  ["entrega", "Lugar de entrega"],
  ["transportista", "Transportista"],
  ["mercancia", "Mercancía"],
  ["peso", "Peso bruto"],
] as const;

type RequiredTextField = typeof requiredTextFields[number][0];

export function missingCmrRequiredTextFields(input: Partial<Record<RequiredTextField, unknown>>): string[] {
  return requiredTextFields.filter(([key]) => !String(input[key] ?? "").trim()).map(([, label]) => label);
}

export function isCmrAdrRegimeMissing(input: { adr?: string; adrRegime?: string }): boolean {
  return input.adr === "S" && !input.adrRegime?.trim();
}
