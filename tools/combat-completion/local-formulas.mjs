import { readFileSync } from 'node:fs';

const rules = JSON.parse(readFileSync(
  new URL('../../docs/plans/combat-completion/10-registers/formulas.json', import.meta.url),
  'utf8',
));

function saturate(difference, amplitude, scale) {
  return amplitude * (difference / (Math.abs(difference) + scale));
}

export function fortitudeValorMultiplier(valor, fortitude) {
  const { amplitude, scale } = rules.fortitudeValor;
  return 1 + saturate(valor - fortitude, amplitude, scale);
}

export function sharpnessResolveMultiplier(sharpness, resolve) {
  const { amplitude, scale } = rules.sharpnessResolve;
  return 1 + saturate(sharpness - resolve, amplitude, scale);
}

export function etchingClarity(etching, clarity) {
  const { hitAmplitude, protectionAmplitude, scale } = rules.etchingClarity;
  const difference = etching - clarity;
  return {
    hitAdjustment: saturate(difference, hitAmplitude, scale),
    cleanseProtection: saturate(Math.max(difference, 0), protectionAmplitude, scale),
    dispelProtection: saturate(Math.max(-difference, 0), protectionAmplitude, scale),
  };
}

export function damageLayerMultiplier(layer, bonus, reduction) {
  if (!Object.hasOwn(rules.damageLayers, layer)) throw new RangeError(`Unknown damage layer ${layer}`);
  const { minimum, maximum } = rules.damageLayers[layer];
  return Math.min(maximum, Math.max(minimum, 1 + (bonus - reduction) / rules.basisPoints));
}

export function pressureSuppression(friendly, opposing) {
  const { amplitude, scale } = rules.pressure;
  return saturate(Math.max(friendly - opposing, 0), amplitude, scale);
}
